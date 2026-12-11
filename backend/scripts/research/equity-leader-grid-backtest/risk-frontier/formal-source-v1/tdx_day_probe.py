#!/usr/bin/env python3
"""TDX day probe for the data-route selection (DATA-ROUTE-EVIDENCE-QUALIFIER / R1).

Contract: 755 (frozen), 757 (exact plan), 756 (promoted inputs), 764 (the consolidated
review that produced this single corrective round) and the current `当前数据路线选型`
block of the checkpoint (`routeSelectionTdxPlan` / `routeSelectionTdxReceipt`).

R1 corrections implemented here (764 RQ01..RQ07):

* RQ01 the real package is a **pair of files per market**: `<market><yymmdd>.cod`
  (150 bytes per code-table record) and `<market><yymmdd>.md1` (512 bytes per quote
  block). The C0 invented 662 byte combined records; that is gone.
* RQ02 block-count bounds, duplicate code/sequence, invalid code, non-finite values,
  non-GBK or empty names and out-of-range blocks now **block the package and the
  comparison**; only the valid unpriced entries stay in a separate inventory.
* RQ03 the CC01 raw predicate is one function used by the real capture path and by
  every negative control.
* RQ06 the fresh-process readback recomputes the derived evidence from the fixed
  originals and refuses a tampered derived artefact.
* RQ07 both receipt digests of the live gate must bind a physical file.

Rules that stay: exactly one GET (the frozen 757 URL), 8 MiB compressed body, 25 second
deadline, 300 second job, no retry, no redirect follow, gate before output and before
DNS, no formal data, no PIT claim, no performance, no unit claim, no market-wide claim.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
DOC_RELATIVE = "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux"
CHECKPOINT_RELATIVE = DOC_RELATIVE + "/CURRENT_STAGE_CHECKPOINT.md"
PLAN_RELATIVE = DOC_RELATIVE + "/757_TDX_DAY_PROBE_EXACT_PLAN.json"
SECTION_HEADING = "## 当前数据路线选型"

PLAN_SHA256 = "e3b0af29353749622cfa9f14203f099c1b9709022717c4b725eb725b2d56879a"
PLAN_FILE_NAME = "757_TDX_DAY_PROBE_EXACT_PLAN.json"
TDX_HOST = "www.tdx.com.cn"
TDX_URL = "https://www.tdx.com.cn/products/data/data/g4day/20261028.zip"
REQUEST_ID = "TDX-DAY-20261028"
PACKAGE_YMD = "20261028"
PACKAGE_DATE = "2026-10-28"
MARKETS = ("sh", "sz", "bj")
BJ_FIRST_DAY = "20220506"
COD_RECORD_BYTES = 150
MD1_BLOCK_BYTES = 512
FIXTURE_JOB = "elg-phase33-tdx-route-fixture-20261113"
LIVE_JOB = "elg-phase33-tdx-route-live-20261113"
OUTPUT_ROOT = "/work/batch/capture"
RAW_POLICY = "RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED"

SOURCE_PREFIX = "backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/"
PINNED = {
    SOURCE_PREFIX + "collector.py": (40787, "d7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507"),
    SOURCE_PREFIX + "contracts.py": (44494, "fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509"),
    SOURCE_PREFIX + "tests.py": (67502, "058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b"),
    "scripts/research-formal-source-sandbox.sh": (8108, "fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56"),
    SOURCE_PREFIX + "batch.py": (19399, "611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703"),
    "scripts/research-phase33-batch-sandbox.sh": (11551, "4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339"),
}
OWN = (
    SOURCE_PREFIX + "tdx_day_probe.py",
    SOURCE_PREFIX + "route_selection_qualifier.py",
    "scripts/research-phase33-tdx-day-probe-sandbox.sh",
)

EXPECTED_PLAN = {
    "schemaVersion": "elg.phase33.source-batch.v1",
    "batchId": "TDX-DAY-20261028-ROUTE-SELECTION",
    "owner": "Codex",
    "fixtureJob": FIXTURE_JOB,
    "liveJob": LIVE_JOB,
    "requests": [{
        "id": REQUEST_ID,
        "url": TDX_URL,
        "method": "GET",
        "expectedBodyKind": "quarantine_text",
        "maxResponseBytes": 8388608,
        "timeoutSeconds": 25,
        "headers": {
            "User-Agent": "FAMS-isolated-research/1.0",
            "Accept": "application/zip, application/octet-stream",
            "Referer": "https://www.tdx.com.cn/",
        },
    }],
    "limits": {
        "attempts": 1,
        "aggregateBodyBytes": 8388608,
        "jobSeconds": 300,
        "retries": 0,
        "redirectFollows": 0,
    },
    "formalDataAccepted": False,
    "performanceAuthorized": False,
    "productionAuthorized": False,
}


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def strict_json(data: bytes):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result

    def constant(name):
        raise ValueError("nonstandard JSON constant")

    return json.loads(data.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)


def canonical_bytes(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


for _relative, (_size, _sha) in PINNED.items():
    _raw = (REPO / _relative).read_bytes()
    if len(_raw) != _size or digest(_raw) != _sha:
        raise RuntimeError("accepted source drift:" + _relative)
sys.path.insert(0, str(Path(__file__).parent))
import batch as b  # noqa: E402  (accepted, hash pinned above)
import route_selection_qualifier as qualifier  # noqa: E402  (this stage, own source)

b.ACCEPTED = PINNED
b.OWN = OWN
b.HOSTS = {TDX_HOST}

# The scripted transport of the accepted collector, kept before the fixture override so
# that the negative controls can still script a hostile response.
OriginalFixture = b.transport.FixtureTransport


# ------------------------------------------------------------------------ plan and gate


def authority_fields() -> dict:
    text = (REPO / CHECKPOINT_RELATIVE).read_text(encoding="utf-8")
    if text.count(SECTION_HEADING) != 1:
        raise ValueError("the route selection checkpoint section is not unique")
    block = text.split(SECTION_HEADING, 1)[1].split("\n## ", 1)[0]
    fields = {}
    for key, value in re.findall(r"^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$", block, re.M):
        if key in fields:
            raise ValueError("duplicate authority field")
        fields[key] = value
    return fields


def validate_plan(plan: dict) -> dict:
    if not isinstance(plan, dict) or set(plan) != set(EXPECTED_PLAN):
        raise ValueError("plan keys")
    if json.dumps(plan, sort_keys=True, separators=(",", ":")) != json.dumps(EXPECTED_PLAN, sort_keys=True, separators=(",", ":")):
        raise ValueError("frozen TDX plan differs")
    return plan


def current_plan():
    fields = authority_fields()
    if fields.get("routeSelectionTdxPlan") != PLAN_FILE_NAME:
        raise ValueError("NO_TDX_PLAN_BINDING")
    if fields.get("routeSelectionTdxPlanSha256") != PLAN_SHA256:
        raise ValueError("TDX plan checkpoint hash")
    path = REPO / PLAN_RELATIVE
    b.common.reject_symlink_ancestors(str(path))
    raw = path.read_bytes()
    if digest(raw) != PLAN_SHA256:
        raise ValueError("TDX plan physical hash")
    plan = validate_plan(strict_json(raw))
    match = re.search(r"/g4day/(\d{8})\.zip$", plan["requests"][0]["url"])
    if not match or match.group(1) != PACKAGE_YMD:
        raise ValueError("frozen package date")
    return plan, PLAN_FILE_NAME, PLAN_SHA256


b.validate_plan = validate_plan
b.current_plan = current_plan


def _receipt_files(gate_name: str) -> tuple:
    """The engineering receipt and the native receipt of one gate (764 RQ07)."""
    stem = gate_name[: -len("_LIVE_GATE.json")]
    engineering = stem + "_ENGINEERING_RECEIPT.json"
    native = stem + "_NATIVE_RECEIPT.json"
    return engineering, native


def read_gate(plan: dict):
    """Read the Codex signed live gate. A missing gate refuses before any output."""
    actual, _, plan_sha = current_plan()
    if actual != plan:
        raise ValueError("current TDX plan changed")
    fields = authority_fields()
    name = fields.get("routeSelectionTdxReceipt", "none")
    if not name or name == "none":
        raise ValueError("NO_TDX_LIVE_GATE")
    if not re.fullmatch(r"[0-9]{3}_[A-Z0-9_]+\.json", name):
        raise ValueError("TDX gate file name")
    path = REPO / DOC_RELATIVE / name
    b.common.reject_symlink_ancestors(str(path))
    raw = path.read_bytes()
    if digest(raw) != fields.get("routeSelectionTdxReceiptSha256"):
        raise ValueError("TDX gate physical hash")
    gate = strict_json(raw)
    keys = {"schemaVersion", "batchId", "owner", "mode", "jobId", "planSha256", "sourceClosure",
            "sourceClosureSha256", "engineeringReceiptSha256", "nativeReceiptSha256", "requestIds",
            "limits", "formalDataAccepted", "performanceAuthorized", "productionAuthorized"}
    if not isinstance(gate, dict) or set(gate) != keys:
        raise ValueError("TDX gate keys")
    expected = {
        "schemaVersion": "elg.phase33.source-batch-live.v1",
        "batchId": plan["batchId"],
        "owner": "Codex",
        "mode": "FIXED_SOURCE_BATCH",
        "jobId": plan["liveJob"],
        "planSha256": plan_sha,
    }
    for key, value in expected.items():
        if gate[key] != value:
            raise ValueError("TDX gate identity:" + key)
    for key in ("formalDataAccepted", "performanceAuthorized", "productionAuthorized"):
        if gate[key] is not False:
            raise ValueError("TDX gate capability")
    for key in ("engineeringReceiptSha256", "nativeReceiptSha256"):
        if not b.common.is_digest(gate[key]):
            raise ValueError("TDX gate receipt:" + key)
    if gate["sourceClosure"] != b.closure() or gate["sourceClosureSha256"] != digest(b.common.canonical_bytes(b.closure())):
        raise ValueError("TDX gate source closure")
    if gate["requestIds"] != [REQUEST_ID] or gate["limits"] != plan["limits"]:
        raise ValueError("TDX gate requests/limits")
    engineering_name, native_name = _receipt_files(name)
    engineering_path = REPO / DOC_RELATIVE / engineering_name
    b.common.reject_symlink_ancestors(str(engineering_path))
    engineering_raw = engineering_path.read_bytes()
    if digest(engineering_raw) != gate["engineeringReceiptSha256"]:
        raise ValueError("TDX engineering receipt hash")
    engineering = strict_json(engineering_raw)
    if engineering.get("passed") is not True or engineering.get("nativeFixturePassed") is not True:
        raise ValueError("TDX engineering receipt state")
    if engineering.get("sourceClosure") != b.closure():
        raise ValueError("TDX engineering receipt closure")
    # RQ07: the native digest must bind a physical file as well. Either it is the same
    # physical engineering receipt, or it is a separate fixed native receipt file.
    if gate["nativeReceiptSha256"] == gate["engineeringReceiptSha256"]:
        native_raw = engineering_raw
        native_name = engineering_name
    else:
        native_path = REPO / DOC_RELATIVE / native_name
        b.common.reject_symlink_ancestors(str(native_path))
        native_raw = native_path.read_bytes()
        if digest(native_raw) != gate["nativeReceiptSha256"]:
            raise ValueError("TDX native receipt hash")
    native = strict_json(native_raw)
    if native.get("nativeFixturePassed") is not True and native.get("passed") is not True:
        raise ValueError("TDX native receipt state")
    return gate


b.read_gate = read_gate

_base_detect = b.transport.detect_body_kind


def raw_policy(body, headers, expected):
    if expected is None:
        return None, RAW_POLICY
    return _base_detect(body, headers, expected)


b.transport.detect_body_kind = raw_policy


# --------------------------------------------------------------- the CC01 raw predicate


def raw_eligible(envelope: dict) -> bool:
    """The single raw admission predicate of 739 CC01 (RQ03).

    HTTP 200, a non-empty body, no error, outcome QUARANTINED, not complete, the exact
    raw quarantine reason and no unsupported Content-Encoding. Any other quarantine, a
    framing, a limit, a timeout or a redirect is not eligible.
    """
    encodings = [value.strip().lower() for key, value in envelope.get("responseHeaders", [])
                 if key.lower() == "content-encoding"]
    return (envelope.get("httpStatus") == 200 and envelope.get("bodyBytes", 0) > 0
            and not envelope.get("error") and envelope.get("outcome") == "QUARANTINED"
            and envelope.get("complete") is False
            and envelope.get("quarantineReason") == RAW_POLICY
            and all(value in ("", "identity") for value in encodings))


# ------------------------------------------------------------- the real TDX day package


def build_cod_record(code: str, seq: int, name: str) -> bytes:
    """One 150 byte code-table record: code 0:6 ASCII, seq 32:34 uint16 LE, name 40:72 GBK."""
    record = bytearray(COD_RECORD_BYTES)
    record[0:6] = code.encode("ascii")
    struct.pack_into("<H", record, 32, seq)
    encoded = name.encode("gbk")[:32]
    record[40:40 + len(encoded)] = encoded
    return bytes(record)


def build_md1_block(prev_close: float, open_: float, high: float, low: float, close: float,
                    volume: int, amount: float) -> bytes:
    """One 512 byte quote block: prev 4:12, O/H/L/C 12:44, volume 56:64, amount 72:80."""
    block = bytearray(MD1_BLOCK_BYTES)
    struct.pack_into("<d", block, 4, prev_close)
    struct.pack_into("<4d", block, 12, open_, high, low, close)
    struct.pack_into("<Q", block, 56, volume)
    struct.pack_into("<d", block, 72, amount)
    return bytes(block)


def fixture_package() -> bytes:
    """A synthetic package in the real paired layout; it is not a TDX publication."""
    markets = {
        "sh": [("600519", "贵州茅台", 1355.90, 1354.98, 1354.98, 1322.60, 1330.75, 38805, 5150000000.0),
               ("600520", "中航传媒", 12.30, 12.40, 12.55, 12.28, 12.35, 91234, 113000000.0),
               ("880001", "通达信板块指数", 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0.0)],
        "sz": [("000001", "平安银行", 11.20, 11.25, 11.31, 11.19, 11.20, 456789, 512000000.0),
               ("000002", "万科Ａ", 8.10, 8.20, 8.25, 8.05, 8.10, 123456, 100000000.0)],
        "bj": [("920000", "北交所样本", 5.60, 5.65, 5.70, 5.58, 5.62, 6543, 36000000.0)],
    }
    entries = {}
    for market, rows in markets.items():
        cod = bytearray()
        md1 = bytearray()
        for seq, row in enumerate(rows):
            code, name = row[0], row[1]
            cod += build_cod_record(code, seq, name)
            md1 += build_md1_block(*row[2:])
        entries["%s%s.cod" % (market, PACKAGE_YMD[2:])] = bytes(cod)
        entries["%s%s.md1" % (market, PACKAGE_YMD[2:])] = bytes(md1)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
    return buffer.getvalue()


class TdxFixture(OriginalFixture):
    """Serves the synthetic package through the accepted framing path."""

    def fetch(self, address, host, path, query, headers, reader_limit):
        body = fixture_package()
        self.script = {host: {
            "status": 200,
            "headers": [("Content-Type", "application/zip"), ("Content-Length", str(len(body)))],
            "bodyChunks": [body],
        }}
        return super().fetch(address, host, path, query, headers, reader_limit)


b.transport.FixtureTransport = TdxFixture


def parse_tdx_package(raw: bytes) -> dict:
    """Parse the real paired TDX package; any defect refuses the whole package (RQ01/RQ02)."""
    archive, meta = qualifier.safe_zip_open(raw, "tdx")
    names = set(archive.namelist())
    markets = {}
    total_records = 0
    total_unpriced = 0
    for market in MARKETS:
        cod_name = "%s%s.cod" % (market, PACKAGE_YMD[2:])
        md1_name = "%s%s.md1" % (market, PACKAGE_YMD[2:])
        if market == "bj" and PACKAGE_YMD < BJ_FIRST_DAY and cod_name not in names and md1_name not in names:
            continue
        if cod_name not in names or md1_name not in names:
            raise qualifier.Refusal("TDX_MARKET_FILE_MISSING", "%s/%s" % (cod_name, md1_name))
        cod = archive.read(cod_name)
        md1 = archive.read(md1_name)
        if len(cod) % COD_RECORD_BYTES or len(md1) % MD1_BLOCK_BYTES:
            raise qualifier.Refusal("TDX_LENGTH_NOT_WHOLE_BLOCK", "%s/%s" % (cod_name, md1_name))
        code_count = len(cod) // COD_RECORD_BYTES
        block_count = len(md1) // MD1_BLOCK_BYTES
        if code_count != block_count:
            raise qualifier.Refusal("TDX_CODE_BLOCK_COUNT_MISMATCH",
                                    "%s %d/%s %d" % (market, code_count, md1_name, block_count))
        records = []
        unpriced = []
        seen_codes = set()
        seen_seqs = set()
        for index in range(code_count):
            record = cod[index * COD_RECORD_BYTES:(index + 1) * COD_RECORD_BYTES]
            code = record[0:6].rstrip(b"\x00 ").decode("ascii", "replace")
            seq = struct.unpack("<H", record[32:34])[0]
            if not re.fullmatch(r"[0-9]{6}", code):
                raise qualifier.Refusal("TDX_CODE_FORMAT_INVALID", "%s %r" % (market, code))
            if code in seen_codes:
                raise qualifier.Refusal("TDX_DUPLICATE_CODE", "%s %s" % (market, code))
            if seq in seen_seqs:
                raise qualifier.Refusal("TDX_DUPLICATE_SEQUENCE", "%s %d" % (market, seq))
            seen_codes.add(code)
            seen_seqs.add(seq)
            if seq >= block_count:
                raise qualifier.Refusal("TDX_BLOCK_OUT_OF_RANGE", "%s %s seq=%d" % (market, code, seq))
            block = md1[seq * MD1_BLOCK_BYTES:(seq + 1) * MD1_BLOCK_BYTES]
            if len(block) != MD1_BLOCK_BYTES:
                raise qualifier.Refusal("TDX_BLOCK_OUT_OF_RANGE", "%s %s seq=%d" % (market, code, seq))
            prev_close = struct.unpack("<d", block[4:12])[0]
            open_, high, low, close = struct.unpack("<4d", block[12:44])
            amount = struct.unpack("<d", block[72:80])[0]
            if not all(_finite(value) for value in (prev_close, open_, high, low, close, amount)):
                raise qualifier.Refusal("TDX_NON_FINITE_VALUE", "%s %s" % (market, code))
            if close <= 0:
                if any(value != 0 for value in (open_, high, low, close)):
                    raise qualifier.Refusal("TDX_OHLC_INVALID", "%s %s" % (market, code))
                unpriced.append({"market": market, "code": code, "seq": seq,
                                 "sourceRefs": [cod_name, md1_name]})
                continue
            if (any(value <= 0 for value in (open_, high, low, close))
                    or not (low <= open_ <= high and low <= close <= high)):
                raise qualifier.Refusal("TDX_OHLC_INVALID", "%s %s" % (market, code))
            volume = struct.unpack("<Q", block[56:64])[0]
            raw_name = record[40:72].split(b"\x00")[0]
            try:
                name = raw_name.decode("gbk").strip()
            except UnicodeDecodeError:
                raise qualifier.Refusal("TDX_NAME_NOT_GBK", "%s %s" % (market, code))
            if not name:
                raise qualifier.Refusal("TDX_NAME_EMPTY", "%s %s" % (market, code))
            records.append({
                "date": PACKAGE_DATE, "market": market, "code": code, "name": name,
                "prevClose": prev_close, "open": open_, "high": high, "low": low, "close": close,
                "volume": volume, "amount": amount, "seq": seq,
                "sourceRefs": [cod_name, md1_name],
            })
        markets[market] = {
            "market": market,
            "codName": cod_name, "md1Name": md1_name,
            "codeTableRecords": code_count, "quoteBlocks": block_count,
            "pricedRecords": len(records), "unpricedInventory": unpriced,
            "records": records,
            "sourceRefs": [cod_name, md1_name],
        }
        total_records += len(records)
        total_unpriced += len(unpriced)
    return {
        "state": "TDX_PACKAGE_PARSED",
        "packageDate": PACKAGE_DATE,
        "packageYmd": PACKAGE_YMD,
        "zipEntryCount": len(meta),
        "zipEntries": meta,
        "marketCount": len(markets),
        "pricedRecordCount": total_records,
        "unpricedInventoryCount": total_unpriced,
        "unpricedIsNotAbsence": True,
        "markets": markets,
        "layoutSource": "per market pair <market><yymmdd>.cod (150 byte code table) and "
                        "<market><yymmdd>.md1 (512 byte quote blocks, seq = zero based block index)",
        "recordDateSource": "PACKAGE_LEVEL_DATE_FROM_THE_FROZEN_URL",
        "documentedMinimumPricedRows": {"sh": 10000, "sz": 3000, "bj": 50},
        "documentedMinimumUsage": "diagnostic only; never a denominator of the full market",
    }


def _finite(value: float) -> bool:
    return value == value and value not in (float("inf"), float("-inf"))


def tencent_row() -> dict:
    binding = qualifier.bind_inputs(REPO)
    root = REPO / binding["inputRoot"]
    raw = (root / "PROBE-TENCENT-RAW.body.partial").read_bytes()
    envelopes = {item["requestId"]: item for item in binding["envelopes"]}
    return qualifier.qualify_tencent(raw, envelopes["PROBE-TENCENT-RAW"])


def compare_600519(records: list, tencent_rows: list, price_tolerance: float = 0.01) -> dict:
    """Compare the raw 600519 day values with the real Tencent 2026-10-28 row (755 Q6)."""
    row = None
    for candidate in tencent_rows:
        if candidate["date"] == "2026-10-28":
            row = candidate
    if row is None:
        return {"state": "TENCENT_20261028_ROW_ABSENT"}
    matches = [record for record in records if record["code"] == "600519"]
    if not matches:
        return {"state": "TDX_600519_RECORD_ABSENT", "tencentDate": "2026-10-28"}
    record = matches[0]
    diffs = {field: record[field] - row[field] for field in ("open", "close", "high", "low")}
    price_diffs = [abs(value) for value in diffs.values()]
    volume_ratio = None
    if row["volumeRaw"] and record["volume"]:
        volume_ratio = record["volume"] / row["volumeRaw"]
    return {
        "state": "COMPARED",
        "tencentDate": "2026-10-28",
        "tdx": {field: record[field] for field in ("open", "close", "high", "low")},
        "tdxVolumeRaw": record["volume"],
        "tdxAmountRaw": record["amount"],
        "tdxPrevCloseRaw": record["prevClose"],
        "tencent": {field: row[field] for field in ("open", "close", "high", "low")},
        "tencentVolumeRaw": row["volumeRaw"],
        "priceDiff": diffs,
        "maxAbsPriceDiff": max(price_diffs) if price_diffs else None,
        "priceToleranceCny": price_tolerance,
        "withinTolerance": all(value <= price_tolerance for value in price_diffs),
        "volumeRawTdx": record["volume"],
        "volumeRawTencent": row["volumeRaw"],
        "volumeUnitTdx": "UNKNOWN",
        "volumeUnitTencent": row["volumeUnit"],
        "volumeRatioDiagnosticOnly": volume_ratio,
        "volumeUnitConsistencyClaim": "NOT_CLAIMED_SINGLE_SAMPLE",
        "performanceComputed": False,
        "marketQualificationClaim": "NOT_CLAIMED",
    }


def evaluate_body(raw: bytes, envelope: dict, mode: str) -> dict:
    """The one evidence entry: the real capture path and every negative control use it."""
    evidence = {
        "schemaVersion": "elg.route-selection.tdx-evidence.v1",
        "mode": mode,
        "requestId": envelope.get("requestId"),
        "url": envelope.get("url"),
        "httpStatus": envelope.get("httpStatus"),
        "outcome": envelope.get("outcome"),
        "complete": envelope.get("complete"),
        "quarantineReason": envelope.get("quarantineReason"),
        "error": envelope.get("error"),
        "bodyBytes": envelope.get("bodyBytes"),
        "bodySha256": envelope.get("bodySha256"),
        "tls": envelope.get("tls"),
        "resolvedAddress": envelope.get("resolvedAddress"),
        "networkActions": envelope.get("networkActions"),
        "fixtureSynthetic": mode == "fixture",
        "networkRequests": 0 if mode == "fixture" else 1,
        "formalDataAccepted": False,
        "PITAccepted": False,
        "performanceAuthorized": False,
        "productionAuthorized": False,
        "claims": {
            "unpricedEntriesAreNotAbsence": True,
            "volumeUnitProven": False,
            "marketWideQualification": "NOT_CLAIMED",
            "historicalMembership": "NOT_CLAIMED",
            "industryCrosswalk": "NOT_CLAIMED",
            "singleSampleUnitConsistency": "NOT_CLAIMED",
        },
    }
    if mode == "fixture":
        evidence["note"] = "the package body of a fixture job is synthetic; it is not a TDX publication"
    if not raw_eligible(envelope):
        evidence["state"] = "NO_USABLE_RESPONSE"
        evidence["reason"] = ("the CC01 raw admission predicate refused this response "
                              "(status, error, quarantine reason, completeness or content encoding)")
        return evidence
    try:
        parsed = parse_tdx_package(raw)
    except qualifier.Refusal as failure:
        evidence["state"] = "FORMAT_REJECTED"
        evidence["reason"] = failure.code
        evidence["detail"] = failure.detail
        evidence["comparison600519"] = {"state": "NOT_COMPARED_PACKAGE_REJECTED"}
        return evidence
    evidence["state"] = parsed["state"]
    evidence["package"] = {key: value for key, value in parsed.items() if key != "markets"}
    evidence["markets"] = {
        market: {key: value for key, value in payload.items() if key != "records"}
        for market, payload in parsed["markets"].items()
    }
    records = []
    for market in sorted(parsed["markets"]):
        records.extend(parsed["markets"][market]["records"])
    evidence["pricedRecordCount"] = parsed["pricedRecordCount"]
    evidence["unpricedInventoryCount"] = parsed["unpricedInventoryCount"]
    evidence["comparison600519"] = compare_600519(records, tencent_row()["rows"])
    return evidence


def record_research_sandbox_boundary(out: Path, mode: str) -> None:
    """Record the boundary that the generic offline research sandbox can prove."""
    status = {}
    for line in Path("/proc/self/status").read_text().splitlines():
        if line.startswith(("CapEff:", "CapBnd:", "NoNewPrivs:", "NSpid:")):
            key, value = line.split(":", 1)
            status[key] = value.strip()
    denied = False
    try:
        descriptor = os.open(__file__, os.O_WRONLY)
        os.close(descriptor)
    except OSError as error:
        denied = error.errno == 30  # EROFS
    data = {
        "mode": mode,
        "recorder": "tdx_day_probe.research_sandbox_boundary",
        "pid": os.getpid(),
        "status": status,
        "environmentKeys": sorted(os.environ),
        "sourceWriteRefused": denied,
        "mountinfo": Path("/proc/self/mountinfo").read_text(),
        "cgroup": Path("/proc/self/cgroup").read_text(),
        "networkNamespace": os.readlink("/proc/self/ns/net"),
        "userNamespace": os.readlink("/proc/self/ns/user"),
        "caBundlePresent": os.path.isfile("/etc/ssl/certs/ca-certificates.crt"),
        "caBundleNote": "the generic offline research sandbox does not mount the CA bundle; "
                        "the accepted collector records its own boundary only in the dedicated "
                        "launcher, whose namespace evidence is unchanged from C0",
        "dedicatedLauncherNativeBoundary": "elg-phase33-tdx-route-fixture-20261113/"
                                           "batch/capture/native-boundary.json (C0, unchanged)",
        "networkRequests": 0,
    }
    (out / "native-boundary.json").write_bytes(canonical_bytes(data))
    if not (os.getpid() == 1 and status.get("CapEff") == "0000000000000000"
            and status.get("CapBnd") == "0000000000000000" and status.get("NoNewPrivs") == "1"
            and denied):
        raise ValueError("research sandbox boundary failed: " + json.dumps(status))


def build_evidence(summary: dict, out: Path, mode: str) -> dict:
    envelope = summary["envelopes"][0]
    body_path = out / Path(envelope["bodyPath"]).name
    raw = body_path.read_bytes()
    evidence = evaluate_body(raw, envelope, mode)
    evidence["attempts"] = summary.get("attempts")
    return evidence


# ------------------------------------------------------------------ targeted controls


def _zip_of(entries: dict) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
    return buffer.getvalue()


def _package_entries() -> dict:
    markets = {
        "sh": [("600519", "贵州茅台", 1355.90, 1354.98, 1354.98, 1322.60, 1330.75, 38805, 5150000000.0),
               ("880001", "通达信板块指数", 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0.0)],
        "sz": [("000001", "平安银行", 11.20, 11.25, 11.31, 11.19, 11.20, 456789, 512000000.0)],
    }
    entries = {}
    for market, rows in markets.items():
        cod = bytearray()
        md1 = bytearray()
        for seq, row in enumerate(rows):
            cod += build_cod_record(row[0], seq, row[1])
            md1 += build_md1_block(*row[2:])
        entries["%s%s.cod" % (market, PACKAGE_YMD[2:])] = bytes(cod)
        entries["%s%s.md1" % (market, PACKAGE_YMD[2:])] = bytes(md1)
    return entries


def _mutated_package(mutate) -> bytes:
    entries = _package_entries()
    mutate(entries)
    return _zip_of(entries)


def _good_envelope() -> dict:
    return {
        "requestId": REQUEST_ID, "url": TDX_URL, "httpStatus": 200, "bodyBytes": 1,
        "outcome": "QUARANTINED", "complete": False, "quarantineReason": RAW_POLICY,
        "error": None, "responseHeaders": [["Content-Type", "application/zip"]],
        "tls": {"protocol": "FIXTURE"}, "resolvedAddress": "93.184.216.34",
        "networkActions": "RESOLVER_CALLED;CONNECT_CALLED",
    }


def _gate_simulation(mode: str) -> str:
    """Build a scratch gate tree and return the read_gate outcome (764 RQ07).

    The real checkpoint, the real gate and the network are never touched.
    """
    import shutil
    global REPO
    sim = Path("/work/gate-sim-r1")
    if sim.exists():
        shutil.rmtree(sim, ignore_errors=True)
    (sim / DOC_RELATIVE).mkdir(parents=True)
    for name in (PLAN_FILE_NAME, "CURRENT_STAGE_CHECKPOINT.md"):
        shutil.copyfile(REPO / DOC_RELATIVE / name, sim / DOC_RELATIVE / name)
    closure = b.closure()
    plan, _, plan_sha = current_plan()
    receipt = {"schemaVersion": "elg.route-selection.tdx-engineering-receipt.v1", "passed": True,
               "nativeFixturePassed": True, "sourceClosure": closure,
               "sourceClosureSha256": digest(canonical_bytes(closure)), "planSha256": plan_sha,
               "checks": {}, "formalDataAccepted": False, "performanceAuthorized": False,
               "productionAuthorized": False}
    receipt_raw = canonical_bytes(receipt)
    (sim / DOC_RELATIVE / "760_TDX_DAY_PROBE_ENGINEERING_RECEIPT.json").write_bytes(receipt_raw)
    native_raw = canonical_bytes({"schemaVersion": "elg.route-selection.tdx-native-receipt.v1",
                                  "nativeFixturePassed": True, "passed": True, "sourceClosure": closure})
    (sim / DOC_RELATIVE / "760_TDX_DAY_PROBE_NATIVE_RECEIPT.json").write_bytes(native_raw)
    if mode == "valid_separate":
        native_digest = digest(native_raw)
    elif mode == "same_file":
        native_digest = digest(receipt_raw)
    else:
        native_digest = "0" * 64
    gate = {"schemaVersion": "elg.phase33.source-batch-live.v1", "batchId": plan["batchId"],
            "owner": "Codex", "mode": "FIXED_SOURCE_BATCH", "jobId": plan["liveJob"],
            "planSha256": plan_sha, "sourceClosure": closure,
            "sourceClosureSha256": digest(canonical_bytes(closure)),
            "engineeringReceiptSha256": digest(receipt_raw), "nativeReceiptSha256": native_digest,
            "requestIds": [REQUEST_ID], "limits": plan["limits"], "formalDataAccepted": False,
            "performanceAuthorized": False, "productionAuthorized": False}
    gate_raw = canonical_bytes(gate)
    (sim / DOC_RELATIVE / "760_TDX_DAY_PROBE_LIVE_GATE.json").write_bytes(gate_raw)
    text = (REPO / CHECKPOINT_RELATIVE).read_text()
    text = text.replace("- routeSelectionTdxReceipt: `none`",
                        "- routeSelectionTdxReceipt: `760_TDX_DAY_PROBE_LIVE_GATE.json`")
    text = text.replace("- routeSelectionTdxReceiptSha256: `none`",
                        "- routeSelectionTdxReceiptSha256: `%s`" % digest(gate_raw))
    (sim / DOC_RELATIVE / "CURRENT_STAGE_CHECKPOINT.md").write_text(text)
    original = REPO
    REPO = sim
    try:
        read_gate(plan)
        return "accepted"
    except ValueError as failure:
        return str(failure)
    finally:
        REPO = original


def targeted_checks(evidence_dir=None) -> dict:
    """Positive and negative controls of the R1 boundaries (764 RQ01..RQ07)."""
    checks = {}

    def refuses(code: str, function, *arguments) -> bool:
        try:
            function(*arguments)
        except qualifier.Refusal as failure:
            return failure.code == code
        return False

    # --- RQ01 the real paired layout -----------------------------------------
    package = parse_tdx_package(fixture_package())
    checks["positive_package_paired_layout"] = package["state"] == "TDX_PACKAGE_PARSED"
    checks["positive_package_markets"] = set(package["markets"]) == {"sh", "sz", "bj"}
    checks["positive_package_file_names"] = package["markets"]["sh"]["codName"] == "sh261028.cod" \
        and package["markets"]["sh"]["md1Name"] == "sh261028.md1"
    checks["positive_package_counts"] = package["markets"]["sh"]["codeTableRecords"] == \
        package["markets"]["sh"]["quoteBlocks"]
    checks["positive_package_priced_records"] = package["pricedRecordCount"] == 5
    checks["positive_package_unpriced_inventory"] = package["unpricedInventoryCount"] == 1
    sh_records = package["markets"]["sh"]["records"]
    checks["positive_package_values"] = abs(sh_records[0]["close"] - 1330.75) < 1e-9 \
        and abs(sh_records[0]["volume"] - 38805) < 1e-9
    checks["positive_package_name_gbk"] = sh_records[0]["name"] == "贵州茅台"
    checks["positive_package_source_refs"] = sh_records[0]["sourceRefs"] == ["sh261028.cod", "sh261028.md1"]
    checks["positive_package_date"] = sh_records[0]["date"] == "2026-10-28"

    # --- RQ02 defects must block the package and the evidence -----------------
    def mutate_truncate_cod(entries):
        entries["sh261028.cod"] = entries["sh261028.cod"][:-10]
    def mutate_drop_block(entries):
        entries["sh261028.md1"] = entries["sh261028.md1"][:-100]
    def mutate_count_mismatch(entries):
        entries["sh261028.md1"] = entries["sh261028.md1"] + build_md1_block(1, 1, 1, 1, 1, 1, 1.0)
    def mutate_seq_out_of_range(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        struct.pack_into("<H", record, 32, 99)
        entries["sh261028.cod"] = bytes(record) + entries["sh261028.cod"][150:]
    def mutate_duplicate_code(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        struct.pack_into("<H", record, 32, 1)
        entries["sh261028.cod"] = entries["sh261028.cod"] + bytes(record)
        entries["sh261028.md1"] = entries["sh261028.md1"] + build_md1_block(1, 1, 1, 1, 1, 1, 1.0)
    def mutate_duplicate_seq(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        record[0:6] = b"000002"
        entries["sh261028.cod"] = entries["sh261028.cod"] + bytes(record)
        entries["sh261028.md1"] = entries["sh261028.md1"] + build_md1_block(1, 1, 1, 1, 1, 1, 1.0)
    def mutate_bad_code(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        record[0:6] = b"60A519"
        entries["sh261028.cod"] = bytes(record) + entries["sh261028.cod"][150:]
    def mutate_nan(entries):
        block = bytearray(entries["sh261028.md1"][:512])
        struct.pack_into("<d", block, 12, float("nan"))
        entries["sh261028.md1"] = bytes(block) + entries["sh261028.md1"][512:]
    def mutate_bad_ohlc(entries):
        block = bytearray(entries["sh261028.md1"][:512])
        struct.pack_into("<d", block, 12, 999999.0)
        entries["sh261028.md1"] = bytes(block) + entries["sh261028.md1"][512:]
    def mutate_bad_gbk(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        record[40:42] = b"\xff\xfe"
        entries["sh261028.cod"] = bytes(record) + entries["sh261028.cod"][150:]
    def mutate_empty_name(entries):
        record = bytearray(entries["sh261028.cod"][:150])
        record[40:72] = b"\x00" * 32
        entries["sh261028.cod"] = bytes(record) + entries["sh261028.cod"][150:]
    def mutate_missing_market(entries):
        del entries["sz261028.cod"]

    for label, code, mutate in [
        ("truncated_code_table", "TDX_LENGTH_NOT_WHOLE_BLOCK", mutate_truncate_cod),
        ("truncated_block_file", "TDX_LENGTH_NOT_WHOLE_BLOCK", mutate_drop_block),
        ("count_mismatch", "TDX_CODE_BLOCK_COUNT_MISMATCH", mutate_count_mismatch),
        ("seq_out_of_range", "TDX_BLOCK_OUT_OF_RANGE", mutate_seq_out_of_range),
        ("duplicate_code", "TDX_DUPLICATE_CODE", mutate_duplicate_code),
        ("duplicate_seq", "TDX_DUPLICATE_SEQUENCE", mutate_duplicate_seq),
        ("invalid_code", "TDX_CODE_FORMAT_INVALID", mutate_bad_code),
        ("non_finite", "TDX_NON_FINITE_VALUE", mutate_nan),
        ("bad_ohlc", "TDX_OHLC_INVALID", mutate_bad_ohlc),
        ("name_not_gbk", "TDX_NAME_NOT_GBK", mutate_bad_gbk),
        ("empty_name", "TDX_NAME_EMPTY", mutate_empty_name),
        ("missing_market_file", "TDX_MARKET_FILE_MISSING", mutate_missing_market),
    ]:
        body = _mutated_package(mutate)
        checks["deny_package_" + label] = refuses(code, parse_tdx_package, body)
        if not checks["deny_package_" + label]:
            try:
                parse_tdx_package(body)
            except qualifier.Refusal as failure:
                checks["deny_package_" + label + "_observed"] = failure.code
        evidence = evaluate_body(body, _good_envelope(), "fixture")
        checks["deny_evidence_" + label] = (evidence["state"] == "FORMAT_REJECTED"
                                             and evidence.get("reason") == code
                                             and evidence["comparison600519"]["state"] == "NOT_COMPARED_PACKAGE_REJECTED")

    # --- RQ03 the CC01 predicate ---------------------------------------------
    good = _good_envelope()
    checks["positive_raw_eligible"] = raw_eligible(good) is True
    for label, patch in [
        ("http_status", {"httpStatus": 302}),
        ("http_error", {"error": "FRAMING: body exceeds limit"}),
        ("empty_body", {"bodyBytes": 0}),
        ("other_quarantine", {"quarantineReason": "the body exceeded the remaining limit"}),
        ("complete_body", {"complete": True}),
        ("not_quarantined", {"outcome": "RESPONSE_CAPTURED"}),
        ("content_encoding", {"responseHeaders": [["Content-Encoding", "gzip"]]}),
    ]:
        envelope = dict(good)
        envelope.update(patch)
        checks["deny_raw_eligible_" + label] = raw_eligible(envelope) is False
        evidence = evaluate_body(fixture_package(), envelope, "fixture")
        checks["deny_evidence_" + label] = evidence["state"] == "NO_USABLE_RESPONSE"

    # --- RQ06 the fresh process readback recomputes and refuses a tamper -----
    if evidence_dir is not None and (evidence_dir / "szse-row-evidence.jsonl").is_file():
        checks["positive_readback_recompute"] = qualifier.readback_recomputes(evidence_dir)
        checks["deny_readback_tampered_evidence"] = qualifier.readback_refuses_tamper(evidence_dir)

    # --- RQ07 the gate binds physical receipt files --------------------------
    checks["deny_missing_gate"] = refuses_value("NO_TDX_LIVE_GATE", read_gate,
                                                strict_json((REPO / PLAN_RELATIVE).read_bytes()))
    checks["positive_gate_separate_native_receipt"] = _gate_simulation("valid_separate") == "accepted"
    checks["positive_gate_same_physical_receipt"] = _gate_simulation("same_file") == "accepted"
    checks["deny_gate_native_digest_not_a_file"] = "TDX native receipt hash" in _gate_simulation("wrong_native")

    return checks


def refuses_value(code: str, function, *arguments) -> bool:
    try:
        function(*arguments)
    except ValueError as failure:
        return code in str(failure)
    return False


# ---------------------------------------------------------------------------------- main


def main() -> int:
    args = {}
    for argument in sys.argv[1:]:
        if not argument.startswith("--") or "=" not in argument:
            raise ValueError("argument shape")
        key, value = argument[2:].split("=", 1)
        if key in args:
            raise ValueError("duplicate argument")
        args[key] = value
    mode = args.get("mode")
    out = Path(args.get("out", ""))
    if not str(out).startswith("/work/"):
        raise ValueError("native output required")
    if mode == "verify" and {"mode", "out"} <= set(args) <= {"mode", "out", "evidence"}:
        evidence_dir = Path(args["evidence"]) if "evidence" in args else None
        checks = targeted_checks(evidence_dir)
        payload = {
            "schemaVersion": "elg.route-selection.tdx-targeted-checks.v1",
            "passed": all(checks.values()),
            "checks": checks,
            "failed": sorted(key for key, value in checks.items() if not value),
            "sourceClosure": b.closure(),
            "planSha256": PLAN_SHA256,
            "networkRequests": 0,
            "formalDataAccepted": False,
        }
        out.mkdir(parents=True, exist_ok=True)
        (out / "tdx-targeted-checks.json").write_bytes(canonical_bytes(payload))
        print(json.dumps({"passed": payload["passed"], "checks": len(checks),
                          "failed": payload["failed"]}, ensure_ascii=False))
        return 0 if payload["passed"] else 3
    if mode == "readback" and set(args) <= {"mode", "out", "expected", "evidence"} \
            and {"mode", "out", "expected"} <= set(args):
        if os.environ.get("FAMS_PHASE33_SANDBOX") not in ("fixture", "live"):
            raise ValueError("isolated readback required")
        expected = args["expected"]
        if expected not in ("fixture", "live"):
            raise ValueError("readback profile")
        b.readback(out, expected)
        evidence = build_evidence(strict_json((out / "summary.json").read_bytes()), out, expected)
        persisted = (out / "tdx-evidence.json").read_bytes()
        if canonical_bytes(evidence) != persisted:
            raise ValueError("derived TDX evidence does not match the recomputation")
        if "evidence" in args:
            qualifier.readback_recomputes(Path(args["evidence"]))
        print(json.dumps({"readback": True, "state": evidence["state"]}, ensure_ascii=False))
        return 0
    if not {"mode", "job", "out"} <= set(args) <= {"mode", "job", "out", "evidence"} \
            or mode not in ("fixture", "live"):
        raise ValueError("fixed capture arguments")
    if str(out) != OUTPUT_ROOT:
        raise ValueError("fixed output root")
    plan, _, _ = current_plan()
    if args["job"] != plan["fixtureJob" if mode == "fixture" else "liveJob"]:
        raise ValueError("fixed job")
    # The accepted collector records its own native boundary only when the dedicated
    # launcher mounts the CA bundle. The generic offline research sandbox does not
    # mount it, so there the capture runs without that recorder and this component
    # records the boundary it can actually prove (764 R1 arrangement).
    dedicated = os.path.isfile("/etc/ssl/certs/ca-certificates.crt")
    if dedicated:
        summary = b.capture(plan, mode, out)
    else:
        summary = b.capture(plan, mode, out, native=False)
        record_research_sandbox_boundary(out, mode)
    evidence = build_evidence(summary, out, mode)
    (out / "tdx-evidence.json").write_bytes(canonical_bytes(evidence))
    readback_command = [sys.executable, "-B", str(Path(__file__).resolve()),
                        "--mode=readback", "--out=" + str(out), "--expected=" + mode]
    if "evidence" in args:
        readback_command.append("--evidence=" + args["evidence"])
    process = subprocess.run(readback_command, capture_output=True, text=True, timeout=25)
    (out / "readback.stdout").write_text(process.stdout)
    (out / "readback.stderr").write_text(process.stderr)
    if process.returncode != 0:
        raise ValueError("fresh process readback failed: " + process.stderr.strip()[:200])
    print(json.dumps({"state": evidence["state"], "httpStatus": evidence.get("httpStatus"),
                      "pricedRecords": evidence.get("pricedRecordCount"),
                      "unpricedInventory": evidence.get("unpricedInventoryCount")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, AssertionError, RuntimeError, OSError, KeyError, TypeError,
            qualifier.Refusal, zipfile.BadZipFile) as failure:
        print("TDX_PROBE_REFUSED:" + str(failure), file=sys.stderr)
        sys.exit(2)
