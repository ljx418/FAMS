#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the private fixture provider.

The server speaks the frozen provider protocol on the private loopback of the isolated
job. It never listens on a public address, it never resolves a name and it never reads a
credential. The dataset is synthetic and it is generated from the request itself, so the
same request always produces the same bytes.

The server also produces the malformed responses of the negative controls: a bad header
length, a missing terminator, a truncated frame, a second concatenated zlib stream and a
decompression bomb. The adapter must refuse every one of them and it must never hand a
malformed frame to the original SDK.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import socket
import socketserver
import sys
import threading
import zlib
from typing import Any

sys.dont_write_bytecode = True

MESSAGE_SPLIT = "\x01"
MESSAGE_HEADER_LENGTH = 21
CLIENT_VERSION = "00.9.10"
TERMINATOR = b"<![CDATA[]]>\n"
PER_PAGE_COUNT = 10000
TARGET_START = "2005-11-01"
TARGET_END = "2026-10-28"
SESSION_COUNT = 200
CLOSED_COUNT = 60
PROBE_ROWS = 20000

# The message types of the frozen protocol.
LOGIN = "00"
LOGIN_RESPONSE = "01"
LOGOUT = "02"
LOGOUT_RESPONSE = "03"
GETKDATAPLUS = "95"
GETKDATAPLUS_RESPONSE = "96"
DIVIDEND = "13"
DIVIDEND_RESPONSE = "14"
ADJUSTFACTOR = "15"
ADJUSTFACTOR_RESPONSE = "16"
TRADEDATES = "33"
TRADEDATES_RESPONSE = "34"
STOCKBASIC = "45"
STOCKBASIC_RESPONSE = "46"

CALENDAR_FIELDS = "calendar_date,is_trading_day"
BASIC_FIELDS = "code,code_name,ipoDate,outDate,type,status"
FACTOR_FIELDS = "code,dividOperateDate,foreAdjustFactor,backAdjustFactor,adjustFactor"
DIVIDEND_FIELDS = (
    "code,reportDate,dividAnnounceDate,dividPlanDate,dividRegDate,dividOperateDate,"
    "dividPayDate,dividCashPsBeforeTax,dividStocksPs,dividReserveToStockPs,dividStockMarketDate"
)
HISTORY_FIELDS = (
    "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST"
)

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


CONFLICT_COUNTERS: dict[str, int] = {}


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


def build_probe_rows(code: str, adjustflag: str) -> list[list[str]]:
    """The synthetic rows of the pagination probe: two full pages and an empty third."""
    rows: list[list[str]] = []
    for index in range(PROBE_ROWS):
        day = SESSION_DATES[index % len(SESSION_DATES)]
        rows.append([
            day, code, "10.00", "10.10", "9.90", "10.05", "10.00", "1000", "10000",
            adjustflag, "0.01", "1", "0.00", "0",
        ])
    return rows


def build_dividend(code: str, year: str) -> list[list[str]]:
    """The synthetic company action of one report year."""
    if int(year) % 3 == 0:
        return []
    day = f"{year}-06-30"
    cash = f"{(0.1 + (_digest(code) % 30) / 100.0):.4f}"
    return [[
        code, day, day, day, day, day, day, cash, "0", "0", day,
    ]]


def build_factor(code: str) -> list[list[str]]:
    """The synthetic adjustment factor of one code."""
    day = SESSION_DATES[0]
    return [[code, day, "1.0000", "1.0000", "1.0000"]]


def build_listing(code: str) -> list[list[str]]:
    """The synthetic listing of one code."""
    return [[code, "FIXTURE", "2000-01-01", "", "1", "1"]]


def record_json(rows: list[list[str]]) -> str:
    """The JSON document of the rows, exactly as the original SDK parses it."""
    return json.dumps({"record": rows}, ensure_ascii=False, separators=(",", ":"))


def build_body(segments: list[str]) -> str:
    """The body of a response: the segments, a final separator and a final line feed."""
    return MESSAGE_SPLIT.join(segments) + MESSAGE_SPLIT + "\n"


def build_header(message_type: str, length: int) -> str:
    return f"{CLIENT_VERSION}{MESSAGE_SPLIT}{message_type}{MESSAGE_SPLIT}{str(length).rjust(10, '0')}"


def build_frame(message_type: str, body: str) -> bytes:
    """The complete frame of a response: the header, the body and the terminator."""
    header = build_header(message_type, len(body))
    return header.encode("utf-8") + body.encode("utf-8") + TERMINATOR


def build_compressed_frame(message_type: str, body: str) -> bytes:
    """The complete frame of a compressed response."""
    payload = zlib.compress(body.encode("utf-8"), 6)
    header = build_header(message_type, len(payload))
    return header.encode("utf-8") + payload + TERMINATOR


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
                if not response.endswith(TERMINATOR):
                    return
            except OSError:
                return

    def build_response(self, request: bytes) -> bytes | None:
        """Build the response of one request."""
        text = request[:-1].decode("utf-8")
        separator = text.rfind(MESSAGE_SPLIT)
        if separator < 0:
            return None
        head_body = text[:separator]
        digest = text[separator + 1:]
        if not digest.isdigit():
            return None
        header_text = head_body[:MESSAGE_HEADER_LENGTH]
        parts = header_text.split(MESSAGE_SPLIT)
        if len(parts) != 3:
            return None
        message_type = parts[1]
        body = head_body[MESSAGE_HEADER_LENGTH:]
        segments = body.split(MESSAGE_SPLIT)
        if zlib.crc32(head_body.encode("utf-8")) & 0xFFFFFFFF != int(digest):
            return build_frame("04", build_body(["10004019", "消息格式不正确。", "error", "anonymous"]))
        if message_type == LOGIN:
            return build_frame(LOGIN_RESPONSE, build_body(["0", "success", "login", "anonymous"]))
        if message_type == LOGOUT:
            return build_frame(LOGOUT_RESPONSE, build_body(["0", "success", "logout", "anonymous"]))
        method = segments[0] if segments else ""
        page = 1
        code = ""
        if method == "query_history_k_data_plus":
            page = int(segments[2])
            code = segments[4]
            adjustflag = segments[9]
        elif method == "query_stock_basic":
            page = int(segments[2])
            code = segments[4]
            adjustflag = ""
        elif method == "query_trade_dates":
            page = int(segments[2])
            code = ""
            adjustflag = ""
        elif method == "query_adjust_factor":
            page = int(segments[2])
            code = segments[4]
            adjustflag = ""
        elif method == "query_dividend_data":
            page = int(segments[2])
            code = segments[4]
            adjustflag = ""
        else:
            return build_frame("04", build_body(["10004020", "错误的消息类型。", "error", "anonymous"]))

        if code in SCENARIO_CODES:
            return self.build_scenario(code, method, page, segments)

        if method == "query_trade_dates":
            rows = [[day, flag] for day, flag in CALENDAR_ROWS]
            body_segments = [
                "0", "success", method, segments[1], str(page), str(PER_PAGE_COUNT), record_json(rows),
                segments[4], segments[5], CALENDAR_FIELDS,
            ]
            return build_frame(TRADEDATES_RESPONSE, build_body(body_segments))
        if method == "query_stock_basic":
            rows = build_listing(code)
            body_segments = [
                "0", "success", method, segments[1], str(page), str(PER_PAGE_COUNT), record_json(rows),
                code, "FIXTURE", BASIC_FIELDS,
            ]
            return build_frame(STOCKBASIC_RESPONSE, build_body(body_segments))
        if method == "query_adjust_factor":
            rows = build_factor(code)
            body_segments = [
                "0", "success", method, segments[1], str(page), str(PER_PAGE_COUNT), record_json(rows),
                code, segments[5], segments[6], FACTOR_FIELDS,
            ]
            return build_frame(ADJUSTFACTOR_RESPONSE, build_body(body_segments))
        if method == "query_dividend_data":
            rows = build_dividend(code, segments[5])
            body_segments = [
                "0", "success", method, segments[1], str(page), str(PER_PAGE_COUNT), record_json(rows),
                code, segments[5], segments[6], DIVIDEND_FIELDS,
            ]
            return build_frame(DIVIDEND_RESPONSE, build_body(body_segments))
        # query_history_k_data_plus
        if code == "sh.600000" and adjustflag == "1":
            rows = build_probe_rows(code, adjustflag)
        elif code == SCENARIO_CONFLICT:
            # The conflict probe answers with a DIFFERENT number of rows on its second
            # attempt, so the broker sees two different successful contents.
            counter = CONFLICT_COUNTERS.get(code, 0)
            CONFLICT_COUNTERS[code] = counter + 1
            rows = build_bars(code, adjustflag)[: counter + 1]
        else:
            rows = build_bars(code, adjustflag)
        start = (page - 1) * PER_PAGE_COUNT
        page_rows = rows[start:start + PER_PAGE_COUNT]
        body_segments = [
            "0", "success", method, segments[1], str(page), str(PER_PAGE_COUNT), record_json(page_rows),
            code, HISTORY_FIELDS, segments[6], segments[7], segments[8], adjustflag,
        ]
        return build_compressed_frame(GETKDATAPLUS_RESPONSE, build_body(body_segments))

    def build_scenario(self, code: str, method: str, page: int, segments: list[str]) -> bytes | None:
        """The malformed responses of the negative controls."""
        if code in (SCENARIO_CHINESE_ERROR,SCENARIO_TRUNCATED) and page == 1:
            rows = build_probe_rows(code,"3")[:PER_PAGE_COUNT]
            values = ["0","success",method,"anonymous","1",str(PER_PAGE_COUNT),record_json(rows),code,HISTORY_FIELDS,segments[6],segments[7],"d","3"]
            return build_compressed_frame("96",build_body(values))
        if code == SCENARIO_TRUNCATED and page > 1:
            return None
        if code == SCENARIO_CHINESE_ERROR:
            body = build_body(["10004006", "参数错误，请检查。", method, "anonymous", str(page), "1", record_json([])])
            return build_compressed_frame(GETKDATAPLUS_RESPONSE, body) if method == "query_history_k_data_plus" else build_frame("04",body)
        if code == SCENARIO_BAD_HEADER:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            header = f"{CLIENT_VERSION}{MESSAGE_SPLIT}96{MESSAGE_SPLIT}{'0000009999'}"
            return header.encode("utf-8") + body.encode("utf-8") + TERMINATOR
        if code == SCENARIO_BAD_BODY_LENGTH:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            header = f"{CLIENT_VERSION}{MESSAGE_SPLIT}34{MESSAGE_SPLIT}{'0000000007'}"
            return header.encode("utf-8") + body.encode("utf-8") + TERMINATOR
        if code == SCENARIO_TRAILING_STREAM:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            payload = zlib.compress(body.encode("utf-8"), 6)
            payload = payload + zlib.compress(b"second-stream", 6)
            header = build_header("96", len(payload))
            return header.encode("utf-8") + payload + TERMINATOR
        if code == SCENARIO_DECOMPRESSION_BOMB:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            payload = zlib.compress(b"0" * (32 * 1024 * 1024), 9)
            header = build_header("96", len(payload))
            return header.encode("utf-8") + payload + TERMINATOR
        if code == SCENARIO_MISSING_TERMINATOR:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            header = build_header("34", len(body))
            return header.encode("utf-8") + body.encode("utf-8")
        if code == SCENARIO_TRUNCATED:
            body = build_body(["0", "success", method, "anonymous", "1", "1", record_json([])])
            frame = build_frame("34", body)
            return frame[: len(frame) // 2]
        return None


class FixtureServer(socketserver.ThreadingTCPServer):
    """The private loopback server of the fixture provider."""

    allow_reuse_address = True
    daemon_threads = True


def main() -> int:
    parser = argparse.ArgumentParser(description="the private fixture provider of the boundary")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--port-file", default="")
    arguments = parser.parse_args()
    server = FixtureServer(("127.0.0.1", arguments.port), FixtureHandler)
    port = server.server_address[1]
    if arguments.port_file:
        with open(arguments.port_file, "w", encoding="utf-8") as handle:
            handle.write(f"{port}\n")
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
