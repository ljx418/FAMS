#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the trusted broker.

The broker is the only role that imports the pinned SDK. It executes the logical units of
the sealed plan and nothing else: it never accepts a URL, a host, a port, a command, a path,
a credential or a socket proxy from a caller.

Every exchange is paid for by a DURABLE reservation that is written before the connection
and before the request bytes, the transport evidence of a page belongs to the exchange of
that page, the terminal page is only accepted when it really is one, and the completion of an
attempt is written after the envelope and it carries its physical digest.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import importlib.util
import json
import os
import platform
import socket
import sys
import time
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))

IPC_SCHEMA = "fams.phase31b.ipc.v1"
ENVELOPE_SCHEMA = "fams.phase31b.provider-envelope.v1"
LEDGER_SCHEMA = "fams.phase31b.wire-ledger.v1"
GENESIS_HASH = "0" * 64
PACKAGE_VERSION = "0.9.1"
MODULE_VERSION = "00.9.10"
MAX_RETRIES = 2
RETRY_BACKOFF_MS = (5000, 20000)
EXCHANGE_DEADLINE_SECONDS = 40.0
PER_PAGE_COUNT = 10000


def _load(module_name: str, file_name: str) -> Any:
    specification = importlib.util.spec_from_file_location(module_name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(specification)
    assert specification.loader is not None
    specification.loader.exec_module(module)
    return module


wire = _load("phase31b_wire", "elg-d1-network-wire.py")
writer_module = _load("phase31b_writer", "elg-d1-network-writer.py")
WriterClient = writer_module.WriterClient
WriterRefusal = writer_module.WriterRefusal


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value: Any) -> str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def now_stamp() -> str:
    moment = datetime.datetime.now(datetime.timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def wall_stamp(value: float) -> str:
    return datetime.datetime.fromtimestamp(value, datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class RealClock:
    """The clock of the boundary."""

    def now(self) -> float:
        return time.monotonic()

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


class InjectedClock:
    """The injected clock of the component test: it never sleeps."""

    def __init__(self) -> None:
        self.delays: list[float] = []

    def now(self) -> float:
        return sum(self.delays)

    def sleep(self, seconds: float) -> None:
        self.delays.append(seconds)


def classify_attempt(first_content_sha256: str | None, content_sha256: str) -> str:
    """The classification of one attempt against the first attempt of its unit.

    The first attempt of a logical unit is the FIRST one, an attempt with the same content
    is a REUSE of it and an attempt with a different content is a CONFLICT. Every attempt
    is kept.
    """
    if first_content_sha256 is None:
        return "FIRST"
    if first_content_sha256 == content_sha256:
        return "REUSE"
    return "CONFLICT"


class Broker:
    """The broker of one job."""

    def __init__(self, arguments: argparse.Namespace) -> None:
        self.job_id = arguments.job_id
        self.role = "broker"
        self.endpoint_host = arguments.endpoint_host
        self.endpoint_port = arguments.endpoint_port
        self.plan_path = arguments.plan
        self.software_manifest_sha256 = arguments.software_manifest_sha256
        self.writer = WriterClient(
            arguments.writer_fd, self.job_id, self.role, arguments.writer_sequence)
        self.ipc_fd = arguments.ipc_fd
        self.wire_budget = arguments.wire_budget
        self.activation_sha256 = arguments.activation_sha256
        self.resume = bool(getattr(arguments,"resume",False))
        self.resume_cache: dict[str, dict[str, Any]] = {}
        self.resume_reused: set[str] = set()
        self.resume_failures: dict[str, list[dict[str, Any]]] = {}
        self.clock = InjectedClock() if arguments.clock == "injected" else RealClock()
        self.plan: dict[str, dict[str, Any]] = {}
        self.plan_sha256 = ""
        self.plan_loaded = False
        self.ledger_seq = 0
        self.ledger_prev = GENESIS_HASH
        self.report_sequence = 0
        self.attempts: dict[str, int] = {}
        self.evidence: dict[str, str] = {}
        self.contents: dict[str, str] = {}
        self.ipc_sequence = 0
        self.sdk: Any = None
        self.socketutil: Any = None
        self.logged_in = False
        self.patch_record: dict[str, Any] = {}
        self.monitor = wire.WireMonitor(self.wire_budget)
        self.monitor.reservation_hook = self.reserve_exchange
        self.retries: list[dict[str, Any]] = []
        self.active_logical_id = "handshake"
        self.active_attempt_id = "handshake"

    # ---- the plan and the ledger ----------------------------------------------------------------
    def load_plan(self) -> None:
        """Load the sealed plan; the loading is lazy and it is never a stale copy."""
        if self.plan_loaded:
            return
        with open(self.plan_path, "r", encoding="utf-8") as handle:
            plan = json.load(handle)
        body = {key: value for key, value in plan.items() if key != "planSha256"}
        self.plan_sha256 = hashlib.sha256(canonical(body).encode("utf-8")).hexdigest()
        for unit in plan["units"]:
            self.plan[unit["logicalId"]] = unit
        for unit in [plan.get("calendar")] + list(plan.get("probes", [])):
            if unit:
                self.plan[unit["logicalId"]] = unit
        self.plan_loaded = True

    def restore_ledger(self) -> None:
        """Reopen the same ledger, retaining every durable debit and original attempt."""
        root = "/work/phase31b"
        completions: dict[str, str] = {}
        with open(root+"/evidence/ledger/wire-ledger.jsonl", encoding="utf-8") as handle:
            for line in handle:
                if len(line.encode()) > 1024*1024: raise wire.WireError("resume","ledger line bound")
                row = json.loads(line)
                body = {key:row[key] for key in ["seq","prevHash","type","payload"]}
                if row["seq"] != self.ledger_seq or row["prevHash"] != self.ledger_prev or digest(body) != row["recordHash"]:
                    raise wire.WireError("resume","original wire ledger chain invalid")
                self.ledger_seq += 1
                self.ledger_prev = row["recordHash"]
                payload = row["payload"]
                if row["type"] == "TERMINAL" and payload.get("operation") == "BROKER_REPORT_RESERVED":
                    self.report_sequence = max(self.report_sequence, int(payload["reportSequence"]))
                if row["type"] == "RESERVATION":
                    self.monitor.reserved_exchanges += 1
                    self.monitor.durable_reservations += 1
                if row["type"] == "COMPLETION" and payload.get("envelopePath"):
                    if payload["envelopePath"] in completions: raise wire.WireError("resume","duplicate envelope completion")
                    completions[payload["envelopePath"]] = payload["envelopeSha256"]
        if self.monitor.reserved_exchanges > self.wire_budget: raise wire.WireError("resume","wire budget exceeded before resume")
        for name in sorted(os.listdir(root+"/evidence/envelopes")):
            if not name.endswith('.json'): continue
            relative = "evidence/envelopes/" + name
            with open(root+"/"+relative,"rb") as handle: payload = handle.read(32*1024*1024+1)
            if len(payload)>32*1024*1024 or hashlib.sha256(payload).hexdigest() != completions.get(relative):
                raise wire.WireError("resume","incomplete/orphaned envelope cannot be silently repaired")
            envelope = json.loads(payload)
            logical = envelope["logicalId"]
            if logical not in self.plan or envelope["method"] != self.plan[logical]["method"] or envelope["args"] != self.plan[logical]["args"]:
                raise wire.WireError("resume","original request plan differs")
            number = int(name.rsplit('--',1)[1][:-5])
            self.attempts[logical] = max(self.attempts.get(logical,0), number+1)
            if envelope["status"] == "FAILED":
                self.resume_failures.setdefault(logical, []).append({"status":"FAILED","evidencePath":relative,"evidenceSha256":completions[relative],
                    "errorCode":envelope["errorCode"],"errorMessage":envelope["errorMessage"],"exchanges":0})
            if envelope["status"] in ("SUCCESS","VERIFIED_EMPTY") and logical not in self.resume_cache:
                self.contents[logical] = envelope["responseContentSha256"]
                self.resume_cache[logical] = {"status":envelope["status"],"evidencePath":relative,"evidenceSha256":completions[relative],
                    "errorCode":envelope["errorCode"],"errorMessage":envelope["errorMessage"],"exchanges":0}
        self.ledger_append("TERMINAL", {"operation":"RESUME","retainedReservations":self.monitor.reserved_exchanges,
            "reusedLogicalUnits":len(self.resume_cache),"activationSha256":self.activation_sha256,"planSha256":self.plan_sha256,
            "softwareManifestSha256":self.software_manifest_sha256})

    def ledger_append(self, kind: str, payload: Any) -> str:
        """Append one durable record of the wire ledger."""
        body = {"seq": self.ledger_seq, "prevHash": self.ledger_prev, "type": kind, "payload": payload}
        record = {**body, "recordHash": digest(body)}
        self.writer.append_file(
            "evidence/ledger/wire-ledger.jsonl",
            (canonical(record) + "\n").encode("utf-8"),
        )
        self.ledger_seq += 1
        self.ledger_prev = record["recordHash"]
        return record["recordHash"]

    def reserve_exchange(self, sequence: int) -> str:
        """Write the durable reservation of one exchange.

        The reservation is written and fsynced by the accountant BEFORE the connection and
        BEFORE the request bytes. A failed connection consumes it and it is never refunded.
        """
        reservation = f"wire-{self.ledger_seq:06d}"
        self.ledger_append("RESERVATION", {
            "reservationId": reservation,
            "sequence": sequence,
            "reservedAt": now_stamp(),
            "logicalId": self.active_logical_id,
            "attemptId": self.active_attempt_id,
        })
        return reservation

    # ---- the SDK ---------------------------------------------------------------------------------
    def connect_sdk(self) -> None:
        """Import the pinned SDK and patch its wire boundary."""
        import baostock
        import baostock.util.socketutil as socketutil

        self.sdk = baostock
        self.socketutil = socketutil
        self.runtime_attestation = self.verify_runtime()
        self.patch_record = wire.patch_socketutil(
            self.monitor, self.endpoint_host, self.endpoint_port, lambda: None
        )

    def login(self) -> None:
        """The anonymous login of the frozen protocol.

        The handshake keeps its own wire bytes: the request and the response of the login are
        retained like the bytes of every other exchange.
        """
        previous_context = (self.active_logical_id, self.active_attempt_id)
        self.active_logical_id = "HANDSHAKE-login"
        self.active_attempt_id = "login-" + str(self.ledger_seq)
        handshake_start = len(self.monitor.exchanges)
        try:
            result = self.sdk.login()
        except Exception as error:
            if len(self.monitor.exchanges) > handshake_start:
                error.current_exchange = self.monitor.exchanges[-1]
            self.record_failure(self.active_logical_id, self.active_attempt_id, error)
            self.ledger_append("TERMINAL", {"operation":"login","status":"FAILED","error":str(error)})
            raise
        self.retain_exchange("login")
        if result.error_code != "0":
            self.ledger_append("TERMINAL", {"operation":"login","status":"FAILED","errorCode":result.error_code,"errorMessage":result.error_msg})
            raise wire.WireError("login", f"the login failed with {result.error_code}: {result.error_msg}")
        self.logged_in = True
        self.ledger_append("COMPLETION", {
            "operation": "login", "errorCode": result.error_code,
            "exchanges": len(self.monitor.exchanges),
        })

        self.active_logical_id, self.active_attempt_id = previous_context

    def logout(self) -> None:
        """The logout of the frozen protocol; it is paid for like every other exchange."""
        if not self.logged_in:
            return
        self.active_logical_id = "HANDSHAKE-logout"
        self.active_attempt_id = "logout-" + str(self.ledger_seq)
        handshake_start = len(self.monitor.exchanges)
        try:
            result = self.sdk.logout()
        except Exception as error:
            if len(self.monitor.exchanges) > handshake_start:
                error.current_exchange = self.monitor.exchanges[-1]
            self.record_failure(self.active_logical_id, self.active_attempt_id, error)
            self.ledger_append("TERMINAL", {"operation":"logout","status":"FAILED","error":str(error)})
            self.logged_in = False
            return
        self.retain_exchange("logout")
        self.ledger_append("COMPLETION", {
            "operation": "logout", "errorCode": result.error_code,
            "exchanges": len(self.monitor.exchanges),
        })
        self.logged_in = False

    def retain_exchange(self, name: str) -> None:
        """Retain the bytes of the last exchange under a stable name."""
        if not self.monitor.exchanges:
            return
        exchange = self.monitor.exchanges[-1]
        self.record_page(self.active_logical_id, self.active_attempt_id, 1, [], exchange)

    def sdk_call(self, method: str, args: dict[str, Any]) -> Any:
        """Call exactly one of the frozen methods with its frozen arguments."""
        if method == "query_trade_dates":
            return self.sdk.query_trade_dates(
                start_date=args["start_date"], end_date=args["end_date"])
        if method == "query_stock_basic":
            return self.sdk.query_stock_basic(code=args["code"])
        if method == "query_history_k_data_plus":
            return self.sdk.query_history_k_data_plus(
                code=args["code"], fields=args["fields"], start_date=args["start_date"],
                end_date=args["end_date"], frequency=args["frequency"], adjustflag=args["adjustflag"])
        if method == "query_adjust_factor":
            return self.sdk.query_adjust_factor(
                code=args["code"], start_date=args["start_date"], end_date=args["end_date"])
        if method == "query_dividend_data":
            return self.sdk.query_dividend_data(
                code=args["code"], year=args["year"], yearType=args["yearType"])
        raise wire.WireError("method", f"the method {method} is not a method of the frozen set")

    def call_with_retry(self, method: str, args: dict[str, Any], deadline: float) -> Any:
        """One query invocation. Retry ownership is the whole paginated logical attempt."""
        return self.sdk_call(method, args)

    def reconnect(self) -> None:
        """Re-establish the connection of the broker; the exchange is paid for again."""
        previous = getattr(self.socketutil.context, "default_socket", None)
        if previous is not None:
            previous.close()
        setattr(self.socketutil.context, "default_socket", None)
        self.logged_in = False
        self.login()

    # ---- the execution ----------------------------------------------------------------------------
    def exchange_at(self, index: int) -> Any:
        """The exchange of one page; it is never the exchange of another page."""
        if index < 0 or index >= len(self.monitor.exchanges):
            raise wire.WireError("evidence", "the page carries no exchange of its own")
        return self.monitor.exchanges[index]

    def execute(self, logical_id: str, retry_index: int = 0) -> dict[str, Any]:
        """Execute one logical unit and write its evidence."""
        unit = self.plan[logical_id]
        if self.resume and logical_id in self.resume_cache and logical_id not in self.resume_reused:
            self.resume_reused.add(logical_id)
            self.ledger_append("REUSE", {"logicalId":logical_id,"reason":"explicit_original_job_resume", "contentSha256":self.contents[logical_id]})
            return self.resume_cache[logical_id]
        if self.resume and retry_index == 0 and logical_id not in self.resume_reused and logical_id in self.resume_failures:
            failures = self.resume_failures[logical_id]
            if len(failures) >= MAX_RETRIES + 1 or failures[-1]["errorCode"] not in ("stream","deadline","socket","transport"):
                return failures[-1]
            retry_index = len(failures)
            self.clock.sleep(RETRY_BACKOFF_MS[retry_index - 1] / 1000.0)
        attempt = self.attempts.get(logical_id, 0)
        self.attempts[logical_id] = attempt + 1
        attempt_id = f"{logical_id}-{attempt:04d}"
        self.active_logical_id = logical_id
        self.active_attempt_id = attempt_id
        self.monitor.exchanges.clear()
        self.monitor.remaining_logical_bytes = 32 * 1024 * 1024
        started = now_stamp()
        exchanges_before = len(self.monitor.exchanges)
        pages: list[dict[str, Any]] = []
        rows: list[list[str]] = []
        fields: list[str] = []
        status = "SUCCESS"
        error_code = ""
        error_message = ""
        try:
            deadline = self.clock.now() + EXCHANGE_DEADLINE_SECONDS
            result = self.call_with_retry(unit["method"], unit["args"], deadline)
            error_code = result.error_code
            error_message = result.error_msg
            if error_code != "0":
                status = "FAILED"
                if len(self.monitor.exchanges) > exchanges_before:
                    pages.append(self.record_page(logical_id, attempt_id, 1, [], self.monitor.exchanges[-1]))
            else:
                page_number = 1
                while True:
                    page_rows: list[list[str]] = []
                    while True:
                        row = result.get_row_data()
                        if not row:
                            break
                        page_rows.append(list(row))
                    logical_bytes = sum(len(x.request) + len(x.response) for x in self.monitor.exchanges) + len(canonical(rows).encode()) + len(canonical(page_rows).encode())
                    if logical_bytes > 32 * 1024 * 1024:
                        raise wire.WireError("logical-cache", "logical response exceeded 32 MiB")
                    rows.extend(page_rows)
                    fields = list(result.fields)
                    exchange = self.exchange_at(len(self.monitor.exchanges) - 1)
                    pages.append(self.record_page(logical_id, attempt_id, page_number, page_rows, exchange))
                    if len(result.data) < PER_PAGE_COUNT:
                        break
                    self.monitor.exchanges[-1].sdk_body = ""
                    retained = sum(len(x.request) + len(x.response) for x in self.monitor.exchanges) + len(canonical(rows).encode()) + len(canonical(pages).encode())
                    self.monitor.remaining_logical_bytes = 32*1024*1024 - retained
                    if self.monitor.remaining_logical_bytes <= 0: raise wire.WireError("logical-cache", "logical cache exhausted before next page")
                    before_next = len(self.monitor.exchanges)
                    more = result.next()
                    page_number += 1
                    if more:
                        continue
                    # A terminal page is only accepted when the transfer really happened, the
                    # error code is the success code and the page carries no row.
                    if len(self.monitor.exchanges) == before_next:
                        raise wire.WireError(
                            "pagination",
                            "the next page returned no transfer, so it is not a terminal page",
                        )
                    if result.error_code != "0":
                        failed_page = self.record_page(logical_id,attempt_id,page_number,[],self.exchange_at(before_next))
                        failed_page["errorCode"] = result.error_code
                        pages.append(failed_page)
                        error = wire.WireError("pagination",f"the next page failed with the error code {result.error_code}: {result.error_msg}")
                        error.archived = True
                        raise error
                    if len(result.data) != 0:
                        raise wire.WireError(
                            "pagination",
                            "the next page returned no terminal page and it is not empty",
                        )
                    exchange = self.exchange_at(before_next)
                    pages.append(self.record_page(logical_id, attempt_id, page_number, [], exchange))
                    break
        except wire.WireError as error:
            if len(self.monitor.exchanges) > exchanges_before and not getattr(self.monitor.exchanges[-1],"archived",False):
                error.current_exchange = self.monitor.exchanges[-1]
            status = "FAILED"
            error_code = error.rule
            error_message = error.detail
            if not getattr(error, "archived", False):
                self.record_failure(logical_id, attempt_id, error)
        except Exception as error:
            if len(self.monitor.exchanges) > exchanges_before and not getattr(self.monitor.exchanges[-1],"archived",False):
                error.current_exchange = self.monitor.exchanges[-1]
            status = "FAILED"
            error_code = "transport" if isinstance(error, OSError) else "sdk-error"
            error_message = str(error)
            if not getattr(error, "archived", False):
                self.record_failure(logical_id, attempt_id, error)
        if status == "SUCCESS" and not rows:
            status = "VERIFIED_EMPTY"
        envelope = {
            "schemaVersion": ENVELOPE_SCHEMA,
            "sourceKind": "NETWORK_BOUNDARY_FIXTURE",
            "logicalId": logical_id,
            "method": unit["method"],
            "args": unit["args"],
            "softwareManifestSha256": self.software_manifest_sha256,
            "packageVersion": PACKAGE_VERSION,
            "moduleVersion": MODULE_VERSION,
            "attemptId": attempt_id,
            "startedAt": started,
            "completedAt": now_stamp(),
            "fields": fields,
            "rows": rows,
            "pages": pages,
            "status": status,
            "errorCode": error_code,
            "errorMessage": error_message,
            "responseContentSha256": digest({
                "method": unit["method"], "args": unit["args"], "fields": fields, "rows": rows,
                "status": status, "errorCode": error_code,
            }),
        }
        envelope_relative = f"evidence/envelopes/{logical_id}--{attempt:04d}.json"
        answer = self.writer.write_file(
            envelope_relative, (canonical(envelope) + "\n").encode("utf-8"))
        self.evidence[logical_id] = envelope_relative
        # The completion is written AFTER the envelope and it carries its physical digest.
        self.ledger_append("COMPLETION", {
            "logicalId": logical_id, "attemptId": attempt_id, "status": status,
            "rows": len(rows), "pages": len(pages),
            "envelopePath": envelope_relative,
            "envelopeSha256": answer.get("fileSha256", ""),
        })
        if status in ("SUCCESS", "VERIFIED_EMPTY"):
            content = envelope["responseContentSha256"]
            first = self.contents.get(logical_id)
            classification = classify_attempt(first, content)
            if classification == "FIRST":
                self.contents[logical_id] = content
            elif classification == "REUSE":
                self.ledger_append("REUSE", {
                    "logicalId": logical_id, "attemptId": attempt_id,
                    "contentSha256": content, "firstContentSha256": first,
                })
            else:
                self.ledger_append("CONFLICT", {
                    "logicalId": logical_id, "attemptId": attempt_id,
                    "contentSha256": content, "firstContentSha256": first,
                })
        if status == "FAILED" and error_code in ("stream", "deadline", "socket", "transport") and retry_index < MAX_RETRIES:
            delay = RETRY_BACKOFF_MS[retry_index] / 1000.0
            self.retries.append({"logicalId": logical_id, "attemptId": attempt_id, "delaySeconds": delay, "reason": error_code})
            self.clock.sleep(delay)
            self.reconnect()
            return self.execute(logical_id, retry_index + 1)
        return {
            "status": status,
            "evidencePath": envelope_relative,
            "evidenceSha256": answer.get("fileSha256", ""),
            "errorCode": error_code,
            "errorMessage": error_message,
            "exchanges": len(self.monitor.exchanges) - exchanges_before,
        }

    def record_page(self, logical_id: str, attempt_id: str, page_number: int,
                    rows: list[list[str]], exchange: Any) -> dict[str, Any]:
        """Record the transport evidence of one page and of ITS exchange."""
        request_relative = f"evidence/wire/{attempt_id}-p{page_number}-request.bin"
        response_relative = f"evidence/wire/{attempt_id}-p{page_number}-response.bin"
        self.writer.write_file(request_relative, exchange.request)
        self.writer.write_file(response_relative, exchange.response)
        evidence = {
            "seq": exchange.sequence,
            "logicalId": logical_id,
            "attemptId": attempt_id,
            "pageNumber": page_number,
            "connectionStartedAt": wall_stamp(exchange.connection_times[0]),
            "connectionEndedAt": wall_stamp(exchange.connection_times[1]),
            "sendStartedAt": wall_stamp(exchange.started_at),
            "sendEndedAt": wall_stamp(exchange.send_ended_at),
            "receiveStartedAt": wall_stamp(exchange.send_ended_at),
            "receiveEndedAt": wall_stamp(exchange.completed_at),
            "reservationId": exchange.reservation,
            "reservationChainIdentity": self.ledger_prev,
            "requestBytesPath": request_relative,
            "requestBytesSha256": hashlib.sha256(exchange.request).hexdigest(),
            "responseBytesPath": response_relative,
            "responseBytesSha256": hashlib.sha256(exchange.response).hexdigest(),
            "receivedBytes": len(exchange.response),
            "sendStatus": "SENT",
            "receiveStatus": "RECEIVED",
            "error": "",
        }
        evidence_relative = f"evidence/transport/{attempt_id}-p{page_number}.json"
        answer = self.writer.write_file(
            evidence_relative, (canonical(evidence) + "\n").encode("utf-8"))
        exchange.archived = True
        self.ledger_append("COMPLETION", {"reservationId": exchange.reservation, "transportPath": evidence_relative,
            "transportSha256": answer.get("fileSha256", ""), "logicalId": logical_id, "attemptId": attempt_id})
        return {
            "pageNumber": page_number,
            "rowCount": len(rows),
            "reservationId": exchange.reservation,
            "transportEvidencePath": evidence_relative,
            "transportEvidenceSha256": answer.get("fileSha256", ""),
            "complete": True,
            "errorCode": "",
        }

    def record_failure(self, logical_id: str, attempt_id: str, error: Exception) -> None:
        """Record the evidence of a refused exchange."""
        current = getattr(error,"current_exchange",None)
        if current is not None:
            if not getattr(current,"archived",False): self.record_page(logical_id,attempt_id,1,[],current)
            return
        request = getattr(error, "request", b"")
        response = getattr(error, "response", b"")
        reservation = getattr(error, "reservation", "no-wire-" + str(self.ledger_seq))
        failure_id = f"{attempt_id}-failed-{reservation}"
        self.writer.write_file(f"evidence/wire/{failure_id}-request.bin", request)
        self.writer.write_file(f"evidence/wire/{failure_id}-response.bin", response)
        finished = getattr(error,"completed_at",time.time())
        started = getattr(error,"started_at",finished)
        connection = getattr(error,"connection_times",(started,started))
        send_end = getattr(error,"send_ended_at",finished)
        receive_start = getattr(error,"receive_started_at",send_end)
        evidence = {
            "seq": len(self.monitor.exchanges),
            "logicalId": logical_id,
            "attemptId": attempt_id,
            "pageNumber": 1,
            "connectionStartedAt": wall_stamp(connection[0]),
            "connectionEndedAt": wall_stamp(connection[1]),
            "sendStartedAt": wall_stamp(started),
            "sendEndedAt": wall_stamp(send_end),
            "receiveStartedAt": wall_stamp(receive_start),
            "receiveEndedAt": wall_stamp(finished),
            "reservationId": reservation,
            "reservationChainIdentity": self.ledger_prev,
            "requestBytesPath": f"evidence/wire/{failure_id}-request.bin",
            "requestBytesSha256": hashlib.sha256(request).hexdigest(),
            "responseBytesPath": f"evidence/wire/{failure_id}-response.bin",
            "responseBytesSha256": hashlib.sha256(response).hexdigest(),
            "receivedBytes": len(response),
            "sendStatus": ("PARTIAL" if len(request) < getattr(error,"request_expected_bytes",len(request)) else "SENT") if request else "NOT_SENT",
            "receiveStatus": "REFUSED",
            "error": f"{getattr(error, 'rule', 'error')}: {getattr(error, 'detail', str(error))}",
        }
        relative = f"evidence/transport/{failure_id}.json"
        written = self.writer.write_file(relative, (canonical(evidence) + "\n").encode("utf-8"))
        self.ledger_append("COMPLETION", {"reservationId": reservation, "transportPath": relative,
            "transportSha256": written.get("fileSha256", ""), "logicalId": logical_id, "attemptId": attempt_id})

    def verify_runtime(self) -> dict[str, str]:
        """Check every loaded pinned module/DSO; no prefix-only attestation or truncation."""
        manifest_path = "/work/phase31b/inputs/phase31b-inputs/software-manifest.json"
        with open(manifest_path, "rb") as handle:
            payload = handle.read(16 * 1024 * 1024 + 1)
        if len(payload) > 16 * 1024 * 1024 or hashlib.sha256(payload).hexdigest() != self.software_manifest_sha256:
            raise wire.WireError("runtime", "the runtime manifest differs from its frozen digest")
        manifest = json.loads(payload)
        expected: dict[str, str] = {}
        for file in manifest["files"]:
            expected[os.path.realpath("/software/" + file["bundlePath"])] = file["sha256"]
            if file["bundlePath"].startswith("system/"):
                expected[os.path.realpath(file["sourcePath"])] = file["sha256"]
        paths = {os.path.realpath(sys.executable)}
        for name, module in list(sys.modules.items()):
            source = getattr(module, "__file__", None)
            if not source or source.startswith("<"):
                continue
            if name.startswith(("baostock", "pandas", "numpy", "dateutil", "six")) and not source.startswith("/software/site/"):
                raise wire.WireError("runtime", "package loaded outside the frozen software: " + name)
            if source.startswith(("/software/", "/usr/lib/python3.12/")):
                if source.endswith('.pyc'):
                    source = importlib.util.source_from_cache(source)
                paths.add(os.path.realpath(source))
        with open("/proc/self/maps", encoding="utf-8") as handle:
            for line in handle:
                columns = line.split()
                if len(columns) >= 6 and "x" in columns[1] and columns[5].startswith("/"):
                    paths.add(os.path.realpath(columns[5]))
        actual: dict[str, str] = {}
        for file in sorted(paths):
            if file not in expected:
                raise wire.WireError("runtime", "unlisted runtime file: " + file)
            value = hashlib.sha256()
            with open(file, "rb") as handle:
                for chunk in iter(lambda: handle.read(65536), b""):
                    value.update(chunk)
            actual[file] = value.hexdigest()
            if actual[file] != expected[file]:
                raise wire.WireError("runtime", "runtime hash drift: " + file)
        return actual

    # ---- the report ---------------------------------------------------------------------------------
    def write_report(self) -> None:
        """Write the report of the broker: the wire monitor, the patch and the runtime."""
        modules = sorted(name for name in sys.modules if name.startswith("baostock"))
        native: dict[str, str] = {}
        try:
            with open("/proc/self/maps", "r", encoding="utf-8") as handle:
                for line in handle:
                    parts = line.split()
                    if len(parts) < 6:
                        continue
                    path = parts[5]
                    if not path.startswith("/") or path in native:
                        continue
                    try:
                        digest_value = hashlib.sha256()
                        with open(path, "rb") as library:
                            for block in iter(lambda: library.read(65536), b""):
                                digest_value.update(block)
                        native[path] = digest_value.hexdigest()
                    except OSError:
                        native[path] = "unreadable"
        except OSError:
            native = {}
        verified_runtime = self.verify_runtime()
        report = {
            "schemaVersion": "fams.phase31b.broker-report.v1",
            "monitor": self.monitor.report(),
            "patch": self.patch_record,
            "runtime": {
                "pythonVersion": platform.python_version(),
                "executable": sys.executable,
                "baostockModules": modules,
                "loadedPandas": "pandas" in sys.modules,
                "loadedNumpy": "numpy" in sys.modules,
                "nativeModules": native,
                "verifiedRuntimeFiles": verified_runtime,
                "importedNumerical": sorted(
                    name for name in sys.modules
                    if name.startswith("pandas") or name.startswith("numpy")),
            },
            "attempts": self.attempts,
            "ledgerRecords": self.ledger_seq,
            "retries": self.retries,
        }
        self.report_sequence += 1
        self.ledger_append("TERMINAL", {"operation":"BROKER_REPORT_RESERVED","reportSequence":self.report_sequence})
        self.writer.write_file(
            f"reports/broker-report-{self.report_sequence:04d}.json",
            (canonical(report) + "\n").encode("utf-8"),
        )

    # ---- the typed request IPC ------------------------------------------------------------------------
    def serve(self) -> int:
        """Serve the typed request IPC until the peer closes it."""
        buffer = b""
        while True:
            try:
                chunk = os.read(self.ipc_fd, 65536)
            except OSError:
                break
            if not chunk:
                break
            buffer += chunk
            if len(buffer) > 1024 * 1024:
                raise wire.WireError("ipc", "IPC frame exceeded 1 MiB")
            while b"\n" in buffer:
                line, _, buffer = buffer.partition(b"\n")
                if not line.strip():
                    continue
                answer = self.handle(line)
                os.write(self.ipc_fd, (canonical(answer) + "\n").encode("utf-8"))
        self.logout()
        self.write_report()
        return 0

    def handle(self, line: bytes) -> dict[str, Any]:
        """Handle one request frame of the typed IPC."""
        if not self.plan_loaded:
            try:
                self.load_plan()
            except OSError:
                return self.answer(self.ipc_sequence, "FAILED", "the sealed plan is not written yet", "", "")
        try:
            frame = json.loads(line.decode("utf-8"))
        except Exception:
            return self.answer(self.ipc_sequence, "FAILED", "the frame is not JSON", "", "")
        failures = self.validate(frame)
        self.ipc_sequence += 1
        if failures:
            return self.answer(self.ipc_sequence - 1, "FAILED", "; ".join(failures), "", "")
        operation = frame["operation"]
        if operation == "status":
            self.write_report()
            return self.answer(self.ipc_sequence - 1, "OK", "the broker is ready", "", "")
        if operation == "shutdown":
            self.logout()
            self.write_report()
            return self.answer(self.ipc_sequence - 1, "OK", "the broker logged out", "", "")
        if operation != "execute":
            return self.answer(self.ipc_sequence - 1, "FAILED", f"the unknown operation {operation}", "", "")
        logical_id = frame["logicalId"]
        if logical_id not in self.plan:
            return self.answer(self.ipc_sequence - 1, "FAILED", "the logical unit is not in the sealed plan", "", "")
        try:
            outcome = self.execute(logical_id)
        except WriterRefusal as error:
            return self.answer(self.ipc_sequence - 1, "FAILED", f"the accountant refused: {error.reason}", "", "")
        return self.answer(
            self.ipc_sequence - 1,
            "OK" if outcome["status"] in ("SUCCESS", "VERIFIED_EMPTY") else "FAILED",
            outcome["status"],
            outcome["evidencePath"],
            outcome["evidenceSha256"],
        )

    def validate(self, frame: Any) -> list[str]:
        """The closed validation of one request frame."""
        failures: list[str] = []
        if not isinstance(frame, dict):
            return ["the frame is not an object"]
        expected = {
            "schemaVersion", "jobId", "activationSha256", "planSha256", "sequence",
            "logicalId", "operation", "args",
        }
        for key in frame:
            if key not in expected:
                failures.append(f"the unknown field {key}")
        for key in expected:
            if key not in frame:
                failures.append(f"the missing field {key}")
        if failures:
            return failures
        if frame["schemaVersion"] != IPC_SCHEMA:
            failures.append("the frame carries another schema version")
        if frame["jobId"] != self.job_id:
            failures.append("the frame carries another job")
        if frame["activationSha256"] != self.activation_sha256:
            failures.append("the frame carries another activation")
        if frame["planSha256"] != self.plan_sha256:
            failures.append("the frame carries another plan")
        if frame["sequence"] != self.ipc_sequence:
            failures.append(f"the frame carries the sequence {frame['sequence']}")
        unit = self.plan.get(frame["logicalId"])
        if unit is None:
            failures.append("the logical unit is not a unit of the sealed plan")
            return failures
        if frame["operation"] in ("status", "shutdown"):
            return failures
        if canonical(unit["args"]) != canonical(frame["args"]):
            failures.append("the arguments of the frame do not match the sealed plan")
        return failures

    def answer(self, sequence: int, status: str, reason: str, path: str, sha256: str) -> dict[str, Any]:
        return {
            "schemaVersion": IPC_SCHEMA,
            "sequence": sequence,
            "status": status,
            "reason": reason,
            "evidencePath": path,
            "evidenceSha256": sha256,
            "errorCode": "",
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="the trusted broker of the boundary")
    parser.add_argument("--job-id", required=True)
    parser.add_argument("--plan", required=True)
    parser.add_argument("--endpoint-host", default="127.0.0.1")
    parser.add_argument("--endpoint-port", type=int, required=True)
    parser.add_argument("--writer-fd", type=int, required=True)
    parser.add_argument("--ipc-fd", type=int, required=True)
    parser.add_argument("--wire-budget", type=int, default=10000)
    parser.add_argument("--software-manifest-sha256", required=True)
    parser.add_argument("--software-site", default="/software/site")
    parser.add_argument("--writer-sequence", type=int, default=0)
    parser.add_argument("--activation-sha256", default="")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--clock", default="real", choices=["real", "injected"])
    arguments = parser.parse_args()
    if arguments.software_site:
        sys.path.insert(0, arguments.software_site)
    broker = Broker(arguments)
    broker.load_plan()
    if broker.resume:
        broker.restore_ledger()
    broker.connect_sdk()
    broker.login()
    return broker.serve()


if __name__ == "__main__":
    raise SystemExit(main())
