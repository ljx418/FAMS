#!/usr/bin/env python3
"""Acquire the frozen Stage 17A authority-metadata request set into isolated staging.

The files written here are not opened by the qualification engine.  This step only
materialises and hashes provider responses so the exact physical denominator can
be frozen before the single value-open receipt is consumed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import time
from typing import Any, Callable
import urllib.parse
import urllib.request


AUTH_SHA256 = "0e3d98d83684cc14c2f3f33468c994883c052d397e27cdedff84f5c1aeaa3d1c"
PLAN_SHA256 = "dc8d107313137bb872dd9d195e042f3697f8a530e71b941e7b106a3461e270e6"
CSI_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
CSI_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.csindex.com.cn/"}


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


def read_bound_json(path: Path, expected_sha: str, error: str) -> dict[str, Any]:
    raw = path.read_bytes()
    if sha256(raw) != expected_sha:
        raise RuntimeError(error)
    return json.loads(raw.decode("utf-8"))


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


def csi_fetch(code: str) -> tuple[dict[str, Any], int]:
    query = urllib.parse.urlencode({"indexCode": code, "startDate": "20100101", "endDate": "20171231"})
    request = urllib.request.Request(f"{CSI_URL}?{query}", headers=CSI_HEADERS)
    last: Exception | None = None
    for attempt, delay in enumerate((2, 5, 10), start=1):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
            payload = json.loads(raw.decode("utf-8", "replace"))
            if str(payload.get("code")) == "200":
                return payload, attempt
            last = RuntimeError(f"CSI code={payload.get('code')} msg={payload.get('msg')}")
        except Exception as exc:  # noqa: BLE001 - persisted by the caller
            last = exc
        time.sleep(delay)
    raise RuntimeError(f"STAGE17A_BLOCKED_DATA:CSI:{code}:{last}")


def completed(path: Path, request: dict[str, Any]) -> bool:
    if not path.exists():
        return False
    payload = json.loads(path.read_text(encoding="utf-8"))
    return payload.get("request") == request and payload.get("responseSha256") == sha256(canonical(payload.get("response")))


def partition_path(root: Path, key: str) -> Path:
    safe = key.replace("|", "__").replace("/", "_")
    return root / safe / "response.json"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--max-identities", type=int, default=111)
    args = parser.parse_args()
    if not args.execute_network:
        raise RuntimeError("STAGE17A_NETWORK_EXECUTION_FLAG_REQUIRED")
    if args.max_identities < 1 or args.max_identities > 111:
        raise RuntimeError("STAGE17A_MAX_IDENTITIES_INVALID")

    backend = Path(__file__).resolve().parents[3]
    workspace = backend.parent
    root = backend / "data/research/dividend-low-vol-stock-v3/stage17a/2010-2017"
    plan_path = root / "metadata-request-plan.json"
    auth_path = workspace / "docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/64_STAGE17A_C0_AUTHORIZATION_RECEIPT.json"
    plan = read_bound_json(plan_path, PLAN_SHA256, "STAGE17A_METADATA_PLAN_MISMATCH")
    authorization = read_bound_json(auth_path, AUTH_SHA256, "STAGE17A_AUTHORIZATION_MISMATCH")
    if authorization.get("authorized") is not True or authorization.get("valueOpenBudget") != 1:
        raise RuntimeError("STAGE17A_AUTHORIZATION_MISMATCH")
    requests = plan.get("requests") or []
    if len(requests) != 111 or plan.get("counters", {}).get("valueOpens") != 0:
        raise RuntimeError("STAGE17A_METADATA_DENOMINATOR_MISMATCH")

    import baostock as bs  # imported only after authorization and plan checks

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"STAGE17A_BLOCKED_DATA:BAOSTOCK_LOGIN:{login.error_code}:{login.error_msg}")
    staging = root / "metadata-staging"
    network_calls = 0
    completed_count = 0
    try:
        for index, request in enumerate(requests[: args.max_identities], start=1):
            path = partition_path(staging, request["partitionKey"])
            if completed(path, request):
                completed_count += 1
                print(f"SKIP {index}/{min(len(requests), args.max_identities)} {request['partitionKey']}", flush=True)
                continue
            provider = request["provider"]
            endpoint = request["endpoint"]
            query = request["query"]
            attempts = 1
            if provider == "csindex_official_public":
                response, attempts = csi_fetch(query["code"])
                network_calls += attempts
                time.sleep(5)
            elif endpoint == "query_trade_dates":
                response = rows_of(bs.query_trade_dates(start_date=query["start_date"], end_date=query["end_date"]))
                network_calls += 1
                time.sleep(1)
            elif endpoint == "query_hs300_stocks":
                response = rows_of(bs.query_hs300_stocks(date=query["date"]))
                network_calls += 1
                time.sleep(1)
            elif endpoint == "query_history_k_data_plus":
                response = rows_of(bs.query_history_k_data_plus(
                    "sh.600000", "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag",
                    start_date="2010-01-01", end_date="2010-01-10", frequency="d", adjustflag="3",
                ))
                network_calls += 1
                time.sleep(1)
            elif endpoint == "query_profit_data+query_cash_flow_data":
                response = {
                    "profit": rows_of(bs.query_profit_data(code="sh.600000", year=2010, quarter=4)),
                    "cashflow": rows_of(bs.query_cash_flow_data(code="sh.600000", year=2010, quarter=4)),
                }
                network_calls += 2
                time.sleep(2)
            elif endpoint == "query_dividend_data":
                response = rows_of(bs.query_dividend_data(code="sh.600000", year="2010", yearType="report"))
                network_calls += 1
                time.sleep(1)
            elif endpoint == "query_stock_industry":
                response = rows_of(bs.query_stock_industry(code="sh.600000", date="2010-12-31"))
                network_calls += 1
                time.sleep(1)
            elif endpoint == "query_stock_basic":
                response = rows_of(bs.query_stock_basic(code="sh.600000"))
                network_calls += 1
                time.sleep(1)
            else:
                raise RuntimeError(f"STAGE17A_METADATA_ENDPOINT_UNSUPPORTED:{endpoint}")
            error_code = response.get("errorCode") if isinstance(response, dict) else None
            if error_code not in (None, "0"):
                raise RuntimeError(f"STAGE17A_BLOCKED_DATA:{request['partitionKey']}:{error_code}")
            envelope = {
                "schemaVersion": "dlv3.stage17a-authority-metadata-response.v1",
                "request": request,
                "attempts": attempts,
                "response": response,
                "responseSha256": sha256(canonical(response)),
                "authorizationSha256": AUTH_SHA256,
                "planSha256": PLAN_SHA256,
            }
            atomic_write(path, canonical(envelope))
            completed_count += 1
            print(f"DONE {index}/{min(len(requests), args.max_identities)} {request['partitionKey']}", flush=True)
    finally:
        bs.logout()

    summary = {
        "schemaVersion": "dlv3.stage17a-authority-metadata-acquisition.v1",
        "status": "METADATA_ACQUIRED" if completed_count == len(requests) else "METADATA_PARTIAL_RESUMABLE",
        "expectedIdentities": len(requests),
        "attemptedIdentityLimit": args.max_identities,
        "completedIdentities": completed_count,
        "networkCallsThisInvocation": network_calls,
        "valueOpens": 0,
        "holdoutReads": 0,
        "planSha256": PLAN_SHA256,
    }
    atomic_write(root / "metadata-acquisition-summary.json", canonical(summary))
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

