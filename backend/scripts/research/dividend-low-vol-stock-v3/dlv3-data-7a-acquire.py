#!/usr/bin/env python3
"""DLV3-800 / Stage 7A — the public, free, credential-free data acquisition.

Authority
---------
  08_STAGE7A_FROZEN_DATA_CONTRACT.md  (§3 domains, §5 date bases)
  06_STAGE7_FROZEN_IMPLEMENTATION_CONTRACT.md  (§1 input closure)
  docs/audits/.../campaign/DLV3-POST-G6-DEV-20261026T115514Z/authorization-receipt.json
      ("networkScope": stage7AOnly, publicFreeNoCredential,
       latestAllowedValueDate 2024-09-30)

The script never reads the final hold-out, never reads a mixed-date G3/G4 value
JSON and never touches the production database. Every provider is public and
credential-free:

  * BaoStock  (baostock.com)      — membership, security master, raw OHLC,
                                    profit/cash flow fundamentals, dividends
  * CNINFO    (webapi.cninfo.com.cn) — historical industry classification
  * CSI index (csindex.com.cn)   — the B0/B1 total-return benchmarks and the
                                    negative price-index control

Every partition is written as:

    <root>/<domain>/<partitionKey>/metadata.json   (written FIRST)
    <root>/<domain>/<partitionKey>/payload.json    (the value, written after)

The metadata declares the ACCESS GATE (`dateBasis`, `declaredFrom`,
`declaredTo`) before the value exists, so the Stage 7A capability adapter can
prove the date bound before it opens a value.

The plan of every domain is written to `<root>/<domain>/plan.json` BEFORE the
first value of that domain is fetched: the expected identity set always
precedes the value read.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import multiprocessing as mp
import os
import pathlib
import sys
import threading
import time
import traceback
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any

# The inherited owner-lock proof (STAGE7A_R1_CORRECTIVE_PROMPT.md §2). The
# module name carries a hyphen, so it is loaded explicitly.
_LOCK_SPEC = importlib.util.spec_from_file_location(
    "dlv3_data_7a_lock", pathlib.Path(__file__).resolve().with_name("dlv3-data-7a-lock.py"))
if _LOCK_SPEC is None or _LOCK_SPEC.loader is None:  # pragma: no cover
    raise SystemExit("STAGE7A_OWNER_LOCK_IO: the owner-lock helper could not be loaded")
_LOCK_MODULE = importlib.util.module_from_spec(_LOCK_SPEC)
_LOCK_SPEC.loader.exec_module(_LOCK_MODULE)
require_inherited_lock = _LOCK_MODULE.require_inherited_lock

# when true, a partition that already carries a payload is NEVER rewritten
ONLY_MISSING = False

CUTOFF = "2024-09-30"
PREHEAT_FROM = "2020-10-01"
REPORT_YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024]
# The last ANNUAL report visible at the cutoff is the FY2023 annual report
# (published in 2024). The FY2024 annual report is published in 2025 and may
# therefore never enter the Stage 7A candidate.
FUNDAMENTAL_YEARS = [2018, 2019, 2020, 2021, 2022, 2023]
ACTION_YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024]
MEMBERSHIP_SNAPSHOTS = [
    "2018-06-30", "2018-12-31", "2019-06-30", "2019-12-31",
    "2020-06-30", "2020-12-31", "2021-06-30", "2021-12-31",
    "2022-06-30", "2022-12-31", "2023-06-30", "2023-12-31", "2024-06-30",
]

RAW_OHLC_FIELDS = [
    "date", "code", "open", "high", "low", "close", "preclose",
    "volume", "amount", "tradestatus", "isST", "adjustflag",
]

CSI_PERF_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
CSI_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "Referer": "https://www.csindex.com.cn/",
}


# ---------------------------------------------------------------------------
# primitives
# ---------------------------------------------------------------------------

def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_atomic(path: pathlib.Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(canonical(value))
    os.replace(temp, path)


LOG_LOCK = threading.Lock()


def append_jsonl(path: pathlib.Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with LOG_LOCK:
        with path.open("ab") as handle:
            handle.write(canonical(value))
            handle.flush()
            os.fsync(handle.fileno())


def partition_dir(root: pathlib.Path, domain: str, key: str) -> pathlib.Path:
    return root / domain / key


def write_partition(
    root: pathlib.Path,
    domain: str,
    key: str,
    metadata: dict,
    rows: list[dict] | None,
    failure_state: str | None = None,
    error: str | None = None,
) -> dict:
    """Write the metadata FIRST, then the value. Returns the outcome record."""
    directory = partition_dir(root, domain, key)
    if ONLY_MISSING and (directory / "payload.json").exists():
        # the partition is complete: it is never rewritten, and it is never
        # degraded into a failure state by a later provider run
        return {
            "domain": domain,
            "partitionKey": key,
            "state": "resumed",
            "rowCount": len(json.loads((directory / "payload.json").read_text("utf-8")).get("rows", [])),
        }
    directory.mkdir(parents=True, exist_ok=True)
    meta = {
        "schemaVersion": "dlv3.stage7a.partition-metadata.v1",
        "partitionKey": key,
        "domain": domain,
        "requestedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        **metadata,
    }
    if rows is None:
        meta["failureState"] = failure_state or "failed_transient"
        meta["error"] = error
    write_atomic(directory / "metadata.json", meta)
    if rows is None:
        return {
            "domain": domain,
            "partitionKey": key,
            "state": failure_state or "failed_transient",
            "rowCount": 0,
            "error": error,
            "path": str((directory / "payload.json").relative_to(root).as_posix()),
        }
    write_atomic(
        directory / "payload.json",
        {
            "schemaVersion": "dlv3.stage7a.partition-payload.v1",
            "partitionKey": key,
            "domain": domain,
            "rowCount": len(rows),
            "rows": rows,
        },
    )
    return {
        "domain": domain,
        "partitionKey": key,
        "state": "valid" if rows else "valid_empty",
        "rowCount": len(rows),
        "path": str((directory / "payload.json").relative_to(root).as_posix()),
    }


def plan_partition(root: pathlib.Path, domain: str, key: str) -> None:
    """Record one planned partition key BEFORE its value is fetched.

    The marker is one file per key, so parallel workers never race on a
    read-modify-write of a shared plan document.
    """
    write_atomic(
        root / domain / "plan" / f"{key}.json",
        {"schemaVersion": "dlv3.stage7a.plan-marker.v1", "domain": domain, "partitionKey": key},
    )


def has_payload(root: pathlib.Path, domain: str, key: str) -> bool:
    return (root / domain / key / "payload.json").exists()


def symbol_partition_keys(symbol: str) -> list[tuple[str, str]]:
    """The (domain, partitionKey) pairs a symbol owns."""
    keys: list[tuple[str, str]] = [("security_master", f"security_master|{symbol}")]
    for year in sorted({PREHEAT_FROM[:4], "2021", "2022", "2023", "2024"}):
        keys.append(("raw_ohlc", f"raw_ohlc|{symbol}|{year}"))
    for domain in ("fundamentals_profit", "fundamentals_cashflow"):
        for year in FUNDAMENTAL_YEARS:
            keys.append((domain, f"{domain}|{symbol}|{year}"))
    for year in ACTION_YEARS:
        keys.append(("corporate_actions", f"corporate_actions|{symbol}|{year}"))
    keys.append(("industry", f"industry|{symbol}"))
    return keys


def symbol_complete(root: pathlib.Path, symbol: str) -> bool:
    """True when every partition of the symbol already carries its payload.

    The acquisition is resumable: a provider outage never costs the work that
    was already persisted, and a partition is never fetched twice.
    """
    for domain, key in symbol_partition_keys(symbol):
        payload = root / domain / key / "payload.json"
        if not payload.exists():
            return False
    return True


def symbol_to_baostock(symbol: str) -> str:
    if symbol.startswith(("6", "9")):
        return "sh." + symbol
    if symbol.startswith(("0", "3")):
        return "sz." + symbol
    if symbol.startswith("8"):
        return "bj." + symbol
    if symbol.startswith("5"):
        return "sh." + symbol
    return "sh." + symbol


# ---------------------------------------------------------------------------
# BaoStock session
# ---------------------------------------------------------------------------

LOGIN_ATTEMPTS = 5


def bs_login(attempts: int | None = None) -> None:
    """Open one BaoStock session.

    The provider refuses concurrent sessions from one address and refuses
    sessions while it is busy, so the login is retried with a backoff.
    """
    import baostock as bs

    last = "unknown"
    effective = attempts if attempts is not None else LOGIN_ATTEMPTS
    for attempt in range(1, effective + 1):
        try:
            result = bs.login()
            if result.error_code == "0":
                return
            last = f"{result.error_code}: {result.error_msg}"
        except Exception as exc:  # noqa: BLE001
            last = f"{type(exc).__name__}: {exc}"
        time.sleep(min(15 * attempt, 90))
    raise RuntimeError(f"BaoStock login failed after {effective} attempts: {last}")


def bs_rows(result_set) -> list[dict]:
    fields = list(result_set.fields)
    rows: list[dict] = []
    while result_set.next():
        values = result_set.get_row_data()
        rows.append(dict(zip(fields, values)))
    return rows


def bs_query(fn, attempts: int = 3) -> list[dict]:
    import baostock as bs

    last_error = ""
    for attempt in range(1, attempts + 1):
        try:
            result_set = fn(bs)
            if result_set.error_code != "0":
                last_error = f"{result_set.error_code}: {result_set.error_msg}"
            else:
                return bs_rows(result_set)
        except Exception as exc:  # noqa: BLE001 - the failure is recorded
            last_error = f"{type(exc).__name__}: {exc}"
        time.sleep(1.0 * attempt)
    raise RuntimeError(last_error or "provider query failed")


# ---------------------------------------------------------------------------
# worker: one symbol, all of its domains
# ---------------------------------------------------------------------------

_WORKER: dict[str, Any] = {}


def _init_worker(root_str: str, log_path: str) -> None:
    _WORKER["root"] = pathlib.Path(root_str)
    _WORKER["log"] = pathlib.Path(log_path)
    _WORKER["session"] = False
    try:
        bs_login()
        _WORKER["session"] = True
    except Exception as exc:  # noqa: BLE001 - the provider may refuse the session
        print(f"worker session unavailable: {exc}", flush=True)


def worker_session() -> bool:
    """Ensure the worker holds a provider session, reopening it when needed."""
    if _WORKER.get("session"):
        return True
    try:
        bs_login(attempts=1)
        _WORKER["session"] = True
    except Exception:  # noqa: BLE001
        return False
    return True


def acquire_symbol(task: tuple[str, str]) -> dict:
    """Fetch the security master, the raw OHLC, the fundamentals and the
    corporate actions of ONE symbol. The partition plan is written first."""
    symbol, code_symbol = task
    root: pathlib.Path = _WORKER["root"]
    log: pathlib.Path = _WORKER["log"]
    outcomes: list[dict] = []
    started = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")

    def note(part: dict) -> None:
        outcomes.append(part)
        append_jsonl(log, {"at": started, "symbol": symbol, **part})

    if symbol_complete(root, symbol):
        return {"symbol": symbol, "partitions": 0, "resumed": True}

    if not worker_session():
        # The provider refused the session. The symbol keeps its planned
        # partitions (they stay `missing`), so the denominator never shrinks.
        return {"symbol": symbol, "partitions": 0, "providerUnavailable": True}

    # --- security master -------------------------------------------------
    key = f"security_master|{symbol}"
    plan_partition(root, "security_master", key)
    if not has_payload(root, "security_master", key):
        try:
            rows = bs_query(lambda bs: bs.query_stock_basic(code=code_symbol))
            note(write_partition(root, "security_master", key, {
                "dateBasis": "availableAt",
                "declaredFrom": "1990-01-01",
                "declaredTo": CUTOFF,
                "provider": "baostock",
                "endpoint": "query_stock_basic",
                "semantics": "listing identity: ipoDate, outDate, type, status",
                "symbol": symbol,
                "baostockSymbol": code_symbol,
            }, rows))
        except Exception as exc:  # noqa: BLE001
            note(write_partition(root, "security_master", key, {
                "dateBasis": "availableAt",
                "declaredFrom": "1990-01-01",
                "declaredTo": CUTOFF,
                "provider": "baostock",
                "endpoint": "query_stock_basic",
                "semantics": "listing identity: ipoDate, outDate, type, status",
                "symbol": symbol,
                "baostockSymbol": code_symbol,
            }, None, "failed_transient", f"{type(exc).__name__}: {exc}"))

    # --- raw OHLC --------------------------------------------------------
    ohlc_years = sorted({PREHEAT_FROM[:4], "2021", "2022", "2023", "2024"})
    missing_ohlc_years = [year for year in ohlc_years
                          if not has_payload(root, "raw_ohlc", f"raw_ohlc|{symbol}|{year}")]
    rows: list[dict] = []
    ohlc_error = None
    if missing_ohlc_years:
        try:
            rows = bs_query(lambda bs: bs.query_history_k_data_plus(
                code_symbol,
                ",".join(RAW_OHLC_FIELDS),
                start_date=PREHEAT_FROM,
                end_date=CUTOFF,
                frequency="d",
                adjustflag="3",
            ))
        except Exception as exc:  # noqa: BLE001
            rows = []
            ohlc_error = str(exc)

    by_year: dict[str, list[dict]] = {}
    for row in rows:
        year = row["date"][:4]
        by_year.setdefault(year, []).append(row)

    for year in ohlc_years:
        declared_from = PREHEAT_FROM if year == "2020" else f"{year}-01-01"
        declared_to = CUTOFF if year == "2024" else f"{year}-12-31"
        key = f"raw_ohlc|{symbol}|{year}"
        plan_partition(root, "raw_ohlc", key)
        if has_payload(root, "raw_ohlc", key):
            continue
        if ohlc_error is not None:
            note(write_partition(root, "raw_ohlc", key, {
                "dateBasis": "tradeDate",
                "declaredFrom": declared_from,
                "declaredTo": declared_to,
                "provider": "baostock",
                "endpoint": "query_history_k_data_plus",
                "semantics": "raw unadjusted OHLC (adjustflag=3)",
                "adjustflag": "3",
                "symbol": symbol,
                "baostockSymbol": code_symbol,
            }, None, "failed_transient", ohlc_error))
            continue
        year_rows = by_year.get(year, [])
        note(write_partition(root, "raw_ohlc", key, {
            "dateBasis": "tradeDate",
            "declaredFrom": declared_from,
            "declaredTo": declared_to,
            "provider": "baostock",
            "endpoint": "query_history_k_data_plus",
            "semantics": "raw unadjusted OHLC (adjustflag=3)",
            "adjustflag": "3",
            "symbol": symbol,
            "baostockSymbol": code_symbol,
        }, year_rows))

    # --- fundamentals: profit and cash flow, per report year -------------
    for domain, endpoint, fields in (
        ("fundamentals_profit", "query_profit_data", "profit"),
        ("fundamentals_cashflow", "query_cash_flow_data", "cashflow"),
    ):
        for year in FUNDAMENTAL_YEARS:
            key = f"{domain}|{symbol}|{year}"
            plan_partition(root, domain, key)
            if has_payload(root, domain, key):
                continue
            metadata = {
                "dateBasis": "availableAt",
                "declaredFrom": f"{year}-01-01",
                "declaredTo": min(f"{year + 1}-12-31", CUTOFF),
                "provider": "baostock",
                "endpoint": endpoint,
                "semantics": "availableAt=pubDate, reportPeriod=statDate",
                "symbol": symbol,
                "baostockSymbol": code_symbol,
                "reportYear": str(year),
            }
            try:
                if fields == "profit":
                    rows = bs_query(lambda bs, y=year: bs.query_profit_data(code=code_symbol, year=y, quarter=4))
                else:
                    rows = bs_query(lambda bs, y=year: bs.query_cash_flow_data(code=code_symbol, year=y, quarter=4))
                note(write_partition(root, domain, key, metadata, rows))
            except Exception as exc:  # noqa: BLE001
                note(write_partition(root, domain, key, metadata, None, "failed_transient", f"{type(exc).__name__}: {exc}"))

    # --- corporate actions, per provider report year ---------------------
    for year in ACTION_YEARS:
        key = f"corporate_actions|{symbol}|{year}"
        plan_partition(root, "corporate_actions", key)
        if has_payload(root, "corporate_actions", key):
            continue
        metadata = {
            "dateBasis": "announcementDate",
            "declaredFrom": f"{year}-01-01",
            "declaredTo": min(f"{year}-12-31", CUTOFF),
            "provider": "baostock",
            "endpoint": "query_dividend_data",
            "semantics": "announcement/record/ex/pay/stockMarket dates, cash before tax, stock and reserve shares",
            "symbol": symbol,
            "baostockSymbol": code_symbol,
            "reportYear": str(year),
        }
        try:
            rows = bs_query(lambda bs, y=year: bs.query_dividend_data(code=code_symbol, year=str(y), yearType="report"))
            note(write_partition(root, "corporate_actions", key, metadata, rows))
        except Exception as exc:  # noqa: BLE001
            note(write_partition(root, "corporate_actions", key, metadata, None, "failed_transient", f"{type(exc).__name__}: {exc}"))

    return {"symbol": symbol, "partitions": len(outcomes)}


# ---------------------------------------------------------------------------
# industry (CNINFO, thread pool, no BaoStock session)
# ---------------------------------------------------------------------------

def industry_records(symbol: str) -> list[dict]:
    import akshare as ak

    frame = ak.stock_industry_change_cninfo(symbol=symbol, start_date="19900101", end_date=CUTOFF.replace("-", ""))
    records: list[dict] = []
    for row in frame.to_dict("records"):
        change = row.get("变更日期")
        if change is None:
            continue
        if hasattr(change, "isoformat"):
            change = change.isoformat()
        records.append({
            "symbol": symbol,
            "changeDate": str(change)[:10],
            "classificationStandardCode": str(row.get("分类标准编码") or ""),
            "classificationStandard": str(row.get("分类标准") or ""),
            "industryCode": str(row.get("行业编码") or ""),
            "level1Name": str(row.get("行业门类") or ""),
            "level2Name": str(row.get("行业次类") or ""),
            "level3Name": str(row.get("行业大类") or ""),
            "level4Name": str(row.get("行业中类") or ""),
        })
    return records


def acquire_industry(task: tuple[str, str]) -> dict:
    symbol, _ = task
    root: pathlib.Path = _WORKER["root"]
    key = f"industry|{symbol}"
    plan_partition(root, "industry", key)
    if has_payload(root, "industry", key):
        return {"domain": "industry", "partitionKey": key, "state": "resumed", "rowCount": 0}
    metadata = {
        "dateBasis": "publishedAt",
        "declaredFrom": "1990-01-01",
        "declaredTo": CUTOFF,
        "provider": "CNINFO",
        "endpoint": "p_stock2110",
        "semantics": "historical industry classification changes; publishedAt is the change date",
        "symbol": symbol,
    }
    try:
        records = industry_records(symbol)
        outcome = write_partition(root, "industry", key, metadata, records)
    except Exception as exc:  # noqa: BLE001
        outcome = write_partition(root, "industry", key, metadata, None, "failed_transient", f"{type(exc).__name__}: {exc}")
    append_jsonl(_WORKER["log"], {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), "symbol": symbol, **outcome})
    return outcome


# ---------------------------------------------------------------------------
# benchmarks (CSI index public endpoint)
# ---------------------------------------------------------------------------

def fetch_index(index_code: str, start: str, end: str, attempts: int = 4) -> tuple[list[dict], bytes]:
    url = f"{CSI_PERF_URL}?indexCode={index_code}&startDate={start.replace('-', '')}&endDate={end.replace('-', '')}"
    last: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers=CSI_HEADERS)
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
            payload = json.loads(raw.decode("utf-8", "replace"))
            if payload.get("code") == "200":
                return payload.get("data") or [], raw
            last = RuntimeError(f"source code {payload.get('code')} msg={payload.get('msg')}")
        except Exception as exc:  # noqa: BLE001
            last = exc
        time.sleep(min(2 ** attempt, 8))
    raise RuntimeError(f"{index_code}: public source unavailable after {attempts} attempts: {last}")


def acquire_benchmarks(root: pathlib.Path, log: pathlib.Path) -> list[dict]:
    outcomes: list[dict] = []
    for code, role, required in (
        ("H00300", "B0", "total_return"),
        ("H20269", "B1", "total_return"),
        ("H30269", "negative_price_index_control", "price_only"),
    ):
        key = f"benchmark|{code}"
        plan_partition(root, "benchmark", key)
        if has_payload(root, "benchmark", key):
            outcomes.append({"domain": "benchmark", "partitionKey": key, "state": "resumed", "rowCount": 0})
            continue
        metadata = {
            "dateBasis": "tradeDate",
            "declaredFrom": PREHEAT_FROM,
            "declaredTo": CUTOFF,
            "provider": "CSI (csindex.com.cn)",
            "endpoint": "index-perf",
            "semantics": f"required semantics: {required}; arm role: {role}",
            "indexCode": code,
            "armRole": role,
            "requiredSemantics": required,
        }
        try:
            data, raw = fetch_index(code, PREHEAT_FROM, CUTOFF)
            names = sorted({
                (str(r.get("indexNameCnAll") or ""), str(r.get("indexNameEnAll") or ""))
                for r in data
            })
            rows = []
            for row in data:
                trade_date = str(row.get("tradeDate") or "")
                if len(trade_date) != 8:
                    continue
                rows.append({
                    "tradeDate": f"{trade_date[:4]}-{trade_date[4:6]}-{trade_date[6:8]}",
                    "close": row.get("close"),
                    "authoritativeNameCn": names[0][0] if names else "",
                    "authoritativeNameEn": names[0][1] if names else "",
                    "indexCode": code,
                })
            outcome = write_partition(root, "benchmark", key, metadata, rows)
            outcome["authoritativeNameCn"] = names[0][0] if names else ""
            outcome["authoritativeNameEn"] = names[0][1] if names else ""
        except Exception as exc:  # noqa: BLE001
            outcome = write_partition(root, "benchmark", key, metadata, None, "failed_transient", str(exc))
        outcomes.append(outcome)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


def acquire_proxy(root: pathlib.Path, log: pathlib.Path) -> dict:
    key = "proxy_series|512890"
    plan_partition(root, "proxy_series", key)
    if has_payload(root, "proxy_series", key):
        return {"domain": "proxy_series", "partitionKey": key, "state": "resumed", "rowCount": 0}
    metadata = {
        "dateBasis": "tradeDate",
        "declaredFrom": PREHEAT_FROM,
        "declaredTo": CUTOFF,
        "provider": "baostock",
        "endpoint": "query_history_k_data_plus",
        "semantics": "512890 public price series; kind=price_proxy; promotionEligible=false",
        "adjustflag": "3",
        "symbol": "512890",
        "baostockSymbol": "sh.512890",
    }
    try:
        rows = bs_query(lambda bs: bs.query_history_k_data_plus(
            "sh.512890",
            ",".join(RAW_OHLC_FIELDS),
            start_date=PREHEAT_FROM,
            end_date=CUTOFF,
            frequency="d",
            adjustflag="3",
        ))
        outcome = write_partition(root, "proxy_series", key, metadata, rows)
    except Exception as exc:  # noqa: BLE001
        outcome = write_partition(root, "proxy_series", key, metadata, None, "failed_transient", str(exc))
    append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcome


def acquire_membership(root: pathlib.Path, log: pathlib.Path) -> list[dict]:
    outcomes: list[dict] = []
    for snapshot_date in MEMBERSHIP_SNAPSHOTS:
        key = f"membership|{snapshot_date}"
        plan_partition(root, "membership", key)
        if has_payload(root, "membership", key):
            outcomes.append({"domain": "membership", "partitionKey": key, "state": "resumed", "rowCount": 0})
            continue
        metadata = {
            "dateBasis": "snapshotDate",
            "declaredFrom": snapshot_date,
            "declaredTo": snapshot_date,
            "provider": "baostock",
            "endpoint": "query_hs300_stocks",
            "semantics": "historical CSI300 membership snapshot",
            "snapshotDate": snapshot_date,
            "indexCode": "HS300",
        }
        try:
            rows = bs_query(lambda bs, d=snapshot_date: bs.query_hs300_stocks(date=d))
            outcome = write_partition(root, "membership", key, metadata, rows)
        except Exception as exc:  # noqa: BLE001
            outcome = write_partition(root, "membership", key, metadata, None)
            outcome["error"] = str(exc)
        outcomes.append(outcome)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


def universe_from_membership(root: pathlib.Path) -> list[str]:
    symbols: set[str] = set()
    for snapshot_date in MEMBERSHIP_SNAPSHOTS:
        payload_path = root / "membership" / f"membership|{snapshot_date}" / "payload.json"
        if not payload_path.exists():
            continue
        payload = json.loads(payload_path.read_text("utf-8"))
        for row in payload.get("rows", []):
            code = row.get("code") if isinstance(row, dict) else None
            if not code:
                continue
            symbols.add(str(code).split(".")[-1])
    return sorted(symbols)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--root", required=True)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--universe-limit", type=int, default=0, help="0 = the full universe")
    parser.add_argument("--login-attempts", type=int, default=5, help="the provider session attempts per worker")
    parser.add_argument("--only-missing", action="store_true",
                        help="acquire only the partitions that have no payload; a complete partition is never rewritten")
    global args
    args = parser.parse_args()
    global LOGIN_ATTEMPTS
    global ONLY_MISSING
    LOGIN_ATTEMPTS = max(1, args.login_attempts)
    ONLY_MISSING = bool(args.only_missing)

    root = pathlib.Path(args.root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    # a child writer may never claim the root: it must prove the inherited
    # owner lock before it writes a single byte
    require_inherited_lock(root)
    log = root / "acquisition-log.jsonl"
    started = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")

    # --- phase 0: membership, benchmarks, proxy (single BaoStock session) --
    phase0_needed = (
        any(not has_payload(root, "membership", f"membership|{d}") for d in MEMBERSHIP_SNAPSHOTS)
        or any(not has_payload(root, "benchmark", f"benchmark|{c}") for c in ("H00300", "H20269", "H30269"))
        or not has_payload(root, "proxy_series", "proxy_series|512890")
    )
    membership: list[dict] = []
    benchmarks: list[dict] = []
    proxy: dict = {"domain": "proxy_series", "partitionKey": "proxy_series|512890", "state": "skipped", "rowCount": 0}
    if phase0_needed:
        bs_login()
        membership = acquire_membership(root, log)
        benchmarks = acquire_benchmarks(root, log)
        proxy = acquire_proxy(root, log)
        try:
            import baostock as bs

            bs.logout()
            from baostock.common import context

            if hasattr(context, "default_socket"):
                delattr(context, "default_socket")
        except Exception:  # noqa: BLE001
            pass

    universe = universe_from_membership(root)
    if not universe:
        # the membership snapshots are not (yet) available: fall back to the
        # security master partitions that were already acquired
        master_root = root / "security_master"
        if master_root.exists():
            for directory in master_root.iterdir():
                if directory.name == "plan" or not directory.is_dir():
                    continue
                universe.append(directory.name.split("|")[-1])
            universe = sorted(set(universe))
    if args.universe_limit:
        universe = universe[: args.universe_limit]
    write_atomic(root / "universe.json", {
        "schemaVersion": "dlv3.stage7a.universe.v1",
        "source": "the union of the CSI300 membership snapshots with snapshotDate <= " + CUTOFF,
        "snapshotDates": MEMBERSHIP_SNAPSHOTS,
        "symbolCount": len(universe),
        "symbols": universe,
    })

    tasks = [(symbol, symbol_to_baostock(symbol)) for symbol in universe]

    # Freeze the complete expected partition denominator BEFORE any per-symbol
    # value request. A provider timeout may leave explicit missing partitions,
    # but it can never make the denominator depend on how far the loop got.
    for symbol in universe:
        for domain, key in symbol_partition_keys(symbol):
            plan_partition(root, domain, key)

    # --- phase 1 + 2: per-symbol acquisition -----------------------------
    workers = max(1, min(args.workers, 8))
    context = mp.get_context("spawn")
    with context.Pool(processes=workers, initializer=_init_worker, initargs=(str(root), str(log))) as pool:
        for _ in pool.imap_unordered(acquire_symbol, tasks, chunksize=1):
            pass

    # --- phase 3: the industry domain (thread pool) ------------------------
    _WORKER["root"] = root
    _WORKER["log"] = log
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(acquire_industry, tasks))

    finished = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    summary = {
        "schemaVersion": "dlv3.stage7a.acquisition-summary.v1",
        "runId": args.run_id,
        "startedAt": started,
        "finishedAt": finished,
        "cutoff": CUTOFF,
        "preheatFrom": PREHEAT_FROM,
        "reportYears": REPORT_YEARS,
        "membershipSnapshots": MEMBERSHIP_SNAPSHOTS,
        "universeSize": len(universe),
        "workers": workers,
        "credentialRequired": False,
        "purchaseRequired": False,
        "membershipPartitions": len(membership),
        "benchmarkPartitions": len(benchmarks),
        "proxyPartitions": 1,
    }
    write_atomic(root / "acquisition-summary.json", summary)
    print(f"DLV3-800 Stage 7A acquisition finished: universe={len(universe)} root={root}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        raise SystemExit(1)
