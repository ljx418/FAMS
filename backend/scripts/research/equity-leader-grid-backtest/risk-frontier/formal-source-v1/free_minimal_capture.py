#!/usr/bin/env python3
"""FREE-MINIMAL-DATA-20261113 C0: bounded BaoStock capture for the fixed 8 symbols.

This module is the capture half of the free minimal data loop. It owns exactly one
provider session plan (780), one frozen universe of eight A shares and one frozen
frame budget of 35. It never opens a socket in fixture mode, it never retries, it
never reconnects and it never asks for a second page.

The provider wire is not described here: the accepted, immutable codec
`risk-frontier/elg-d1-acquisition-wire.py` is loaded read-only and is verified by its
physical SHA-256 before use. Only the request assembly, the bounded transport, the
per-original persistence and the attempt ledger live here.

Modes (all arguments are `--key=value`):

  --mode=preflight --mode=fixture|live --job=JOB
      Verify the plan, the checkpoint authority, the source closure and (live only)
      the Codex live gate. No socket, no write. Prints the plan document name.

  --mode=capture --mode=fixture|live --job=JOB --out=/work/...
      Run the 35 frame session and persist every original.

  --mode=self-test --out=/work/...
      Run the acceptance controls of the frozen contract and write one JSON report.

No business database, no service, no lock, no sidecar, no strategy and no economic
calculation is touched here. The output is a fact package or an explicit gap list.
"""
from __future__ import annotations

import datetime
import hashlib
import importlib.util
import json
import os
import re
import socket
import struct
import subprocess
import sys
import time
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
DOC = Path("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux")

PLAN_NAME = "780_FREE_MINIMAL_DATA_EXACT_PLAN.json"
PLAN_SHA = "9c3ffc91e673c65806f4ee80d25a480883a16a5d88cb214e6db40f03abf6fab5"
CONTRACT_NAME = "779_FREE_MINIMAL_DATA_FROZEN_CONTRACT.md"
CONTRACT_SHA = "6ff4f54d96d27b3b4edde414f3b1c61e123738dbe4c92008dba66387a4095bf6"
GATE_NAME = "784_FREE_MINIMAL_DATA_LIVE_GATE.json"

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
#: The explicit set of job names that this stage may use. The R1 evidence jobs are
#: the two aliases that the consolidated review approved; the C0 jobs stay sealed.
CODEX_FIXTURE_JOB = "elg-free-minimal-fixture-codex-final-20261113"
CODEX_SELFTEST_JOB = "elg-free-minimal-selftest-codex-final-20261113"
ALLOWED_JOBS = (FIXTURE_JOB, R1_FIXTURE_JOB, SELFTEST_JOB, R1_SELFTEST_JOB, CODEX_FIXTURE_JOB, CODEX_SELFTEST_JOB, LIVE_JOB)
#: The engineering acceptance and the final native evidence that the live gate
#: must be bound to. Codex publishes them; this stage never creates them.
ENGINEERING_ACCEPTANCE_NAME = "795_FREE_MINIMAL_ENGINEERING_ACCEPTANCE.json"
NATIVE_EVIDENCE_NAME = "796_FREE_MINIMAL_FINAL_NATIVE_EVIDENCE.json"
OUTPUT_ROOT = "/work/free-minimal-capture"

#: The real dividend field set of the frozen provider. The old eleven column constant
#: of the accepted wire codec is NOT authoritative; see 786_FREE_MINIMAL_CORPORATE_
#: ACTION_FIELD_REFERENCE.json, which cites the accepted 435/439 evidence.
DIVIDEND_FIELD_PROFILE = (
    "code", "dividPreNoticeDate", "dividAgmPumDate", "dividPlanAnnounceDate",
    "dividPlanDate", "dividRegistDate", "dividOperateDate", "dividPayDate",
    "dividStockMarketDate", "dividCashPsBeforeTax", "dividCashPsAfterTax",
    "dividStocksPs", "dividCashStock", "dividReserveToStockPs",
)

#: The response layout of the frozen protocol: the index of the field descriptor
#: segment and the index of the echoed request arguments of every planned method.
RESPONSE_LAYOUT = {
    "query_trade_dates": {"fields": 9, "echo": {7: "start_date", 8: "end_date"}},
    "query_stock_basic": {"fields": 9, "echo": {7: "code"}},
    "query_history_k_data_plus": {"fields": 8, "echo": {7: "code", 9: "start_date",
                                                        10: "end_date", 11: "frequency",
                                                        12: "adjustflag"}},
    "query_adjust_factor": {"fields": 10, "echo": {7: "code", 8: "start_date",
                                                   9: "end_date"}},
    "query_dividend_data": {"fields": 10, "echo": {7: "code", 8: "period",
                                                    9: "period_type"}},
}

#: The request argument names of every planned method, in wire segment order.
REQUEST_ECHO_NAMES = {
    "query_trade_dates": {"start_date": 4, "end_date": 5},
    "query_stock_basic": {"code": 4, "code_name": 5},
    "query_history_k_data_plus": {"code": 4, "fields": 5, "start_date": 6,
                                  "end_date": 7, "frequency": 8, "adjustflag": 9},
    "query_adjust_factor": {"code": 4, "start_date": 5, "end_date": 6},
    "query_dividend_data": {"code": 4, "period": 5, "period_type": 6},
}


class Refusal(Exception):
    """A frozen boundary was crossed. The raw originals stay on disk."""


# --------------------------------------------------------------------- pure helpers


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
    """Remove the whitespace that the provider may insert between JSON tokens.

    A whitespace character inside a JSON string is data and is never removed. The
    SDK removes every whitespace character; that would destroy a value that contains
    a space, so only the outside-string whitespace is removed here.
    """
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


def checkpoint_fields() -> dict:
    """The fields of the current stage section of the checkpoint."""
    path = REPO / DOC / "CURRENT_STAGE_CHECKPOINT.md"
    if path.is_symlink():
        raise Refusal("checkpoint symlink")
    text = path.read_text(encoding="utf-8")
    marker = "## 当前免费数据最小闭环"
    if marker not in text:
        raise Refusal("checkpoint stage section missing")
    block = text.split(marker, 1)[1].split("\n## ", 1)[0]
    fields = {}
    for key, value in re.findall(r"^- ([A-Za-z][A-Za-z0-9]*): `([^`]*)`\s*$", block, re.M):
        if key in fields:
            raise Refusal("duplicate checkpoint field")
        fields[key] = value
    return fields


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


def load_plan() -> dict:
    raw = read_doc(PLAN_NAME, PLAN_SHA)
    plan = strict_json(raw)
    if plan.get("schemaVersion") != "elg.free-minimal-data.plan.v1":
        raise Refusal("plan schema")
    if plan.get("stageId") != "FREE-MINIMAL-DATA-20261113":
        raise Refusal("plan stage")
    if plan.get("contractSha256") != CONTRACT_SHA:
        raise Refusal("plan contract binding")
    if plan.get("fixtureJob") != FIXTURE_JOB or plan.get("liveJob") != LIVE_JOB:
        raise Refusal("plan job binding")
    return plan


def load_wire():
    """The accepted, immutable provider codec. Its physical hash is the authority."""
    path = REPO / WIRE_RELATIVE
    raw = path.read_bytes()
    if digest(raw) != WIRE_SHA:
        raise Refusal("accepted wire codec drift")
    spec = importlib.util.spec_from_file_location("elg_accepted_wire", str(path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def field_profile(method: str, wire) -> tuple:
    """The accepted field set of one method.

    The dividend profile is the real fourteen column set of the provider; the old
    eleven column constant of the accepted codec is not authoritative and must not
    reject a real response.
    """
    if method == "query_history_k_data_plus":
        return tuple(wire.HISTORY_FIELDS.split(","))
    if method == "query_stock_basic":
        return tuple(wire.BASIC_FIELDS.split(","))
    if method == "query_adjust_factor":
        return tuple(wire.FACTOR_FIELDS.split(","))
    if method == "query_dividend_data":
        return DIVIDEND_FIELD_PROFILE
    if method == "query_trade_dates":
        return tuple(wire.CALENDAR_FIELDS.split(","))
    raise Refusal("no field profile for " + method)


def normalize_field_text(raw_text: str) -> dict:
    """Split the field descriptor and strip only the outer ASCII space and tab.

    The original text and the original tokens are kept. Nothing inside a label is
    removed and no token is merged or dropped.
    """
    tokens = raw_text.split(",")
    names = []
    for token in tokens:
        name = token.strip(" \t")
        if not name:
            raise Refusal("empty field label")
        names.append(name)
    return {"rawFieldText": raw_text, "rawTokens": tokens, "fieldNames": names}


# ------------------------------------------------------------------ request framing


def request_segments(entry: dict, logout_timestamp: str) -> list:
    """The wire segments of one planned request.

    The plan carries the arguments of a method after the common method, user, page
    and per-page fields. The history field list itself contains commas and is one
    segment: it is never split into extra segments.
    """
    method = entry["method"]
    arguments = list(entry.get("arguments", []))
    if method == "login":
        # The login plan carries the anonymous user, the anonymous password and the
        # options field; the login request has no page and no per-page field.
        if len(arguments) != 3 or arguments[0] != "anonymous":
            raise Refusal("login plan arguments")
        return ["login"] + arguments
    if method == "logout":
        if arguments:
            raise Refusal("logout plan arguments")
        return ["logout", "anonymous", logout_timestamp]
    page = str(entry.get("page", 1))
    per_page = str(entry.get("perPage", 10000))
    if not page.isdigit() or not per_page.isdigit():
        raise Refusal("page fields")
    return [method, "anonymous", page, per_page] + arguments


def request_bytes(entry: dict, wire, logout_timestamp: str) -> bytes:
    segments = request_segments(entry, logout_timestamp)
    body = wire.MESSAGE_SPLIT.join(segments)
    return wire.encode_request(entry["requestType"], body)


def expected_echo(entry: dict) -> dict:
    """The request arguments that the provider echoes back in its response."""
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


def echo_mismatch(entry: dict, echo) -> str:
    """The echoed request arguments must answer the request that was sent."""
    if echo is None:
        return ""
    expected = expected_echo(entry)
    for name, value in expected.items():
        if name not in echo:
            return "the response does not echo " + name
        if echo[name] != value:
            return "the echoed " + name + " is " + repr(echo[name]) + " and not " + repr(value)
    return ""


def expected_fields_of_request(entry: dict) -> tuple:
    """The field list that the response of this request must declare."""
    method = entry["method"]
    if method == "query_history_k_data_plus":
        return tuple(entry["arguments"][1].split(","))
    return None


# ------------------------------------------------------------------- response parsing


def parse_response_body(frame, method: str) -> dict:
    """Parse a decoded response body into its provider segments."""
    segments = frame.body.split("\x01")
    if len(segments) < 4:
        raise Refusal("response body too short")
    error_code = segments[0]
    error_msg = segments[1]
    out = {"errorCode": error_code, "errorMsg": error_msg,
           "method": segments[2], "userId": segments[3], "segments": len(segments),
           "bodySegments": segments}
    if error_code != "0":
        out["status"] = "PROVIDER_ERROR"
        return out
    if method in ("login", "logout"):
        out["status"] = "OK"
        return out
    if len(segments) < 7:
        raise Refusal("response body lacks the data segment")
    out["dataText"] = segments[6]
    layout = RESPONSE_LAYOUT[method]
    if len(segments) <= layout["fields"]:
        raise Refusal("response body lacks the field descriptor")
    out["rawFieldText"] = segments[layout["fields"]]
    out.update(normalize_field_text(out["rawFieldText"]))
    out["echo"] = {name: segments[index] for index, name in layout["echo"].items()
                   if index < len(segments)}
    out["status"] = "OK"
    return out


def parse_record_rows(data_text: str) -> list:
    """The rows of the data segment. The JSON must have no duplicate key and no NaN."""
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


# --------------------------------------------------------------------- the transport


def select_public_address(host: str, port: int) -> str:
    """Resolve the host once. A private or mixed answer is refused."""
    infos = socket.getaddrinfo(host, port, 0, socket.SOCK_STREAM)
    addresses = []
    for info in infos:
        if info[0] not in (socket.AF_INET, socket.AF_INET6):
            continue
        address = info[4][0]
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise Refusal("no address")
    for address in addresses:
        if not is_public_address(address):
            raise Refusal("the resolver answer mixes a non public address")
    return addresses[0]


def is_public_address(address: str) -> bool:
    """Only a true global unicast address is a public provider address.

    A shared address space address such as 100.64.0.1 is not global unicast and is
    refused. A multicast, a private, a loopback, a link local, a reserved and an
    unspecified address are refused as well.
    """
    import ipaddress
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        return False
    if parsed.is_multicast or parsed.is_unspecified:
        return False
    return bool(parsed.is_global)


class FixtureSocket:
    """A deterministic in-process provider. It never touches the network."""

    def __init__(self, frames):
        self.frames = list(frames)
        self.index = 0
        self.closed = False

    def settimeout(self, _):
        return None

    def connect(self, _):
        return None

    def sendall(self, _):
        return None

    def recv(self, size):
        if self.index >= len(self.frames):
            return b""
        frame = self.frames[self.index]
        if isinstance(frame, dict) and "bytes" in frame:
            # A partial frame: the provider stops after the given number of bytes.
            if frame["sent"] >= frame["limit"]:
                return b""
            piece = frame["bytes"][frame["sent"]:frame["sent"] + size]
            frame["sent"] += len(piece)
            return piece
        self.index += 1
        return frame[:size]

    def close(self):
        self.closed = True


def receive_frame(stream, limits, budget, handle, deadline) -> bytes:
    """Read one response frame under the frozen byte and time bounds.

    Every chunk is appended to the original on the disk and flushed before the next
    chunk is asked for. A timeout, an end of stream or a broken frame therefore
    keeps every byte that was received: the partial original is never lost.
    """
    raw = bytearray()
    terminator = b"<![CDATA[]]>\n"
    while not raw.endswith(terminator):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Refusal("response hard deadline")
        stream.settimeout(min(1.0, remaining))
        allowance = min(65536, limits["responseBytesPerFrame"] - len(raw),
                        limits["aggregateResponseBytes"] - budget["bytes"])
        if allowance <= 0:
            raise Refusal("response byte budget exhausted before the terminator")
        try:
            piece = stream.recv(allowance)
        except socket.timeout:
            continue
        if not piece:
            raise Refusal("the connection ended before the terminator")
        if len(raw) + len(piece) > limits["responseBytesPerFrame"]:
            raise Refusal("the response frame exceeds the frozen wire limit")
        if budget["bytes"] + len(piece) > limits["aggregateResponseBytes"]:
            raise Refusal("the aggregate response byte budget is exhausted")
        raw.extend(piece)
        budget["bytes"] += len(piece)
        handle.write(piece)
        handle.flush()
        os.fsync(handle.fileno())
    if time.monotonic() > deadline:
        raise Refusal("response hard deadline after the last chunk")
    return bytes(raw)


def decode_frame(raw: bytes, wire) -> dict:
    """Decode one response frame under the frozen profile policy.

    STRICT is preferred. The known accepted FULL_POOL_DIAGNOSTIC_V1_4 profile may
    only interpret the opaque trailer of a compressed frame and it must keep the
    assurance OPAQUE_PROVIDER_TRAILER_UNVERIFIED. A CRC mismatch, a broken wire, a
    wrong identity and an unknown profile are never bypassed.
    """
    try:
        frame = wire.decode_response(raw, "STRICT")
        return {"frame": frame, "responseProfile": "STRICT",
                "checksumAssurance": frame.checksum_assurance, "diagnosticOnly": False}
    except Exception as strict_error:
        try:
            frame = wire.decode_response(raw, "FULL_POOL_DIAGNOSTIC_V1_4")
        except Exception as diagnostic_error:
            raise Refusal("frame refused: STRICT=" + str(strict_error)
                          + " DIAGNOSTIC=" + str(diagnostic_error))
        if frame.checksum_assurance != "OPAQUE_PROVIDER_TRAILER_UNVERIFIED":
            raise Refusal("the diagnostic profile may only carry the opaque trailer")
        if not frame.compressed:
            raise Refusal("the opaque trailer is only known for a compressed frame")
        return {"frame": frame, "responseProfile": "FULL_POOL_DIAGNOSTIC_V1_4",
                "checksumAssurance": frame.checksum_assurance, "diagnosticOnly": True}


# ------------------------------------------------------------------------- the plan


def planned_requests(plan: dict, scenario: str) -> list:
    """The request set of one scenario.

    The minimal vertical fixture is one symbol over two sessions with a cash event;
    the full fixture is the whole frozen 35 frame plan.
    """
    requests = plan["requests"]
    if scenario == "full":
        return list(requests)
    if scenario == "minimal":
        keep = {"LOGIN", "CALENDAR", "BASIC-sh.600000", "RAW-sh.600000",
                "FACTORS-sh.600000", "DIVIDENDS-sh.600000", "LOGOUT"}
        selected = [r for r in requests if r["id"] in keep]
        if len(selected) != len(keep):
            raise Refusal("the minimal scenario is not a subset of the plan")
        return selected
    raise Refusal("unknown scenario")


def window_dates(plan: dict) -> list:
    """The frozen 161 sessions: 160 signal sessions plus the execution date."""
    path = REPO / plan["windowPath"]
    if not path.is_file() or path.is_symlink():
        raise Refusal("window document missing")
    document = strict_json(path.read_bytes())
    dates = list(document["signalSessions"]) + [document["executionDate"]]
    if document.get("signalSessionCount") != 160 or len(dates) != 161:
        raise Refusal("window session count")
    if len(set(dates)) != 161:
        raise Refusal("window session set")
    return dates


# ------------------------------------------------------------------ the fixture data


def synthetic_symbols(plan: dict) -> list:
    return list(plan["symbols"])


def synthetic_basic(symbol: str, index: int) -> list:
    return [symbol, "样本" + symbol[-6:], "1999-01-01", "2026-11-10", "1", "0"]


def synthetic_dividend(symbol: str, date: str) -> list:
    return [symbol, date, date, date, date, date, date, date, date,
            "0.50", "0.42", "0", "", "0"]


def history_rows(symbol: str, dates: list, index: int) -> list:
    rows = []
    for position, date in enumerate(dates):
        base = 10.0 + index + position / 1000.0
        rows.append([date, symbol, "%.3f" % base, "%.3f" % (base + 0.5),
                     "%.3f" % (base - 0.5), "%.3f" % (base + 0.25),
                     "%.3f" % (base - 0.25), str(100000 + position),
                     "%.3f" % (100000.0 + position), "3", "0.50", "1",
                     "0.25", "0"])
    return rows


def history_frame(entry: dict, rows: list) -> bytes:
    arguments = entry["arguments"]
    segments = ["0", "success", entry["method"], "anonymous", "1", "10000",
                json.dumps({"record": rows}, ensure_ascii=False, separators=(",", ":")),
                arguments[0], arguments[1], arguments[2], arguments[3],
                arguments[4], arguments[5]]
    return build_response_frame(entry["responseType"], segments, entry["method"])


DIVIDEND_FIELD_TEXT = ("code, dividPreNoticeDate, dividAgmPumDate, "
                       "dividPlanAnnounceDate, dividPlanDate, \tdividRegistDate, "
                       "dividOperateDate, dividPayDate, dividStockMarketDate, "
                       "dividCashPsBeforeTax, dividCashPsAfterTax, dividStocksPs, "
                       "\tdividCashStock, dividReserveToStockPs")


def dividend_frame(entry: dict, rows: list) -> bytes:
    arguments = entry["arguments"]
    segments = ["0", "success", entry["method"], "anonymous", "1", "10000",
                json.dumps({"record": rows}, ensure_ascii=False, separators=(",", ":")),
                arguments[0], arguments[1], arguments[2], DIVIDEND_FIELD_TEXT]
    return build_response_frame(entry["responseType"], segments, entry["method"])


def build_fixture_frames(requests: list, scenario: str, plan: dict) -> list:
    """Build the deterministic fixture responses of one scenario.

    The fixture is a synthetic provider, not a market publication. It exists to
    exercise the wire, the persistence, the readback and the negative controls.
    """
    dates = window_dates(plan)
    symbols = synthetic_symbols(plan)
    if scenario == "minimal":
        dates = dates[:2]
        symbols = symbols[:1]
    calendar_rows = [[date, "1"] for date in dates]
    frames = []
    for entry in requests:
        method = entry["method"]
        arguments = entry.get("arguments", [])
        if method == "login":
            segments = ["0", "success", "login", "anonymous"]
        elif method == "logout":
            segments = ["0", "success", "logout", "anonymous"]
        elif method == "query_trade_dates":
            segments = ["0", "success", method, "anonymous", "1", "10000",
                        json.dumps({"record": calendar_rows}, ensure_ascii=False,
                                   separators=(",", ":")),
                        arguments[0], arguments[1], "calendar_date, is_trading_day"]
        elif method == "query_stock_basic":
            symbol = arguments[0]
            index = symbols.index(symbol) if symbol in symbols else 0
            segments = ["0", "success", method, "anonymous", "1", "10000",
                        json.dumps({"record": [synthetic_basic(symbol, index)]},
                                   ensure_ascii=False, separators=(",", ":")),
                        symbol, arguments[1],
                        "code, code_name, ipoDate, outDate, type, status"]
        elif method == "query_history_k_data_plus":
            symbol = arguments[0]
            index = symbols.index(symbol) if symbol in symbols else 0
            frames.append(history_frame(entry, history_rows(symbol, dates, index)))
            continue
        elif method == "query_adjust_factor":
            symbol = arguments[0]
            event = dates[len(dates) // 2]
            rows = [[symbol, event, "1.000", "1.000", "1.000"]]
            segments = ["0", "success", method, "anonymous", "1", "10000",
                        json.dumps({"record": rows}, ensure_ascii=False,
                                   separators=(",", ":")),
                        symbol, arguments[1], arguments[2],
                        "code,dividOperateDate,foreAdjustFactor,backAdjustFactor,"
                        "adjustFactor"]
        elif method == "query_dividend_data":
            symbol = arguments[0]
            event = dates[len(dates) // 2]
            frames.append(dividend_frame(entry, [synthetic_dividend(symbol, event)]))
            continue
        else:
            raise Refusal("no fixture for " + method)
        frames.append(build_response_frame(entry["responseType"], segments, method))
    return frames


def build_response_frame(response_type: str, segments: list, method: str) -> bytes:
    """One provider frame, in the exact layout of the frozen protocol."""
    header = "00.9.10\x01" + response_type + "\x01" + str(len("")).rjust(10, "0")
    body = "\x01".join(segments)
    payload = body.encode("utf-8")
    if response_type == "96":
        compressed = zlib.compress(payload, 6)
        header = "00.9.10\x01" + response_type + "\x01" + str(len(compressed)).rjust(10, "0")
        frame = header.encode("ascii") + compressed
        trailer = b"\x01" + str(zlib.crc32(header.encode("ascii") + compressed)
                                & 0xFFFFFFFF).encode("ascii") + b"\n"
        return frame + trailer + b"<![CDATA[]]>\n"
    header = "00.9.10\x01" + response_type + "\x01" + str(len(body)).rjust(10, "0")
    frame = header.encode("ascii") + payload
    trailer = b"\x01" + str(zlib.crc32(frame) & 0xFFFFFFFF).encode("ascii")
    return frame + trailer + b"<![CDATA[]]>\n"


# ------------------------------------------------------------------------- the capture


def exclusive_write(path: Path, data: bytes) -> None:
    if path.exists() or path.is_symlink():
        raise Refusal("refuse to overwrite " + path.name)
    with path.open("xb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def capture(plan: dict, mode: str, job: str, out: Path, scenario: str,
            frames_override=None, strict_root: bool = True) -> dict:
    """Run one bounded session and persist every original."""
    if mode == "live":
        if scenario != "full":
            raise Refusal("live scenario must be full: exact 35-frame request set")
        require_live_runtime()
        load_live_gate(plan, source_closure())
    if mode == "live" and job != plan["liveJob"]:
        raise Refusal("live job binding")
    if mode == "fixture" and job not in ALLOWED_JOBS:
        raise Refusal("the fixture job is not in the explicit job set")
    if strict_root:
        if str(out) != OUTPUT_ROOT:
            raise Refusal("fixed output path")
    elif not str(out).startswith("/work/"):
        raise Refusal("the output path must be inside the sandbox work area")
    if out.exists() or out.is_symlink():
        raise Refusal("the output directory already exists")
    out.mkdir(parents=True)
    wire = load_wire()
    requests = planned_requests(plan, scenario)
    limits = plan["limits"]
    closure = source_closure()
    summary = {
        "schemaVersion": "elg.free-minimal-data.capture.v1",
        "stageId": plan["stageId"],
        "jobId": job,
        "nativeJob": os.environ.get("FAMS_FREE_MINIMAL_JOB", job),
        "mode": mode,
        "scenario": scenario,
        "planSha256": PLAN_SHA,
        "contractSha256": CONTRACT_SHA,
        "sourceClosure": closure,
        "sourceClosureSha256": closure_sha(closure),
        "dnsCalls": 0,
        "connectCalls": 0,
        "framesAttempted": 0,
        "framesPlanned": len(requests),
        "responseBytes": 0,
        "limits": limits,
        "provider": plan["provider"],
        "transportAuthenticated": False,
        "dataOrigin": ("SYNTHETIC_FIXTURE_NOT_REAL_MARKET_DATA" if mode == "fixture"
                       else "REAL_PROVIDER_BYTES"),
        "envelopes": [],
        "notAttempted": [],
        "error": None,
        "formalDataAccepted": False,
        "performanceAuthorized": False,
        "productionAuthorized": False,
    }
    ledger = []

    def event(record):
        with (out / "events.jsonl").open("ab") as handle:
            handle.write(canonical(record) + b"\n")
            handle.flush()
            os.fsync(handle.fileno())

    def ledger_append(record):
        ledger.append(record)
        with (out / "attempt-ledger.jsonl").open("ab") as handle:
            handle.write(canonical(record) + b"\n")
            handle.flush()
            os.fsync(handle.fileno())

    budget = {"bytes": 0}
    stream = None
    try:
        if mode == "fixture":
            frames = frames_override if frames_override is not None else build_fixture_frames(
                requests, scenario, plan)
            stream = FixtureSocket(frames)
            summary["peerAddress"] = "FIXTURE_NO_NETWORK"
        else:
            provider = plan["provider"]
            summary["dnsCalls"] = 1
            event({"event": "DNS_ATTEMPT", "host": provider["host"], "port": provider["port"]})
            address = select_public_address(provider["host"], provider["port"])
            family = socket.AF_INET6 if ":" in address else socket.AF_INET
            stream = socket.socket(family, socket.SOCK_STREAM)
            summary["peerAddress"] = address
            summary["connectCalls"] = 1
            event({"event": "CONNECT_ATTEMPT", "address": address, "port": provider["port"]})
            stream.settimeout(limits["connectSeconds"])
            stream.connect((address, provider["port"]))
        logout_timestamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d%H%M%S")
        for entry in requests:
            envelope = {
                "requestId": entry["id"],
                "method": entry["method"],
                "mode": mode,
                "observedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "historicalAvailableAt": None,
                "requestPath": entry["id"] + ".request",
                "requestSha256": None,
                "responsePath": entry["id"] + ".response.partial",
                "responseSha256": None,
                "responseBytes": 0,
                "completeCapture": False,
                "responseType": entry["responseType"],
                "responseProfile": None,
                "checksumAssurance": None,
                "transportAuthenticated": False,
                "status": "NOT_ATTEMPTED",
                "error": None,
                "rawFieldText": None,
                "rawTokens": None,
                "fieldNames": None,
                "rowCount": None,
                "cellsSha256": None,
            }
            request = request_bytes(entry, wire, logout_timestamp)
            envelope["requestSha256"] = digest(request)
            exclusive_write(out / envelope["requestPath"], request)
            summary["framesAttempted"] += 1
            ledger_append({"ordinal": summary["framesAttempted"], "requestId": entry["id"],
                           "method": entry["method"], "phase": "REQUEST_SENT",
                           "requestSha256": envelope["requestSha256"],
                           "responseBytes": 0, "error": None})
            event({"event": "FRAME_ATTEMPT", "id": entry["id"], "method": entry["method"],
                   "ordinal": summary["framesAttempted"]})
            raw = bytearray()
            deadline = time.monotonic() + limits["responseSeconds"]
            try:
                if mode == "live":
                    stream.settimeout(1)
                    stream.sendall(request)
                with (out / envelope["responsePath"]).open("xb") as handle:
                    piece = receive_frame(stream, limits, budget, handle, deadline)
                    raw.extend(piece)
                if time.monotonic() > deadline:
                    raise Refusal("response hard deadline before the parse")
                decoded = decode_frame(bytes(raw), wire)
                frame = decoded["frame"]
                if frame.message_type != entry["responseType"]:
                    raise Refusal("the response type does not answer the request")
                observation = parse_response_body(frame, entry["method"])
                if observation.get("status") != "OK":
                    raise Refusal("the provider reported " + observation.get("errorCode", "?"))
                problem = identity_mismatch(entry, observation)
                if problem:
                    raise Refusal("the response does not answer the request: " + problem)
                rows = []
                if entry["method"] not in ("login", "logout"):
                    rows = parse_record_rows(observation["dataText"])
                    expected = expected_fields_of_request(entry)
                    if expected is not None and tuple(observation["fieldNames"]) != expected:
                        raise Refusal("the response field set does not match the request")
                    if method_field_mismatch(entry, observation, wire):
                        raise Refusal("the response field set is not the accepted profile")
                    if len(rows) > int(entry.get("perPage", 10000)):
                        raise Refusal("response exceeds the single-page bound")
                    if any(len(row) != len(observation["fieldNames"]) for row in rows):
                        raise Refusal("response row width differs from fields")
                    problem = echo_mismatch(entry, observation.get("echo"))
                    if problem:
                        raise Refusal("the response does not answer the request: " + problem)
                    problem = identity_mismatch(entry, observation)
                    if problem:
                        raise Refusal("the response does not answer the request: " + problem)
                    if len(rows) >= int(entry.get("perPage", 10000)):
                        # The single page limit was reached: the terminal of the
                        # result is not proven and the provider is never asked again.
                        envelope["terminalUnproven"] = True
                if time.monotonic() > deadline:
                    raise Refusal("response hard deadline before the completion mark")
                envelope.update({
                    "status": "OK",
                    "terminalUnproven": envelope.get("terminalUnproven", False),
                    "responseProfile": decoded["responseProfile"],
                    "checksumAssurance": decoded["checksumAssurance"],
                    "diagnosticOnly": decoded["diagnosticOnly"],
                    "rawFieldText": observation.get("rawFieldText"),
                    "rawTokens": observation.get("rawTokens"),
                    "fieldNames": observation.get("fieldNames"),
                    "rowCount": len(rows),
                    "cellsSha256": digest(canonical(rows)),
                    "echo": observation.get("echo"),
                })
                target = entry["id"] + ".response"
                os.rename(out / envelope["responsePath"], out / target)
                envelope["responsePath"] = target
                envelope["completeCapture"] = True
            except Exception as error:  # the raw original stays on disk
                envelope["status"] = "FAILED"
                envelope["error"] = type(error).__name__ + ": " + str(error)
            # recv may have failed after persisting several chunks. The physical
            # original, rather than the return value of receive_frame, is charged.
            persisted = out / envelope["responsePath"]
            if not persisted.exists():
                exclusive_write(persisted, b"")
            raw = persisted.read_bytes()
            envelope["responseSha256"] = digest(bytes(raw))
            envelope["responseBytes"] = len(raw)
            summary["responseBytes"] += len(raw)
            exclusive_write(out / (entry["id"] + ".envelope.json"), canonical(envelope))
            summary["envelopes"].append(envelope)
            ledger_append({"ordinal": summary["framesAttempted"], "requestId": entry["id"],
                           "method": entry["method"], "phase": "FRAME_FINISHED",
                           "status": envelope["status"],
                           "responseSha256": envelope["responseSha256"],
                           "responseBytes": envelope["responseBytes"],
                           "error": envelope["error"]})
            if envelope["error"]:
                summary["error"] = "FRAME_FAILED:" + entry["id"]
                break
    except Exception as error:
        summary["error"] = type(error).__name__ + ": " + str(error)
        event({"event": "SESSION_FAILED", "error": summary["error"]})
    finally:
        # Every planned request that was not attempted is listed, also when the
        # session failed before the first frame.
        attempted = {envelope["requestId"] for envelope in summary["envelopes"]}
        for entry in requests:
            if entry["id"] in attempted:
                continue
            record = {"requestId": entry["id"], "method": entry["method"],
                      "status": "NOT_ATTEMPTED",
                      "reason": "the session stopped at " + str(summary["error"])}
            if record not in summary["notAttempted"]:
                summary["notAttempted"].append(record)
                ledger_append({"ordinal": None, "requestId": entry["id"],
                               "method": entry["method"], "phase": "NOT_ATTEMPTED",
                               "status": "NOT_ATTEMPTED", "error": record["reason"]})
        if stream is not None:
            try:
                stream.close()
            except OSError:
                pass
    summary["attemptLedger"] = ledger
    summary["attemptLedgerSha256"] = digest(canonical(ledger))
    exclusive_write(out / "summary.json", canonical(summary))
    return summary


def identity_mismatch(entry: dict, observation: dict) -> str:
    """The response must answer the exact request that was sent.

    The method, the anonymous user, the page and the per page count are bound to
    the request; a response of another identity is not a complete answer.
    """
    if observation.get("method") != entry["method"]:
        return "the response method is " + repr(observation.get("method"))
    if observation.get("userId") != "anonymous":
        return "the response user is not the anonymous user"
    if entry["method"] in ("login", "logout"):
        return ""
    segments = observation.get("bodySegments") or []
    if len(segments) < 6:
        return "the response does not carry the page and the per page count"
    if segments[4] != str(entry.get("page", 1)):
        return "the response page is " + repr(segments[4])
    if segments[5] != str(entry.get("perPage", 10000)):
        return "the response per page count is " + repr(segments[5])
    return ""


def method_field_mismatch(entry: dict, observation: dict, wire) -> bool:
    """The declared field set must be the accepted profile of the method."""
    method = entry["method"]
    if method in ("login", "logout"):
        return False
    try:
        profile = field_profile(method, wire)
    except Refusal:
        return True
    return tuple(observation["fieldNames"]) != tuple(profile)


# --------------------------------------------------------------------- the live gate


def load_gate_proof(plan: dict, closure: list) -> dict:
    """The engineering acceptance and the final native evidence of this stage.

    Both documents are published by Codex. This stage never creates them. The
    physical hash, the pass state, the closure and the capability boundary of both
    are checked before any name resolution.
    """
    engineering_raw = read_doc(ENGINEERING_ACCEPTANCE_NAME)
    engineering = strict_json(engineering_raw)
    if engineering.get("schemaVersion") != "elg.free-minimal.engineering-acceptance.v1":
        raise Refusal("the engineering acceptance schema")
    if engineering.get("stageId") != plan["stageId"]:
        raise Refusal("the engineering acceptance stage")
    if engineering.get("verdict") != "ACCEPTED_ENGINEERING":
        raise Refusal("the engineering acceptance verdict")
    if canonical(engineering.get("sourceClosure")) != canonical(closure):
        raise Refusal("the engineering acceptance source closure drifted")
    if engineering.get("sourceClosureSha256") != closure_sha(closure):
        raise Refusal("the engineering acceptance closure digest")
    if engineering.get("nativeEvidencePath") != NATIVE_EVIDENCE_NAME:
        raise Refusal("the engineering acceptance native evidence path")
    native_raw = read_doc(NATIVE_EVIDENCE_NAME)
    if digest(native_raw) != engineering.get("nativeEvidenceSha256"):
        raise Refusal("the native evidence physical hash")
    native = strict_json(native_raw)
    if native.get("schemaVersion") != "elg.free-minimal.native-evidence.v1":
        raise Refusal("the native evidence schema")
    if native.get("stageId") != plan["stageId"]:
        raise Refusal("the native evidence stage")
    if native.get("sourceClosureSha256") != closure_sha(closure):
        raise Refusal("the native evidence closure digest")
    for key in ("fixturePassed", "selftestPassed", "newProcessReadbackPassed",
                "cleanupVerified"):
        if native.get(key) is not True:
            raise Refusal("the native evidence does not prove " + key)
    if any(native.get(key) is not False for key in ("formalDataAccepted",
                                                   "performanceAuthorized",
                                                   "productionAuthorized")):
        raise Refusal("the native evidence claims a capability that is closed")
    references = native.get("reportReferences")
    if not isinstance(references, list) or not references:
        raise Refusal("the native evidence carries no report reference")
    for reference in references:
        if not isinstance(reference, dict) or "path" not in reference \
                or "sha256" not in reference:
            raise Refusal("a native evidence report reference is malformed")
        if not re.fullmatch("[0-9a-f]{64}", str(reference["sha256"])):
            raise Refusal("a native evidence report reference has no digest")
    return {"engineering": engineering, "engineeringSha256": digest(engineering_raw),
            "native": native, "nativeSha256": digest(native_raw)}


def validate_gate(gate: dict, plan: dict, closure: list) -> dict:
    """The gate that Codex signs. Only the fields of the frozen brief are required.

    The gate is not created here. It is read from the fixed path that the checkpoint
    binds. A missing gate, a drifting closure or a wrong job is a refusal that
    happens before any name resolution.
    """
    if datetime.datetime.now(datetime.timezone.utc) >= datetime.datetime.fromisoformat(plan["deadlineUtc"].replace("Z", "+00:00")):
        raise Refusal("stage live deadline expired")
    if any(gate.get(k, False) is not False for k in ("formalDataAccepted", "performanceAuthorized", "productionAuthorized")):
        raise Refusal("live gate capability boundary")
    required = ("stageId", "jobId", "planSha256", "sourceClosure", "closureSha256",
                "engineeringReceiptSha256")
    for key in required:
        if key not in gate:
            raise Refusal("the live gate lacks " + key)
    if gate["stageId"] != plan["stageId"]:
        raise Refusal("the live gate stage")
    if gate["jobId"] != plan["liveJob"]:
        raise Refusal("the live gate job")
    if gate["planSha256"] != PLAN_SHA:
        raise Refusal("the live gate plan")
    if canonical(gate["sourceClosure"]) != canonical(closure):
        raise Refusal("the live gate source closure drifted")
    if gate["closureSha256"] != closure_sha(closure):
        raise Refusal("the live gate closure digest")
    if not isinstance(gate["engineeringReceiptSha256"], str) or \
            not re.fullmatch("[0-9a-f]{64}", gate["engineeringReceiptSha256"]):
        raise Refusal("the live gate engineering receipt")
    # The engineering receipt of the gate is the physical file of the engineering
    # acceptance, and that acceptance binds the final native evidence.
    proof = load_gate_proof(plan, closure)
    if gate["engineeringReceiptSha256"] != proof["engineeringSha256"]:
        raise Refusal("the live gate engineering receipt is not the engineering acceptance")
    return gate


def load_live_gate(plan: dict, closure: list) -> dict:
    fields = checkpoint_fields()
    name = fields.get("freeMinimalLiveGate")
    sha = fields.get("freeMinimalLiveGateSha256")
    if not name or name == "none" or not sha or sha == "none":
        raise Refusal("NO_LIVE_GATE")
    if name != GATE_NAME:
        raise Refusal("the live gate path is not the frozen one")
    raw = read_doc(name, sha, 1048576)
    return validate_gate(strict_json(raw), plan, closure)


def preflight(mode: str, job: str) -> str:
    fields = checkpoint_fields()
    if fields.get("freeMinimalPlanSha256") != PLAN_SHA:
        raise Refusal("checkpoint plan digest")
    if fields.get("freeMinimalContractSha256") != CONTRACT_SHA:
        raise Refusal("checkpoint contract digest")
    if fields.get("freeMinimalPlan") != PLAN_NAME:
        raise Refusal("checkpoint plan name")
    if fields.get("freeMinimalContract") != CONTRACT_NAME:
        raise Refusal("checkpoint contract name")
    contract = read_doc(CONTRACT_NAME, CONTRACT_SHA)
    if not contract.startswith(b"# "):
        raise Refusal("contract document")
    plan = load_plan()
    closure = source_closure()
    if mode == "live":
        if job != plan["liveJob"]:
            raise Refusal("live job binding")
        load_live_gate(plan, closure)
    else:
        if job not in (FIXTURE_JOB, R1_FIXTURE_JOB, CODEX_FIXTURE_JOB):
            raise Refusal("fixture job binding")
    return PLAN_NAME


# --------------------------------------------------------------------- the self test

def require_live_runtime():
    """A gate never authorizes an unisolated host entrypoint."""
    status = Path("/proc/self/status").read_text()
    uid_map = Path("/proc/self/uid_map").read_text().split()
    if (REPO != Path("/repo") or os.getpid() != 1
            or os.environ.get("FAMS_FREE_MINIMAL_SANDBOX") != "live"
            or len(uid_map) != 3 or uid_map[2] != "1"
            or "NoNewPrivs:\t1" not in status
            or not re.search(r"^CapEff:\s+0+$", status, re.M)
            or not (os.statvfs("/repo").f_flag & os.ST_RDONLY)):
        raise Refusal("live capture requires the provider-bound isolated runtime")


def run_self_test(out: Path) -> dict:
    """The acceptance controls of the frozen contract.

    Every control runs the real capture and the real qualifier in a separate
    process. Nothing here touches the network.
    """
    if not str(out).startswith("/work/"):
        raise Refusal("self test output path")
    out.mkdir(parents=True, exist_ok=True)
    plan = load_plan()
    wire = load_wire()
    results = []

    def record(name, expected, actual, detail):
        results.append({"control": name, "expected": expected, "actual": actual,
                        "passed": expected == actual, "detail": detail})

    def capture_into(name, mode="fixture", scenario="full", frames_override=None,
                     request_mutator=None):
        target = out / name
        if target.exists():
            raise Refusal("self test directory exists")
        if request_mutator is not None:
            mutated = json.loads(json.dumps(plan))
            request_mutator(mutated)
            local_plan = mutated
        else:
            local_plan = plan
        summary = capture(local_plan, mode, local_plan["fixtureJob"], target,
                          scenario, frames_override, strict_root=False)
        return summary, target

    def read_qualification(directory, result):
        path = directory / "qualification.json"
        if not path.is_file():
            raise Refusal("the qualifier did not write its report: "
                          + result.stderr.strip()[-600:])
        return json.loads(path.read_text())

    def qualify(directory, mode="fixture"):
        command = [sys.executable, "-B", str(REPO / QUALIFIER_RELATIVE),
                   "--mode=qualify", "--out=" + str(directory), "--expected=" + mode]
        completed = subprocess.run(command, capture_output=True, text=True)
        if completed.returncode == 0:
            command[3] = "--mode=readback"
            return subprocess.run(command, capture_output=True, text=True)
        return completed

    # 0: the sandbox cleanup probe of the launcher. It is the receipt that a timeout
    # left no descendant behind.
    probe = Path("/work/sandbox-cleanup-probe.json")
    verified = False
    if probe.is_file():
        try:
            verified = json.loads(probe.read_text()).get("cleanupVerified") is True
        except ValueError:
            verified = False
    record("sandbox_timeout_leaves_no_descendant", True, verified,
           {"probePath": str(probe), "present": probe.is_file()})

    rejected_output = out / "forbidden-live-minimal"
    try:
        capture(plan, "live", LIVE_JOB, rejected_output, "minimal", strict_root=False)
        exact_set_rejected = False
    except Refusal as error:
        exact_set_rejected = "must be full" in str(error) and not rejected_output.exists()
    record("live_minimal_refused_before_any_output", True, exact_set_rejected, {})

    # 1: the minimal vertical fixture, one symbol, two sessions, one cash event.
    summary, directory = capture_into("minimal", scenario="minimal")
    record("minimal_capture_complete", True,
           summary["error"] is None and len(summary["envelopes"]) == 7,
           {"frames": len(summary["envelopes"]), "error": summary["error"]})
    result = qualify(directory)
    record("minimal_new_process_readback", 0, result.returncode,
           {"stdout": result.stdout[-400:], "stderr": result.stderr[-1500:]})
    minimal = read_qualification(directory, result)
    record("minimal_denominator_kept", 8, len(minimal["symbols"]),
           {"symbols": [s["symbol"] for s in minimal["symbols"]]})
    record("minimal_mechanism_replay_not_ready", False,
           minimal["capabilities"]["mechanismReplayReady"],
           {"capabilities": minimal["capabilities"]})
    record("minimal_intraday_unknown", True,
           minimal["capabilities"]["intradayOrderUnknown"], {})

    # 2: the full 35 frame fixture.
    summary, directory = capture_into("full", scenario="full")
    record("full_capture_35_frames", 35, len(summary["envelopes"]),
           {"error": summary["error"], "bytes": summary["responseBytes"]})
    record("full_no_network", 0, summary["dnsCalls"] + summary["connectCalls"], {})
    result = qualify(directory)
    record("full_new_process_readback", 0, result.returncode,
           {"stdout": result.stdout[-400:], "stderr": result.stderr[-1500:]})
    full = read_qualification(directory, result)
    record("full_price_window_complete", True,
           full["capabilities"]["priceWindowComplete"], {})
    record("full_calendar_exact", True, full["capabilities"]["calendarExact"], {})
    record("full_denominator_8", 8, len(full["symbols"]), {})
    record("full_identity_status_complete", True,
           full["capabilities"]["identityStatusComplete"], {})
    record("full_corporate_actions_complete", False,
           full["capabilities"]["corporateActionsComplete"], {})
    record("full_every_symbol_price_window_complete", True,
           all(item["priceWindowComplete"] for item in full["symbols"]),
           {"symbols": [(item["symbol"], item["priceWindowComplete"])
                        for item in full["symbols"]]})
    record("full_units_and_facts_not_complete", False,
           full["capabilities"]["requiredUnitsAndFactsComplete"],
           {"unknowns": full["unknowns"][:6]})
    record("full_reused_inputs_verified", True,
           full["reusedInputs"]["verification"]["allVerified"], {})
    record("full_tdx_fixed_codes_extracted", 8,
           full["reusedInputs"]["tdxFixedCodeExtraction"]["recordCount"], {})
    record("full_tencent_cross_check", True,
           len(full["reusedInputs"]["tencentTdxPriceCrossCheck"]) > 0,
           {"cross": full["reusedInputs"]["tencentTdxPriceCrossCheck"][:8]})
    record("full_mechanism_replay_not_ready", False,
           full["capabilities"]["mechanismReplayReady"],
           {"gaps": full["gaps"][:8]})

    # 3: the negative controls of the frozen contract.
    def control_frames(kind):
        requests = planned_requests(plan, "full")
        dates = window_dates(plan)
        symbols = synthetic_symbols(plan)
        frames = build_fixture_frames(requests, "full", plan)
        index_of = {entry["id"]: index for index, entry in enumerate(requests)}
        raw_id = "RAW-sh.600519"
        dividend_id = "DIVIDENDS-sh.600519"
        if kind in ("missing_bar", "duplicate_date", "wrong_code", "nan_cell",
                    "negative_volume", "illegal_ohlc", "illegal_state"):
            entry = requests[index_of[raw_id]]
            rows = history_rows(raw_id.split("-")[1], dates, symbols.index("sh.600519"))
            if kind == "missing_bar":
                rows = rows[:-1]
            elif kind == "duplicate_date":
                rows[1] = list(rows[0])
            elif kind == "wrong_code":
                rows[0][1] = "sh.600000"
            elif kind == "nan_cell":
                rows[0][2] = "NaN"
            elif kind == "negative_volume":
                rows[0][7] = "-1"
            elif kind == "illegal_state":
                rows[0][11] = "2"
                rows[0][13] = "2"
            elif kind == "illegal_ohlc":
                rows[0][3] = "%.3f" % (float(rows[0][4]) - 1.0)
            frames[index_of[raw_id]] = history_frame(entry, rows)
        elif kind == "empty_dividend":
            frames[index_of[dividend_id]] = dividend_frame(requests[index_of[dividend_id]], [])
        elif kind == "future_event":
            entry = requests[index_of[dividend_id]]
            future = "2027-06-01"
            frames[index_of[dividend_id]] = dividend_frame(
                entry, [[entry["arguments"][0]] + [future] * 8
                        + ["0.50", "0.42", "0", "", "0"]])
        elif kind == "truncated":
            frame = frames[index_of[raw_id]]
            frames[index_of[raw_id]] = frame[:len(frame) // 2]
        elif kind == "broken_crc":
            position = index_of["DIVIDENDS-sh.600519"]
            frame = bytearray(frames[position])
            marker = frame.rfind(b"\x01", 0, len(frame) - 13)
            frame[marker + 1] = ord("7") if frame[marker + 1] != ord("7") else ord("8")
            frames[position] = bytes(frame)
        else:
            raise Refusal("unknown control " + kind)
        return frames

    # Each control asserts the fact that the injected defect must destroy and that
    # the other seven symbols of the denominator must survive.
    for name, kind, symbol, capability, gap_code in (
            ("missing_bar_not_ready", "missing_bar", "sh.600519",
             "priceWindowComplete", "MISSING_SESSIONS"),
            ("duplicate_date_not_ready", "duplicate_date", "sh.600519",
             "priceWindowComplete", "A_DATE_APPEARS_TWICE"),
            ("wrong_code_not_ready", "wrong_code", "sh.600519",
             "priceWindowComplete", "ROW_CODE_DOES_NOT_MATCH_THE_REQUESTED_SYMBOL"),
            ("nan_cell_not_ready", "nan_cell", "sh.600519",
             "priceWindowComplete", "A_NUMERIC_CELL_IS_NAN_OR_NOT_A_NUMBER"),
            ("negative_volume_not_ready", "negative_volume", "sh.600519",
             "priceWindowComplete", "VOLUME_IS_NEGATIVE"),
            ("illegal_ohlc_not_ready", "illegal_ohlc", "sh.600519",
             "priceWindowComplete", "OHLC_ORDER_IS_ILLEGAL"),
            ("illegal_state_not_ready", "illegal_state", "sh.600519",
             "priceWindowComplete", "TRADESTATUS_IS_NOT_A_LEGAL_VALUE"),
            ("empty_dividend_not_complete", "empty_dividend", "sh.600519",
             "corporateActionsComplete", "EMPTY_DIVIDEND_TABLE_IS_NOT_ABSENCE_EVIDENCE"),
            ("future_event_not_used", "future_event", "sh.600519",
             "corporateActionsComplete", "NO_IN_WINDOW_CASH_EVENT_COULD_BE_PROVEN")):
        frames = control_frames(kind)
        summary, directory = capture_into(name, frames_override=frames)
        result = qualify(directory)
        if result.returncode != 0:
            record(name + "_unexpected_readback_failure", 0, result.returncode, {"stderr": result.stderr[-400:]})
            continue
        qualification = json.loads((directory / "qualification.json").read_text())
        reports = {item["symbol"]: item for item in qualification["symbols"]}
        target = reports.get(symbol, {})
        record(name + "_defect_detected", False, target.get(capability),
               {"symbol": symbol, "gaps": target.get("gaps", [])[:8]})
        record(name + "_gap_named", True,
               any(gap.startswith(gap_code) for gap in target.get("gaps", [])),
               {"expectedGap": gap_code, "gaps": target.get("gaps", [])[:8]})
        survivors = [item for item in qualification["symbols"] if item["symbol"] != symbol]
        record(name + "_other_symbols_survive", True,
               all(item[capability] == next(original[capability] for original in full["symbols"] if original["symbol"] == item["symbol"]) for item in survivors),
               {"survivors": [(item["symbol"], item[capability]) for item in survivors]})
        record(name + "_denominator_kept", 8, len(qualification["symbols"]), {})
        record(name + "_mechanism_not_ready", False,
               qualification["capabilities"]["mechanismReplayReady"], {})

    for name, kind in (("truncated_frame_partial", "truncated"),
                       ("crc_mismatch_partial", "broken_crc")):
        frames = control_frames(kind)
        summary, directory = capture_into(name, frames_override=frames)
        record(name, True, summary["error"] is not None,
               {"error": summary["error"]})
        record(name + "_partial_kept", True,
               summary["envelopes"][-1]["responseBytes"] > 0
               if summary["envelopes"] else False, {"error": summary["error"]})
        record(name + "_not_attempted_listed", True,
               len(summary["notAttempted"]) > 0,
               {"notAttempted": len(summary["notAttempted"])})

    # 4: the readback must refuse a tampered original, a tampered row and a
    #    tampered summary.
    summary, directory = capture_into("tamper", scenario="full")
    original = directory / "RAW-sh.600519.response"
    raw = bytearray(original.read_bytes())
    raw[-20] = (raw[-20] + 1) % 256
    original.write_bytes(bytes(raw))
    result = qualify(directory)
    record("tampered_original_refused", True, result.returncode != 0,
           {"stderr": result.stderr[-300:]})

    summary, directory = capture_into("tamper_row", scenario="full")
    envelope_path = directory / "RAW-sh.600519.envelope.json"
    envelope = json.loads(envelope_path.read_text())
    envelope["rowCount"] = 1
    envelope_path.write_bytes(canonical(envelope))
    result = qualify(directory)
    record("tampered_envelope_refused", True, result.returncode != 0,
           {"stderr": result.stderr[-300:]})

    summary, directory = capture_into("tamper_summary", scenario="full")
    summary_path = directory / "summary.json"
    document = json.loads(summary_path.read_bytes())
    document["responseBytes"] = document["responseBytes"] + 1
    summary_path.write_bytes(canonical(document))
    result = qualify(directory)
    record("tampered_summary_refused", True, result.returncode != 0,
           {"stderr": result.stderr[-300:]})

    # 5: a repeated job must not overwrite the first run.
    summary, directory = capture_into("repeat", scenario="minimal")
    try:
        capture(plan, "fixture", plan["fixtureJob"], directory, "minimal")
        repeated = "OVERWROTE"
    except Refusal as error:
        repeated = "REFUSED"
        detail = str(error)
    record("repeated_job_refused", "REFUSED", repeated, {})

    # 6: the wire codec of the accepted stage must not drift.
    record("accepted_wire_sha", WIRE_SHA, digest((REPO / WIRE_RELATIVE).read_bytes()), {})

    passed = sum(1 for item in results if item["passed"])
    report = {"schemaVersion": "elg.free-minimal-data.self-test.v1",
              "stageId": plan["stageId"], "total": len(results), "passed": passed,
              "failed": len(results) - passed, "controls": results,
              "networkRequests": 0,
              "formalDataAccepted": False, "performanceAuthorized": False,
              "productionAuthorized": False}
    (out / "selftest.json").write_bytes(canonical(report))
    return report


def broken_history_removed():
    """Placeholder removed with the obsolete negative control helpers."""
    raise Refusal("removed")


# ------------------------------------------------------------------------- the entry


def parse_args(argv):
    args = {}
    for item in argv:
        if not item.startswith("--") or "=" not in item:
            raise Refusal("argument")
        key, value = item[2:].split("=", 1)
        if key in args:
            raise Refusal("duplicate argument")
        args[key] = value
    return args


def main(argv):
    args = parse_args(argv)
    mode = args.get("mode")
    if mode == "fixture" or mode == "live":
        if set(args) != {"mode", "job", "out", "scenario"}:
            raise Refusal("capture command")
        plan = load_plan()
        if mode == "live":
            load_live_gate(plan, source_closure())
        summary = capture(plan, mode, args["job"], Path(args["out"]), args["scenario"])
        print(json.dumps({"frames": len(summary["envelopes"]),
                          "error": summary["error"],
                          "responseBytes": summary["responseBytes"]}))
        return 0 if summary["error"] is None else 4
    if mode == "self-test":
        if set(args) != {"mode", "out"}:
            raise Refusal("self test command")
        report = run_self_test(Path(args["out"]))
        print(json.dumps({"total": report["total"], "passed": report["passed"],
                          "failed": report["failed"]}))
        return 0 if report["failed"] == 0 else 4
    raise Refusal("unknown mode")


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (Refusal, ValueError, KeyError, OSError) as error:
        print("FREE_MINIMAL_REFUSED: " + str(error), file=sys.stderr)
        sys.exit(2)
