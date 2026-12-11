#!/usr/bin/env python3
"""Acquire authority metadata and freeze the 2024Q4-2025Q3 LONG25 gap."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import time
from typing import Any


PARENT_PLAN_SHA256 = "888061659b774a46ae30dcc0634773f85ad32189626d1b6b4ce4b2a0337a5e7b"
ADDENDUM_SHA256 = "8ec821071f8d221992fb3eb8f6870f6f52c006d190344ae4d471ee760db7fc0c"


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


def rows_of(result: Any) -> dict[str, Any]:
    rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next():
            rows.append(result.get_row_data())
    return {"errorCode": result.error_code, "errorMessage": result.error_msg, "fields": list(result.fields), "rows": rows}


def request(call: Any, identity: str) -> dict[str, Any]:
    last: Exception | None = None
    for delay in (2, 5, 10):
        old = signal.getsignal(signal.SIGALRM)
        signal.signal(signal.SIGALRM, lambda _s, _f: (_ for _ in ()).throw(TimeoutError(f"LONG25_GAP_TIMEOUT:{identity}")))
        signal.setitimer(signal.ITIMER_REAL, 35)
        try:
            response = rows_of(call())
            if response["errorCode"] == "0":
                return response
            last = RuntimeError(f"{response['errorCode']}:{response['errorMessage']}")
        except Exception as exc:  # noqa: BLE001
            last = exc
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, old)
        time.sleep(delay)
    raise RuntimeError(f"LONG25_GAP_BLOCKED_EXTERNAL:{identity}:{last}")


def partition(domain: str, identity: str, provider: str, endpoint: str, query: dict[str, str]) -> dict[str, Any]:
    return {"domain": domain, "identity": identity, "provider": provider, "endpoint": endpoint, "query": query, "use": "official_history", "state": "planned"}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute-network", action="store_true")
    args = parser.parse_args()
    if not args.execute_network:
        raise RuntimeError("LONG25_NETWORK_EXECUTION_FLAG_REQUIRED")
    import baostock as bs
    from baostock.util.socketutil import get_default_socket

    backend = Path(__file__).resolve().parents[3]
    root = backend / "data/research/dividend-low-vol-stock-v3/long25/composite-gap-2024q4-2025q3"
    parent_path = backend / "data/research/dividend-low-vol-stock-v3/long25/physical-acquisition-plan.json"
    if sha256(parent_path.read_bytes()) != PARENT_PLAN_SHA256:
        raise RuntimeError("LONG25_PARENT_PLAN_HASH_MISMATCH")
    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"LONG25_GAP_BLOCKED_EXTERNAL:LOGIN:{login.error_msg}")
    get_default_socket().settimeout(30)
    network_calls = 0
    try:
        calendar_path = root / "metadata" / "trade-calendar.json"
        if calendar_path.exists():
            calendar_envelope = json.loads(calendar_path.read_text(encoding="utf-8"))
            calendar = calendar_envelope["response"]
        else:
            calendar = request(lambda: bs.query_trade_dates(start_date="2024-10-01", end_date="2025-09-30"), "calendar")
            network_calls += 1
            atomic(calendar_path, canonical({"request": {"endpoint": "query_trade_dates", "from": "2024-10-01", "to": "2025-09-30"}, "response": calendar, "responseSha256": sha256(canonical(calendar))}))
        fields = calendar["fields"]
        date_index, trading_index = fields.index("calendar_date"), fields.index("is_trading_day")
        by_month: dict[str, list[str]] = {}
        for row in calendar["rows"]:
            if row[trading_index] == "1":
                by_month.setdefault(row[date_index][:7], []).append(row[date_index])
        decision_dates = [max(by_month[month]) for month in sorted(by_month)]
        if len(decision_dates) != 12:
            raise RuntimeError("LONG25_GAP_DECISION_DATE_COUNT_MISMATCH")
        snapshots: list[dict[str, Any]] = []
        for index, day in enumerate(decision_dates, start=1):
            path = root / "metadata" / f"membership__{day}.json"
            if path.exists():
                envelope = json.loads(path.read_text(encoding="utf-8"))
                response = envelope["response"]
            else:
                response = request(lambda day=day: bs.query_hs300_stocks(date=day), f"membership:{day}")
                network_calls += 1
                atomic(path, canonical({"request": {"endpoint": "query_hs300_stocks", "date": day}, "response": response, "responseSha256": sha256(canonical(response))}))
                time.sleep(1)
            code_index = response["fields"].index("code")
            update_index = response["fields"].index("updateDate")
            symbols = sorted({row[code_index][3:] for row in response["rows"]})
            if len(symbols) != 300 or any(row[update_index] > day for row in response["rows"]):
                raise RuntimeError(f"LONG25_GAP_MEMBERSHIP_INVALID:{day}:{len(symbols)}")
            snapshots.append({"decisionAt": day, "symbols": symbols, "symbolCount": len(symbols)})
            print(f"MEMBERSHIP {index}/12 {day}", flush=True)
    finally:
        try:
            bs.logout()
        except Exception:
            pass

    symbols = sorted({symbol for snapshot in snapshots for symbol in snapshot["symbols"]})
    years_by_symbol: dict[str, set[int]] = {}
    for snapshot in snapshots:
        for symbol in snapshot["symbols"]:
            years_by_symbol.setdefault(symbol, set()).add(int(snapshot["decisionAt"][:4]))
    partitions: list[dict[str, Any]] = []
    for snapshot in snapshots:
        day = snapshot["decisionAt"]
        partitions.append(partition("membership", f"membership|{day}", "baostock_public_api", "query_hs300_stocks", {"date": day}))
        partitions.append(partition("pit_industry_snapshot", f"pit_industry_snapshot|{day}", "baostock_public_api", "query_stock_industry", {"date": day}))
    for symbol in symbols:
        partitions.append(partition("security_master", f"security_master|{symbol}", "baostock_public_api", "query_stock_basic", {"symbol": symbol}))
    for symbol, years in sorted(years_by_symbol.items()):
        for year in sorted(years):
            window = {"symbol": symbol, "from": f"{year}-01-01", "to": f"{year}-12-31"}
            partitions.extend([
                partition("prices_raw", f"prices_raw|{symbol}|{year}", "eastmoney_or_sina_public", "raw_daily_bar", window),
                partition("prices_qfq_signal", f"prices_qfq_signal|{symbol}|{year}", "derived", "raw_plus_explicit_actions_total_return_signal.v1", window),
                partition("company_actions", f"company_actions|{symbol}|{year}", "eastmoney_public_datacenter", "RPT_SHAREBONUS_DET", {"symbol": symbol, "year": str(year)}),
            ])
        for report in ("2024Q4", "2025Q1", "2025Q2", "2025Q3"):
            partitions.append(partition("pit_fundamentals", f"pit_fundamentals|{symbol}|{report}", "eastmoney_public_datacenter", "RPT_LICO_FN_CPD+RPT_DMSK_FN_CASHFLOW", {"symbol": symbol, "report": report}))
    for code, role in (("H00300", "B0"), ("H20269", "B1")):
        partitions.append(partition("benchmark_total_return", f"benchmark_total_return|{code}|2024Q4_2025Q3", "csindex_official_public", "index-perf", {"code": code, "from": "2024-10-01", "to": "2025-09-30", "role": role}))
    partitions.sort(key=lambda row: row["identity"])
    identities = [row["identity"] for row in partitions]
    if len(identities) != len(set(identities)):
        raise RuntimeError("LONG25_GAP_IDENTITY_DUPLICATE")
    by_domain: dict[str, int] = {}
    for row in partitions:
        by_domain[row["domain"]] = by_domain.get(row["domain"], 0) + 1
    output = {
        "schemaVersion": "dlv3.u2-long25-composite-gap-plan.v1",
        "status": "COMPOSITE_GAP_PLAN_FROZEN",
        "window": {"from": "2024-10-01", "to": "2025-09-30"},
        "parentPlanSha256": PARENT_PLAN_SHA256,
        "resumeAddendumSha256": ADDENDUM_SHA256,
        "decisionDates": decision_dates,
        "snapshots": snapshots,
        "symbols": symbols,
        "partitions": partitions,
        "partitionCount": len(partitions),
        "identitySetSha256": sha256(canonical(identities)),
        "byDomain": by_domain,
        "counters": {"factValueOpens": 0, "performanceRuns": 0, "productionDatabaseOpens": 0, "networkCalls": network_calls},
    }
    raw = canonical(output)
    path = root / "physical-acquisition-plan.json"
    if path.exists() and path.read_bytes() != raw:
        raise RuntimeError("LONG25_GAP_PLAN_IMMUTABLE")
    if not path.exists():
        atomic(path, raw)
    print(json.dumps({"status": output["status"], "planSha256": sha256(raw), "partitionCount": len(partitions), "identitySetSha256": output["identitySetSha256"], "symbolCount": len(symbols), "byDomain": by_domain, "networkCalls": network_calls}, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
