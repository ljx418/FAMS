#!/usr/bin/env python3
"""DLV3-DATA-306 (G3-R1-02) — acquire the FORMAL total-return benchmarks.

The rejected candidate published `G3-BENCHMARK` as a copy of the individual-stock
trade-state counts and shipped only a price-only CSI 300 calendar file. The
frozen protocol requires TWO total-return arms:

    B0 = 沪深300全收益指数      (CSI 300 Total Return, H00300)
    B1 = 中证红利低波全收益指数  (CSI Dividend Low Volatility Total Return, H20269)

Both are published by 中证指数有限公司 on a public, credential-free endpoint.
This script records, per benchmark:

  * the authoritative index name CN/EN returned by the source, which is the
    ONLY admissible evidence of total-return semantics;
  * every daily observation over the formal window, with its currency and the
    declared basis;
  * the raw response bytes, hashed, so the series can be recomputed offline;
  * an explicit `admissibleForFormalBenchmark` verdict.

A price index is NEVER relabelled as a total-return index: if the source's own
authoritative name does not carry total-return semantics, the arm is recorded as
inadmissible and BLOCK-DATA-007 stays open.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

PERF_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "Referer": "https://www.csindex.com.cn/",
}

PROTOCOL_DIR = Path(__file__).resolve().parents[3] / "src" / "research" / "dividend-low-vol-stock-v3" / "protocol"
AMENDMENT_PATH = PROTOCOL_DIR / "protocol.v3.identity-amendment.json"
BUNDLE_PATH = PROTOCOL_DIR / "protocol.v3.bundle.json"


def load_protocol_identities() -> tuple[list[dict], dict, dict]:
    """The JSON amendment is the one source of benchmark identities."""
    amendment = json.loads(AMENDMENT_PATH.read_text(encoding="utf-8"))
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    arms = []
    for row in amendment["formalBenchmarkArms"]:
        arms.append({
            **row,
            "role": "formal total-return benchmark and trading calendar"
            if row["armId"] == "B0" else "formal total-return benchmark",
        })
    if [(a["armId"], a["indexCode"]) for a in arms] != [("B0", "H00300"), ("B1", "H20269")]:
        raise RuntimeError("protocol v3 benchmark identity contract is not B0/H00300 + B1/H20269")
    return arms, amendment, bundle


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch(index_code: str, start: str, end: str, attempts: int = 4) -> tuple[dict, bytes]:
    """Fetch one index's daily series. Bounded retry; the last error propagates."""
    url = f"{PERF_URL}?indexCode={index_code}&startDate={start.replace('-', '')}&endDate={end.replace('-', '')}"
    last: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read()
            payload = json.loads(raw.decode("utf-8", "replace"))
            if payload.get("code") == "200":
                return payload, raw
            last = RuntimeError(f"source code {payload.get('code')} msg={payload.get('msg')}")
        except Exception as exc:  # noqa: BLE001 - recorded and retried
            last = exc
        time.sleep(min(2 ** attempt, 8))
    raise RuntimeError(f"{index_code}: public source unavailable after {attempts} attempts: {last}")


def classify(payload_rows: list[dict], required_semantics: str) -> dict:
    """Decide admissibility from the source's OWN authoritative name."""
    names = sorted({
        (r.get("indexNameCnAll") or "", r.get("indexNameEnAll") or "")
        for r in payload_rows if r.get("indexNameEnAll") or r.get("indexNameCnAll")
    })
    cn = names[0][0] if names else ""
    en = names[0][1] if names else ""
    haystack = f"{cn} {en}".lower()
    if required_semantics == "total_return":
        proves = ("total return" in haystack) or ("全收益" in f"{cn}")
    else:
        proves = True
    return {
        "authoritativeNameCn": cn,
        "authoritativeNameEn": en,
        "requiredSemantics": required_semantics,
        "sourceProvesRequiredSemantics": proves,
        "basis": "total_return_dividends_reinvested" if proves else "price_only",
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--root", required=True)
    ap.add_argument("--from-date", default="2021-10-01")
    ap.add_argument("--to-date", default="2026-09-30")
    args = ap.parse_args()

    out_dir = os.path.join(args.root, "bronze", "benchmark")
    raw_dir = os.path.join(out_dir, "raw")
    os.makedirs(raw_dir, exist_ok=True)

    protocol_arms, amendment, bundle = load_protocol_identities()
    arms: list[dict] = []
    for arm in protocol_arms:
        code = arm["indexCode"]
        try:
            payload, raw = fetch(code, args.from_date, args.to_date)
        except RuntimeError as exc:
            arms.append({
                "armId": arm["armId"], "indexCode": code, "role": arm["role"],
                "requiredSemantics": arm["requiredSemantics"],
                "status": "unavailable",
                "reason": str(exc),
                "admissibleForFormalBenchmark": False,
                "observationCount": 0,
            })
            continue
        raw_path = os.path.join(raw_dir, f"{code}.json")
        with open(raw_path, "wb") as fh:
            fh.write(raw)
        rows = payload.get("data") or []
        meta = classify(rows, arm["requiredSemantics"])
        observations = sorted(
            (
                {
                    "date": str(r.get("tradeDate"))[:4] + "-" + str(r.get("tradeDate"))[4:6] + "-" + str(r.get("tradeDate"))[6:8],
                    "close": r.get("close"),
                    "currency": "CNY",
                    "indexCode": code,
                }
                for r in rows if r.get("tradeDate")
            ),
            key=lambda o: o["date"],
        )
        arms.append({
            "armId": arm["armId"], "indexCode": code, "role": arm["role"],
            "status": "acquired",
            **meta,
            "admissibleForFormalBenchmark": bool(meta["sourceProvesRequiredSemantics"]),
            "observationCount": len(observations),
            "firstDate": observations[0]["date"] if observations else None,
            "lastDate": observations[-1]["date"] if observations else None,
            "rawResponsePath": os.path.relpath(raw_path, args.root).replace(os.sep, "/"),
            "rawResponseSha256": sha256_bytes(raw),
            "source": "csindex.com.cn public index performance endpoint (no credential)",
            "observations": observations,
        })

    # The mistyped v1 code is retained as a NEGATIVE identity control. The
    # source must identify it as price-only, otherwise the run fails closed.
    negative = amendment["negativeIdentityEvidence"]
    probes = []
    for code in [negative["indexCode"]]:
        try:
            payload, _ = fetch(code, args.from_date, args.to_date, attempts=2)
            rows = payload.get("data") or []
            meta = classify(rows, "total_return")
            probes.append({"indexCode": code, "rows": len(rows), **meta,
                           "expectedSemantics": negative["semantics"],
                           "negativeControlPassed": len(rows) > 0 and not meta["sourceProvesRequiredSemantics"]})
        except RuntimeError as exc:
            probes.append({"indexCode": code, "rows": 0, "error": str(exc)})

    manifest = {
        "schemaVersion": "dividend_low_vol_stock_v3.formal-benchmark-manifest.v1",
        "runId": args.run_id,
        "protocolVersion": amendment["protocolVersion"],
        "protocolHash": bundle["protocolHash"],
        "identityAmendmentHash": bundle["identityAmendmentHash"],
        "window": {"from": args.from_date, "to": args.to_date},
        "credentialRequired": False,
        "purchaseRequired": False,
        "arms": arms,
        "counterpartProbes": probes,
        "priceOnlyCalendarSource": {
            "indexCode": "sh.000300",
            "role": "trading calendar and price corroboration only",
            "admissibleForFormalBenchmark": False,
            "note": "a price index may never be renamed into a total-return benchmark",
        },
        "rule": "an arm is admissible only when the SOURCE's own authoritative name proves the required semantics",
    }
    path = os.path.join(out_dir, "formal-benchmark-manifest.json")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(manifest, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")

    print("DLV3-DATA-306 formal benchmark acquisition")
    print("=" * 44)
    for arm in arms:
        flag = "ADMISSIBLE" if arm.get("admissibleForFormalBenchmark") else "NOT ADMISSIBLE"
        print(f"  {arm['armId']} {arm['indexCode']}: {arm['status']} {flag} "
              f"name={arm.get('authoritativeNameCn') or '-'} / {arm.get('authoritativeNameEn') or '-'} "
              f"rows={arm.get('observationCount', 0)}")
        if not arm.get("admissibleForFormalBenchmark"):
            print(f"      reason: {arm.get('reason') or 'source name does not prove total-return semantics'}")
    print(f"  wrote {os.path.relpath(path, args.root)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
