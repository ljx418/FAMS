#!/usr/bin/env python3
"""Build the immutable LONG25 composite physical denominator from metadata only."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
from typing import Any


CONTRACT_SHA256 = "64128a20e1bde18058416e134b94b66a0ab2accc801808ee74a560794d9e0e06"
AUTHORIZATION_SHA256 = "bc60e35884f8a980ad20aba6d3544e7232e488416cdf93b2f958cec63b306959"
METADATA_PLAN_SHA256 = "1909a74d47f52a5efc74fffe1a8d4b28d80182aece18ff1cc664fa6575c28b49"
METADATA_SUMMARY_SHA256 = "65123f112c208c879375eccc4c76a8eac9b68953470349b10a3f8ac8ddae14af"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def read_bound(path: Path, expected: str, guard: str) -> dict[str, Any]:
    raw = path.read_bytes()
    if sha256(raw) != expected:
        raise RuntimeError(guard)
    return json.loads(raw.decode("utf-8"))


def metadata(root: Path, key: str, expected_plan: str) -> dict[str, Any]:
    path = root / "metadata-staging" / key.replace("|", "__") / "response.json"
    payload = json.loads(path.read_text(encoding="utf-8"))
    if payload.get("planSha256") != expected_plan:
        raise RuntimeError(f"LONG25_METADATA_RESPONSE_PLAN_DRIFT:{key}")
    response = payload.get("response")
    if payload.get("responseSha256") != sha256(canonical(response)):
        raise RuntimeError(f"LONG25_METADATA_RESPONSE_HASH_DRIFT:{key}")
    return response


def is_a_share(provider_code: str) -> bool:
    return bool(re.fullmatch(r"sh\.(?:600|601|603|605|688|689)\d{3}", provider_code) or re.fullmatch(r"sz\.(?:000|001|002|003|300|301)\d{3}", provider_code))


def partition(domain: str, identity: str, provider: str, endpoint: str, query: dict[str, str], use: str, state: str = "planned") -> dict[str, Any]:
    return {"domain": domain, "identity": identity, "provider": provider, "endpoint": endpoint, "query": query, "use": use, "state": state}


def main() -> int:
    backend = Path(__file__).resolve().parents[3]
    workspace = backend.parent
    root = backend / "data/research/dividend-low-vol-stock-v3/long25"
    audit = workspace / "docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26"
    if sha256((audit / "88_U2_LONG25_PHYSICAL_DATA_CONTRACT.md").read_bytes()) != CONTRACT_SHA256:
        raise RuntimeError("LONG25_CONTRACT_HASH_MISMATCH")
    if sha256((audit / "90_U2_LONG25_C0_AUTHORIZATION_RECEIPT.json").read_bytes()) != AUTHORIZATION_SHA256:
        raise RuntimeError("LONG25_AUTHORIZATION_HASH_MISMATCH")
    plan = read_bound(root / "metadata-request-plan.json", METADATA_PLAN_SHA256, "LONG25_METADATA_PLAN_HASH_MISMATCH")
    summary = read_bound(root / "metadata-acquisition-summary.json", METADATA_SUMMARY_SHA256, "LONG25_METADATA_SUMMARY_HASH_MISMATCH")
    if summary.get("completedAuthorityRequests") != 108 or summary.get("counters", {}).get("factValueOpens") != 0:
        raise RuntimeError("LONG25_METADATA_DENOMINATOR_INCOMPLETE")

    preindex_snapshots: list[dict[str, Any]] = []
    preindex_years: dict[str, set[int]] = {}
    official_snapshots: list[dict[str, Any]] = []
    official_years: dict[str, set[int]] = {}
    membership_2005_empty: list[str] = []
    metadata_manifest: list[dict[str, Any]] = []
    for request in plan["requests"]:
        key = request["partitionKey"]
        response = metadata(root, key, METADATA_PLAN_SHA256)
        response_path = root / "metadata-staging" / key.replace("|", "__") / "response.json"
        metadata_manifest.append({"partitionKey": key, "sha256": sha256(response_path.read_bytes()), "rowCount": len(response.get("rows") or []), "errorCode": response.get("errorCode")})
        if response.get("errorCode") != "0":
            raise RuntimeError(f"LONG25_METADATA_PROVIDER_ERROR:{key}:{response.get('errorCode')}")
        fields = response["fields"]
        if request["domain"] == "preindex_active_a_share_universe_metadata":
            code_index, status_index, name_index = fields.index("code"), fields.index("tradeStatus"), fields.index("code_name")
            rows = [row for row in response["rows"] if row[status_index] == "1" and is_a_share(row[code_index])]
            symbols = sorted({row[code_index][3:] for row in rows})
            preindex_snapshots.append({"decisionAt": request["query"]["day"], "symbols": symbols, "symbolCount": len(symbols), "use": request["use"]})
            for symbol in symbols:
                preindex_years.setdefault(symbol, set()).add(int(request["query"]["day"][:4]))
        else:
            date = request["query"]["date"]
            if not response["rows"]:
                if date[:4] == "2005":
                    membership_2005_empty.append(date)
                    continue
                raise RuntimeError(f"LONG25_UNEXPECTED_MEMBERSHIP_EMPTY:{date}")
            code_index, update_index, name_index = fields.index("code"), fields.index("updateDate"), fields.index("code_name")
            rows = response["rows"]
            symbols = sorted({row[code_index][3:] for row in rows if is_a_share(row[code_index])})
            if len(symbols) != 300 or any(row[update_index] > date for row in rows):
                raise RuntimeError(f"LONG25_MEMBERSHIP_PIT_INVALID:{date}")
            official_snapshots.append({"decisionAt": date, "symbols": symbols, "symbolCount": len(symbols), "providerEffectiveDates": sorted({row[update_index] for row in rows})})
            for symbol in symbols:
                official_years.setdefault(symbol, set()).add(int(date[:4]))

    gap_partitions: list[dict[str, Any]] = []
    all_symbols = sorted(set(preindex_years) | set(official_years))
    for symbol in all_symbols:
        gap_partitions.append(partition("security_master", f"security_master|{symbol}", "baostock_public_api", "query_stock_basic", {"symbol": symbol}, "long25_identity"))
    for symbol, years in sorted(preindex_years.items()):
        for year in sorted(years):
            window = {"from": f"{year}-01-01", "to": f"{year}-12-31", "symbol": symbol}
            gap_partitions.extend([
                partition("prices_raw", f"prices_raw|{symbol}|{year}", "baostock_public_api", "query_history_k_data_plus", {**window, "adjustflag": "3"}, "preindex_reconstruction_only"),
                partition("prices_qfq_signal", f"prices_qfq_signal|{symbol}|{year}", "baostock_public_api", "query_history_k_data_plus", {**window, "adjustflag": "2"}, "preindex_reconstruction_only"),
                partition("company_actions", f"company_actions|{symbol}|{year}", "baostock_public_api+eastmoney_public_datacenter", "query_dividend_data+RPT_SHAREBONUS_DET", {"symbol": symbol, "year": str(year)}, "preindex_reconstruction_only"),
            ])
            for quarter in range(1, 5):
                gap_partitions.append(partition("pit_fundamentals", f"pit_fundamentals|{symbol}|{year}Q{quarter}", "baostock_public_api+eastmoney_public_datacenter", "query_profit_data+query_cash_flow_data", {"symbol": symbol, "year": str(year), "quarter": str(quarter)}, "preindex_reconstruction_only"))
    for snapshot in preindex_snapshots:
        date = snapshot["decisionAt"]
        gap_partitions.append(partition("pit_industry_snapshot", f"pit_industry_snapshot|{date}", "baostock_public_api", "query_stock_industry", {"date": date}, "preindex_reconstruction_only"))
        for symbol in snapshot["symbols"]:
            gap_partitions.append(partition("pit_free_float_market_cap", f"pit_free_float_market_cap|{date}|{symbol}", "unresolved_authoritative_public_source", "unresolved", {"date": date, "symbol": symbol}, "preindex_reconstruction_only", "blocked_source"))
    for symbol, years in sorted(official_years.items()):
        for year in sorted(years):
            window = {"from": f"{year}-01-01", "to": f"{year}-12-31", "symbol": symbol}
            gap_partitions.extend([
                partition("prices_raw", f"prices_raw|{symbol}|{year}", "baostock_public_api", "query_history_k_data_plus", {**window, "adjustflag": "3"}, "official_history"),
                partition("prices_qfq_signal", f"prices_qfq_signal|{symbol}|{year}", "baostock_public_api", "query_history_k_data_plus", {**window, "adjustflag": "2"}, "official_history"),
                partition("company_actions", f"company_actions|{symbol}|{year}", "baostock_public_api+eastmoney_public_datacenter", "query_dividend_data+RPT_SHAREBONUS_DET", {"symbol": symbol, "year": str(year)}, "official_history"),
            ])
            for quarter in range(1, 5):
                gap_partitions.append(partition("pit_fundamentals", f"pit_fundamentals|{symbol}|{year}Q{quarter}", "baostock_public_api+eastmoney_public_datacenter", "query_profit_data+query_cash_flow_data", {"symbol": symbol, "year": str(year), "quarter": str(quarter)}, "official_history"))
    for snapshot in official_snapshots:
        gap_partitions.append(partition("pit_industry_snapshot", f"pit_industry_snapshot|{snapshot['decisionAt']}", "baostock_public_api", "query_stock_industry", {"date": snapshot["decisionAt"]}, "official_history"))
    for year in range(2001, 2010):
        for code, role, base_date in (("H00300", "B0", "2004-12-31"), ("H20269", "B1", "2005-12-30")):
            state = "planned" if f"{year}-12-31" >= base_date else "structural_not_applicable"
            gap_partitions.append(partition("benchmark_total_return", f"benchmark_total_return|{code}|{year}", "csindex_official_public", "index-perf", {"code": code, "from": f"{year}-01-01", "to": f"{year}-12-31"}, role, state))
    for date in membership_2005_empty:
        gap_partitions.append(partition("historical_csi300_membership", f"historical_csi300_membership|{date}", "baostock_public_api", "query_hs300_stocks", {"date": date}, "official_history", "blocked_provider_empty"))

    gap_partitions.sort(key=lambda row: row["identity"])
    if len({row["identity"] for row in gap_partitions}) != len(gap_partitions):
        raise RuntimeError("LONG25_PHYSICAL_IDENTITY_DUPLICATE")
    by_domain: dict[str, dict[str, int]] = {}
    for row in gap_partitions:
        bucket = by_domain.setdefault(row["domain"], {"expected": 0, "planned": 0, "blocked": 0, "structuralNotApplicable": 0})
        bucket["expected"] += 1
        if row["state"] == "planned":
            bucket["planned"] += 1
        elif row["state"] == "structural_not_applicable":
            bucket["structuralNotApplicable"] += 1
        else:
            bucket["blocked"] += 1

    prior_segments = [
        {"window": "2010-01-01..2017-12-31", "identity": "stage17a_physical_v3", "path": "backend/data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-acquisition-plan.v3.json", "sha256": "62b4e6fa99b58178b8dfa7f979ebf202b956c32f68553e796471f8e6b1d70c41", "status": "sealed_physical_reference"},
        {"window": "2018-01-01..2024-09-30", "identity": "gate7a_accepted", "path": "backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE/SHA256SUMS", "sha256": "95dfbc253ed80416daf525c96c592a44d4deccd17c90efab6c2c685d8db0bc8b", "status": "sealed_physical_reference"},
        {"window": "2025-10-01..2026-09-30", "identity": "stage10_exposed", "path": "backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE10-C0-20261028T000000Z/SHA256SUMS", "sha256": "f3020067dfa62a074cbe069ec088931253e5fc34ccd7ab09001c890b1269142b", "status": "sealed_exposed_reference_not_holdout"},
        {"window": "2026-10-01..2026-10-28", "identity": "u2_forward_prep", "path": "backend/data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28/physical-acquisition-plan.json", "sha256": "8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78", "status": "sealed_current_reference"},
    ]
    blockers = [
        {"code": "BLOCKED_DATA_PREINDEX_FREE_FLOAT_AND_PIT_ELIGIBILITY", "scope": "2001-01-01..2004-12-31", "count": by_domain["pit_free_float_market_cap"]["blocked"]},
        {"code": "BLOCKED_DATA_MEMBERSHIP_2005", "scope": "2005-01-01..2005-12-31", "count": len(membership_2005_empty)},
        {"code": "BLOCKED_DATA_2024Q4_TO_2025Q3_COMPOSITE_GAP", "scope": "2024-10-01..2025-09-30", "count": 12},
        {"code": "BLOCKED_DATA_2026_POST_1028", "scope": "2026-10-29..2026-10-30", "count": 2},
    ]
    output = {
        "schemaVersion": "dlv3.u2-long25-physical-acquisition-plan.v1",
        "status": "LONG25_PHYSICAL_DENOMINATOR_FROZEN_BLOCKED_DATA",
        "stageId": "DLV3-U2-LONG25",
        "attempt": "C0",
        "window": {"from": "2001-01-01", "to": "2026-10-30"},
        "contractSha256": CONTRACT_SHA256,
        "authorizationSha256": AUTHORIZATION_SHA256,
        "metadataPlanSha256": METADATA_PLAN_SHA256,
        "metadataSummarySha256": METADATA_SUMMARY_SHA256,
        "metadataManifestSha256": sha256(canonical(sorted(metadata_manifest, key=lambda row: row["partitionKey"]))),
        "segments": {
            "preIndexReconstruction": {"window": "2001-01-01..2004-12-31", "promotionEligible": False, "decisionDates": len(preindex_snapshots), "unionSymbols": len(preindex_years), "status": "blocked_data"},
            "officialGap": {"window": "2005-01-01..2009-12-31", "membershipSnapshotsValid": len(official_snapshots), "membershipSnapshotsBlocked": len(membership_2005_empty), "unionSymbols": len(official_years), "status": "partial"},
            "priorSealedReferences": prior_segments,
        },
        "denominators": {
            "metadataRequests": len(metadata_manifest),
            "preIndexDecisionDates": len(preindex_snapshots),
            "preIndexUnionSymbols": len(preindex_years),
            "officialMembershipSnapshotsValid": len(official_snapshots),
            "officialMembershipSnapshotsBlocked": len(membership_2005_empty),
            "officialUnionSymbols": len(official_years),
            "gapPhysicalPartitions": len(gap_partitions),
            "byDomain": by_domain,
        },
        "preIndexSnapshots": preindex_snapshots,
        "officialSnapshots": official_snapshots,
        "gapPhysicalIdentitySetSha256": sha256(canonical([row["identity"] for row in gap_partitions])),
        "gapPhysicalPartitions": gap_partitions,
        "blockers": blockers,
        "counters": {"factValueOpens": 0, "performanceRuns": 0, "holdoutReuses": 0, "productionDatabaseOpens": 0},
    }
    raw = canonical(output)
    output_path = root / "physical-acquisition-plan.json"
    if output_path.exists() and output_path.read_bytes() != raw:
        raise RuntimeError("LONG25_PHYSICAL_PLAN_IMMUTABLE")
    if not output_path.exists():
        output_path.write_bytes(raw)
    print(json.dumps({
        "status": output["status"],
        "planSha256": sha256(raw),
        "gapPhysicalIdentitySetSha256": output["gapPhysicalIdentitySetSha256"],
        "denominators": output["denominators"],
        "blockers": blockers,
        "counters": output["counters"],
    }, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
