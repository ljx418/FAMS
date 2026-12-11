#!/usr/bin/env python3
import argparse
import concurrent.futures
import hashlib
import json
import pathlib
import time
from typing import Any

import requests

URL = "https://datacenter-web.eastmoney.com/api/data/v1/get"
FROM = "2018-01-01"
CEILING = "2024-09-30"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def date(value: Any) -> str | None:
    if value is None or value == "":
        return None
    return str(value)[:10]


def fetch(symbol: str) -> dict[str, Any]:
    params = {
        "reportName": "RPT_SHAREBONUS_DET",
        "columns": "ALL",
        "filter": f'(SECURITY_CODE="{symbol}")(EX_DIVIDEND_DATE>=\'{FROM}\')(EX_DIVIDEND_DATE<=\'{CEILING}\')(PLAN_NOTICE_DATE<=\'{CEILING}\')(EQUITY_RECORD_DATE<=\'{CEILING}\')(NOTICE_DATE<=\'{CEILING}\')',
        "pageSize": "500",
        "pageNumber": "1",
        "sortColumns": "EX_DIVIDEND_DATE,PLAN_NOTICE_DATE",
        "sortTypes": "1,1",
        "source": "WEB",
        "client": "WEB",
    }
    last_error = ""
    for attempt in range(5):
        try:
            response = requests.get(URL, params=params, timeout=30)
            response.raise_for_status()
            payload = response.json()
            if not payload.get("success") and int(payload.get("code") or 0) == 9201:
                return {"provider": "eastmoney", "endpoint": URL, "serverFilter": params["filter"], "symbol": symbol, "rows": []}
            if not payload.get("success"):
                raise RuntimeError(f"provider:{payload.get('code')}:{payload.get('message')}")
            result = payload.get("result") or {}
            if int(result.get("pages") or 0) > 1:
                raise RuntimeError("STAGE12_ACTION_PAGINATION_EXCEEDED")
            rows = result.get("data") or []
            bounded = []
            for row in rows:
                dates = {key: date(row.get(key)) for key in ["PLAN_NOTICE_DATE", "EQUITY_RECORD_DATE", "EX_DIVIDEND_DATE", "REPORT_DATE", "NOTICE_DATE", "PUBLISH_DATE"]}
                if dates["EX_DIVIDEND_DATE"] is None:
                    raise RuntimeError("STAGE12_ACTION_EX_DATE_MISSING")
                if any(value is not None and value > CEILING for value in dates.values()):
                    raise RuntimeError(f"STAGE12_ACTION_SERVER_BOUNDARY_VIOLATION:{symbol}:{dates}")
                bounded.append({
                    "symbol": symbol,
                    "announcementDate": dates["PLAN_NOTICE_DATE"],
                    "recordDate": dates["EQUITY_RECORD_DATE"],
                    "exDate": dates["EX_DIVIDEND_DATE"],
                    "reportPeriod": dates["REPORT_DATE"],
                    "noticeDate": dates["NOTICE_DATE"],
                    "cashDividendPerShare": float(row.get("PRETAX_BONUS_RMB") or 0) / 10,
                    "stockDividendPerShare": float(row.get("BONUS_RATIO") or 0) / 10,
                    "reserveToStockPerShare": float(row.get("IT_RATIO") or 0) / 10,
                    "status": str(row.get("ASSIGN_PROGRESS") or ""),
                    "source": "eastmoney:RPT_SHAREBONUS_DET",
                })
            raw = {"provider": "eastmoney", "endpoint": URL, "serverFilter": params["filter"], "symbol": symbol, "rows": bounded}
            return raw
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"STAGE12_ACTION_ACQUISITION_FAILED:{symbol}:{last_error}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage7a-manifest", required=True)
    parser.add_argument("--output-root", required=True)
    args = parser.parse_args()
    manifest_bytes = pathlib.Path(args.stage7a_manifest).read_bytes()
    manifest = json.loads(manifest_bytes)
    raw_domain = next(item for item in manifest["domains"] if item["domain"] == "raw_ohlc")
    symbols = sorted({item["partitionKey"].split("|")[1] for item in raw_domain["partitions"]})
    if len(symbols) != 508:
        raise RuntimeError(f"STAGE12_ACTION_UNIVERSE_MISMATCH:{len(symbols)}")
    output = pathlib.Path(args.output_root)
    output.mkdir(parents=True, exist_ok=False)
    responses: dict[str, dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(fetch, symbol): symbol for symbol in symbols}
        for index, future in enumerate(concurrent.futures.as_completed(futures), 1):
            symbol = futures[future]
            responses[symbol] = future.result()
            if index % 50 == 0:
                print(f"STAGE12_ACTION_PROGRESS {index}/{len(symbols)}", flush=True)
    all_rows = [row for symbol in symbols for row in responses[symbol]["rows"]]
    all_rows.sort(key=lambda row: (row["symbol"], row["exDate"], row["announcementDate"] or "", row["cashDividendPerShare"], row["stockDividendPerShare"], row["reserveToStockPerShare"]))
    identity = lambda row: (row["symbol"], row["exDate"], row["cashDividendPerShare"], row["stockDividendPerShare"], row["reserveToStockPerShare"])
    duplicate_identities: list[str] = []
    seen: set[tuple[Any, ...]] = set()
    unique_rows = []
    for row in all_rows:
        key = identity(row)
        if key in seen:
            duplicate_identities.append("|".join(map(str, key)))
            continue
        seen.add(key)
        unique_rows.append(row)
    payload = {"schemaVersion": "dlv3.stage12-bounded-actions.v1", "provider": "eastmoney", "endpoint": URL, "serverBounded": True, "from": FROM, "ceiling": CEILING, "universeCount": len(symbols), "rows": unique_rows}
    payload_bytes = canonical(payload)
    (output / "payload.json").write_bytes(payload_bytes)
    raw_manifest = []
    raw_dir = output / "provider-responses"
    raw_dir.mkdir()
    for symbol in symbols:
        data = canonical(responses[symbol])
        path = raw_dir / f"{symbol}.json"
        path.write_bytes(data)
        raw_manifest.append({"symbol": symbol, "path": f"provider-responses/{symbol}.json", "sha256": sha(data), "rows": len(responses[symbol]["rows"])})
    receipt = {"schemaVersion": "dlv3.stage12-action-acquisition-receipt.v1", "authorizationBoundary": {"publicFreeNoCredential": True, "dateCeiling": CEILING, "finalHoldoutRead": False}, "sourceManifestSha256": sha(manifest_bytes), "universeCount": len(symbols), "providerResponseCount": len(raw_manifest), "rawRows": len(all_rows), "uniqueRows": len(unique_rows), "duplicateRowsRemoved": len(duplicate_identities), "duplicateIdentitySha256": sha(canonical(sorted(duplicate_identities))), "payloadSha256": sha(payload_bytes), "allPersistedDateFieldsWithinCeiling": True, "partitions": raw_manifest}
    (output / "receipt.json").write_bytes(canonical(receipt))
    print(json.dumps({"symbols": len(symbols), "rawRows": len(all_rows), "uniqueRows": len(unique_rows), "duplicates": len(duplicate_identities), "payloadSha256": receipt["payloadSha256"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
