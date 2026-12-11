#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the provider wire codec.

This module is the single description of the provider protocol of this stage. It is
pure: it never opens a socket, never resolves a name, never reads a credential and
never touches the file system. It is imported by the broker, by the relay and by the
private fixture provider, so that all three sides agree on the bytes.

The protocol is the one of the frozen provider software (BaoStock 0.9.1, module
00.9.10). A request frame is

    header + body + U+0001 + str(crc32(utf8(header + body))) + LF

where the header is the client version, U+0001, the message type, U+0001 and the
zero padded decimal length of the body. A response frame is

    header + body + b"<![CDATA[]]>\\n"

and the body of a compressed response is the zlib stream whose length is the length
that the header announces.

The relay validates every byte that it forwards with the functions of this module and
it refuses a frame whose CRC, header, body length, terminator or method does not match
the request that the plan declared.
"""
from __future__ import annotations

import json
import hashlib
import zlib
from dataclasses import dataclass, field
from typing import Any

MESSAGE_SPLIT = "\x01"
MESSAGE_HEADER_LENGTH = 21
CLIENT_VERSION = "00.9.10"
TERMINATOR = b"<![CDATA[]]>\n"
PER_PAGE_COUNT = 10000

# The message types of the frozen protocol that this stage may use.
LOGIN_REQUEST = "00"
LOGIN_RESPONSE = "01"
LOGOUT_REQUEST = "02"
LOGOUT_RESPONSE = "03"
EXCEPTIONS = "04"
GETKDATAPLUS_REQUEST = "95"
GETKDATAPLUS_RESPONSE = "96"
DIVIDEND_REQUEST = "13"
DIVIDEND_RESPONSE = "14"
ADJUSTFACTOR_REQUEST = "15"
ADJUSTFACTOR_RESPONSE = "16"
TRADEDATES_REQUEST = "33"
TRADEDATES_RESPONSE = "34"
STOCKBASIC_REQUEST = "45"
STOCKBASIC_RESPONSE = "46"

#: The only message types whose response body is compressed.
COMPRESSED_MESSAGE_TYPES = (GETKDATAPLUS_RESPONSE,)

#: The methods of the frozen protocol that the request plan of this stage may use.
PLANNED_METHODS = (
    "login",
    "logout",
    "query_history_k_data_plus",
    "query_adjust_factor",
    "query_dividend_data",
    "query_trade_dates",
    "query_stock_basic",
)

#: The wire limits of the frozen contract.
MAX_WIRE_BYTES = 8 * 1024 * 1024
MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024
MAX_IPC_BYTES = 1024 * 1024
MAX_LEDGER_BYTES = 32 * 1024 * 1024

#: The frozen fields of a history request.
HISTORY_FIELDS = (
    "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST"
)
BASIC_FIELDS = "code,code_name,ipoDate,outDate,type,status"
FACTOR_FIELDS = "code,dividOperateDate,foreAdjustFactor,backAdjustFactor,adjustFactor"
DIVIDEND_FIELDS = (
    "code,reportDate,dividAnnounceDate,dividPlanDate,dividRegDate,dividOperateDate,"
    "dividPayDate,dividCashPsBeforeTax,dividStocksPs,dividReserveToStockPs,dividStockMarketDate"
)
CALENDAR_FIELDS = "calendar_date,is_trading_day"


class WireError(Exception):
    """A frame that does not satisfy the frozen protocol."""


@dataclass(frozen=True)
class RequestFrame:
    """A decoded request frame."""

    message_type: str
    body: str
    segments: tuple[str, ...]
    crc32: int
    raw: bytes

    @property
    def method(self) -> str:
        return self.segments[0] if self.segments else ""


@dataclass(frozen=True)
class ResponseFrame:
    """A decoded response frame."""

    message_type: str
    body: str
    body_length: int
    compressed: bool
    terminated: bool
    raw: bytes
    trailing: bytes = field(default=b"")
    checksum_assurance: str = "NOT_PRESENT"


def body_length_text(length: int) -> str:
    """The zero padded decimal length of a message body."""
    text = str(length)
    if len(text) > 10:
        raise WireError("the message body is too long for the frozen header")
    return text.rjust(10, "0")


def build_header(message_type: str, length: int) -> str:
    """The header of a frame."""
    if len(message_type) != 2 or not message_type.isdigit():
        raise WireError("the message type is not a two digit code")
    return f"{CLIENT_VERSION}{MESSAGE_SPLIT}{message_type}{MESSAGE_SPLIT}{body_length_text(length)}"


def encode_request(message_type: str, body: str) -> bytes:
    """The exact request frame of the frozen SDK."""
    header = build_header(message_type, len(body))
    head_body = header + body
    crc = zlib.crc32(head_body.encode("utf-8")) & 0xFFFFFFFF
    return head_body.encode("utf-8") + MESSAGE_SPLIT.encode("utf-8") + str(crc).encode("utf-8") + b"\n"


def decode_request(raw: bytes) -> RequestFrame:
    """Decode and validate one request frame.

    The validation is independent of the SDK: the relay uses it to decide whether a
    frame may reach the public provider.
    """
    if not raw.endswith(b"\n"):
        raise WireError("the request frame has no line feed terminator")
    text = raw[:-1].decode("utf-8")
    separator = text.rfind(MESSAGE_SPLIT)
    if separator < 0:
        raise WireError("the request frame has no checksum separator")
    head_body = text[:separator]
    digest = text[separator + 1:]
    if not digest.isdigit():
        raise WireError("the request checksum is not a decimal number")
    if len(head_body) < MESSAGE_HEADER_LENGTH:
        raise WireError("the request header is too short")
    header_text = head_body[:MESSAGE_HEADER_LENGTH]
    parts = header_text.split(MESSAGE_SPLIT)
    if len(parts) != 3:
        raise WireError("the request header does not carry three fields")
    if parts[0] != CLIENT_VERSION:
        raise WireError("the request carries an unknown client version")
    message_type = parts[1]
    if not message_type.isdigit() or len(message_type) != 2:
        raise WireError("the request carries an unknown message type")
    body = head_body[MESSAGE_HEADER_LENGTH:]
    announced = parts[2]
    if not announced.isdigit():
        raise WireError("the request header carries a non numeric body length")
    if int(announced) != len(body):
        raise WireError("the request header announces a body length that does not match the body")
    if zlib.crc32(head_body.encode("utf-8")) & 0xFFFFFFFF != int(digest):
        raise WireError("the request checksum does not match the request")
    return RequestFrame(
        message_type=message_type,
        body=body,
        segments=tuple(body.split(MESSAGE_SPLIT)),
        crc32=int(digest),
        raw=raw,
    )


def build_body(segments: list[str]) -> str:
    """The body of a response: the segments, a final separator and a final line feed."""
    return MESSAGE_SPLIT.join(segments) + MESSAGE_SPLIT + "\n"


def encode_response(message_type: str, body: str, compress: bool | None = None, with_crc: bool = False) -> bytes:
    """The exact response frame of the frozen provider."""
    if compress is None:
        compress = message_type in COMPRESSED_MESSAGE_TYPES
    payload=zlib.compress(body.encode('utf-8'),6) if compress else body.encode('utf-8')
    header=build_header(message_type,len(payload) if compress else len(body)).encode('ascii')
    framed=header+payload
    suffix=b'\x01'+str(zlib.crc32(framed)&0xffffffff).encode('ascii') if with_crc else b''
    return framed+suffix+TERMINATOR


def decompress_bounded(payload: bytes, limit: int = MAX_DECOMPRESSED_BYTES) -> bytes:
    """Decompress one body with a hard output bound.

    The bound is enforced WHILE the body inflates, so a decompression bomb never
    allocates more than the limit: the output is refused as soon as it grows beyond it.
    """
    engine = zlib.decompressobj()
    output = engine.decompress(payload, limit + 1)
    if len(output) > limit or engine.unconsumed_tail or not engine.eof or engine.unused_data:
        raise WireError("the compressed body exceeds the frozen decompression limit")
    return output


def decode_response(raw: bytes, profile: str = "STRICT") -> ResponseFrame:
    """Decode and validate one response frame.

    The decode refuses a frame that is too large, a frame without a header, a frame
    whose announced body length does not match the body, a frame whose decompressed
    body exceeds the frozen limit and a frame that carries a second hidden message.
    """
    if profile not in ("STRICT", "FULL_POOL_DIAGNOSTIC_V1_4"):
        raise WireError("unknown diagnostic profile")
    if len(raw) > MAX_WIRE_BYTES:
        raise WireError("the response frame exceeds the frozen wire limit")
    if len(raw) < MESSAGE_HEADER_LENGTH:
        raise WireError("the response frame is shorter than a header")
    header_bytes = raw[:MESSAGE_HEADER_LENGTH]
    try:
        header_text = header_bytes.decode("utf-8")
    except UnicodeDecodeError as error:
        raise WireError("the response header is not valid UTF-8") from error
    parts = header_text.split(MESSAGE_SPLIT)
    if len(parts) != 3:
        raise WireError("the response header does not carry three fields")
    if parts[0] != CLIENT_VERSION:
        raise WireError("the response carries an unknown server version")
    message_type = parts[1]
    if not message_type.isdigit() or len(message_type) != 2:
        raise WireError("the response carries an unknown message type")
    if not parts[2].isdigit():
        raise WireError("the response header carries a non numeric body length")
    announced = int(parts[2])
    if message_type not in {'01','03','04','14','16','34','46','96'}:raise WireError('unknown response message type')
    if len(parts[2])!=10 or not header_bytes.isascii():raise WireError('response header is not canonical ASCII')
    if not raw.endswith(TERMINATOR):raise WireError('response carries no terminator')
    payload=raw[MESSAGE_HEADER_LENGTH:-len(TERMINATOR)]
    compressed=message_type in COMPRESSED_MESSAGE_TYPES
    if compressed:
        if announced>len(payload):raise WireError('compressed response body length mismatch')
        wire_body=payload[:announced];suffix=payload[announced:]
        try:body_bytes=decompress_bounded(wire_body)
        except zlib.error as error:raise WireError('compressed response does not decompress') from error
    else:
        try:text=payload.decode('utf-8')
        except UnicodeDecodeError as error:raise WireError('response body is not strict UTF-8') from error
        if len(text)<announced:raise WireError('uncompressed response character length mismatch')
        wire_body=text[:announced].encode('utf-8');suffix=payload[len(wire_body):];body_bytes=wire_body
    assurance="NOT_PRESENT"
    opaque=False
    if suffix and compressed and profile=="FULL_POOL_DIAGNOSTIC_V1_4" and suffix[:1]==b"\x01" and suffix[-1:]==b"\n":
        digits=suffix[1:-1]
        opaque=bool(digits and digits.isdigit() and len(digits)<=10 and (len(digits)==1 or digits[:1]!=b"0") and int(digits)<=0xffffffff)
    if opaque:
        assurance="OPAQUE_PROVIDER_TRAILER_UNVERIFIED"
    elif suffix:
        text=suffix[1:] if suffix[:1]==b'\x01' else b''
        if not text or not text.isdigit() or len(text)>10 or (len(text)>1 and text[:1]==b'0') or int(text)>0xffffffff:raise WireError('unknown response CRC32 suffix')
        if int(text)!=(zlib.crc32(header_bytes+wire_body)&0xffffffff):raise WireError('response CRC32 checksum mismatch')
        assurance="IEEE_CRC32_VERIFIED"
    if len(body_bytes)>MAX_DECOMPRESSED_BYTES:raise WireError('response body exceeds decompression limit')
    try:body=body_bytes.decode('utf-8')
    except UnicodeDecodeError as error:raise WireError('response body is not strict UTF-8') from error
    trailing=suffix+TERMINATOR;terminated=True
    return ResponseFrame(
        message_type=message_type,
        body=body,
        body_length=announced,
        compressed=compressed,
        terminated=terminated,
        raw=raw,
        trailing=trailing,
        checksum_assurance=assurance,
    )


def record_json(rows: list[list[str]]) -> str:
    """The JSON document of the rows, exactly as the original SDK parses it."""
    return json.dumps({"record": rows}, ensure_ascii=False, separators=(",", ":"))


def args_digest_for(frame: RequestFrame) -> str:
    """The stable digest of the arguments of one request.

    The digest must be identical for every retry of the same logical unit, so it may
    not contain the login timestamp of the frozen protocol and it may not contain the
    page number: the page is a separate field of the plan entry.
    """
    segments = frame.segments
    method = frame.method
    expected={'login':('00',4),'logout':('02',3),'query_history_k_data_plus':('95',10),'query_adjust_factor':('15',7),'query_dividend_data':('13',7),'query_trade_dates':('33',6),'query_stock_basic':('45',6)}
    spec=expected.get(method)
    if spec is None or frame.message_type!=spec[0] or len(segments)!=spec[1]:raise WireError('request fields or message type are not closed')
    if segments[1]!='anonymous':raise WireError('only anonymous public access is allowed')
    if method=='login':
        if segments[2:]!=('123456','0'):raise WireError('login credential/options differ from anonymous defaults')
    elif method=='logout':
        if len(segments[2])!=14 or not segments[2].isdigit():raise WireError('logout timestamp field is invalid')
    elif not segments[2].isdigit() or not 1<=int(segments[2])<=10000 or segments[3]!='10000':raise WireError('page/per-page fields differ from fixed protocol')
    if method == "login":
        projection = ["login"]
    elif method == "logout":
        projection = ["logout"]
    elif method == "query_history_k_data_plus" and len(segments) >= 10:
        projection = [segments[4], segments[5], segments[6], segments[7], segments[8], segments[9]]
    elif method == "query_adjust_factor" and len(segments) >= 7:
        projection = [segments[4], segments[5], segments[6]]
    elif method == "query_dividend_data" and len(segments) >= 7:
        projection = [segments[4], segments[5], segments[6]]
    elif method == "query_trade_dates" and len(segments) >= 6:
        projection = [segments[4], segments[5]]
    elif method == "query_stock_basic" and len(segments) >= 5:
        projection = [segments[4], segments[5]]
    else:
        projection = list(segments[1:])
    return hashlib.sha256("\x01".join(projection).encode("utf-8")).hexdigest()


def segments_of_request(frame: RequestFrame) -> dict[str, str]:
    """The named fields of a request, by the position of the frozen protocol."""
    segments = frame.segments
    if frame.method == "query_history_k_data_plus" and len(segments) >= 10:
        return {
            "method": segments[0],
            "user_id": segments[1],
            "page": segments[2],
            "per_page_count": segments[3],
            "code": segments[4],
            "fields": segments[5],
            "start_date": segments[6],
            "end_date": segments[7],
            "frequency": segments[8],
            "adjustflag": segments[9],
        }
    if frame.method in ("query_adjust_factor", "query_dividend_data") and len(segments) >= 7:
        return {
            "method": segments[0],
            "user_id": segments[1],
            "page": segments[2],
            "per_page_count": segments[3],
            "code": segments[4],
            "period": segments[5],
            "period_type": segments[6] if len(segments) > 6 else "",
        }
    if frame.method == "query_trade_dates" and len(segments) >= 6:
        return {
            "method": segments[0],
            "user_id": segments[1],
            "page": segments[2],
            "per_page_count": segments[3],
            "start_date": segments[4],
            "end_date": segments[5],
        }
    if frame.method in ("login", "logout") and len(segments) >= 2:
        return {"method": segments[0], "user_id": segments[1]}
    return {"method": frame.method}


def inspect_forensic_response(raw:bytes)->ResponseFrame:
    """Resource/structure inspection only. CRC suffix deliberately UNVERIFIED.
    Never produces an accepted data fact. Used solely under the199 quarantine scope.
    """
    if len(raw)>MAX_WIRE_BYTES or len(raw)<34 or not raw.endswith(TERMINATOR):raise WireError('forensic wire/terminator bound')
    header=raw[:21]
    if not header.isascii():raise WireError('forensic ASCII header')
    parts=header.decode('ascii').split(MESSAGE_SPLIT)
    if len(parts)!=3 or parts[0]!=CLIENT_VERSION or parts[1] not in {'01','03','04','14','16','34','46','96'} or len(parts[2])!=10 or not parts[2].isdigit():raise WireError('forensic closed header')
    length=int(parts[2]);data=raw[21:-len(TERMINATOR)];compressed=parts[1]=='96'
    if compressed:
        if length>len(data):raise WireError('forensic compressed boundary')
        wire_body=data[:length];body=decompress_bounded(wire_body)
    else:
        text=data.decode('utf-8')
        if len(text)<length:raise WireError('forensic codepoint boundary')
        wire_body=text[:length].encode('utf-8');body=wire_body
    suffix=data[len(wire_body):]
    if len(suffix)>64 or not suffix.isascii() or TERMINATOR in suffix or len(body)>MAX_DECOMPRESSED_BYTES:raise WireError('forensic suffix/resource bound')
    return ResponseFrame(message_type=parts[1],body=body.decode('utf-8'),body_length=length,compressed=compressed,terminated=True,raw=raw,trailing=suffix+TERMINATOR)
