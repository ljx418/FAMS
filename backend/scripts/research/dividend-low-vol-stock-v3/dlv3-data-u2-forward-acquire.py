#!/usr/bin/env python3
"""Plan-bound U2 current PIT acquisition into an isolated staging root."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import time
from typing import Any, Callable
import urllib.parse
import urllib.request

PLAN_SHA256 = "8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78"
CSI_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
CSI_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.csindex.com.cn/"}
EAST_URL = "https://datacenter-web.eastmoney.com/api/data/v1/get"
EAST_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"}
PRICE_FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def atomic(path: Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with temp.open("wb") as handle:
        handle.write(raw); handle.flush(); os.fsync(handle.fileno())
    os.replace(temp, path)


def rows_of(result: Any) -> dict[str, Any]:
    rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next(): rows.append(result.get_row_data())
    return {"errorCode": result.error_code, "errorMessage": result.error_msg,
            "fields": list(result.fields), "rows": rows}


def safe_identity(identity: str) -> str:
    return identity.replace("|", "__").replace("/", "_")


def partition_path(root: Path, identity: str) -> Path:
    return root / "physical-staging" / safe_identity(identity) / "partition.json"


def persist(root: Path, partition: dict[str, Any], value: Any, lineage: dict[str, Any]) -> None:
    path = partition_path(root, partition["identity"])
    envelope = {"schemaVersion": "dlv3.u2-forward-physical-partition.v1", "planSha256": PLAN_SHA256,
                "partition": partition, "value": value, "valueSha256": sha(canonical(value)), "lineage": lineage}
    raw = canonical(envelope)
    if path.exists():
        old = path.read_bytes()
        if old != raw: raise RuntimeError(f"U2_FORWARD_PARTITION_DRIFT:{partition['identity']}")
        return
    atomic(path, raw)


def retry(call: Callable[[], Any], label: str) -> Any:
    last: Exception | None = None
    for delay in (1, 3, 8):
        try: return call()
        except Exception as exc:
            last = exc; time.sleep(delay)
    raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:{label}:{last}")


def fetch_json(url: str, headers: dict[str, str]) -> dict[str, Any]:
    def once() -> dict[str, Any]:
        request = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(request, timeout=40) as response:
            return json.loads(response.read().decode("utf-8", "replace"))
    return retry(once, url)


def east_pages(report: str, filter_value: str, sort: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []; page = 1; pages: int | None = None
    sort_types = ",".join("1" for _ in sort.split(","))
    while pages is None or page <= pages:
        params = {"reportName": report, "columns": "ALL", "filter": filter_value, "pageSize": "500",
                  "pageNumber": str(page), "sortColumns": sort, "sortTypes": sort_types, "source": "WEB", "client": "WEB"}
        payload = fetch_json(EAST_URL + "?" + urllib.parse.urlencode(params), EAST_HEADERS)
        if payload.get("success") is not True and int(payload.get("code") or 0) == 9201:
            return []
        if payload.get("success") is not True: raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:{report}:{payload.get('message')}")
        result = payload.get("result") or {}; observed = int(result.get("pages") or 0)
        if pages is None: pages = observed
        if pages != observed: raise RuntimeError(f"U2_FORWARD_PAGE_COUNT_DRIFT:{report}")
        rows.extend(result.get("data") or []); page += 1
    return rows


def symbol6(code: str) -> str:
    return code.split(".")[-1] if "." in code else code[-6:]


def acquire_authority(root: Path, plan: dict[str, Any]) -> dict[str, Any]:
    import baostock as bs
    parts = {row["identity"]: row for row in plan["partitions"]}
    login = bs.login()
    if login.error_code != "0": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:BAOSTOCK_LOGIN:{login.error_msg}")
    try:
        membership = rows_of(bs.query_hs300_stocks(date="2026-10-28"))
        if membership["errorCode"] != "0": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:MEMBERSHIP:{membership['errorMessage']}")
        code_index = membership["fields"].index("code")
        symbols = sorted({symbol6(row[code_index]) for row in membership["rows"]})
        if len(symbols) != 300: raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:MEMBERSHIP_EXACT_300:{len(symbols)}")
        bindings = [{"slot": f"member-slot-{index + 1:03d}", "symbol": symbol,
                     "baostockCode": ("sh." if symbol.startswith("6") else "sz.") + symbol}
                    for index, symbol in enumerate(symbols)]
        persist(root, parts["membership|CSI300|2026-10-28"], {**membership, "bindings": bindings},
                {"provider": "baostock_public_api", "endpoint": "query_hs300_stocks", "date": "2026-10-28"})
        calendar = rows_of(bs.query_trade_dates(start_date="2026-10-01", end_date="2026-10-31"))
        if calendar["errorCode"] != "0": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:CALENDAR:{calendar['errorMessage']}")
        persist(root, parts["calendar|2026-10"], calendar,
                {"provider": "baostock_public_api", "endpoint": "query_trade_dates", "from": "2026-10-01", "to": "2026-10-31"})
        return {"bindings": bindings, "calendarRows": len(calendar["rows"])}
    finally: bs.logout()


def acquire_benchmarks(root: Path, plan: dict[str, Any]) -> dict[str, int]:
    parts = {row["identity"]: row for row in plan["partitions"]}; counts: dict[str, int] = {}
    for arm, code in (("B0", "H00300"), ("B1", "H20269")):
        query = urllib.parse.urlencode({"indexCode": code, "startDate": "20261001", "endDate": "20261028"})
        payload = fetch_json(CSI_URL + "?" + query, CSI_HEADERS)
        if str(payload.get("code")) != "200": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:CSI:{code}:{payload.get('msg')}")
        rows = payload.get("data") or []
        identity = f"benchmark_total_return|{arm}|{code}"
        persist(root, parts[identity], rows, {"provider": "csindex_official_public", "endpoint": "index-perf", "code": code})
        counts[arm] = len(rows)
    return counts


def load_bindings(root: Path) -> list[dict[str, str]]:
    payload = json.loads(partition_path(root, "membership|CSI300|2026-10-28").read_text(encoding="utf-8"))
    return payload["value"]["bindings"]


def acquire_baostock_facts(root: Path, plan: dict[str, Any]) -> dict[str, int]:
    import baostock as bs
    parts = {row["identity"]: row for row in plan["partitions"]}; bindings = load_bindings(root)
    login = bs.login()
    if login.error_code != "0": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:BAOSTOCK_LOGIN:{login.error_msg}")
    prices = 0
    try:
        industry_all = rows_of(bs.query_stock_industry(date="2026-10-28"))
        basic_all = rows_of(bs.query_stock_basic())
        if industry_all["errorCode"] != "0" or basic_all["errorCode"] != "0": raise RuntimeError("U2_FORWARD_BLOCKED_DATA:REFERENCE_FACTS")
        industry_code = industry_all["fields"].index("code"); basic_code = basic_all["fields"].index("code")
        industry = {symbol6(row[industry_code]): row for row in industry_all["rows"]}
        basic = {symbol6(row[basic_code]): row for row in basic_all["rows"]}
        for index, binding in enumerate(bindings, start=1):
            slot, symbol, code = binding["slot"], binding["symbol"], binding["baostockCode"]
            response = rows_of(bs.query_history_k_data_plus(code, PRICE_FIELDS, start_date="2021-01-01", end_date="2026-10-28", frequency="d", adjustflag="3"))
            if response["errorCode"] != "0": raise RuntimeError(f"U2_FORWARD_BLOCKED_DATA:PRICE:{symbol}:{response['errorMessage']}")
            persist(root, parts[f"raw_ohlc_trade_state|{slot}"], {"binding": binding, **response},
                    {"provider": "baostock_public_api", "endpoint": "query_history_k_data_plus", "adjustflag": "3"})
            persist(root, parts[f"pit_industry|{slot}"], {"binding": binding, "fields": industry_all["fields"], "row": industry.get(symbol)},
                    {"provider": "baostock_public_api", "endpoint": "query_stock_industry", "date": "2026-10-28"})
            persist(root, parts[f"security_master|{slot}"], {"binding": binding, "fields": basic_all["fields"], "row": basic.get(symbol)},
                    {"provider": "baostock_public_api", "endpoint": "query_stock_basic"})
            prices += 1
            if index % 25 == 0: print(f"BAOSTOCK {index}/300", flush=True)
        return {"prices": prices, "industry": len(industry), "master": len(basic)}
    finally: bs.logout()


def acquire_eastmoney_facts(root: Path, plan: dict[str, Any]) -> dict[str, int]:
    parts = {row["identity"]: row for row in plan["partitions"]}; bindings = load_bindings(root)
    def visible(row: dict[str, Any]) -> bool:
        announcements = [value for key, value in row.items() if value and key in {"NOTICE_DATE", "PLAN_NOTICE_DATE", "DECLAREDATE", "UPDATE_DATE"}]
        return not announcements or min(str(value)[:10] for value in announcements) <= "2026-10-28"

    def fetch_symbol(binding: dict[str, str]) -> tuple[dict[str, str], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        symbol = binding["symbol"]
        summary = east_pages("RPT_LICO_FN_CPD", f'(SECURITY_CODE="{symbol}")(REPORTDATE>=\'2019-01-01\')(REPORTDATE<=\'2026-09-30\')', "REPORTDATE")
        cash = east_pages("RPT_DMSK_FN_CASHFLOW", f'(SECURITY_CODE="{symbol}")(REPORT_DATE>=\'2019-01-01\')(REPORT_DATE<=\'2026-09-30\')', "REPORT_DATE")
        actions = east_pages("RPT_SHAREBONUS_DET", f'(SECURITY_CODE="{symbol}")(REPORT_DATE>=\'2018-01-01\')(REPORT_DATE<=\'2026-10-28\')', "PLAN_NOTICE_DATE")
        return binding, [row for row in summary if visible(row)], [row for row in cash if visible(row)], [row for row in actions if visible(row)]

    totals = {"summaryRows": 0, "cashflowRows": 0, "actionRows": 0}; completed = 0
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(fetch_symbol, binding) for binding in bindings]
        for future in as_completed(futures):
            binding, summary, cash, actions = future.result()
            slot = binding["slot"]
            persist(root, parts[f"pit_fundamentals|{slot}"], {"binding": binding, "summary": summary, "cashflow": cash},
                    {"provider": "eastmoney_public_datacenter", "reports": ["RPT_LICO_FN_CPD", "RPT_DMSK_FN_CASHFLOW"], "availabilityCeiling": "2026-10-28"})
            persist(root, parts[f"company_actions|{slot}"], {"binding": binding, "rows": actions},
                    {"provider": "eastmoney_public_datacenter", "report": "RPT_SHAREBONUS_DET", "availabilityCeiling": "2026-10-28"})
            totals["summaryRows"] += len(summary); totals["cashflowRows"] += len(cash); totals["actionRows"] += len(actions)
            completed += 1
            if completed % 25 == 0: print(f"EASTMONEY {completed}/300", flush=True)
    return totals


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--phase", choices=("authority", "baostock", "eastmoney", "all"), default="authority")
    args = parser.parse_args()
    if not args.execute_network: raise RuntimeError("U2_FORWARD_NETWORK_EXECUTION_FLAG_REQUIRED")
    backend = Path(__file__).resolve().parents[3]
    root = backend / "data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28"
    plan_raw = (root / "physical-acquisition-plan.json").read_bytes()
    if sha(plan_raw) != PLAN_SHA256: raise RuntimeError("U2_FORWARD_PHYSICAL_PLAN_MISMATCH")
    plan = json.loads(plan_raw); result: dict[str, Any] = {"phase": args.phase, "planSha256": PLAN_SHA256}
    if args.phase in ("authority", "all"):
        result["authority"] = acquire_authority(root, plan); result["benchmarks"] = acquire_benchmarks(root, plan)
    if args.phase in ("baostock", "all"): result["baostock"] = acquire_baostock_facts(root, plan)
    if args.phase in ("eastmoney", "all"): result["eastmoney"] = acquire_eastmoney_facts(root, plan)
    result.update({"productionTouches": 0, "holdoutReuseReads": 0})
    atomic(root / f"acquisition-{args.phase}-summary.json", canonical(result)); print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__": raise SystemExit(main())
