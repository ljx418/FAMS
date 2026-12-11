#!/usr/bin/env python3
"""FREE-MINIMAL-DATA-20261113 C0: the readback and the qualification of a capture.

This module never trusts a summary. It re-reads every persisted original, re-decodes
it with the accepted immutable wire codec, re-parses the field descriptor and the
cells, recomputes every derived value and every capability and then compares its own
result with what the capture wrote. A difference is a refusal.

It also re-verifies the frozen inputs that this stage reuses read-only: the window
document, the Tencent two day probe and the TDX day package. The TDX package is only
read for the eight fixed codes; the package as a whole is never upgraded, the volume
unit is never guessed and the market wide roster is never turned into a symbol fact.

  --mode=readback --out=/work/free-minimal-capture --expected=fixture|live

No business database, no service, no lock, no strategy and no economic calculation is
touched here. The output is a fact package or an explicit gap list.
"""
from __future__ import annotations

import datetime
import hashlib
import importlib.util
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
DOC = Path("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux")

PLAN_NAME = "780_FREE_MINIMAL_DATA_EXACT_PLAN.json"
PLAN_SHA = "9c3ffc91e673c65806f4ee80d25a480883a16a5d88cb214e6db40f03abf6fab5"
CONTRACT_NAME = "779_FREE_MINIMAL_DATA_FROZEN_CONTRACT.md"
CONTRACT_SHA = "6ff4f54d96d27b3b4edde414f3b1c61e123738dbe4c92008dba66387a4095bf6"
WIRE_RELATIVE = ("backend/scripts/research/equity-leader-grid-backtest/risk-frontier/"
                  "elg-d1-acquisition-wire.py")
WIRE_SHA = "4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630"
CAPTURE_RELATIVE = ("backend/scripts/research/equity-leader-grid-backtest/risk-frontier/"
                     "formal-source-v1/free_minimal_capture.py")
QUALIFIER_RELATIVE = ("backend/scripts/research/equity-leader-grid-backtest/risk-frontier/"
                       "formal-source-v1/free_minimal_qualifier.py")
LAUNCHER_RELATIVE = "scripts/research-free-minimal-baostock-sandbox.sh"
OWN_RELATIVES = (CAPTURE_RELATIVE, QUALIFIER_RELATIVE, LAUNCHER_RELATIVE)

FIXTURE_JOB = "elg-free-minimal-fixture-20261113"
LIVE_JOB = "elg-free-minimal-live-20261113"
R1_FIXTURE_JOB = "elg-free-minimal-fixture-r1-20261113"
SELFTEST_JOB = "elg-free-minimal-selftest-20261113"
R1_SELFTEST_JOB = "elg-free-minimal-selftest-r1-20261113"
#: The explicit set of job names that this stage may use.
CODEX_FIXTURE_JOB = "elg-free-minimal-fixture-codex-final-20261113"
CODEX_SELFTEST_JOB = "elg-free-minimal-selftest-codex-final-20261113"
ALLOWED_JOBS = (FIXTURE_JOB, R1_FIXTURE_JOB, SELFTEST_JOB, R1_SELFTEST_JOB, CODEX_FIXTURE_JOB, CODEX_SELFTEST_JOB, LIVE_JOB)
#: The minimal scenario of the frozen plan: one symbol, two sessions, one event.
MINIMAL_SCENARIO_IDS = ("LOGIN", "CALENDAR", "BASIC-sh.600000", "RAW-sh.600000",
                        "FACTORS-sh.600000", "DIVIDENDS-sh.600000", "LOGOUT")

DIVIDEND_FIELD_PROFILE = (
    "code", "dividPreNoticeDate", "dividAgmPumDate", "dividPlanAnnounceDate",
    "dividPlanDate", "dividRegistDate", "dividOperateDate", "dividPayDate",
    "dividStockMarketDate", "dividCashPsBeforeTax", "dividCashPsAfterTax",
    "dividStocksPs", "dividCashStock", "dividReserveToStockPs",
)
HISTORY_FIELD_PROFILE = (
    "date", "code", "open", "high", "low", "close", "preclose", "volume", "amount",
    "adjustflag", "turn", "tradestatus", "pctChg", "isST",
)
BASIC_FIELD_PROFILE = ("code", "code_name", "ipoDate", "outDate", "type", "status")
FACTOR_FIELD_PROFILE = ("code", "dividOperateDate", "foreAdjustFactor",
                        "backAdjustFactor", "adjustFactor")
CALENDAR_FIELD_PROFILE = ("calendar_date", "is_trading_day")

#: The index of the field descriptor segment of every method of the frozen protocol.
FIELDS_INDEX = {"query_trade_dates": 9, "query_stock_basic": 9,
                "query_history_k_data_plus": 8, "query_adjust_factor": 10,
                "query_dividend_data": 10}
#: The index of the echoed request arguments of every method.
ECHO_INDEX = {"query_trade_dates": {7: "start_date", 8: "end_date"},
              "query_stock_basic": {7: "code"},
              "query_history_k_data_plus": {7: "code", 9: "start_date", 10: "end_date",
                                            11: "frequency", 12: "adjustflag"},
              "query_adjust_factor": {7: "code", 8: "start_date", 9: "end_date"},
              "query_dividend_data": {7: "code", 8: "period", 9: "period_type"}}

#: The limits that the provider itself does not state. They are facts about the
#: provider, not about this stage, and they are never guessed away.
KNOWN_LIMITS = [
    "VOLUME_UNIT_NOT_STATED_BY_PROVIDER_RESPONSE",
    "HISTORICAL_AVAILABLE_AT_UNKNOWN",
    "RIGHTS_SUBSCRIPTION_AND_PAYMENT_COMPLETENESS_UNKNOWN",
    "ACCOUNT_CASH_RECEIPT_UNKNOWN",
    "FIFO_HOLDING_PERIOD_TAX_APPLICABILITY_UNKNOWN",
    "DAILY_BAR_CARRIES_NO_INTRABAR_ORDER",
    "TRANSPORT_NOT_AUTHENTICATED_NO_TLS",
    "COMPRESSED_FRAME_CRC_IS_AN_OPAQUE_PROVIDER_TRAILER",
    "DIVIDEND_YEAR_TYPE_OPERATE_IS_THE_EX_DIVIDEND_YEAR",
    "DIVIDEND_PAY_DATE_IS_NOT_AN_ACCOUNT_RECEIPT",
    "DIVIDEND_AFTER_TAX_COLUMN_IS_NOT_FIFO_TAX_EVIDENCE",
    "ADJUST_FACTOR_IS_NOT_A_CASH_OR_RIGHTS_EVENT_LEDGER",
    "EMPTY_DIVIDEND_OR_FACTOR_TABLE_IS_NOT_ABSENCE_EVIDENCE",
    "CURRENT_STATUS_IS_NOT_BACKFILLED_INTO_HISTORY",
]


class Refusal(Exception):
    """The readback does not reproduce the capture. Nothing is accepted."""


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False, allow_nan=False).encode("utf-8")


def strict_json(raw: bytes):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise Refusal("duplicate JSON key")
            result[key] = value
        return result

    def constant(_):
        raise Refusal("non standard JSON constant")

    return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)


def strip_json_whitespace_outside_strings(text: str) -> str:
    out = []
    in_string = False
    escaped = False
    for char in text:
        if in_string:
            out.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
            out.append(char)
            continue
        if char in " \t\r\n":
            continue
        out.append(char)
    return "".join(out)


def read_doc(name: str, sha: str | None = None, limit: int = 16 * 1024 * 1024):
    path = REPO / DOC / name
    if not isinstance(name, str) or Path(name).is_absolute() or ".." in Path(name).parts:
        raise Refusal("metadata path")
    if any(part.is_symlink() for part in [path, *path.parents]):
        raise Refusal("metadata symlink")
    if path.stat().st_size > limit:
        raise Refusal("metadata bytes cap")
    raw = path.read_bytes()
    if sha is not None and digest(raw) != sha:
        raise Refusal("metadata physical hash")
    return raw


def load_plan() -> dict:
    plan = strict_json(read_doc(PLAN_NAME, PLAN_SHA))
    if plan.get("contractSha256") != CONTRACT_SHA:
        raise Refusal("the plan contract binding")
    if plan.get("fixtureJob") != FIXTURE_JOB or plan.get("liveJob") != LIVE_JOB:
        raise Refusal("the plan job binding")
    return plan


def load_wire():
    path = REPO / WIRE_RELATIVE
    raw = path.read_bytes()
    if digest(raw) != WIRE_SHA:
        raise Refusal("accepted wire codec drift")
    spec = importlib.util.spec_from_file_location("elg_accepted_wire", str(path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def source_closure() -> list:
    entries = []
    for relative in sorted([WIRE_RELATIVE] + list(OWN_RELATIVES)):
        path = REPO / relative
        if not path.is_file() or path.is_symlink():
            raise Refusal("source closure member missing: " + relative)
        raw = path.read_bytes()
        entries.append({"path": relative, "bytes": len(raw), "sha256": digest(raw)})
    return entries


def closure_sha(closure) -> str:
    return digest(canonical(closure))


# --------------------------------------------------------------- the independent parse


def normalize_field_text(raw_text: str) -> dict:
    tokens = raw_text.split(",")
    names = []
    for token in tokens:
        name = token.strip(" \t")
        if not name:
            raise Refusal("empty field label")
        names.append(name)
    return {"rawFieldText": raw_text, "rawTokens": tokens, "fieldNames": names}


def parse_rows(data_text: str) -> list:
    text = data_text.strip()
    if not text:
        return []
    try:
        document = strict_json(text.encode("utf-8"))
    except Refusal:
        document = strict_json(strip_json_whitespace_outside_strings(text).encode("utf-8"))
    if not isinstance(document, dict) or set(document) != {"record"}:
        raise Refusal("data segment shape")
    rows = document["record"]
    if not isinstance(rows, list):
        raise Refusal("data record shape")
    for row in rows:
        if not isinstance(row, list) or any(not isinstance(cell, str) for cell in row):
            raise Refusal("data cell shape")
    return rows


def decode_frame(raw: bytes, wire) -> dict:
    try:
        frame = wire.decode_response(raw, "STRICT")
        return {"frame": frame, "responseProfile": "STRICT",
                "checksumAssurance": frame.checksum_assurance}
    except Exception as strict_error:
        try:
            frame = wire.decode_response(raw, "FULL_POOL_DIAGNOSTIC_V1_4")
        except Exception as diagnostic_error:
            raise Refusal("frame refused: STRICT=" + str(strict_error)
                          + " DIAGNOSTIC=" + str(diagnostic_error))
        if frame.checksum_assurance != "OPAQUE_PROVIDER_TRAILER_UNVERIFIED":
            raise Refusal("the diagnostic profile may only carry the opaque trailer")
        return {"frame": frame, "responseProfile": "FULL_POOL_DIAGNOSTIC_V1_4",
                "checksumAssurance": frame.checksum_assurance}


def reparse(method: str, response_type: str, raw: bytes, wire) -> dict:
    """Re-decode and re-parse one response original."""
    decoded = decode_frame(raw, wire)
    frame = decoded["frame"]
    if frame.message_type != response_type:
        raise Refusal("the response type does not answer the request")
    segments = frame.body.split("\x01")
    if len(segments) < 4:
        raise Refusal("response body too short")
    if segments[0] != "0":
        raise Refusal("the provider reported an error")
    if segments[2:4] != [method, "anonymous"]:
        raise Refusal("provider method/user identity")
    out = {"responseProfile": decoded["responseProfile"],
           "checksumAssurance": decoded["checksumAssurance"],
           "errorCode": segments[0], "errorMsg": segments[1],
           "providerMethod": segments[2], "providerUserId": segments[3],
           "rowCount": None, "rawFieldText": None, "rawTokens": None,
           "fieldNames": None, "cellsSha256": None, "echo": None}
    if method in ("login", "logout"):
        out["rowCount"] = 0
        out["cellsSha256"] = digest(canonical([]))
        return out
    if len(segments) < 7:
        raise Refusal("response body lacks the data segment")
    if segments[4:6] != ["1", "10000"]:
        raise Refusal("provider page/per-page identity")
    index = FIELDS_INDEX[method]
    if len(segments) <= index:
        raise Refusal("response body lacks the field descriptor")
    out.update(normalize_field_text(segments[index]))
    profile = {"query_trade_dates": CALENDAR_FIELD_PROFILE, "query_stock_basic": BASIC_FIELD_PROFILE, "query_history_k_data_plus": HISTORY_FIELD_PROFILE, "query_adjust_factor": FACTOR_FIELD_PROFILE, "query_dividend_data": DIVIDEND_FIELD_PROFILE}[method]
    if tuple(out["fieldNames"]) != profile:
        raise Refusal("provider field profile")
    rows = parse_rows(segments[6])
    if len(rows) > 10000 or any(len(row) != len(profile) for row in rows):
        raise Refusal("provider page size/row width")
    out["rowCount"] = len(rows)
    out["cellsSha256"] = digest(canonical(rows))
    out["echo"] = {name: segments[position]
                   for position, name in ECHO_INDEX[method].items()
                   if position < len(segments)}
    out["rows"] = rows
    return out


# ------------------------------------------------------------------ the price window


def parse_provider_date(text):
    """The real date format of the provider: an ISO YYYY-MM-DD or a plain YYYYMMDD.

    The original text is never rewritten; the caller keeps it.
    """
    value = (text or "").strip()
    if re.fullmatch(r"\d{8}", value):
        digits = value
    elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        digits = value.replace("-", "")
    else:
        return None
    try:
        return datetime.date(int(digits[0:4]), int(digits[4:6]), int(digits[6:8]))
    except ValueError:
        return None


def to_float(text: str):
    try:
        value = float(text)
    except (TypeError, ValueError):
        return None
    if value != value or value in (float("inf"), float("-inf")):
        return None
    return value


def check_history_rows(rows: list, symbol: str, expected_dates: list) -> dict:
    """Every defect that keeps a symbol from having a complete price window."""
    gaps = []
    dates = []
    for row in rows:
        if len(row) != len(HISTORY_FIELD_PROFILE):
            gaps.append("ROW_WIDTH_DOES_NOT_MATCH_THE_FIELD_PROFILE")
            continue
        record = dict(zip(HISTORY_FIELD_PROFILE, row))
        date = record["date"]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            gaps.append("DATE_FORMAT_INVALID")
            continue
        dates.append(date)
        if record["code"] != symbol:
            gaps.append("ROW_CODE_DOES_NOT_MATCH_THE_REQUESTED_SYMBOL")
        if record["adjustflag"] != "3":
            gaps.append("ADJUSTFLAG_IS_NOT_THE_RAW_3_PROFILE")
        if record["tradestatus"] not in ("0", "1"):
            gaps.append("TRADESTATUS_IS_NOT_A_LEGAL_VALUE")
        if record["isST"] not in ("0", "1"):
            gaps.append("IS_ST_IS_NOT_A_LEGAL_VALUE")
        numbers = {}
        for name in ("open", "high", "low", "close", "preclose", "volume", "amount",
                     "turn", "pctChg"):
            value = to_float(record[name])
            if value is None:
                gaps.append("A_NUMERIC_CELL_IS_NAN_OR_NOT_A_NUMBER")
                continue
            numbers[name] = value
        if len(numbers) == 9:
            for name in ("open", "high", "low", "close"):
                if numbers[name] <= 0:
                    gaps.append("A_PRICE_IS_NOT_POSITIVE")
            if not (numbers["low"] <= numbers["open"] <= numbers["high"]):
                gaps.append("OHLC_ORDER_IS_ILLEGAL")
            if not (numbers["low"] <= numbers["close"] <= numbers["high"]):
                gaps.append("OHLC_ORDER_IS_ILLEGAL")
            if numbers["volume"] < 0:
                gaps.append("VOLUME_IS_NEGATIVE")
            if numbers["amount"] < 0:
                gaps.append("AMOUNT_IS_NEGATIVE")
    duplicates = sorted({date for date in dates if dates.count(date) > 1})
    expected = list(expected_dates)
    missing = sorted(set(expected) - set(dates))
    unexpected = sorted(set(dates) - set(expected))
    if duplicates:
        gaps.append("A_DATE_APPEARS_TWICE")
    if missing:
        gaps.append("MISSING_SESSIONS:" + ",".join(missing[:8])
                    + ("..." if len(missing) > 8 else ""))
    if unexpected:
        gaps.append("DATES_OUTSIDE_THE_WINDOW:" + ",".join(unexpected[:8])
                    + ("..." if len(unexpected) > 8 else ""))
    return {"rowCount": len(rows), "dateCount": len(dates),
            "duplicateDates": duplicates, "missingDates": missing,
            "unexpectedDates": unexpected, "gaps": sorted(set(gaps))}


def source_date(text: str):
    try:
        if re.fullmatch("[0-9]{8}", text):
            return datetime.datetime.strptime(text, "%Y%m%d").date().isoformat()
        if re.fullmatch("[0-9]{4}-[0-9]{2}-[0-9]{2}", text):
            return datetime.date.fromisoformat(text).isoformat()
    except (ValueError, TypeError):
        pass
    return None


def check_basic_rows(rows: list, symbol: str, signal_start: str,
                     execution_date: str = "2026-10-28") -> dict:
    gaps = []; unknowns = []
    facts = {"ipoDate": None, "outDate": None, "type": None, "status": None,
             "codeName": None, "outDateKnown": False, "delistingStatusProven": False}
    if len(rows) != 1 or len(rows[0]) != len(BASIC_FIELD_PROFILE):
        return {"facts": facts, "gaps": ["BASIC_SINGLE_ROW_OR_WIDTH_INVALID"], "unknowns": []}
    r = dict(zip(BASIC_FIELD_PROFILE, rows[0]))
    facts.update(ipoDate=r["ipoDate"], outDate=r["outDate"], type=r["type"],
                 status=r["status"], codeName=r["code_name"], sourceFields=r)
    if r["code"] != symbol:
        gaps.append("THE_BASIC_CODE_DOES_NOT_MATCH_THE_REQUESTED_SYMBOL")
    if r["type"] != "1" or r["status"] not in ("0", "1"):
        gaps.append("BASIC_TYPE_OR_STATUS_INVALID")
    ipo = source_date(r["ipoDate"]); out = source_date(r["outDate"])
    facts.update(ipoDateNormalized=ipo, outDateNormalized=out)
    if ipo is None or ipo > signal_start:
        gaps.append("THE_LISTING_DATE_DOES_NOT_COVER_THE_WINDOW")
    if not r["outDate"]:
        gaps.append("DELISTING_BOUNDARY_UNKNOWN_NOT_INFERRED_FROM_EMPTY_VALUE")
        unknowns.append("DELISTING_DATE_IS_EMPTY_AND_IS_NOT_READ_AS_NOT_DELISTED")
    elif out is None:
        gaps.append("OUT_DATE_INVALID")
    else:
        facts["outDateKnown"] = True; facts["delistingStatusProven"] = True
        if out <= execution_date or (ipo is not None and out <= ipo):
            gaps.append("THE_OUT_DATE_DOES_NOT_COVER_THE_FULL_WINDOW")
    unknowns.append("THE_CURRENT_STATUS_IS_NOT_BACKFILLED_INTO_THE_WINDOW")
    return {"facts": facts, "gaps": sorted(set(gaps)), "unknowns": unknowns}


def check_corporate_actions(dividend_rows: list, factor_rows: list, symbol: str,
                            window_start: str, window_end: str) -> dict:
    """Preserve rows; validate event economics separately from coverage evidence."""
    gaps = []; events = []; factors = []
    for index, row in enumerate(dividend_rows):
        if len(row) != len(DIVIDEND_FIELD_PROFILE):
            gaps.append("DIVIDEND_WIDTH_INVALID"); continue
        record = dict(zip(DIVIDEND_FIELD_PROFILE, row)); parsed = {}
        if record["code"] != symbol:
            gaps.append("DIVIDEND_CODE_MISMATCH")
        for name, text in record.items():
            if name.endswith("Date"):
                parsed[name] = source_date(text) if text else None
                if text and parsed[name] is None:
                    gaps.append("ACTION_DATE_INVALID:" + name)
        for name in ("dividCashPsBeforeTax", "dividCashPsAfterTax", "dividStocksPs", "dividCashStock", "dividReserveToStockPs"):
            number = to_float(record[name])
            if number is None or number < 0:
                gaps.append("ACTION_AMOUNT_UNKNOWN_OR_INVALID:" + name)
        date = parsed.get("dividOperateDate")
        if date is None or not date.startswith("2026-"):
            gaps.append("ACTION_OPERATE_DATE_UNKNOWN_OR_OUTSIDE_QUERY_YEAR")
        inside = bool(date and window_start <= date <= window_end)
        if inside:
            for name in ("dividRegistDate", "dividPayDate", "dividPlanAnnounceDate"):
                if not parsed.get(name):
                    gaps.append("ACTION_REQUIRED_DATE_UNKNOWN:" + name)
            if parsed.get("dividRegistDate") and parsed["dividRegistDate"] > date:
                gaps.append("ACTION_REGISTRATION_AFTER_OPERATE_DATE")
        events.append(dict(record, sourceFields=record, rowIndex=index,
                           inWindow=inside, consumed=False,
                           effectiveDateNormalized=date))
    for index, row in enumerate(factor_rows):
        if len(row) != len(FACTOR_FIELD_PROFILE):
            gaps.append("FACTOR_WIDTH_INVALID"); continue
        record = dict(zip(FACTOR_FIELD_PROFILE, row)); date = source_date(record["dividOperateDate"])
        if record["code"] != symbol:
            gaps.append("FACTOR_CODE_MISMATCH")
        if date is None or not window_start <= date <= window_end:
            gaps.append("FACTOR_DATE_UNKNOWN_OR_OUTSIDE_QUERY_WINDOW")
        for name in ("foreAdjustFactor", "backAdjustFactor", "adjustFactor"):
            n = to_float(record[name])
            if n is None or n <= 0:
                gaps.append("FACTOR_NONPOSITIVE_OR_INVALID:" + name)
        factors.append(dict(record, sourceFields=record, rowIndex=index,
                            inWindow=bool(date and window_start <= date <= window_end), consumed=False))
    if not dividend_rows:
        gaps.append("EMPTY_DIVIDEND_TABLE_IS_NOT_ABSENCE_EVIDENCE")
    if not factor_rows:
        gaps.append("EMPTY_FACTOR_TABLE_IS_NOT_ABSENCE_EVIDENCE")
    in_window = [e for e in events if e["inWindow"]]
    if not in_window:
        gaps.append("NO_IN_WINDOW_CASH_EVENT_COULD_BE_PROVEN")
    # The source's dividend/factor tables do not prove every action class. Keeping
    # valid event rows is useful, but it must not overstate coverage as complete.
    gaps.extend(["CORPORATE_ACTION_COVERAGE_COMPLETENESS_UNPROVEN", "RIGHTS_SUBSCRIPTION_AND_PAYMENT_COMPLETENESS_UNKNOWN"])
    unknowns = ["THE_DIVIDEND_QUERY_COVERS_THE_EX_DIVIDEND_YEAR_OF_2026_ONLY",
                "THE_PAY_DATE_IS_NOT_AN_ACCOUNT_RECEIPT",
                "RIGHTS_SUBSCRIPTION_AND_PAYMENT_COMPLETENESS_UNKNOWN",
                "FIFO_HOLDING_PERIOD_TAX_APPLICABILITY_UNKNOWN",
                "THE_ADJUST_FACTOR_IS_NOT_A_CASH_OR_RIGHTS_EVENT_LEDGER"]
    return {"events": events, "inWindowEventCount": len(in_window),
            "futureEventCount": sum(bool(e["effectiveDateNormalized"] and e["effectiveDateNormalized"] > window_end) for e in events),
            "factorEvents": factors, "gaps": sorted(set(gaps)), "unknowns": unknowns}


# ------------------------------------------------------------------- the reused input


def verify_frozen_inputs(plan: dict) -> dict:
    """Re-verify the physical hash of every frozen input of the plan."""
    verified = []
    for entry in plan["inputs"]:
        path = REPO / entry["path"]
        record = {"path": entry["path"], "expectedSha256": entry["sha256"],
                  "expectedBytes": entry["bytes"], "sha256": None, "bytes": None,
                  "verified": False}
        if path.is_file() and not path.is_symlink():
            raw = path.read_bytes()
            record["sha256"] = digest(raw)
            record["bytes"] = len(raw)
            record["verified"] = (record["sha256"] == entry["sha256"]
                                  and record["bytes"] == entry["bytes"])
        verified.append(record)
    return {"inputs": verified,
            "allVerified": all(item["verified"] for item in verified)}


def extract_tdx_fixed_codes(plan: dict, symbols: list) -> dict:
    """Read only the eight fixed codes of the TDX day package.

    The package as a whole is not qualified and not upgraded: only the records of
    the fixed codes are extracted, and only after the physical hash of the package
    matched the frozen input.
    """
    result = {"packageVerified": False, "records": [], "missing": [],
              "note": "only the fixed codes are extracted; the package as a whole is "
                      "not qualified, the volume unit is not stated and the package "
                      "does not carry a history"}
    package = None
    envelope = None
    for entry in plan["inputs"]:
        if entry["path"].endswith("TDX-DAY-20261028.body.partial"):
            package = REPO / entry["path"]
            if digest(package.read_bytes()) != entry["sha256"]:
                return result
        if entry["path"].endswith("TDX-DAY-20261028.envelope.json"):
            envelope = strict_json((REPO / entry["path"]).read_bytes())
    if package is None:
        return result
    result["packageVerified"] = True
    result["packageOutcome"] = envelope.get("outcome") if envelope else None
    result["packageQuarantineReason"] = envelope.get("quarantineReason") if envelope else None
    result["packageUrl"] = envelope.get("url") if envelope else None
    date_match = re.search(r"/g4day/(\d{8})\.zip", result.get("packageUrl") or "")
    package_date = date_match.group(1) if date_match else None
    result["packageDate"] = package_date
    wanted = {}
    for symbol in symbols:
        wanted[(symbol[:2], symbol[3:])] = symbol
    try:
        archive = zipfile.ZipFile(package)
    except (zipfile.BadZipFile, OSError) as error:
        result["error"] = "the package is not a readable archive: " + str(error)
        return result
    with archive:
        names = set(archive.namelist())
        for market, code in sorted(wanted):
            cod_name = "%s%s.cod" % (market, (package_date or "")[2:])
            md1_name = "%s%s.md1" % (market, (package_date or "")[2:])
            if cod_name not in names or md1_name not in names:
                result["missing"].append(wanted[(market, code)])
                continue
            cod = archive.read(cod_name)
            md1 = archive.read(md1_name)
            if len(cod) % 150 or len(md1) % 512:
                result["missing"].append(wanted[(market, code)])
                continue
            found = None
            for index in range(len(cod) // 150):
                record = cod[index * 150:(index + 1) * 150]
                text = record[0:6].rstrip(b"\x00 ").decode("ascii", "replace")
                if text != code:
                    continue
                sequence = struct.unpack("<H", record[32:34])[0]
                if sequence * 512 + 512 > len(md1):
                    break
                block = md1[sequence * 512:(sequence + 1) * 512]
                prev_close = struct.unpack("<d", block[4:12])[0]
                open_, high, low, close = struct.unpack("<4d", block[12:44])
                volume = struct.unpack("<Q", block[56:64])[0]
                amount = struct.unpack("<d", block[72:80])[0]
                values = (prev_close, open_, high, low, close, amount)
                if any(value != value or value in (float("inf"), float("-inf"))
                       for value in values):
                    found = {"symbol": wanted[(market, code)], "code": code,
                             "market": market, "error": "a price is not finite"}
                    break
                if close <= 0 or min(open_, high, low, close) <= 0 or \
                        not (low <= open_ <= high) or not (low <= close <= high):
                    found = {"symbol": wanted[(market, code)], "code": code,
                             "market": market, "error": "the record has no legal price"}
                    break
                found = {"symbol": wanted[(market, code)], "code": code, "market": market,
                         "date": package_date, "prevClose": prev_close, "open": open_,
                         "high": high, "low": low, "close": close, "volume": volume,
                         "amount": amount, "volumeUnit": "UNKNOWN_NOT_STATED_BY_THE_PROVIDER",
                         "sourceRefs": [cod_name, md1_name]}
                break
            if found is None:
                result["missing"].append(wanted[(market, code)])
            else:
                result["records"].append(found)
    result["recordCount"] = len(result["records"])
    return result


def extract_tencent(plan: dict) -> dict:
    """The two day Tencent prices. They are a cross check only.

    The volume unit of this source is not stated, so it may never replace a
    provider volume, and the live quote block of the body is not used.
    """
    result = {"verified": False, "dayRows": [], "volumeUnit": "UNKNOWN_NOT_STATED_BY_THE_PROVIDER",
              "note": "cross check only; the live quote block of the body is not used"}
    body = None
    envelope = None
    for entry in plan["inputs"]:
        if entry["path"].endswith("PROBE-TENCENT-RAW.body.partial"):
            body = REPO / entry["path"]
            expected = entry["sha256"]
        if entry["path"].endswith("PROBE-TENCENT-RAW.envelope.json"):
            envelope = strict_json((REPO / entry["path"]).read_bytes())
    if body is None:
        return result
    if digest(body.read_bytes()) != expected:
        return result
    result["verified"] = True
    result["url"] = envelope.get("url") if envelope else None
    document = strict_json(body.read_bytes())
    data = document.get("data") or {}
    for key, value in data.items():
        if not isinstance(value, dict):
            continue
        for row in value.get("day") or []:
            if not isinstance(row, list) or len(row) < 6:
                continue
            result["dayRows"].append({"symbol": key, "date": row[0], "open": row[1],
                                      "close": row[2], "high": row[3], "low": row[4],
                                      "volume": row[5],
                                      "volumeUnit": "UNKNOWN_NOT_STATED_BY_THE_PROVIDER"})
    return result


# ------------------------------------------------------------------------ the readback


def readback(directory: Path, expected_mode: str) -> dict:
    if not str(directory).startswith("/work/") or ".." in directory.parts or any(
            x.is_symlink() for x in [directory, *directory.parents]):
        raise Refusal("unsafe capture directory")
    summary = strict_json((directory / "summary.json").read_bytes())
    plan = load_plan()
    mode = summary.get("mode")
    scenario = summary.get("scenario")
    if mode != expected_mode or mode not in ("fixture", "live"):
        raise Refusal("capture mode")
    if scenario not in ("minimal", "full") or (mode == "live" and scenario != "full"):
        raise Refusal("capture scenario")
    requests = plan["requests"] if scenario == "full" else [
        r for r in plan["requests"] if r["id"] in MINIMAL_SCENARIO_IDS]
    if summary.get("schemaVersion") != "elg.free-minimal-data.capture.v1" or summary.get("stageId") != plan["stageId"]:
        raise Refusal("capture schema/stage")
    if summary.get("planSha256") != PLAN_SHA or summary.get("contractSha256") != CONTRACT_SHA:
        raise Refusal("capture authority")
    if summary.get("jobId") not in ((LIVE_JOB,) if mode == "live" else ALLOWED_JOBS[:-1]):
        raise Refusal("capture job")
    closure = source_closure()
    if summary.get("sourceClosure") != closure or summary.get("sourceClosureSha256") != closure_sha(closure):
        raise Refusal("capture source closure")
    if summary.get("limits") != plan["limits"] or summary.get("provider") != plan["provider"]:
        raise Refusal("capture frozen limits/provider")
    for key in ("transportAuthenticated", "formalDataAccepted", "performanceAuthorized", "productionAuthorized"):
        if summary.get(key) is not False:
            raise Refusal("capture forbidden capability")
    expected_origin = "REAL_PROVIDER_BYTES" if mode == "live" else "SYNTHETIC_FIXTURE_NOT_REAL_MARKET_DATA"
    if summary.get("dataOrigin") != expected_origin:
        raise Refusal("capture origin")
    envelopes = summary.get("envelopes")
    if not isinstance(envelopes, list) or len(envelopes) > len(requests):
        raise Refusal("capture envelope count")
    if [e.get("requestId") for e in envelopes] != [r["id"] for r in requests[:len(envelopes)]]:
        raise Refusal("capture is not the unique ordered request prefix")
    for key in ("framesAttempted", "framesPlanned", "responseBytes", "dnsCalls", "connectCalls"):
        if type(summary.get(key)) is not int or summary[key] < 0:
            raise Refusal("capture counter type")
    if summary["framesAttempted"] != len(envelopes) or summary["framesPlanned"] != len(requests):
        raise Refusal("capture exact frame counts")
    if mode == "fixture" and (summary["dnsCalls"] != 0 or summary["connectCalls"] != 0):
        raise Refusal("fixture network accounting")
    if mode == "live" and (summary["dnsCalls"] != 1 or summary["connectCalls"] not in (0, 1)):
        raise Refusal("live network accounting")
    if mode == "live" and envelopes and summary["connectCalls"] != 1:
        raise Refusal("frames without a connection")
    remainder = []
    for entry in requests[len(envelopes):]:
        remainder.append({"requestId": entry["id"], "method": entry["method"],
                          "status": "NOT_ATTEMPTED", "reason": "the session stopped at " + str(summary.get("error"))})
    if summary.get("notAttempted") != remainder:
        raise Refusal("capture exact unattempted remainder")
    failures = [n for n, e in enumerate(envelopes) if e.get("completeCapture") is not True]
    if failures and failures != [len(envelopes)-1]:
        raise Refusal("capture failure boundary")
    if summary.get("error") is None:
        if failures or len(envelopes) != len(requests):
            raise Refusal("successful capture has incomplete request set")
    elif not isinstance(summary["error"], str) or not summary["error"]:
        raise Refusal("capture error shape")
    elif envelopes and (not failures or summary["error"] != "FRAME_FAILED:" + envelopes[-1]["requestId"]):
        raise Refusal("capture error does not match failed boundary")
    wire = load_wire(); frames = {}; total_bytes = 0; expected_ledger = []
    for ordinal, (entry, envelope) in enumerate(zip(requests, envelopes), 1):
        ident = entry["id"]
        if envelope.get("method") != entry["method"] or envelope.get("mode") != mode or envelope.get("historicalAvailableAt") is not None:
            raise Refusal("envelope identity/vintage")
        if envelope.get("transportAuthenticated") is not False:
            raise Refusal("envelope authentication claim")
        def original(name):
            path = directory / name
            if path.is_symlink() or not path.is_file():
                raise Refusal("original missing or symlink: " + name)
            return path.read_bytes()
        if original(ident + ".envelope.json") != canonical(envelope):
            raise Refusal("physical envelope differs")
        if envelope.get("requestPath") != ident + ".request":
            raise Refusal("request original path")
        request = original(ident + ".request")
        if len(request) > 4096 or digest(request) != envelope.get("requestSha256"):
            raise Refusal("request original hash/size")
        decoded = wire.decode_request(request)
        if decoded.message_type != entry["requestType"]:
            raise Refusal("request message type")
        if entry["method"] == "logout":
            if len(decoded.segments) != 3 or decoded.segments[:2] != ("logout", "anonymous") or not re.fullmatch("[0-9]{14}", decoded.segments[2]):
                raise Refusal("logout request identity")
        elif list(decoded.segments) != expected_request_segments(entry):
            raise Refusal("request differs from exact plan")
        response_name = envelope.get("responsePath")
        success = envelope.get("completeCapture") is True
        if response_name != ident + (".response" if success else ".response.partial"):
            raise Refusal("response original path/status")
        response = original(response_name)
        if len(response) > plan["limits"]["responseBytesPerFrame"] or digest(response) != envelope.get("responseSha256") or type(envelope.get("responseBytes")) is not int or len(response) != envelope["responseBytes"]:
            raise Refusal("response original hash/size")
        total_bytes += len(response)
        observation = None
        if success:
            if envelope.get("status") != "OK" or envelope.get("error") is not None:
                raise Refusal("successful frame status")
            observation = reparse(entry["method"], entry["responseType"], response, wire)
            for key in ("rawFieldText", "rawTokens", "fieldNames", "rowCount", "cellsSha256", "responseProfile", "checksumAssurance", "echo"):
                if envelope.get(key) != observation.get(key):
                    raise Refusal("original does not reproduce envelope: " + key)
            for name, value in expected_echo(entry).items():
                if (observation.get("echo") or {}).get(name) != value:
                    raise Refusal("response request echo: " + name)
            terminal = entry["method"] not in ("login", "logout") and observation["rowCount"] == entry.get("perPage", 10000)
            if envelope.get("terminalUnproven", False) is not terminal:
                raise Refusal("terminal page assurance")
        elif envelope.get("status") != "FAILED" or not isinstance(envelope.get("error"), str) or not envelope["error"]:
            raise Refusal("incomplete frame missing error")
        expected_ledger.extend([
            {"ordinal": ordinal, "requestId": ident, "method": entry["method"], "phase": "REQUEST_SENT", "requestSha256": digest(request), "responseBytes": 0, "error": None},
            {"ordinal": ordinal, "requestId": ident, "method": entry["method"], "phase": "FRAME_FINISHED", "status": envelope["status"], "responseSha256": digest(response), "responseBytes": len(response), "error": envelope["error"]}])
        frames[ident] = {"entry": entry, "envelope": envelope, "observation": observation, "rows": (observation or {}).get("rows", [])}
    for record in remainder:
        expected_ledger.append({"ordinal": None, "requestId": record["requestId"], "method": record["method"], "phase": "NOT_ATTEMPTED", "status": "NOT_ATTEMPTED", "error": record["reason"]})
    ledger_bytes = (directory / "attempt-ledger.jsonl").read_bytes()
    if ledger_bytes != b"".join(canonical(r) + b"\n" for r in expected_ledger) or summary.get("attemptLedger") != expected_ledger or summary.get("attemptLedgerSha256") != digest(canonical(expected_ledger)):
        raise Refusal("attempt ledger does not reproduce exact physical history")
    if total_bytes != summary["responseBytes"] or total_bytes > plan["limits"]["aggregateResponseBytes"]:
        raise Refusal("capture aggregate response accounting")
    return {"summary": summary, "plan": plan, "frames": frames, "wire": wire, "totalBytes": total_bytes}


def expected_echo(entry: dict) -> dict:
    method = entry["method"]
    arguments = list(entry.get("arguments", []))
    if method == "query_trade_dates":
        return {"start_date": arguments[0], "end_date": arguments[1]}
    if method == "query_stock_basic":
        return {"code": arguments[0]}
    if method == "query_history_k_data_plus":
        return {"code": arguments[0], "start_date": arguments[2], "end_date": arguments[3],
                "frequency": arguments[4], "adjustflag": arguments[5]}
    if method == "query_adjust_factor":
        return {"code": arguments[0], "start_date": arguments[1], "end_date": arguments[2]}
    if method == "query_dividend_data":
        return {"code": arguments[0], "period": arguments[1], "period_type": arguments[2]}
    return {}


def expected_request_segments(entry: dict) -> list:
    method = entry["method"]
    arguments = list(entry.get("arguments", []))
    if method == "login":
        return ["login"] + arguments
    if method == "logout":
        raise Refusal("the logout request carries a clock")
    return [method, "anonymous", str(entry.get("page", 1)),
            str(entry.get("perPage", 10000))] + arguments


def qualify(directory: Path, expected_mode: str) -> dict:
    state = readback(directory, expected_mode)
    closure = source_closure()
    plan = state["plan"]
    summary = state["summary"]
    frames = state["frames"]
    symbols = list(plan["symbols"])
    window = strict_json((REPO / plan["windowPath"]).read_bytes())
    signal_dates = list(window["signalSessions"])
    execution_date = window["executionDate"]
    expected_dates = signal_dates + [execution_date]
    signal_start = signal_dates[0]
    window_start = signal_dates[0]
    window_end = execution_date

    # the calendar
    calendar = {"exact": False, "gaps": [], "tradingSessionCount": None,
                "expectedSessionCount": len(expected_dates),
                "sessionCountMatchesWindow": len(expected_dates) == 161}
    calendar_frame = frames.get("CALENDAR")
    trading_dates = []
    if calendar_frame is None or calendar_frame["observation"] is None:
        calendar["gaps"].append("THE_CALENDAR_FRAME_WAS_NOT_CAPTURED")
    else:
        rows = calendar_frame["rows"]
        if calendar_frame["observation"]["fieldNames"] != list(CALENDAR_FIELD_PROFILE):
            calendar["gaps"].append("THE_CALENDAR_FIELD_SET_IS_NOT_THE_ACCEPTED_PROFILE")
        seen = set()
        for row in rows:
            if len(row) != 2:
                calendar["gaps"].append("A_CALENDAR_ROW_HAS_TWO_CELLS")
                continue
            date, flag = row
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
                calendar["gaps"].append("A_CALENDAR_DATE_IS_NOT_A_DATE")
                continue
            if flag not in ("0", "1"):
                calendar["gaps"].append("A_CALENDAR_FLAG_IS_NOT_A_LEGAL_VALUE")
                continue
            if date in seen:
                calendar["gaps"].append("A_CALENDAR_DATE_APPEARS_TWICE")
                continue
            seen.add(date)
            if flag == "1":
                trading_dates.append(date)
        trading_dates.sort()
        calendar["tradingSessionCount"] = len(trading_dates)
        calendar["calendarDayCount"] = len(seen)
        if len(seen) and (min(seen) > window_start or max(seen) < window_end):
            calendar["gaps"].append("THE_CALENDAR_DOES_NOT_COVER_THE_WINDOW")
        if sorted(trading_dates) != sorted(expected_dates):
            calendar["gaps"].append("THE_TRADING_SESSIONS_DO_NOT_MATCH_THE_FROZEN_WINDOW")
        calendar["exact"] = not calendar["gaps"]

    # every symbol keeps its denominator
    symbol_reports = []
    for symbol in symbols:
        gaps = []
        raw = frames.get("RAW-" + symbol)
        basic = frames.get("BASIC-" + symbol)
        dividend = frames.get("DIVIDENDS-" + symbol)
        factor = frames.get("FACTORS-" + symbol)
        price = {"complete": False, "rowCount": 0, "dateCount": 0,
                 "duplicateDates": [], "missingDates": [], "unexpectedDates": [],
                 "gaps": ["THE_PRICE_FRAME_WAS_NOT_CAPTURED"]}
        if raw is not None and raw["observation"] is not None:
            if raw["observation"]["fieldNames"] != list(HISTORY_FIELD_PROFILE):
                gaps.append("THE_HISTORY_FIELD_SET_IS_NOT_THE_ACCEPTED_PROFILE")
            price = check_history_rows(raw["rows"], symbol, expected_dates)
            if raw["envelope"].get("terminalUnproven"):
                price["gaps"].append("PAGE_TERMINAL_UNPROVEN")
            price["complete"] = not price["gaps"]
        identity = {"complete": False, "facts": {}, "unknowns": [],
                    "gaps": ["THE_BASIC_FRAME_WAS_NOT_CAPTURED"]}
        if basic is not None and basic["observation"] is not None:
            if basic["observation"]["fieldNames"] != list(BASIC_FIELD_PROFILE):
                gaps.append("THE_BASIC_FIELD_SET_IS_NOT_THE_ACCEPTED_PROFILE")
            identity = check_basic_rows(basic["rows"], symbol, signal_start, window_end)
            if basic["envelope"].get("terminalUnproven"):
                identity["gaps"].append("PAGE_TERMINAL_UNPROVEN")
            identity["complete"] = not identity["gaps"]
        actions = {"complete": False, "gaps": ["THE_CORPORATE_ACTION_FRAMES_WERE_NOT_CAPTURED"],
                   "inWindowEventCount": 0, "futureEventCount": 0, "events": [],
                   "factorEvents": []}
        if dividend is not None and dividend["observation"] is not None and \
                factor is not None and factor["observation"] is not None:
            if dividend["observation"]["fieldNames"] != list(DIVIDEND_FIELD_PROFILE):
                gaps.append("THE_DIVIDEND_FIELD_SET_IS_NOT_THE_ACCEPTED_FOURTEEN_COLUMN_PROFILE")
            if factor["observation"]["fieldNames"] != list(FACTOR_FIELD_PROFILE):
                gaps.append("THE_FACTOR_FIELD_SET_IS_NOT_THE_ACCEPTED_PROFILE")
            actions = check_corporate_actions(dividend["rows"], factor["rows"], symbol,
                                              window_start, window_end)
            if dividend["envelope"].get("terminalUnproven") or factor["envelope"].get("terminalUnproven"):
                actions["gaps"].append("PAGE_TERMINAL_UNPROVEN")
            actions["complete"] = not actions["gaps"]
        symbol_reports.append({
            "symbol": symbol,
            "denominator": {"symbols": len(symbols), "expectedSessions": len(expected_dates)},
            "priceWindowComplete": price["complete"],
            "identityStatusComplete": identity["complete"],
            "corporateActionsComplete": actions["complete"],
            "price": price,
            "identity": identity,
            "corporateActions": actions,
            "gaps": sorted(set(gaps + price["gaps"] + identity["gaps"] + actions["gaps"])),
            "unknowns": sorted(set(identity.get("unknowns", []) + actions.get("unknowns", []))),
        })

    price_window_complete = bool(symbol_reports) and all(
        item["priceWindowComplete"] for item in symbol_reports)
    identity_status_complete = bool(symbol_reports) and all(
        item["identityStatusComplete"] for item in symbol_reports)
    corporate_actions_complete = bool(symbol_reports) and all(
        item["corporateActionsComplete"] for item in symbol_reports)
    calendar_exact = calendar["exact"]

    # the units and the facts that this source can never prove
    unit_gaps = ["VOLUME_UNIT_NOT_STATED_BY_PROVIDER_RESPONSE",
                 "HISTORICAL_AVAILABLE_AT_UNKNOWN",
                 "RIGHTS_SUBSCRIPTION_AND_PAYMENT_COMPLETENESS_UNKNOWN",
                 "ACCOUNT_CASH_RECEIPT_UNKNOWN",
                 "FIFO_HOLDING_PERIOD_TAX_APPLICABILITY_UNKNOWN"]
    required_units_and_facts_complete = False

    diagnostics_complete = all(
        item["envelope"].get("completeCapture") is True for item in frames.values())
    raw_diagnostics_available = bool(frames) and diagnostics_complete and \
        any(key.startswith("RAW-") for key in frames)

    mechanism_replay_ready = bool(calendar_exact and price_window_complete
                                  and identity_status_complete
                                  and corporate_actions_complete
                                  and required_units_and_facts_complete)

    reused = verify_frozen_inputs(plan)
    tdx = extract_tdx_fixed_codes(plan, symbols)
    tencent = extract_tencent(plan)
    cross = []
    package_date = tdx.get("packageDate")
    package_iso = ("%s-%s-%s" % (package_date[0:4], package_date[4:6], package_date[6:8])
                   if package_date and len(package_date) == 8 else None)
    for record in tdx.get("records", []):
        for row in tencent.get("dayRows", []):
            if row["symbol"].upper().replace(".", "") != record["symbol"].upper().replace(".", ""):
                continue
            if package_iso is not None and row["date"] != package_iso:
                # The package carries one day only; another day is not a comparison.
                continue
            for name in ("open", "high", "low", "close"):
                try:
                    difference = abs(float(row[name]) - float(record[name]))
                except (TypeError, ValueError):
                    difference = None
                cross.append({"symbol": record["symbol"], "date": row["date"], "field": name,
                              "tencent": row[name], "tdx": record[name],
                              "difference": difference})
            cross.append({"symbol": record["symbol"], "date": row["date"], "field": "volume",
                          "tencent": row["volume"], "tdx": record["volume"],
                          "difference": None,
                          "note": "the two sources do not state the same magnitude; the "
                                  "volume unit is therefore not inferred and the two "
                                  "volumes may not be compared or substituted"})
    gaps = []
    if not calendar_exact:
        gaps.append("CALENDAR:" + ";".join(calendar["gaps"]))
    for item in symbol_reports:
        for gap in item["gaps"]:
            gaps.append(item["symbol"] + ":" + gap)
    for gap in unit_gaps:
        gaps.append("ALL_SYMBOLS:" + gap)
    if reused.get("allVerified") is not True:
        gaps.append("A_FROZEN_INPUT_DID_NOT_MATCH_ITS_PHYSICAL_HASH")
    if len(tdx.get("records", [])) != len(symbols):
        gaps.append("THE_TDX_PACKAGE_DID_NOT_CARRY_EVERY_FIXED_CODE")
    unknowns = []
    for item in symbol_reports:
        for unknown in item["unknowns"]:
            unknowns.append(item["symbol"] + ":" + unknown)
    unknowns.extend(unit_gaps)
    gaps.extend(KNOWN_LIMITS)

    verdict = ("ACCEPTED_DATA_PACKAGE" if mechanism_replay_ready
               else "ACCEPTED_DIAGNOSTIC_PACKAGE_WITH_EXPLICIT_GAPS"
               if raw_diagnostics_available
               else "BLOCKED_EXTERNAL")
    report = {
        "schemaVersion": "elg.free-minimal-data.qualification.v1",
        "stageId": plan["stageId"],
        "jobId": summary["jobId"],
        "mode": summary["mode"],
        "scenario": summary.get("scenario"),
        "planSha256": PLAN_SHA,
        "contractSha256": CONTRACT_SHA,
        "sourceClosure": closure,
        "sourceClosureSha256": closure_sha(closure),
        "captureSummarySha256": digest((directory / "summary.json").read_bytes()),
        "dataOrigin": summary.get("dataOrigin"),
        "frameCount": len(frames),
        "framesPlanned": summary.get("framesPlanned"),
        "responseBytes": state["totalBytes"],
        "checksumAssuranceByFrame": {
            key: value["envelope"].get("checksumAssurance") for key, value in frames.items()},
        "responseProfileByFrame": {
            key: value["envelope"].get("responseProfile") for key, value in frames.items()},
        "capabilities": {
            "rawDiagnosticsAvailable": raw_diagnostics_available,
            "calendarExact": calendar_exact,
            "priceWindowComplete": price_window_complete,
            "identityStatusComplete": identity_status_complete,
            "corporateActionsComplete": corporate_actions_complete,
            "requiredUnitsAndFactsComplete": required_units_and_facts_complete,
            "mechanismReplayReady": mechanism_replay_ready,
            "intradayOrderUnknown": True,
            "transportAuthenticated": False,
            "formalDataAccepted": False,
            "performanceAuthorized": False,
            "productionAuthorized": False,
        },
        "factsByRequest": {
            key: {"method": unit["entry"]["method"],
                  "fields": (unit["observation"] or {}).get("fieldNames"),
                  "rows": [{"values": row, "sourceRefs": {
                      "requestId": key, "rowIndex": i,
                      "rowSha256": digest(canonical(row)),
                      "requestPath": unit["envelope"]["requestPath"],
                      "requestSha256": unit["envelope"]["requestSha256"],
                      "responsePath": unit["envelope"]["responsePath"],
                      "responseSha256": unit["envelope"]["responseSha256"],
                      "observedAt": unit["envelope"]["observedAt"],
                      "historicalAvailableAt": None}}
                      for i, row in enumerate(unit["rows"])],
                  "basisOrUnits": "preserved provider labels; see explicit capability/gaps"}
            for key, unit in frames.items()},
        "calendar": calendar,
        "symbols": symbol_reports,
        "denominator": {"symbolCount": len(symbols), "expectedSessionCount": len(expected_dates),
                        "symbolCountMatches": len(symbol_reports) == len(symbols)},
        "reusedInputs": {
            "verification": reused,
            "tdxFixedCodeExtraction": tdx,
            "tencentCrossCheck": tencent,
            "tencentTdxPriceCrossCheck": cross,
            "marketWideRosterPolicy": "the market wide roster is an existing original "
                                      "and is never turned into a symbol level fact",
            "tencentVolumeUnit": "UNKNOWN; it may not replace a provider volume",
        },
        "knownLimitations": KNOWN_LIMITS,
        "gaps": gaps,
        "unknowns": unknowns,
        "verdict": verdict,
    }
    return report


def main(argv):
    args = {}
    for item in argv:
        if not item.startswith("--") or "=" not in item:
            raise Refusal("argument")
        key, value = item[2:].split("=", 1)
        if key in args:
            raise Refusal("duplicate argument")
        args[key] = value
    if args.get("mode") not in ("readback", "qualify") or set(args) != {"mode", "out", "expected"}:
        raise Refusal("readback command")
    if args["expected"] not in ("fixture", "live"):
        raise Refusal("readback expectation")
    report = qualify(Path(args["out"]), args["expected"])
    destination = Path(args["out"]) / "qualification.json"
    encoded = canonical(report)
    if args["mode"] == "qualify" and not destination.exists():
        with destination.open("xb") as handle:
            handle.write(encoded)
    elif destination.is_symlink() or not destination.is_file() or destination.read_bytes() != encoded:
        raise Refusal("persisted qualification missing or differs from raw derivation")
    print(json.dumps({"verdict": report["verdict"],
                      "frames": report["frameCount"],
                      "mechanismReplayReady":
                          report["capabilities"]["mechanismReplayReady"]}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (Refusal, ValueError, KeyError, OSError, zipfile.BadZipFile) as error:
        print("FREE_MINIMAL_QUALIFIER_REFUSED: " + str(error), file=sys.stderr)
        sys.exit(2)
