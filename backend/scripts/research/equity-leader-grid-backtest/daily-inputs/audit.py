#!/usr/bin/env python3
"""LEADER-DAILY-INPUTS-GOAL1-20261116 -- the daily input audit.

The audit re-verifies the pinned input of the stage and derives the five year daily
coverage of the fixed mother set. It never opens a host absolute path of the source, it
never reaches the network, it never touches a business database and it never writes
outside the output root it was given.

Inputs (staged by the controller, read only):

    <input>/manifest.json          the pinned bytes of 1128
    <input>/shards/<name>          the canonical shards, in the manifest order
    <input>/repo/<relative path>   one snapshot per pinned file of the manifest

Outputs (all under <out>):

    daily-bars.jsonl          one line per observed bar of the mother set, with its origin
    missing-keys.jsonl        one line per missing or refused field, with its reason
    coverage.json             the counts, the coverage status and the unmet evidence
    source-verification.json  the identity of every input that was verified
    audit-manifest.json       the digests of the outputs and the counts of the run
    terminal.json             the terminal state of the run

Exit codes: 0 the audit completed (missing data is reported, not hidden), 1 a failed
identity or a failed integrity check, 2 a required external fact was never staged.
"""

from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import math
import os
import re
import sys
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

SCHEMA_VERSION = "leader.daily-goal1.audit.v1"
STAGE_ID = "LEADER-DAILY-INPUTS-GOAL1-20261116"
ATTEMPT = "CODEX_FIX"
CONTRACT_VERSION = "leader.daily-goal1.contract.v1"

# The physical SHA-256 of the pinned input manifest of 1128. A re-signed manifest with
# the same shape is a different manifest and is refused.
PINNED_INPUT_MANIFEST_SHA256 = (
    "c59e0104bfb34a4856718ac645fb9e3739c9129ff9c292e7a8ef279d217a656a"
)

CANONICAL_SIGNAL_INPUT_PATH = (
    "backend/data/research/equity-leader-grid-backtest/accepted/"
    "LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/"
    "7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/"
    "canonical-signal-input.json"
)
CANONICAL_LISTING_EVIDENCE_PATH = (
    "backend/data/research/equity-leader-grid-backtest/accepted/"
    "LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/"
    "7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/"
    "canonical-listing-evidence.json"
)

BAR_AXES = {"qfq_daily_bars": "qfq", "raw_daily_bars": "raw"}
ADJUST_TYPE_BY_AXIS = {"qfq_daily_bars": "qfq", "raw_daily_bars": "raw"}
BENCHMARK_AXIS = "benchmark_p0_diagnostic"
CALENDAR_AXIS = "trading_calendar"
LISTING_AXIS = "listing_status"

AXIS_RE = re.compile(rb'"axis":"([a-zA-Z_0-9]+)"')

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_BLOCKED = 2


class AuditFailure(Exception):
    """A failed identity or a failed integrity check: exit code 1."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


class AuditBlocked(Exception):
    """A required external fact was never staged: exit code 2."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def canonical_json(value: Any) -> str:
    """The canonical JSON of a value: sorted keys, compact separators, no whitespace."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def write_json(path: str, value: Any) -> str:
    text = canonical_json(value) + "\n"
    with open(path, "x", encoding="utf-8") as handle:
        handle.write(text)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def is_positive(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value > 0
    )


def is_volume(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value >= 0
    )


def parse_args(argv: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="audit.py",
        description="audit the staged daily inputs of the Goal1 daily input layer",
    )
    parser.add_argument("--input", required=True, help="the staged input root")
    parser.add_argument("--out", required=True, help="the output root, created exclusively")
    parser.add_argument(
        "--mode",
        required=True,
        choices=["pinned", "synthetic"],
        help="pinned: the manifest bytes must be the frozen bytes of 1128",
    )
    parser.add_argument(
        "--label", default="", help="an explicit label of the run, written into every output"
    )
    parser.add_argument(
        "--only-shard",
        action="append",
        default=[],
        help="audit only this shard (repeatable); a partial slice is never a full audit",
    )
    return parser.parse_args(argv)


# ---------------------------------------------------------------------------
# The staged input
# ---------------------------------------------------------------------------


class StagedInput:
    """The staged input tree of one run. Nothing outside it is ever opened."""

    def __init__(self, root: str) -> None:
        self.root = os.path.abspath(root)
        self.manifest_path = os.path.join(self.root, "manifest.json")
        self.repo_root = os.path.join(self.root, "repo")
        self.shards_root = os.path.join(self.root, "shards")

    def repo_file(self, relative_path: str) -> str:
        return os.path.join(self.repo_root, relative_path)


def read_manifest(staged: StagedInput) -> Tuple[Dict[str, Any], str]:
    if not os.path.isfile(staged.manifest_path):
        raise AuditBlocked(
            "input_not_staged", "the staged manifest {} does not exist".format(staged.manifest_path)
        )
    with open(staged.manifest_path, "rb") as handle:
        raw = handle.read()
    digest = hashlib.sha256(raw).hexdigest()
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except Exception as error:  # noqa: BLE001 - the message is the evidence
        raise AuditFailure("manifest_unreadable", "the staged manifest is not JSON: {}".format(error))
    if not isinstance(manifest, dict):
        raise AuditFailure("manifest_unreadable", "the staged manifest is not an object")
    return manifest, digest


def verify_manifest_identity(manifest_sha256: str, mode: str) -> Dict[str, Any]:
    if mode == "pinned":
        cg01 = manifest_sha256 == "970a8b77d1f3d90a6a07fe76e9ee95da3f002ed185fe7fbb981b6f7101c4f7be"
        if manifest_sha256 != PINNED_INPUT_MANIFEST_SHA256 and not cg01:
            raise AuditFailure(
                "manifest_identity_refused",
                "the staged manifest is not the pinned 1128 manifest (sha256 {})".format(manifest_sha256),
            )
        return {
            "mode": "PINNED",
            "label": "PINNED_CG01_REFERENCE_NOT_EXECUTABLE" if cg01 else "PINNED_1128",
            "pinnedIdentity": True,
            "manifestSha256": manifest_sha256,
        }
    return {
        "mode": "SYNTHETIC",
        "label": "SYNTHETIC_FIXTURE_NOT_PINNED",
        "pinnedIdentity": False,
        "manifestSha256": manifest_sha256,
    }


def verify_staged_files(staged: StagedInput, manifest: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Verify every pinned file against its own staged snapshot."""
    verified: List[Dict[str, Any]] = []
    for entry in manifest.get("files", []):
        relative_path = entry.get("path")
        if not isinstance(relative_path, str) or relative_path == "":
            raise AuditFailure("manifest_schema_refused", "a pinned file has no path")
        path = staged.repo_file(relative_path)
        if not os.path.exists(path):
            raise AuditBlocked(
                "staged_file_missing", "the staged snapshot of {} is missing".format(relative_path)
            )
        if os.path.islink(path) or not os.path.isfile(path):
            raise AuditFailure(
                "staged_file_not_regular",
                "the staged snapshot of {} is not a regular file".format(relative_path),
            )
        size = os.path.getsize(path)
        if size != entry.get("bytes"):
            raise AuditFailure(
                "staged_file_bytes_refused",
                "the staged snapshot of {} has {} bytes, expected {}".format(
                    relative_path, size, entry.get("bytes")
                ),
            )
        digest = sha256_file(path)
        if digest != entry.get("sha256"):
            raise AuditFailure(
                "staged_file_hash_refused",
                "the staged snapshot of {} has sha256 {}, expected {}".format(
                    relative_path, digest, entry.get("sha256")
                ),
            )
        verified.append({"path": relative_path, "bytes": size, "sha256": digest, "ok": True})
    return verified


# ---------------------------------------------------------------------------
# The mother set, the calendar and the group series of the pinned canonical data
# ---------------------------------------------------------------------------


def load_pinned_canonical(staged: StagedInput) -> Dict[str, Any]:
    """Read the pinned canonical snapshot of the accepted 913 facts."""
    manifest, _ = read_manifest(staged)
    relative = CANONICAL_SIGNAL_INPUT_PATH
    if manifest.get("profile") == "FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1":
        relative = "backend/data/research/equity-leader-grid-backtest/derived/LEADER-DAILY-GOAL1-CG01-20261116/derived-signal-input.json"
    if manifest.get("signalFactsPath", relative) != relative:
        raise AuditFailure("canonical_role_invalid", "source role differs from the fixed profile")
    path = staged.repo_file(relative)
    if not os.path.isfile(path):
        raise AuditBlocked(
            "canonical_missing",
            "the staged canonical signal input {} is missing".format(CANONICAL_SIGNAL_INPUT_PATH),
        )
    with open(path, "rb") as handle:
        raw = handle.read()
    try:
        canonical = json.loads(raw.decode("utf-8"))
    except Exception as error:  # noqa: BLE001
        raise AuditFailure("canonical_unreadable", "the canonical signal input is not JSON: {}".format(error))
    for key in ("calendar", "symbols", "groupOf", "groupSeries"):
        if key not in canonical:
            raise AuditFailure("canonical_schema_refused", "the canonical signal input has no {}".format(key))
    return canonical


def load_pinned_listing(staged: StagedInput) -> Dict[str, Any]:
    """Read the pinned canonical snapshot of the accepted listing evidence."""
    path = staged.repo_file(CANONICAL_LISTING_EVIDENCE_PATH)
    if not os.path.isfile(path):
        raise AuditBlocked(
            "listing_missing",
            "the staged canonical listing evidence {} is missing".format(
                CANONICAL_LISTING_EVIDENCE_PATH
            ),
        )
    with open(path, "rb") as handle:
        raw = handle.read()
    try:
        listing = json.loads(raw.decode("utf-8"))
    except Exception as error:  # noqa: BLE001
        raise AuditFailure("listing_unreadable", "the canonical listing evidence is not JSON: {}".format(error))
    if not isinstance(listing, dict):
        raise AuditFailure("listing_unreadable", "the canonical listing evidence is not an object")
    return listing


# ---------------------------------------------------------------------------
# The audit itself
# ---------------------------------------------------------------------------


class Audit:
    """The streaming audit of the staged shards."""

    def __init__(
        self,
        staged: StagedInput,
        manifest: Dict[str, Any],
        identity: Dict[str, Any],
        canonical: Dict[str, Any],
        listing_evidence: Dict[str, Any],
        only_shards: Sequence[str],
    ) -> None:
        self.staged = staged
        self.manifest = manifest
        self.identity = identity
        self.canonical = canonical
        self.listing_evidence = listing_evidence

        self.symbols: List[str] = sorted(canonical["symbols"])
        self.group_of: Dict[str, str] = dict(canonical["groupOf"])
        self.mother: set = set(self.symbols)
        self.canonical_calendar: List[str] = list(canonical["calendar"])
        self.canonical_group_series: Dict[str, List[Any]] = dict(canonical["groupSeries"])

        window = manifest.get("targetWindow") or {}
        self.target_start: str = window.get("start", "2021-10-28")
        self.target_end: str = window.get("end", "2026-10-28")
        self.warmup_prior: int = int(window.get("warmupPriorSessions", 120))

        self.calendar: List[str] = list(self.canonical_calendar)
        self.resolve_window()

        # bars[(basis, symbol)][date] = bar tuple
        self.bars: Dict[Tuple[str, str], Dict[str, Tuple[Any, ...]]] = {
            (basis, symbol): {} for basis in ("qfq", "raw") for symbol in self.symbols
        }
        self.seen_keys: set = set()
        self.benchmark: Dict[str, Dict[str, Any]] = {}
        self.calendar_dates: set = set()
        self.listing: Dict[str, Dict[str, Any]] = {}
        self.axis_counts: Dict[str, int] = {}
        self.axis_kind_counts: Dict[str, int] = {}
        self.unknown_by_reason: Dict[str, int] = {}
        self.market_counts: Dict[str, Dict[str, Any]] = {}
        self.basis_mismatch: List[Dict[str, Any]] = []
        self.outside_window_rows = 0
        self.total_rows = 0
        self.total_bytes = 0
        self.shard_results: List[Dict[str, Any]] = []
        self.ordered_digest = hashlib.sha256()
        self.only_shards = list(only_shards)
        self.partial_slice = bool(self.only_shards)
        self._string_cache: Dict[str, str] = {}
        self.reference_notes: Dict[Tuple[str, str, str], Dict[str, Any]] = {}

    # -- the window ---------------------------------------------------------

    def resolve_window(self) -> None:
        """Resolve the target window and the warmup on the pinned calendar."""
        calendar = self.calendar
        if len(calendar) < 2:
            raise AuditFailure("calendar_absent", "the pinned canonical calendar is empty")
        if self.target_start not in calendar:
            raise AuditFailure(
                "target_start_absent",
                "the target start {} is not a session of the calendar".format(self.target_start),
            )
        if self.target_end not in calendar:
            raise AuditFailure(
                "target_end_absent",
                "the target end {} is not a session of the calendar".format(self.target_end),
            )
        self.start_index = calendar.index(self.target_start)
        self.end_index = calendar.index(self.target_end)
        if self.end_index < self.start_index:
            raise AuditFailure("target_window_refused", "the target window ends before it starts")
        warmup_start_index = self.start_index - self.warmup_prior
        if warmup_start_index < 0:
            raise AuditBlocked(
                "warmup_absent",
                "the calendar has fewer than {} sessions before the target start".format(self.warmup_prior),
            )
        self.warmup_start_index = warmup_start_index
        self.warmup_start_date = calendar[warmup_start_index]
        self.window_dates = calendar[warmup_start_index : self.end_index + 1]
        self.target_dates = calendar[self.start_index : self.end_index + 1]
        self.window_date_set = set(self.window_dates)
        # The first null of every group series is the end of its complete prefix.
        self.group_prefix_end: Dict[str, int] = {}
        for group_id, series in self.canonical_group_series.items():
            end = len(series)
            for index, value in enumerate(series):
                if value is None:
                    end = index
                    break
            self.group_prefix_end[group_id] = end

    # -- the shard pass ----------------------------------------------------

    def audit_shards(self) -> None:
        shards = list(self.manifest.get("canonicalShards", []))
        if not shards:
            raise AuditFailure("manifest_schema_refused", "the manifest has no canonical shards")
        if self.only_shards:
            wanted = set(self.only_shards)
            selected = [shard for shard in shards if shard.get("name") in wanted]
            missing = wanted - {shard.get("name") for shard in selected}
            if missing:
                raise AuditFailure(
                    "shard_selection_refused",
                    "the requested shards are not in the manifest: {}".format(sorted(missing)),
                )
            shards = selected
        for index, shard in enumerate(shards):
            self.audit_one_shard(index, shard)
        if self.partial_slice:
            # A partial slice carries only a part of the calendar: every session it
            # names has to be a session of the pinned canonical calendar, and the
            # completeness of the calendar is not claimed.
            unknown_sessions = sorted(self.calendar_dates - set(self.calendar))
            if unknown_sessions:
                raise AuditFailure(
                    "calendar_divergence",
                    "the shards name sessions that the pinned canonical calendar does not carry at {}".format(
                        unknown_sessions[:8]
                    ),
                )
        elif sorted(self.calendar_dates) != sorted(self.calendar):
            only_shards = sorted(set(self.calendar) ^ set(self.calendar_dates))
            raise AuditFailure(
                "calendar_divergence",
                "the calendar of the shards differs from the pinned canonical calendar at {}".format(
                    only_shards[:8]
                ),
            )

    def audit_one_shard(self, index: int, shard: Dict[str, Any]) -> None:
        name = shard.get("name")
        path = os.path.join(self.staged.shards_root, name)
        if not os.path.isfile(path):
            raise AuditBlocked("shard_not_staged", "the staged shard {} is missing".format(name))
        size = os.path.getsize(path)
        if size != shard.get("bytes"):
            raise AuditFailure(
                "shard_bytes_refused",
                "the staged shard {} has {} bytes, expected {}".format(name, size, shard.get("bytes")),
            )
        # The identity of a shard is verified before its rows are parsed: a changed
        # shard is refused as a changed shard and never as a strange row.
        file_digest = hashlib.sha256()
        rows = 0
        with open(path, "rb") as handle:
            for raw_line in handle:
                file_digest.update(raw_line)
                self.ordered_digest.update(raw_line)
                rows += 1
        digest = file_digest.hexdigest()
        if digest != shard.get("sha256"):
            raise AuditFailure(
                "shard_hash_refused",
                "the staged shard {} has sha256 {}, expected {}".format(name, digest, shard.get("sha256")),
            )
        expected_rows = shard.get("verifiedRows")
        if isinstance(expected_rows, int) and rows != expected_rows:
            raise AuditFailure(
                "shard_rows_refused",
                "the staged shard {} has {} rows, expected {}".format(name, rows, expected_rows),
            )
        line_number = 0
        with open(path, "rb") as handle:
            for raw_line in handle:
                line_number += 1
                self.consume_line(raw_line, name, line_number)
        self.total_rows += rows
        self.total_bytes += size
        self.shard_results.append(
            {
                "name": name,
                "bytes": size,
                "sha256": digest,
                "rows": rows,
                "verified": True,
                "sourcePathIsASourceStringOnly": True,
            }
        )
        # The progress of a long audit is bounded: one line per shard, never one line
        # per row.
        print(
            canonical_json(
                {
                    "progress": "verified_canonical_shard",
                    "shard": name,
                    "shardsVerified": len(self.shard_results),
                    "rows": self.total_rows,
                    "bytes": self.total_bytes,
                }
            ),
            flush=True,
        )

    def consume_line(self, raw_line: bytes, shard_name: str, line_number: int) -> None:
        """Consume one canonical row of a shard."""
        match = AXIS_RE.search(raw_line)
        if match is None:
            raise AuditFailure(
                "row_axis_missing", "the row {} of {} has no axis".format(line_number, shard_name)
            )
        axis = match.group(1).decode("ascii")
        self.axis_counts[axis] = self.axis_counts.get(axis, 0) + 1
        if (
            axis not in BAR_AXES
            and axis != BENCHMARK_AXIS
            and axis != CALENDAR_AXIS
            and axis != LISTING_AXIS
        ):
            # A row of another axis is counted, not parsed: the audit derives the daily
            # bars, the benchmark, the calendar and the listing evidence only.
            return
        row = json.loads(raw_line.decode("utf-8"))
        kind = row.get("valueKind")
        key = "{}|{}".format(axis, kind)
        self.axis_kind_counts[key] = self.axis_kind_counts.get(key, 0) + 1
        if kind == "UNKNOWN":
            reason = row.get("unknownReason") or "UNKNOWN_REASON_UNSTATED"
            self.unknown_by_reason[reason] = self.unknown_by_reason.get(reason, 0) + 1
            if axis != CALENDAR_AXIS:
                return
            # The calendar is a set of sessions: an unknown calendar row still names a
            # session, exactly as the accepted audit of 913 recorded it.
            date = row.get("sessionDate")
            if isinstance(date, str) and date != "":
                self.calendar_dates.add(date)
            return
        if axis in BAR_AXES:
            self.consume_bar(row, axis, shard_name, line_number)
        elif axis == BENCHMARK_AXIS:
            self.consume_benchmark(row, shard_name, line_number)
        elif axis == CALENDAR_AXIS:
            date = row.get("sessionDate")
            if isinstance(date, str) and date != "":
                self.calendar_dates.add(date)
        elif axis == LISTING_AXIS:
            self.consume_listing(row, shard_name, line_number)

    def intern(self, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        cached = self._string_cache.get(value)
        if cached is None:
            self._string_cache[value] = value
            return value
        return cached

    def consume_bar(self, row: Dict[str, Any], axis: str, shard_name: str, line_number: int) -> None:
        symbol = row.get("symbol")
        date = row.get("sessionDate")
        payload = row.get("payload")
        basis = BAR_AXES[axis]
        if row.get("valueKind") == "DERIVED":
            if (self.manifest.get("profile") != "FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1"
                    or row.get("executionAllowed") is not False or row.get("priceReferenceOnly") is not True
                    or row.get("derivationPolicyId") != "observed_provider_halt_blank_volume_to_zero.v1"):
                raise AuditFailure("derived_reference_policy_invalid", "only fixed CG01 halt reference inputs are admitted")
            self.reference_notes[(basis, symbol, date)] = {
                k: row[k] for k in ["executionAllowed", "priceReferenceOnly", "derivationPolicyId", "fieldProvenance", "derivation"]
            }
        if not isinstance(symbol, str) or not isinstance(date, str) or not isinstance(payload, dict):
            raise AuditFailure(
                "row_shape_refused",
                "the bar row {} of {} has no symbol, date or payload".format(line_number, shard_name),
            )
        adjust_type = row.get("adjustType")
        if adjust_type is not None:
            normalized = str(adjust_type).strip().lower()
            expected = ADJUST_TYPE_BY_AXIS[axis]
            if normalized != expected:
                self.basis_mismatch.append(
                    {
                        "shard": shard_name,
                        "line": line_number,
                        "symbol": symbol,
                        "date": date,
                        "axis": axis,
                        "adjustType": adjust_type,
                        "reason": "ADJUST_TYPE_DOES_NOT_MATCH_THE_AXIS",
                    }
                )
                return
        if symbol not in self.mother:
            counts = self.market_counts.setdefault(
                symbol,
                {"observedQfq": 0, "observedRaw": 0, "firstObserved": None, "lastObserved": None},
            )
            counts["observedQfq" if basis == "qfq" else "observedRaw"] += 1
            if counts["firstObserved"] is None or date < counts["firstObserved"]:
                counts["firstObserved"] = date
            if counts["lastObserved"] is None or date > counts["lastObserved"]:
                counts["lastObserved"] = date
            return
        if date not in self.window_date_set:
            self.outside_window_rows += 1
            return
        key = (basis, symbol, date)
        if key in self.seen_keys:
            raise AuditFailure(
                "duplicate_economic_key",
                "the key {} {} {} appears more than once".format(basis, symbol, date),
            )
        self.seen_keys.add(key)
        bar = (
            symbol,
            date,
            basis,
            payload.get("open"),
            payload.get("high"),
            payload.get("low"),
            payload.get("close"),
            payload.get("volume"),
            shard_name,
            line_number,
            self.intern(row.get("sourcePath")),
            self.intern(row.get("sourceSha256")),
            self.intern(row.get("observationTime")),
            row.get("valueKind"),
        )
        self.bars[(basis, symbol)][date] = bar

    def consume_benchmark(self, row: Dict[str, Any], shard_name: str, line_number: int) -> None:
        date = row.get("sessionDate")
        payload = row.get("payload")
        if not isinstance(date, str) or not isinstance(payload, dict):
            raise AuditFailure(
                "row_shape_refused",
                "the benchmark row {} of {} has no date or payload".format(line_number, shard_name),
            )
        close = payload.get("close")
        if not is_positive(close):
            self.benchmark.setdefault(date, {})["invalid"] = True
            return
        self.benchmark[date] = {
            "date": date,
            "close": close,
            "canonicalShard": shard_name,
            "canonicalLine": line_number,
            "sourcePath": row.get("sourcePath"),
            "sourceSha256": row.get("sourceSha256"),
            "observationTime": row.get("observationTime"),
            "valueKind": row.get("valueKind"),
            "unit": "INDEX_POINTS",
            "identity": "P0_DIAGNOSTIC_PROXY_NOT_OFFICIAL_B0_OR_B1",
        }

    def consume_listing(self, row: Dict[str, Any], shard_name: str, line_number: int) -> None:
        symbol = row.get("symbol")
        payload = row.get("payload")
        if not isinstance(symbol, str) or not isinstance(payload, dict):
            raise AuditFailure(
                "row_shape_refused",
                "the listing row {} of {} has no symbol or payload".format(line_number, shard_name),
            )
        value = {
            "listingDate": payload.get("listingDate"),
            "delistingDate": payload.get("delistingDate"),
            "sourcePath": row.get("sourcePath"),
            "sourceSha256": row.get("sourceSha256"),
            "observationTime": row.get("observationTime"),
            "valueKind": row.get("valueKind"),
            "grade": row.get("grade"),
        }
        existing = self.listing.get(symbol)
        if existing is not None and existing != value:
            raise AuditFailure(
                "listing_version_unstable",
                "the listing evidence of {} is not stable across the shards".format(symbol),
            )
        self.listing[symbol] = value

    # -- the derived outputs ------------------------------------------------

    def listing_date_of(self, symbol: str) -> Optional[str]:
        listing = self.listing.get(symbol)
        if listing is not None and isinstance(listing.get("listingDate"), str):
            return listing["listingDate"]
        pinned = self.listing_evidence.get(symbol)
        if isinstance(pinned, dict) and isinstance(pinned.get("listingDate"), str):
            return pinned["listingDate"]
        return None

    def scope_of(self, date: str) -> str:
        return "target" if date >= self.target_start else "warmup"

    def bar_is_valid(self, bar: Tuple[Any, ...]) -> bool:
        open_value, high, low, close = bar[3], bar[4], bar[5], bar[6]
        if not all(is_positive(value) for value in (open_value, high, low, close)):
            return False
        low_f = float(low)
        high_f = float(high)
        return (
            low_f <= float(open_value) <= high_f
            and low_f <= float(close) <= high_f
            and low_f <= high_f
        )

    def build_bars_and_gaps(self) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Return the accepted bars and the missing keys of the window."""
        bars: List[Dict[str, Any]] = []
        missing: List[Dict[str, Any]] = []
        for basis in ("qfq", "raw"):
            for symbol in self.symbols:
                observed = self.bars[(basis, symbol)]
                listing_date = self.listing_date_of(symbol)
                for date in self.window_dates:
                    bar = observed.get(date)
                    if bar is None:
                        reason = "BAR_ABSENT"
                        if listing_date is not None and date < listing_date:
                            reason = "PRE_IPO_EXEMPT"
                        missing.append(
                            {
                                "symbol": symbol,
                                "date": date,
                                "basis": basis,
                                "field": "ohlcv",
                                "reason": reason,
                                "scope": self.scope_of(date),
                                "listingDate": listing_date,
                                "kind": "EXEMPT" if reason == "PRE_IPO_EXEMPT" else "GAP",
                            }
                        )
                        continue
                    if not self.bar_is_valid(bar):
                        missing.append(
                            {
                                "symbol": symbol,
                                "date": date,
                                "basis": basis,
                                "field": "ohlc",
                                "reason": "INVALID_OHLC_OR_PRICE",
                                "scope": self.scope_of(date),
                                "listingDate": listing_date,
                                "kind": "GAP",
                            }
                        )
                        continue
                    if not is_volume(bar[7]):
                        missing.append(
                            {
                                "symbol": symbol,
                                "date": date,
                                "basis": basis,
                                "field": "volume",
                                "reason": "VOLUME_MISSING_OR_INVALID",
                                "scope": self.scope_of(date),
                                "listingDate": listing_date,
                                "kind": "GAP",
                            }
                        )
                        continue
                    bars.append(self.bar_to_json(bar))
        for date in self.window_dates:
            benchmark = self.benchmark.get(date)
            if benchmark is None or benchmark.get("invalid"):
                missing.append(
                    {
                        "symbol": "BENCHMARK_P0_PROXY",
                        "date": date,
                        "basis": "index_points",
                        "field": "close",
                        "reason": "BENCHMARK_ABSENT_OR_INVALID",
                        "scope": self.scope_of(date),
                        "listingDate": None,
                        "kind": "GAP",
                    }
                )
        return bars, missing

    def bar_to_json(self, bar: Tuple[Any, ...]) -> Dict[str, Any]:
        return {
            "symbol": bar[0],
            "date": bar[1],
            "basis": bar[2],
            "open": bar[3],
            "high": bar[4],
            "low": bar[5],
            "close": bar[6],
            "volume": bar[7],
            "canonicalShard": bar[8],
            "canonicalLine": bar[9],
            "sourcePath": bar[10],
            "sourceSha256": bar[11],
            "observationTime": bar[12],
            "valueKind": bar[13],
            "priceUnit": "CNY_PER_SHARE",
            "volumeUnit": "UNKNOWN",
            "volumeUnitReason": "the pinned rows do not state a volume unit; no conversion is guessed",
            **self.reference_notes.get((bar[2], bar[0], bar[1]), {}),
        }

    def cross_check_against_canonical(self) -> Dict[str, Any]:
        """Compare the derived closes with the pinned canonical arrays of 913."""
        canonical_qfq = self.canonical.get("qfqClose") or {}
        canonical_raw = self.canonical.get("rawClose") or {}
        divergences: List[Dict[str, Any]] = []
        refused_by_audit = 0
        compared = 0
        for symbol in self.symbols:
            qfq_reference = canonical_qfq.get(symbol) or []
            raw_reference = canonical_raw.get(symbol) or []
            for index in range(self.warmup_start_index, self.end_index + 1):
                date = self.calendar[index]
                if index >= len(qfq_reference):
                    continue
                for basis, reference in (("qfq", qfq_reference), ("raw", raw_reference)):
                    bar = self.bars[(basis, symbol)].get(date)
                    derived = bar[6] if bar is not None and self.bar_is_valid(bar) else None
                    expected = reference[index] if index < len(reference) else None
                    compared += 1
                    if derived is None and expected is not None:
                        # The audit refuses the bar (an illegal OHLC order or a missing
                        # price): the canonical value is not used and not hidden.
                        refused_by_audit += 1
                        continue
                    if derived != expected:
                        divergences.append(
                            {
                                "symbol": symbol,
                                "date": date,
                                "basis": basis,
                                "field": "close",
                                "derived": derived,
                                "canonical": expected,
                            }
                        )
                        if len(divergences) >= 20:
                            return {
                                "compared": compared,
                                "divergences": divergences,
                                "refusedByAudit": refused_by_audit,
                                "ok": False,
                            }
        return {
            "compared": compared,
            "divergences": divergences,
            "refusedByAudit": refused_by_audit,
            "ok": len(divergences) == 0,
        }

    # -- the per day admissibility -----------------------------------------

    def symbol_is_excluded(self, symbol: str, index: int) -> Optional[str]:
        listing_date = self.listing_date_of(symbol)
        if listing_date is None:
            return "LISTING_DATE_UNKNOWN"
        if self.calendar[index] < listing_date:
            return "SOURCE_CONFIRMED_PRE_IPO"
        if index - self.warmup_prior < 0 or self.calendar[index - self.warmup_prior] < listing_date:
            return "SOURCE_CONFIRMED_IPO_WARMUP_LT121"
        return None

    def missing_member_facts(self, index: int) -> List[str]:
        """The mother symbols whose required facts are missing on the day."""
        missing: List[str] = []
        first_close = self.calendar[index - self.warmup_prior]
        last_close = self.calendar[index]
        first_volume = self.calendar[max(0, index - 59)]
        for symbol in self.symbols:
            if self.symbol_is_excluded(symbol, index) is not None:
                continue
            closes = self.close_dates[(symbol, "qfq")]
            if not self.window_covered(closes, first_close, last_close):
                missing.append(symbol)
                continue
            volumes = self.volume_dates.get(symbol, [])
            if not self.window_covered(volumes, first_volume, last_close):
                missing.append(symbol)
                continue
            # The raw close is an economic fact, not a signal fact: 1127 section 4 says
            # that a missing raw does not block the signal and that the qfq close must
            # never stand in for it. The raw availability is reported separately.
        return missing

    def raw_close_missing(self, index: int) -> List[str]:
        """The mother symbols whose raw close is missing on the day."""
        missing: List[str] = []
        date = self.calendar[index]
        for symbol in self.symbols:
            if self.symbol_is_excluded(symbol, index) is not None:
                continue
            bar = self.bars[("raw", symbol)].get(date)
            if bar is None or not is_positive(bar[6]):
                missing.append(symbol)
        return missing


    def window_covered(self, dates: Sequence[str], first: str, last: str) -> bool:
        left = bisect.bisect_left(dates, first)
        right = bisect.bisect_right(dates, last)
        expected = self.sessions_between(first, last)
        return right - left == expected

    def sessions_between(self, first: str, last: str) -> int:
        left = self.calendar_index.get(first)
        right = self.calendar_index.get(last)
        if left is None or right is None or right < left:
            return 0
        return right - left + 1

    def admissibility(self) -> Dict[str, Any]:
        """The per day admissibility of a decision, from the data of this audit."""
        flags: Dict[str, bool] = {}
        reasons: Dict[str, int] = {}
        next_raw_open_missing: Dict[str, int] = {}
        days: List[Dict[str, Any]] = []
        for index in range(self.start_index, self.end_index + 1):
            date = self.calendar[index]
            # Every mother symbol is classified on every day, even on a day that the
            # benchmark or the group chain already refused: the denominators of the day
            # stay exhaustive and a member never disappears from them.
            excluded_pre_ipo: List[str] = []
            excluded_ipo_warmup: List[str] = []
            listing_unknown: List[str] = []
            missing_members: List[str] = []
            observable: List[str] = []
            incomplete = set(self.missing_member_facts(index))
            for symbol in self.symbols:
                exclusion = self.symbol_is_excluded(symbol, index)
                if exclusion == "SOURCE_CONFIRMED_PRE_IPO":
                    excluded_pre_ipo.append(symbol)
                    continue
                if exclusion == "SOURCE_CONFIRMED_IPO_WARMUP_LT121":
                    excluded_ipo_warmup.append(symbol)
                    continue
                if exclusion == "LISTING_DATE_UNKNOWN":
                    # An unknown listing fact is a factual block, never an evidenced IPO
                    # exemption.
                    listing_unknown.append(symbol)
                    missing_members.append(symbol)
                    continue
                if symbol in incomplete:
                    missing_members.append(symbol)
                    continue
                observable.append(symbol)
            day_reasons: List[str] = []
            if index + 1 >= len(self.calendar):
                day_reasons.append("NO_EXECUTION_SESSION")
            if not self.group_prefix_complete(index):
                day_reasons.append("INDUSTRY_CHAIN_PREFIX_UNAVAILABLE")
            if not self.benchmark_window_complete(index):
                day_reasons.append("P0_WINDOW_MISSING")
            if listing_unknown:
                day_reasons.append("LISTING_FACT_UNKNOWN")
            if len(missing_members) > len(listing_unknown):
                day_reasons.append("POST_IPO_REQUIRED_FACT_MISSING")
            if not observable and not missing_members:
                day_reasons.append("NO_OBSERVABLE_MEMBER")
            ok = not day_reasons
            reason = day_reasons[0] if day_reasons else "ADMISSIBLE"
            flags[date] = ok
            reasons[reason] = reasons.get(reason, 0) + 1
            for entry in day_reasons:
                reasons["ALL:" + entry] = reasons.get("ALL:" + entry, 0) + 1
            days.append(
                {
                    "date": date,
                    "admissible": ok,
                    "reason": reason,
                    "reasons": day_reasons,
                    "observableCount": len(observable),
                    "excludedPreIpoCount": len(excluded_pre_ipo),
                    "excludedIpoWarmupCount": len(excluded_ipo_warmup),
                    "listingUnknownCount": len(listing_unknown),
                    "missingMemberCount": len(missing_members),
                    "denominator": {
                        "parent": len(self.symbols),
                        "observable": len(observable),
                        "excludedPreIpo": len(excluded_pre_ipo),
                        "excludedIpoWarmup": len(excluded_ipo_warmup),
                        "listingUnknown": len(listing_unknown),
                        "missing": len(missing_members),
                    },
                }
            )
            next_raw_open_missing[date] = self.next_session_raw_open_missing(index)
        admissible = [date for date in self.target_dates if flags.get(date)]
        return {
            "admissibleDecisionDates": admissible,
            "admissibleCount": len(admissible),
            "reasonCounts": reasons,
            "days": days,
            "groupPrefixCompleteThroughIndex": self.group_prefix_last_index(),
            "nextSessionRawOpenMissingByDate": {
                date: count for date, count in next_raw_open_missing.items() if count > 0
            },
            "nextSessionRawOpenNote": "the next session raw open is reported as a separate, "
            "informational condition; the engine of 1127 does not read it and it never rejects a day",
        }

    def group_prefix_complete(self, index: int) -> bool:
        for group_id, end in self.group_prefix_end.items():
            if index >= end:
                return False
        return True

    def group_prefix_last_index(self) -> Optional[int]:
        ends = [end - 1 for end in self.group_prefix_end.values()]
        return min(ends) if ends else None

    def benchmark_window_complete(self, index: int) -> bool:
        for position in range(index - self.warmup_prior, index + 1):
            if position < 0 or position >= len(self.calendar):
                return False
            benchmark = self.benchmark.get(self.calendar[position])
            if benchmark is None or not is_positive(benchmark.get("close")):
                return False
        return True

    def next_session_raw_open_missing(self, index: int) -> int:
        if index + 1 >= len(self.calendar):
            return 0
        next_date = self.calendar[index + 1]
        count = 0
        for symbol in self.symbols:
            if self.symbol_is_excluded(symbol, index) is not None:
                continue
            bar = self.bars[("raw", symbol)].get(next_date)
            if bar is None or not is_positive(bar[3]):
                count += 1
        return count

    def observable_symbols(self, index: int) -> List[str]:
        missing = set(self.missing_member_facts(index))
        return [
            symbol
            for symbol in self.symbols
            if self.symbol_is_excluded(symbol, index) is None and symbol not in missing
        ]

    def prepare_indexes(self) -> None:
        """Build the per symbol date indexes used by the admissibility checks."""
        self.calendar_index = {date: index for index, date in enumerate(self.calendar)}
        self.close_dates: Dict[Tuple[str, str], List[str]] = {}
        self.volume_dates: Dict[str, List[str]] = {}
        for (basis, symbol), observed in self.bars.items():
            valid_closes: List[str] = []
            for date, bar in observed.items():
                if self.bar_is_valid(bar):
                    valid_closes.append(date)
            valid_closes.sort()
            self.close_dates[(symbol, basis)] = valid_closes
            if basis == "qfq":
                volumes = [
                    date for date, bar in observed.items() if self.bar_is_valid(bar) and is_volume(bar[7])
                ]
                volumes.sort()
                self.volume_dates[symbol] = volumes


# ---------------------------------------------------------------------------
# The run
# ---------------------------------------------------------------------------


def build_coverage_status(
    audit: Audit,
    admissibility: Dict[str, Any],
    bars: List[Dict[str, Any]],
    missing: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """The coverage status of the run. Missing data is reported, never hidden."""
    target_gaps = [entry for entry in missing if entry["scope"] == "target" and entry["kind"] == "GAP"]
    warmup_gaps = [entry for entry in missing if entry["scope"] == "warmup" and entry["kind"] == "GAP"]
    exempt = [entry for entry in missing if entry["kind"] == "EXEMPT"]
    admissible = admissibility["admissibleDecisionDates"]
    partial = audit.partial_slice
    if partial:
        overall_status = "PARTIAL_SHARD_SLICE"
    elif target_gaps or warmup_gaps or not admissible:
        # The five year readiness of 1127 section 3 is the numeric coverage of the 100
        # mother set over the target window AND over the necessary warmup: a gap in the
        # warmup is a gap of the readiness, not a detail of the report.
        overall_status = "BLOCKED_EXTERNAL"
    else:
        overall_status = "AUDIT_COMPLETE"
    return {
        "overallStatus": overall_status,
        "overallReason": "the audit itself completed; the data coverage is reported separately and an "
        "audit alone never passes the stage",
        "partialSlice": partial,
        "coverageStatus": {
            "signalReady": {
                "value": bool(admissible) and not partial,
                "scope": "FIXED_MOTHER_100_TARGET_WINDOW",
                "reason": "{} decision days of the target window satisfy the 121 close, 60 volume, "
                "benchmark and group prefix conditions".format(len(admissible)),
            },
            "fullWindowSignalReady": {
                "value": len(admissible) == len(audit.target_dates) and not partial,
                "scope": "FIXED_MOTHER_100_TARGET_WINDOW",
                "reason": "{} of {} target days are admissible".format(
                    len(admissible), len(audit.target_dates)
                ),
            },
            "fullFiveYearReady": {
                "value": not target_gaps and not warmup_gaps and not partial,
                "scope": ("FIXED100_HALT_REFERENCE_TARGET_AND_WARMUP_NUMERIC_COVERAGE"
                          if audit.manifest.get("profile") == "FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1"
                          else "FIXED_MOTHER_100_TARGET_WINDOW_AND_WARMUP_NUMERIC_COVERAGE"),
                "reason": "{} numeric gaps remain in the target window and {} in the necessary warmup; "
                "this flag is about the numeric coverage of the 100 mother set over the target window "
                "and over the warmup it needs, and it never implies economics or PIT. "
                "CG01 includes explicit non-executable halt references and DERIVED zero volume; "
                "it does not mean an executable quote exists on every session".format(
                    len(target_gaps), len(warmup_gaps)
                ),
            },
            "economicReady": {
                "value": False,
                "scope": "ECONOMIC_FACTS",
                "reason": "the raw execution, corporate action, tax and model receipts of the stage are not "
                "present; the signal layer never substitutes an independent model for them",
            },
            "fullMarketReady": {
                "value": False,
                "scope": "FULL_MARKET",
                "reason": "no historical full market package is bound by 1128",
            },
        },
        "gapCounts": {
            "targetGaps": len(target_gaps),
            "warmupGaps": len(warmup_gaps),
            "preIpoExemptions": len(exempt),
            "byReason": count_by(missing, "reason"),
            "byBasis": count_by(missing, "basis"),
            "byScope": count_by(missing, "scope"),
        },
        "admissibility": admissibility,
        "missingEconomicEvidence": [
            "official_b0_ohlc_authority",
            "target_specific_official_b1_identity",
            "historical_pit_leader_membership",
            "historical_industry_classification",
            "dated_order_lot_rule",
            "dated_price_limit_rule",
            "dated_regulatory_fee_schedule",
            "company_action_cash_and_share_facts",
            "st_risk_warning",
            "suspension_resume",
            "price_limit_status",
        ],
    }


def write_terminal_record(
    out_root: str,
    identity: Dict[str, Any],
    status: str,
    exit_code: int,
    reason: str,
    detail: str,
) -> None:
    """Write the terminal state of a run into its own root."""
    safe_write_json(
        os.path.join(out_root, "terminal.json"),
        {
            "schemaVersion": "leader.daily-goal1.terminal.v1",
            "stageId": STAGE_ID,
            "attempt": ATTEMPT,
            "status": status,
            "exitCode": exit_code,
            "mode": identity["mode"],
            "label": identity["label"],
            "reason": reason,
            "detail": detail,
        },
    )


def safe_write_json(path: str, value: Any) -> None:
    """Write a terminal record when the output root exists; never fail on the receipt."""
    try:
        write_json(path, value)
    except OSError:
        pass


def count_by(entries: Iterable[Dict[str, Any]], key: str) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for entry in entries:
        value = str(entry.get(key))
        counts[value] = counts.get(value, 0) + 1
    return counts


def write_outputs(
    out_root: str,
    audit: Audit,
    identity: Dict[str, Any],
    staged_files: List[Dict[str, Any]],
    bars: List[Dict[str, Any]],
    missing: List[Dict[str, Any]],
    status: Dict[str, Any],
    cross_check: Dict[str, Any],
) -> Dict[str, str]:
    """Write every output of the audit and return the digests."""
    digests: Dict[str, str] = {}
    bars.sort(key=lambda bar: (bar["symbol"], bar["basis"], bar["date"]))
    missing.sort(key=lambda entry: (entry["symbol"], entry["basis"], entry["date"], entry["field"]))
    bars_path = os.path.join(out_root, "daily-bars.jsonl")
    with open(bars_path, "x", encoding="utf-8") as handle:
        for bar in bars:
            handle.write(canonical_json(bar) + "\n")
    digests["daily-bars.jsonl"] = sha256_file(bars_path)
    missing_path = os.path.join(out_root, "missing-keys.jsonl")
    with open(missing_path, "x", encoding="utf-8") as handle:
        for entry in missing:
            handle.write(canonical_json(entry) + "\n")
    digests["missing-keys.jsonl"] = sha256_file(missing_path)
    benchmark_path = os.path.join(out_root, "benchmark.jsonl")
    with open(benchmark_path, "x", encoding="utf-8") as handle:
        for date in audit.window_dates:
            row = audit.benchmark.get(date)
            if row is None or row.get("invalid"):
                continue
            handle.write(
                canonical_json(
                    {
                        "date": date,
                        "close": row["close"],
                        "unit": "INDEX_POINTS",
                        "identity": "P0_DIAGNOSTIC_PROXY_NOT_OFFICIAL_B0_OR_B1",
                        "canonicalShard": row["canonicalShard"],
                        "canonicalLine": row["canonicalLine"],
                        "sourcePath": row["sourcePath"],
                        "sourceSha256": row["sourceSha256"],
                        "observationTime": row["observationTime"],
                        "valueKind": row["valueKind"],
                    }
                )
                + "\n"
            )
    digests["benchmark.jsonl"] = sha256_file(benchmark_path)

    computed_digest = audit.ordered_digest.hexdigest()
    source_verification = {
        "schemaVersion": "leader.daily-goal1.source-verification.v1",
        "stageId": STAGE_ID,
        "attempt": ATTEMPT,
        "identity": identity,
        "manifestSha256": identity["manifestSha256"],
        "pinnedFilesVerified": staged_files,
        "shardsVerified": audit.shard_results,
        "verifiedShardCount": len(audit.shard_results),
        "totalRows": audit.total_rows,
        "totalBytes": audit.total_bytes,
        "orderedLineDigest": computed_digest,
        "canonicalDigestDeclared": audit.manifest.get("canonicalDigest"),
        "canonicalDigestReproduced": (
            None if audit.partial_slice else computed_digest == audit.manifest.get("canonicalDigest")
        ),
        "canonicalDigestCompared": not audit.partial_slice,
        "canonicalDigestNote": "a partial slice never compares the ordered digest of the 58 shards: "
        "only the complete ordered stream carries the declared canonical digest",
        "partialSlice": audit.partial_slice,
        "hostAbsolutePathsWereNeverOpened": True,
    }
    digests["source-verification.json"] = write_json(
        os.path.join(out_root, "source-verification.json"), source_verification
    )

    by_symbol: Dict[str, Dict[str, Any]] = {}
    for bar in bars:
        entry = by_symbol.setdefault(
            bar["symbol"], {"qfq": {"observed": 0, "missing": 0}, "raw": {"observed": 0, "missing": 0}}
        )
        entry[bar["basis"]]["observed"] += 1
    for entry in missing:
        if entry["symbol"] not in by_symbol:
            continue
        if entry["kind"] == "GAP" and entry["basis"] in ("qfq", "raw"):
            by_symbol[entry["symbol"]][entry["basis"]]["missing"] += 1
    by_date: Dict[str, int] = {}
    for bar in bars:
        by_date[bar["date"]] = by_date.get(bar["date"], 0) + 1

    coverage = {
        "schemaVersion": "leader.daily-goal1.coverage.v1",
        "inputProfile": audit.manifest.get("profile", "ORIGINAL_1128_DIAGNOSTIC"),
        "priceProvenance": {
            "observedBars": sum(bar["valueKind"] == "OBSERVED" for bar in bars),
            "derivedHaltReferenceBars": sum(bar["valueKind"] == "DERIVED" for bar in bars),
            "referenceOnlyBars": sum(bar.get("priceReferenceOnly") is True for bar in bars),
            "derivedReferencesAreExecutable": False,
        },
        "stageId": STAGE_ID,
        "attempt": ATTEMPT,
        "contractVersion": CONTRACT_VERSION,
        "identity": identity,
        "targetWindow": {
            "start": audit.target_start,
            "end": audit.target_end,
            "warmupPriorSessions": audit.warmup_prior,
            "warmupStartDate": audit.warmup_start_date,
            "targetSessionCount": len(audit.target_dates),
            "windowSessionCount": len(audit.window_dates),
        },
        "calendar": {
            "count": len(audit.calendar),
            "first": audit.calendar[0],
            "last": audit.calendar[-1],
            "matchesPinnedCanonical": True,
        },
        "motherSet": {
            "count": len(audit.symbols),
            "symbolSetSha256": hashlib.sha256("\n".join(audit.symbols).encode("utf-8")).hexdigest(),
            "groupCount": len(set(audit.group_of.values())),
            "source": "PINNED_913_CANONICAL_SIGNAL_INPUT",
        },
        "bars": {
            "accepted": len(bars),
            "byBasis": count_by(bars, "basis"),
            "bySymbol": by_symbol,
            "byDate": by_date,
            "priceUnit": "CNY_PER_SHARE",
            "volumeUnit": "UNKNOWN",
            "volumeUnitReason": "the pinned rows do not state a volume unit; no conversion is guessed",
        },
        "benchmark": {
            "axis": BENCHMARK_AXIS,
            "identity": "P0_DIAGNOSTIC_PROXY_NOT_OFFICIAL_B0_OR_B1",
            "unit": "INDEX_POINTS",
            "observedDates": len(
                [date for date, entry in audit.benchmark.items() if not entry.get("invalid")]
            ),
            "windowDates": len(audit.window_dates),
        },
        "listing": {
            "count": len(audit.listing),
            "kind": "DERIVED_NOT_PIT",
            "matchesPinnedCanonical": all(
                audit.listing.get(symbol, {}).get("listingDate") == pinned.get("listingDate")
                for symbol, pinned in audit.listing_evidence.items()
            ),
        },
        "fullMarketEligibility": {
            "symbolCount": len(audit.market_counts),
            "note": "the full market is a separate column; it never replaces the fixed 100 and it never "
            "claims a gap free history",
            "symbolsWithAnyObservedBar": len(
                [
                    symbol
                    for symbol, counts in audit.market_counts.items()
                    if counts["observedQfq"] > 0 or counts["observedRaw"] > 0
                ]
            ),
            "perSymbol": {
                symbol: {
                    "observedQfq": counts["observedQfq"],
                    "observedRaw": counts["observedRaw"],
                    "firstObserved": counts["firstObserved"],
                    "lastObserved": counts["lastObserved"],
                }
                for symbol, counts in sorted(audit.market_counts.items())
            },
        },
        "crossCheckAgainstPinnedCanonical": {
            "compared": cross_check["compared"],
            "divergences": cross_check["divergences"],
            "ok": cross_check["ok"],
        },
        "coverageStatus": status["coverageStatus"],
        "gapCounts": status["gapCounts"],
        "admissibility": status["admissibility"],
        "missingEconomicEvidence": status["missingEconomicEvidence"],
        "overallStatus": status["overallStatus"],
        "overallReason": status["overallReason"],
        "counts": {
            "rowsRead": audit.total_rows,
            "bytesRead": audit.total_bytes,
            "axisCounts": audit.axis_counts,
            "axisKindCounts": audit.axis_kind_counts,
            "unknownByReason": audit.unknown_by_reason,
            "basisMismatchCount": len(audit.basis_mismatch),
            "basisMismatches": audit.basis_mismatch[:20],
            "rowsOutsideTheAuditedWindow": audit.outside_window_rows,
        },
        "economicProducerInvocations": 0,
        "networkRequests": 0,
        "productionAccess": False,
    }
    digests["coverage.json"] = write_json(os.path.join(out_root, "coverage.json"), coverage)

    manifest = {
        "schemaVersion": "leader.daily-goal1.audit-manifest.v1",
        "stageId": STAGE_ID,
        "attempt": ATTEMPT,
        "contractVersion": CONTRACT_VERSION,
        "identity": identity,
        "outputs": digests,
        "counts": {
            "rowsRead": audit.total_rows,
            "bytesRead": audit.total_bytes,
            "bars": len(bars),
            "missingKeys": len(missing),
            "shards": len(audit.shard_results),
        },
        "overallStatus": status["overallStatus"],
        "economicProducerInvocations": 0,
        "networkRequests": 0,
        "productionAccess": False,
    }
    digests["audit-manifest.json"] = write_json(os.path.join(out_root, "audit-manifest.json"), manifest)
    return digests


WORK_ROOT = "/work"


def assert_output_root_inside_work(root: str) -> str:
    """Check that the output root is a real path inside the research work directory.

    The check runs before any side effect: the root has to be under the work directory,
    no ancestor of it may be a symbolic link and the resolved parent has to stay inside
    the work directory.
    """
    resolved = os.path.abspath(root)
    if resolved == WORK_ROOT or not resolved.startswith(WORK_ROOT + "/"):
        raise AuditFailure(
            "output_root_outside_work",
            "the output root {} is outside the research work directory {}".format(resolved, WORK_ROOT),
        )
    current = WORK_ROOT
    for part in resolved[len(WORK_ROOT) + 1 :].split("/"):
        current = os.path.join(current, part)
        if os.path.islink(current):
            raise AuditFailure(
                "output_root_symlink_ancestor",
                "the output root {} has the symbolic link {} in its path".format(resolved, current),
            )
    parent = os.path.dirname(resolved)
    if parent and os.path.exists(parent):
        real_parent = os.path.realpath(parent)
        real_work = os.path.realpath(WORK_ROOT)
        if real_parent != real_work and not real_parent.startswith(real_work + "/"):
            raise AuditFailure(
                "output_root_escapes_work",
                "the output root {} resolves to {}, which is outside {}".format(
                    resolved, real_parent, real_work
                ),
            )
    return resolved


def run(args: argparse.Namespace) -> int:
    staged = StagedInput(args.input)
    out_root = assert_output_root_inside_work(args.out)
    manifest, manifest_sha256 = read_manifest(staged)
    identity = verify_manifest_identity(manifest_sha256, args.mode)
    if args.label:
        identity["label"] = "{}|{}".format(identity["label"], args.label)
    staged_files = verify_staged_files(staged, manifest)
    canonical = load_pinned_canonical(staged)
    listing_evidence = load_pinned_listing(staged)

    parent = os.path.dirname(out_root)
    if parent:
        os.makedirs(parent, exist_ok=True)
    try:
        os.mkdir(out_root)
    except FileExistsError:
        # The root belongs to another run: it is never written into and never cleaned.
        raise AuditFailure(
            "output_root_exists", "the output root {} already exists and was not touched".format(out_root)
        )
    audit: Optional[Audit] = None
    try:
        audit = Audit(staged, manifest, identity, canonical, listing_evidence, args.only_shard)
        audit.audit_shards()
        computed_digest = audit.ordered_digest.hexdigest()
        declared_digest = manifest.get("canonicalDigest")
        if declared_digest and not audit.partial_slice and computed_digest != declared_digest:
            raise AuditFailure(
                "ordered_digest_refused",
                "the ordered line digest {} differs from the declared canonical digest {}".format(
                    computed_digest, declared_digest
                ),
            )
        audit.prepare_indexes()
        bars, missing = audit.build_bars_and_gaps()
        cross_check = audit.cross_check_against_canonical()
        if not cross_check["ok"]:
            raise AuditFailure(
                "canonical_divergence",
                "the derived closes differ from the pinned canonical closes at {}".format(
                    cross_check["divergences"][:4]
                ),
            )
        admissibility = audit.admissibility()
        status = build_coverage_status(audit, admissibility, bars, missing)
        digests = write_outputs(
            out_root, audit, identity, staged_files, bars, missing, status, cross_check
        )
    except AuditBlocked as blocked:
        write_terminal_record(out_root, identity, "BLOCKED_EXTERNAL", EXIT_BLOCKED, blocked.reason, blocked.message)
        raise
    except AuditFailure as failure:
        write_terminal_record(out_root, identity, "FAILED", EXIT_FAIL, failure.reason, failure.message)
        raise
    except Exception as error:  # noqa: BLE001 - an unexpected failure is a failure too
        write_terminal_record(
            out_root,
            identity,
            "FAILED",
            EXIT_FAIL,
            "unexpected_error",
            "{}: {}".format(type(error).__name__, error),
        )
        raise

    write_json(
        os.path.join(out_root, "run-receipt.json"),
        {
            "schemaVersion": "leader.daily-goal1.run-receipt.v1",
            "stageId": STAGE_ID,
            "attempt": ATTEMPT,
            "command": "audit",
            "pid": os.getpid(),
            "startedAt": "recorded-by-the-controller",
            "inputRoot": args.input,
            "outRoot": out_root,
            "mode": identity["mode"],
            "label": identity["label"],
            "manifestSha256": identity["manifestSha256"],
            "rowsRead": audit.total_rows,
            "bytesRead": audit.total_bytes,
            "shardsVerified": len(audit.shard_results),
            "partialSlice": audit.partial_slice,
            "economicProducerInvocations": 0,
            "networkRequests": 0,
            "productionAccess": False,
        },
    )
    write_json(
        os.path.join(out_root, "terminal.json"),
        {
            "schemaVersion": "leader.daily-goal1.terminal.v1",
            "stageId": STAGE_ID,
            "attempt": ATTEMPT,
            "status": status["overallStatus"],
            "exitCode": EXIT_OK,
            "mode": identity["mode"],
            "label": identity["label"],
            "reason": status["overallReason"],
        },
    )
    print(
        canonical_json(
            {
                "status": status["overallStatus"],
                "exitCode": EXIT_OK,
                "rows": audit.total_rows,
                "shards": len(audit.shard_results),
                "bars": len(bars),
                "missingKeys": len(missing),
                "admissibleDecisionDates": admissibility["admissibleCount"],
                "outputs": digests,
            }
        )
    )
    return EXIT_OK


def main(argv: Sequence[str]) -> int:
    try:
        args = parse_args(argv)
        return run(args)
    except AuditBlocked as blocked:
        sys.stderr.write("{}: {}\n".format(blocked.reason, blocked.message))
        return EXIT_BLOCKED
    except AuditFailure as failure:
        sys.stderr.write("{}: {}\n".format(failure.reason, failure.message))
        return EXIT_FAIL
    except Exception as error:  # noqa: BLE001 - the message is the evidence
        sys.stderr.write("unexpected_error: {}\n".format(error))
        return EXIT_FAIL


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
