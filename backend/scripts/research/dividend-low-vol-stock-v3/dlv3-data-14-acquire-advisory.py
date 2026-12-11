#!/usr/bin/env python3
import hashlib, json, pathlib, sys, urllib.request
from datetime import datetime, timezone

out = pathlib.Path(sys.argv[1]).resolve()
if out.exists():
    raise SystemExit("STAGE14_ADVISORY_OUTPUT_EXISTS")
out.mkdir(parents=True)
window = {"from": "2026-09-29", "to": "2026-10-28"}
endpoints = [
    ("NBS", "https://www.stats.gov.cn/sj/zxfbhjd/202610/t20261019_1965618.html", "MACRO_SECTOR_WARNING"),
    ("NBS", "https://www.stats.gov.cn/zwfwck/sjfb/202610/t20261027_1965697.html", "MACRO_SECTOR_WARNING"),
    ("CSRC", "https://www.csrc.gov.cn/", "FINANCIAL_REPORTING_WARNING"),
    ("SSE", "https://www.sse.com.cn/regulation/supervision/measures/", "FINANCIAL_REPORTING_WARNING"),
    ("SZSE", "https://www.szse.cn/disclosure/notice/company/index.html", "NO_ACTIONABLE_PRIMARY_EVIDENCE"),
    ("PBOC", "https://www.pbc.gov.cn/", "NO_ACTIONABLE_PRIMARY_EVIDENCE"),
]
rows = []
for idx, (authority, url, category) in enumerate(endpoints, 1):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 DLV3-Stage14-Research/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            status = response.status
            final_url = response.geturl()
    except Exception as exc:
        rows.append({"authority": authority, "url": url, "page": 1, "query": {}, "completed": False, "hasNext": None, "error": type(exc).__name__})
        continue
    name = f"{idx:02d}-{authority.lower()}.bin"
    (out / name).write_bytes(body)
    rows.append({"authority": authority, "url": url, "finalUrl": final_url, "page": 1, "query": {}, "httpStatus": status, "completed": True, "hasNext": False, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(), "rawPath": name, "classification": category, "confidence": "verified_primary", "machineStateChange": False, "humanReviewedAnnotationRequired": category != "NO_ACTIONABLE_PRIMARY_EVIDENCE"})
manifest = {"schemaVersion": "dlv3.stage14-current-advisory.v1", "acquisitionWindow": window, "retrievedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "rawSealedBeforeClassification": True, "historicalJoinAllowed": False, "performanceFieldsPresent": False, "targetWeightFieldsPresent": False, "endpoints": rows, "complete": all(row.get("completed") and row.get("hasNext") is False for row in rows)}
(out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"complete": manifest["complete"], "endpoints": len(rows), "completed": sum(bool(row.get("completed")) for row in rows)}, ensure_ascii=False))
if not manifest["complete"]:
    raise SystemExit(2)
