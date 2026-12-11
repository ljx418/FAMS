#!/usr/bin/env python3
"""Acquire only cutoff-bounded Eastmoney RPT_SHAREBONUS_DET partitions."""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import pathlib
import time
import urllib.parse
import urllib.request

ENDPOINT = "https://datacenter-web.eastmoney.com/api/data/v1/get"
CUTOFF = "2024-09-30"

def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()

def fetch(symbol: str) -> tuple[str, dict, bytes]:
    params = {
        "sortColumns": "REPORT_DATE", "sortTypes": "-1", "pageSize": "500", "pageNumber": "1",
        "reportName": "RPT_SHAREBONUS_DET", "columns": "ALL", "quoteColumns": "", "source": "WEB", "client": "WEB",
        "filter": f"(SECURITY_CODE=\"{symbol}\")(REPORT_DATE<='{CUTOFF}')(NOTICE_DATE<='{CUTOFF}')",
    }
    url = ENDPOINT + "?" + urllib.parse.urlencode(params)
    last: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 DLV3-Stage7A1/1.0"})
            with urllib.request.urlopen(req, timeout=30) as response:
                raw = response.read()
                obj = json.loads(raw)
                if response.status == 200 and obj.get("code") == 9201 and obj.get("result") is None:
                    payload = {"schemaVersion": "dlv3.stage7a1.eastmoney-dividend-raw.v1", "symbol": symbol,
                               "endpoint": ENDPOINT, "params": params, "rowCount": 0, "rows": [],
                               "providerEmptyCode": 9201}
                    return symbol, payload, raw
                if response.status != 200 or not obj.get("success"):
                    raise RuntimeError(f"HTTP/provider failure status={response.status} body={raw[:200]!r}")
                rows = (obj.get("result") or {}).get("data") or []
                for row in rows:
                    for field in ("REPORT_DATE", "NOTICE_DATE"):
                        value = row.get(field)
                        if not isinstance(value, str) or value[:10] > CUTOFF:
                            raise RuntimeError(f"future or missing {field} for {symbol}: {value!r}")
                payload = {"schemaVersion": "dlv3.stage7a1.eastmoney-dividend-raw.v1", "symbol": symbol,
                           "endpoint": ENDPOINT, "params": params, "rowCount": len(rows), "rows": rows}
                return symbol, payload, raw
        except Exception as exc:
            last = exc
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"{symbol}: {last}")

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage7a-root", required=True)
    parser.add_argument("--output-root", required=True)
    parser.add_argument("--resume-missing", action="store_true")
    parser.add_argument("--audit-existing", action="store_true")
    args = parser.parse_args()
    stage7a = pathlib.Path(args.stage7a_root).resolve()
    output = pathlib.Path(args.output_root).resolve()
    allowed_parent = (pathlib.Path.cwd() / "data" / "gpt-audit" / "dividend-low-vol-stock-v3" / "scratch").resolve()
    if allowed_parent not in output.parents or not output.name.startswith("DLV3-STAGE7A1-") or (output.exists() and not args.resume_missing):
        raise SystemExit(f"STAGE7A1_OUTPUT_PATH_UNSAFE: {output}")
    master = json.loads((stage7a / "derived" / "security-master.json").read_text())
    symbols = sorted(row["symbol"] for row in master["rows"])
    if len(symbols) != 508 or len(set(symbols)) != 508:
        raise SystemExit(f"STAGE7A1_UNIVERSE_MISMATCH: {len(symbols)}")
    raw_dir = output / "raw" / "dividend-lineage"
    raw_dir.mkdir(parents=True, exist_ok=args.resume_missing)
    existing = set()
    results, failures = [], []
    if args.resume_missing and not args.audit_existing:
        for path in sorted(raw_dir.glob("*.json")):
            content = path.read_bytes()
            payload = json.loads(content)
            symbol = path.stem
            existing.add(symbol)
            results.append({"symbol": symbol, "state": "valid" if payload["rowCount"] else "valid_empty",
                            "rowCount": payload["rowCount"], "sha256": hashlib.sha256(content).hexdigest(),
                            "providerResponseSha256": None})
    pending = [symbol for symbol in symbols if symbol not in existing]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(fetch, symbol): symbol for symbol in pending}
        for future in concurrent.futures.as_completed(futures):
            symbol = futures[future]
            try:
                _, payload, provider_raw = future.result()
                content = canonical(payload)
                target = raw_dir / f"{symbol}.json"
                if target.exists():
                    if target.read_bytes() != content:
                        raise RuntimeError(f"provider content drift for existing append-only partition {symbol}")
                else:
                    target.write_bytes(content)
                results.append({"symbol": symbol, "state": "valid" if payload["rowCount"] else "valid_empty",
                                "rowCount": payload["rowCount"], "sha256": hashlib.sha256(content).hexdigest(),
                                "providerResponseSha256": hashlib.sha256(provider_raw).hexdigest()})
            except Exception as exc:
                failures.append({"symbol": symbol, "state": "failed_transient", "error": str(exc)})
    accounting = {"schemaVersion": "dlv3.stage7a1.acquisition-accounting.v1", "expected": len(symbols),
                  "valid": sum(x["state"] == "valid" for x in results),
                  "validEmpty": sum(x["state"] == "valid_empty" for x in results),
                  "failedTransient": len(failures), "conserved": len(results) + len(failures) == len(symbols),
                  "partitions": sorted(results + failures, key=lambda x: x["symbol"])}
    (output / "acquisition-accounting.json").write_bytes(canonical(accounting))
    print(json.dumps({k: accounting[k] for k in ("expected", "valid", "validEmpty", "failedTransient", "conserved")}, sort_keys=True))
    return 0 if not failures else 2

if __name__ == "__main__":
    raise SystemExit(main())
