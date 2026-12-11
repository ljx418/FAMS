"""Offline, synthetic-only feasibility check. Not a live loader or strategy adapter."""
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
import json
import os
import sys

TZ = ZoneInfo("Asia/Shanghai")
TAXONOMY = "CAPCO"
LEVEL = "major"


def clock(text: str) -> datetime:
    instant = datetime.fromisoformat(text)
    if instant.utcoffset() is None:
        raise ValueError("MISSING_TIMEZONE")
    return instant.astimezone(TZ)


def publication(*, day: date, exact: str | None = None) -> datetime:
    # A day label does not establish same-day visibility at 15:00.
    if exact is None:
        return datetime.combine(day + timedelta(days=1), time(), TZ)
    instant = clock(exact)
    if instant.date() != day:
        raise ValueError("PUBLICATION_DATE_MISMATCH")
    return instant


@dataclass(frozen=True)
class Row:
    symbol: str
    code: str
    version: str
    start: datetime
    end: datetime | None
    available: datetime
    proof_through: datetime | None
    proof_available: datetime | None
    end_available: datetime | None = None
    taxonomy: str = TAXONOMY
    level: str = LEVEL


def evaluate(roster: tuple[str, ...], decision: datetime, rows: list[Row], pins):
    if decision not in pins:
        raise ValueError("DECISION_NOT_PINNED")
    expected_roster, expected_release = pins[decision]
    versions = {release for _, release in pins.values()}
    if len(roster) != 300 or len(set(roster)) != 300 or set(roster) != expected_roster:
        raise ValueError("FROZEN_DENOMINATOR_MISMATCH")
    groups = {symbol: [] for symbol in roster}
    for row in rows:
        if row.symbol not in groups:
            raise ValueError("OUTSIDE_FROZEN_IDENTITY")
        if row.taxonomy != TAXONOMY or row.level != LEVEL:
            raise ValueError("MIXED_TAXONOMY_OR_LEVEL")
        if row.version not in versions or not row.code:
            raise ValueError("UNPINNED_VERSION_OR_CODE")
        if row.end is not None and (row.end_available is None or row.start >= row.end):
            raise ValueError("INVALID_EFFECTIVE_INTERVAL")
        visible_end = row.end if row.end_available is not None and row.end_available <= decision else None
        if row.start <= decision and (visible_end is None or decision < visible_end):
            groups[row.symbol].append(row)

    resolved = {}
    issues = {}
    for symbol, effective in groups.items():
        visible = [r for r in effective if r.available <= decision]
        if not effective:
            issues[symbol] = "MISSING_EFFECTIVE_ROW"
        elif not visible:
            issues[symbol] = "NOT_YET_PUBLIC"
        elif len(visible) > 1:
            issues[symbol] = "AMBIGUOUS_EFFECTIVE_ROW"
        elif visible[0].version != expected_release:
            issues[symbol] = "MIXED_RELEASE_AT_DECISION"
        elif (visible[0].proof_available is None or visible[0].proof_available > decision
              or visible[0].proof_through is None or visible[0].proof_through < decision):
            issues[symbol] = "COVERAGE_GAP"
        else:
            resolved[symbol] = visible[0].code
    return resolved, issues


def fixture():
    roster = tuple(f"FIXTURE-{i:03d}" for i in range(300))
    first = clock("2025-12-31T15:00:00+08:00")
    later = clock("2026-01-30T15:00:00+08:00")
    carry = clock("2026-01-06T15:00:00+08:00")
    pins = {first: (frozenset(roster), "synthetic-v1"), carry: (frozenset(roster), "synthetic-v1"),
            later: (frozenset(roster), "synthetic-v2")}
    d = date(2025, 9, 30)
    rows = [Row(s, "TEST-A", "synthetic-v1", publication(day=d),
                None, publication(day=d), first, publication(day=d)) for s in roster]
    item = rows[0]
    tests = []

    def counts(label, decision, items, count, expected=None):
        actual, issues = evaluate(roster, decision, items, pins)
        assert len(actual) == count and len(actual) + len(issues) == 300, label
        assert expected is None or issues.get(item.symbol) == expected, label
        tests.append(label)
        return actual

    def rejects(label, reason, ids, items, decision=first):
        try:
            evaluate(ids, decision, items, pins)
        except ValueError as exc:
            assert str(exc) == reason, label
        else:
            raise AssertionError(label)
        tests.append(label)

    counts("all_300_visible", first, rows, 300)
    counts("missing", first, rows[1:], 299, "MISSING_EFFECTIVE_ROW")
    counts("overlap", first, rows + [replace(item, code="TEST-B")], 299, "AMBIGUOUS_EFFECTIVE_ROW")
    late = replace(item, available=publication(day=first.date()))
    counts("date_only_same_day_rejected", first, [late, *rows[1:]], 299, "NOT_YET_PUBLIC")
    timely = replace(item, available=publication(day=first.date(), exact="2025-12-31T14:59:59+08:00"))
    counts("exact_pre_cutoff_allowed", first, [timely, *rows[1:]], 300)
    counts("effective_to_exclusive", first, [replace(item, end=first, end_available=first), *rows[1:]], 299,
           "MISSING_EFFECTIVE_ROW")
    counts("unattested_carry", carry, rows, 0, "COVERAGE_GAP")
    counts("missing_interval_attestation", first, [replace(item, proof_through=None), *rows[1:]],
           299, "COVERAGE_GAP")
    newer_available = clock("2026-01-01T00:00:00+08:00")
    old = [replace(row, end=newer_available, end_available=newer_available) for row in rows]
    new = [replace(row, code="TEST-B", version="synthetic-v2", start=newer_available,
                   available=newer_available, proof_through=later, proof_available=newer_available) for row in rows]
    assert counts("later_version_not_backfilled", first, old + new, 300)[item.symbol] == "TEST-A"
    assert counts("new_version_when_visible", later, old + new, 300)[item.symbol] == "TEST-B"
    counts("backdated_end_not_known_at_decision", first,
           [replace(item, end=first, end_available=newer_available), *rows[1:]], 300)
    counts("late_coverage_not_evidence", first,
           [replace(item, proof_available=newer_available), *rows[1:]], 299, "COVERAGE_GAP")
    counts("approved_but_wrong_release_for_decision", first,
           [replace(item, version="synthetic-v2"), *rows[1:]], 299, "MIXED_RELEASE_AT_DECISION")
    rejects("mixed_source", "MIXED_TAXONOMY_OR_LEVEL", roster,
            [replace(item, taxonomy="SW2021"), *rows[1:]])
    rejects("wrong_level", "MIXED_TAXONOMY_OR_LEVEL", roster,
            [replace(item, level="section"), *rows[1:]])
    rejects("unbound_version", "UNPINNED_VERSION_OR_CODE", roster,
            [replace(item, version="untested"), *rows[1:]])
    rejects("roster_not_shrunk_to_28", "FROZEN_DENOMINATOR_MISMATCH", roster[:28], rows)
    rejects("same_count_substitution", "FROZEN_DENOMINATOR_MISMATCH", ("OTHER", *roster[1:]), rows)
    rejects("decision_outside_pins", "DECISION_NOT_PINNED", roster, rows,
            decision=clock("2027-01-01T15:00:00+08:00"))
    rejects("new_member_not_silently_admitted", "OUTSIDE_FROZEN_IDENTITY", roster,
            rows + [replace(item, symbol="FIXTURE-UNEXPECTED")])
    return tests


if __name__ == "__main__":
    if (sys.argv[1:] != ["--synthetic"] or os.environ.get("FAMS_RESEARCH_SANDBOX") != "offline-v1"
            or not Path("/work").is_mount()):
        raise SystemExit("OFFLINE_SYNTHETIC_ENTRY_ONLY")
    evidence = {"tests": fixture(), "synthetic": True, "valueOpens": 0,
                "networkRequests": 0, "realCoverage": "NOT_VERIFIED", "rosterSize": 300}
    with Path("/work/evidence.json").open("x") as file:
        json.dump(evidence, file, ensure_ascii=False, indent=2)
        file.write("\n")
    print(f"CAPCO synthetic checks: {len(evidence['tests'])} passed; no actual coverage claim.")
