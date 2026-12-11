#!/usr/bin/env python3
"""Acquire the exact four-symbol trade-state supplement for exposed RD1."""
import argparse
import hashlib
import json
import os
import pathlib
import time

import baostock as bs

RUN_ID = "DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z"
SYMBOLS = ("000333", "600036", "600887", "600941")
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"


def fetch(code: str) -> list[dict[str, str]]:
    for attempt in range(5):
        login = bs.login()
        if login.error_code == "0":
            try:
                result = bs.query_history_k_data_plus(
                    code, FIELDS, "2025-10-01", "2026-09-30", frequency="d", adjustflag="3"
                )
                if result.error_code == "0":
                    names = FIELDS.split(",")
                    rows: list[dict[str, str]] = []
                    while result.next():
                        row = dict(zip(names, result.get_row_data()))
                        row["source"] = "baostock"
                        rows.append(row)
                    return rows
            finally:
                bs.logout()
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"BAOSTOCK_FAILED: {code}")


def write_atomic(path: pathlib.Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n", "utf-8")
    os.replace(temporary, path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    args = parser.parse_args()
    root = pathlib.Path(args.root).resolve()
    if root.name != RUN_ID:
        raise RuntimeError(f"RD1_OUTPUT_ROOT_MISMATCH: {root}")
    output = root / "trade-state"
    manifest: list[dict[str, object]] = []
    for symbol in SYMBOLS:
        code = ("sh." if symbol.startswith("6") else "sz.") + symbol
        rows = fetch(code)
        if not rows or any(row["date"] < "2025-10-01" or row["date"] > "2026-09-30" for row in rows):
            raise RuntimeError(f"RD1_TRADE_STATE_WINDOW_INVALID: {symbol}")
        if any(row.get("tradestatus") not in {"0", "1"} or row.get("isST") not in {"0", "1"} for row in rows):
            raise RuntimeError(f"RD1_TRADE_STATE_INCOMPLETE: {symbol}")
        payload = {
            "schemaVersion": "dlv3.stage10-rd1.trade-state.v1",
            "symbol": symbol,
            "provider": "BaoStock",
            "endpoint": "query_history_k_data_plus",
            "adjustflag": "3",
            "window": {"from": "2025-10-01", "to": "2026-09-30"},
            "rowCount": len(rows),
            "rows": rows,
        }
        path = output / f"{symbol}.json"
        write_atomic(path, payload)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        manifest.append({"symbol": symbol, "relativePath": f"trade-state/{symbol}.json", "rowCount": len(rows), "sha256": digest})
    write_atomic(root / "TRADE_STATE_MANIFEST.json", {
        "schemaVersion": "dlv3.stage10-rd1.trade-state-manifest.v1",
        "runId": RUN_ID,
        "source": "public_free_credentialless_baostock",
        "entries": manifest,
    })
    print(json.dumps({"runId": RUN_ID, "entries": manifest}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
