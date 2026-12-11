#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the Python client of the accountant's writer.

A role never opens a persistent artifact. It sends its bytes to the accountant over the
typed writer channel and it waits for the acknowledgement of the accountant. The channel
carries a closed frame with a strictly increasing sequence, and a refused frame never
writes a byte.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import threading
from functools import wraps
from typing import Any

WRITER_SCHEMA = "fams.phase31b.writer.v1"
MAX_CHUNK_BYTES = 64 * 1024
OPERATIONS = ("mkdir", "mkdir-exclusive", "open", "open-append", "write", "close", "rename")


class WriterRefusal(Exception):
    """The refusal of the accountant."""

    def __init__(self, reason: str) -> None:
        super().__init__(f"EVIDENCE_REJECTED writer: {reason}")
        self.reason = reason


def serialized(method):
    """One channel has one sequence/ACK owner, including multi-frame file operations."""
    @wraps(method)
    def call(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return call


class WriterClient:
    """The synchronous client of the accountant."""

    def __init__(self, fd: int, job_id: str, role: str, start_sequence: int = 0) -> None:
        self._lock = threading.RLock()
        self._fd = fd
        self._job_id = job_id
        self._role = role
        # The channel already carries the frames of the earlier controls, so the client
        # continues the sequence of its channel instead of restarting it.
        self._sequence = start_sequence
        self._buffer = b""

    def _send(self, frame: dict[str, Any]) -> dict[str, Any]:
        payload = (json.dumps(frame, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
        offset = 0
        view = memoryview(payload)
        while offset < len(view):
            written = os.write(self._fd, view[offset:])
            if written <= 0:
                raise WriterRefusal("the writer frame was not written completely")
            offset += written
        answer = self._receive()
        if answer.get("schemaVersion") != WRITER_SCHEMA or answer.get("seq") != frame["seq"]:
            raise WriterRefusal("the ACK does not match the transmitted sequence")
        return answer

    def _receive(self) -> dict[str, Any]:
        while b"\n" not in self._buffer:
            chunk = os.read(self._fd, 65536)
            if not chunk:
                raise WriterRefusal("the accountant closed the writer channel")
            self._buffer += chunk
        line, _, rest = self._buffer.partition(b"\n")
        self._buffer = rest
        answer = json.loads(line.decode("utf-8"))
        if answer.get("status") != "ACK":
            raise WriterRefusal(str(answer.get("reason", "unknown")))
        return answer

    @property
    def sequence(self) -> int:
        return self._sequence

    def _frame(self, operation: str, relative_path: str, offset: int, payload: bytes,
               target: str = "") -> dict[str, Any]:
        frame = {
            "schemaVersion": WRITER_SCHEMA,
            "jobId": self._job_id,
            "role": self._role,
            "seq": self._sequence,
            "operation": operation,
            "relativePath": relative_path,
            "targetRelativePath": target,
            "offset": offset,
            "bytesLength": len(payload),
            "bytesSha256": hashlib.sha256(payload).hexdigest(),
            "payloadBase64": base64.b64encode(payload).decode("ascii"),
        }
        self._sequence += 1
        return frame

    @serialized
    def mkdir(self, relative_path: str) -> dict[str, Any]:
        return self._send(self._frame("mkdir", relative_path, 0, b""))

    @serialized
    def mkdir_exclusive(self, relative_path: str) -> dict[str, Any]:
        return self._send(self._frame("mkdir-exclusive", relative_path, 0, b""))

    @serialized
    def open(self, relative_path: str) -> dict[str, Any]:
        return self._send(self._frame("open", relative_path, 0, b""))

    @serialized
    def open_append(self, relative_path: str) -> dict[str, Any]:
        return self._send(self._frame("open-append", relative_path, 0, b""))

    @serialized
    def write(self, relative_path: str, offset: int, payload: bytes) -> dict[str, Any]:
        if len(payload) > MAX_CHUNK_BYTES:
            raise WriterRefusal(f"the chunk carries {len(payload)} bytes")
        return self._send(self._frame("write", relative_path, offset, payload))

    @serialized
    def close(self, relative_path: str) -> dict[str, Any]:
        return self._send(self._frame("close", relative_path, 0, b""))

    @serialized
    def rename(self, source: str, target: str) -> dict[str, Any]:
        return self._send(self._frame("rename", source, 0, b"", target))

    @serialized
    def operation(self, name: str, relative_path: str = "", payload: bytes = b"") -> dict[str, Any]:
        """Run one operation of the accountant that carries no file."""
        return self._send(self._frame(name, relative_path, 0, payload))

    @serialized
    def write_file(self, relative_path: str, payload: bytes) -> dict[str, Any]:
        """Write a whole file in bounded chunks and close it."""
        self.open(relative_path)
        offset = 0
        while offset < len(payload):
            chunk = payload[offset:offset + MAX_CHUNK_BYTES]
            self.write(relative_path, offset, chunk)
            offset += len(chunk)
        return self.close(relative_path)

    @serialized
    def append_file(self, relative_path: str, payload: bytes) -> dict[str, Any]:
        """Append to a file that already exists and close it.

        The file offset and the cursor of the payload are two different numbers: the first
        one is the length of the file, the second one walks the payload.
        """
        answer = self.open_append(relative_path)
        file_offset = int(answer.get("fileBytes", 0))
        cursor = 0
        while cursor < len(payload):
            chunk = payload[cursor:cursor + MAX_CHUNK_BYTES]
            self.write(relative_path, file_offset, chunk)
            file_offset += len(chunk)
            cursor += len(chunk)
        return self.close(relative_path)

    def _absolute(self, relative_path: str) -> str:
        root = os.environ.get("PHASE31B_WRITE_ROOT", "")
        return os.path.join(root, relative_path) if root else relative_path
