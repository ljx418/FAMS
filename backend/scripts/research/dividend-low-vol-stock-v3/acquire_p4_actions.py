#!/usr/bin/env python3
"""Acquire the minimal, physically bounded P4 corporate-action partition.

The BaoStock dividend endpoint is year-scoped rather than date-scoped.  The
provider response is therefore filtered in memory and only actions whose
announcement, ex-date and pay-date are all on or before the frozen P4 ceiling
are persisted.  No post-ceiling fact is written to disk.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from datetime import datetime, timezone
from typing import Any

import baostock as bs


def canonical(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def write_json(path: str, value: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, sort_keys=True)
        handle.write("\n")


def market_symbol(symbol: str) -> str:
    return ("sh." if symbol.startswith(("5", "6", "9")) else "sz.") + symbol


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-root", required=True)
    parser.add_argument("--from-year", type=int, default=2018)
    parser.add_argument("--to-year", type=int, default=2024)
    parser.add_argument("--ceiling", default="2024-09-30")
    parser.add_argument("--symbols", nargs="+", required=True)
    args = parser.parse_args()

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login failed: {login.error_code} {login.error_msg}")

    kept: list[dict[str, Any]] = []
    queried = 0
    dropped_after_ceiling = 0
    dropped_incomplete = 0
    try:
        for symbol in sorted(set(args.symbols)):
            for year in range(args.from_year, args.to_year + 1):
                result = bs.query_dividend_data(code=market_symbol(symbol), year=str(year), yearType="report")
                fields: list[str] = []
                while result.error_code == "0" and result.next():
                    if not fields:
                        fields = list(result.fields)
                    queried += 1
                    row = dict(zip(fields, result.get_row_data()))
                    announce = str(row.get("dividPlanAnnounceDate") or row.get("dividAgmPumDate") or "")
                    ex_date = str(row.get("dividOperateDate") or "")
                    record_date = str(row.get("dividRegistDate") or ex_date)
                    pay_date = str(row.get("dividPayDate") or ex_date)
                    if not announce or not ex_date or not pay_date:
                        dropped_incomplete += 1
                        continue
                    if max(announce, ex_date, pay_date) > args.ceiling:
                        dropped_after_ceiling += 1
                        continue
                    if ex_date < f"{args.from_year:04d}-01-01":
                        continue
                    kept.append({
                        "symbol": symbol,
                        "announceDate": announce,
                        "recordDate": record_date,
                        "exDate": ex_date,
                        "payDate": pay_date,
                        "dividendPerShare": float(row.get("dividCashPsBeforeTax") or 0),
                        "stockDividendPerShare": float(row.get("dividStocksPs") or 0)
                            + float(row.get("dividReserveToStockPs") or 0),
                        "sourceRef": f"baostock:query_dividend_data:{market_symbol(symbol)}:{year}",
                    })
                if result.error_code != "0":
                    raise RuntimeError(
                        f"BaoStock query_dividend_data failed for {symbol}/{year}: "
                        f"{result.error_code} {result.error_msg}"
                    )
    finally:
        bs.logout()

    kept.sort(key=lambda row: (row["exDate"], row["symbol"], row["payDate"], row["announceDate"]))
    payload = {
        "schemaVersion": "dividend_low_vol_stock_v3.p4-bounded-corporate-actions.v1",
        "provider": "baostock",
        "endpoint": "query_dividend_data",
        "noCredentialRequired": True,
        "dateMin": min((row["exDate"] for row in kept), default=None),
        "dateMax": max((max(row["announceDate"], row["exDate"], row["payDate"]) for row in kept), default=None),
        "ceiling": args.ceiling,
        "symbols": sorted(set(args.symbols)),
        "rows": kept,
    }
    payload_path = os.path.join(args.out_root, "corporate-actions", "payload.json")
    write_json(payload_path, payload)
    metadata = {
        "schemaVersion": "dividend_low_vol_stock_v3.p4-bounded-corporate-actions-metadata.v1",
        "fetchedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "queriedRows": queried,
        "persistedRows": len(kept),
        "droppedAfterCeiling": dropped_after_ceiling,
        "droppedIncomplete": dropped_incomplete,
        "payloadSha256": hashlib.sha256(open(payload_path, "rb").read()).hexdigest(),
        "canonicalRowsSha256": hashlib.sha256(canonical(kept)).hexdigest(),
    }
    write_json(os.path.join(args.out_root, "corporate-actions", "metadata.json"), metadata)
    print(json.dumps(metadata, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
