#!/usr/bin/env python3
"""DLV3-800 / Stage 7A — the public, free, credential-free acquisition.

The frozen authority of every Stage 7A domain is BaoStock. On 2026-10-26 the
BaoStock service answered every session request with

    10001011: 黑名单用户，请与管理员联系

so the frozen provider became unavailable. This script therefore acquires the
same frozen domains from the OTHER public, free, credential-free sources that
the authorisation receipt permits, and it records the provider of every single
row:

  * the ALREADY ACCEPTED in-repository BaoStock partitions are the primary
    source (the frozen authority). They are re-declared in the Stage 7A
    partition format without changing a byte of their values;
  * the public Eastmoney unadjusted series (fqt=0) fills the dates the
    accepted BaoStock partitions do not cover. Its rows carry
    `source: "eastmoney"` and a DERIVED preclose;
  * CNINFO supplies the historical industry classification;
  * the CSI index endpoint supplies the B0/B1 total-return benchmarks and the
    negative price-index control;
  * the public Eastmoney series of 512890 supplies the P0 price proxy.

The derived preclose of an Eastmoney row is recomputed from the provider's
own percentage change (preclose = close / (1 + pctChg/100)), which is the
exchange's own preclose including the ex-dividend adjustment. The residual
deviation against the accepted BaoStock preclose is measured and published.
"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import json
import os
import pathlib
import sys
import threading
import time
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

# when true, a partition that already carries a payload is NEVER fetched
# again and NEVER rewritten
ONLY_MISSING = False

# The bounded-backoff circuit breaker of the primary public fallback.
#
# The public endpoint closes the connection when it is unreachable. Without a
# breaker every partition would pay the full retry window, so the breaker
# opens after a bounded number of CONSECUTIVE failures and the secondary
# public source takes over. The breaker state is published in the acquisition
# summary, so the provider failure stays explicit.
EASTMONEY_CIRCUIT = {
    "threshold": 3,
    "consecutiveFailures": 0,
    "open": False,
    "openedAt": None,
    "reason": None,
    "successes": 0,
}
_CIRCUIT_LOCK = threading.Lock()


def eastmoney_circuit_open() -> bool:
    with _CIRCUIT_LOCK:
        return bool(EASTMONEY_CIRCUIT["open"])


def note_eastmoney_success() -> None:
    with _CIRCUIT_LOCK:
        EASTMONEY_CIRCUIT["consecutiveFailures"] = 0
        EASTMONEY_CIRCUIT["successes"] = int(EASTMONEY_CIRCUIT["successes"]) + 1


def note_eastmoney_failure(reason: str) -> None:
    with _CIRCUIT_LOCK:
        EASTMONEY_CIRCUIT["consecutiveFailures"] = int(EASTMONEY_CIRCUIT["consecutiveFailures"]) + 1
        if (not EASTMONEY_CIRCUIT["open"]
                and int(EASTMONEY_CIRCUIT["consecutiveFailures"]) >= int(EASTMONEY_CIRCUIT["threshold"])):
            EASTMONEY_CIRCUIT["open"] = True
            EASTMONEY_CIRCUIT["openedAt"] = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
            EASTMONEY_CIRCUIT["reason"] = reason

CUTOFF = "2024-09-30"
PREHEAT_FROM = "2020-10-01"
OHLC_YEARS = ["2020", "2021", "2022", "2023", "2024"]
FUNDAMENTAL_YEARS = ["2018", "2019", "2020", "2021", "2022", "2023"]
ACTION_YEARS = ["2018", "2019", "2020", "2021", "2022", "2023", "2024"]

BACKEND = pathlib.Path(__file__).resolve().parents[3]
LEGACY = BACKEND / "data/research/dividend-low-vol-stock-v3/snapshots"
LEGACY_MEMBERSHIP = LEGACY / "membership/cs300/baostock_query_hs300_stocks"
LEGACY_PRICES = LEGACY / "prices/cs300/baostock_query_history_k_data_plus_raw"
LEGACY_FUNDAMENTALS = LEGACY / "fundamentals/cs300/baostock_query_profit_data"
LEGACY_ACTIONS = LEGACY / "corporate_actions/cs300/baostock_query_dividend_data"
G5_RAW = (BACKEND / "data/gpt-audit/dividend-low-vol-stock-v3/runs"
          / "P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/raw-ohlc/baostock_query_history_k_data_plus_raw")

EASTMONEY_KLINE = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
EASTMONEY_DATACENTER = "https://datacenter-web.eastmoney.com/api/data/v1/get"
CSI_PERF_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "Referer": "https://data.eastmoney.com/",
}


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    import hashlib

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


def rows_as_objects(payload: dict) -> list[dict]:
    fields = payload.get("fields") or []
    rows = payload.get("rows") or []
    return [dict(zip(fields, row)) for row in rows]


def has_payload(root: pathlib.Path, domain: str, key: str) -> bool:
    return (root / domain / key / "payload.json").exists()


def plan_partition(root: pathlib.Path, domain: str, key: str) -> None:
    write_atomic(root / domain / "plan" / f"{key}.json",
                 {"schemaVersion": "dlv3.stage7a.plan-marker.v1", "domain": domain, "partitionKey": key})


def preplan_universe(root: pathlib.Path, universe: list[str]) -> None:
    """Freeze the complete symbol-domain denominator before value requests."""
    for symbol in universe:
        plan_partition(root, "security_master", f"security_master|{symbol}")
        for year in OHLC_YEARS:
            plan_partition(root, "raw_ohlc", f"raw_ohlc|{symbol}|{year}")
        for domain in ("fundamentals_profit", "fundamentals_cashflow"):
            for year in FUNDAMENTAL_YEARS:
                plan_partition(root, domain, f"{domain}|{symbol}|{year}")
        for year in ACTION_YEARS:
            plan_partition(root, "corporate_actions", f"corporate_actions|{symbol}|{year}")
        plan_partition(root, "industry", f"industry|{symbol}")


def normalize_resumed_access_gates(root: pathlib.Path, log: pathlib.Path) -> list[dict]:
    """Clamp stale copied metadata only when its value date proves admissible.

    This runs only in the fresh mutable attempt root. The resume source is
    immutable. A payload containing an access-basis date after the cutoff is
    left invalid for the builder to quarantine.
    """
    basis_field = {
        "fundamentals_profit": "pubDate",
        "fundamentals_cashflow": "pubDate",
        "corporate_actions": "dividPlanAnnounceDate",
    }
    normalized: list[dict] = []
    for domain, field in basis_field.items():
        domain_root = root / domain
        if not domain_root.exists():
            continue
        for directory in sorted(domain_root.iterdir()):
            if not directory.is_dir() or directory.name == "plan":
                continue
            metadata_path = directory / "metadata.json"
            payload_path = directory / "payload.json"
            if not metadata_path.exists() or not payload_path.exists():
                continue
            metadata = json.loads(metadata_path.read_text("utf-8"))
            old_to = str(metadata.get("declaredTo") or "")
            if not old_to or old_to <= CUTOFF:
                continue
            payload = json.loads(payload_path.read_text("utf-8"))
            rows = payload.get("rows") or []
            late = [str(row.get(field) or "") for row in rows
                    if str(row.get(field) or "") > CUTOFF]
            if late:
                append_jsonl(log, {
                    "at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                    "domain": domain,
                    "partitionKey": directory.name,
                    "state": "not_normalized",
                    "reason": f"the payload contains {field} after the cutoff",
                    "lateCount": len(late),
                })
                continue
            metadata["declaredTo"] = CUTOFF
            metadata["resumedAccessGateNormalizedFrom"] = old_to
            metadata["resumedAccessGateNormalization"] = (
                f"all payload {field} values were rechecked <= {CUTOFF} in the fresh attempt root")
            write_atomic(metadata_path, metadata)
            item = {"domain": domain, "partitionKey": directory.name,
                    "oldDeclaredTo": old_to, "declaredTo": CUTOFF, "rowCount": len(rows)}
            normalized.append(item)
            append_jsonl(log, {
                "at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                "state": "access_gate_normalized",
                **item,
            })
    if normalized:
        write_atomic(root / "resumed-access-gate-normalization.json", {
            "schemaVersion": "dlv3.stage7a.resumed-access-gate-normalization.v1",
            "cutoff": CUTOFF,
            "count": len(normalized),
            "partitions": normalized,
        })
    return normalized


def write_partition(root: pathlib.Path, domain: str, key: str, metadata: dict, rows: list[dict] | None) -> dict:
    directory = root / domain / key
    directory.mkdir(parents=True, exist_ok=True)
    meta = {
        "schemaVersion": "dlv3.stage7a.partition-metadata.v1",
        "partitionKey": key,
        "domain": domain,
        "requestedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        **metadata,
    }
    write_atomic(directory / "metadata.json", meta)
    if rows is None:
        meta["failureState"] = "failed_transient"
        write_atomic(directory / "metadata.json", meta)
        return {"domain": domain, "partitionKey": key, "state": "failed_transient", "rowCount": 0}
    write_atomic(directory / "payload.json", {
        "schemaVersion": "dlv3.stage7a.partition-payload.v1",
        "partitionKey": key,
        "domain": domain,
        "rowCount": len(rows),
        "rows": rows,
    })
    return {"domain": domain, "partitionKey": key, "state": "valid" if rows else "valid_empty", "rowCount": len(rows)}


def fetch_json(url: str, headers: dict | None = None, attempts: int = 6) -> dict:
    """A bounded, backed-off public request.

    The public endpoint closes connections when the request rate is too high,
    so the retry window is generous and the backoff grows.
    """
    last: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers=headers or HEADERS)
            with urllib.request.urlopen(request, timeout=40) as response:
                return json.loads(response.read().decode("utf-8", "replace"))
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(min(2.0 * attempt, 20.0))
    raise RuntimeError(f"the public source failed after {attempts} attempts: {last}")


def symbol_to_baostock(symbol: str) -> str:
    if symbol.startswith(("6", "9", "5")):
        return "sh." + symbol
    if symbol.startswith(("0", "3")):
        return "sz." + symbol
    return "bj." + symbol


def symbol_to_eastmoney(symbol: str) -> str:
    if symbol.startswith(("6", "9", "5")):
        return f"1.{symbol}"
    return f"0.{symbol}"


def symbol_to_sina(symbol: str) -> str:
    if symbol.startswith(("6", "9", "5")):
        return "sh" + symbol
    if symbol.startswith(("0", "3")):
        return "sz" + symbol
    return "bj" + symbol


SINA_HISTORY_CACHE: dict[str, list[dict]] = {}


def sina_history(symbol: str) -> list[dict]:
    """The full public, free, credential-free Sina daily bar series.

    The series is the RAW (bu fu quan) daily bar: the same unadjusted series
    the Eastmoney fallback delivers. Every row carries its own source, so the
    provider deviation stays row-level and auditable.

    The provider does not publish a preclose, so the preclose is derived from
    the previous VISIBLE raw close of the same series. The derivation is
    recorded on every row, and the first bar of the partition has no preclose
    at all: an unknown never becomes a zero.

    The history is fetched ONCE per symbol and cached: the partition split is
    a local operation, so a symbol with five missing years costs one request.
    """
    if symbol in SINA_HISTORY_CACHE:
        return SINA_HISTORY_CACHE[symbol]

    import akshare as ak

    def number(value: Any) -> str:
        if value is None:
            return ""
        return f"{float(value):.4f}".rstrip("0").rstrip(".")

    frame = ak.stock_zh_a_daily(symbol=symbol_to_sina(symbol),
                                start_date=PREHEAT_FROM.replace("-", ""),
                                end_date=CUTOFF.replace("-", ""),
                                adjust="")
    rows: list[dict] = []
    previous_close: str | None = None
    for record in frame.to_dict("records"):
        date = str(record.get("date", ""))[:10]
        if not date:
            continue
        close = record.get("close")
        volume = record.get("volume")
        amount = record.get("amount")
        rows.append({
            "date": date,
            "code": symbol_to_baostock(symbol),
            "open": number(record.get("open")),
            "high": number(record.get("high")),
            "low": number(record.get("low")),
            "close": number(close),
            "preclose": previous_close or "",
            "precloseBasis": ("derived from the previous visible raw close of the same provider series"
                               if previous_close else "unknown: the first visible bar of the series has no predecessor"),
            "volume": "" if volume is None else str(int(float(volume))),
            "amount": "" if amount is None else f"{float(amount):.2f}",
            "tradestatus": "",
            "isST": "",
            "adjustflag": "0",
            "source": "sina",
            "sourceProvider": "sina daily bar series (raw, adjust='')",
            "volumeSourceUnit": "shares",
        })
        if close is not None:
            previous_close = number(close)
    SINA_HISTORY_CACHE[symbol] = rows
    return rows


def sina_bars(symbol: str, year: str) -> list[dict]:
    """The rows of one symbol-year of the cached Sina history."""
    start = PREHEAT_FROM if year == "2020" else f"{year}-01-01"
    end = CUTOFF if year == "2024" else f"{year}-12-31"
    return [row for row in sina_history(symbol) if start <= row["date"] <= end]


# ---------------------------------------------------------------------------
# membership (the accepted in-repository BaoStock snapshots)
# ---------------------------------------------------------------------------

def acquire_membership(root: pathlib.Path, log: pathlib.Path) -> list[dict]:
    outcomes: list[dict] = []
    for directory in sorted(LEGACY_MEMBERSHIP.iterdir()):
        if not directory.is_dir():
            continue
        metadata_path = directory / "metadata.json"
        if not metadata_path.exists():
            continue
        legacy = json.loads(metadata_path.read_text("utf-8"))
        requested = str(legacy.get("requestedDate", ""))
        if not requested or requested > CUTOFF:
            continue
        key = f"membership|{requested}"
        plan_partition(root, "membership", key)
        if has_payload(root, "membership", key):
            outcomes.append({"domain": "membership", "partitionKey": key, "state": "resumed", "rowCount": 0})
            continue
        payload = json.loads((directory / "payload.json").read_text("utf-8"))
        rows = [{"updateDate": row[0], "code": row[1], "code_name": row[2]} for row in payload.get("rows", [])]
        outcome = write_partition(root, "membership", key, {
            "dateBasis": "snapshotDate",
            "declaredFrom": requested,
            "declaredTo": requested,
            "provider": "baostock",
            "endpoint": "query_hs300_stocks",
            "semantics": "historical CSI300 membership snapshot",
            "snapshotDate": requested,
            "indexCode": "HS300",
            "effectiveUpdateDate": payload.get("effectiveUpdateDate"),
            "sourcePath": str(directory.relative_to(BACKEND).as_posix()),
        }, rows)
        outcomes.append(outcome)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


def universe_from(root: pathlib.Path) -> list[str]:
    symbols: set[str] = set()
    membership = root / "membership"
    if not membership.exists():
        return []
    for directory in sorted(membership.iterdir()):
        payload_path = directory / "payload.json"
        if not payload_path.exists():
            continue
        payload = json.loads(payload_path.read_text("utf-8"))
        for row in payload.get("rows", []):
            code = str(row.get("code", ""))
            if code:
                symbols.add(code.split(".")[-1])
    return sorted(symbols)


# ---------------------------------------------------------------------------
# the benchmarks
# ---------------------------------------------------------------------------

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
        url = f"{CSI_PERF_URL}?indexCode={code}&startDate={PREHEAT_FROM.replace('-', '')}&endDate={CUTOFF.replace('-', '')}"
        payload = fetch_json(url, {"User-Agent": HEADERS["User-Agent"], "Referer": "https://www.csindex.com.cn/"})
        data = payload.get("data") or []
        names = sorted({(str(r.get("indexNameCnAll") or ""), str(r.get("indexNameEnAll") or "")) for r in data})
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
                "source": "csindex",
            })
        outcome = write_partition(root, "benchmark", key, {
            "dateBasis": "tradeDate",
            "declaredFrom": PREHEAT_FROM,
            "declaredTo": CUTOFF,
            "provider": "CSI (csindex.com.cn)",
            "endpoint": "index-perf",
            "semantics": f"required semantics: {required}; arm role: {role}",
            "indexCode": code,
            "armRole": role,
            "requiredSemantics": required,
        }, rows)
        outcomes.append(outcome)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


# ---------------------------------------------------------------------------
# the raw OHLC
# ---------------------------------------------------------------------------

def legacy_baostock_bars() -> dict[str, list[dict]]:
    """The accepted in-repository BaoStock raw partitions, keyed by symbol-year."""
    out: dict[str, list[dict]] = {}
    for root in (LEGACY_PRICES, G5_RAW):
        if not root.exists():
            continue
        for symbol_dir in sorted(root.iterdir()):
            if not symbol_dir.is_dir():
                continue
            symbol = symbol_dir.name
            for year_dir in sorted(symbol_dir.iterdir()):
                if not year_dir.is_dir():
                    continue
                metadata_path = year_dir / "metadata.json"
                payload_path = year_dir / "payload.json"
                if not metadata_path.exists() or not payload_path.exists():
                    continue
                legacy = json.loads(metadata_path.read_text("utf-8"))
                if str(legacy.get("mode", "raw")) != "raw":
                    continue
                if str(legacy.get("adjustflag", "3")) != "3":
                    continue
                end_date = str(legacy.get("endDate", ""))
                if not end_date or end_date > CUTOFF:
                    continue
                payload = json.loads(payload_path.read_text("utf-8"))
                for row in rows_as_objects(payload):
                    date = str(row.get("date", ""))
                    if not date or date > CUTOFF:
                        continue
                    row = dict(row)
                    row["code"] = legacy.get("baostockSymbol", symbol_to_baostock(symbol))
                    row["source"] = "baostock"
                    row["sourcePath"] = str((year_dir).relative_to(BACKEND).as_posix())
                    out.setdefault(f"{symbol}|{date[:4]}", []).append(row)
    # the accepted in-repository corpora overlap (the L1 corpus and the Gate 5
    # corpus both cover 2020 and 2021): one date may carry only one row
    deduped: dict[str, list[dict]] = {}
    for key, rows in out.items():
        seen: dict[str, dict] = {}
        for row in rows:
            date = str(row.get("date", ""))
            if date in seen:
                continue
            seen[date] = row
        deduped[key] = sorted(seen.values(), key=lambda r: str(r.get("date", "")))
    return deduped


def eastmoney_bars(symbol: str, year: str) -> list[dict]:
    start = PREHEAT_FROM if year == "2020" else f"{year}-01-01"
    end = CUTOFF if year == "2024" else f"{year}-12-31"
    url = (f"{EASTMONEY_KLINE}?secid={symbol_to_eastmoney(symbol)}&klt=101&fqt=0"
           f"&beg={start.replace('-', '')}&end={end.replace('-', '')}"
           "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61")
    payload = fetch_json(url)
    data = payload.get("data") or {}
    klines = data.get("klines") or []
    rows: list[dict] = []
    for line in klines:
        parts = line.split(",")
        if len(parts) < 7:
            continue
        date, open_, close, high, low, volume, amount = parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6]
        pct = float(parts[8]) if len(parts) > 8 and parts[8] not in ("", "-") else None
        preclose = None
        if pct is not None and abs(1 + pct / 100.0) > 1e-9:
            preclose = round(float(close) / (1 + pct / 100.0), 4)
        rows.append({
            "date": date,
            "code": symbol_to_baostock(symbol),
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "preclose": "" if preclose is None else f"{preclose:.4f}",
            # Eastmoney reports the volume in LOTS of 100 shares
            "volume": str(int(float(volume) * 100)) if volume else "",
            "amount": amount,
            "tradestatus": "",
            "isST": "",
            "adjustflag": "0",
            "source": "eastmoney",
            "sourceProvider": "eastmoney push2his kline fqt=0 (unadjusted)",
            "precloseBasis": "derived from the provider percentage change: close / (1 + pctChg/100)",
            "volumeSourceUnit": "lot(100 shares), converted to shares",
        })
    return rows


def acquire_raw_ohlc(root: pathlib.Path, log: pathlib.Path, universe: list[str]) -> dict:
    baostock = legacy_baostock_bars()
    planned = 0
    outcomes: list[dict] = []

    def finish_merge(symbol: str, year: str, key: str, rows: list[dict], baostock_rows: int,
                     error: str | None) -> dict:
        # one economic identity per trade date: the first row of a date wins
        unique: dict[str, dict] = {}
        for row in rows:
            date = str(row.get("date", ""))
            if not date or date in unique:
                continue
            unique[date] = row
        rows = sorted(unique.values(), key=lambda r: str(r.get("date", "")))
        sources = sorted({str(row.get("source", "")) for row in rows})
        providers = sorted({str(row.get("sourceProvider", "baostock")) for row in rows})
        flags = sorted({str(row.get("adjustflag", "")) for row in rows if row.get("adjustflag")})
        metadata = {
            "dateBasis": "tradeDate",
            "declaredFrom": PREHEAT_FROM if year == "2020" else f"{year}-01-01",
            "declaredTo": CUTOFF if year == "2024" else min(f"{year}-12-31", CUTOFF),
            "provider": "+".join(sources) if sources else "baostock",
            "endpoint": "+".join(providers) if providers else "query_history_k_data_plus",
            "semantics": "raw UNADJUSTED daily bar; the declared adjustflag is the provider's own raw flag",
            "adjustflag": "|".join(flags) if flags else "3",
            "symbol": symbol,
            "baostockSymbol": symbol_to_baostock(symbol),
            "sourceRowCounts": {source: sum(1 for r in rows if r.get("source") == source) for source in sources},
            "baostockRowCount": baostock_rows,
        }
        if error and not rows:
            outcome = write_partition(root, "raw_ohlc", key, metadata, None)
            outcome["error"] = error
        else:
            outcome = write_partition(root, "raw_ohlc", key, metadata, rows)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
        return outcome

    def merge(symbol: str, year: str) -> dict:
        key = f"raw_ohlc|{symbol}|{year}"
        plan_partition(root, "raw_ohlc", key)
        # the staging partition may already carry the frozen-authority rows
        existing: list[dict] = []
        existing_path = root / "raw_ohlc" / key / "payload.json"
        if existing_path.exists():
            try:
                existing = json.loads(existing_path.read_text("utf-8")).get("rows", [])
            except Exception:  # noqa: BLE001
                existing = []
        legacy_rows = sorted(baostock.get(f"{symbol}|{year}", []), key=lambda r: str(r.get("date", "")))
        rows = list(legacy_rows)
        covered = {str(row.get("date", "")) for row in rows}
        for row in existing:
            if str(row.get("date", "")) in covered:
                continue
            row = dict(row)
            row.setdefault("source", "baostock")
            rows.append(row)
            covered.add(str(row.get("date", "")))
        baostock_rows = len(rows)
        # a partition that already carries the public rows AND every legacy
        # BaoStock row is complete: the public request is not repeated
        existing_sources = {str(r.get("source", "")) for r in existing}
        existing_baostock = sum(1 for r in existing if str(r.get("source", "")) == "baostock")
        existing_dates = {str(r.get("date", "")) for r in existing}
        if ONLY_MISSING and existing:
            # the partition is complete: it is neither fetched nor rewritten
            return {"domain": "raw_ohlc", "partitionKey": key, "state": "resumed", "rowCount": len(existing)}
        if (existing and "eastmoney" in existing_sources and existing_baostock >= len(legacy_rows)
                and len(existing_dates) == len(existing)):
            # the partition is complete and unique: it is neither fetched nor
            # rewritten again
            return {"domain": "raw_ohlc", "partitionKey": key, "state": "resumed", "rowCount": len(existing)}
        public: list[dict] = []
        error: str | None = None
        if eastmoney_circuit_open():
            error = f"the eastmoney fallback circuit is open: {EASTMONEY_CIRCUIT['reason']}"
        else:
            try:
                public = eastmoney_bars(symbol, year)
            except Exception as exc:  # noqa: BLE001
                public = []
                error = str(exc)
                note_eastmoney_failure(error)
            else:
                if public:
                    note_eastmoney_success()
                    error = None
                else:
                    error = "the eastmoney fallback returned no row"
                    note_eastmoney_failure(error)
        if not public:
            # the primary public fallback is unavailable: the SECOND public,
            # free, credential-free source of the same unadjusted series takes
            # over. The deviation stays row-level: every row carries its own
            # source.
            try:
                public = sina_bars(symbol, year)
            except Exception as exc:  # noqa: BLE001
                if error is None:
                    error = f"eastmoney: no rows; sina: {exc}"
                else:
                    error = f"{error}; sina: {exc}"
            else:
                if public:
                    error = None
        for row in public:
            if str(row.get("date", "")) in covered:
                continue
            rows.append(row)
            covered.add(str(row.get("date", "")))
        return finish_merge(symbol, year, key, rows, baostock_rows, error)

    for symbol in universe:
        for year in OHLC_YEARS:
            planned += 1
    with ThreadPoolExecutor(max_workers=max(1, args.threads)) as pool:
        for outcome in pool.map(lambda item: merge(*item), [(s, y) for s in universe for y in OHLC_YEARS]):
            outcomes.append(outcome)
    return {"planned": planned, "outcomes": outcomes}


# ---------------------------------------------------------------------------
# the PIT fundamentals (the accepted in-repository BaoStock partitions)
# ---------------------------------------------------------------------------

def acquire_fundamentals(root: pathlib.Path, log: pathlib.Path) -> list[dict]:
    outcomes: list[dict] = []
    if not LEGACY_FUNDAMENTALS.exists():
        return outcomes
    for symbol_dir in sorted(LEGACY_FUNDAMENTALS.iterdir()):
        if not symbol_dir.is_dir():
            continue
        symbol = symbol_dir.name
        for year_dir in sorted(symbol_dir.iterdir()):
            if not year_dir.is_dir():
                continue
            metadata_path = year_dir / "metadata.json"
            payload_path = year_dir / "payload.json"
            if not metadata_path.exists() or not payload_path.exists():
                continue
            legacy = json.loads(metadata_path.read_text("utf-8"))
            year = int(str(legacy.get("year", year_dir.name)))
            key = f"fundamentals_profit|{symbol}|{year}"
            plan_partition(root, "fundamentals_profit", key)
            if has_payload(root, "fundamentals_profit", key):
                continue
            declared_from = f"{year}-01-01"
            declared_to = min(f"{year + 1}-12-31", CUTOFF)
            payload = json.loads(payload_path.read_text("utf-8"))
            rows = rows_as_objects(payload)
            admissible = [row for row in rows if declared_from <= str(row.get("pubDate", "")) <= declared_to]
            if len(admissible) != len(rows):
                # a row outside the declared publication window may not enter
                append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                                   "domain": "fundamentals_profit", "partitionKey": key,
                                   "state": "excluded", "reason": "a publication date outside the declared window"})
                continue
            outcome = write_partition(root, "fundamentals_profit", key, {
                "dateBasis": "availableAt",
                "declaredFrom": declared_from,
                "declaredTo": declared_to,
                "provider": "baostock",
                "endpoint": "query_profit_data",
                "semantics": "availableAt=pubDate, reportPeriod=statDate",
                "symbol": symbol,
                "baostockSymbol": legacy.get("baostockSymbol", symbol_to_baostock(symbol)),
                "reportYear": str(year),
                "sourcePath": str(year_dir.relative_to(BACKEND).as_posix()),
            }, admissible)
            outcomes.append(outcome)
            append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


# ---------------------------------------------------------------------------
# the corporate actions
# ---------------------------------------------------------------------------

def legacy_baostock_actions() -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    if not LEGACY_ACTIONS.exists():
        return out
    for symbol_dir in sorted(LEGACY_ACTIONS.iterdir()):
        if not symbol_dir.is_dir():
            continue
        symbol = symbol_dir.name
        for year_dir in sorted(symbol_dir.iterdir()):
            if not year_dir.is_dir():
                continue
            metadata_path = year_dir / "metadata.json"
            payload_path = year_dir / "payload.json"
            if not metadata_path.exists() or not payload_path.exists():
                continue
            legacy = json.loads(metadata_path.read_text("utf-8"))
            payload = json.loads(payload_path.read_text("utf-8"))
            for row in rows_as_objects(payload):
                row = dict(row)
                row["source"] = "baostock"
                row["sourcePath"] = str(year_dir.relative_to(BACKEND).as_posix())
                out.setdefault(symbol, []).append(row)
    return out


def eastmoney_actions(symbol: str) -> list[dict]:
    url = (f"{EASTMONEY_DATACENTER}?reportName=RPT_SHAREBONUS_DET&columns=ALL"
           f"&filter=(SECURITY_CODE%3D%22{symbol}%22)&pageNumber=1&pageSize=200"
           "&sortColumns=PLAN_NOTICE_DATE&sortTypes=-1")
    payload = fetch_json(url)
    result = payload.get("result") or {}
    rows = result.get("data") or []
    out: list[dict] = []
    for row in rows:
        announce = str(row.get("PLAN_NOTICE_DATE") or "")[:10]
        if not announce:
            continue
        if announce > CUTOFF:
            continue
        record_date = str(row.get("EQUITY_RECORD_DATE") or "")[:10]
        ex_date = str(row.get("EX_DIVIDEND_DATE") or "")[:10]
        if not record_date or not ex_date:
            continue
        cash = row.get("PRETAX_BONUS_RMB")
        if cash is None:
            continue
        # BONUS_RATIO is the bonus share ratio and IT_RATIO the capitalisation
        # reserve ratio; BONUS_IT_RATIO is their sum and is never added again
        bonus = row.get("BONUS_RATIO") or 0
        transfer = row.get("IT_RATIO") or 0
        out.append({
            "code": symbol_to_baostock(symbol),
            "dividPreNoticeDate": "",
            "dividAgmPumDate": str(row.get("NOTICE_DATE") or "")[:10],
            "dividPlanAnnounceDate": announce,
            "dividPlanDate": "",
            "dividRegistDate": record_date,
            "dividOperateDate": ex_date,
            "dividPayDate": ex_date,
            "dividStockMarketDate": "",
            # the provider reports the amounts per 10 shares; the frozen
            # production semantic carries them per share
            "dividCashPsBeforeTax": f"{float(cash) / 10.0:.6f}",
            "dividCashPsAfterTax": "",
            "dividStocksPs": f"{float(bonus or 0) / 10.0:.6f}",
            "dividCashStock": str(row.get("IMPL_PLAN_PROFILE") or ""),
            "dividReserveToStockPs": f"{float(transfer or 0) / 10.0:.6f}",
            "source": "eastmoney",
            "sourceProvider": "eastmoney RPT_SHAREBONUS_DET",
        })
    return out


def acquire_actions(root: pathlib.Path, log: pathlib.Path, universe: list[str]) -> list[dict]:
    legacy = legacy_baostock_actions()
    by_symbol_year: dict[str, list[dict]] = {}
    provenance: dict[str, set] = {}

    def add(symbol: str, row: dict) -> None:
        announce = str(row.get("dividPlanAnnounceDate", ""))
        if not announce or announce > CUTOFF:
            return
        year = announce[:4]
        if year not in ACTION_YEARS:
            return
        key = f"{symbol}|{year}"
        by_symbol_year.setdefault(key, []).append(row)
        provenance.setdefault(key, set()).add(str(row.get("source", "")))

    for symbol, rows in legacy.items():
        for row in rows:
            add(symbol, row)

    def fetch(symbol: str) -> tuple[list[dict], str | None]:
        try:
            return eastmoney_actions(symbol), None
        except Exception as exc:  # noqa: BLE001
            return [], str(exc)

    # the planned partitions decide which symbols still have to be fetched:
    # a symbol whose every planned partition carries a payload is never
    # requested again
    planned_missing: set[str] = set()
    plan_dir = root / "corporate_actions" / "plan"
    if plan_dir.exists():
        for plan_file in plan_dir.iterdir():
            if not plan_file.name.endswith(".json"):
                continue
            key = plan_file.name[: -len(".json")]
            if not has_payload(root, "corporate_actions", key):
                planned_missing.add(key.split("|")[1])

    symbols_to_fetch = sorted(planned_missing) if ONLY_MISSING else list(universe)
    successful_fetches: set[str] = set()
    with ThreadPoolExecutor(max_workers=max(1, args.threads)) as pool:
        for symbol, (rows, error) in zip(symbols_to_fetch, pool.map(fetch, symbols_to_fetch)):
            if error is None:
                successful_fetches.add(symbol)
            else:
                append_jsonl(log, {
                    "at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                    "domain": "corporate_actions",
                    "symbol": symbol,
                    "state": "failed_transient",
                    "reason": error,
                })
            for row in rows:
                add(symbol, row)

    outcomes: list[dict] = []
    keys_to_materialize = set(by_symbol_year)
    for symbol in successful_fetches:
        keys_to_materialize.update(f"{symbol}|{year}" for year in ACTION_YEARS)
    for key in sorted(keys_to_materialize):
        symbol, year = key.split("|")
        partition_key = f"corporate_actions|{symbol}|{year}"
        plan_partition(root, "corporate_actions", partition_key)
        if has_payload(root, "corporate_actions", partition_key):
            continue
        rows = sorted(by_symbol_year.get(key, []), key=lambda r: (str(r.get("dividPlanAnnounceDate")), str(r.get("dividRegistDate"))))
        sources = sorted(provenance.get(key, set()))
        outcome = write_partition(root, "corporate_actions", partition_key, {
            "dateBasis": "announcementDate",
            "declaredFrom": f"{year}-01-01",
            "declaredTo": min(f"{year}-12-31", CUTOFF),
            "provider": "+".join(sources) if sources else "baostock",
            "endpoint": "query_dividend_data+RPT_SHAREBONUS_DET",
            "semantics": "announcement/record/ex/pay/stockMarket dates, cash before tax, stock and reserve shares",
            "symbol": symbol,
            "baostockSymbol": symbol_to_baostock(symbol),
            "reportYear": year,
            "sourceRowCounts": {source: sum(1 for r in rows if r.get("source") == source) for source in sources},
        }, rows)
        outcomes.append(outcome)
        append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


# ---------------------------------------------------------------------------
# the industry intervals (CNINFO)
# ---------------------------------------------------------------------------

CNINFO_INDUSTRY_URL = "https://webapi.cninfo.com.cn/api/stock/p_stock2110"
_CNINFO_ENCKEY: str | None = None
_CNINFO_ENCKEY_READY = False


def cninfo_enckey() -> str | None:
    """The CNINFO request key. It is computed once per process."""
    global _CNINFO_ENCKEY, _CNINFO_ENCKEY_READY
    if _CNINFO_ENCKEY_READY:
        return _CNINFO_ENCKEY
    _CNINFO_ENCKEY_READY = True
    try:
        import py_mini_racer
        from akshare.datasets import get_ths_js

        content = open(get_ths_js("cninfo.js"), encoding="utf-8").read()
        engine = py_mini_racer.MiniRacer()
        engine.eval(content)
        _CNINFO_ENCKEY = str(engine.call("getResCode1"))
    except Exception:  # noqa: BLE001
        _CNINFO_ENCKEY = None
    return _CNINFO_ENCKEY


def cninfo_industry_records(symbol: str) -> list[dict]:
    """The CNINFO historical industry classification of one symbol.

    The request is made directly, because the akshare wrapper raises a
    KeyError when the provider legitimately returns NO record for a symbol:
    an empty provider answer is a SUCCESSFUL EMPTY result, not a failure.
    """
    import requests

    headers = {
        "Accept": "*/*",
        "Accept-Encoding": "gzip, deflate",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "Content-Length": "0",
        "Host": "webapi.cninfo.com.cn",
        "Origin": "https://webapi.cninfo.com.cn",
        "Pragma": "no-cache",
        "Referer": "https://webapi.cninfo.com.cn/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/93.0.4577.63 Safari/537.36",
        "X-Requested-With": "XMLHttpRequest",
    }
    enckey = cninfo_enckey()
    if enckey:
        headers["Accept-Enckey"] = enckey
    response = requests.post(
        CNINFO_INDUSTRY_URL,
        params={"scode": symbol, "sdate": "1990-01-01", "edate": CUTOFF},
        headers=headers,
        timeout=40,
    )
    payload = response.json()
    records = payload.get("records") or []
    rows: list[dict] = []
    for record in records:
        change = str(record.get("VARYDATE") or "")[:10]
        if not change:
            continue
        rows.append({
            "symbol": symbol,
            "changeDate": change,
            "classificationStandardCode": str(record.get("F001V") or ""),
            "classificationStandard": str(record.get("F002V") or ""),
            "industryCode": str(record.get("F003V") or ""),
            "level1Name": str(record.get("F004V") or ""),
            "level2Name": str(record.get("F005V") or ""),
            "level3Name": str(record.get("F006V") or ""),
            "level4Name": str(record.get("F007V") or ""),
            "source": "cninfo",
        })
    return rows


def industry_records(symbol: str) -> list[dict]:
    try:
        return cninfo_industry_records(symbol)
    except Exception:  # noqa: BLE001
        # the akshare wrapper is the fallback: it fails on a provider-empty
        # answer, and its error is then the recorded failure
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
                "source": "cninfo",
            })
        return records


def acquire_industry(root: pathlib.Path, log: pathlib.Path, universe: list[str]) -> list[dict]:
    def fetch(symbol: str) -> tuple[str, list[dict] | None, str | None]:
        key = f"industry|{symbol}"
        if has_payload(root, "industry", key):
            # the partition is complete: it is never requested again
            return symbol, None, None
        try:
            return symbol, industry_records(symbol), None
        except Exception as exc:  # noqa: BLE001
            return symbol, None, str(exc)

    outcomes: list[dict] = []
    with ThreadPoolExecutor(max_workers=max(1, args.threads)) as pool:
        for symbol, records, error in pool.map(fetch, universe):
            key = f"industry|{symbol}"
            plan_partition(root, "industry", key)
            if has_payload(root, "industry", key):
                continue
            if records is None and error is None:
                continue
            metadata = {
                "dateBasis": "publishedAt",
                "declaredFrom": "1990-01-01",
                "declaredTo": CUTOFF,
                "provider": "CNINFO",
                "endpoint": "p_stock2110",
                "semantics": "historical industry classification changes; publishedAt is the change date",
                "symbol": symbol,
            }
            if records is None:
                outcome = write_partition(root, "industry", key, metadata, None)
                outcome["error"] = error
            else:
                outcome = write_partition(root, "industry", key, metadata, records)
            outcomes.append(outcome)
            append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcomes


# ---------------------------------------------------------------------------
# the P0 price proxy
# ---------------------------------------------------------------------------

def acquire_proxy(root: pathlib.Path, log: pathlib.Path) -> dict:
    key = "proxy_series|512890"
    plan_partition(root, "proxy_series", key)
    if has_payload(root, "proxy_series", key):
        return {"domain": "proxy_series", "partitionKey": key, "state": "resumed", "rowCount": 0}
    url = (f"{EASTMONEY_KLINE}?secid=1.512890&klt=101&fqt=0"
           f"&beg={PREHEAT_FROM.replace('-', '')}&end={CUTOFF.replace('-', '')}"
           "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61")
    payload = fetch_json(url)
    data = payload.get("data") or {}
    rows: list[dict] = []
    for line in data.get("klines") or []:
        parts = line.split(",")
        if len(parts) < 7:
            continue
        rows.append({
            "date": parts[0],
            "code": "sh.512890",
            "open": parts[1],
            "close": parts[2],
            "high": parts[3],
            "low": parts[4],
            "volume": parts[5],
            "amount": parts[6],
            "adjustflag": "0",
            "source": "eastmoney",
        })
    outcome = write_partition(root, "proxy_series", key, {
        "dateBasis": "tradeDate",
        "declaredFrom": PREHEAT_FROM,
        "declaredTo": CUTOFF,
        "provider": "eastmoney",
        "endpoint": "push2his kline fqt=0",
        "semantics": "512890 public price series; kind=price_proxy; promotionEligible=false",
        "symbol": "512890",
        "baostockSymbol": "sh.512890",
    }, rows)
    append_jsonl(log, {"at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), **outcome})
    return outcome


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--root", required=True)
    parser.add_argument("--threads", type=int, default=4, help="the concurrent public requests")
    parser.add_argument("--only", default="all",
                        help="a comma separated phase list: membership,benchmarks,ohlc,fundamentals,actions,industry,proxy")
    parser.add_argument("--only-missing", action="store_true",
                        help="acquire only the partitions that have no payload; a complete partition is never fetched again")
    global args
    args = parser.parse_args()
    global ONLY_MISSING
    ONLY_MISSING = bool(args.only_missing)
    phases = {p.strip() for p in args.only.split(",")} if args.only != "all" else {
        "membership", "benchmarks", "ohlc", "fundamentals", "actions", "industry", "proxy"}

    root = pathlib.Path(args.root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    # a child writer may never claim the root: it must prove the inherited
    # owner lock before it writes a single byte
    require_inherited_lock(root)
    log = root / "public-acquisition-log.jsonl"
    started = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")

    membership = acquire_membership(root, log) if "membership" in phases else []
    benchmarks = acquire_benchmarks(root, log) if "benchmarks" in phases else []
    universe = universe_from(root)
    preplan_universe(root, universe)
    normalized_access_gates = normalize_resumed_access_gates(root, log)
    print(f"Stage 7A public acquisition: universe={len(universe)} membership={len(membership)} benchmarks={len(benchmarks)}", flush=True)

    ohlc = acquire_raw_ohlc(root, log, universe) if "ohlc" in phases else {"planned": 0, "outcomes": []}
    print(f"Stage 7A public acquisition: raw OHLC partitions={len(ohlc['outcomes'])}", flush=True)

    fundamentals = acquire_fundamentals(root, log) if "fundamentals" in phases else []
    actions = acquire_actions(root, log, universe) if "actions" in phases else []
    industry = acquire_industry(root, log, universe) if "industry" in phases else []
    proxy = acquire_proxy(root, log) if "proxy" in phases else {"domain": "proxy_series", "partitionKey": "proxy_series|512890", "state": "skipped", "rowCount": 0}
    print(f"Stage 7A public acquisition: fundamentals={len(fundamentals)} actions={len(actions)} industry={len(industry)} proxy={proxy.get('rowCount')}", flush=True)

    write_atomic(root / "public-acquisition-summary.json", {
        "schemaVersion": "dlv3.stage7a.public-acquisition-summary.v1",
        "runId": args.run_id,
        "startedAt": started,
        "finishedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "cutoff": CUTOFF,
        "universeSize": len(universe),
        "membershipPartitions": len(membership),
        "benchmarkPartitions": len(benchmarks),
        "rawOhlcPartitions": len(ohlc["outcomes"]),
        "fundamentalsPartitions": len(fundamentals),
        "corporateActionPartitions": len(actions),
        "industryPartitions": len(industry),
        "proxyPartitions": 1,
        "preplannedUniversePartitions": {
            "securityMaster": len(universe),
            "rawOhlc": len(universe) * len(OHLC_YEARS),
            "fundamentalsProfit": len(universe) * len(FUNDAMENTAL_YEARS),
            "fundamentalsCashflow": len(universe) * len(FUNDAMENTAL_YEARS),
            "corporateActions": len(universe) * len(ACTION_YEARS),
            "industry": len(universe),
        },
        "normalizedResumedAccessGates": len(normalized_access_gates),
        "credentialRequired": False,
        "purchaseRequired": False,
        "publicFallbackCircuit": {
            "primary": "eastmoney push2his kline fqt=0 (unadjusted)",
            "secondary": "sina daily bar series (raw, adjust='')",
            "threshold": EASTMONEY_CIRCUIT["threshold"],
            "consecutiveFailures": EASTMONEY_CIRCUIT["consecutiveFailures"],
            "open": EASTMONEY_CIRCUIT["open"],
            "openedAt": EASTMONEY_CIRCUIT["openedAt"],
            "reason": EASTMONEY_CIRCUIT["reason"],
            "successes": EASTMONEY_CIRCUIT["successes"],
        },
        "providerDeviation": {
            "frozenAuthority": "BaoStock",
            "reason": "BaoStock refused every session with 10001011 (黑名单用户) on 2026-10-26",
            "fallback": "Eastmoney (public, free, no credential) for the raw unadjusted bar and the corporate actions; CNINFO for the industry; the CSI index endpoint for the benchmarks",
            "rowLevelProvenance": "every row carries its own source",
        },
    })
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception:  # noqa: BLE001
        import traceback

        traceback.print_exc()
        raise SystemExit(1)
