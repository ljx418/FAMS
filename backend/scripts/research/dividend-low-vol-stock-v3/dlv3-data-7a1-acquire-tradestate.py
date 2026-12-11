#!/usr/bin/env python3
"""Acquire the missing BaoStock trade-status semantics for the accepted universe."""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import time

import baostock as bs

START, END = "2020-10-01", "2024-09-30"

def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage7a-root", required=True)
    parser.add_argument("--output-root", required=True)
    args = parser.parse_args()
    stage7a, output = pathlib.Path(args.stage7a_root).resolve(), pathlib.Path(args.output_root).resolve()
    if not output.name.startswith("DLV3-STAGE7A1-") or not output.exists():
        raise SystemExit(f"STAGE7A1_OUTPUT_PATH_UNSAFE: {output}")
    master = json.loads((stage7a / "derived" / "security-master.json").read_text())
    symbols = sorted(row["symbol"] for row in master["rows"])
    raw_dir = output / "raw" / "trade-state"
    raw_dir.mkdir(parents=True, exist_ok=True)
    login = bs.login()
    if login.error_code != "0":
        raise SystemExit(f"BAOSTOCK_LOGIN_FAILED: {login.error_code} {login.error_msg}")
    results = []
    try:
        for index, symbol in enumerate(symbols):
            path = raw_dir / f"{symbol}.json"
            if path.exists():
                payload = json.loads(path.read_text())
                content = path.read_bytes()
                results.append({"symbol": symbol, "state": "valid" if payload["rowCount"] else "valid_empty", "rowCount": payload["rowCount"], "sha256": hashlib.sha256(content).hexdigest()})
                continue
            market = "sh" if symbol.startswith(("5", "6", "9")) else "sz"
            last = None
            for attempt in range(3):
                rs = bs.query_history_k_data_plus(f"{market}.{symbol}", "date,tradestatus,isST", start_date=START, end_date=END, frequency="d", adjustflag="3")
                if rs.error_code == "0":
                    rows = []
                    while rs.next():
                        date, tradestatus, is_st = rs.get_row_data()
                        if date > END: raise RuntimeError(f"future row {symbol} {date}")
                        rows.append({"date": date, "tradestatus": tradestatus, "isST": is_st})
                    payload = {"schemaVersion": "dlv3.stage7a1.baostock-tradestate-raw.v1", "symbol": symbol,
                               "endpoint": "query_history_k_data_plus", "fields": ["date", "tradestatus", "isST"],
                               "startDate": START, "endDate": END, "adjustflag": "3", "rowCount": len(rows), "rows": rows}
                    content = canonical(payload)
                    path.write_bytes(content)
                    results.append({"symbol": symbol, "state": "valid" if rows else "valid_empty", "rowCount": len(rows), "sha256": hashlib.sha256(content).hexdigest()})
                    last = None
                    break
                last = f"{rs.error_code} {rs.error_msg}"
                time.sleep(attempt + 1)
            if last is not None:
                results.append({"symbol": symbol, "state": "failed_transient", "rowCount": 0, "error": last})
            if index and index % 100 == 0:
                print(json.dumps({"completed": index, "expected": len(symbols)}), flush=True)
    finally:
        bs.logout()
    accounting = {"schemaVersion": "dlv3.stage7a1.trade-state-accounting.v1", "expected": len(symbols),
                  "valid": sum(x["state"] == "valid" for x in results), "validEmpty": sum(x["state"] == "valid_empty" for x in results),
                  "failedTransient": sum(x["state"] == "failed_transient" for x in results), "conserved": len(results) == len(symbols),
                  "partitions": results}
    (output / "trade-state-accounting.json").write_bytes(canonical(accounting))
    print(json.dumps({k: accounting[k] for k in ("expected", "valid", "validEmpty", "failedTransient", "conserved")}, sort_keys=True))
    return 0 if accounting["failedTransient"] == 0 else 2

if __name__ == "__main__":
    raise SystemExit(main())
