#!/usr/bin/env python3
"""Stage 10 C0 one-shot hold-out acquisition.

This wrapper deliberately reuses the accepted Stage 7A public-provider
implementation without changing its frozen bytes.  It changes only the
authorized window and output root, writes the statistical-attempt receipt
with O_EXCL before the first provider value request, and never touches a DB.
"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import json
import os
import pathlib
import types


SCRIPT = pathlib.Path(__file__).resolve().with_name("dlv3-data-7a-acquire-public.py")
SPEC = importlib.util.spec_from_file_location("dlv3_stage7a_public", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise SystemExit("STAGE10_ACQUISITION_IMPORT_FAILED")
PUBLIC = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PUBLIC)

FROM = "2025-10-01"
TO = "2026-09-30"


def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def baostock_proxy_rows() -> list[dict]:
    import baostock as bs
    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"baostock login: {login.error_code} {login.error_msg}")
    try:
        fields = "date,code,open,high,low,close,volume,amount,tradestatus,adjustflag"
        result = bs.query_history_k_data_plus("sh.512890", fields, FROM, TO, frequency="d", adjustflag="3")
        if result.error_code != "0":
            raise RuntimeError(f"baostock query: {result.error_code} {result.error_msg}")
        names = fields.split(",")
        rows: list[dict] = []
        while result.next():
            row = dict(zip(names, result.get_row_data()))
            row["source"] = "baostock"
            rows.append(row)
        return rows
    finally:
        bs.logout()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--universe", required=True)
    parser.add_argument("--authorization-sha256", required=True)
    parser.add_argument("--baseline-sha256", required=True)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    root = pathlib.Path(args.root).resolve()
    existing_receipt = root / "ATTEMPT_CONSUMED.json"
    resuming = existing_receipt.exists()
    root.mkdir(parents=True, exist_ok=resuming)
    universe_payload = json.loads(pathlib.Path(args.universe).read_text("utf-8"))
    symbols = sorted(set(universe_payload.get("symbols") or universe_payload.get("universe") or []))
    if len(symbols) != 439:
        raise RuntimeError(f"STAGE10_UNIVERSE_MISMATCH: expected 439, observed {len(symbols)}")

    receipt = {
        "schemaVersion": "dlv3.stage10-attempt-consumption.v1",
        "stageId": "DLV3-STAGE10",
        "attempt": "C0",
        "runId": args.run_id,
        "consumedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "reason": "first authorized hold-out provider value request follows this receipt",
        "window": {"from": FROM, "to": TO},
        "authorizationSha256": args.authorization_sha256,
        "baselineManifestSha256": args.baseline_sha256,
        "universeCount": len(symbols),
    }
    if resuming:
        observed = json.loads(existing_receipt.read_text("utf-8"))
        for key in ("runId", "authorizationSha256", "baselineManifestSha256"):
            if observed.get(key) != receipt.get(key):
                raise RuntimeError(f"STAGE10_RESUME_IDENTITY_MISMATCH: {key}")
    else:
        fd = os.open(existing_receipt, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o444)
        with os.fdopen(fd, "wb") as handle:
            handle.write(canonical(receipt))
            handle.flush()
            os.fsync(handle.fileno())

    PUBLIC.CUTOFF = TO
    PUBLIC.PREHEAT_FROM = FROM
    PUBLIC.OHLC_YEARS = ["2025", "2026"]
    PUBLIC.ACTION_YEARS = [2025, 2026]
    PUBLIC.ONLY_MISSING = resuming
    PUBLIC.args = types.SimpleNamespace(threads=args.threads)
    log = root / "public-acquisition-log.jsonl"

    for symbol in symbols:
        for year in PUBLIC.OHLC_YEARS:
            PUBLIC.plan_partition(root, "raw_ohlc", f"raw_ohlc|{symbol}|{year}")
        for year in PUBLIC.ACTION_YEARS:
            PUBLIC.plan_partition(root, "corporate_actions", f"corporate_actions|{symbol}|{year}")
    for code in ("H00300", "H20269"):
        PUBLIC.plan_partition(root, "benchmark", f"benchmark|{code}")
    PUBLIC.plan_partition(root, "proxy_series", "proxy_series|512890")

    benchmarks = PUBLIC.acquire_benchmarks(root, log)
    ohlc = PUBLIC.acquire_raw_ohlc(root, log, symbols)
    actions = PUBLIC.acquire_actions(root, log, symbols)
    try:
        if resuming and not PUBLIC.has_payload(root, "proxy_series", "proxy_series|512890"):
            raise RuntimeError("resume uses the verified BaoStock proxy fallback without repeating the failed endpoint")
        proxy = PUBLIC.acquire_proxy(root, log)
    except Exception as exc:  # noqa: BLE001
        key = "proxy_series|512890"
        try:
            rows = baostock_proxy_rows()
            provider = "baostock"
            endpoint = "query_history_k_data_plus adjustflag=3"
        except Exception:
            rows = [row for row in PUBLIC.sina_history("512890") if FROM <= str(row.get("date")) <= TO]
            provider = "sina"
            endpoint = "finance.sina.com.cn realstock company daily bar"
        proxy = PUBLIC.write_partition(root, "proxy_series", key, {
            "dateBasis": "tradeDate",
            "declaredFrom": FROM,
            "declaredTo": TO,
            "provider": provider,
            "endpoint": endpoint,
            "semantics": "512890 public raw price proxy; promotionEligible=false",
            "symbol": "512890",
            "fallbackReason": str(exc),
        }, rows)
    PUBLIC.write_atomic(root / "stage10-acquisition-summary.json", {
        "schemaVersion": "dlv3.stage10-acquisition-summary.v1",
        "runId": args.run_id,
        "window": {"from": FROM, "to": TO},
        "universeCount": len(symbols),
        "benchmarkPartitions": len(benchmarks),
        "rawOhlcPartitions": len(ohlc["outcomes"]),
        "corporateActionPartitions": len(actions),
        "proxyState": proxy.get("state"),
        "proxyRows": proxy.get("rowCount"),
        "providers": ["CSI", "Eastmoney", "Sina"],
        "credentials": False,
        "productionTouches": 0,
    })
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
