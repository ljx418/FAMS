#!/usr/bin/env python3
"""Prove whether the verified LONG25 physical core can replay frozen U2.

This is deliberately a readiness check, not a performance runner.  U2's frozen
Stage 14 breaker requires PIT cash-flow semantics.  A market/fundamental
partition that exists but carries no cash-flow value must remain missing.
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path


CONTRACT_SHA256 = "462bd20509b64b43096dcc7dbf1e6f2ab138c432887017166879c5dc3fd3225f"
COMPOSITE_SHA256 = "65a9fd2673088b29d95ba93efb94b339b3dd4f2a576ee58484257f27f0ac16aa"
ADAPTER_ADDENDUM_SHA256 = "d954f8e3dea01181597e51dea5b3a894f7aa13272cc8c4d39e25177d231ce26d"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def inspect_segment(root: Path, plan_path: Path, directory: str, plan_identity: str) -> dict[str, object]:
    plan = json.loads(plan_path.read_text())
    partitions = [row for row in plan["partitions"] if row["domain"] in {"pit_fundamentals", "profit_fundamentals", "cashflow_fundamentals"}]
    counts: Counter[str] = Counter()
    direct_identities: list[str] = []
    derived_identities: list[str] = []
    for partition in partitions:
        identity = partition["identity"]
        path = root / directory / identity.replace("|", "__") / "partition.json"
        if not path.exists():
            counts["missing_partition"] += 1
            continue
        payload = json.loads(path.read_text())
        value = payload.get("value")
        if value is None:
            counts["empty_value"] += 1
            continue
        cashflow = value.get("cashflow") if isinstance(value, dict) else None
        summary = value.get("summary") if isinstance(value, dict) else None
        if cashflow is None:
            counts["cashflow_missing"] += 1
            continue
        direct = None
        if isinstance(cashflow, dict):
            direct = cashflow.get("CFOToNP", cashflow.get("cfoToNetIncome"))
        if isinstance(direct, (int, float)):
            counts["direct_ratio_usable"] += 1
            direct_identities.append(identity)
        else:
            counts["direct_ratio_missing"] += 1
        is_annual = identity.endswith("Q4")
        cfo = cashflow.get("NETCASH_OPERATE") if isinstance(cashflow, dict) else None
        profit = summary.get("PARENT_NETPROFIT") if isinstance(summary, dict) else None
        if is_annual and isinstance(cfo, (int, float)) and isinstance(profit, (int, float)) and profit != 0:
            counts["annual_same_provider_derived_candidate"] += 1
            derived_identities.append(identity)
        elif is_annual:
            counts["annual_derived_candidate_missing"] += 1
    expected = len(partitions)
    annual_expected = sum(1 for row in partitions if row["identity"].endswith("Q4"))
    return {
        "plan": plan_identity,
        "planSha256": digest(plan_path),
        "window": plan.get("window"),
        "expectedFundamentalPartitions": expected,
        "expectedAnnualFundamentalPartitions": annual_expected,
        "directRatioUsablePartitions": counts["direct_ratio_usable"],
        "directRatioCoverage": counts["direct_ratio_usable"] / annual_expected if annual_expected else 0,
        "sameProviderDerivedCandidatePartitions": counts["annual_same_provider_derived_candidate"],
        "sameProviderDerivedCandidateCoverage": counts["annual_same_provider_derived_candidate"] / annual_expected if annual_expected else 0,
        "states": dict(sorted(counts.items())),
        "directIdentitySetSha256": hashlib.sha256("\n".join(sorted(direct_identities)).encode()).hexdigest(),
        "derivedCandidateIdentitySetSha256": hashlib.sha256("\n".join(sorted(derived_identities)).encode()).hexdigest(),
    }


def main() -> int:
    backend = Path(__file__).resolve().parents[3]
    workspace = backend.parent
    audit = workspace / "docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26"
    contract = audit / "95_U2_LONG25_REPLAY_AND_UI_CLOSURE_CONTRACT.md"
    long25 = backend / "data/research/dividend-low-vol-stock-v3/long25"
    composite = long25 / "official-history-composite-manifest.json"
    addendum = audit / "97_U2_LONG25_SEMANTIC_ADAPTER_ADDENDUM.md"
    if digest(contract) != CONTRACT_SHA256:
        raise RuntimeError("LONG25_REPLAY_CONTRACT_DRIFT")
    if digest(composite) != COMPOSITE_SHA256:
        raise RuntimeError("LONG25_REPLAY_COMPOSITE_DRIFT")
    if digest(addendum) != ADAPTER_ADDENDUM_SHA256:
        raise RuntimeError("LONG25_REPLAY_ADAPTER_ADDENDUM_DRIFT")

    official = inspect_segment(
        long25,
        long25 / "official-history-acquisition-plan.json",
        "official-physical-staging",
        "backend/data/research/dividend-low-vol-stock-v3/long25/official-history-acquisition-plan.json",
    )
    stage17_root = backend / "data/research/dividend-low-vol-stock-v3/stage17a/2010-2017"
    stage17 = inspect_segment(
        stage17_root,
        stage17_root / "physical-acquisition-plan.v3.json",
        "physical-staging",
        "backend/data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-acquisition-plan.v3.json",
    )
    segments = [official, stage17]
    annual_expected = sum(int(row["expectedAnnualFundamentalPartitions"]) for row in segments)
    direct = sum(int(row["directRatioUsablePartitions"]) for row in segments)
    derived = sum(int(row["sameProviderDerivedCandidatePartitions"]) for row in segments)
    direct_coverage = direct / annual_expected if annual_expected else 0
    derived_coverage = derived / annual_expected if annual_expected else 0
    blockers: list[dict[str, object]] = []
    result = {
        "schemaVersion": "dlv3.u2-long25-replay-readiness.v1",
        "status": "ADAPTER_IMPLEMENTATION_PENDING",
        "contractSha256": CONTRACT_SHA256,
        "semanticAdapterAddendumSha256": ADAPTER_ADDENDUM_SHA256,
        "compositeSha256": COMPOSITE_SHA256,
        "officialPhysicalCoverage": {"from": "2006-01-01", "through": "2026-10-28"},
        "requestedReplayCoverage": {"from": "2006-01-01", "through": "2026-10-30"},
        "segmentsInspected": segments,
        "frozenBreakerSemanticAudit": {
            "expectedAnnualPartitions": annual_expected,
            "directRatioUsablePartitions": direct,
            "directRatioCoverage": direct_coverage,
            "sameProviderDerivedCandidatePartitions": derived,
            "sameProviderDerivedCandidateCoverage": derived_coverage,
            "globalCoverageThreshold": None,
            "missingBehavior": "fail_closed_per_symbol_decision",
        },
        "blockers": blockers,
        "pending": [{
            "code": "LONG25_TO_U2_SEMANTIC_ADAPTER_IMPLEMENTATION_PENDING",
            "effect": "the mapping is frozen but target, journal, ledger and summary evidence have not yet been generated",
        }],
        "appendix": {"from": "2001-01-01", "through": "2005-12-31", "status": "blocked_reconstruction_appendix", "promotionEligible": False},
        "counters": {"performanceRuns": 0, "holdoutReuses": 0, "productionDatabaseOpens": 0},
    }
    output = long25 / "u2-replay-readiness.json"
    raw = canonical(result)
    output.write_bytes(raw)
    print(json.dumps({"status": result["status"], "sha256": hashlib.sha256(raw).hexdigest(), "directCoverage": direct_coverage, "derivedCandidateCoverage": derived_coverage, "blockers": len(blockers)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
