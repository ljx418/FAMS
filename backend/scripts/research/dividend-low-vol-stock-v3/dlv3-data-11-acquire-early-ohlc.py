#!/usr/bin/env python3
"""Stage 11 early raw-OHLC acquisition, disabled until an explicit receipt exists.

This entry point is intentionally stage-specific.  Merely having this file or
the frozen acquisition plan does not authorize a provider request.  Before the
first request it verifies both the plan hash and a human-authorization receipt,
then writes every provider response and normalized payload atomically.  A
rerun verifies completed partitions and fetches only missing ones.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import pathlib
import time
from typing import Any


PLAN_SHA256 = "42c355e8b61a0dd5e346fd6a948e9cbe9b5f232cf79f7b76743b2c056a495f1c"
EXPECTED_IDENTITY_SET_SHA256 = "c080dd34c58d60c13cb9000ad0d1e9486b36f7026884a2ecf12047fb19d73428"
FIELDS = (
    "date,code,open,high,low,close,preclose,volume,amount,"
    "tradestatus,isST,adjustflag"
)


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True,
                       separators=(",", ":")) + "\n").encode("utf-8")


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def read_json(path: pathlib.Path) -> tuple[dict[str, Any], bytes]:
    raw = path.read_bytes()
    return json.loads(raw.decode("utf-8")), raw


def write_atomic(path: pathlib.Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("wb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def require_plan(path: pathlib.Path) -> dict[str, Any]:
    plan, raw = read_json(path)
    if sha256_bytes(raw) != PLAN_SHA256:
        raise RuntimeError("STAGE11_ACQUISITION_PLAN_HASH_MISMATCH")
    if plan.get("status") != "PLANNED_NOT_AUTHORIZED_NOT_ACQUIRED":
        raise RuntimeError("STAGE11_ACQUISITION_PLAN_STATE_MISMATCH")
    if plan.get("expectedPartitions") != 1524:
        raise RuntimeError("STAGE11_ACQUISITION_PLAN_DENOMINATOR_MISMATCH")
    if plan.get("identitySetSha256") != EXPECTED_IDENTITY_SET_SHA256:
        raise RuntimeError("STAGE11_ACQUISITION_IDENTITY_SET_MISMATCH")
    if len(plan.get("partitions") or []) != 1524:
        raise RuntimeError("STAGE11_ACQUISITION_PARTITION_COUNT_MISMATCH")
    return plan


def require_authorization(path: pathlib.Path, expected_sha256: str) -> dict[str, Any]:
    receipt, raw = read_json(path)
    observed = sha256_bytes(raw)
    if observed != expected_sha256:
        raise RuntimeError("STAGE11_ACQUISITION_AUTHORIZATION_HASH_MISMATCH")
    expected = {
        "schemaVersion": "dlv3.stage11-input-enhancement-authorization.v1",
        "stageId": "DLV3-STAGE11",
        "attempt": "C0",
        "authorized": True,
        "authorizedBy": "user",
        "networkScope": "public_free_no_credential_only",
        "from": "2018-01-01",
        "to": "2020-09-30",
        "symbolCount": 508,
        "identitySetSha256": EXPECTED_IDENTITY_SET_SHA256,
    }
    for key, value in expected.items():
        if receipt.get(key) != value:
            raise RuntimeError(f"STAGE11_ACQUISITION_AUTHORIZATION_SCOPE_MISMATCH:{key}")
    forbidden = set(receipt.get("forbiddenActions") or [])
    required_forbidden = {
        "holdout_read", "production_database", "production_service",
        "scheduler", "schema_migration", "mcp", "broker", "order",
    }
    if not required_forbidden.issubset(forbidden):
        raise RuntimeError("STAGE11_ACQUISITION_AUTHORIZATION_BOUNDARY_MISSING")
    return receipt


def completed_partition(directory: pathlib.Path) -> bool:
    raw_path = directory / "raw-response.json"
    payload_path = directory / "payload.json"
    metadata_path = directory / "metadata.json"
    if not (raw_path.exists() and payload_path.exists() and metadata_path.exists()):
        return False
    metadata, _ = read_json(metadata_path)
    return (
        metadata.get("rawResponseSha256") == sha256_bytes(raw_path.read_bytes())
        and metadata.get("payloadSha256") == sha256_bytes(payload_path.read_bytes())
    )


def provider_rows(bs: Any, provider_code: str, start: str, end: str,
                  diagnostic_identity: str) -> tuple[dict[str, Any], list[dict[str, str]]]:
    result = bs.query_history_k_data_plus(
        provider_code, FIELDS, start, end, frequency="d", adjustflag="3",
    )
    raw_rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next():
            raw_rows.append(result.get_row_data())
    raw_response = {
        "provider": "baostock",
        "endpoint": "query_history_k_data_plus",
        "errorCode": result.error_code,
        "errorMessage": result.error_msg,
        "fields": FIELDS.split(","),
        "rows": raw_rows,
    }
    if result.error_code != "0":
        raise RuntimeError(
            f"STAGE11_PROVIDER_PARTITION_FAILED:{diagnostic_identity}:"
            f"{result.error_code}:{result.error_msg}"
        )
    names = FIELDS.split(",")
    return raw_response, [dict(zip(names, values)) for values in raw_rows]


def write_partition(root: pathlib.Path, partition: dict[str, Any],
                    raw_response: dict[str, Any], rows: list[dict[str, str]],
                    authorization_sha256: str) -> None:
    directory = root / partition["identity"]
    raw_bytes = canonical(raw_response)
    payload = {
        "schemaVersion": "dlv3.stage11-early-ohlc-payload.v1",
        "identity": partition["identity"],
        "rowCount": len(rows),
        "rows": rows,
    }
    payload_bytes = canonical(payload)
    metadata = {
        "schemaVersion": "dlv3.stage11-early-ohlc-metadata.v1",
        "identity": partition["identity"],
        "provider": raw_response["provider"],
        "endpoint": raw_response["endpoint"],
        "noCredentialRequired": True,
        "adjustflag": partition["expectedAdjustflag"],
        "declaredFrom": partition["from"],
        "declaredTo": partition["to"],
        "authorizationSha256": authorization_sha256,
        "planSha256": PLAN_SHA256,
        "rawResponseSha256": sha256_bytes(raw_bytes),
        "payloadSha256": sha256_bytes(payload_bytes),
        "fetchedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    write_atomic(directory / "raw-response.json", raw_bytes)
    write_atomic(directory / "payload.json", payload_bytes)
    write_atomic(directory / "metadata.json", canonical(metadata))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--plan", required=True)
    parser.add_argument("--authorization", required=True)
    parser.add_argument("--authorization-sha256", required=True)
    parser.add_argument("--root", required=True)
    parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--max-partitions", type=int, default=1524)
    parser.add_argument("--delay-ms", type=int, default=25)
    args = parser.parse_args()

    plan = require_plan(pathlib.Path(args.plan).resolve())
    require_authorization(pathlib.Path(args.authorization).resolve(),
                          args.authorization_sha256)
    if not args.execute_network:
        raise RuntimeError("STAGE11_NETWORK_EXECUTION_FLAG_REQUIRED")
    if args.max_partitions < 1 or args.max_partitions > 1524:
        raise RuntimeError("STAGE11_MAX_PARTITIONS_INVALID")

    root = pathlib.Path(args.root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    import baostock as bs  # imported only after every authorization check

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(
            f"STAGE11_PROVIDER_LOGIN_FAILED:{login.error_code}:{login.error_msg}"
        )
    fetched = 0
    skipped = 0
    network_requests = 0
    try:
        by_symbol: dict[str, list[dict[str, Any]]] = {}
        for partition in plan["partitions"]:
            by_symbol.setdefault(partition["symbol"], []).append(partition)
        for symbol in sorted(by_symbol):
            if fetched >= args.max_partitions:
                break
            partitions = sorted(by_symbol[symbol], key=lambda item: item["year"])
            missing: list[dict[str, Any]] = []
            for partition in partitions:
                if completed_partition(root / partition["identity"]):
                    skipped += 1
                else:
                    missing.append(partition)
            if not missing:
                continue
            writable = missing[:max(0, args.max_partitions - fetched)]
            queryable = [partition for partition in writable if not partition["structuralEmpty"]]
            rows_by_year: dict[int, list[dict[str, str]]] = {}
            response_by_year: dict[int, dict[str, Any]] = {}
            if queryable:
                start = min(partition["from"] for partition in queryable)
                end = max(partition["to"] for partition in queryable)
                combined_response, combined_rows = provider_rows(
                    bs, queryable[0]["providerCode"], start, end, f"raw_ohlc|{symbol}|combined")
                network_requests += 1
                for row in combined_rows:
                    year = int(str(row["date"])[:4])
                    rows_by_year.setdefault(year, []).append(row)
                for partition in queryable:
                    year_rows = [row for row in rows_by_year.get(partition["year"], [])
                                 if partition["from"] <= row["date"] <= partition["to"]]
                    response_by_year[partition["year"]] = {
                        **combined_response,
                        "queryFrom": start,
                        "queryTo": end,
                        "partitionFrom": partition["from"],
                        "partitionTo": partition["to"],
                        "rows": [[row[field] for field in FIELDS.split(",")] for row in year_rows],
                    }
                time.sleep(max(args.delay_ms, 0) / 1000)
            for partition in writable:
                if partition["structuralEmpty"]:
                    raw_response = {
                        "provider": "structural_listing_identity",
                        "endpoint": "none",
                        "errorCode": "0",
                        "errorMessage": "",
                        "fields": FIELDS.split(","),
                        "rows": [],
                    }
                    rows: list[dict[str, str]] = []
                else:
                    raw_response = response_by_year[partition["year"]]
                    rows = rows_by_year.get(partition["year"], [])
                    rows = [row for row in rows
                            if partition["from"] <= row["date"] <= partition["to"]]
                write_partition(root, partition, raw_response, rows,
                                args.authorization_sha256)
                fetched += 1
    finally:
        bs.logout()

    summary = {
        "schemaVersion": "dlv3.stage11-early-ohlc-acquisition-summary.v1",
        "planSha256": PLAN_SHA256,
        "authorizationSha256": args.authorization_sha256,
        "expectedPartitions": 1524,
        "fetchedThisRun": fetched,
        "verifiedAndSkipped": skipped,
        "providerRequestsThisRun": network_requests,
        "networkExecutionRequested": True,
        "complete": fetched + skipped == 1524,
    }
    write_atomic(root / "acquisition-summary.json", canonical(summary))
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
