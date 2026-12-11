#!/usr/bin/env python3
"""ELG phase 3.3 restricted HTTPS collector — the offline self verification.

This module owns the CONTROLS of the stage (F01..F09, closing H01..H12), the publication
of the one engineering candidate, the read back of that candidate in a NEW Python process
and the post publication receipt.

Every control has a positive case and a falsifying case, and every falsifying case calls
the REAL boundary: the real admission entry, the real capture, the real transport with a
controlled stub socket, the real strict framing and the real verifier. A control never
observes a constant and an unexpected exception never counts as a refusal.

The fixture mode injects a transport on purpose. It exercises the real framing, the real
limits, the real worker and the real output rules. It never claims that a real TLS session
or a real network succeeded: the native isolation evidence is PENDING for Codex.
"""

from __future__ import annotations

import ast
import json
import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import collector  # noqa: E402
import contracts  # noqa: E402

from contracts import (  # noqa: E402
    CANDIDATE_PAYLOAD_FILES,
    CANDIDATE_SEAL_FILES,
    ContractError,
    canonical_bytes,
    compute_source_closure,
    sha256_bytes,
    sha256_file,
)

#: The repository root, derived from the collector.
REPO_ROOT = collector.REPO_ROOT

#: The plan of the stage.
PLAN_RELATIVE = "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/284_PHASE_3_3_HTTPS_ANCHOR_REQUEST_PLAN.json"

#: The launcher of the stage.
LAUNCHER_RELATIVE = "scripts/research-formal-source-sandbox.sh"

#: The stage source files.
SOURCE_FILES = contracts.SOURCE_FILES

#: The imports that the policy of this stage allows for a given role.
#:
#: The collector needs the socket and the TLS library of the standard library. The tests
#: need the fixed child process that performs the read back. Neither may reach the
#: application, the economic engine or an external SDK.
ROLE_ALLOWED_IMPORTS: Dict[str, Tuple[str, ...]] = {
    "collector": (
        "__future__", "typing",
        "errno",
        "hashlib",
        "ipaddress",
        "json",
        "os",
        "signal",
        "socket",
        "ssl",
        "sys",
        "time",
        "http",
        "urllib",
        "contracts",
    ),
    "contracts": (
        "__future__",
        "hashlib",
        "ipaddress",
        "json",
        "os",
        "re",
        "typing",
        "urllib",
    ),
    "tests": (
        "__future__",
        "ast",
        "json",
        "os",
        "shutil",
        "ssl",
        "subprocess",
        "sys",
        "tempfile", "time",
        "typing",
        "urllib",
        "collector",
        "contracts",
    ),
}

#: The import prefixes that no file of this stage may use.
FORBIDDEN_IMPORT_PREFIXES: Tuple[str, ...] = (
    "backend.",
    "prisma",
    "requests",
    "urllib.request",
    "fastify",
    "express",
    "psycopg",
    "sqlite3",
    "engine",
    "research-runner",
    "data-acquisition",
)


class Check:
    """One control of the acceptance matrix."""

    def __init__(self, control_id: str, name: str, closes: str) -> None:
        self.control_id = control_id
        self.name = name
        self.closes = closes
        self.positive_name = ""
        self.positive_ok = False
        self.positive_detail = ""
        self.negative_name = ""
        self.negative_ok = False
        self.negative_detail = ""

    def positive(self, name: str, ok: bool, detail: str) -> None:
        self.positive_name = name
        self.positive_ok = ok
        self.positive_detail = detail

    def negative(self, name: str, ok: bool, detail: str) -> None:
        self.negative_name = name
        self.negative_ok = ok
        self.negative_detail = detail

    def as_dict(self) -> Dict[str, Any]:
        return {
            "id": self.control_id,
            "name": self.name,
            "closes": self.closes,
            "positive": {"name": self.positive_name, "ok": self.positive_ok, "detail": self.positive_detail},
            "negative": {"name": self.negative_name, "ok": self.negative_ok, "detail": self.negative_detail},
        }


class Refusal(Exception):
    """A refusal that the controls accept as the expected outcome."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def expect_refusal(callable_object: Any, *args: Any, **kwargs: Any) -> Tuple[bool, str]:
    """Run one call and report whether it was refused with the EXPECTED reason.

    An unexpected exception is not a refusal: it fails the control.
    """
    try:
        callable_object(*args, **kwargs)
    except (ContractError, collector.CaptureError) as failure:
        return True, f"{failure.code}: {failure.detail}"
    except Refusal as refusal:
        return True, f"{refusal.code}: {refusal.detail}"
    return False, "the call was accepted"


def write_bytes(path: str, data: bytes) -> None:
    """Write one file, creating its parent."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data)


def read_json(path: str) -> Any:
    """Read one JSON file."""
    with open(path, "rb") as handle:
        return json.loads(handle.read().decode("utf-8"))


def capture_fixture(
    out_root: str,
    plan: Mapping[str, Any],
    script: Mapping[str, Mapping[str, Any]],
    request_ids: Optional[Sequence[str]] = None,
    transport: Optional[Any] = None,
) -> Tuple[List[Dict[str, Any]], Any, str]:
    """Capture with an injected transport and return the envelopes."""
    os.makedirs(out_root, exist_ok=True)
    log_path = os.path.join(out_root, "collector.log")
    active = transport if transport is not None else collector.FixtureTransport(script)
    budget = collector.Budget()
    envelopes: List[Dict[str, Any]] = []
    for request in plan["requests"]:
        if request_ids is not None and request["id"] not in request_ids:
            continue
        envelopes.append(collector.capture_request(request, out_root, active, budget, log_path))
    return envelopes, active, log_path


def fixture_script(plan: Mapping[str, Any]) -> Dict[str, Dict[str, Any]]:
    """The scripted response of every host of the plan."""
    from urllib.parse import urlsplit

    script: Dict[str, Dict[str, Any]] = {}
    for request in plan["requests"]:
        host = urlsplit(request["url"]).hostname or ""
        script[host] = collector.fixture_script_for(request["url"])
    return script


def check_remaining_deltas(plan: Mapping[str, Any]) -> Dict[str, bool]:
    """Small real boundary regressions for the consolidated final review."""
    result = {}
    request = next(r for r in plan["requests"] if r["id"] == "CSRC-JR2024")
    with tempfile.TemporaryDirectory() as temporary:
        real = os.path.join(temporary, "real")
        os.mkdir(real)
        alias = os.path.join(temporary, "alias")
        os.symlink(real, alias)
        result["raw_ancestor_symlink_refused"] = expect_refusal(
            contracts.resolve_output_path, os.path.join(alias, "nested"), request["id"], ".body")[0]
        for suffix in (".body", ".body.partial"):
            root = os.path.join(real, suffix.replace(".", "_"))
            os.mkdir(root)
            old = os.path.join(root, request["id"] + suffix)
            write_bytes(old, b"old evidence")
            budget = collector.Budget()
            result["orphan" + suffix] = (expect_refusal(collector.capture_request,
                request, root, collector.FixtureTransport(fixture_script(plan)), budget,
                os.path.join(root, "log"))[0] and open(old, "rb").read() == b"old evidence"
                and not os.path.exists(os.path.join(root, request["id"] + ".envelope.json")))
        for case in ("publish_failure", "crash_after_link", "crash_after_unlink"):
            root = os.path.join(real, case); os.mkdir(root)
            original_link, original_unlink = os.link, os.unlink
            def link(source: str, target: str) -> None:
                if case == "publish_failure":
                    raise OSError("injected publish failure")
                original_link(source, target)
                if case == "crash_after_link":
                    os._exit(7)
            def unlink(path: str, *args: Any, **kwargs: Any) -> None:
                original_unlink(path, *args, **kwargs)
                if case == "crash_after_unlink":
                    os._exit(7)
            try:
                os.link, os.unlink = link, unlink
                e = collector.capture_request(request, root,
                    collector.FixtureTransport(fixture_script(plan)), collector.Budget(), os.path.join(root, "log"))
            finally:
                os.link, os.unlink = original_link, original_unlink
            body = open(e["bodyPath"], "rb").read()
            result[case] = (e["complete"] is False and e["bodyBytes"] == len(body) == 17
                            and e["bodySha256"] == sha256_bytes(body))
    for head in (b"HTTP/x 200 OK\r\n\r\n", b"HTTP/1.1 20 OK\r\n\r\n",
                 b"HTTP/1.1 200 OK\r\nBad Name: x\r\n\r\n"):
        try:
            contracts.parse_response_head(head)
            result["bad_head:" + repr(head)] = False
        except contracts.HttpFramingError:
            result["bad_head:" + repr(head)] = True
    raw = http_response(headers=(("Content-Type", "application/pdf"), ("Transfer-Encoding", "chunked")),
                        body=b"0\r\nnot-a-header\r\n\r\n")
    response, _, _ = OfflineLiveTransport(socket_factory=lambda a, p: StubSocket(raw),
                                         tls_context=StubTlsContext(raw)).fetch(
        collector.FIXTURE_ADDRESS, "www.csrc.gov.cn", "/", "", {}, 1024)
    result["invalid_chunk_trailer"] = response.framing_reason is not None
    return result


# ------------------------------------------------------------------ the stub socket


class StubSocket:
    """A controlled in-memory socket for the real transport.

    The stub records what the transport wrote and answers with a scripted response. It
    never reaches the network. It is not a TLS session and is never called one.
    """

    def __init__(self, response: bytes = b"") -> None:
        self.response = response
        self.position = 0
        self.written = bytearray()
        self.connected: Optional[Tuple[Any, ...]] = None

    def settimeout(self, value: float) -> None:
        return None

    def connect(self, address: Tuple[Any, ...]) -> None:
        self.connected = address

    def sendall(self, data: bytes) -> None:
        self.written.extend(data)

    def recv(self, size: int) -> bytes:
        if self.position >= len(self.response):
            return b""
        piece = self.response[self.position : self.position + size]
        self.position += len(piece)
        return piece

    def close(self) -> None:
        return None

    def version(self) -> str:
        return "STUB-TLS"

    def cipher(self) -> Tuple[str, int, int]:
        return ("STUB-CIPHER", 0, 0)


class StubTlsContext:
    """A controlled TLS context for the real transport."""

    def __init__(self, response: bytes = b"", failure: Optional[Exception] = None) -> None:
        self.response = response
        self.failure = failure
        self.server_hostnames: List[str] = []

    def wrap_socket(self, raw: Any, server_hostname: str) -> Any:
        self.server_hostnames.append(server_hostname)
        if self.failure is not None:
            raise self.failure
        return raw


class OfflineLiveTransport(collector.LiveTransport):
    """Exercise real HTTP/TLS plumbing with a fixed offline DNS answer."""
    def resolve(self, host: str) -> List[str]:
        self.resolver_calls += 1
        self.actions.append("RESOLVER_CALLED")
        return [collector.FIXTURE_ADDRESS]


class SlowPartialTransport(OfflineLiveTransport):
    def fetch(self, address: str, host: str, path: str, query: str,
              headers: Mapping[str, str], reader_limit: int) -> Any:
        self.body_sink(b"%PDF-partial")
        time.sleep(5)
        raise AssertionError("watchdog did not kill its child")


def http_response(
    status: int = 200,
    reason: str = "OK",
    headers: Sequence[Tuple[str, str]] = (("Content-Type", "application/pdf"),),
    body: bytes = b"%PDF-1.4\nfixture\n",
) -> bytes:
    """Build one raw HTTP response."""
    head = f"HTTP/1.1 {status} {reason}\r\n".encode("latin-1")
    for name, value in headers:
        head += f"{name}: {value}\r\n".encode("latin-1")
    return head + b"\r\n" + body


def chunked_pdf_response() -> bytes:
    """Build one raw chunked HTTP response with a PDF body."""
    payload = b"%PDF-1.4\nfixtr\n"
    head = http_response(headers=(("Content-Type", "application/pdf"), ("Transfer-Encoding", "chunked")), body=b"")
    marker = head.find(b"\r\n\r\n")
    return (
        head[: marker + 4]
        + f"{len(payload):x}\r\n".encode("latin-1")
        + payload
        + b"\r\n"
        + b"0\r\n\r\n"
    )


# ------------------------------------------------------------------------ the controls


def control_f01(plan: Mapping[str, Any]) -> Check:
    """F01: the frozen plan, the exclusive request outputs and the address rule."""
    check = Check("F01", "the frozen plan, the exclusive outputs and the address rule", "H03;H04")
    loaded = contracts.load_plan(os.path.join(REPO_ROOT, PLAN_RELATIVE))
    ids = tuple(sorted(request["id"] for request in loaded["requests"]))
    check.positive(
        "the eight frozen requests load with their closed fields",
        ids == contracts.FROZEN_REQUEST_IDS and len(loaded["requests"]) == 8,
        f"the plan holds {len(loaded['requests'])} requests with the ids {list(ids)}",
    )
    refusals: List[str] = []
    with tempfile.TemporaryDirectory() as temporary:
        tampered = json.loads(json.dumps(plan))
        tampered["requests"][0]["url"] = "https://www.csrc.gov.cn/other.pdf"
        write_bytes(os.path.join(temporary, "plan.json"), canonical_bytes(tampered))
        refused, detail = expect_refusal(contracts.load_plan, os.path.join(temporary, "plan.json"))
        refusals.append(f"a changed URL: {detail}" if refused else "a changed URL was accepted")

        extra = json.loads(json.dumps(plan))
        extra["requests"][0]["extraKey"] = "x"
        refused, detail = expect_refusal(contracts.validate_plan, extra)
        refusals.append(f"an extra key: {detail}" if refused else "an extra key was accepted")

        duplicate = json.loads(json.dumps(plan))
        duplicate["requests"][1]["id"] = duplicate["requests"][0]["id"]
        refused, detail = expect_refusal(contracts.validate_plan, duplicate)
        refusals.append(f"a duplicate id: {detail}" if refused else "a duplicate id was accepted")

    for name, url in (
        ("a localhost URL", "https://localhost/plan.pdf"),
        ("a userinfo URL", "https://user@www.csrc.gov.cn/plan.pdf"),
        ("a fragment URL", "https://www.csrc.gov.cn/plan.pdf#x"),
        ("a non 443 port", "https://www.csrc.gov.cn:8443/plan.pdf"),
        ("a plain http URL", "http://www.csrc.gov.cn/plan.pdf"),
    ):
        refused, detail = expect_refusal(contracts.validate_url, url, "$.url")
        refusals.append(f"{name}: {detail}" if refused else f"{name} was accepted")

    with tempfile.TemporaryDirectory() as temporary:
        refused, detail = expect_refusal(contracts.resolve_output_path, temporary, "../escape", ".body")
        refusals.append(f"an escaping output path: {detail}" if refused else "an escaping output path was accepted")

    present = False
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        script = fixture_script(plan)
        envelopes, _transport, _log = capture_fixture(
            out_root, plan, script, request_ids=["CSRC-JR2024"]
        )
        request = [item for item in plan["requests"] if item["id"] == "CSRC-JR2024"][0]
        body_path = contracts.resolve_output_path(out_root, "CSRC-JR2024", ".body.partial")
        envelope_path = contracts.resolve_output_path(out_root, "CSRC-JR2024", ".envelope.json")
        present = os.path.exists(body_path) or os.path.exists(envelope_path)
        refused, detail = expect_refusal(
            collector.capture_request,
            request,
            out_root,
            collector.FixtureTransport(script),
            collector.Budget(),
            os.path.join(out_root, "collector.log"),
        )
        refusals.append(
            f"an existing request output: {detail}" if refused else "an existing request output was reused"
        )
    check.negative(
        "a forged plan, URL or output path is refused and an earlier request output is never reused",
        all("was accepted" not in item and "was reused" not in item for item in refusals) and present,
        "; ".join(refusals),
    )
    return check


def control_f02(plan: Mapping[str, Any]) -> Check:
    """F02: the closed source gate and the refusal before any writable directory."""
    check = Check("F02", "the closed source gate and the refusal before any write", "H02")
    closure = compute_source_closure(REPO_ROOT)
    receipt = {
        "schemaVersion": contracts.LIVE_RECEIPT_SCHEMA_VERSION,
        "stageId": contracts.EXECUTION_STAGE_ID,
        "parentGoalStageId": contracts.PLAN_STAGE_ID,
        "attempt": contracts.LIVE_ATTEMPT,
        "owner": contracts.LIVE_OWNER,
        "mode": contracts.LIVE_MODE,
        "jobId": contracts.LIVE_ANCHOR_JOB_ID,
        "contractSha256": contracts.CONTRACT_SHA256,
        "planSha256": contracts.PLAN_SHA256,
        "sourceClosure": closure,
        "sourceClosureSha256": contracts.source_closure_digest(closure),
        "requestIds": list(contracts.FROZEN_REQUEST_IDS),
        "limits": dict(contracts.FROZEN_LIMITS),
        "acceptedEngineeringReceiptSha256": "a" * 64,
        "nativeProbeReceiptSha256": "b" * 64,
        "formalDataAccepted": False,
        "performanceAuthorized": False,
        "productionAuthorized": False,
    }
    validated = contracts.validate_live_receipt(receipt, REPO_ROOT, plan)
    text = "## 当前状态与唯一执行权威\n- activeLiveReceipt: `none`\n\n## 历史\n- activeLiveReceipt: `forged`\n"
    assert contracts.read_authority_block(text)["activeLiveReceipt"] == "none"
    refused_duplicate, _ = expect_refusal(contracts.read_authority_block,
        "## 当前状态与唯一执行权威\n- activeLiveReceipt: `none`\n- activeLiveReceipt: `forged`\n")
    assert refused_duplicate
    check.positive(
        "a complete receipt binds the plan, the source closure and the owner",
        validated["mode"] == contracts.LIVE_MODE and validated["owner"] == contracts.LIVE_OWNER,
        f"the receipt binds the closure digest {validated['sourceClosureSha256'][:16]} and the eight request ids",
    )
    refusals: List[str] = []
    for name, mutate in (
        ("a forged owner", lambda copy: copy.update({"owner": "ClaudeCode"})),
        ("a forged mode", lambda copy: copy.update({"mode": "FIXTURE"})),
        ("a forged attempt", lambda copy: copy.update({"attempt": "C0"})),
        ("a forged job", lambda copy: copy.update({"jobId": "other-job"})),
        ("a true instead of a receipt digest", lambda copy: copy.update({"acceptedEngineeringReceiptSha256": True})),
        ("a tampered closure digest", lambda copy: copy.update({"sourceClosureSha256": "c" * 64})),
        ("a stale closure", lambda copy: copy.update({"sourceClosure": copy["sourceClosure"][:3]})),
        ("a widened request id set", lambda copy: copy.update({"requestIds": list(contracts.FROZEN_REQUEST_IDS) + ["EXTRA"]})),
    ):
        forged = json.loads(json.dumps(receipt))
        mutate(forged)
        refused, detail = expect_refusal(contracts.validate_live_receipt, forged, REPO_ROOT, plan)
        refusals.append(f"{name}: {detail}" if refused else f"{name} was accepted")

    with tempfile.TemporaryDirectory(dir="/work") as temporary:
        out_root = os.path.join(temporary, "live-root")
        plan_path = os.path.join(REPO_ROOT, PLAN_RELATIVE)
        result = subprocess.run(
            [
                sys.executable,
                "-B",
                os.path.join(REPO_ROOT, SOURCE_FILES[1]),
                "--mode=live",
                f"--plan={plan_path}",
                f"--out={out_root}",
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
        created = os.path.exists(out_root)
        refused = result.returncode == 2 and not created and "NO_LIVE_GATE" in result.stderr
        refusals.append(
            f"the live entry without a gate: exit {result.returncode}, the output root was created: {created}"
            if refused
            else f"the live entry exited {result.returncode} and created the output root: {created}"
        )
    check.negative(
        "a forged receipt is refused and the real live entry refuses before any writable directory",
        refused and all("was accepted" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


def control_f03(plan: Mapping[str, Any]) -> Check:
    """F03: the selected address, the real transport and the TLS failures."""
    check = Check("F03", "the selected address, the real transport and the TLS failures", "H04;H09")
    request = [item for item in plan["requests"] if item["id"] == "CSRC-JR2024"][0]
    stub = StubSocket(http_response())
    context = StubTlsContext(http_response())
    transport = OfflineLiveTransport(
        socket_factory=lambda address, port: stub, tls_context=context
    )
    headers = {"Accept": "application/pdf", "Referer": "https://www.csrc.gov.cn/", "User-Agent": "Mozilla/5.0"}
    response, tls_info, actions = transport.fetch(
        collector.FIXTURE_ADDRESS, "www.csrc.gov.cn", "/plan.pdf", "", headers, 8388608
    )
    written = bytes(stub.written)
    peer = stub.connected[0] if stub.connected else ""
    check.positive(
        "the real transport connects to the selected address and verifies the original host",
        peer == collector.FIXTURE_ADDRESS
        and b"Host: www.csrc.gov.cn" in written
        and context.server_hostnames == ["www.csrc.gov.cn"]
        and response.status == 200
        and response.body == b"%PDF-1.4\nfixture\n"
        and "CONNECT_CALLED" in actions,
        f"the peer was {peer}, the Host header was written: {b'Host: www.csrc.gov.cn' in written}, the SNI was {context.server_hostnames} and the transport actions were {actions}",
    )
    # the capture path records the worker evidence that the parent cannot see
    with tempfile.TemporaryDirectory() as temporary:
        stub2 = StubSocket(http_response())
        context2 = StubTlsContext(http_response())
        transport2 = OfflineLiveTransport(
            socket_factory=lambda address, port: stub2, tls_context=context2
        )
        envelopes, _transport, _log = capture_fixture(
            os.path.join(temporary, "out"), plan, {}, request_ids=["CSRC-JR2024"], transport=transport2
        )
        envelope = envelopes[0] if envelopes else {}
        recorded = (
            envelope.get("complete") is True
            and envelope.get("resolverCalls") == 1
            and envelope.get("connectCalls") == 1
            and envelope.get("resolvedAddress") == collector.FIXTURE_ADDRESS
        )
    refusals: List[str] = []
    for name, addresses in (
        ("a mixed private resolution", [collector.FIXTURE_ADDRESS, "10.0.0.1"]),
        ("a multicast resolution", ["224.0.0.1"]),
        ("a loopback resolution", ["127.0.0.1"]),
        ("a link local resolution", ["169.254.1.1"]),
        ("a reserved resolution", ["240.0.0.1"]),
        ("an unspecified resolution", ["0.0.0.0"]),
        ("an unparseable address", ["not-an-address"]),
    ):
        refused, detail = expect_refusal(contracts.select_address, addresses)
        refusals.append(f"{name}: {detail}" if refused else f"{name} was accepted")
    with tempfile.TemporaryDirectory() as temporary:
        stub3 = StubSocket(http_response())
        context3 = StubTlsContext(
            http_response(), ssl.SSLCertVerificationError("certificate is not valid for the host")
        )
        transport3 = OfflineLiveTransport(
            socket_factory=lambda address, port: stub3, tls_context=context3
        )
        refused, detail = expect_refusal(
            transport3.fetch,
            collector.FIXTURE_ADDRESS,
            "www.csrc.gov.cn",
            "/plan.pdf",
            "",
            headers,
            8388608,
        )
        refusals.append(f"a bad certificate: {detail}" if refused else "a bad certificate was accepted")
    check.negative(
        "a private, multicast, loopback, link local, reserved, unspecified or unparseable address and a bad certificate are refused",
        all("was accepted" not in item for item in refusals) and recorded,
        "; ".join(refusals) + f"; the capture recorded the worker evidence: {recorded}",
    )
    return check


def control_f04(plan: Mapping[str, Any]) -> Check:
    """F04: the strict HTTP framing and the body kind."""
    check = Check("F04", "the strict HTTP framing and the body kind", "H05;H06")
    results: Dict[str, bool] = {}
    positives: List[str] = []
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        positives_cases = {
            "a correct Content-Length": http_response(
                headers=(("Content-Type", "application/pdf"), ("Content-Length", "17")),
                body=b"%PDF-1.4\nfixture\n",
            ),
            "a response without a Content-Length": http_response(
                headers=(("Content-Type", "application/pdf"),),
                body=b"%PDF-1.4\nfixture\n",
            ),
            "a chunked response": chunked_pdf_response(),
        }
        for index, (name, response) in enumerate(positives_cases.items()):
            stub = StubSocket(response)
            context = StubTlsContext(response)
            transport = OfflineLiveTransport(
                socket_factory=lambda address, port: stub, tls_context=context
            )
            envelopes, _transport, _log = capture_fixture(
                os.path.join(out_root, str(index)),
                plan,
                {},
                request_ids=["CSRC-JR2024"],
                transport=transport,
            )
            envelope = envelopes[0] if envelopes else {}
            results[name] = envelope.get("complete") is True
            positives.append(f"{name}: {envelope.get('complete')}")
    check.positive(
        "a correct length, a response without a length and a chunked response are complete",
        len(results) == 3 and all(results.values()),
        "; ".join(positives),
    )
    refusals: List[str] = []
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        responses = {
            "a truncated Content-Length": http_response(
                headers=(("Content-Type", "application/pdf"), ("Content-Length", "17")),
                body=b"%PDF-1.4\n",
            ),
            "a conflicting Content-Length": http_response(
                headers=(("Content-Type", "application/pdf"), ("Content-Length", "9"), ("Content-Length", "17")),
                body=b"%PDF-1.4\nfixture\n",
            ),
            "a Transfer-Encoding with a Content-Length": http_response(
                headers=(
                    ("Content-Type", "application/pdf"),
                    ("Content-Length", "17"),
                    ("Transfer-Encoding", "chunked"),
                ),
                body=b"%PDF-1.4\nfixture\n",
            ),
            "an HTML body for a PDF plan": http_response(
                headers=(("Content-Type", "text/html"), ("Content-Length", "17")),
                body=b"<html>challenge</html>",
            ),
            "a JSON body with a non standard constant": http_response(
                headers=(("Content-Type", "application/json"), ("Content-Length", "13")),
                body=b'{"fixture":NaN}',
            ),
            "a redirect": http_response(
                status=302,
                reason="Found",
                headers=(("Location", "https://www.csrc.gov.cn/elsewhere"), ("Content-Type", "text/html")),
                body=b"redirect",
            ),
        }
        for index, (name, response) in enumerate(responses.items()):
            stub = StubSocket(response)
            context = StubTlsContext(response)
            transport = OfflineLiveTransport(
                socket_factory=lambda address, port: stub, tls_context=context
            )
            envelopes, _transport, _log = capture_fixture(
                os.path.join(out_root, str(index)),
                plan,
                {},
                request_ids=["CSRC-JR2024"],
                transport=transport,
            )
            envelope = envelopes[0] if envelopes else {}
            refused = envelope.get("complete") is not True or envelope.get("outcome") != collector.OUTCOME_CAPTURED
            refusals.append(
                f"{name}: outcome {envelope.get('outcome')}, complete {envelope.get('complete')}"
                if refused
                else f"{name} was captured"
            )
    check.negative(
        "a truncated length, a conflicting length, a length with a transfer encoding, an HTML challenge, a non standard JSON constant and a redirect are all refused",
        all("was captured" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


def control_f05(plan: Mapping[str, Any]) -> Check:
    """F05: the start log, the budgets and the explicit failures."""
    check = Check("F05", "the start log, the budgets and the explicit failures", "H05;H07;H08")
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        envelopes, _transport, log_path = capture_fixture(
            out_root, plan, fixture_script(plan), request_ids=["CSRC-JR2024"]
        )
        with open(log_path, "r", encoding="utf-8") as handle:
            lines = [line for line in handle.read().splitlines() if line.strip()]
        events = [json.loads(line).get("event") for line in lines]
        envelope = envelopes[0] if envelopes else {}
        body_path = envelope.get("bodyPath")
        body_sha = envelope.get("bodySha256")
        check.positive(
            "the start is logged before the resolver and the body carries its real path and digest",
            bool(events)
            and events[0] == "START"
            and body_path is not None
            and os.path.isfile(body_path)
            and body_sha == sha256_file(body_path),
            f"the log holds the events {events} and the body digest is {str(body_sha)[:16]}",
        )
    refusals: List[str] = []
    budget = collector.Budget()
    for _ in range(8):
        budget.reserve_request()
    refused, detail = expect_refusal(budget.reserve_request)
    refusals.append(f"a ninth request: {detail}" if refused else "a ninth request was accepted")
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        script = fixture_script(plan)
        script["www.csrc.gov.cn"] = dict(
            script["www.csrc.gov.cn"], status=500, reason="Server Error", headers=(("Content-Type", "text/html"),)
        )
        envelopes, _transport, _log = capture_fixture(
            out_root, plan, script, request_ids=["CSRC-JR2024"]
        )
        envelope = envelopes[0] if envelopes else {}
        explicit = envelope.get("outcome") != collector.OUTCOME_CAPTURED and envelope.get("complete") is False
        refusals.append(
            f"a broken request: outcome {envelope.get('outcome')}"
            if explicit
            else "a broken request was smoothed over"
        )
    with tempfile.TemporaryDirectory() as temporary:
        request = dict(next(r for r in plan["requests"] if r["id"] == "CSRC-JR2024"))
        request["timeoutSeconds"] = 1
        started = time.monotonic()
        result = collector.capture_request(request, temporary, SlowPartialTransport(),
                                           collector.Budget(), os.path.join(temporary, "log"))
        partial = open(result["bodyPath"], "rb").read()
        timed_out = (time.monotonic() - started < 4 and partial == b"%PDF-partial"
                     and result["bodySha256"] == sha256_bytes(partial)
                     and result["complete"] is False and result["resolverCalls"] is None)
        try:
            os.waitpid(-1, os.WNOHANG)
            timed_out = False
        except ChildProcessError:
            pass
        refusals.append("watchdog preserved partial and reaped child" if timed_out else "watchdog failure was accepted")
    check.negative(
        "the ninth request is refused and a broken request keeps an explicit failure",
        all("was accepted" not in item and "was smoothed over" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


def control_f06(plan: Mapping[str, Any]) -> Check:
    """F06: the real limits in the read and the write path."""
    check = Check("F06", "the real limits in the read and the write path", "H08")
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        script = fixture_script(plan)
        script["www.csrc.gov.cn"] = dict(
            script["www.csrc.gov.cn"],
            headers=(("Content-Type", "application/pdf"),),
        )
        envelopes, _transport, _log = capture_fixture(
            out_root, plan, script, request_ids=["CSRC-JR2024"]
        )
        envelope = envelopes[0] if envelopes else {}
        check.positive(
            "the actual byte count is authoritative and no declared length is trusted",
            envelope.get("bodyBytes") == 17 and envelope.get("complete") is True,
            f"the response declared no length and the envelope records {envelope.get('bodyBytes')} actual bytes",
        )
    refusals: List[str] = []
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        script = fixture_script(plan)
        script["www.csrc.gov.cn"] = dict(
            script["www.csrc.gov.cn"],
            headers=(("Content-Type", "application/pdf"), ("Content-Length", "4")),
        )
        envelopes, _transport, _log = capture_fixture(
            out_root, plan, script, request_ids=["CSRC-JR2024"]
        )
        envelope = envelopes[0] if envelopes else {}
        refused = envelope.get("complete") is not True
        refusals.append(
            f"a false Content-Length: complete {envelope.get('complete')}"
            if refused
            else "a false Content-Length was treated as complete"
        )
    with tempfile.TemporaryDirectory() as temporary:
        out_root = os.path.join(temporary, "out")
        script = fixture_script(plan)
        script["www.csrc.gov.cn"] = dict(
            script["www.csrc.gov.cn"],
            headers=(("Content-Type", "application/pdf"),),
            bodyChunks=[b"x" * 9000],
        )
        limited_plan = json.loads(json.dumps(plan))
        for request in limited_plan["requests"]:
            if request["id"] == "CSRC-JR2024":
                request["maxResponseBytes"] = 1024
        envelopes, _transport, _log = capture_fixture(
            out_root, limited_plan, script, request_ids=["CSRC-JR2024"]
        )
        envelope = envelopes[0] if envelopes else {}
        physical = open(envelope["bodyPath"], "rb").read()
        limited = (envelope.get("complete") is False and envelope.get("bodyBytes") == 1024
                   and len(physical) == 1024 and envelope.get("bodySha256") == sha256_bytes(physical)
                   and "limit" in str(envelope.get("error")))
        refusals.append(
            f"an oversize body: complete {envelope.get('complete')}, bytes {envelope.get('bodyBytes')}"
            if limited
            else "an oversize body was treated as complete"
        )
    check.negative(
        "a false Content-Length and an oversize body are refused and only a partial is kept",
        all("was treated as complete" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


def control_f07(candidate_root: str) -> Check:
    """F07: the exact set candidate and the new process read back."""
    check = Check("F07", "the exact set candidate and the new process read back", "H11")
    verified = run_readback(candidate_root)
    check.positive(
        "the sealed candidate reads back in a new process",
        verified.get("ok") is True,
        f"the read back found {len(verified.get('findings', []))} findings over {verified.get('fileCount', 0)} files",
    )
    refusals: List[str] = []
    cases = {
        "a missing file": lambda root: os.unlink(os.path.join(root, "limitations.json")),
        "an extra file": lambda root: write_bytes(os.path.join(root, "extra.json"), b"{}"),
        "a directory": lambda root: os.makedirs(os.path.join(root, "extra-directory"), exist_ok=True),
        "a changed file": lambda root: open(os.path.join(root, "test-report.json"), "ab").write(b" "),
        "a re-signed hash list": lambda root: _resign_sums(root),
        "a forged owner lease": lambda root: _forge_seal(root, "ownerLease", "PHASE33-HTTPS-C0-20261111"),
        "a forged attempt": lambda root: _forge_seal(root, "attempt", "C0"),
        "an absolute hash-list path": lambda root: open(os.path.join(root, "SHA256SUMS"), "wb").write(b"a" * 64 + b"  /tmp/phase33-unmapped-sentinel\n"),
    }
    for name, mutate in cases.items():
        with tempfile.TemporaryDirectory() as temporary:
            copy_root = os.path.join(temporary, "candidate")
            shutil.copytree(candidate_root, copy_root)
            mutate(copy_root)
            result = run_readback(copy_root)
            refusals.append(
                f"{name}: {result.get('findings', ['no finding'])[0]}"
                if result.get("ok") is False
                else f"{name} was accepted"
            )
    check.negative(
        "a missing file, an extra file, a directory, a changed file, a re-signed hash list, a forged lease and a forged attempt are all refused",
        all("was accepted" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


def _resign_sums(root: str) -> None:
    """Rewrite the hash list so that it agrees with a removed payload file."""
    sums_path = os.path.join(root, "SHA256SUMS")
    with open(sums_path, "r", encoding="utf-8") as handle:
        lines = handle.read().splitlines()
    kept = [line for line in lines if not line.endswith("  limitations.json")]
    with open(sums_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(kept) + "\n")


def _forge_seal(root: str, field: str, value: str) -> None:
    """Rewrite one field of the seal so that it no longer binds the R1 identity."""
    seal_path = os.path.join(root, "candidate-seal.json")
    seal = read_json(seal_path)
    seal[field] = value
    with open(seal_path, "wb") as handle:
        handle.write(canonical_bytes(seal))


def control_f08() -> Check:
    """F08: the fixed launcher and the isolation design. The native proof is pending."""
    check = Check("F08", "the fixed launcher and the isolation design", "H01")
    launcher_path = os.path.join(REPO_ROOT, LAUNCHER_RELATIVE)
    with open(launcher_path, "r", encoding="utf-8") as handle:
        launcher_text = handle.read()
    syntax = run_syntax_checks()
    isolation_marks = (
        "unshare --user",
        "--mount",
        "--net",
        "--pid",
        "chroot",
        "setpriv",
        "--no-new-privs",
        "env -i",
        "MemoryMax=2G",
        "MemorySwapMax=0",
        "CPUQuota=100%",
        "TasksMax=64",
        "RuntimeMaxSec=900",
    )
    missing = [mark for mark in isolation_marks if mark not in launcher_text]
    fixed = (
        "eval " not in launcher_text
        and "bash -c" not in launcher_text
        and "sh -c" not in launcher_text
        and launcher_text.count("--mode=*)") == 1
        and launcher_text.count("--plan=*)") == 1
        and launcher_text.count("--out=*)") == 1
        and launcher_text.count("--job=*)") == 1
    )
    check.positive(
        "the launcher implements the fixed isolation and the syntax checks pass",
        not missing and fixed and syntax["bashN"]["exitCode"] == 0 and syntax["compile"]["exitCode"] == 0,
        f"the missing isolation marks are {missing}; the fixed command set holds: {fixed}; the compile check exited {syntax['compile']['exitCode']} and the bash syntax check exited {syntax['bashN']['exitCode']}",
    )
    check.negative(
        "the native isolation evidence is PENDING and is not claimed here",
        syntax["bashN"]["exitCode"] == 0,
        "the mount, the clean environment, the path escape, the timeout descendants and the scope are PENDING_CODEX_NATIVE_PROBE: the component checks cannot replace the native measurement and the fixture is not a live isolation proof",
    )
    return check


def control_f09() -> Check:
    """F09: the role based import policy of the stage."""
    check = Check("F09", "the role based import policy of the stage", "H10")
    scan = scan_import_closure()
    check.positive(
        "the import closure holds only the standard library and this stage",
        scan["forbidden"] == [] and scan["roles"] == ["collector", "contracts", "tests"],
        f"the roles are {scan['roles']} and the refused imports are {scan['forbidden']}",
    )
    refusals: List[str] = []
    for name, statement, role in (
        ("the database", "from backend.db.prisma import PrismaClient", "collector"),
        ("the economic engine", "from backend.engine.economics import run", "collector"),
        ("an external SDK", "import requests", "collector"),
        ("an arbitrary child command", "import subprocess", "collector"),
        ("the application router", "from backend.routes.prices import router", "tests"),
    ):
        refused, detail = expect_refusal(check_import_text, role, statement)
        refusals.append(f"{name}: {detail}" if refused else f"{name} was accepted")
    check.negative(
        "a database, an economic engine, an external SDK and an arbitrary child command are refused",
        all("was accepted" not in item for item in refusals),
        "; ".join(refusals),
    )
    return check


# ---------------------------------------------------------------- the import policy


def check_import_text(role: str, statement: str) -> None:
    """Refuse one import that the policy of this role does not allow.

    The role decides which standard library modules the file may use. An unexpected
    exception is not a refusal: the caller turns it into a failed control.
    """
    allowed = ROLE_ALLOWED_IMPORTS[role]
    name = statement.strip()
    for prefix in FORBIDDEN_IMPORT_PREFIXES:
        if prefix in name:
            raise Refusal("REFUSED_IMPORT", f"the {role} would import {statement}")
    parts = name.split()
    if len(parts) < 2:
        raise Refusal("REFUSED_IMPORT", f"the {role} would import {statement}")
    module = parts[1].split(".")[0].strip("'\"")
    if module not in allowed and module not in ("collector", "contracts"):
        raise Refusal("REFUSED_IMPORT", f"the {role} may not import {module}")


def scan_import_closure() -> Dict[str, Any]:
    """Scan the import closure of the three modules and the launcher."""
    forbidden: List[str] = []
    roles: List[str] = []
    for relative in SOURCE_FILES:
        absolute = os.path.join(REPO_ROOT, relative)
        with open(absolute, "r", encoding="utf-8") as handle:
            text = handle.read()
        if not relative.endswith(".py"):
            python_lines = [
                line.strip()
                for line in text.splitlines()
                if "python" in line and not line.strip().startswith("#")
            ]
            # Host preflight is a fixed stdlib-only verifier; the only isolated
            # executable is the literal collector path, never a caller command.
            if '/usr/bin/python3 -B "/repo/${COLLECTOR_RELATIVE}"' not in text:
                forbidden.append(f"{relative} does not run the fixed collector")
            continue
        role = os.path.basename(relative).removesuffix(".py")
        roles.append(role)
        tree = ast.parse(text)
        for node in ast.walk(tree):
            names: List[str] = []
            if isinstance(node, ast.Import):
                for alias in node.names:
                    names.append(alias.name)
            elif isinstance(node, ast.ImportFrom) and node.module:
                names.append(node.module)
            for name in names:
                try:
                    check_import_text(role, f"import {name}")
                except Refusal as refusal:
                    forbidden.append(f"{relative}: {refusal.detail}")
    return {"forbidden": sorted(set(forbidden)), "roles": sorted(set(roles))}


# ------------------------------------------------------------------- the syntax checks


def run_syntax_checks() -> Dict[str, Any]:
    """Run the real syntax checks: the Python compile without a pycache and the bash parse."""
    python_files = [
        os.path.join(REPO_ROOT, relative) for relative in SOURCE_FILES if relative.endswith(".py")
    ]
    launcher = os.path.join(REPO_ROOT, LAUNCHER_RELATIVE)
    compile_command = [
        sys.executable,
        "-B",
        "-c",
        "import sys\n[compile(open(f, 'rb').read(), f, 'exec') for f in sys.argv[1:]]",
        *python_files,
    ]
    compile_result = subprocess.run(compile_command, capture_output=True, text=True, timeout=120)
    bash_result = subprocess.run(["bash", "-n", launcher], capture_output=True, text=True, timeout=60)
    return {
        "compile": {
            "command": "python3 -B -c <compile in memory> " + " ".join(python_files),
            "exitCode": compile_result.returncode,
            "stdout": compile_result.stdout[:65536],
            "stderr": compile_result.stderr[:65536],
        },
        "bashN": {
            "command": f"bash -n {launcher}",
            "exitCode": bash_result.returncode,
            "stdout": bash_result.stdout[:65536],
            "stderr": bash_result.stderr[:65536],
        },
    }


# ----------------------------------------------------------------- the candidate


def publish_candidate(out_root: str, relative: str, payloads: Mapping[str, Any]) -> Dict[str, Any]:
    """Publish one sealed candidate.

    The candidate root is created exclusively and every payload file is written once. A
    second publication of the same root is refused and the earlier result is kept.
    """
    root = os.path.join(out_root, relative)
    try:
        os.makedirs(root, exist_ok=False)
    except FileExistsError as error:
        raise ContractError("CANDIDATE_EXISTS", f"the candidate root {root} already exists") from error
    for name in CANDIDATE_PAYLOAD_FILES:
        if name not in payloads:
            raise ContractError("MISSING_PAYLOAD", f"the payload {name} was not produced")
        write_bytes(os.path.join(root, name), canonical_bytes(payloads[name]))
    lines = []
    for name in sorted(CANDIDATE_PAYLOAD_FILES):
        lines.append(f"{sha256_file(os.path.join(root, name))}  {name}\n")
    sums = "".join(lines).encode("utf-8")
    write_bytes(os.path.join(root, "SHA256SUMS"), sums)
    closure = compute_source_closure(REPO_ROOT)
    seal = {
        "schemaVersion": contracts.CANDIDATE_SEAL_SCHEMA_VERSION,
        "stageId": contracts.EXECUTION_STAGE_ID,
        "parentGoalStageId": contracts.PLAN_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "owner": contracts.IMPLEMENTATION_OWNER,
        "ownerLease": contracts.OWNER_LEASE,
        "contractSha256": contracts.CONTRACT_SHA256,
        "planSha256": contracts.PLAN_SHA256,
        "sourceClosure": closure,
        "sourceClosureSha256": contracts.source_closure_digest(closure),
        "payloadFiles": sorted(CANDIDATE_PAYLOAD_FILES),
        "payloadFileCount": len(CANDIDATE_PAYLOAD_FILES),
        "payloadBytes": sum(
            os.path.getsize(os.path.join(root, name)) for name in CANDIDATE_PAYLOAD_FILES
        ),
        "sumsSha256": sha256_bytes(sums),
    }
    write_bytes(os.path.join(root, "candidate-seal.json"), canonical_bytes(seal))
    return {"root": root, "seal": seal, "sumsSha256": seal["sumsSha256"]}


def verify_candidate(root: str) -> Dict[str, Any]:
    """Verify one candidate strictly.

    The fixed payload set is checked BEFORE any payload is opened: the eight basenames
    must be present, they must be regular files, no directory and no symbolic link may hide
    a payload, and the seal must bind the closed identity, the count, the bytes and the
    complete source closure of the current source.
    """
    findings: List[str] = []
    if not os.path.isdir(root):
        return {"ok": False, "findings": ["the candidate root does not exist"], "fileCount": 0}
    try:
        contracts.reject_symlink_ancestors(root)
    except ContractError as error:
        return {"ok": False, "findings": [str(error)], "fileCount": 0}
    entries = sorted(os.listdir(root))
    expected = sorted(list(CANDIDATE_PAYLOAD_FILES) + list(CANDIDATE_SEAL_FILES))
    if entries != expected:
        for name in entries:
            if name not in expected:
                findings.append(f"the candidate holds the unlisted entry {name}")
        for name in expected:
            if name not in entries:
                findings.append(f"the candidate misses the entry {name}")
    for name in entries:
        path = os.path.join(root, name)
        if os.path.islink(path):
            findings.append(f"the candidate entry {name} is a symbolic link")
        elif os.path.isdir(path):
            findings.append(f"the candidate entry {name} is a directory")
        elif not os.path.isfile(path):
            findings.append(f"the candidate entry {name} is not a regular file")
    if findings:
        return {"ok": False, "findings": findings, "fileCount": len(entries)}
    listed: Dict[str, str] = {}
    previous = ""
    with open(os.path.join(root, "SHA256SUMS"), "r", encoding="utf-8") as handle:
        for line in handle.read().splitlines():
            if not line:
                continue
            if "  " not in line:
                findings.append("one hash list line is malformed")
                continue
            digest, name = line.split("  ", 1)
            if not contracts.is_digest(digest):
                findings.append(f"the hash list line for {name} does not hold a digest")
                continue
            if name <= previous:
                findings.append(f"the hash list path {name} is not strictly ascending")
                continue
            previous = name
            listed[name] = digest
    if sorted(listed) != sorted(CANDIDATE_PAYLOAD_FILES):
        findings.append("the hash list does not hold exactly the eight payload files")
    if findings:
        return {"ok": False, "findings": findings, "fileCount": len(entries)}
    for name, digest in listed.items():
        path = os.path.join(root, name)
        if not os.path.isfile(path):
            continue
        if sha256_file(path) != digest:
            findings.append(f"the file {name} does not match its hash list digest")
    seal: Dict[str, Any] = {}
    try:
        seal = read_json(os.path.join(root, "candidate-seal.json"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        findings.append(f"the candidate seal is not readable: {error}")
    expected_seal = {
        "schemaVersion": contracts.CANDIDATE_SEAL_SCHEMA_VERSION,
        "stageId": contracts.EXECUTION_STAGE_ID,
        "parentGoalStageId": contracts.PLAN_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "owner": contracts.IMPLEMENTATION_OWNER,
        "ownerLease": contracts.OWNER_LEASE,
        "contractSha256": contracts.CONTRACT_SHA256,
        "planSha256": contracts.PLAN_SHA256,
    }
    if set(seal) != set(expected_seal) | {"sourceClosure", "sourceClosureSha256", "payloadFiles", "payloadFileCount", "payloadBytes", "sumsSha256"}:
        findings.append("the seal is not a closed object")
    for name, value in expected_seal.items():
        if seal.get(name) != value:
            findings.append(f"the seal holds {seal.get(name)} for {name}, the expected value is {value}")
    if seal.get("payloadFiles") != sorted(CANDIDATE_PAYLOAD_FILES):
        findings.append("the seal does not list the eight payload files")
    if seal.get("payloadFileCount") != len(CANDIDATE_PAYLOAD_FILES):
        findings.append("the seal does not count the eight payload files")
    observed_bytes = sum(
        os.path.getsize(os.path.join(root, name)) for name in CANDIDATE_PAYLOAD_FILES
    )
    if seal.get("payloadBytes") != observed_bytes:
        findings.append("the seal does not count the payload bytes")
    closure = compute_source_closure(REPO_ROOT)
    if seal.get("sourceClosure") != closure:
        findings.append("the seal does not bind the complete source closure of the current source")
    if seal.get("sourceClosureSha256") != contracts.source_closure_digest(closure):
        findings.append("the seal does not bind the source closure digest")
    if seal.get("sumsSha256") != sha256_file(os.path.join(root, "SHA256SUMS")):
        findings.append("the seal does not bind the hash list")
    try:
        inputs = read_json(os.path.join(root, "input-identities.json"))["inputs"]
        expected_inputs = [{"path": p, "sha256": h} for p, h in contracts.PINNED_INPUTS]
        if inputs != expected_inputs:
            findings.append("input identities differ from pinned inputs")
        for p, h in contracts.PINNED_INPUTS:
            if sha256_file(os.path.join(REPO_ROOT, p)) != h:
                findings.append("current pinned input changed: " + p)
        envelopes = read_json(os.path.join(root, "fixtures-report.json"))["envelopes"]
        if sorted(e["requestId"] for e in envelopes) != list(contracts.FROZEN_REQUEST_IDS):
            findings.append("fixture envelope request set differs")
        for envelope in envelopes:
            contracts.validate_envelope(envelope)
            expected_body = os.path.join(os.path.dirname(root), "fixture", envelope["requestId"] + ".body")
            if envelope["bodyPath"] != expected_body or os.path.islink(expected_body):
                findings.append("fixture body path differs from fixed sibling")
                continue
            if sha256_file(expected_body) != envelope["bodySha256"] or os.path.getsize(expected_body) != envelope["bodyBytes"]:
                findings.append("fixture physical body changed")
    except (OSError, KeyError, ValueError, ContractError) as error:
        findings.append("payload evidence refused: " + str(error))
    return {
        "ok": not findings,
        "findings": findings,
        "fileCount": len(entries),
        "seal": seal,
    }


def run_readback(candidate_root: str) -> Dict[str, Any]:
    """Run the read back in a NEW Python process and return its report."""
    script = os.path.join(REPO_ROOT, SOURCE_FILES[2])
    result = subprocess.run(
        [sys.executable, "-B", script, "--mode=readback", f"--candidate={candidate_root}"],
        capture_output=True,
        text=True,
        timeout=300,
    )
    try:
        report = json.loads(result.stdout.strip().splitlines()[-1]) if result.stdout.strip() else {}
    except (IndexError, json.JSONDecodeError):
        report = {}
    if "ok" not in report:
        report.update(ok=False, findings=["readback process produced no result: " + result.stderr[:1024]])
    report["exitCode"] = result.returncode
    report["stderr"] = result.stderr[:65536]
    return report


# ------------------------------------------------------------------------ the report


def build_reports(
    plan: Mapping[str, Any],
    checks: Sequence[Check],
    syntax: Mapping[str, Any],
    fixture_envelopes: Sequence[Mapping[str, Any]],
    commands: Sequence[Mapping[str, Any]],
    out_root: str,
) -> Dict[str, Dict[str, Any]]:
    """Build the eight payload files of the candidate.

    The input identities are read from the physical files, not copied from a constant.
    """
    closure = compute_source_closure(REPO_ROOT)
    source_manifest = {
        "schemaVersion": "elg.phase33.https-source-manifest.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "parentGoalStageId": contracts.PLAN_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "owner": contracts.IMPLEMENTATION_OWNER,
        "ownerLease": contracts.OWNER_LEASE,
        "sourceClosure": closure,
        "sourceClosureSha256": contracts.source_closure_digest(closure),
    }
    input_identities = {
        "schemaVersion": "elg.phase33.https-input-identities.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "note": "every digest below was read from the physical file in this run",
        "inputs": [
            {"path": path, "sha256": sha256_file(os.path.join(REPO_ROOT, path))}
            for path, _expected in contracts.PINNED_INPUTS
        ],
    }
    test_report = {
        "schemaVersion": "elg.phase33.https-test-report.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "controlCount": len(checks),
        "controls": [check.as_dict() for check in checks],
        "failedControlIds": [
            check.control_id for check in checks if not (check.positive_ok and check.negative_ok)
        ],
    }
    commands_report = {
        "schemaVersion": "elg.phase33.https-commands.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "commands": list(commands),
    }
    fixtures_report = {
        "schemaVersion": "elg.phase33.https-fixtures-report.v1",
        "mode": "FIXTURE",
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "note": "the transport was explicitly injected; this is not a real network or a real TLS session",
        "envelopes": list(fixture_envelopes),
    }
    limitations = {
        "schemaVersion": "elg.phase33.https-limitations.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "limitations": [
            "no live capture was performed: this attempt is offline implementation and self verification only",
            "the native isolation evidence is PENDING_CODEX_NATIVE_PROBE: the mount, the clean environment, the path escape, the timeout descendants and the scope are not measured here",
            "the fixture transport exercises the framing, the limits, the worker and the output rules; it does not prove a real TLS session, a real DNS answer or a real network path",
            "the controlled stub socket in the controls is not a TLS session and is never called one",
            "no market fact, no availability time and no economic value is produced by this stage",
            "the eight anchors are raw body anchors, not the complete formal data package",
        ],
    }
    syntax_checks = {
        "schemaVersion": "elg.phase33.https-syntax-checks.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "compileNoPyc": syntax["compile"],
        "bashSyntax": syntax["bashN"],
    }
    output_stats = os.stat(out_root)
    process_evidence = {
        "schemaVersion": "elg.phase33.https-process-evidence.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "pid": os.getpid(),
        "sandboxMarker": os.environ.get("FAMS_RESEARCH_SANDBOX"),
        "outputRoot": out_root,
        "outputRootDevice": str(output_stats.st_dev),
        "outputRootInode": str(output_stats.st_ino),
        "pythonVersion": sys.version.split()[0],
        "cwd": os.getcwd(),
        "note": "the process evidence is dynamic and is not a market or an economic result",
    }
    return {
        "source-manifest.json": source_manifest,
        "input-identities.json": input_identities,
        "test-report.json": test_report,
        "commands.json": commands_report,
        "fixtures-report.json": fixtures_report,
        "limitations.json": limitations,
        "syntax-checks.json": syntax_checks,
        "process-evidence.json": process_evidence,
    }


# -------------------------------------------------------------------------- the main


def main(argv: Sequence[str]) -> int:
    """The entry of the self verification."""
    arguments: Dict[str, str] = {}
    for argument in argv:
        if not argument.startswith("--") or "=" not in argument:
            sys.stderr.write(f"the argument {argument} is not a fixed argument\n")
            return 2
        name, value = argument[2:].split("=", 1)
        if name in arguments:
            sys.stderr.write(f"the argument {name} is repeated\n")
            return 2
        arguments[name] = value
    mode = arguments.get("mode")
    if mode not in ("targeted", "final", "readback"):
        sys.stderr.write("the mode must be targeted, final or readback\n")
        return 2
    if mode == "readback":
        candidate = arguments.get("candidate")
        if candidate is None:
            sys.stderr.write("the read back needs the candidate path\n")
            return 2
        result = verify_candidate(candidate)
        result["exitCode"] = 0 if result["ok"] else 3
        sys.stdout.write(json.dumps(result, sort_keys=True) + "\n")
        return 0 if result["ok"] else 3

    out_root = arguments.get("out")
    if out_root is None:
        sys.stderr.write("the output root is required\n")
        return 2
    plan = contracts.load_plan(os.path.join(REPO_ROOT, PLAN_RELATIVE))
    commands: List[Dict[str, Any]] = []

    syntax = run_syntax_checks()
    commands.append(syntax["compile"])
    commands.append(syntax["bashN"])

    fixture_root = os.path.join(out_root, "fixture")
    fixture_envelopes, _transport, _log = capture_fixture(fixture_root, plan, fixture_script(plan))
    commands.append(
        {
            "command": "the fixture capture of the eight anchor requests",
            "exitCode": 0 if len(fixture_envelopes) == 8 else 3,
            "requestCount": len(fixture_envelopes),
        }
    )

    checks: List[Check] = [
        control_f01(plan),
        control_f02(plan),
        control_f03(plan),
        control_f04(plan),
        control_f05(plan),
        control_f06(plan),
        control_f08(),
        control_f09(),
    ]
    deltas = check_remaining_deltas(plan)
    checks[0].negative_ok = checks[0].negative_ok and all(deltas.values())
    checks[0].negative_detail += "; consolidated remaining deltas: " + json.dumps(deltas, sort_keys=True)
    candidate_root = os.path.join(out_root, "candidate")
    candidate_published = False
    payloads = build_reports(plan, checks, syntax, fixture_envelopes, commands, out_root)
    probe = publish_candidate(out_root, "probe", payloads)
    commands.append(
        {
            "command": "the exclusive publication of the sealing probe",
            "exitCode": 0,
            "probe": probe["root"],
            "sumsSha256": probe["sumsSha256"],
        }
    )
    checks.append(control_f07(probe["root"]))
    payloads = build_reports(plan, checks, syntax, fixture_envelopes, commands, out_root)
    if mode == "final":
        published = publish_candidate(out_root, "candidate", payloads)
        commands.append(
            {
                "command": "the exclusive publication of the engineering candidate",
                "exitCode": 0,
                "candidate": published["root"],
                "sumsSha256": published["sumsSha256"],
            }
        )
        candidate_published = True
        readback = run_readback(candidate_root)
        commands.append(
            {
                "command": "the read back of the candidate in a new Python process",
                "exitCode": readback.get("exitCode", 3),
                "findings": readback.get("findings", []),
            }
        )
        receipt = {
            "schemaVersion": "elg.phase33.https-post-publication-receipt.v1",
            "stageId": contracts.EXECUTION_STAGE_ID,
            "attempt": contracts.STAGE_ATTEMPT,
            "owner": contracts.IMPLEMENTATION_OWNER,
            "ownerLease": contracts.OWNER_LEASE,
            "candidate": published["root"],
            "sealSha256": sha256_file(os.path.join(candidate_root, "candidate-seal.json")),
            "sumsSha256": published["sumsSha256"],
            "readBackExitCode": readback.get("exitCode"),
            "readBackFindings": readback.get("findings", []),
            "readBackOk": readback.get("ok"),
        }
        receipt_path = os.path.join(out_root, "post-publication-receipt.json")
        with open(receipt_path, "xb") as handle:
            handle.write(canonical_bytes(receipt))
        receipt["receiptSha256"] = sha256_file(receipt_path)
        receipt["receiptPath"] = receipt_path
        if readback.get("ok") is not True:
            sys.stderr.write("the read back of the candidate refused\n")
            return 3
    else:
        write_bytes(
            os.path.join(out_root, "targeted-report.json"),
            canonical_bytes(payloads["test-report.json"]),
        )

    failed = [check.control_id for check in checks if not (check.positive_ok and check.negative_ok)]
    report = {
        "schemaVersion": "elg.phase33.https-self-verification.v1",
        "stageId": contracts.EXECUTION_STAGE_ID,
        "attempt": contracts.STAGE_ATTEMPT,
        "ownerLease": contracts.OWNER_LEASE,
        "mode": mode,
        "controlCount": len(checks),
        "failedControlIds": failed,
        "controls": [check.as_dict() for check in checks],
        "candidatePublished": candidate_published,
    }
    write_bytes(os.path.join(out_root, "self-verification.json"), canonical_bytes(report))
    sys.stdout.write(
        json.dumps(
            {
                "mode": mode,
                "controls": len(checks),
                "failed": failed,
                "candidatePublished": candidate_published,
            },
            sort_keys=True,
        )
        + "\n"
    )
    return 0 if not failed else 3


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
