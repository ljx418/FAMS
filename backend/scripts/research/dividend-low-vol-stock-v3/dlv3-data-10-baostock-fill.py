#!/usr/bin/env python3
"""Fill only the missing partitions of the consumed Stage 10 C0 attempt."""
import argparse, importlib.util, json, pathlib, time
import baostock as bs

SCRIPT = pathlib.Path(__file__).resolve().with_name("dlv3-data-7a-acquire-public.py")
SPEC = importlib.util.spec_from_file_location("dlv3_public", SCRIPT)
PUBLIC = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(PUBLIC)
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"

def fetch(code, start, end):
    for attempt in range(5):
        login = bs.login()
        if login.error_code == "0":
            try:
                result = bs.query_history_k_data_plus(code, FIELDS, start, end, frequency="d", adjustflag="3")
                if result.error_code == "0":
                    names=FIELDS.split(","); rows=[]
                    while result.next():
                        row=dict(zip(names,result.get_row_data())); row["source"]="baostock"; rows.append(row)
                    return rows
            finally: bs.logout()
        time.sleep(2*(attempt+1))
    raise RuntimeError(f"BAOSTOCK_FAILED: {code}")

def main():
    ap=argparse.ArgumentParser(); ap.add_argument("--root",required=True); args=ap.parse_args()
    root=pathlib.Path(args.root).resolve()
    receipt=json.loads((root/"ATTEMPT_CONSUMED.json").read_text("utf-8"))
    if receipt.get("attempt")!="C0": raise RuntimeError("ATTEMPT_RECEIPT_MISMATCH")
    plan=root/"raw_ohlc"/"plan"
    for marker in sorted(plan.glob("*.json")):
        key=marker.stem; target=root/"raw_ohlc"/key/"payload.json"
        if target.exists(): continue
        _,symbol,year=key.split("|"); code=("sh." if symbol.startswith("6") else "sz.")+symbol
        start="2025-10-01" if year=="2025" else "2026-01-01"; end="2025-12-31" if year=="2025" else "2026-09-30"
        rows=fetch(code,start,end)
        PUBLIC.write_partition(root,"raw_ohlc",key,{"dateBasis":"tradeDate","declaredFrom":start,"declaredTo":end,"provider":"BaoStock","endpoint":"query_history_k_data_plus","adjustflag":"3","semantics":"raw unadjusted daily OHLC","symbol":symbol},rows)
    if not (root/"proxy_series"/"proxy_series|512890"/"payload.json").exists():
        rows=fetch("sh.512890","2025-10-01","2026-09-30")
        PUBLIC.write_partition(root,"proxy_series","proxy_series|512890",{"dateBasis":"tradeDate","declaredFrom":"2025-10-01","declaredTo":"2026-09-30","provider":"BaoStock","endpoint":"query_history_k_data_plus","adjustflag":"3","semantics":"512890 price proxy only; promotionEligible=false","symbol":"512890"},rows)
    return 0
if __name__=="__main__": raise SystemExit(main())
