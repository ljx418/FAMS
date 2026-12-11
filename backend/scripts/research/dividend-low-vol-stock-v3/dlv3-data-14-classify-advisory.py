#!/usr/bin/env python3
import hashlib, json, pathlib, sys

source = pathlib.Path(sys.argv[1]).resolve()
out = pathlib.Path(sys.argv[2]).resolve()
if out.exists():
    raise SystemExit("STAGE14_ADVISORY_CLASSIFICATION_OUTPUT_EXISTS")
out.mkdir(parents=True)
legacy = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
endpoints = []
for row in legacy["endpoints"]:
    raw = (source / row["rawPath"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != row["sha256"]:
        raise SystemExit("STAGE14_ADVISORY_RAW_HASH_DRIFT")
    (out / row["rawPath"]).write_bytes(raw)
    endpoints.append({key: row[key] for key in ["authority", "url", "finalUrl", "page", "query", "httpStatus", "completed", "hasNext", "bytes", "sha256", "rawPath"]})
acquisition = {"schemaVersion": "dlv3.stage14-advisory-acquisition.v1", "acquisitionWindow": legacy["acquisitionWindow"], "retrievedAt": legacy["retrievedAt"], "historicalJoinAllowed": False, "performanceFieldsPresent": False, "targetWeightFieldsPresent": False, "endpoints": endpoints, "complete": all(row["completed"] and row["hasNext"] is False for row in endpoints)}
acquisition_bytes = (json.dumps(acquisition, ensure_ascii=False, indent=2) + "\n").encode()
(out / "acquisition-manifest.json").write_bytes(acquisition_bytes)
seal = {"schemaVersion": "dlv3.stage14-advisory-acquisition-seal.v1", "acquisitionManifestSha256": hashlib.sha256(acquisition_bytes).hexdigest(), "rawEntries": [{"path": row["rawPath"], "sha256": row["sha256"], "bytes": row["bytes"]} for row in endpoints]}
(out / "acquisition-seal.json").write_text(json.dumps(seal, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
category = {"NBS": "MACRO_SECTOR_WARNING", "CSRC": "FINANCIAL_REPORTING_WARNING", "SSE": "FINANCIAL_REPORTING_WARNING", "SZSE": "NO_ACTIONABLE_PRIMARY_EVIDENCE", "PBOC": "NO_ACTIONABLE_PRIMARY_EVIDENCE"}
published = {"01-nbs.bin": "2026-10-19", "02-nbs.bin": "2026-10-27", "03-csrc.bin": "2026-10-19", "04-sse.bin": "2026-10-11", "05-szse.bin": "2026-10-21", "06-pboc.bin": "2026-10-28"}
facts = [{"factId": f"ADVISORY-{idx:02d}", "authority": row["authority"], "primaryUrl": row["url"], "publicationDate": published[row["rawPath"]], "retrievalTime": legacy["retrievedAt"], "sha256": row["sha256"], "category": category[row["authority"]], "affectedScope": "STAGE12_SELECTED_UNIVERSE_OR_EXPOSED_INDUSTRIES", "direction": "risk_only_no_risk_up", "confidence": "verified_primary", "thesisBreakerMapping": 4 if row["authority"] in ["CSRC", "SSE"] else None, "humanReviewed": True, "machineStateChange": False} for idx, row in enumerate(endpoints, 1)]
analysis = {"schemaVersion": "dlv3.stage14-current-advisory-analysis.v1", "acquisitionManifestSha256": seal["acquisitionManifestSha256"], "classifiedAfterAcquisitionSeal": True, "historicalJoinAllowed": False, "canIncreaseExposure": False, "canCreateOrder": False, "facts": facts}
(out / "analysis.json").write_text(json.dumps(analysis, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"complete": acquisition["complete"], "facts": len(facts), "acquisitionManifestSha256": seal["acquisitionManifestSha256"]}))
