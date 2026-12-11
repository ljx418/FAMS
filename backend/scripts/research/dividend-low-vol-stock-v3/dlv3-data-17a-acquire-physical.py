#!/usr/bin/env python3
"""Resumable, plan-bound Stage 17A physical acquisition.

Provider responses are first persisted in a provider cache.  The frozen 33,327
physical identities are then materialised as exact, hash-bound envelopes.  No
qualification code opens these values until the separate first-open command.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import time
from typing import Any
import urllib.parse
import urllib.request

AUTH_SHA = "0e3d98d83684cc14c2f3f33468c994883c052d397e27cdedff84f5c1aeaa3d1c"
PLAN_SHA = "84a27424042c2b07ba73e54a50154d1d8b9ac5b6111d428cff9af6df41d3ab13"
FINAL_PLAN_SHA = "62b4e6fa99b58178b8dfa7f979ebf202b956c32f68553e796471f8e6b1d70c41"
EAST_URL = "https://datacenter-web.eastmoney.com/api/data/v1/get"
EAST_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"}
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag"


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def atomic(path: Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("wb") as handle:
        handle.write(raw); handle.flush(); os.fsync(handle.fileno())
    os.replace(tmp, path)


def cached(path: Path) -> Any | None:
    if not path.exists(): return None
    payload = json.loads(path.read_text(encoding="utf-8"))
    if payload.get("payloadSha256") != sha(canonical(payload.get("payload"))):
        raise RuntimeError(f"STAGE17A_PROVIDER_CACHE_DRIFT:{path}")
    return payload["payload"]


def persist_cache(path: Path, request: dict[str, Any], payload: Any) -> None:
    atomic(path, canonical({"schemaVersion": "dlv3.stage17a-provider-cache.v1", "request": request,
                            "payload": payload, "payloadSha256": sha(canonical(payload))}))


def fetch_json(url: str, headers: dict[str, str]) -> Any:
    last: Exception | None = None
    for delay in (2, 5, 10):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
                return json.loads(response.read().decode("utf-8", "replace"))
        except Exception as exc:  # persisted terminal occurs only after three attempts
            last = exc; time.sleep(delay)
    raise RuntimeError(f"STAGE17A_BLOCKED_DATA:{url}:{last}")


def east_pages(cache_root: Path, report: str, date_field: str, report_date: str, counter: dict[str, int]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    page, expected_pages = 1, None
    while expected_pages is None or page <= expected_pages:
        key = f"{report}__{report_date}__{page}.json"
        path = cache_root / "eastmoney" / key
        payload = cached(path)
        params = {"reportName": report, "columns": "ALL", "filter": f"({date_field}='{report_date}')",
                  "pageSize": "500", "pageNumber": str(page), "sortColumns": "SECURITY_CODE",
                  "sortTypes": "1", "source": "WEB", "client": "WEB"}
        if payload is None:
            payload = fetch_json(EAST_URL + "?" + urllib.parse.urlencode(params), EAST_HEADERS)
            counter["eastmoney"] += 1; time.sleep(0.25)
            persist_cache(path, params, payload)
        if payload.get("success") is not True or payload.get("code") not in (0, "0"):
            raise RuntimeError(f"STAGE17A_BLOCKED_DATA:{report}:{report_date}:{payload.get('message')}")
        provider_result = payload.get("result") or {}
        pages = int(provider_result.get("pages") or 0)
        if expected_pages is None: expected_pages = pages
        if pages != expected_pages: raise RuntimeError(f"STAGE17A_PAGE_COUNT_DRIFT:{report}:{report_date}")
        result.extend(provider_result.get("data") or [])
        page += 1
    return result


def action_pages(cache_root: Path, year: int, counter: dict[str, int]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    page, expected_pages = 1, None
    while expected_pages is None or page <= expected_pages:
        path = cache_root / "eastmoney" / f"RPT_SHAREBONUS_DET__{year}__{page}.json"
        payload = cached(path)
        params = {"reportName": "RPT_SHAREBONUS_DET", "columns": "ALL",
                  "filter": f"(REPORT_DATE>='{year}-01-01')(REPORT_DATE<='{year}-12-31')",
                  "pageSize": "500", "pageNumber": str(page), "sortColumns": "SECURITY_CODE,PLAN_NOTICE_DATE",
                  "sortTypes": "1,1", "source": "WEB", "client": "WEB"}
        if payload is None:
            payload = fetch_json(EAST_URL + "?" + urllib.parse.urlencode(params), EAST_HEADERS)
            counter["eastmoney"] += 1; time.sleep(0.25); persist_cache(path, params, payload)
        if payload.get("success") is not True: raise RuntimeError(f"STAGE17A_BLOCKED_DATA:ACTIONS:{year}:{payload.get('message')}")
        provider_result = payload.get("result") or {}; pages = int(provider_result.get("pages") or 0)
        if expected_pages is None: expected_pages = pages
        if pages != expected_pages: raise RuntimeError(f"STAGE17A_PAGE_COUNT_DRIFT:ACTIONS:{year}")
        result.extend(provider_result.get("data") or []); page += 1
    return result


def rows_of(result: Any) -> dict[str, Any]:
    rows: list[list[str]] = []
    if result.error_code == "0":
        while result.next(): rows.append(result.get_row_data())
    return {"errorCode": result.error_code, "errorMessage": result.error_msg,
            "fields": list(result.fields), "rows": rows}


def physical_path(root: Path, identity: str) -> Path:
    return root / identity.replace("|", "__") / "partition.json"


def materialise(path: Path, partition: dict[str, Any], value: Any, lineage: dict[str, Any], plan_sha: str = PLAN_SHA,
                allow_preopen_rewrite: bool = False) -> None:
    if path.exists():
        envelope = json.loads(path.read_text(encoding="utf-8"))
        valid_existing = envelope.get("partition") == partition and envelope.get("valueSha256") == sha(canonical(envelope.get("value")))
        if valid_existing and envelope.get("value") == value:
            return
        if not allow_preopen_rewrite:
            raise RuntimeError(f"STAGE17A_PHYSICAL_PARTITION_DRIFT:{partition['identity']}")
    atomic(path, canonical({"schemaVersion": "dlv3.stage17a-physical-partition.v1", "partition": partition,
                            "value": value, "valueSha256": sha(canonical(value)), "lineage": lineage,
                            "planSha256": plan_sha, "authorizationSha256": AUTH_SHA}))


def sanitize_eastmoney(value: Any) -> Any:
    """Drop provider transport timestamps that are not market facts.

    `EITIME` and `UPDATE_DATE` describe when Eastmoney refreshed a response,
    not when the underlying report/action became visible.  Keeping them would
    violate the Stage 17A physical-date boundary even though NOTICE_DATE and
    REPORT_DATE remain correctly PIT-reconstructable.
    """
    if isinstance(value, list): return [sanitize_eastmoney(item) for item in value]
    if isinstance(value, dict):
        return {key: sanitize_eastmoney(item) for key, item in value.items()
                if key not in {"EITIME", "UPDATE_DATE"}}
    return value


def row_is_in_physical_domain(row: dict[str, Any]) -> bool:
    """Exclude later restatements/announcements from the unopened domain."""
    for key, value in row.items():
        if (key.endswith("DATE") or key in {"NOTICE_DATE", "REPORTDATE"}) and isinstance(value, str):
            token = value[:10]
            if len(token) == 10 and token[4] == "-" and token > "2017-12-31": return False
    return True


def pit_security_master(fields: list[str], row: list[str] | None) -> dict[str, Any]:
    """Retain only identity/listing facts knowable by the 2017 boundary.

    BaoStock's no-date security-master endpoint returns today's name, status and
    eventual delisting date.  Those are current-label leakage for this unopened
    domain.  Historical membership supplies the PIT constituent state; this
    partition therefore keeps only code and IPO date.
    """
    if row is None: return {"fields": ["code", "ipoDate"], "row": None}
    return {"fields": ["code", "ipoDate"], "row": [row[fields.index("code")], row[fields.index("ipoDate")]]}


def acquire_eastmoney(root: Path, plan: dict[str, Any], counter: dict[str, int]) -> None:
    cache = root / "provider-cache"; physical = root / "physical-staging"
    parts = plan["partitions"]
    by_id = {row["identity"]: row for row in parts}
    symbols = plan["symbols"]
    # Report-date batches preserve provider notice/update dates; absent securities become valid-empty.
    for year in range(2010, 2018):
        for quarter in range(1, 5):
            month, day = quarter * 3, 31 if quarter in (1, 4) else 30
            report_date = f"{year}-{month:02d}-{day:02d}"
            summary = [row for row in sanitize_eastmoney(east_pages(cache, "RPT_LICO_FN_CPD", "REPORTDATE", report_date, counter))
                       if row_is_in_physical_domain(row)]
            cash = [row for row in sanitize_eastmoney(east_pages(cache, "RPT_DMSK_FN_CASHFLOW", "REPORT_DATE", report_date, counter))
                    if row_is_in_physical_domain(row)]
            summaries = {str(row.get("SECURITY_CODE")): row for row in summary}
            cash_rows = {str(row.get("SECURITY_CODE")): row for row in cash}
            for symbol in symbols:
                identity = f"pit_fundamentals|{symbol}|{year}Q{quarter}"
                value = {"reportDate": report_date, "summary": summaries.get(symbol), "cashflow": cash_rows.get(symbol), "capitalHistory": None}
                materialise(physical_path(physical, identity), by_id[identity], value,
                            {"provider": "eastmoney_public_datacenter", "reports": ["RPT_LICO_FN_CPD", "RPT_DMSK_FN_CASHFLOW"]},
                            allow_preopen_rewrite=True)
        actions = [row for row in sanitize_eastmoney(action_pages(cache, year, counter)) if row_is_in_physical_domain(row)]
        grouped: dict[str, list[dict[str, Any]]] = {}
        for row in actions: grouped.setdefault(str(row.get("SECURITY_CODE")), []).append(row)
        for symbol in symbols:
            identity = f"company_actions|{symbol}|{year}"
            materialise(physical_path(physical, identity), by_id[identity], grouped.get(symbol, []),
                        {"provider": "eastmoney_public_datacenter", "report": "RPT_SHAREBONUS_DET"},
                        allow_preopen_rewrite=True)


def acquire_baostock(root: Path, plan: dict[str, Any], counter: dict[str, int]) -> None:
    import baostock as bs
    from baostock.util.socketutil import get_default_socket
    physical = root / "physical-staging"; cache = root / "provider-cache" / "baostock"
    by_id = {row["identity"]: row for row in plan["partitions"]}
    login = bs.login()
    if login.error_code != "0": raise RuntimeError(f"STAGE17A_BLOCKED_DATA:BAOSTOCK_LOGIN:{login.error_msg}")
    get_default_socket().settimeout(30)
    def request_rows(call: Any, identity: str) -> dict[str, Any]:
        last: Exception | None = None
        for delay in (2, 5, 10):
            started = time.monotonic()
            try:
                response = rows_of(call())
                counter["baostock"] += 1
                elapsed = time.monotonic() - started
                if elapsed < 1: time.sleep(1 - elapsed)
                if response["errorCode"] == "0": return response
                last = RuntimeError(f"{response['errorCode']}:{response['errorMessage']}")
            except Exception as exc:
                last = exc
                try: get_default_socket().close()
                except Exception: pass
                relogin = bs.login()
                if relogin.error_code != "0": last = RuntimeError(f"BAOSTOCK_RELOGIN:{relogin.error_msg}")
                else: get_default_socket().settimeout(30)
            time.sleep(delay)
        raise RuntimeError(f"STAGE17A_BLOCKED_DATA:{identity}:{last}")
    try:
        # One whole-window response per security/basis, then split to the frozen annual partitions.
        for symbol_index, symbol in enumerate(plan["symbols"], start=1):
            code = next(row["query"]["code"] for row in plan["partitions"] if row["identity"] == f"prices_raw|{symbol}|2010")
            for domain, adjustflag in (("prices_raw", "3"),):
                cache_path = cache / f"{domain}__{symbol}.json"
                response = cached(cache_path)
                request = {"endpoint": "query_history_k_data_plus", "code": code, "from": "2010-01-01", "to": "2017-12-31", "adjustflag": adjustflag, "fields": FIELDS}
                if response is None:
                    response = request_rows(lambda: bs.query_history_k_data_plus(code, FIELDS, start_date="2010-01-01", end_date="2017-12-31", frequency="d", adjustflag=adjustflag), f"{domain}:{symbol}")
                    persist_cache(cache_path, request, response)
                if response["errorCode"] != "0": raise RuntimeError(f"STAGE17A_BLOCKED_DATA:{domain}:{symbol}:{response['errorMessage']}")
                date_index = response["fields"].index("date")
                for year in range(2010, 2018):
                    identity = f"{domain}|{symbol}|{year}"
                    rows = [row for row in response["rows"] if row[date_index].startswith(str(year))]
                    materialise(physical_path(physical, identity), by_id[identity], {"fields": response["fields"], "rows": rows},
                                {"provider": "baostock_public_api", "wholeWindowRequest": request})
            print(f"PRICE {symbol_index}/{len(plan['symbols'])} {symbol}", flush=True)
        # One dated all-market industry response per frozen decision date.
        for index, date in enumerate(plan["decisionDates"], start=1):
            identity = f"pit_industry_snapshot|{date}"; cache_path = cache / f"industry__{date}.json"
            response = cached(cache_path); request = {"endpoint": "query_stock_industry", "date": date}
            if response is None:
                response = request_rows(lambda: bs.query_stock_industry(date=date), f"industry:{date}"); persist_cache(cache_path, request, response)
            if response["errorCode"] != "0": raise RuntimeError(f"STAGE17A_BLOCKED_DATA:INDUSTRY:{date}")
            materialise(physical_path(physical, identity), by_id[identity], response, {"provider": "baostock_public_api", "request": request})
            print(f"INDUSTRY {index}/{len(plan['decisionDates'])} {date}", flush=True)
        # BaoStock supports a single no-code security-master query.
        master_path = cache / "security_master__all.json"; master = cached(master_path); request = {"endpoint": "query_stock_basic", "code": ""}
        if master is None:
            master = request_rows(lambda: bs.query_stock_basic(), "security_master:all"); persist_cache(master_path, request, master)
        fields = master["fields"]; code_index = fields.index("code"); rows = {row[code_index][3:]: row for row in master["rows"]}
        for symbol in plan["symbols"]:
            identity = f"security_master|{symbol}"
            materialise(physical_path(physical, identity), by_id[identity], pit_security_master(fields, rows.get(symbol)),
                        {"provider": "baostock_public_api", "request": request}, allow_preopen_rewrite=True)
    finally: bs.logout()


def acquire_industry_isolated(root: Path, plan: dict[str, Any], counter: dict[str, int], shard_index: int = 0, shard_count: int = 1) -> None:
    """Use a fresh BaoStock socket per large all-market industry response.

    The provider occasionally leaves a long-lived socket waiting indefinitely
    after several large responses.  A fresh, single in-flight public session
    preserves the frozen rate/concurrency policy and gives each request a hard
    30-second boundary.
    """
    import baostock as bs
    from baostock.util.socketutil import get_default_socket
    physical=root/"physical-staging";cache=root/"provider-cache"/"baostock";by_id={r["identity"]:r for r in plan["partitions"]}
    selected_days = [(index, day) for index, day in enumerate(plan["decisionDates"], start=1)
                     if (index - 1) % shard_count == shard_index]
    for index, day in selected_days:
        identity=f"pit_industry_snapshot|{day}";path=cache/f"industry__{day}.json";response=cached(path);request={"endpoint":"query_stock_industry","date":day}
        if response is None:
            last:Exception|None=None
            for delay in (2,5,10):
                try:
                    login=bs.login()
                    if login.error_code!="0":raise RuntimeError(login.error_msg)
                    get_default_socket().settimeout(30);started=time.monotonic();response=rows_of(bs.query_stock_industry(date=day));counter["baostock"]+=1
                    elapsed=time.monotonic()-started
                    if elapsed<1:time.sleep(1-elapsed)
                    if response["errorCode"]!="0":raise RuntimeError(response["errorMessage"])
                    persist_cache(path,request,response);break
                except Exception as exc:last=exc;time.sleep(delay)
                finally:
                    try:get_default_socket().close()
                    except Exception:pass
            if response is None or response.get("errorCode")!="0":raise RuntimeError(f"STAGE17A_BLOCKED_DATA:INDUSTRY:{day}:{last}")
        materialise(physical_path(physical,identity),by_id[identity],response,{"provider":"baostock_public_api","request":request})
        print(f"INDUSTRY {index}/{len(plan['decisionDates'])} {day}",flush=True)
    # One isolated all-market master request.
    master_path=cache/"security_master__all.json";master=cached(master_path);request={"endpoint":"query_stock_basic","code":""}
    if master is None:
        login=bs.login()
        if login.error_code!="0":raise RuntimeError(f"STAGE17A_BLOCKED_DATA:MASTER_LOGIN:{login.error_msg}")
        try:get_default_socket().settimeout(30);master=rows_of(bs.query_stock_basic());counter["baostock"]+=1;persist_cache(master_path,request,master)
        finally:get_default_socket().close()
    fields=master["fields"];ci=fields.index("code");rows={r[ci][3:]:r for r in master["rows"]}
    for symbol in plan["symbols"]:
        identity=f"security_master|{symbol}";materialise(physical_path(physical,identity),by_id[identity],pit_security_master(fields,rows.get(symbol)),{"provider":"baostock_public_api","request":request},allow_preopen_rewrite=True)


def derive_signal(root: Path, plan: dict[str, Any]) -> None:
    """Create a total-return signal index from raw closes and explicit actions.

    The signal is deliberately not an execution price.  On an ex-date its return
    is `(rawClose*(1+stock+transfer)+cash)/previousRawClose`; otherwise it is the
    ordinary raw-close return.  This is invariant to an arbitrary index base.
    """
    physical = root / "physical-staging"; by_id = {row["identity"]: row for row in plan["partitions"]}
    for index, symbol in enumerate(plan["symbols"], start=1):
        action_rows: list[dict[str, Any]] = []
        for year in range(2010, 2018):
            action_envelope = json.loads(physical_path(physical, f"company_actions|{symbol}|{year}").read_text(encoding="utf-8"))
            action_rows.extend(action_envelope["value"])
        actions: dict[str, tuple[float, float]] = {}
        for row in action_rows:
            ex = str(row.get("EX_DIVIDEND_DATE") or "")[:10]
            if not ex: continue
            cash = float(row.get("PRETAX_BONUS_RMB") or 0) / 10.0
            stock = (float(row.get("BONUS_RATIO") or 0) + float(row.get("IT_RATIO") or 0)) / 10.0
            old = actions.get(ex, (0.0, 0.0)); actions[ex] = (old[0] + cash, old[1] + stock)
        raw_rows: list[list[str]] = []; fields: list[str] | None = None
        for year in range(2010, 2018):
            raw_envelope = json.loads(physical_path(physical, f"prices_raw|{symbol}|{year}").read_text(encoding="utf-8"))
            fields = raw_envelope["value"]["fields"]; raw_rows.extend(raw_envelope["value"]["rows"])
        assert fields is not None
        di, ci = fields.index("date"), fields.index("close")
        signal_rows: list[list[str]] = []; previous_raw: float | None = None; signal = 1.0
        for row in sorted(raw_rows, key=lambda item: item[di]):
            close = float(row[ci]) if row[ci] else 0.0
            if previous_raw and close > 0:
                cash, stock = actions.get(row[di], (0.0, 0.0))
                signal *= (close * (1.0 + stock) + cash) / previous_raw
            if close > 0: previous_raw = close
            signal_rows.append([row[di], row[1], format(signal, ".12f"), "raw_plus_explicit_actions"])
        for year in range(2010, 2018):
            identity = f"prices_qfq_signal|{symbol}|{year}"
            rows = [row for row in signal_rows if row[0].startswith(str(year))]
            materialise(physical_path(physical, identity), by_id[identity],
                        {"fields": ["date", "code", "signalClose", "basis"], "rows": rows},
                        {"provider": "derived_from_baostock_raw_and_verified_actions", "formula": "total_return_index.v1"})
        print(f"SIGNAL {index}/{len(plan['symbols'])} {symbol}", flush=True)


def materialise_benchmarks(root: Path) -> None:
    plan_bytes = (root / "physical-acquisition-plan.v3.json").read_bytes()
    if sha(plan_bytes) != FINAL_PLAN_SHA: raise RuntimeError("STAGE17A_FINAL_PHYSICAL_PLAN_MISMATCH")
    plan = json.loads(plan_bytes); by_id = {row["identity"]: row for row in plan["partitions"]}
    physical = root / "physical-staging"
    for arm, code in (("B0", "H00300"), ("B1", "H20269")):
        identity = f"benchmark_total_return|{arm}|{code}"
        source = root / "metadata-staging" / f"benchmark_identity__{arm}__{code}" / "response.json"
        raw = source.read_bytes(); envelope = json.loads(raw)
        response = envelope["response"]
        rows = [row for row in response.get("data", []) if "20100101" <= str(row.get("tradeDate")) <= "20171231"]
        materialise(physical_path(physical, identity), by_id[identity], rows,
                    {"provider": "csindex_official_public", "sourceRelativePath": str(source.relative_to(root)), "sourceSha256": sha(raw)}, FINAL_PLAN_SHA)


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--execute-network", action="store_true")
    parser.add_argument("--phase", choices=("eastmoney", "baostock", "industry", "derive", "benchmarks", "all"), default="all")
    parser.add_argument("--industry-shard-index", type=int, default=0)
    parser.add_argument("--industry-shard-count", type=int, default=1)
    args = parser.parse_args()
    if args.industry_shard_count < 1 or not 0 <= args.industry_shard_index < args.industry_shard_count:
        parser.error("industry shard must satisfy 0 <= index < count")
    if not args.execute_network: raise RuntimeError("STAGE17A_NETWORK_EXECUTION_FLAG_REQUIRED")
    backend = Path(__file__).resolve().parents[3]; root = backend / "data/research/dividend-low-vol-stock-v3/stage17a/2010-2017"
    plan_bytes = (root / "physical-acquisition-plan.v2.json").read_bytes()
    if sha(plan_bytes) != PLAN_SHA: raise RuntimeError("STAGE17A_PHYSICAL_PLAN_V2_MISMATCH")
    plan = json.loads(plan_bytes); counter = {"baostock": 0, "eastmoney": 0}
    if args.phase in ("eastmoney", "all"): acquire_eastmoney(root, plan, counter)
    if args.phase in ("baostock", "all"): acquire_baostock(root, plan, counter)
    if args.phase == "industry": acquire_industry_isolated(root, plan, counter, args.industry_shard_index, args.industry_shard_count)
    if args.phase in ("derive", "all"): derive_signal(root, plan)
    if args.phase in ("benchmarks", "all"): materialise_benchmarks(root)
    # The staging root deliberately contains tens of thousands of immutable
    # partitions.  Enumerating that wide NTFS directory is disproportionately
    # expensive under WSL, so completion is checked against the frozen plan's
    # exact identities.  The first-value-open step still performs the one
    # authoritative extra/missing directory check before consuming values.
    final_plan = json.loads((root / "physical-acquisition-plan.v3.json").read_bytes())
    complete = sum(1 for row in final_plan["partitions"]
                   if physical_path(root / "physical-staging", row["identity"]).exists())
    summary = {"schemaVersion": "dlv3.stage17a-physical-acquisition-summary.v1", "status": "PHYSICAL_ACQUIRED" if complete == 33329 else "PHYSICAL_PARTIAL_RESUMABLE",
               "expectedPartitions": 33329, "completedPartitions": complete, "networkCallsThisInvocation": counter,
               "planSha256": FINAL_PLAN_SHA, "valueOpens": 0, "holdoutReads": 0, "productionTouches": 0}
    atomic(root / "physical-acquisition-summary.json", canonical(summary)); print(json.dumps(summary, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__": raise SystemExit(main())
