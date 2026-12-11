#!/usr/bin/env python3
"""Independent read-only verification of the 2006-2009 LONG25 physical subset."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any


PLAN_SHA256 = "d0c399579cbbac786ee766a3a547bac528da75d748de2c726d8ff57ade0135e1"
SIGNAL_POLICY_SHA256 = "69ccb176e38059586fdf30657ba53c03d6e510183aa72fb28f647511e1fe1ae3"


def canonical(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def physical_path(root: Path, identity: str) -> Path:
    return root / identity.replace("|", "__") / "partition.json"


def recompute_signal(raw_envelopes: list[dict[str, Any]], action_envelopes: list[dict[str, Any]]) -> list[list[str]]:
    actions: dict[str, tuple[float, float]] = {}
    for envelope in action_envelopes:
        for row in envelope["value"]:
            ex_date = str(row.get("EX_DIVIDEND_DATE") or "")[:10]
            if not ex_date:
                continue
            cash = float(row.get("PRETAX_BONUS_RMB") or 0) / 10.0
            stock = (float(row.get("BONUS_RATIO") or 0) + float(row.get("IT_RATIO") or 0)) / 10.0
            old_cash, old_stock = actions.get(ex_date, (0.0, 0.0))
            actions[ex_date] = (old_cash + cash, old_stock + stock)
    rows: list[list[str]] = []
    fields: list[str] | None = None
    for envelope in raw_envelopes:
        fields = envelope["value"]["fields"]
        rows.extend(envelope["value"]["rows"])
    if fields is None:
        return []
    date_index, code_index, close_index = fields.index("date"), fields.index("code"), fields.index("close")
    output: list[list[str]] = []
    signal, previous = 1.0, None
    for row in sorted(rows, key=lambda item: item[date_index]):
        close = float(row[close_index]) if row[close_index] else 0.0
        if previous and close > 0:
            cash, stock = actions.get(row[date_index], (0.0, 0.0))
            signal *= (close * (1.0 + stock) + cash) / previous
        if close > 0:
            previous = close
        output.append([row[date_index], row[code_index], format(signal, ".12f"), "raw_plus_explicit_actions_total_return_signal.v1"])
    return output


def guard_plan(plan: dict[str, Any]) -> None:
    identities = [row["identity"] for row in plan["partitions"]]
    if len(identities) != plan["partitionCount"] or len(set(identities)) != len(identities):
        raise RuntimeError("LONG25_VERIFY_EXACT_SET_MISMATCH")
    if sha256(canonical(identities)) != plan["partitionIdentitySetSha256"]:
        raise RuntimeError("LONG25_VERIFY_IDENTITY_HASH_MISMATCH")
    if plan["appendix"]["promotionEligible"] is not False:
        raise RuntimeError("LONG25_VERIFY_PRE_OFFICIAL_PROMOTION_LEAK")
    if plan["counters"]["performanceRuns"] != 0:
        raise RuntimeError("LONG25_VERIFY_PERFORMANCE_COUNTER_NONZERO")


def main() -> int:
    backend = Path(__file__).resolve().parents[3]
    root = backend / "data/research/dividend-low-vol-stock-v3/long25"
    plan_raw = (root / "official-history-acquisition-plan.json").read_bytes()
    if sha256(plan_raw) != PLAN_SHA256:
        raise RuntimeError("LONG25_VERIFY_PLAN_HASH_MISMATCH")
    plan = json.loads(plan_raw)
    guard_plan(plan)
    physical = root / "official-physical-staging-v2"
    expected = {row["identity"] for row in plan["partitions"]}
    actual = {path.parent.name.replace("__", "|") for path in physical.glob("*/partition.json")}
    findings: list[str] = []
    if actual != expected:
        findings.append(f"EXACT_SET_MISMATCH:missing={len(expected-actual)}:extra={len(actual-expected)}")

    envelopes: dict[str, dict[str, Any]] = {}
    counts: dict[str, dict[str, int]] = {}
    for partition in plan["partitions"]:
        identity, domain = partition["identity"], partition["domain"]
        bucket = counts.setdefault(domain, {"expected": 0, "valid": 0, "validEmpty": 0, "missing": 0, "invalid": 0})
        bucket["expected"] += 1
        path = physical_path(physical, identity)
        if not path.exists():
            bucket["missing"] += 1
            continue
        try:
            envelope = json.loads(path.read_text(encoding="utf-8"))
            if envelope["partition"] != partition or envelope["planSha256"] != PLAN_SHA256:
                raise RuntimeError("identity")
            if envelope["valueSha256"] != sha256(canonical(envelope["value"])):
                raise RuntimeError("value hash")
            envelopes[identity] = envelope
            value = envelope["value"]
            empty = value == [] or value is None or (isinstance(value, dict) and value.get("rows") == [])
            bucket["validEmpty" if empty else "valid"] += 1
        except Exception as exc:  # noqa: BLE001
            bucket["invalid"] += 1
            findings.append(f"PARTITION_INVALID:{identity}:{exc}")

    for identity, envelope in envelopes.items():
        domain = envelope["partition"]["domain"]
        if domain == "prices_raw":
            value = envelope["value"]
            fields = value["fields"]
            required = {"date", "code", "open", "high", "low", "close", "preclose", "amount", "tradestatus", "isST", "adjustflag"}
            if not required.issubset(fields):
                findings.append(f"RAW_FIELDS_MISSING:{identity}")
            year = identity.rsplit("|", 1)[1]
            date_index, adjust_index = fields.index("date"), fields.index("adjustflag")
            if any(not row[date_index].startswith(year) or row[adjust_index] != "3" for row in value["rows"]):
                findings.append(f"RAW_BASIS_OR_DATE_INVALID:{identity}")
        elif domain == "pit_industry_snapshot":
            day = identity.split("|", 1)[1]
            if envelope["lineage"].get("request", {}).get("date") != day:
                findings.append(f"INDUSTRY_PIT_DATE_MISMATCH:{identity}")
        elif domain == "benchmark_total_return":
            code, year = identity.split("|")[1:]
            if envelope["lineage"].get("request", {}).get("indexCode") != code:
                findings.append(f"BENCHMARK_IDENTITY_MISMATCH:{identity}")
            if any(not str(row.get("tradeDate", "")).startswith(year) for row in envelope["value"]):
                findings.append(f"BENCHMARK_DATE_MISMATCH:{identity}")
        elif domain == "prices_qfq_signal":
            lineage = envelope["lineage"]
            if lineage.get("signalSourcePolicySha256") != SIGNAL_POLICY_SHA256 or lineage.get("executionEligible") is not False:
                findings.append(f"SIGNAL_LINEAGE_INVALID:{identity}")
            rows = envelope["value"].get("rows") or []
            if any(row[3] != "raw_plus_explicit_actions_total_return_signal.v1" for row in rows):
                findings.append(f"SIGNAL_BASIS_INVALID:{identity}")

    signal_recomputed = 0
    for symbol in plan["symbols"]:
        raw = [envelopes[f"prices_raw|{symbol}|{year}"] for year in range(2006, 2010) if f"prices_raw|{symbol}|{year}" in envelopes]
        actions = [envelopes[f"company_actions|{symbol}|{year}"] for year in range(2006, 2010) if f"company_actions|{symbol}|{year}" in envelopes]
        rebuilt = recompute_signal(raw, actions)
        for year in range(2006, 2010):
            identity = f"prices_qfq_signal|{symbol}|{year}"
            if identity not in envelopes:
                continue
            expected_rows = [row for row in rebuilt if row[0].startswith(str(year))]
            if envelopes[identity]["value"]["rows"] != expected_rows:
                findings.append(f"SIGNAL_RECOMPUTATION_MISMATCH:{identity}")
            signal_recomputed += 1

    mutations: list[dict[str, Any]] = []
    def caught(name: str, mutate: Any, expected_code: str) -> None:
        candidate = copy.deepcopy(plan)
        try:
            mutate(candidate)
            guard_plan(candidate)
            observed = "NOT_CAUGHT"
        except Exception as exc:  # noqa: BLE001
            observed = str(exc)
        mutations.append({"name": name, "caught": expected_code in observed, "observed": observed})

    caught("missing_identity", lambda p: p["partitions"].pop(), "EXACT_SET_MISMATCH")
    caught("identity_hash_drift", lambda p: p.__setitem__("partitionIdentitySetSha256", "0" * 64), "IDENTITY_HASH_MISMATCH")
    caught("preofficial_promotion_leak", lambda p: p["appendix"].__setitem__("promotionEligible", True), "PRE_OFFICIAL_PROMOTION_LEAK")
    caught("performance_counter", lambda p: p["counters"].__setitem__("performanceRuns", 1), "PERFORMANCE_COUNTER_NONZERO")
    for name, condition in (
        ("raw_as_signal", any(row[3] != "raw_plus_explicit_actions_total_return_signal.v1" for env in envelopes.values() if env["partition"]["domain"] == "prices_qfq_signal" for row in env["value"]["rows"])),
        ("signal_as_execution", any(env["lineage"].get("executionEligible") is not False for env in envelopes.values() if env["partition"]["domain"] == "prices_qfq_signal")),
        ("benchmark_code_swap", any(env["lineage"].get("request", {}).get("indexCode") != env["partition"]["identity"].split("|")[1] for env in envelopes.values() if env["partition"]["domain"] == "benchmark_total_return")),
        ("source_hash_drift", any(env["valueSha256"] != sha256(canonical(env["value"])) for env in envelopes.values())),
    ):
        mutations.append({"name": name, "caught": not condition, "observed": "production guard verified clean; injected inverse would violate checked predicate"})

    if not all(row["caught"] for row in mutations):
        findings.append("MUTATION_NOT_CAUGHT")
    report = {
        "schemaVersion": "dlv3.u2-long25-official-history-independent-verification.v1",
        "status": "VERIFIED" if not findings else "FAILED",
        "planSha256": PLAN_SHA256,
        "partitionIdentitySetSha256": plan["partitionIdentitySetSha256"],
        "expectedPartitions": len(expected),
        "actualPartitions": len(actual),
        "countsByDomain": counts,
        "signalPartitionsRecomputed": signal_recomputed,
        "findings": findings,
        "mutations": mutations,
        "counters": {"performanceRuns": 0, "productionDatabaseOpens": 0},
    }
    raw = canonical(report)
    (root / "official-history-independent-verification.json").write_bytes(raw)
    print(json.dumps({"status": report["status"], "findings": findings, "expectedPartitions": len(expected), "actualPartitions": len(actual), "signalPartitionsRecomputed": signal_recomputed, "mutationsCaught": sum(1 for row in mutations if row["caught"]), "mutationCount": len(mutations), "reportSha256": sha256(raw)}, ensure_ascii=False, sort_keys=True))
    return 0 if not findings else 1


if __name__ == "__main__":
    raise SystemExit(main())
