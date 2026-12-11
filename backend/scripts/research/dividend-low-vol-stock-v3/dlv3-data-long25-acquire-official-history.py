#!/usr/bin/env python3
"""Resumable acquisition for the frozen 2006-2009 OFFICIAL_HISTORY_MAIN subset."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import time
from typing import Any, Callable
import urllib.parse
import urllib.request


PLAN_SHA256 = "d0c399579cbbac786ee766a3a547bac528da75d748de2c726d8ff57ade0135e1"
ADDENDUM_SHA256 = "8ec821071f8d221992fb3eb8f6870f6f52c006d190344ae4d471ee760db7fc0c"
SIGNAL_POLICY_SHA256 = "69ccb176e38059586fdf30657ba53c03d6e510183aa72fb28f647511e1fe1ae3"
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"
EAST_URL = "https://datacenter-web.eastmoney.com/api/data/v1/get"
CSI_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"}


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


def cached(path: Path) -> Any | None:
    if not path.exists():
        return None
    envelope = json.loads(path.read_text(encoding="utf-8"))
    if envelope.get("payloadSha256") != sha256(canonical(envelope.get("payload"))):
        raise RuntimeError(f"LONG25_PROVIDER_CACHE_DRIFT:{path}")
    return envelope["payload"]


def persist_cache(path: Path, request: dict[str, Any], payload: Any) -> None:
    atomic(path, canonical({
        "schemaVersion": "dlv3.u2-long25-provider-cache.v1",
        "request": request,
        "payload": payload,
        "payloadSha256": sha256(canonical(payload)),
    }))


def fetch_json(url: str, headers: dict[str, str]) -> Any:
    last: Exception | None = None
    for delay in (2, 5, 10):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
                return json.loads(response.read().decode("utf-8", "replace"))
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(delay)
    raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:{url}:{last}")


def rows_of(result: Any) -> dict[str, Any]:
    rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next():
            rows.append(result.get_row_data())
    return {"errorCode": result.error_code, "errorMessage": result.error_msg, "fields": list(result.fields), "rows": rows}


def partition_path(root: Path, identity: str) -> Path:
    return root / identity.replace("|", "__") / "partition.json"


def materialise(root: Path, partition: dict[str, Any], value: Any, lineage: dict[str, Any]) -> None:
    path = partition_path(root, partition["identity"])
    envelope = {
        "schemaVersion": "dlv3.u2-long25-physical-partition.v1",
        "partition": partition,
        "value": value,
        "valueSha256": sha256(canonical(value)),
        "lineage": lineage,
        "planSha256": PLAN_SHA256,
        "resumeAddendumSha256": ADDENDUM_SHA256,
    }
    raw = canonical(envelope)
    if path.exists():
        if path.read_bytes() == raw:
            return
        raise RuntimeError(f"LONG25_PHYSICAL_PARTITION_DRIFT:{partition['identity']}")
    atomic(path, raw)


def east_pages(cache: Path, report: str, date_field: str, report_date: str, counter: dict[str, int]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    page, total_pages = 1, None
    while total_pages is None or page <= total_pages:
        request = {"reportName": report, "columns": "ALL", "filter": f"({date_field}='{report_date}')", "pageSize": "500", "pageNumber": str(page), "sortColumns": "SECURITY_CODE", "sortTypes": "1", "source": "WEB", "client": "WEB"}
        path = cache / "eastmoney" / f"{report}__{report_date}__{page}.json"
        payload = cached(path)
        if payload is None:
            payload = fetch_json(EAST_URL + "?" + urllib.parse.urlencode(request), HEADERS)
            counter["eastmoney"] += 1
            persist_cache(path, request, payload)
            time.sleep(0.25)
        if payload.get("success") is not True:
            raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:{report}:{report_date}:{payload.get('message')}")
        result = payload.get("result") or {}
        observed_pages = int(result.get("pages") or 0)
        if total_pages is None:
            total_pages = observed_pages
        if observed_pages != total_pages:
            raise RuntimeError(f"LONG25_PAGE_COUNT_DRIFT:{report}:{report_date}")
        rows.extend(result.get("data") or [])
        page += 1
    return rows


def action_pages(cache: Path, year: int, counter: dict[str, int]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    page, total_pages = 1, None
    while total_pages is None or page <= total_pages:
        request = {"reportName": "RPT_SHAREBONUS_DET", "columns": "ALL", "filter": f"(REPORT_DATE>='{year}-01-01')(REPORT_DATE<='{year}-12-31')", "pageSize": "500", "pageNumber": str(page), "sortColumns": "SECURITY_CODE,PLAN_NOTICE_DATE", "sortTypes": "1,1", "source": "WEB", "client": "WEB"}
        path = cache / "eastmoney" / f"RPT_SHAREBONUS_DET__{year}__{page}.json"
        payload = cached(path)
        if payload is None:
            payload = fetch_json(EAST_URL + "?" + urllib.parse.urlencode(request), HEADERS)
            counter["eastmoney"] += 1
            persist_cache(path, request, payload)
            time.sleep(0.25)
        if payload.get("success") is not True:
            raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:ACTIONS:{year}:{payload.get('message')}")
        result = payload.get("result") or {}
        observed_pages = int(result.get("pages") or 0)
        if total_pages is None:
            total_pages = observed_pages
        if observed_pages != total_pages:
            raise RuntimeError(f"LONG25_PAGE_COUNT_DRIFT:ACTIONS:{year}")
        rows.extend(result.get("data") or [])
        page += 1
    return rows


def acquire_eastmoney(root: Path, plan: dict[str, Any], counter: dict[str, int]) -> None:
    cache, physical = root / "official-provider-cache", root / "official-physical-staging-v2"
    by_id = {row["identity"]: row for row in plan["partitions"]}
    symbols = plan["symbols"]
    for year in range(2006, 2010):
        for quarter in range(1, 5):
            month, day = quarter * 3, 31 if quarter in (1, 4) else 30
            report_date = f"{year}-{month:02d}-{day:02d}"
            summary = east_pages(cache, "RPT_LICO_FN_CPD", "REPORTDATE", report_date, counter)
            cashflow = east_pages(cache, "RPT_DMSK_FN_CASHFLOW", "REPORT_DATE", report_date, counter)
            summaries = {str(row.get("SECURITY_CODE")): row for row in summary}
            cashflows = {str(row.get("SECURITY_CODE")): row for row in cashflow}
            for symbol in symbols:
                identity = f"pit_fundamentals|{symbol}|{year}Q{quarter}"
                if identity not in by_id:
                    continue
                value = {"reportDate": report_date, "summary": summaries.get(symbol), "cashflow": cashflows.get(symbol)}
                materialise(physical, by_id[identity], value, {"provider": "eastmoney_public_datacenter", "reports": ["RPT_LICO_FN_CPD", "RPT_DMSK_FN_CASHFLOW"]})
        actions = action_pages(cache, year, counter)
        grouped: dict[str, list[dict[str, Any]]] = {}
        for row in actions:
            grouped.setdefault(str(row.get("SECURITY_CODE")), []).append(row)
        for symbol in symbols:
            identity = f"company_actions|{symbol}|{year}"
            if identity in by_id:
                materialise(physical, by_id[identity], grouped.get(symbol, []), {"provider": "eastmoney_public_datacenter", "report": "RPT_SHAREBONUS_DET"})
        print(f"EASTMONEY {year} complete", flush=True)


def request_with_retry(call: Callable[[], Any], identity: str, counter: dict[str, int], socket: Any, bs: Any) -> dict[str, Any]:
    last: Exception | None = None
    for delay in (2, 5, 10):
        try:
            started = time.monotonic()
            previous_handler = signal.getsignal(signal.SIGALRM)
            signal.signal(signal.SIGALRM, lambda _signum, _frame: (_ for _ in ()).throw(TimeoutError(f"LONG25_PROVIDER_HARD_TIMEOUT:{identity}")))
            signal.setitimer(signal.ITIMER_REAL, 35)
            try:
                response = rows_of(call())
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
                signal.signal(signal.SIGALRM, previous_handler)
            counter["baostock"] += 1
            elapsed = time.monotonic() - started
            if elapsed < 1:
                time.sleep(1 - elapsed)
            if response["errorCode"] == "0":
                return response
            last = RuntimeError(f"{response['errorCode']}:{response['errorMessage']}")
        except Exception as exc:  # noqa: BLE001
            last = exc
            try:
                socket().close()
            except Exception:
                pass
            previous_handler = signal.getsignal(signal.SIGALRM)
            signal.signal(signal.SIGALRM, lambda _signum, _frame: (_ for _ in ()).throw(TimeoutError("LONG25_BAOSTOCK_RELOGIN_TIMEOUT")))
            signal.setitimer(signal.ITIMER_REAL, 15)
            try:
                login = bs.login()
                if login.error_code == "0":
                    socket().settimeout(30)
                else:
                    last = RuntimeError(f"BAOSTOCK_RELOGIN:{login.error_msg}")
            except Exception as login_error:  # noqa: BLE001
                last = login_error
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
                signal.signal(signal.SIGALRM, previous_handler)
        time.sleep(delay)
    raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:{identity}:{last}")


def acquire_baostock(root: Path, plan: dict[str, Any], counter: dict[str, int], max_symbols: int | None) -> None:
    import baostock as bs
    from baostock.util.socketutil import get_default_socket

    cache, physical = root / "official-provider-cache" / "baostock", root / "official-physical-staging-v2"
    by_id = {row["identity"]: row for row in plan["partitions"]}
    symbols = plan["symbols"][:max_symbols] if max_symbols else plan["symbols"]
    code_by_symbol = {row["query"]["symbol"]: ("sh." if row["query"]["symbol"].startswith("6") else "sz.") + row["query"]["symbol"] for row in plan["partitions"] if row["domain"] == "prices_raw"}
    previous_handler = signal.getsignal(signal.SIGALRM)
    signal.signal(signal.SIGALRM, lambda _signum, _frame: (_ for _ in ()).throw(TimeoutError("LONG25_BAOSTOCK_LOGIN_TIMEOUT")))
    signal.setitimer(signal.ITIMER_REAL, 15)
    try:
        login = bs.login()
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous_handler)
    if login.error_code != "0":
        raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:BAOSTOCK_LOGIN:{login.error_msg}")
    get_default_socket().settimeout(30)
    try:
        for index, symbol in enumerate(symbols, start=1):
            code = code_by_symbol[symbol]
            for domain, adjustflag in (("prices_raw", "3"),):
                whole_path = cache / f"{domain}__{symbol}.json"
                whole_response = cached(whole_path)
                for year in range(2006, 2010):
                    identity = f"{domain}|{symbol}|{year}"
                    if identity not in by_id:
                        continue
                    if whole_response is not None:
                        date_index = whole_response["fields"].index("date")
                        response = {"fields": whole_response["fields"], "rows": [row for row in whole_response["rows"] if row[date_index].startswith(str(year))]}
                        lineage_request = {"endpoint": "query_history_k_data_plus", "code": code, "from": "2006-01-01", "to": "2009-12-31", "adjustflag": adjustflag, "fields": FIELDS}
                        lineage = {"provider": "baostock_public_api", "wholeWindowRequest": lineage_request}
                    else:
                        request = {"endpoint": "query_history_k_data_plus", "code": code, "from": f"{year}-01-01", "to": f"{year}-12-31", "adjustflag": adjustflag, "fields": FIELDS}
                        year_path = cache / f"{domain}__{symbol}__{year}.json"
                        full_response = cached(year_path)
                        if full_response is None:
                            full_response = request_with_retry(lambda year=year: bs.query_history_k_data_plus(code, FIELDS, start_date=f"{year}-01-01", end_date=f"{year}-12-31", frequency="d", adjustflag=adjustflag), f"{domain}:{symbol}:{year}", counter, get_default_socket, bs)
                            persist_cache(year_path, request, full_response)
                        response = {"fields": full_response["fields"], "rows": full_response["rows"]}
                        lineage_request = request
                        lineage = {"provider": "baostock_public_api", "request": lineage_request}
                    value = response
                    materialise(physical, by_id[identity], value, lineage)
            print(f"PRICE {index}/{len(symbols)} {symbol}", flush=True)

        # A bounded development batch intentionally validates only the named
        # price identities; all-market industry/master are global denominators
        # and are materialised only by the unbounded final invocation.
        if max_symbols is not None:
            return

        for index, decision in enumerate(plan["officialSnapshots"], start=1):
            day = decision["decisionAt"]
            identity = f"pit_industry_snapshot|{day}"
            request = {"endpoint": "query_stock_industry", "date": day}
            path = cache / f"industry__{day}.json"
            response = cached(path)
            if response is None:
                response = request_with_retry(lambda: bs.query_stock_industry(date=day), identity, counter, get_default_socket, bs)
                persist_cache(path, request, response)
            materialise(physical, by_id[identity], response, {"provider": "baostock_public_api", "request": request})
            print(f"INDUSTRY {index}/{len(plan['officialSnapshots'])} {day}", flush=True)

        request = {"endpoint": "query_stock_basic", "code": ""}
        master_path = cache / "security_master__all.json"
        master = cached(master_path)
        if master is None:
            master = request_with_retry(lambda: bs.query_stock_basic(), "security_master:all", counter, get_default_socket, bs)
            persist_cache(master_path, request, master)
        fields = master["fields"]
        code_index = fields.index("code")
        rows = {row[code_index][3:]: row for row in master["rows"]}
        ipo_index = fields.index("ipoDate")
        for symbol in symbols:
            identity = f"security_master|{symbol}"
            row = rows.get(symbol)
            value = {"fields": ["code", "ipoDate"], "row": None if row is None else [row[code_index], row[ipo_index]]}
            materialise(physical, by_id[identity], value, {"provider": "baostock_public_api", "request": request, "currentLabelsDiscarded": True})
    finally:
        try:
            bs.logout()
        except Exception:
            pass


def derive_signal(root: Path, plan: dict[str, Any], max_symbols: int | None) -> None:
    physical = root / "official-physical-staging-v2"
    by_id = {row["identity"]: row for row in plan["partitions"]}
    symbols = plan["symbols"][:max_symbols] if max_symbols else plan["symbols"]
    for index, symbol in enumerate(symbols, start=1):
        actions: dict[str, tuple[float, float]] = {}
        action_hashes: list[str] = []
        for year in range(2006, 2010):
            action_path = partition_path(physical, f"company_actions|{symbol}|{year}")
            if not action_path.exists():
                continue
            envelope = json.loads(action_path.read_text(encoding="utf-8"))
            action_hashes.append(envelope["valueSha256"])
            for row in envelope["value"]:
                ex_date = str(row.get("EX_DIVIDEND_DATE") or "")[:10]
                if not ex_date:
                    continue
                cash = float(row.get("PRETAX_BONUS_RMB") or 0) / 10.0
                stock = (float(row.get("BONUS_RATIO") or 0) + float(row.get("IT_RATIO") or 0)) / 10.0
                old_cash, old_stock = actions.get(ex_date, (0.0, 0.0))
                actions[ex_date] = (old_cash + cash, old_stock + stock)
        raw_rows: list[list[str]] = []
        fields: list[str] | None = None
        raw_hashes: list[str] = []
        for year in range(2006, 2010):
            raw_path = partition_path(physical, f"prices_raw|{symbol}|{year}")
            if not raw_path.exists():
                continue
            envelope = json.loads(raw_path.read_text(encoding="utf-8"))
            raw_hashes.append(envelope["valueSha256"])
            fields = envelope["value"]["fields"]
            raw_rows.extend(envelope["value"]["rows"])
        if fields is None:
            raise RuntimeError(f"LONG25_RAW_SERIES_MISSING:{symbol}")
        date_index, code_index, close_index = fields.index("date"), fields.index("code"), fields.index("close")
        signal, previous_raw = 1.0, None
        derived: list[list[str]] = []
        for row in sorted(raw_rows, key=lambda item: item[date_index]):
            close = float(row[close_index]) if row[close_index] else 0.0
            if previous_raw and close > 0:
                cash, stock = actions.get(row[date_index], (0.0, 0.0))
                signal *= (close * (1.0 + stock) + cash) / previous_raw
            if close > 0:
                previous_raw = close
            derived.append([row[date_index], row[code_index], format(signal, ".12f"), "raw_plus_explicit_actions_total_return_signal.v1"])
        for year in range(2006, 2010):
            identity = f"prices_qfq_signal|{symbol}|{year}"
            if identity not in by_id:
                continue
            value = {"fields": ["date", "code", "signalClose", "basis"], "rows": [row for row in derived if row[0].startswith(str(year))]}
            materialise(physical, by_id[identity], value, {
                "provider": "derived_from_baostock_raw_and_eastmoney_verified_actions",
                "formula": "raw_plus_explicit_actions_total_return_signal.v1",
                "signalSourcePolicySha256": SIGNAL_POLICY_SHA256,
                "rawValueSha256s": raw_hashes,
                "actionValueSha256s": action_hashes,
                "executionEligible": False,
            })
        print(f"SIGNAL {index}/{len(symbols)} {symbol}", flush=True)


def acquire_benchmarks(root: Path, plan: dict[str, Any], counter: dict[str, int]) -> None:
    cache, physical = root / "official-provider-cache" / "csindex", root / "official-physical-staging-v2"
    by_id = {row["identity"]: row for row in plan["partitions"]}
    for code in ("H00300", "H20269"):
        request = {"indexCode": code, "startDate": "20060101", "endDate": "20091231"}
        path = cache / f"{code}__2006_2009.json"
        payload = cached(path)
        if payload is None:
            payload = fetch_json(CSI_URL + "?" + urllib.parse.urlencode(request), {"User-Agent": "Mozilla/5.0", "Referer": "https://www.csindex.com.cn/"})
            counter["csindex"] += 1
            persist_cache(path, request, payload)
            time.sleep(5)
        if str(payload.get("code")) != "200":
            raise RuntimeError(f"LONG25_BLOCKED_EXTERNAL:CSI:{code}:{payload.get('msg')}")
        rows = payload.get("data") or []
        for year in range(2006, 2010):
            identity = f"benchmark_total_return|{code}|{year}"
            value = [row for row in rows if str(row.get("tradeDate", "")).startswith(str(year))]
            materialise(physical, by_id[identity], value, {"provider": "csindex_official_public", "request": request, "sourceCacheSha256": sha256(path.read_bytes())})


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--phase", choices=("eastmoney", "baostock", "benchmarks", "all"), default="all")
    parser.add_argument("--max-symbols", type=int)
    args = parser.parse_args()
    if not args.execute_network:
        raise RuntimeError("LONG25_NETWORK_EXECUTION_FLAG_REQUIRED")
    backend = Path(__file__).resolve().parents[3]
    root = backend / "data/research/dividend-low-vol-stock-v3/long25"
    plan_path = root / "official-history-acquisition-plan.json"
    raw = plan_path.read_bytes()
    if sha256(raw) != PLAN_SHA256:
        raise RuntimeError("LONG25_OFFICIAL_HISTORY_PLAN_HASH_MISMATCH")
    plan = json.loads(raw)
    counter = {"baostock": 0, "eastmoney": 0, "csindex": 0}
    if args.phase in ("eastmoney", "all"):
        acquire_eastmoney(root, plan, counter)
    if args.phase in ("baostock", "all"):
        acquire_baostock(root, plan, counter, args.max_symbols)
        derive_signal(root, plan, args.max_symbols)
    if args.phase in ("benchmarks", "all"):
        acquire_benchmarks(root, plan, counter)
    physical = root / "official-physical-staging-v2"
    completed = sum(1 for row in plan["partitions"] if partition_path(physical, row["identity"]).exists())
    summary = {
        "schemaVersion": "dlv3.u2-long25-official-history-acquisition-summary.v1",
        "status": "OFFICIAL_GAP_ACQUIRED" if completed == plan["partitionCount"] else "OFFICIAL_GAP_PARTIAL_RESUMABLE",
        "expectedPartitions": plan["partitionCount"],
        "completedPartitions": completed,
        "networkCallsThisInvocation": counter,
        "planSha256": PLAN_SHA256,
        "factValueOpens": 0,
        "performanceRuns": 0,
        "productionDatabaseOpens": 0,
    }
    atomic(root / "official-history-acquisition-summary.json", canonical(summary))
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
