#!/usr/bin/env python3
"""Resumable physical acquisition for the frozen 2024Q4-2025Q3 gap."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import time
from typing import Any
import urllib.parse


PLAN_SHA256 = "007efd3a8093719f9e9efd56024219cbd0b146870c9d6fecc673deea52b815a6"
SIGNAL_POLICY_SHA256 = "69ccb176e38059586fdf30657ba53c03d6e510183aa72fb28f647511e1fe1ae3"


def load_module(path: Path, name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"LONG25_MODULE_LOAD_FAILED:{path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def atomic(path: Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("wb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def physical_path(root: Path, identity: str) -> Path:
    return root / identity.replace("|", "__") / "partition.json"


def materialise(root: Path, partition: dict[str, Any], value: Any, lineage: dict[str, Any]) -> None:
    path = physical_path(root, partition["identity"])
    envelope = {"schemaVersion": "dlv3.u2-long25-gap-partition.v1", "partition": partition, "value": value, "valueSha256": sha256(canonical(value)), "lineage": lineage, "planSha256": PLAN_SHA256}
    raw = canonical(envelope)
    if path.exists():
        if path.read_bytes() == raw:
            return
        raise RuntimeError(f"LONG25_GAP_PARTITION_DRIFT:{partition['identity']}")
    atomic(path, raw)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    if not args.execute_network:
        raise RuntimeError("LONG25_NETWORK_EXECUTION_FLAG_REQUIRED")
    backend = Path(__file__).resolve().parents[3]
    scripts = Path(__file__).resolve().parent
    root = backend / "data/research/dividend-low-vol-stock-v3/long25/composite-gap-2024q4-2025q3"
    plan_raw = (root / "physical-acquisition-plan.json").read_bytes()
    if sha256(plan_raw) != PLAN_SHA256:
        raise RuntimeError("LONG25_GAP_PLAN_HASH_MISMATCH")
    plan = json.loads(plan_raw)
    by_id = {row["identity"]: row for row in plan["partitions"]}
    physical = root / "physical-staging"
    base = load_module(scripts / "dlv3-data-long25-acquire-official-history.py", "long25_base")
    public = load_module(scripts / "dlv3-data-7a-acquire-public.py", "long25_public")
    public.CUTOFF = "2025-09-30"
    public.PREHEAT_FROM = "2024-10-01"
    public.OHLC_YEARS = ["2024", "2025"]

    # Metadata snapshots are promoted to physical membership facts byte-for-byte.
    for snapshot in plan["snapshots"]:
        day = snapshot["decisionAt"]
        source = root / "metadata" / f"membership__{day}.json"
        envelope = json.loads(source.read_text(encoding="utf-8"))
        identity = f"membership|{day}"
        materialise(physical, by_id[identity], envelope["response"], {"provider": "baostock_public_api", "sourceRelativePath": str(source.relative_to(root)), "sourceSha256": sha256(source.read_bytes())})

    # Raw unadjusted bars, one symbol-year identity; public fallback stays row-level.
    tasks = [(symbol, year) for symbol in plan["symbols"] for year in ("2024", "2025") if f"prices_raw|{symbol}|{year}" in by_id]
    def raw_task(item: tuple[str, str]) -> tuple[str, str, list[dict[str, Any]], str]:
        symbol, year = item
        provider = "eastmoney_public"
        try:
            rows = public.eastmoney_bars(symbol, year)
        except Exception:
            rows = public.sina_bars(symbol, year)
            provider = "sina_public"
        start = "2024-10-01" if year == "2024" else "2025-01-01"
        end = "2024-12-31" if year == "2024" else "2025-09-30"
        return symbol, year, [row for row in rows if start <= str(row.get("date", "")) <= end], provider
    with ThreadPoolExecutor(max_workers=max(1, args.threads)) as pool:
        for index, (symbol, year, rows, provider) in enumerate(pool.map(raw_task, tasks), start=1):
            identity = f"prices_raw|{symbol}|{year}"
            materialise(physical, by_id[identity], rows, {"provider": provider, "basis": "raw_unadjusted", "executionEligible": True})
            if index % 50 == 0:
                print(f"RAW {index}/{len(tasks)}", flush=True)

    # Corporate actions; each provider request is reused across the two year identities.
    def action_task(symbol: str) -> tuple[str, list[dict[str, Any]]]:
        return symbol, public.eastmoney_actions(symbol)
    with ThreadPoolExecutor(max_workers=max(1, args.threads)) as pool:
        for index, (symbol, rows) in enumerate(pool.map(action_task, plan["symbols"]), start=1):
            for year in (2024, 2025):
                identity = f"company_actions|{symbol}|{year}"
                if identity not in by_id:
                    continue
                selected = [row for row in rows if str(row.get("dividPlanAnnounceDate", "")).startswith(str(year))]
                materialise(physical, by_id[identity], selected, {"provider": "eastmoney_public_datacenter", "report": "RPT_SHAREBONUS_DET"})
            if index % 50 == 0:
                print(f"ACTIONS {index}/{len(plan['symbols'])}", flush=True)

    # Four report dates are acquired in all-market batches.
    cache = root / "provider-cache"
    report_dates = {"2024Q4": "2024-12-31", "2025Q1": "2025-03-31", "2025Q2": "2025-06-30", "2025Q3": "2025-09-30"}
    counter = {"eastmoney": 0}
    for report, report_date in report_dates.items():
        summary = base.east_pages(cache, "RPT_LICO_FN_CPD", "REPORTDATE", report_date, counter)
        cashflow = base.east_pages(cache, "RPT_DMSK_FN_CASHFLOW", "REPORT_DATE", report_date, counter)
        summaries = {str(row.get("SECURITY_CODE")): row for row in summary}
        cashflows = {str(row.get("SECURITY_CODE")): row for row in cashflow}
        for symbol in plan["symbols"]:
            identity = f"pit_fundamentals|{symbol}|{report}"
            materialise(physical, by_id[identity], {"reportDate": report_date, "summary": summaries.get(symbol), "cashflow": cashflows.get(symbol)}, {"provider": "eastmoney_public_datacenter", "reports": ["RPT_LICO_FN_CPD", "RPT_DMSK_FN_CASHFLOW"]})
        print(f"FUNDAMENTALS {report}", flush=True)

    # BaoStock is used for the 12 PIT industry snapshots and minimal master.
    import baostock as bs
    from baostock.util.socketutil import get_default_socket
    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"LONG25_GAP_BLOCKED_EXTERNAL:BAOSTOCK_LOGIN:{login.error_msg}")
    get_default_socket().settimeout(30)
    try:
        for index, day in enumerate(plan["decisionDates"], start=1):
            identity = f"pit_industry_snapshot|{day}"
            response = base.request_with_retry(lambda day=day: bs.query_stock_industry(date=day), identity, {"baostock": 0}, get_default_socket, bs)
            materialise(physical, by_id[identity], response, {"provider": "baostock_public_api", "request": {"endpoint": "query_stock_industry", "date": day}})
            print(f"INDUSTRY {index}/12 {day}", flush=True)
        master = base.request_with_retry(lambda: bs.query_stock_basic(), "security_master:all", {"baostock": 0}, get_default_socket, bs)
        fields = master["fields"]
        code_index, ipo_index = fields.index("code"), fields.index("ipoDate")
        rows = {row[code_index][3:]: row for row in master["rows"]}
        for symbol in plan["symbols"]:
            row = rows.get(symbol)
            value = {"fields": ["code", "ipoDate"], "row": None if row is None else [row[code_index], row[ipo_index]]}
            materialise(physical, by_id[f"security_master|{symbol}"], value, {"provider": "baostock_public_api", "currentLabelsDiscarded": True})
    finally:
        try:
            bs.logout()
        except Exception:
            pass

    # Official total-return benchmarks.
    for code in ("H00300", "H20269"):
        request = {"indexCode": code, "startDate": "20241001", "endDate": "20250930"}
        payload = base.fetch_json(base.CSI_URL + "?" + urllib.parse.urlencode(request), {"User-Agent": "Mozilla/5.0", "Referer": "https://www.csindex.com.cn/"})
        if str(payload.get("code")) != "200":
            raise RuntimeError(f"LONG25_GAP_BLOCKED_EXTERNAL:CSI:{code}")
        identity = f"benchmark_total_return|{code}|2024Q4_2025Q3"
        materialise(physical, by_id[identity], payload.get("data") or [], {"provider": "csindex_official_public", "request": request})
        time.sleep(5)

    # Canonical total-return signal from raw plus explicit actions.
    for index, symbol in enumerate(plan["symbols"], start=1):
        action_rows: list[dict[str, Any]] = []
        action_hashes: list[str] = []
        raw_rows: list[dict[str, Any]] = []
        raw_hashes: list[str] = []
        for year in (2024, 2025):
            action_id = f"company_actions|{symbol}|{year}"
            if action_id in by_id:
                envelope = json.loads(physical_path(physical, action_id).read_text(encoding="utf-8")); action_rows.extend(envelope["value"]); action_hashes.append(envelope["valueSha256"])
            raw_id = f"prices_raw|{symbol}|{year}"
            if raw_id in by_id:
                envelope = json.loads(physical_path(physical, raw_id).read_text(encoding="utf-8")); raw_rows.extend(envelope["value"]); raw_hashes.append(envelope["valueSha256"])
        actions: dict[str, tuple[float, float]] = {}
        for row in action_rows:
            day = str(row.get("dividOperateDate") or "")[:10]
            if not day:
                continue
            cash = float(row.get("dividCashPsBeforeTax") or 0)
            stock = float(row.get("dividStocksPs") or 0) + float(row.get("dividReserveToStockPs") or 0)
            old = actions.get(day, (0.0, 0.0)); actions[day] = (old[0] + cash, old[1] + stock)
        signal, previous = 1.0, None
        derived: list[list[str]] = []
        for row in sorted(raw_rows, key=lambda item: str(item.get("date", ""))):
            close = float(row.get("close") or 0)
            day = str(row.get("date"))
            if previous and close > 0:
                cash, stock = actions.get(day, (0.0, 0.0)); signal *= (close * (1 + stock) + cash) / previous
            if close > 0:
                previous = close
            derived.append([day, str(row.get("code")), format(signal, ".12f"), "raw_plus_explicit_actions_total_return_signal.v1"])
        for year in (2024, 2025):
            identity = f"prices_qfq_signal|{symbol}|{year}"
            if identity not in by_id:
                continue
            value = {"fields": ["date", "code", "signalClose", "basis"], "rows": [row for row in derived if row[0].startswith(str(year))]}
            materialise(physical, by_id[identity], value, {"provider": "derived", "formula": "raw_plus_explicit_actions_total_return_signal.v1", "signalSourcePolicySha256": SIGNAL_POLICY_SHA256, "rawValueSha256s": raw_hashes, "actionValueSha256s": action_hashes, "executionEligible": False})
        if index % 50 == 0:
            print(f"SIGNAL {index}/{len(plan['symbols'])}", flush=True)

    completed = sum(1 for row in plan["partitions"] if physical_path(physical, row["identity"]).exists())
    summary = {"schemaVersion": "dlv3.u2-long25-composite-gap-acquisition.v1", "status": "COMPOSITE_GAP_ACQUIRED" if completed == plan["partitionCount"] else "COMPOSITE_GAP_PARTIAL", "expectedPartitions": plan["partitionCount"], "completedPartitions": completed, "planSha256": PLAN_SHA256, "performanceRuns": 0, "productionDatabaseOpens": 0}
    atomic(root / "physical-acquisition-summary.json", canonical(summary))
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
    return 0 if completed == plan["partitionCount"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
