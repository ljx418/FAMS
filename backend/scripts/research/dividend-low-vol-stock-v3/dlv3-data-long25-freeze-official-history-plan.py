#!/usr/bin/env python3
"""Derive the OFFICIAL_HISTORY_MAIN exact subset without opening fact values."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any


PARENT_PLAN_SHA256 = "888061659b774a46ae30dcc0634773f85ad32189626d1b6b4ce4b2a0337a5e7b"
RESUME_ADDENDUM_SHA256 = "8ec821071f8d221992fb3eb8f6870f6f52c006d190344ae4d471ee760db7fc0c"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def main() -> int:
    backend = Path(__file__).resolve().parents[3]
    workspace = backend.parent
    root = backend / "data/research/dividend-low-vol-stock-v3/long25"
    audit = workspace / "docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26"
    addendum = audit / "92_U2_LONG25_OFFICIAL_HISTORY_RESUME_ADDENDUM.md"
    if sha256(addendum.read_bytes()) != RESUME_ADDENDUM_SHA256:
        raise RuntimeError("LONG25_RESUME_ADDENDUM_HASH_MISMATCH")
    parent_path = root / "physical-acquisition-plan.json"
    parent_raw = parent_path.read_bytes()
    if sha256(parent_raw) != PARENT_PLAN_SHA256:
        raise RuntimeError("LONG25_PARENT_PLAN_HASH_MISMATCH")
    parent = json.loads(parent_raw)
    if parent.get("counters", {}).get("factValueOpens") != 0:
        raise RuntimeError("LONG25_PARENT_PLAN_VALUE_OPENED")

    official_snapshots = [
        row for row in parent["officialSnapshots"]
        if "2006-01-01" <= row["decisionAt"] <= "2009-12-31"
    ]
    official_symbols = sorted({symbol for row in official_snapshots for symbol in row["symbols"]})
    official_symbol_set = set(official_symbols)
    selected: list[dict[str, Any]] = []
    for row in parent["gapPhysicalPartitions"]:
        identity = row["identity"]
        if row["state"] != "planned":
            continue
        if row["use"] == "official_history":
            year_tokens = [token for token in identity.split("|") if token[:4].isdigit()]
            if any("2006" <= token[:4] <= "2009" for token in year_tokens):
                selected.append(row)
        elif row["domain"] == "security_master":
            symbol = identity.split("|")[1]
            if symbol in official_symbol_set:
                selected.append(row)
        elif row["domain"] == "benchmark_total_return":
            year = int(identity.rsplit("|", 1)[1])
            if 2006 <= year <= 2009:
                selected.append(row)

    selected.sort(key=lambda row: row["identity"])
    identities = [row["identity"] for row in selected]
    if len(identities) != len(set(identities)):
        raise RuntimeError("LONG25_OFFICIAL_SUBSET_DUPLICATE")
    if not selected or len(official_snapshots) != 48 or len(official_symbols) != 467:
        raise RuntimeError("LONG25_OFFICIAL_SUBSET_DENOMINATOR_MISMATCH")

    by_domain: dict[str, int] = {}
    for row in selected:
        by_domain[row["domain"]] = by_domain.get(row["domain"], 0) + 1
    references = parent["segments"]["priorSealedReferences"]
    output = {
        "schemaVersion": "dlv3.u2-long25-official-history-acquisition-plan.v1",
        "stageId": "DLV3-U2-LONG25",
        "attempt": "C0",
        "status": "OFFICIAL_HISTORY_MAIN_PLAN_FROZEN",
        "window": {"from": "2006-01-01", "to": "2026-10-30"},
        "newAcquisitionWindow": {"from": "2006-01-01", "to": "2009-12-31"},
        "parentPlanSha256": PARENT_PLAN_SHA256,
        "resumeAddendumSha256": RESUME_ADDENDUM_SHA256,
        "officialSnapshots": official_snapshots,
        "symbols": official_symbols,
        "partitions": selected,
        "partitionCount": len(selected),
        "partitionIdentitySetSha256": sha256(canonical(identities)),
        "byDomain": by_domain,
        "sealedReferences": references,
        "appendix": {
            "window": "2001-01-01..2005-12-31",
            "status": "PRE_OFFICIAL_APPENDIX_BLOCKED",
            "promotionEligible": False,
            "blockers": [
                row for row in parent["blockers"]
                if row["code"] in {
                    "BLOCKED_DATA_PREINDEX_FREE_FLOAT_AND_PIT_ELIGIBILITY",
                    "BLOCKED_DATA_MEMBERSHIP_2005",
                }
            ],
        },
        "remainingMainGaps": [
            row for row in parent["blockers"]
            if row["code"] in {
                "BLOCKED_DATA_2024Q4_TO_2025Q3_COMPOSITE_GAP",
                "BLOCKED_DATA_2026_POST_1028",
            }
        ],
        "counters": {
            "factValueOpens": 0,
            "performanceRuns": 0,
            "holdoutReuses": 0,
            "productionDatabaseOpens": 0,
        },
    }
    raw = canonical(output)
    path = root / "official-history-acquisition-plan.json"
    if path.exists() and path.read_bytes() != raw:
        raise RuntimeError("LONG25_OFFICIAL_HISTORY_PLAN_IMMUTABLE")
    if not path.exists():
        path.write_bytes(raw)
    print(json.dumps({
        "status": output["status"],
        "planSha256": sha256(raw),
        "partitionCount": output["partitionCount"],
        "partitionIdentitySetSha256": output["partitionIdentitySetSha256"],
        "byDomain": output["byDomain"],
        "counters": output["counters"],
    }, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
