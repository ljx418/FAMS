#!/usr/bin/env python3
"""Freeze and acquire LONG25 authority metadata before any strategy fact value open."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import time
from typing import Any


CONTRACT_SHA256 = "64128a20e1bde18058416e134b94b66a0ab2accc801808ee74a560794d9e0e06"
AUTHORIZATION_SHA256 = "bc60e35884f8a980ad20aba6d3544e7232e488416cdf93b2f958cec63b306959"


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def atomic_write(path: Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("wb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def immutable_write(path: Path, raw: bytes, drift_guard: str) -> None:
    if path.exists():
        if path.read_bytes() != raw:
            raise RuntimeError(drift_guard)
        return
    atomic_write(path, raw)


def rows_of(result: Any) -> dict[str, Any]:
    rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next():
            rows.append(result.get_row_data())
    return {
        "errorCode": result.error_code,
        "errorMessage": result.error_msg,
        "fields": list(result.fields),
        "rows": rows,
    }


def safe_key(value: str) -> str:
    return value.replace("|", "__").replace("/", "_")


def envelope_path(root: Path, key: str) -> Path:
    return root / "metadata-staging" / safe_key(key) / "response.json"


def response_matches(path: Path, request: dict[str, Any], plan_sha: str) -> bool:
    if not path.exists():
        return False
    payload = json.loads(path.read_text(encoding="utf-8"))
    return (
        payload.get("request") == request
        and payload.get("planSha256") == plan_sha
        and payload.get("authorizationSha256") == AUTHORIZATION_SHA256
        and payload.get("responseSha256") == sha256(canonical(payload.get("response")))
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--delay-seconds", type=float, default=0.5)
    args = parser.parse_args()
    if not args.execute_network:
        raise RuntimeError("LONG25_NETWORK_EXECUTION_FLAG_REQUIRED")
    if args.delay_seconds < 0.2 or args.delay_seconds > 10:
        raise RuntimeError("LONG25_NETWORK_DELAY_INVALID")

    backend = Path(__file__).resolve().parents[3]
    workspace = backend.parent
    root = backend / "data/research/dividend-low-vol-stock-v3/long25"
    expected_root = (backend / "data/research/dividend-low-vol-stock-v3/long25").resolve()
    if root.resolve() != expected_root or root.is_symlink():
        raise RuntimeError("LONG25_UNSAFE_OUTPUT_ROOT")

    audit = workspace / "docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26"
    contract_path = audit / "88_U2_LONG25_PHYSICAL_DATA_CONTRACT.md"
    authorization_path = audit / "90_U2_LONG25_C0_AUTHORIZATION_RECEIPT.json"
    if sha256(contract_path.read_bytes()) != CONTRACT_SHA256:
        raise RuntimeError("LONG25_CONTRACT_HASH_MISMATCH")
    if sha256(authorization_path.read_bytes()) != AUTHORIZATION_SHA256:
        raise RuntimeError("LONG25_AUTHORIZATION_HASH_MISMATCH")
    authorization = json.loads(authorization_path.read_text(encoding="utf-8"))
    if authorization.get("authorized") is not True or authorization.get("owner") != "Codex":
        raise RuntimeError("LONG25_AUTHORIZATION_INVALID")

    calendar_requests = [
        {
            "domain": "trading_calendar_metadata",
            "provider": "baostock_public_api",
            "endpoint": "query_trade_dates",
            "partitionKey": f"calendar|{year}",
            "query": {"start_date": f"{year}-01-01", "end_date": f"{year}-12-31"},
        }
        for year in range(2001, 2010)
    ]
    seed_plan = {
        "schemaVersion": "dlv3.u2-long25-metadata-seed-plan.v1",
        "status": "FROZEN_BEFORE_METADATA_NETWORK",
        "stageId": "DLV3-U2-LONG25",
        "attempt": "C0",
        "contractSha256": CONTRACT_SHA256,
        "authorizationSha256": AUTHORIZATION_SHA256,
        "requests": calendar_requests,
        "requestIdentitySetSha256": sha256(canonical([row["partitionKey"] for row in calendar_requests])),
        "counters": {"factValueOpens": 0, "performanceRuns": 0, "productionDatabaseOpens": 0},
    }
    seed_bytes = canonical(seed_plan)
    seed_path = root / "metadata-seed-plan.json"
    immutable_write(seed_path, seed_bytes, "LONG25_METADATA_SEED_PLAN_DRIFT")
    seed_sha = sha256(seed_bytes)

    import baostock as bs

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL_BAOSTOCK_LOGIN:{login.error_code}:{login.error_msg}")
    network_calls = 0
    try:
        for request in calendar_requests:
            path = envelope_path(root, request["partitionKey"])
            if response_matches(path, request, seed_sha):
                continue
            response = rows_of(bs.query_trade_dates(**request["query"]))
            network_calls += 1
            envelope = {
                "schemaVersion": "dlv3.u2-long25-authority-metadata-response.v1",
                "request": request,
                "response": response,
                "responseSha256": sha256(canonical(response)),
                "authorizationSha256": AUTHORIZATION_SHA256,
                "planSha256": seed_sha,
            }
            atomic_write(path, canonical(envelope))
            time.sleep(args.delay_seconds)

        trading_dates: list[str] = []
        for request in calendar_requests:
            payload = json.loads(envelope_path(root, request["partitionKey"]).read_text(encoding="utf-8"))
            response = payload["response"]
            if response["errorCode"] != "0":
                raise RuntimeError(f"LONG25_BLOCKED_DATA_CALENDAR:{request['partitionKey']}")
            date_index = response["fields"].index("calendar_date")
            trading_index = response["fields"].index("is_trading_day")
            trading_dates.extend(row[date_index] for row in response["rows"] if row[trading_index] == "1")

        decision_dates: list[str] = []
        for year in range(2001, 2010):
            for month in range(1, 13):
                prefix = f"{year}-{month:02d}"
                hits = [date for date in trading_dates if date.startswith(prefix)]
                if not hits:
                    raise RuntimeError(f"LONG25_BLOCKED_DATA_DECISION_MONTH:{prefix}")
                decision_dates.append(hits[-1])

        authority_requests: list[dict[str, Any]] = []
        for date in decision_dates:
            if date < "2005-01-01":
                authority_requests.append({
                    "domain": "preindex_active_a_share_universe_metadata",
                    "provider": "baostock_public_api",
                    "endpoint": "query_all_stock",
                    "partitionKey": f"preindex-universe|{date}",
                    "query": {"day": date},
                    "use": "research_reconstruction_only_not_promotion_evidence",
                })
            else:
                authority_requests.append({
                    "domain": "historical_csi300_membership_metadata",
                    "provider": "baostock_public_api",
                    "endpoint": "query_hs300_stocks",
                    "partitionKey": f"membership|{date}",
                    "query": {"date": date},
                    "use": "official_history_or_provider_backcast",
                })
        full_plan = {
            "schemaVersion": "dlv3.u2-long25-metadata-request-plan.v1",
            "status": "FROZEN_BEFORE_AUTHORITY_METADATA_NETWORK",
            "stageId": "DLV3-U2-LONG25",
            "attempt": "C0",
            "window": {"from": "2001-01-01", "to": "2009-12-31"},
            "contractSha256": CONTRACT_SHA256,
            "authorizationSha256": AUTHORIZATION_SHA256,
            "calendarSeedPlanSha256": seed_sha,
            "tradingDateCount": len(trading_dates),
            "decisionDates": decision_dates,
            "requests": authority_requests,
            "requestIdentitySetSha256": sha256(canonical([row["partitionKey"] for row in authority_requests])),
            "counters": {"factValueOpens": 0, "performanceRuns": 0, "productionDatabaseOpens": 0},
        }
        full_bytes = canonical(full_plan)
        full_path = root / "metadata-request-plan.json"
        immutable_write(full_path, full_bytes, "LONG25_METADATA_REQUEST_PLAN_DRIFT")
        full_sha = sha256(full_bytes)

        completed = 0
        by_domain: dict[str, dict[str, int]] = {}
        for index, request in enumerate(authority_requests, start=1):
            path = envelope_path(root, request["partitionKey"])
            if response_matches(path, request, full_sha):
                response = json.loads(path.read_text(encoding="utf-8"))["response"]
            else:
                if request["endpoint"] == "query_all_stock":
                    response = rows_of(bs.query_all_stock(day=request["query"]["day"]))
                else:
                    response = rows_of(bs.query_hs300_stocks(date=request["query"]["date"]))
                network_calls += 1
                envelope = {
                    "schemaVersion": "dlv3.u2-long25-authority-metadata-response.v1",
                    "request": request,
                    "response": response,
                    "responseSha256": sha256(canonical(response)),
                    "authorizationSha256": AUTHORIZATION_SHA256,
                    "planSha256": full_sha,
                }
                atomic_write(path, canonical(envelope))
                time.sleep(args.delay_seconds)
            domain = request["domain"]
            bucket = by_domain.setdefault(domain, {"requests": 0, "valid": 0, "validEmpty": 0, "invalid": 0, "rows": 0})
            bucket["requests"] += 1
            row_count = len(response.get("rows") or [])
            bucket["rows"] += row_count
            if response.get("errorCode") != "0":
                bucket["invalid"] += 1
            elif row_count == 0:
                bucket["validEmpty"] += 1
            else:
                bucket["valid"] += 1
            completed += 1
            print(f"LONG25 metadata {index}/{len(authority_requests)} {request['partitionKey']} rows={row_count} error={response.get('errorCode')}", flush=True)
    finally:
        bs.logout()

    summary = {
        "schemaVersion": "dlv3.u2-long25-metadata-acquisition-summary.v1",
        "status": "METADATA_ACQUIRED_FOR_PHYSICAL_DENOMINATOR_REVIEW",
        "window": {"from": "2001-01-01", "to": "2009-12-31"},
        "calendarSeedPlanSha256": seed_sha,
        "metadataPlanSha256": full_sha,
        "tradingDateCount": len(trading_dates),
        "decisionDateCount": len(decision_dates),
        "expectedAuthorityRequests": len(authority_requests),
        "completedAuthorityRequests": completed,
        "networkCallsThisInvocation": network_calls,
        "byDomain": by_domain,
        "counters": {"factValueOpens": 0, "performanceRuns": 0, "productionDatabaseOpens": 0},
    }
    atomic_write(root / "metadata-acquisition-summary.json", canonical(summary))
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
