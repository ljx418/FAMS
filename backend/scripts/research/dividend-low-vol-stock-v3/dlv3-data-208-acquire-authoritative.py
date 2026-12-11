#!/usr/bin/env python3
"""Acquire public, run-owned CNINFO evidence required by protocol v2.

Two unauthenticated primary-source endpoints are used:
  * p_stock2110: historical industry-classification changes;
  * p_sysapi1139: implemented dividends including the funded report label.

Every symbol is an independent shard. Network failures remain `failed`; an
empty successful response is `valid_empty`. Existing verified shards are
skipped, so retries are bounded and resumable without rewriting evidence.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import json
import math
import os
import pathlib
import time
from typing import Any, Callable

import akshare as ak
import py_mini_racer
import requests
from akshare.datasets import get_ths_js


INDUSTRY_URL = "https://webapi.cninfo.com.cn/api/stock/p_stock2110"
DIVIDEND_URL = "https://webapi.cninfo.com.cn/api/sysapi/p_sysapi1139"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def clean(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value.item() if hasattr(value, "item") else value


def raw_cninfo_records(url: str, params: dict[str, str]) -> list[dict[str, Any]]:
    """Read the provider JSON when AKShare's empty-DataFrame adapter raises."""
    js = py_mini_racer.MiniRacer()
    js.eval(pathlib.Path(get_ths_js("cninfo.js")).read_text("utf-8"))
    headers = {
        "Accept": "*/*", "Accept-Enckey": js.call("getResCode1"),
        "Origin": "https://webapi.cninfo.com.cn", "Referer": "https://webapi.cninfo.com.cn/",
        "User-Agent": "Mozilla/5.0", "X-Requested-With": "XMLHttpRequest",
    }
    response = requests.post(url, params=params, headers=headers, timeout=30)
    response.raise_for_status()
    body = response.json()
    records = body.get("records")
    if not isinstance(records, list):
        raise ValueError("CNINFO response has no records array")
    return records


def write_atomic(path: pathlib.Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    body = canonical(value)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(body)
    os.replace(temp, path)


def append_attempt(path: pathlib.Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("ab") as handle:
        handle.write(canonical(value))
        handle.flush()
        os.fsync(handle.fileno())


def verified(path: pathlib.Path) -> bool:
    if not path.exists():
        return False
    try:
        obj = json.loads(path.read_text("utf-8"))
        return obj.get("state") in {"valid", "valid_empty"} and obj.get("contentSha256") == sha256(canonical(obj.get("records", [])))
    except Exception:
        return False


def industry_records(symbol: str) -> list[dict[str, Any]]:
    try:
        frame = ak.stock_industry_change_cninfo(symbol=symbol, start_date="19900101", end_date="20240930")
    except KeyError:
        raw = raw_cninfo_records(INDUSTRY_URL, {"scode": symbol, "sdate": "1990-01-01", "edate": "2024-09-30"})
        if not raw:
            return []
        raise
    out: list[dict[str, Any]] = []
    for row in frame.to_dict("records"):
        out.append({
            "symbol": symbol,
            "changeDate": clean(row.get("变更日期")),
            "classificationStandardCode": clean(row.get("分类标准编码")),
            "classificationStandard": clean(row.get("分类标准")),
            "industryCode": clean(row.get("行业编码")),
            "level1Name": clean(row.get("行业门类")),
            "level2Name": clean(row.get("行业次类")),
            "level3Name": clean(row.get("行业大类")),
            "level4Name": clean(row.get("行业中类")),
        })
    return out


def dividend_records(symbol: str) -> list[dict[str, Any]]:
    try:
        frame = ak.stock_dividend_cninfo(symbol=symbol)
    except KeyError:
        raw = raw_cninfo_records(DIVIDEND_URL, {"scode": symbol})
        if not raw:
            return []
        raise
    out: list[dict[str, Any]] = []
    for row in frame.to_dict("records"):
        out.append({
            "symbol": symbol,
            "implementationAnnouncementDate": clean(row.get("实施方案公告日期")),
            "dividendType": clean(row.get("分红类型")),
            "cashPer10Shares": clean(row.get("派息比例")),
            "recordDate": clean(row.get("股权登记日")),
            "exDate": clean(row.get("除权日")),
            "payDate": clean(row.get("派息日")),
            "reportLabel": clean(row.get("报告时间")),
            "description": clean(row.get("实施方案分红说明")),
        })
    return out


def acquire_one(
    authority: pathlib.Path,
    attempts: pathlib.Path,
    run_id: str,
    domain: str,
    symbol: str,
    endpoint: str,
    source_url: str,
    fetch: Callable[[str], list[dict[str, Any]]],
) -> dict[str, Any]:
    target = authority / domain / symbol / "payload.json"
    if verified(target):
        return {"domain": domain, "symbol": symbol, "state": "verified_skip", "path": target}
    last_error = ""
    for attempt in range(1, 4):
        started = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        try:
            records = fetch(symbol)
            state = "valid" if records else "valid_empty"
            payload = {
                "schemaVersion": "dividend_low_vol_stock_v3.cninfo-authority-shard.v1",
                "runId": run_id,
                "provider": "CNINFO / Shenzhen Securities Information Co., Ltd.",
                "sourceUrl": source_url,
                "endpoint": endpoint,
                "query": {"symbol": symbol},
                "state": state,
                "records": records,
                "contentSha256": sha256(canonical(records)),
                "providerFetchedAt": started,
            }
            write_atomic(target, payload)
            append_attempt(attempts, {"at": started, "domain": domain, "symbol": symbol, "attempt": attempt, "classification": "success", "state": state, "recordCount": len(records)})
            return {"domain": domain, "symbol": symbol, "state": state, "path": target, "recordCount": len(records)}
        except Exception as exc:  # network/provider errors remain explicit
            last_error = f"{type(exc).__name__}: {exc}"
            append_attempt(attempts, {"at": started, "domain": domain, "symbol": symbol, "attempt": attempt, "classification": "transient", "error": last_error})
            if attempt < 3:
                time.sleep(0.5 * (2 ** (attempt - 1)))
    failed = {
        "schemaVersion": "dividend_low_vol_stock_v3.cninfo-authority-shard.v1",
        "runId": run_id,
        "provider": "CNINFO / Shenzhen Securities Information Co., Ltd.",
        "sourceUrl": source_url,
        "endpoint": endpoint,
        "query": {"symbol": symbol},
        "state": "failed",
        "records": [],
        "contentSha256": sha256(canonical([])),
        "error": last_error,
    }
    write_atomic(target, failed)
    return {"domain": domain, "symbol": symbol, "state": "failed", "path": target, "error": last_error}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--root", default="")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--scope-ceiling", default="2024-09-30")
    args = parser.parse_args()
    backend = pathlib.Path(__file__).resolve().parents[3]
    root = pathlib.Path(args.root) if args.root else backend / "data/gpt-audit/dividend-low-vol-stock-v3/l1-runs" / args.run_id
    authority = root / "authority" / "cninfo"
    attempts = authority / "attempts.jsonl"
    universe = json.loads((root / "bronze/universe.json").read_text("utf-8"))["symbols"]

    tasks: list[tuple[str, str, str, str, Callable[[str], list[dict[str, Any]]]]] = []
    for symbol in sorted(universe):
        tasks.append(("industry-history", symbol, "p_stock2110", INDUSTRY_URL, industry_records))
        tasks.append(("dividend-lineage", symbol, "p_sysapi1139", DIVIDEND_URL, dividend_records))

    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(args.workers, 8))) as pool:
        futures = [pool.submit(acquire_one, authority, attempts, args.run_id, *task) for task in tasks]
        for future in concurrent.futures.as_completed(futures):
            results.append(future.result())

    shards = []
    for result in sorted(results, key=lambda x: (x["domain"], x["symbol"])):
        path = pathlib.Path(result["path"])
        persisted = json.loads(path.read_text("utf-8"))
        shards.append({
            "domain": result["domain"],
            "symbol": result["symbol"],
            "state": persisted["state"],
            "path": path.relative_to(root).as_posix(),
            "sha256": sha256(path.read_bytes()),
            "sizeBytes": path.stat().st_size,
        })
    counts: dict[str, int] = {}
    for shard in shards:
        counts[shard["state"]] = counts.get(shard["state"], 0) + 1
    manifest = {
        "schemaVersion": "dividend_low_vol_stock_v3.cninfo-authority-manifest.v1",
        "runId": args.run_id,
        "scopeCeiling": args.scope_ceiling,
        "credentialRequired": False,
        "shardCount": len(shards),
        "counts": counts,
        "shards": shards,
    }
    write_atomic(authority / "manifest.json", manifest)
    print(f"DLV3-DATA-208 authoritative acquisition: shards={len(shards)} counts={counts}")
    return 1 if counts.get("failed", 0) else 0


if __name__ == "__main__":
    raise SystemExit(main())
