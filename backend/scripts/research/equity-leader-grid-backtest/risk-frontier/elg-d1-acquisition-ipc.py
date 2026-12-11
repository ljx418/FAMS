"""Bounded synchronous IPC. Accountant sequence belongs to the server channel."""
from __future__ import annotations
import hashlib
import json
import socket
import threading

MAX_MESSAGE = 1024 * 1024
BLOCK = 65536

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)

class JsonChannel:
    def __init__(self, connection, timeout=60.0):
        self.connection = connection if isinstance(connection, socket.socket) else socket.socket(fileno=connection)
        self.connection.settimeout(timeout)
        self.buffer = bytearray()
        self.lock = threading.RLock()

    def send(self, document):
        data = (canonical(document) + "\n").encode()
        if len(data) > MAX_MESSAGE:
            raise RuntimeError("ipc_request_exceeds_1MiB")
        self.connection.sendall(data)

    def receive(self):
        while True:
            end = self.buffer.find(b"\n")
            if end >= 0:
                if end + 1 > MAX_MESSAGE:
                    raise RuntimeError("ipc_response_exceeds_1MiB")
                line = bytes(self.buffer[:end])
                del self.buffer[:end + 1]
                return json.loads(line)
            if len(self.buffer) >= MAX_MESSAGE:
                raise RuntimeError("ipc_unterminated_message_exceeds_1MiB")
            data = self.connection.recv(min(BLOCK, MAX_MESSAGE - len(self.buffer)))
            if not data:
                raise RuntimeError("ipc_early_eof")
            self.buffer.extend(data)

    def call(self, request):
        with self.lock:
            self.send(request)
            reply = self.receive()
            if reply.get("streamBytes") is not None:
                length = int(reply["streamBytes"])
                if not 0 <= length <= 8 * 1024 * 1024:
                    raise RuntimeError("ipc_stream_exceeds_wire_limit")
                payload = bytearray()
                while len(payload) < length:
                    block = self.receive()
                    if block.get("offset") != len(payload):
                        raise RuntimeError("ipc_stream_offset_mismatch")
                    part = bytes.fromhex(block.get("hex", ""))
                    if not part or len(part) > BLOCK or len(payload) + len(part) > length:
                        raise RuntimeError("ipc_invalid_stream_chunk")
                    payload.extend(part)
                end = self.receive()
                digest = hashlib.sha256(payload).hexdigest()
                if end != {"done": length, "sha256": digest}:
                    raise RuntimeError("ipc_stream_digest_mismatch")
                reply["responseHex"] = payload.hex()
            return reply

    def call_checked(self, request):
        if request.get("op")=="write" and request.get("operation")=="write" and len(request.get("payloadHex",""))>131072:
            return self.write(request["relativePath"],bytes.fromhex(request["payloadHex"]))
        answer = self.call(request)
        if answer.get("ok") is not True:
            raise RuntimeError(str(answer.get("blocked") or answer.get("error") or "ipc_refused"))
        return answer

class AccountantChannel(JsonChannel):
    def __init__(self, connection, timeout=60.0):
        super().__init__(connection, timeout)
        self.sequence = None

    def call(self, request):
        with self.lock:
            if self.sequence is None:
                self.send({"hello": True})
                answer = self.receive()
                self.sequence = answer["nextSeq"]
            digest = hashlib.sha256(canonical(request).encode()).hexdigest()
            seq = self.sequence
            self.send({"seq": seq, "requestHash": digest, "request": request})
            answer = self.receive()
            if answer.get("ackSeq") != seq or answer.get("requestHash") != digest:
                raise RuntimeError("accountant_ack_binding_mismatch")
            self.sequence += 1
            return answer

    def write(self, path, payload, exclusive=False):
        previous=self.call_checked({"op":"stat","relativePath":path})
        if previous.get("exists"):
            digest=hashlib.sha256(payload).hexdigest()
            if not exclusive and previous["bytes"]==len(payload) and previous["sha256"]==digest:
                return {"ok":True,"bytes":len(payload),"fileSha256":digest,"reused":True}
            if not exclusive and len(payload)<=BLOCK and path.startswith(("reports/","runtime/","seals/")):
                return self.call_checked({"op":"write","operation":"write","relativePath":path,"payloadHex":payload.hex()})
            if not exclusive and path.startswith(("reports/","runtime/","seals/")):
                revision=path+".v-"+digest
                self.write(revision,payload)
                return self.call_checked({"op":"write","operation":"promote","relativePath":path,"sourceRelativePath":revision})
            raise RuntimeError("append_only_existing_file:"+path)
        self.call_checked({"op": "write", "operation": "open", "relativePath": path,
                           "exclusive": exclusive})
        for offset in range(0, len(payload), BLOCK):
            self.call_checked({"op": "write", "operation": "append", "relativePath": path,
                               "offset": offset, "payloadHex": payload[offset:offset+BLOCK].hex()})
        return self.call_checked({"op": "write", "operation": "close", "relativePath": path})

    def persist_raw(self, metadata, request, response):
        start = self.call_checked({"op": "raw-begin", **metadata,
                                   "requestBytes": len(request), "responseBytes": len(response)})
        token = start["rawToken"]
        for kind, data in (("request", request), ("response", response)):
            for offset in range(0, len(data), BLOCK):
                self.call_checked({"op": "raw-chunk", "rawToken": token, "kind": kind,
                                   "offset": offset, "payloadHex": data[offset:offset+BLOCK].hex()})
        return self.call_checked({"op": "raw-finish", "rawToken": token})
