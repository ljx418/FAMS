#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the byte exact oracle of the original SDK.

The oracle drives the ORIGINAL `baostock.util.socketutil.send_msg` over a controlled
socket pair and it compares its projection with the frozen projection of the boundary:

* the request bytes that the original SDK produced are the frozen request bytes;
* the string that the original SDK returned is the frozen projection of the response;
* the projection of the adapter is the same string;
* a real pandas DataFrame is built from the rows of the response.

The oracle never touches the network: the server side is a thread of this process and the
socket pair is local.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import socket
import sys
import threading
import zlib
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))

MESSAGE_SPLIT = "\x01"
TERMINATOR = b"<![CDATA[]]>\n"
CLIENT_VERSION = "00.9.10"
ORACLE_TIMEOUT_SECONDS = 20.0


def _load(module_name: str, file_name: str) -> Any:
    specification = importlib.util.spec_from_file_location(module_name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(specification)
    assert specification.loader is not None
    specification.loader.exec_module(module)
    return module


wire = _load("phase31b_wire", "elg-d1-network-wire.py")


def build_request(message_type: str, body: str) -> bytes:
    """The frozen request bytes of one message."""
    header = CLIENT_VERSION + MESSAGE_SPLIT + message_type + MESSAGE_SPLIT + str(len(body)).rjust(10, "0")
    head_body = header + body
    crc = zlib.crc32(head_body.encode("utf-8")) & 0xFFFFFFFF
    return (head_body + MESSAGE_SPLIT + str(crc)).encode("utf-8")


def build_frame(message_type: str, body: str, compressed: bool) -> bytes:
    """A controlled response frame."""
    if compressed:
        payload = zlib.compress(body.encode("utf-8"), 6)
        header = CLIENT_VERSION + MESSAGE_SPLIT + message_type + MESSAGE_SPLIT + str(len(payload)).rjust(10, "0")
        return header.encode("utf-8") + payload + TERMINATOR
    header = CLIENT_VERSION + MESSAGE_SPLIT + message_type + MESSAGE_SPLIT + str(len(body)).rjust(10, "0")
    return header.encode("utf-8") + body.encode("utf-8") + TERMINATOR


def serve(connection: socket.socket, frame: bytes, received: list[bytes]) -> None:
    """The controlled server of the oracle.

    The socket pair is ALREADY connected, so the server uses the peer of the client
    directly. The read and the write are bounded, so the oracle never waits forever.
    """
    connection.settimeout(ORACLE_TIMEOUT_SECONDS)
    buffer = b""
    try:
        while b"\n" not in buffer:
            chunk = connection.recv(65536)
            if not chunk:
                return
            buffer += chunk
        received.append(buffer)
        connection.sendall(frame)
    except OSError:
        return


def run_case(
    socketutil: Any,
    message_type: str,
    body: str,
    frame: bytes,
    compressed: bool,
) -> dict[str, Any]:
    """Run one case of the oracle and return its observations."""
    client, server = socket.socketpair()
    received: list[bytes] = []
    client.settimeout(ORACLE_TIMEOUT_SECONDS)
    thread = threading.Thread(target=serve, args=(server, frame, received), daemon=True)
    thread.start()
    setattr(socketutil.context, "default_socket", client)
    # The original SDK sends the message as it is: the message already carries the header,
    # the body and the digest, and the SDK only appends the final line feed.
    request = build_request(message_type, body).decode("utf-8")
    try:
        returned = socketutil.send_msg(request)
    finally:
        thread.join(ORACLE_TIMEOUT_SECONDS)
        client.close()
        server.close()
    expected_request = build_request(message_type, body) + b"\n"
    actual_request = received[0] if received else b""
    projection = wire.project_response(frame)[0]
    sdk_rows = []
    sdk_fields = []
    if message_type == "95" and isinstance(returned, str):
        segments = returned[21:-1].split(MESSAGE_SPLIT)
        if len(segments) > 8 and segments[0] == "0":
            from baostock.data.resultset import ResultData
            result = ResultData()
            result.error_code = "0"
            result.setData(segments[6])
            sdk_fields = segments[8].split(',')
            while result.next():
                sdk_rows.append(result.get_row_data())
    return {
        "sdkRows": sdk_rows,
        "sdkFields": sdk_fields,
        "messageType": message_type,
        "compressed": compressed,
        "requestBytesMatch": actual_request == expected_request,
        "expectedRequestSha256": wire.hashlib.sha256(expected_request).hexdigest(),
        "actualRequestSha256": wire.hashlib.sha256(actual_request).hexdigest(),
        "returnedMatchesProjection": returned == projection,
        "returnedLength": len(returned) if isinstance(returned, str) else -1,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="the byte exact oracle of the original SDK")
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args()

    if os.environ.get("PHASE31B_SOFTWARE_SITE"):
        sys.path.insert(0, os.environ["PHASE31B_SOFTWARE_SITE"])

    import baostock.util.socketutil as socketutil

    report: dict[str, Any] = {"suite": "oracle", "checks": 0, "failures": [], "facts": {}}

    def check(name: str, condition: bool, detail: str = "") -> None:
        report["checks"] += 1
        if not condition:
            report["failures"].append(name + (": " + detail if detail else ""))

    login_body = "login" + MESSAGE_SPLIT + "anonymous" + MESSAGE_SPLIT + "123456" + MESSAGE_SPLIT + "0"
    login_frame = build_frame("01", "0" + MESSAGE_SPLIT + "success" + MESSAGE_SPLIT + "login" +
                              MESSAGE_SPLIT + "anonymous" + MESSAGE_SPLIT + "\n", False)
    login_case = run_case(socketutil, "00", login_body, login_frame, False)
    check("the original SDK produced the frozen request bytes", login_case["requestBytesMatch"],
          str(login_case))
    check("the original SDK returned the frozen projection", login_case["returnedMatchesProjection"],
          str(login_case))

    data_body = "query_history_k_data_plus" + MESSAGE_SPLIT + "anonymous" + MESSAGE_SPLIT + "1" + \
        MESSAGE_SPLIT + "10000" + MESSAGE_SPLIT + "sh.600000" + MESSAGE_SPLIT + \
        "date,code,open,high,low,close" + MESSAGE_SPLIT + "2005-11-01" + MESSAGE_SPLIT + \
        "2026-10-28" + MESSAGE_SPLIT + "d" + MESSAGE_SPLIT + "3"
    document = json.dumps({"record": [["2006-01-04", "sh.600000", "10.0", "10.1", "9.9", "10.05"]]},
                          separators=(",", ":"))
    data_body_response = ("0" + MESSAGE_SPLIT + "success" + MESSAGE_SPLIT +
                          "query_history_k_data_plus" + MESSAGE_SPLIT + "anonymous" + MESSAGE_SPLIT +
                          "1" + MESSAGE_SPLIT + "10000" + MESSAGE_SPLIT + document + MESSAGE_SPLIT +
                          "sh.600000" + MESSAGE_SPLIT + "date,code,open,high,low,close" + MESSAGE_SPLIT +
                          "2005-11-01" + MESSAGE_SPLIT + "2026-10-28" + MESSAGE_SPLIT + "d" + MESSAGE_SPLIT + "3" +
                          MESSAGE_SPLIT + "\n")
    data_frame = build_frame("96", data_body_response, True)
    data_case = run_case(socketutil, "95", data_body, data_frame, True)
    check("the original SDK produced the frozen request bytes of a query", data_case["requestBytesMatch"],
          str(data_case))
    check("the original SDK returned the frozen projection of a compressed response",
          data_case["returnedMatchesProjection"], str(data_case))

    extra_cases = {}
    for name, kind, message, response in [
        ("logout", "02", "logout\x01anonymous", build_frame("03", "0\x01success\x01logout\x01anonymous\x01\n", False)),
        ("chinese_error", "95", data_body, build_frame("04", "10004006\x01参数错误，请检查。\x01query_history_k_data_plus\x01anonymous\x011\x0110000\x01{\"record\":[]}\x01\n", False)),
        ("empty_terminal", "95", data_body.replace("\x011\x0110000", "\x013\x0110000"),
         build_frame("96", data_body_response.replace(document, '{"record":[]}').replace("\x011\x0110000", "\x013\x0110000"), True)),
    ]:
        case = run_case(socketutil, kind, message, response, name == "empty_terminal")
        extra_cases[name] = case
        check("original SDK request agrees for " + name, case["requestBytesMatch"])
        check("original SDK response agrees for " + name, case["returnedMatchesProjection"])

    # The real pandas DataFrame of the rows of the response.
    import pandas

    frame = pandas.DataFrame(data_case["sdkRows"], columns=data_case["sdkFields"])
    check("the real pandas builds the frame", list(frame.columns) == ["date", "code", "open", "high", "low", "close"])
    check("the frame carries its rows", len(frame) == 1)
    report["facts"] = {
        "pandasVersion": pandas.__version__,
        "login": login_case,
        "query": data_case,
        "additionalCases": extra_cases,
    }
    with open(arguments.out, "w", encoding="utf-8") as handle:
        json.dump(report, handle, sort_keys=True, indent=2)
        handle.write("\n")
    sys.stderr.write(json.dumps(report, sort_keys=True) + "\n")
    return 0 if not report["failures"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
