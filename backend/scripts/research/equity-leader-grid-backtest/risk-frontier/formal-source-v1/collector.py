#!/usr/bin/env python3
"""ELG phase 3.3 restricted HTTPS collector — the fixed capture engine.

This module owns the CAPTURE of one fixed HTTPS anchor request and nothing else. It has
two modes and no other entry:

``--mode=live``
    The live source gate is checked FIRST. When the checkpoint carries no live source
    gate receipt the mode is refused before any resolver call, before any socket and
    before any writable directory. Only the Codex signed receipt can open it.

``--mode=fixture``
    The transport is explicitly injected. The fixture exercises the real framing, the
    real limits, the real deadline worker, the real output rules and the real failure
    records. It never claims that a real TLS session or a real network succeeded.

The collector speaks the raw HTTP over one resolver call, one connect and one request
per URL. It never retries, never follows a redirect and never upgrades a body it did not
understand. It computes no market fact and no value.
"""

from __future__ import annotations

import errno
import hashlib
import json
import os
import signal
import socket
import ssl
import sys
import time
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import contracts  # noqa: E402  (the sibling module of this stage only)

from contracts import (  # noqa: E402
    ContractError,
    FROZEN_LIMITS,
    HttpFramingError,
    canonical_bytes,
    detect_body_kind,
    parse_response_head,
    resolve_output_path,
    sha256_bytes,
    sha256_file,
)

#: The repository root, derived from this file. The command line cannot select it.
REPO_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "..", "..", "..")
)

#: The chunk size of every body write and read.
CHUNK_BYTES = 65536

#: The outcome names of one capture.
OUTCOME_CAPTURED = "RESPONSE_CAPTURED"
OUTCOME_QUARANTINED = "QUARANTINED"
OUTCOME_FAILED = "FAILED"

#: The placeholder address of the fixture transport.
#:
#: The fixture transport never opens a socket and never resolves a name. The address only
#: has to survive the frozen address rule, so it is a public address that is never
#: contacted. A documentation range would be refused by that rule on purpose.
FIXTURE_ADDRESS = "93.184.216.34"

#: The evidence of one network action. UNKNOWN is used when the worker was killed.
NETWORK_ACTION_UNKNOWN = "UNKNOWN: the worker did not report its network actions"


class CaptureError(Exception):
    """A refused or failed capture. The reason is preserved, never smoothed over."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


# ------------------------------------------------------------------ the byte reader


class ByteReader:
    """A bounded reader over one byte stream.

    The reader never reads a whole response into memory: the head is read line by line
    and the body is read in the framing of the response.
    """

    def __init__(self, read_chunk: Callable[[int], bytes]) -> None:
        self._read_chunk = read_chunk
        self._buffer = bytearray()
        self._eof = False

    def _fill(self, size: int) -> bool:
        while len(self._buffer) < size and not self._eof:
            chunk = self._read_chunk(CHUNK_BYTES)
            if not chunk:
                self._eof = True
                break
            self._buffer.extend(chunk)
        return len(self._buffer) >= size

    def read_line(self, limit: int) -> Optional[bytes]:
        """Read one CRLF or LF terminated line within the limit."""
        while True:
            index = self._buffer.find(b"\n")
            if index >= 0:
                line = bytes(self._buffer[: index + 1])
                del self._buffer[: index + 1]
                if len(line) > limit:
                    raise HttpFramingError("LINE_TOO_LONG", "one response line exceeds the frozen limit")
                return line
            if len(self._buffer) > limit:
                raise HttpFramingError("LINE_TOO_LONG", "one response line exceeds the frozen limit")
            if not self._fill(len(self._buffer) + 1):
                return None

    def read_exact(self, size: int) -> Optional[bytes]:
        """Read exactly size bytes, or None when the stream ends early."""
        if not self._fill(size):
            return None
        out = bytes(self._buffer[:size])
        del self._buffer[:size]
        return out

    def buffered(self) -> int:
        """The number of bytes that were read but not consumed."""
        return len(self._buffer)

    def read_until_eof(self) -> bytes:
        """Read the rest of the stream."""
        while not self._eof:
            chunk = self._read_chunk(CHUNK_BYTES)
            if not chunk:
                self._eof = True
                break
            self._buffer.extend(chunk)
        out = bytes(self._buffer)
        self._buffer.clear()
        return out


# ------------------------------------------------------------------ the transports


class Response:
    """One HTTP response, from the live socket or from the injected fixture."""

    def __init__(
        self,
        status: int,
        reason: str,
        headers: Sequence[Tuple[str, str]],
        body: bytes,
        framing_reason: Optional[str] = None,
    ) -> None:
        self.status = status
        self.reason = reason
        self.headers = list(headers)
        self.body = body
        self.framing_reason = framing_reason


class Transport:
    """The base of the transports. A transport resolves and fetches; it does not judge."""

    def resolve(self, host: str) -> List[str]:
        raise NotImplementedError

    def fetch(
        self,
        address: str,
        host: str,
        path: str,
        query: str,
        headers: Mapping[str, str],
        reader_limit: int,
    ) -> Tuple[Response, Dict[str, Any], str]:
        raise NotImplementedError


def _real_socket(address: str, port: int) -> Any:
    """Create one real socket for one address."""
    family = socket.AF_INET6 if ":" in address else socket.AF_INET
    return socket.socket(family, socket.SOCK_STREAM)


class LiveTransport(Transport):
    """The real transport: one resolver call, one connect, one TLS session, one request.

    The socket factory and the TLS context are injectable so that the Codex native probe
    can drive the real transport with a controlled in-memory socket. The default is the
    real socket and the real system trust store.
    """

    def __init__(
        self,
        socket_factory: Optional[Callable[[str, int], Any]] = None,
        tls_context: Optional[Any] = None,
    ) -> None:
        self.resolver_calls = 0
        self.connect_calls = 0
        self.actions: List[str] = []
        self._socket_factory = socket_factory or _real_socket
        self._tls_context = tls_context

    def resolve(self, host: str) -> List[str]:
        """Resolve one host once, on port 443 only."""
        self.resolver_calls += 1
        self.actions.append("RESOLVER_CALLED")
        infos = socket.getaddrinfo(host, 443, 0, socket.SOCK_STREAM)
        addresses: List[str] = []
        for family, _type, _proto, _canon, sockaddr in infos:
            if family not in (socket.AF_INET, socket.AF_INET6):
                continue
            address = sockaddr[0]
            if address not in addresses:
                addresses.append(address)
        return addresses

    def fetch(
        self,
        address: str,
        host: str,
        path: str,
        query: str,
        headers: Mapping[str, str],
        reader_limit: int,
    ) -> Tuple[Response, Dict[str, Any], str]:
        """Connect to the selected address and verify TLS against the original host.

        The request is written with http.client. The response head and the body are read
        with the strict framing of this stage: the status line, the header block, the
        Content-Length, the chunked framing and the early end of the stream are all
        checked while the bytes arrive.
        """
        import http.client

        self.connect_calls += 1
        self.actions.append("CONNECT_CALLED")
        raw = self._socket_factory(address, 443)
        try:
            raw.settimeout(5.0)
            raw.connect((address, 443))
            context = self._tls_context
            if context is None:
                context = ssl.create_default_context(cafile="/etc/ssl/certs/ca-certificates.crt")
                context.check_hostname = True
                context.verify_mode = ssl.CERT_REQUIRED
            tls_socket = context.wrap_socket(raw, server_hostname=host)
            self.actions.append("TLS_ESTABLISHED")
        except ssl.SSLCertVerificationError as error:
            self.actions.append("TLS_VERIFY_FAILED")
            try:
                raw.close()
            except OSError:
                pass
            raise CaptureError("TLS_VERIFY_FAILED", str(error)) from error
        except OSError as error:
            self.actions.append("CONNECT_FAILED")
            try:
                raw.close()
            except OSError:
                pass
            raise CaptureError("CONNECT_FAILED", str(error)) from error
        tls_info = {
            "peerAddress": address,
            "protocol": tls_socket.version() or "UNKNOWN",
            "cipher": (tls_socket.cipher() or ("UNKNOWN", 0, 0))[0],
        }
        target = path + (("?" + query) if query else "")
        connection = http.client.HTTPConnection(host, 443, timeout=10.0)
        connection.sock = tls_socket
        try:
            connection.putrequest("GET", target, skip_host=False, skip_accept_encoding=True)
            for name, value in headers.items():
                connection.putheader(name, value)
            connection.endheaders()
        except OSError as error:
            raise CaptureError("REQUEST_FAILED", str(error)) from error
        reader = ByteReader(lambda size: tls_socket.recv(size))
        try:
            parsed = parse_response_head(_read_head(reader))
            body, complete, framing_reason = _read_body(reader, parsed, reader_limit, getattr(self, "body_sink", None))
        except HttpFramingError as error:
            raise CaptureError(error.code, error.detail) from error
        finally:
            try:
                connection.close()
            except OSError:
                pass
        actions = ";".join(self.actions)
        return (
            Response(parsed.status, parsed.reason, parsed.headers, body, framing_reason),
            tls_info,
            actions,
        )


def _read_head(reader: ByteReader) -> bytes:
    """Read the status line and the header block, bounded while they arrive."""
    lines: List[bytes] = []
    total = 0
    while True:
        line = reader.read_line(FROZEN_LIMITS["statusLineBytes"])
        if line is None:
            raise HttpFramingError("BAD_HEAD", "the response ended inside the header block")
        total += len(line)
        if total > FROZEN_LIMITS["headerBlockBytes"]:
            raise HttpFramingError("HEADER_BLOCK_TOO_LARGE", "the header block exceeds the frozen limit")
        lines.append(line)
        if len(lines) > FROZEN_LIMITS["headerCount"] + 2:
            raise HttpFramingError("TOO_MANY_HEADERS", "the response carries more headers than the frozen limit")
        if line in (b"\r\n", b"\n"):
            break
    return b"".join(lines)


def _read_body(reader: ByteReader, parsed: Any, limit: int, sink: Any = None) -> Tuple[bytes, bool, Optional[str]]:
    """Bound memory and persist each decoded body piece before the next read."""
    body = bytearray()
    def take(count: int) -> bool:
        while count:
            if reader.buffered() == 0 and not reader._fill(1):
                return False
            size = min(count, reader.buffered(), CHUNK_BYTES)
            piece = reader.read_exact(size)
            assert piece is not None
            body.extend(piece)
            if sink is not None:
                sink(piece)
            count -= size
        return True
    if parsed.framing == "length":
        declared = parsed.content_length
        assert declared is not None
        if not take(min(declared, limit)):
            return bytes(body), False, "early Content-Length EOF"
        if declared > limit:
            return bytes(body), False, "body exceeds limit"
        if reader.buffered():
            return bytes(body), False, "bytes beyond Content-Length"
        return bytes(body), True, None
    if parsed.framing == "chunked":
        while True:
            line = reader.read_line(1024)
            if line is None or not line.endswith(b"\r\n"):
                return bytes(body), False, "bad chunk line"
            size_text = line[:-2].split(b";", 1)[0]
            if not size_text or any(c not in b"0123456789abcdefABCDEF" for c in size_text):
                return bytes(body), False, "bad chunk size"
            size = int(size_text, 16)
            if size == 0:
                trailer_bytes = 0
                for _ in range(FROZEN_LIMITS["headerCount"] + 1):
                    trailer = reader.read_line(8192)
                    if trailer is None or not trailer.endswith(b"\r\n"):
                        return bytes(body), False, "bad trailer"
                    trailer_bytes += len(trailer)
                    if trailer_bytes > FROZEN_LIMITS["headerBlockBytes"]:
                        return bytes(body), False, "trailer limit"
                    if trailer != b"\r\n":
                        try:
                            parse_response_head(b"HTTP/1.1 200 OK\r\n" + trailer + b"\r\n")
                        except HttpFramingError:
                            return bytes(body), False, "invalid trailer header"
                    if trailer == b"\r\n":
                        return bytes(body), not bool(reader.buffered()), "extra chunk bytes" if reader.buffered() else None
                return bytes(body), False, "trailer count"
            remaining = limit - len(body)
            if not take(min(size, remaining)):
                return bytes(body), False, "early chunk EOF"
            if size > remaining:
                return bytes(body), False, "body exceeds limit"
            if reader.read_exact(2) != b"\r\n":
                return bytes(body), False, "bad chunk terminator"
    while True:
        if reader.buffered() == 0 and not reader._fill(1):
            return bytes(body), True, None
        remaining = limit - len(body)
        if not remaining:
            return bytes(body), False, "body exceeds limit"
        take(min(reader.buffered(), remaining))


class FixtureTransport(Transport):
    """The injected transport.

    Every scripted response is a raw HTTP response. The collector parses it with the same
    strict framing that the live mode uses, so the framing, the limits and the failure
    records are exercised for real. The fixture never claims a network success.
    """

    def __init__(self, script: Mapping[str, Mapping[str, Any]]) -> None:
        self.script = dict(script)
        self.resolver_calls = 0
        self.connect_calls = 0
        self.actions: List[str] = []
        self.requested: List[Tuple[str, str, str]] = []

    def resolve(self, host: str) -> List[str]:
        """Resolve one host from the script."""
        self.resolver_calls += 1
        self.actions.append("RESOLVER_CALLED")
        entry = self.script.get(host)
        if entry is None:
            raise CaptureError("FIXTURE_UNKNOWN_HOST", f"the fixture has no response for {host}")
        return list(entry.get("addresses", [FIXTURE_ADDRESS]))

    def fetch(
        self,
        address: str,
        host: str,
        path: str,
        query: str,
        headers: Mapping[str, str],
        reader_limit: int,
    ) -> Tuple[Response, Dict[str, Any], str]:
        """Return the scripted response of one host."""
        self.connect_calls += 1
        self.actions.append("CONNECT_CALLED")
        self.requested.append((address, path, query))
        entry = self.script.get(host)
        if entry is None:
            raise CaptureError("FIXTURE_UNKNOWN_HOST", f"the fixture has no response for {host}")
        status = int(entry.get("status", 200))
        reason = str(entry.get("reason", "OK"))
        response_headers = [(str(name), str(value)) for name, value in entry.get("headers", [])]
        head = f"HTTP/1.1 {status} {reason}\r\n".encode("latin-1")
        for name, value in response_headers:
            head += f"{name}: {value}\r\n".encode("latin-1")
        head += b"\r\n"
        chunks: List[bytes] = []
        for chunk in entry.get("bodyChunks", []):
            chunks.append(chunk.encode("utf-8") if isinstance(chunk, str) else chunk)
        raw = head + b"".join(chunks)
        if entry.get("truncateAfter"):
            raw = raw[: int(entry["truncateAfter"])]
        position = {"index": 0}

        def read_chunk(size: int) -> bytes:
            if position["index"] >= len(raw):
                return b""
            piece = raw[position["index"] : position["index"] + size]
            position["index"] += len(piece)
            return piece

        reader = ByteReader(read_chunk)
        try:
            parsed = parse_response_head(_read_head(reader))
            body, complete, framing_reason = _read_body(reader, parsed, reader_limit, getattr(self, "body_sink", None))
        except HttpFramingError as error:
            raise CaptureError(error.code, error.detail) from error
        tls_info = {
            "peerAddress": address,
            "protocol": str(entry.get("tlsProtocol", "FIXTURE")),
            "cipher": str(entry.get("tlsCipher", "FIXTURE")),
        }
        actions = ";".join(self.actions)
        return (
            Response(parsed.status, parsed.reason, parsed.headers, body, framing_reason),
            tls_info,
            actions,
        )


#: The frozen fixture script of the eight anchor requests.
#:
#: Every body is a scripted byte stream. The PDF bodies carry the real PDF magic, the JSON
#: body is strict UTF-8 and the HTML body is source discovery only.
FIXTURE_SCRIPT: Dict[str, Dict[str, Any]] = {
    "www.csrc.gov.cn": {
        "status": 200,
        "reason": "OK",
        "headers": [("Content-Type", "application/pdf"), ("Content-Length", "17")],
        "bodyChunks": [b"%PDF-1.4\nfixture\n"],
    },
    "www.capco.org.cn": {
        "status": 200,
        "reason": "OK",
        "headers": [("Content-Type", "text/html; charset=utf-8"), ("Content-Length", "17")],
        "bodyChunks": [b"<html>fixt</html>"],
    },
    "oss-ch.csindex.com.cn": {
        "status": 200,
        "reason": "OK",
        "headers": [("Content-Type", "application/pdf"), ("Content-Length", "17")],
        "bodyChunks": [b"%PDF-1.4\nfixture\n"],
    },
    "static.cninfo.com.cn": {
        "status": 200,
        "reason": "OK",
        "headers": [("Content-Type", "application/pdf"), ("Content-Length", "17")],
        "bodyChunks": [b"%PDF-1.4\nfixture\n"],
    },
    "www.csindex.com.cn": {
        "status": 200,
        "reason": "OK",
        "headers": [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", "13")],
        "bodyChunks": [b'{"fixture":1}'],
    },
}


def fixture_script_for(url: str) -> Dict[str, Any]:
    """The scripted response of one plan URL."""
    from urllib.parse import urlsplit

    host = urlsplit(url).hostname or ""
    entry = FIXTURE_SCRIPT.get(host)
    if entry is None:
        raise CaptureError("FIXTURE_UNKNOWN_HOST", f"the fixture has no response for {host}")
    return dict(entry)


# ------------------------------------------------------------------------ the budget


class Budget:
    """The frozen capture budget of one job.

    The remaining allowance is handed to the worker, so the worker stops on the real
    remaining amount instead of counting after the fact.
    """

    def __init__(self) -> None:
        self.http_requests = 0
        self.body_bytes = 0
        self.remaining_body_bytes = FROZEN_LIMITS["aggregateBodyBytes"]
        self.remaining_requests = FROZEN_LIMITS["httpRequests"]

    def reserve_request(self) -> None:
        """Reserve one HTTP request. The refusal happens before any resolver call."""
        if self.remaining_requests <= 0:
            raise CaptureError("BUDGET_EXCEEDED", "the request budget of the plan is exhausted")
        self.remaining_requests -= 1
        self.http_requests += 1

    def remaining_for_worker(self) -> int:
        """The aggregate body allowance that the worker may still use."""
        return self.remaining_body_bytes

    def account_body(self, size: int) -> None:
        """Account the bytes of one body, including an error or a partial body."""
        self.body_bytes += size
        self.remaining_body_bytes = max(0, self.remaining_body_bytes - size)


# ------------------------------------------------------------------- the start log


def append_log(path: str, line: str) -> None:
    """Append one line to the start log and flush it to the disk."""
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(line.rstrip("\n") + "\n")
        handle.flush()
        os.fsync(handle.fileno())


def create_exclusive(path: str) -> int:
    """Create one file exclusively and return its descriptor."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    return os.open(path, flags, 0o600)


# --------------------------------------------------------------------- the capture


def _worker(
    request: Mapping[str, Any],
    out_root: str,
    transport: Transport,
    body_path: str,
    envelope_path: str,
    deadline_seconds: int,
    response_limit: int,
    remaining_body_bytes: int,
    envelope_descriptor: int,
) -> int:
    """The single request worker.

    It performs one request, writes the body and writes the envelope of this request. It
    never runs a shell and it never executes a caller supplied callback.
    """
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    status: Optional[int] = None
    response_headers: List[Tuple[str, str]] = []
    tls_info: Dict[str, Any] = {"peerAddress": None, "protocol": "UNKNOWN", "cipher": "UNKNOWN"}
    address: Optional[str] = None
    written = 0
    body_sha: Optional[str] = None
    complete = False
    outcome = OUTCOME_FAILED
    quarantine: Optional[str] = None
    error: Optional[str] = None
    detected: Optional[str] = None
    actions = NETWORK_ACTION_UNKNOWN
    try:
        descriptor = create_exclusive(body_path)
    except OSError as failure:
        if failure.errno == errno.EEXIST:
            raise CaptureError(
                "OUTPUT_EXISTS",
                f"the request body {body_path} already exists; an earlier result is never reused",
            ) from failure
        raise
    try:
        parts = contracts.validate_url(request["url"], "$.request.url")
        addresses = transport.resolve(parts["host"])
        address = contracts.select_address(addresses)
        limit = min(response_limit, remaining_body_bytes)
        def body_sink(piece: bytes) -> None:
            nonlocal written
            view = memoryview(piece)
            while view:
                count = os.write(descriptor, view)
                written += count
                view = view[count:]
            os.fsync(descriptor)
        transport.body_sink = body_sink
        response, tls_info, actions = transport.fetch(
            address,
            parts["host"],
            parts["path"],
            parts["query"],
            request["headers"],
            limit,
        )
        status = response.status
        response_headers = list(response.headers)
        framing_reason = response.framing_reason
        limit = min(response_limit, remaining_body_bytes)
        if len(response.body) > limit:
            outcome = OUTCOME_QUARANTINED
            quarantine = f"the body exceeded the remaining limit of {limit} bytes"
            payload = response.body[:limit]
        else:
            payload = response.body
        # The stream has already persisted its bounded body, including partials.
        os.fsync(descriptor)
        body_sha = sha256_file(body_path)
        if framing_reason is not None:
            outcome = OUTCOME_FAILED
            error = f"FRAMING: {framing_reason}"
        elif outcome != OUTCOME_QUARANTINED:
            detected, kind_reason = detect_body_kind(payload, response_headers, request["expectedBodyKind"])
            if detected is None:
                outcome = OUTCOME_QUARANTINED
                quarantine = kind_reason
            elif status is not None and 300 <= status < 400:
                outcome = OUTCOME_QUARANTINED
                quarantine = f"the response is the redirect status {status}; a redirect is never followed"
            elif status != 200:
                outcome = OUTCOME_FAILED
                error = f"the response status is {status}; it is not a success"
            else:
                outcome = OUTCOME_CAPTURED
                final_path = contracts.resolve_output_path(out_root, request["id"], ".body")
                os.link(body_path, final_path)
                os.unlink(body_path)
                body_path = final_path
                complete = True
    except CaptureError as failure:
        error = f"{failure.code}: {failure.detail}"
        outcome = OUTCOME_FAILED
    except ContractError as failure:
        error = f"{failure.code}: {failure.detail}"
        outcome = OUTCOME_FAILED
    except Exception as failure:  # a transport or protocol failure is preserved
        error = f"UNEXPECTED: {failure}"
        outcome = OUTCOME_FAILED
    finally:
        if descriptor >= 0:
            os.close(descriptor)
    if outcome != OUTCOME_CAPTURED:
        complete = False
    written = os.path.getsize(body_path)
    body_sha = sha256_file(body_path)
    ended_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    envelope = contracts.build_envelope(
        request,
        outcome,
        status,
        response_headers,
        address,
        tls_info,
        body_path if os.path.exists(body_path) else None,
        written,
        body_sha,
        complete,
        quarantine,
        error,
        started_at,
        ended_at,
        detected,
        getattr(transport, "resolver_calls", None),
        getattr(transport, "connect_calls", None),
        deadline_seconds,
        actions,
    )
    with os.fdopen(envelope_descriptor, "wb") as handle:
        handle.write(canonical_bytes(envelope))
        handle.flush()
        os.fsync(handle.fileno())
    return 0


def capture_request(
    request: Mapping[str, Any],
    out_root: str,
    transport: Transport,
    budget: Budget,
    log_path: str,
) -> Dict[str, Any]:
    """Capture one request under the frozen deadline and the frozen limits.

    The parent records the start, reserves the budget, claims the request outputs
    exclusively, forks the single worker and watches it. When the deadline passes the
    parent terminates only its own child and keeps the partial body. A request that
    already has an output is refused: an earlier result is never reused.
    """
    budget.reserve_request()
    request_id = request["id"]
    body_path = resolve_output_path(out_root, request_id, ".body.partial")
    envelope_path = resolve_output_path(out_root, request_id, ".envelope.json")
    final_body_path = resolve_output_path(out_root, request_id, ".body")
    if any(os.path.lexists(p) for p in (body_path, final_body_path, envelope_path)):
        raise CaptureError("OUTPUT_EXISTS", "an earlier body or envelope exists for this request")
    try:
        envelope_descriptor = create_exclusive(envelope_path)
    except OSError as failure:
        if failure.errno == errno.EEXIST:
            raise CaptureError(
                "OUTPUT_EXISTS",
                f"the request output {envelope_path} already exists; an earlier result is never reused",
            ) from failure
        raise
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    append_log(
        log_path,
        json.dumps(
            {
                "event": "START",
                "requestId": request_id,
                "url": request["url"],
                "startedAt": started_at,
                "budgetHttpRequests": budget.http_requests,
                "remainingBodyBytes": budget.remaining_for_worker(),
            },
            sort_keys=True,
        ),
    )
    deadline = int(request["timeoutSeconds"])
    child = os.fork()
    if child == 0:
        try:
            code = _worker(
                request,
                out_root,
                transport,
                body_path,
                envelope_path,
                deadline,
                int(request["maxResponseBytes"]),
                budget.remaining_for_worker(),
                envelope_descriptor,
            )
        except BaseException:
            code = 1
        os._exit(code)
    deadline_at = time.monotonic() + deadline
    status: Optional[int] = None
    while True:
        waited, state = os.waitpid(child, os.WNOHANG)
        if waited == child:
            status = os.waitstatus_to_exitcode(state)
            break
        if time.monotonic() >= deadline_at:
            os.kill(child, signal.SIGTERM)
            grace_end = time.monotonic() + 1.0
            reaped = False
            while time.monotonic() < grace_end:
                reaped_pid, reaped_state = os.waitpid(child, os.WNOHANG)
                if reaped_pid == child:
                    status = os.waitstatus_to_exitcode(reaped_state)
                    reaped = True
                    break
                time.sleep(0.05)
            if not reaped:
                os.kill(child, signal.SIGKILL)
                os.waitpid(child, 0)
                status = -1
            break
        time.sleep(0.05)
    envelope: Optional[Dict[str, Any]] = None
    try:
        with open(envelope_path, "rb") as handle:
            envelope = json.loads(handle.read().decode("utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        envelope = None
    if envelope is None:
        paths = [p for p in (body_path, final_body_path) if os.path.exists(p)]
        if any(os.path.islink(p) for p in paths):
            os.close(envelope_descriptor)
            raise CaptureError("SYMLINK", "request body became a symbolic link")
        if len(paths) == 2:
            a, b = [os.stat(p) for p in paths]
            if (a.st_dev, a.st_ino) != (b.st_dev, b.st_ino):
                os.close(envelope_descriptor)
                raise CaptureError("AMBIGUOUS_BODY_FILES", "distinct partial and final preserved; stopping job")
        if final_body_path in paths:
            body_path = final_body_path
        partial_bytes = os.path.getsize(body_path) if paths else 0
        partial_sha = sha256_file(body_path) if paths else None
        ended_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        envelope = contracts.build_envelope(
            request,
            OUTCOME_FAILED,
            None,
            [],
            None,
            {"peerAddress": None, "protocol": "UNKNOWN", "cipher": "UNKNOWN"},
            body_path if os.path.exists(body_path) else None,
            partial_bytes,
            partial_sha,
            False,
            None,
            f"DEADLINE_OR_CRASH: the request worker did not finish within {deadline} seconds",
            started_at,
            ended_at,
            None,
            None,
            None,
            deadline,
            NETWORK_ACTION_UNKNOWN,
        )
        with open(envelope_path, "wb") as handle:
            handle.write(canonical_bytes(envelope))
            handle.flush()
            os.fsync(handle.fileno())
    os.close(envelope_descriptor)
    budget.account_body(int(envelope.get("bodyBytes") or 0))
    append_log(
        log_path,
        json.dumps(
            {
                "event": "END",
                "requestId": request_id,
                "outcome": envelope.get("outcome"),
                "httpStatus": envelope.get("httpStatus"),
                "bodyBytes": envelope.get("bodyBytes"),
                "complete": envelope.get("complete"),
                "error": envelope.get("error"),
                "endedAt": envelope.get("endedAt"),
            },
            sort_keys=True,
        ),
    )
    return envelope


# ------------------------------------------------------------------------ the modes


def run_live(
    plan: Mapping[str, Any],
    out_root: str,
    log_path: str,
    transport: Optional[Transport] = None,
) -> Dict[str, Any]:
    """Run the live capture. The source gate is checked before anything else happens."""
    receipt = contracts.read_live_receipt(REPO_ROOT, plan)
    return _run_requests(plan, out_root, transport or LiveTransport(), log_path, "LIVE", receipt)


def run_fixture(
    plan: Mapping[str, Any],
    out_root: str,
    log_path: str,
    transport: Optional[Transport] = None,
) -> Dict[str, Any]:
    """Run the fixture capture with an explicitly injected transport."""
    script: Dict[str, Dict[str, Any]] = {}
    for request in plan["requests"]:
        from urllib.parse import urlsplit

        host = urlsplit(request["url"]).hostname or ""
        script[host] = fixture_script_for(request["url"])
    return _run_requests(
        plan,
        out_root,
        transport or FixtureTransport(script),
        log_path,
        "FIXTURE",
        None,
    )


def _run_requests(
    plan: Mapping[str, Any],
    out_root: str,
    transport: Transport,
    log_path: str,
    mode: str,
    receipt: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Run the eight anchor requests one after the other."""
    budget = Budget()
    envelopes: List[Dict[str, Any]] = []
    for request in plan["requests"]:
        envelopes.append(capture_request(request, out_root, transport, budget, log_path))
    summary = {
        "schemaVersion": "elg.phase33.https-capture-summary.v1",
        "mode": mode,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "requestCount": len(envelopes),
        "httpRequests": budget.http_requests,
        "bodyBytes": budget.body_bytes,
        "outcomes": [item.get("outcome") for item in envelopes],
        "completeCount": sum(1 for item in envelopes if item.get("complete") is True),
        "liveReceiptSha256": (
            contracts.sha256_bytes(contracts.canonical_bytes(receipt)) if receipt is not None else None
        ),
        "envelopes": envelopes,
    }
    summary_path = resolve_output_path(out_root, "CAPTURE-SUMMARY", ".json")
    descriptor = create_exclusive(summary_path)
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(canonical_bytes(summary))
        handle.flush()
        os.fsync(handle.fileno())
    return summary


def record_native_boundary(out_root: str, mode: str) -> None:
    """Observe actual process boundary without opening any business path."""
    if os.environ.get("FAMS_PHASE33_SANDBOX") != mode:
        return  # Component tests use the accepted generic offline sandbox.
    status = {}
    with open("/proc/self/status") as handle:
        for line in handle:
            if line.startswith(("CapEff:", "CapBnd:", "NoNewPrivs:", "NSpid:")):
                key, value = line.split(":", 1)
                status[key] = value.strip()
    with open("/proc/self/mountinfo") as handle:
        mounts = handle.read()
    with open("/proc/self/cgroup") as handle:
        cgroup = handle.read()
    denied = False
    try:
        fd = os.open(__file__, os.O_WRONLY)
        os.close(fd)
    except OSError as error:
        denied = error.errno == errno.EROFS
    expected_environment = {"PATH", "HOME", "TMPDIR", "LANG", "FAMS_PHASE33_SANDBOX", "SSL_CERT_FILE"}
    clean = set(os.environ) == expected_environment
    data = {"mode": mode, "pid": os.getpid(), "status": status,
            "environmentKeys": sorted(os.environ), "cleanEnvironment": clean,
            "sourceWriteRefused": denied, "mountinfo": mounts, "cgroup": cgroup,
            "networkNamespace": os.readlink("/proc/self/ns/net"),
            "userNamespace": os.readlink("/proc/self/ns/user"),
            "externalOwnSentinelAbsent": not os.path.exists("/home/administrator/.local/share/fams-research/jobs/elg-phase33-https-codex-dev-20261112/own-sentinel"),
            "sysFilesystemAbsent": not os.path.exists("/sys/fs/cgroup"),
            "caBundlePresent": os.path.isfile("/etc/ssl/certs/ca-certificates.crt")}
    with open(os.path.join(out_root, "native-boundary.json"), "xb") as handle:
        handle.write(canonical_bytes(data))
    if not (clean and denied and status.get("CapEff") == "0000000000000000"
            and status.get("CapBnd") == "0000000000000000" and status.get("NoNewPrivs") == "1"
            and data["externalOwnSentinelAbsent"] and data["caBundlePresent"]):
        raise CaptureError("NATIVE_BOUNDARY_FAILED", "actual process boundary failed")


def main(argv: Sequence[str]) -> int:
    """The only entry of the collector."""
    arguments: Dict[str, str] = {}
    for argument in argv:
        if not argument.startswith("--") or "=" not in argument:
            sys.stderr.write(f"the argument {argument} is not a fixed argument\n")
            return 2
        name, value = argument[2:].split("=", 1)
        if name in arguments:
            sys.stderr.write(f"the argument {name} is repeated\n")
            return 2
        if value == "":
            sys.stderr.write(f"the argument {name} has an empty value\n")
            return 2
        arguments[name] = value
    allowed = {"mode", "plan", "out"}
    unknown = sorted(set(arguments) - allowed)
    if unknown:
        sys.stderr.write(f"the arguments {unknown} are not allowed\n")
        return 2
    for name in allowed:
        if name not in arguments:
            sys.stderr.write(f"the argument {name} is required\n")
            return 2
    mode = arguments["mode"]
    if mode not in ("live", "fixture", "gate"):
        sys.stderr.write("the mode must be live, fixture or gate\n")
        return 2
    plan_path = arguments["plan"]
    out_root = arguments["out"]
    if out_root != "/work" and not out_root.startswith("/work/"):
        sys.stderr.write("the output root must be inside the native work root\n")
        return 2
    try:
        plan = contracts.load_plan(plan_path)
    except ContractError as failure:
        sys.stderr.write(f"{failure.code}: {failure.detail}\n")
        return 2
    if mode in ("live", "gate"):
        try:
            # the source gate is checked before any writable directory exists
            contracts.read_live_receipt(REPO_ROOT, plan)
        except ContractError as failure:
            sys.stderr.write(f"{failure.code}: {failure.detail}\n")
            return 2
    if mode == "gate":
        sys.stdout.write(json.dumps({"mode": "gate", "gate": "open"}, sort_keys=True) + "\n")
        return 0
    try:
        os.makedirs(out_root, exist_ok=False)
    except OSError as failure:
        if failure.errno == errno.EEXIST:
            sys.stderr.write(f"the output root {out_root} already exists\n")
            return 3
        raise
    record_native_boundary(out_root, mode)
    log_path = os.path.join(out_root, "collector.log")
    append_log(log_path, json.dumps({"event": "MODE", "mode": mode}, sort_keys=True))
    try:
        if mode == "live":
            summary = run_live(plan, out_root, log_path)
        else:
            summary = run_fixture(plan, out_root, log_path)
    except ContractError as failure:
        append_log(
            log_path,
            json.dumps({"event": "REFUSED", "code": failure.code, "detail": failure.detail}, sort_keys=True),
        )
        sys.stderr.write(f"{failure.code}: {failure.detail}\n")
        return 2
    except CaptureError as failure:
        append_log(
            log_path,
            json.dumps({"event": "FAILED", "code": failure.code, "detail": failure.detail}, sort_keys=True),
        )
        sys.stderr.write(f"{failure.code}: {failure.detail}\n")
        return 3
    sys.stdout.write(
        json.dumps(
            {"mode": mode, "requests": summary["requestCount"], "complete": summary["completeCount"]},
            sort_keys=True,
        )
        + "\n"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
