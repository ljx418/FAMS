#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the private fixture provider.

The server speaks the frozen provider protocol on the private loopback of the isolated
job. It never listens on a public address, it never resolves a name and it never reads a
credential. The dataset is synthetic and it is generated from the request itself, so the
same request always produces the same bytes.

The server also produces the malformed responses of the negative controls: a bad header
length, a missing terminator, a truncated frame, a second concatenated zlib stream, a
decompression bomb and a Chinese error. The relay must refuse every one of them and it
must never hand a malformed frame to the SDK.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import socket
import socketserver
import sys
import threading
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))

import importlib.util

_spec = importlib.util.spec_from_file_location(
    "elg_d1_acquisition_wire", os.path.join(HERE, "elg-d1-acquisition-wire.py")
)
wire = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules["elg_d1_acquisition_wire"] = wire
_spec.loader.exec_module(wire)

TARGET_START = "2005-11-01"
TARGET_END = "2026-10-28"
SESSION_COUNT = 200
CLOSED_COUNT = 60

CALENDAR_FIELDS = wire.CALENDAR_FIELDS
BASIC_FIELDS = wire.BASIC_FIELDS
FACTOR_FIELDS = wire.FACTOR_FIELDS
DIVIDEND_FIELDS = wire.DIVIDEND_FIELDS
HISTORY_FIELDS = wire.HISTORY_FIELDS

# The malformed responses of the negative controls.
SCENARIO_CHINESE_ERROR = "sh.900001"
SCENARIO_BAD_HEADER = "sh.900002"
SCENARIO_TRAILING_STREAM = "sh.900003"
SCENARIO_TRUNCATED = "sh.900004"
SCENARIO_DECOMPRESSION_BOMB = "sh.900005"
SCENARIO_MISSING_TERMINATOR = "sh.900006"
SCENARIO_BAD_BODY_LENGTH = "sh.900007"
SCENARIO_CONFLICT = "sh.900008"
SCENARIO_CODES = (
    SCENARIO_CHINESE_ERROR,
    SCENARIO_BAD_HEADER,
    SCENARIO_TRAILING_STREAM,
    SCENARIO_TRUNCATED,
    SCENARIO_DECOMPRESSION_BOMB,
    SCENARIO_MISSING_TERMINATOR,
    SCENARIO_BAD_BODY_LENGTH,
)


def fixture_response(message_type,body,compress=None):
    return wire.encode_response(message_type,body,compress,with_crc=True)

def _digest(value: str) -> int:
    return int(hashlib.sha256(value.encode("utf-8")).hexdigest()[:8], 16)


def build_calendar() -> list[tuple[str, str]]:
    """The synthetic calendar: a fixed number of sessions and closed days."""
    sessions: list[datetime.date] = []
    closed: list[datetime.date] = []
    current = datetime.date.fromisoformat(TARGET_START)
    end = datetime.date.fromisoformat(TARGET_END)
    index = 0
    while current <= end and (len(sessions) < SESSION_COUNT or len(closed) < CLOSED_COUNT):
        if current.weekday() >= 5:
            kind = "closed"
        else:
            kind = "closed" if index % 4 == 0 else "session"
        if kind == "session" and len(sessions) < SESSION_COUNT:
            sessions.append(current)
        elif kind == "closed" and len(closed) < CLOSED_COUNT:
            closed.append(current)
        current += datetime.timedelta(days=1)
        index += 1
    marks = {day: "1" for day in sessions}
    rows = [(day.isoformat(), marks.get(day, "0")) for day in sorted(set(sessions) | set(closed))]
    return rows


CALENDAR_ROWS = build_calendar()
SESSION_DATES = [day for day, flag in CALENDAR_ROWS if flag == "1"]


def build_bars(code: str, adjustflag: str) -> list[list[str]]:
    """The synthetic bars of one code."""
    base = 10.0 + (_digest(code) % 9000) / 100.0
    scale = 1.0 if adjustflag == "3" else 0.5 if adjustflag == "2" else 1.25
    rows: list[list[str]] = []
    for index, day in enumerate(SESSION_DATES):
        open_price = round(base * scale + index * 0.01, 2)
        close_price = round(open_price + 0.05, 2)
        high = round(max(open_price, close_price) + 0.10, 2)
        low = round(min(open_price, close_price) - 0.10, 2)
        volume = 1000 + index * 7
        rows.append([
            day, code, f"{open_price:.2f}", f"{high:.2f}", f"{low:.2f}", f"{close_price:.2f}",
            f"{open_price:.2f}", str(volume), str(volume * 10), adjustflag, "0.01", "1", "0.00", "0",
        ])
    return rows


def build_dividend(code: str, year: str) -> list[list[str]]:
    """The synthetic company action of one report year."""
    if int(year) % 3 == 0:
        return []
    day = f"{year}-06-30"
    cash = f"{(0.1 + (_digest(code) % 30) / 100.0):.4f}"
    return [[code, day, day, day, day, day, day, cash, "0", "0", day]]


def build_factor(code: str) -> list[list[str]]:
    """The synthetic adjustment factor of one code."""
    day = SESSION_DATES[0]
    return [[code, day, "1.0000", "1.0000", "1.0000"]]


def build_listing(code: str) -> list[list[str]]:
    """The synthetic listing of one code."""
    return [[code, "FIXTURE", "2000-01-01", "", "1", "1"]]


class FixtureHandler(socketserver.BaseRequestHandler):
    """One connection of the fixture provider."""

    def handle(self) -> None:
        self.request.settimeout(120.0)
        buffer = bytearray()
        while True:
            try:
                chunk = self.request.recv(65536)
            except OSError:
                return
            if not chunk:
                return
            buffer += chunk
            newline = buffer.find(b"\n")
            if newline < 0:
                if len(buffer) > 8 * 1024 * 1024:
                    return
                continue
            request = bytes(buffer[: newline + 1])
            del buffer[: newline + 1]
            try:
                response = self.build_response(request)
            except Exception as error:  # pragma: no cover - the server never raises outward
                sys.stderr.write(f"fixture-provider error: {error}\n")
                return
            if response is None:
                return
            try:
                self.request.sendall(response)
            except OSError:
                return

    def build_response(self, request: bytes) -> bytes | None:
        """Build the response of one request."""
        try:
            frame = wire.decode_request(request)
        except wire.WireError:
            return fixture_response(
                wire.EXCEPTIONS, wire.build_body(["10004019", "消息格式不正确。", "error", "anonymous"])
            )
        segments = frame.segments
        method = frame.method
        if method == "login":
            return fixture_response(wire.LOGIN_RESPONSE, wire.build_body(["0", "success", "login", "anonymous"]))
        if method == "logout":
            return fixture_response(wire.LOGOUT_RESPONSE, wire.build_body(["0", "success", "logout", "anonymous"]))
        page = 1
        code = ""
        adjustflag = ""
        if method == "query_history_k_data_plus" and len(segments) >= 10:
            page = int(segments[2])
            code = segments[4]
            adjustflag = segments[9]
        elif method in ("query_stock_basic", "query_adjust_factor", "query_dividend_data") and len(segments) >= 5:
            page = int(segments[2])
            code = segments[4]
        elif method == "query_trade_dates" and len(segments) >= 6:
            page = int(segments[2])
        else:
            return fixture_response(
                wire.EXCEPTIONS, wire.build_body(["10004020", "错误的消息类型。", "error", "anonymous"])
            )
        if code in SCENARIO_CODES:
            return self.build_scenario(code, method, page, segments)
        if method == "query_trade_dates":
            rows = [[day, flag] for day, flag in CALENDAR_ROWS]
            return fixture_response(
                wire.TRADEDATES_RESPONSE,
                wire.build_body([
                    "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                    wire.record_json(rows), segments[4], segments[5], CALENDAR_FIELDS,
                ]),
            )
        if method == "query_stock_basic":
            return fixture_response(
                wire.STOCKBASIC_RESPONSE,
                wire.build_body([
                    "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                    wire.record_json(build_listing(code)), code, "FIXTURE", BASIC_FIELDS,
                ]),
            )
        if method == "query_adjust_factor":
            return fixture_response(
                wire.ADJUSTFACTOR_RESPONSE,
                wire.build_body([
                    "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                    wire.record_json((build_factor(code)*10001 if code=="sz.000002" else build_factor(code))[(page-1)*wire.PER_PAGE_COUNT:page*wire.PER_PAGE_COUNT]), code, segments[5], segments[6], FACTOR_FIELDS,
                ]),
            )
        if method == "query_dividend_data":
            return fixture_response(
                wire.DIVIDEND_RESPONSE,
                wire.build_body([
                    "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                    wire.record_json(build_dividend(code, segments[5])), code, segments[5], segments[6],
                    DIVIDEND_FIELDS,
                ]),
            )
        rows = build_bars(code, adjustflag)
        start = (page - 1) * wire.PER_PAGE_COUNT
        page_rows = rows[start: start + wire.PER_PAGE_COUNT]
        return fixture_response(
            wire.GETKDATAPLUS_RESPONSE,
            wire.build_body([
                "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                wire.record_json(page_rows), code, HISTORY_FIELDS, segments[6], segments[7], segments[8],
                adjustflag,
            ]),
        )

    def build_scenario(self, code: str, method: str, page: int, segments: list[str]) -> bytes | None:
        """The malformed responses of the negative controls."""
        if code == SCENARIO_BAD_HEADER:
            body = wire.build_body(["0", "success", method, "anonymous", "1", "1", wire.record_json([])])
            header = f"{wire.CLIENT_VERSION}\x01{wire.GETKDATAPLUS_RESPONSE}\x01{'0000009999'}"
            return header.encode("utf-8") + body.encode("utf-8") + wire.TERMINATOR
        if code == SCENARIO_BAD_BODY_LENGTH:
            body = wire.build_body(["0", "success", method, "anonymous", "1", "1", wire.record_json([])])
            header = f"{wire.CLIENT_VERSION}\x01{wire.TRADEDATES_RESPONSE}\x01{'0000000007'}"
            return header.encode("utf-8") + body.encode("utf-8") + wire.TERMINATOR
        if code == SCENARIO_TRAILING_STREAM:
            body = wire.build_body(["0", "success", method, "anonymous", "1", "1", wire.record_json([])])
            payload = wire.zlib.compress(body.encode("utf-8"), 6) + wire.zlib.compress(b"second-stream", 6)
            header = wire.build_header(wire.GETKDATAPLUS_RESPONSE, len(payload))
            return header.encode("utf-8") + payload + wire.TERMINATOR
        if code == SCENARIO_DECOMPRESSION_BOMB:
            payload = wire.zlib.compress(b"0" * (32 * 1024 * 1024), 9)
            header = wire.build_header(wire.GETKDATAPLUS_RESPONSE, len(payload))
            return header.encode("utf-8") + payload + wire.TERMINATOR
        if code == SCENARIO_MISSING_TERMINATOR:
            body = wire.build_body(["0", "success", method, "anonymous", "1", "1", wire.record_json([])])
            header = wire.build_header(wire.TRADEDATES_RESPONSE, len(body))
            return header.encode("utf-8") + body.encode("utf-8")
        if code == SCENARIO_TRUNCATED:
            body = wire.build_body(["0", "success", method, "anonymous", "1", "1", wire.record_json([])])
            frame = fixture_response(wire.TRADEDATES_RESPONSE, body)
            return frame[: len(frame) // 2]
        if code == SCENARIO_CHINESE_ERROR:
            body = wire.build_body(["10004006", "参数错误，请检查。", method, "anonymous", str(page), "1", wire.record_json([])])
            if method == "query_history_k_data_plus":
                return fixture_response(wire.GETKDATAPLUS_RESPONSE, body)
            return fixture_response(wire.EXCEPTIONS, body)
        if code == SCENARIO_CONFLICT:
            counter = getattr(self.server, "conflict_counters", {}).get(code, 0)
            self.server.conflict_counters[code] = counter + 1
            rows = build_bars(code, "3")[: counter + 1]
            return fixture_response(
                wire.GETKDATAPLUS_RESPONSE,
                wire.build_body([
                    "0", "success", method, segments[1], str(page), str(wire.PER_PAGE_COUNT),
                    wire.record_json(rows), code, HISTORY_FIELDS, segments[6], segments[7], segments[8], "3",
                ]),
            )
        return None


class FixtureServer(socketserver.ThreadingTCPServer):
    """The private loopback server of the fixture provider."""

    allow_reuse_address = True
    daemon_threads = True
    conflict_counters: dict[str, int] = {}


def main() -> int:
    parser = argparse.ArgumentParser(description="the private fixture provider of the acquisition")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--port-file", default="")
    arguments = parser.parse_args()
    server = FixtureServer(("127.0.0.1", arguments.port), FixtureHandler)
    port = server.server_address[1]
    if arguments.port_file:
        with open(arguments.port_file, "w", encoding="utf-8") as handle:
            handle.write(f"{port}\n")
    # The port is reported on the standard output, because the provider is not allowed
    # to write a persistent file: the accountant is the only writer of the job.
    sys.stdout.write(json.dumps({"role": "provider", "host": "127.0.0.1", "port": port}) + "\n")
    sys.stdout.flush()
    sys.stderr.write(f"fixture-provider listening on 127.0.0.1:{port}\n")
    sys.stderr.flush()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        while thread.is_alive():
            thread.join(1.0)
    except KeyboardInterrupt:
        pass
    server.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
