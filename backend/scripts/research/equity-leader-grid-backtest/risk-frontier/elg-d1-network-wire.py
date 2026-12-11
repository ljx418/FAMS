#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the bounded wire adapter of the provider.

The original SDK accumulates the received bytes without a size bound and it turns an
exception into ``None``. This module replaces ONLY the connection and the ``send_msg``
boundary of ``baostock.util.socketutil``; the original query, pagination and logout
semantics of the SDK are untouched.

The adapter is explicit about the patch: the replaced functions are recorded, the original
source digest of the replaced file is reported and the projection that the original SDK
receives is byte exact:

* the request is ``UTF8(header + body + U+0001 + str(crc32(UTF8(header + body)))) + LF``;
* the response ends with the byte terminator ``<![CDATA[]]>\\n``;
* a compressed response is exactly one complete zlib stream of the declared length,
  followed by exactly the terminator, and the SDK string is the ASCII header followed by
  the UTF-8 body;
* an uncompressed response is handed to the SDK as the complete frame, terminator
  included.

Nothing in this module resolves a name, opens a public socket or reads a credential.
"""
from __future__ import annotations

import hashlib
import socket
import time
import zlib
from typing import Any, Callable

MESSAGE_SPLIT = "\x01"
MESSAGE_HEADER_LENGTH = 21
CLIENT_VERSION = "00.9.10"
TERMINATOR = b"<![CDATA[]]>\n"
COMPRESSED_MESSAGE_TYPES = ("96",)
MAX_PAGE_BYTES = 8 * 1024 * 1024
MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024
MAX_RECV_BYTES = 8 * 1024 * 1024
EXCHANGE_DEADLINE_SECONDS = 40.0


class WireError(Exception):
    """The refusal of the wire boundary."""

    def __init__(self, rule: str, detail: str) -> None:
        super().__init__(f"EVIDENCE_REJECTED {rule}: {detail}")
        self.rule = rule
        self.detail = detail


class WireBudgetError(Exception):
    """The refusal of an exhausted wire budget."""

    def __init__(self, detail: str) -> None:
        super().__init__(f"BLOCKED_RESOURCE wire-budget: {detail}")
        self.rule = "wire-budget"
        self.detail = detail


def parse_header(header: str) -> dict[str, Any]:
    """Parse the 21 character ASCII header of a frame."""
    if len(header) != MESSAGE_HEADER_LENGTH:
        raise WireError("header", f"the header carries {len(header)} characters")
    parts = header.split(MESSAGE_SPLIT)
    if len(parts) != 3:
        raise WireError("header", "the header does not carry three segments")
    version, message_type, length = parts
    if version != CLIENT_VERSION:
        raise WireError("header", f"the header carries the version {version}")
    if len(message_type) != 2 or not message_type.isdigit():
        raise WireError("header", f"the header carries the message type {message_type}")
    if len(length) != 10 or not length.isdigit():
        raise WireError("header", "the header carries a malformed length")
    return {"version": version, "messageType": message_type, "length": int(length), "raw": header}


def build_header(message_type: str, body_character_count: int) -> str:
    """Build the header of a request; the length counts CHARACTERS of the body."""
    if len(message_type) != 2 or not message_type.isdigit():
        raise WireError("header", f"the message type {message_type} is not a two digit type")
    if body_character_count < 0:
        raise WireError("header", "the body length is negative")
    length = str(body_character_count).rjust(10, "0")
    if len(length) != 10:
        raise WireError("header", "the body length does not fit into ten digits")
    return f"{CLIENT_VERSION}{MESSAGE_SPLIT}{message_type}{MESSAGE_SPLIT}{length}"


def request_crc(head_body: bytes) -> int:
    """The CRC of a request: the unsigned 32 bit digest of the header and of the body."""
    return zlib.crc32(head_body) & 0xFFFFFFFF


def decompress_strict(payload: bytes, maximum: int = MAX_DECOMPRESSED_BYTES) -> bytes:
    """Decompress exactly one complete zlib stream.

    A truncated stream, a stream that grows beyond the bound and a stream that is followed
    by trailing bytes inside the declared region are all refusals. The check uses the
    ``unused_data`` and the ``unconsumed_tail`` of the decompressor, so a second
    concatenated stream is never silently discarded.
    """
    if len(payload) == 0:
        raise WireError("compression", "the compressed payload is empty")
    if len(payload) > MAX_PAGE_BYTES:
        raise WireError("compression", "the compressed payload is larger than the page bound")
    engine = zlib.decompressobj()
    try:
        inflated = engine.decompress(payload, min(MAX_DECOMPRESSED_BYTES, maximum))
    except zlib.error as error:
        raise WireError("compression", f"the compressed payload is not a zlib stream: {error}") from error
    if not engine.eof:
        if maximum < MAX_DECOMPRESSED_BYTES and engine.unconsumed_tail:
            raise WireError("logical-cache", "decompressed response exceeds remaining logical cache")
        raise WireError("compression", "the compressed payload is not a complete zlib stream")
    if engine.unused_data:
        raise WireError(
            "compression",
            f"the compressed payload carries {len(engine.unused_data)} trailing bytes after the zlib stream",
        )
    if engine.unconsumed_tail:
        raise WireError(
            "compression",
            f"the compressed payload carries {len(engine.unconsumed_tail)} unconsumed bytes",
        )
    if len(inflated) > min(MAX_DECOMPRESSED_BYTES, maximum):
        raise WireError("compression", "the decompressed body exceeds its bound")
    return inflated


class CountingSocket:
    """A socket wrapper that counts the low level operations of the SDK.

    The counters are the counters of the monitor: the monitor compares them with the
    counters of the adapter, so a message that bypasses the adapter is a violation.
    """

    def __init__(self, sock: socket.socket, monitor: "WireMonitor") -> None:
        self._socket = sock
        self._monitor = monitor
        self.connect_calls = 0
        self.send_calls = 0
        self.recv_calls = 0
        self.bytes_sent = 0
        self.bytes_received = 0

    def connect(self, address: Any) -> None:
        if not self._monitor.active_connect:
            raise WireError("hidden-connect", "connect outside the reserved adapter boundary")
        self.connect_calls += 1
        self._monitor.socket_connect_calls += 1
        self._socket.connect(address)

    def send(self, data: bytes) -> int:
        self.send_calls += 1
        self._monitor.socket_send_calls += 1
        if not self._monitor.active_transfer:
            self._monitor.violations.append("socket send outside a reserved adapter transfer")
            raise WireError("hidden-send", "socket send outside a reserved adapter transfer")
        written = self._socket.send(data)
        self.bytes_sent += written
        self._monitor.socket_bytes_sent += written
        return written

    def sendall(self, data: bytes) -> None:
        offset = 0
        while offset < len(data):
            count = self.send(data[offset:])
            if count <= 0:
                raise WireError("socket", "zero-length send")
            offset += count

    def recv(self, size: int) -> bytes:
        self.recv_calls += 1
        data = self._socket.recv(size)
        self.bytes_received += len(data)
        self._monitor.socket_bytes_received += len(data)
        return data

    def settimeout(self, value: float | None) -> None:
        self._socket.settimeout(value)

    def setsockopt(self, *args: Any) -> None:
        self._socket.setsockopt(*args)

    def getpeername(self) -> Any:
        return self._socket.getpeername()

    def close(self) -> None:
        self._socket.close()

    def fileno(self) -> int:
        return self._socket.fileno()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._socket, name)


class Exchange:
    """One protocol exchange: the request bytes, the response bytes and the projection.

    The exchange carries the durable reservation that paid for it and the actual clock of
    the transfer, so the evidence of an attempt can never be the bytes of another attempt.
    """

    def __init__(self, request: bytes, response: bytes, sdk_body: str, header: dict[str, Any],
                 reservation: str = "", started_at: float = 0.0, completed_at: float = 0.0) -> None:
        self.request = request
        self.response = response
        self.sdk_body = sdk_body
        self.header = header
        self.reservation = reservation
        self.started_at = started_at
        self.completed_at = completed_at


class WireMonitor:
    """The monitor of the wire boundary.

    The monitor counts the adapter exchanges and the low level socket operations, and it
    compares them. A socket operation that the adapter does not know about is a hidden
    message or a hidden connection, and it is a refusal. The reservation of an exchange is
    durable and it happens BEFORE the connection and BEFORE the request bytes.
    """

    def __init__(self, maximum_exchanges: int) -> None:
        self.maximum_exchanges = maximum_exchanges
        self.exchanges: list[Exchange] = []
        self.adapter_send_calls = 0
        self.socket_send_calls = 0
        self.socket_connect_calls = 0
        self.socket_bytes_sent = 0
        self.socket_bytes_received = 0
        self.violations: list[str] = []
        self.reserved_exchanges = 0
        self.durable_reservations = 0
        self.reservation_hook: Any = None
        self.pending_reservation: str | None = None
        self.active_transfer = False
        self.active_connect = False
        self.adapter_send_syscalls = 0
        self.adapter_bytes_sent = 0
        self.adapter_connect_calls = 0
        self.total_exchanges = 0
        self.monotonic = time.monotonic
        self.remaining_logical_bytes = 32 * 1024 * 1024
        self.connection_times: tuple[float, float] = (0.0, 0.0)

    def reserve(self) -> str:
        """Reserve one exchange before the transfer.

        The reservation is durable: the hook writes the reservation record and it is fsynced
        before the connection and before the request bytes. The budget is never refunded.
        """
        if self.reserved_exchanges >= self.maximum_exchanges:
            raise WireBudgetError(
                f"the wire budget of {self.maximum_exchanges} exchanges is exhausted"
            )
        self.reserved_exchanges += 1
        if self.reservation_hook is None:
            raise WireError("reservation", "the exchange has no durable reservation hook")
        reservation = self.reservation_hook(self.reserved_exchanges)
        self.durable_reservations += 1
        return reservation

    def record(self, exchange: Exchange) -> None:
        exchange.sequence = self.total_exchanges
        exchange.connection_times = self.connection_times
        self.total_exchanges += 1
        self.exchanges.append(exchange)

    def check_no_hidden_operation(self) -> list[str]:
        """Compare the adapter calls with the low level socket calls.

        The comparison is exact: every byte that the socket sent was sent by the adapter and
        every connection was opened by the adapter. A difference is a message or a connection
        that bypassed the boundary.
        """
        violations = list(self.violations)
        if self.socket_send_calls != self.adapter_send_syscalls or self.socket_bytes_sent != self.adapter_bytes_sent:
            violations.append(
                f"the socket carried {self.socket_send_calls} sends and the adapter carried "
                f"{self.adapter_send_calls}: a message bypassed the adapter"
            )
        if self.socket_connect_calls != self.adapter_connect_calls:
            violations.append("a connection bypassed the adapter")
        if self.durable_reservations < self.adapter_send_calls:
            violations.append("an exchange was sent without a durable reservation")
        return violations

    def report(self) -> dict[str, Any]:
        return {
            "exchanges": self.total_exchanges,
            "reservedExchanges": self.reserved_exchanges,
            "durableReservations": self.durable_reservations,
            "maximumExchanges": self.maximum_exchanges,
            "adapterSendCalls": self.adapter_send_calls,
            "socketSendCalls": self.socket_send_calls,
            "socketConnectCalls": self.socket_connect_calls,
            "socketBytesSent": self.socket_bytes_sent,
            "socketBytesReceived": self.socket_bytes_received,
            "violations": self.check_no_hidden_operation(),
        }


def verify_request_bytes(data: bytes) -> dict[str, Any]:
    """Verify the request bytes before they reach the wire.

    The digest of a request covers the header and the body, and the length field counts the
    CHARACTERS of the body. A request that carries another digest or another length is a
    refusal: it is never sent.
    """
    if len(data) < MESSAGE_HEADER_LENGTH + 2:
        raise WireError("request", "the request frame is too short")
    if data[-1] != 0x0A:
        raise WireError("request", "the request frame does not end with a line feed")
    header_text = data[:MESSAGE_HEADER_LENGTH].decode("latin1")
    parts = header_text.split(MESSAGE_SPLIT)
    if len(parts) != 3:
        raise WireError("request", "the request header does not carry three segments")
    version, message_type, length_text = parts
    if version != CLIENT_VERSION:
        raise WireError("request", f"the request carries the version {version}")
    if len(message_type) != 2 or not message_type.isdigit():
        raise WireError("request", f"the request carries the message type {message_type}")
    if len(length_text) != 10 or not length_text.isdigit():
        raise WireError("request", "the request carries a malformed length")
    separator = data.rfind(MESSAGE_SPLIT.encode("utf-8"))
    if separator < MESSAGE_HEADER_LENGTH:
        raise WireError("request", "the request carries no digest separator")
    head_body = data[:separator]
    digest_text = data[separator + 1:-1].decode("latin1")
    if not digest_text.isdigit():
        raise WireError("request", "the request carries a malformed digest")
    expected = zlib.crc32(head_body) & 0xFFFFFFFF
    if int(digest_text) != expected:
        raise WireError("request", f"the request carries the digest {digest_text} instead of {expected}")
    body = head_body[MESSAGE_HEADER_LENGTH:].decode("utf-8")
    if len(body) != int(length_text):
        raise WireError("request", f"the request body carries {len(body)} characters instead of {length_text}")
    return {"messageType": message_type, "length": int(length_text)}


def read_frame(sock: socket.socket, deadline: float, maximum: int = MAX_RECV_BYTES, clock: Any = time.monotonic) -> bytes:
    """Read one response frame until the byte terminator, with a hard bound."""
    received = bytearray()
    while True:
        remaining = deadline - clock()
        if remaining <= 0:
            error = WireError("deadline", "the exchange did not finish inside its deadline")
            error.response = bytes(received)
            raise error
        sock.settimeout(min(remaining, EXCHANGE_DEADLINE_SECONDS))
        try:
            chunk = sock.recv(65536)
        except Exception as error:
            error.response = bytes(received)
            raise
        if not chunk:
            error = WireError("stream", "the connection ended before the terminator")
            error.response = bytes(received)
            raise error
        received += chunk
        if len(received) > min(MAX_RECV_BYTES, maximum):
            error = WireError("stream-bound", "the response exceeded its byte bound")
            error.response = bytes(received[:min(MAX_RECV_BYTES, maximum)])
            raise error
        if received[-len(TERMINATOR):] == TERMINATOR:
            return bytes(received)


def project_response(frame: bytes, maximum: int = MAX_DECOMPRESSED_BYTES) -> tuple[str, dict[str, Any]]:
    """Project a response frame into the exact string that the original SDK receives."""
    if len(frame) < MESSAGE_HEADER_LENGTH + len(TERMINATOR):
        raise WireError("frame", "the response frame is too short")
    header_text = frame[:MESSAGE_HEADER_LENGTH].decode("latin1")
    header = parse_header(header_text)
    if header["messageType"] not in ("01","03","04","14","16","34","46","96"):
        raise WireError("frame", "unknown response message type")
    body = frame[MESSAGE_HEADER_LENGTH:]
    if body[-len(TERMINATOR):] != TERMINATOR:
        raise WireError("frame", "the response frame does not end with the byte terminator")
    if header["messageType"] in COMPRESSED_MESSAGE_TYPES:
        if len(body) - len(TERMINATOR) != header["length"]:
            raise WireError(
                "frame",
                f"the compressed response carries {len(body) - len(TERMINATOR)} bytes "
                f"instead of {header['length']}",
            )
        inflated = decompress_strict(body[: header["length"]], maximum)
        return header_text + inflated.decode("utf-8"), header
    payload = body[: len(body) - len(TERMINATOR)]
    if len(payload) > maximum: raise WireError("logical-cache", "response exceeds remaining logical cache")
    if len(payload.decode("utf-8")) != header["length"]:
        raise WireError("frame", "the response body does not carry the declared character count")
    # The complete frame, terminator included, is handed to the original SDK.
    return frame.decode("utf-8"), header


def patch_socketutil(
    monitor: WireMonitor,
    endpoint_host: str,
    endpoint_port: int,
    connect: Callable[[], None],
) -> dict[str, Any]:
    """Replace the connection and the ``send_msg`` boundary of the SDK.

    The function returns the record of the patch: the replaced module, the digest of the
    original source of the replaced file and the names of the replaced functions.
    """
    import baostock.util.socketutil as socketutil

    original_source = _source_digest(socketutil)
    original_connect = socketutil.SocketUtil.connect
    original_send_msg = socketutil.send_msg

    def patched_connect(self: Any) -> None:
        """Create the connection of the fixture endpoint.

        The connection belongs to the reservation of the exchange: the reservation is durable
        BEFORE the socket is opened, and a failed connection consumes it.
        """
        reservation = monitor.reserve()
        monitor.adapter_connect_calls += 1
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(EXCHANGE_DEADLINE_SECONDS)
        counting = CountingSocket(sock, monitor)
        connection_started = time.time()
        try:
            monitor.active_connect = True
            counting.connect((endpoint_host, endpoint_port))
            monitor.active_connect = False
            monitor.connection_times = (connection_started, time.time())
            peer = counting.getpeername()
            if peer[0] != endpoint_host or int(peer[1]) != int(endpoint_port):
                raise WireError(
                    "destination",
                    f"the peer of the connection is {peer} instead of {(endpoint_host, endpoint_port)}",
                )
        except Exception as error:
            error.reservation = reservation
            error.started_at = connection_started
            error.completed_at = time.time()
            error.connection_times = (connection_started,error.completed_at)
            monitor.active_connect = False
            sock.close()
            raise
        monitor.pending_reservation = reservation
        setattr(socketutil.context, "default_socket", counting)
        connect()

    def patched_send_msg(msg: str) -> str | None:
        """Send one message and project the response with the frozen projection.

        The request is validated BEFORE it is sent: a request whose digest does not match its
        header and its body is a refusal and it never reaches the wire.
        """
        data = (msg + "\n").encode("utf-8")
        request_header = verify_request_bytes(data)
        if request_header["messageType"] not in ("00","02","13","15","33","45","95"):
            raise WireError("request", "unknown request message type")
        sock = getattr(socketutil.context, "default_socket", None)
        if sock is None:
            raise WireError("socket", "the SDK has no connection")
        reservation = monitor.pending_reservation
        if reservation is None:
            reservation = monitor.reserve()
        else:
            monitor.pending_reservation = None
        deadline = monitor.monotonic() + EXCHANGE_DEADLINE_SECONDS
        offset = 0
        view = memoryview(data)
        monitor.adapter_send_calls += 1
        started_at = time.time()
        frame = b""
        try:
            monitor.active_transfer = True
            while offset < len(view):
                remaining = deadline - monitor.monotonic()
                if remaining <= 0:
                    raise WireError("deadline", "send exceeded the exchange deadline")
                sock.settimeout(remaining)
                monitor.adapter_send_syscalls += 1
                written = sock.send(view[offset:])
                monitor.adapter_bytes_sent += written
                if written <= 0:
                    raise WireError("socket", "the request was not written completely")
                offset += written
            send_ended_at = time.time()
            frame = read_frame(sock, deadline, monitor.remaining_logical_bytes, monitor.monotonic)
            # Leave room for the SDK text and its parsed rows as well as the raw bytes.
            available = (monitor.remaining_logical_bytes - len(frame) - len(data)) // 2
            if available <= 0: raise WireError("logical-cache", "logical request cache exhausted")
            sdk_body, header = project_response(frame, min(MAX_DECOMPRESSED_BYTES, available))
            expected_type = {"00":"01","02":"03","13":"14","15":"16","33":"34","45":"46","95":"96"}[request_header["messageType"]]
            segments = sdk_body[21:-1].split(MESSAGE_SPLIT)
            requested_method = data[:data.rfind(b"\x01")].decode("utf-8")[21:].split(MESSAGE_SPLIT)[0]
            if header["messageType"] != expected_type and not (header["messageType"] == "04" and segments[0] != "0"):
                raise WireError("frame", "response type does not match request")
            if len(segments)<3 or (segments[0] == "0" and segments[2] != requested_method):
                raise WireError("frame", "response method does not match request")
        except Exception as error:
            error.request = data[:offset]
            error.request_expected_bytes = len(data)
            error.response = getattr(error, "response", frame)
            error.reservation = reservation
            error.started_at = started_at
            error.completed_at = time.time()
            error.connection_times = monitor.connection_times
            error.send_ended_at = locals().get("send_ended_at",error.completed_at)
            error.receive_started_at = error.send_ended_at
            raise
        finally:
            monitor.active_transfer = False
        exchange = Exchange(data, frame, sdk_body, header, reservation, started_at, time.time())
        exchange.send_ended_at = send_ended_at
        monitor.record(exchange)
        return sdk_body

    def forbidden_default_socket() -> None:
        raise WireError("hidden-connect", "get_default_socket is outside the reserved adapter")

    socketutil.get_default_socket = forbidden_default_socket
    socketutil.SocketUtil.connect = patched_connect
    socketutil.send_msg = patched_send_msg
    return {
        "patchedModule": "baostock.util.socketutil",
        "patchedFunctions": ["SocketUtil.connect", "send_msg", "get_default_socket"],
        "originalSourceSha256": original_source,
        "originalConnectId": id(original_connect),
        "originalSendMsgId": id(original_send_msg),
        "projection": {
            "request": "UTF8(header + body + U+0001 + str(crc32(UTF8(header + body)))) + LF",
            "terminator": "<![CDATA[]]>\\n",
            "compressedSdkString": "ASCII(header) + UTF8(uncompressed_body)",
            "uncompressedSdkString": "the complete frame, terminator included",
        },
    }


def _source_digest(module: Any) -> str:
    """The digest of the original source of the patched module."""
    import inspect

    try:
        source = inspect.getsource(module)
    except (OSError, TypeError):
        source = ""
    return hashlib.sha256(source.encode("utf-8")).hexdigest()


def split_segments(sdk_body: str) -> list[str]:
    """The segments of an SDK response string, with the projection of the original SDK."""
    if len(sdk_body) < MESSAGE_HEADER_LENGTH:
        raise WireError("projection", "the SDK string is too short")
    body = sdk_body[MESSAGE_HEADER_LENGTH:-1]
    return body.split(MESSAGE_SPLIT)
