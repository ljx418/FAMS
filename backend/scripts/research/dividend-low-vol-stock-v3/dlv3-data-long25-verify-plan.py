#!/usr/bin/env python3
"""Independent read-only verification and falsification for the LONG25 denominator plan."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any


EXPECTED_PLAN_SHA256 = "888061659b774a46ae30dcc0634773f85ad32189626d1b6b4ce4b2a0337a5e7b"
EXPECTED_IDENTITY_SHA256 = "5dddf8730eb6d0b47aff923caf7203f5f05ec599542f7fad5465a7c6ecc45383"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def validate(plan: dict[str, Any]) -> list[str]:
    findings: list[str] = []
    parts = plan.get("gapPhysicalPartitions") or []
    identities = [row.get("identity") for row in parts]
    if len(parts) != 102046 or len(set(identities)) != len(parts):
        findings.append("PHYSICAL_EXACT_SET_MISMATCH")
    if sha256(canonical(identities)) != EXPECTED_IDENTITY_SHA256:
        findings.append("PHYSICAL_IDENTITY_HASH_MISMATCH")
    if plan.get("segments", {}).get("preIndexReconstruction", {}).get("promotionEligible") is not False:
        findings.append("PREINDEX_PROMOTION_LEAK")
    preindex_market_cap = [row for row in parts if row.get("domain") == "pit_free_float_market_cap"]
    if len(preindex_market_cap) != 56398 or any(row.get("state") != "blocked_source" for row in preindex_market_cap):
        findings.append("PREINDEX_FREE_FLOAT_BLOCKER_MISMATCH")
    membership_2005 = [row for row in parts if row.get("domain") == "historical_csi300_membership"]
    if len(membership_2005) != 12 or any(row.get("state") != "blocked_provider_empty" or not row.get("query", {}).get("date", "").startswith("2005-") for row in membership_2005):
        findings.append("MEMBERSHIP_2005_FALSE_GREEN")
    benchmark = [row for row in parts if row.get("domain") == "benchmark_total_return"]
    expected_na = {
        "benchmark_total_return|H00300|2001", "benchmark_total_return|H00300|2002",
        "benchmark_total_return|H00300|2003",
        "benchmark_total_return|H20269|2001", "benchmark_total_return|H20269|2002",
        "benchmark_total_return|H20269|2003", "benchmark_total_return|H20269|2004",
    }
    actual_na = {row["identity"] for row in benchmark if row.get("state") == "structural_not_applicable"}
    if actual_na != expected_na:
        findings.append("BENCHMARK_APPLICABILITY_MISMATCH")
    blocker_codes = {row.get("code") for row in plan.get("blockers") or []}
    required = {"BLOCKED_DATA_PREINDEX_FREE_FLOAT_AND_PIT_ELIGIBILITY", "BLOCKED_DATA_MEMBERSHIP_2005", "BLOCKED_DATA_2024Q4_TO_2025Q3_COMPOSITE_GAP", "BLOCKED_DATA_2026_POST_1028"}
    if blocker_codes != required or plan.get("status") != "LONG25_PHYSICAL_DENOMINATOR_FROZEN_BLOCKED_DATA":
        findings.append("BLOCKER_REGISTER_MISMATCH")
    counters = plan.get("counters") or {}
    if counters != {"factValueOpens": 0, "performanceRuns": 0, "holdoutReuses": 0, "productionDatabaseOpens": 0}:
        findings.append("FORBIDDEN_COUNTER_NONZERO")
    for reference in plan.get("segments", {}).get("priorSealedReferences") or []:
        path = Path(__file__).resolve().parents[4] / reference["path"]
        if not path.is_file() or sha256(path.read_bytes()) != reference["sha256"]:
            findings.append(f"SEALED_REFERENCE_DRIFT:{reference['identity']}")
    return findings


def main() -> int:
    workspace = Path(__file__).resolve().parents[4]
    path = workspace / "backend/data/research/dividend-low-vol-stock-v3/long25/physical-acquisition-plan.json"
    raw = path.read_bytes()
    if sha256(raw) != EXPECTED_PLAN_SHA256:
        raise RuntimeError("LONG25_PLAN_HASH_MISMATCH")
    plan = json.loads(raw.decode("utf-8"))
    findings = validate(plan)
    mutations: list[tuple[str, dict[str, Any], str]] = []
    mutated = copy.deepcopy(plan)
    mutated["segments"]["preIndexReconstruction"]["promotionEligible"] = True
    mutations.append(("preindex-promotion", mutated, "PREINDEX_PROMOTION_LEAK"))
    mutated = copy.deepcopy(plan)
    mutated["gapPhysicalPartitions"].pop()
    mutations.append(("missing-partition", mutated, "PHYSICAL_EXACT_SET_MISMATCH"))
    mutated = copy.deepcopy(plan)
    next(row for row in mutated["gapPhysicalPartitions"] if row["domain"] == "historical_csi300_membership")["state"] = "planned"
    mutations.append(("membership-2005-false-green", mutated, "MEMBERSHIP_2005_FALSE_GREEN"))
    mutated = copy.deepcopy(plan)
    next(row for row in mutated["gapPhysicalPartitions"] if row["identity"] == "benchmark_total_return|H00300|2001")["state"] = "planned"
    mutations.append(("benchmark-before-base", mutated, "BENCHMARK_APPLICABILITY_MISMATCH"))
    mutated = copy.deepcopy(plan)
    mutated["blockers"] = mutated["blockers"][:-1]
    mutations.append(("blocker-removed", mutated, "BLOCKER_REGISTER_MISMATCH"))
    mutated = copy.deepcopy(plan)
    mutated["counters"]["performanceRuns"] = 1
    mutations.append(("performance-counter", mutated, "FORBIDDEN_COUNTER_NONZERO"))
    mutation_results = []
    for name, candidate, expected in mutations:
        observed = validate(candidate)
        caught = expected in observed
        mutation_results.append({"name": name, "expected": expected, "caught": caught})
        if not caught:
            findings.append(f"MUTATION_NOT_CAUGHT:{name}")
    result = {
        "schemaVersion": "dlv3.u2-long25-plan-independent-verification.v1",
        "verdict": "VERIFIED" if not findings else "FAILED_CORRECTNESS",
        "findings": findings,
        "planSha256": sha256(raw),
        "identitySetSha256": sha256(canonical([row["identity"] for row in plan["gapPhysicalPartitions"]])),
        "partitionCount": len(plan["gapPhysicalPartitions"]),
        "mutations": mutation_results,
        "mutationsCaught": sum(1 for row in mutation_results if row["caught"]),
        "mutationsExpected": len(mutation_results),
    }
    output = workspace / "backend/data/research/dividend-low-vol-stock-v3/long25/independent-plan-verification.json"
    output.write_bytes(canonical(result))
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if not findings else 1


if __name__ == "__main__":
    raise SystemExit(main())
