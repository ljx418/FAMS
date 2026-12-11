#!/usr/bin/env python3
"""Acquire the exact four-symbol signal-only warm-up corpus for RD1 Codex-fix."""
import argparse, hashlib, json, os, pathlib, time
import baostock as bs

RUN_ID = "DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z"
SYMBOLS = ("000333", "600036", "600887", "600941")
START, END = "2024-09-01", "2025-09-30"
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"

def fetch(code: str):
    for attempt in range(5):
        login = bs.login()
        if login.error_code == "0":
            try:
                rs = bs.query_history_k_data_plus(code, FIELDS, START, END, frequency="d", adjustflag="3")
                if rs.error_code == "0":
                    names, rows = FIELDS.split(","), []
                    while rs.next():
                        row = dict(zip(names, rs.get_row_data())); row["source"] = "baostock"; rows.append(row)
                    return rows
            finally: bs.logout()
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"RD1_WARMUP_ACQUISITION_FAILED:{code}")

def atomic(path: pathlib.Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n", "utf-8")
    os.replace(tmp, path)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--root", required=True); root = pathlib.Path(ap.parse_args().root).resolve()
    if root.name != RUN_ID: raise RuntimeError(f"RD1_FIX_ROOT_MISMATCH:{root}")
    entries = []
    for symbol in SYMBOLS:
        rows = fetch(("sh." if symbol.startswith("6") else "sz.") + symbol)
        if len(rows) < 250 or rows[0]["date"] < START or rows[-1]["date"] > END:
            raise RuntimeError(f"RD1_WARMUP_DENOMINATOR:{symbol}:{len(rows)}")
        if any(r["tradestatus"] not in {"0","1"} or r["isST"] not in {"0","1"} for r in rows):
            raise RuntimeError(f"RD1_WARMUP_STATE_INCOMPLETE:{symbol}")
        payload = {"schemaVersion":"dlv3.stage10-rd1.warmup.v1","purpose":"signal_only_not_performance",
                   "symbol":symbol,"provider":"BaoStock","adjustflag":"3","window":{"from":START,"to":END},
                   "rowCount":len(rows),"rows":rows}
        path = root / "warmup" / f"{symbol}.json"; atomic(path, payload)
        entries.append({"symbol":symbol,"relativePath":f"warmup/{symbol}.json","rowCount":len(rows),
                        "firstDate":rows[0]["date"],"lastDate":rows[-1]["date"],
                        "sha256":hashlib.sha256(path.read_bytes()).hexdigest()})
    atomic(root / "WARMUP_MANIFEST.json", {"schemaVersion":"dlv3.stage10-rd1.warmup-manifest.v1","runId":RUN_ID,
           "purpose":"signal_only_not_performance","source":"public_free_credentialless_baostock","entries":entries})
    print(json.dumps(entries, ensure_ascii=False, indent=2)); return 0

if __name__ == "__main__": raise SystemExit(main())
