#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the restricted source relay.

The relay is the ONLY process of this stage that is allowed to hold a socket towards a
provider. It is a minimal trusted process: it reads the frozen code and the standard
library, it loads neither the provider SDK nor the application nor Prisma, it reads no
credential and it writes no persistent file. It receives a closed field plan and the raw
protocol bytes of the SDK, it validates them, it forwards them and it hands the result
back to the accountant, which is the only writer.

The relay is not a proxy. It refuses a destination that is not the one that the frozen
plan pins, it refuses an exchange that the plan does not declare, it refuses a frame
whose header, checksum, method, arguments or page do not match the plan, it refuses a
ticket that the accountant does not recognise or that was already consumed, and it
refuses a second hidden message behind the terminator of a response.

The live mode refuses to resolve and to connect without an exact live receipt. The
fixture mode never resolves a name at all: it connects to the private loopback of the
isolated job by its numeric address.
"""
from __future__ import annotations

import argparse
import errno
import hashlib
import ipaddress
import json
import os
import socket
import sys
import time
import select
import signal
from typing import Any

sys.dont_write_bytecode = True

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import importlib.util

_spec = importlib.util.spec_from_file_location(
    "elg_d1_acquisition_wire",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "elg-d1-acquisition-wire.py"),
)
wire = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules["elg_d1_acquisition_wire"] = wire
_spec.loader.exec_module(wire)

_receipt_spec = importlib.util.spec_from_file_location(
    "elg_d1_acquisition_receipt",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "elg-d1-acquisition-receipt.py"),
)
receipt_module = importlib.util.module_from_spec(_receipt_spec)
assert _receipt_spec.loader is not None
sys.modules["elg_d1_acquisition_receipt"] = receipt_module
_receipt_spec.loader.exec_module(receipt_module)

#: The only public destination of the frozen contract.
PUBLIC_HOST = "public-api.baostock.com"
PUBLIC_PORT = 10030

#: The deadline of one exchange, shared by its partial sends and by its retries.
EXCHANGE_DEADLINE_SECONDS = 40.0

#: The transient backoff of the frozen contract.
RETRY_BACKOFF_SECONDS = (5.0, 20.0)
MAX_TRANSIENT_RETRIES = 2

#: The closed fields of an exchange request.
REQUEST_FIELDS = frozenset(
    {"op", "logicalId", "attempt", "page", "method", "argsDigest", "ticketId", "requestHex"}
)

#: The closed fields of the plan entry of one exchange.
PLAN_FIELDS = frozenset({"logicalId", "method", "argsDigest", "page", "pages"})


class RelayRefusal(Exception):
    """An exchange that the relay refuses before it sends a byte."""


class TransientProviderError(Exception):
    """A provider failure that the frozen contract allows to retry."""


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def is_globally_routable(address: str) -> bool:
    """The address policy of the frozen contract: a globally routable address only."""
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        return False
    if parsed.is_loopback or parsed.is_private or parsed.is_link_local:
        return False
    if parsed.is_multicast or parsed.is_reserved or parsed.is_unspecified:
        return False
    return bool(parsed.is_global)


_ipc_spec = importlib.util.spec_from_file_location("elg_d1_ipc", os.path.join(os.path.dirname(os.path.abspath(__file__)), "elg-d1-acquisition-ipc.py"))
ipc = importlib.util.module_from_spec(_ipc_spec)
_ipc_spec.loader.exec_module(ipc)
class LedgerChannel(ipc.AccountantChannel):
    def call_raw(self, request):
        try:
            return self.call_checked(request)
        except RuntimeError as exc:
            raise RelayRefusal(str(exc)) from exc


class Relay:
    """The relay of one capture job."""

    def __init__(self, arguments: argparse.Namespace) -> None:
        self.mode = arguments.mode
        self.forensics = getattr(arguments,"forensics",False)
        self.full_diagnostic = getattr(arguments,"full_diagnostic",False)
        self.forensic_plan = receipt_module.forensic_plan() if self.forensics else None
        self.namespace = "public" if self.mode == "public-provider" else "fixture"
        self.plan = self._load_plan(arguments.plan)
        self.ledger = LedgerChannel(socket.socket(fileno=arguments.ledger_fd))
        self.client = socket.socket(fileno=arguments.client_fd)
        self.client_buffer = b""
        self.fixture_address = (arguments.fixture_host, arguments.fixture_port)
        self.plan_path = arguments.plan
        self.source_freeze_path = arguments.source_freeze
        self.build_manifest_path = arguments.build_manifest
        self.software_manifest_path = arguments.software_manifest
        self.job_id = os.environ.get("PHASE31C_JOB_ID", "")
        self.receipt_path = arguments.live_receipt
        self.receipt = self._load_receipt(arguments.live_receipt) if arguments.live_receipt else None
        self.receipt_verification: dict[str, Any] = {}
        self.counters = {
            "exchanges": 0,
            "dnsCalls": 0,
            "connectAttempts": 0,
            "connectFailures": 0,
            "sendBytes": 0,
            "receiveBytes": 0,
            "wireBytes": 0,
            "refusals": 0,
            "retries": 0,
        }
        self.paused=False
        self.connection: socket.socket | None = None
        self.resolved_addresses: list[str] = []
        self.resolved_address = ""
        self.connected_address = ""
        if self.mode == "public-provider":
            if self.receipt is None:
                raise RelayRefusal("LIVE_ACTIVATION_REQUIRED: the public provider mode needs an exact live receipt")
            self._check_receipt()
            if self.forensics:receipt_module.verify_forensic_capability(self.receipt_path)
            if self.full_diagnostic:receipt_module.verify_full_diagnostic_capability(self.receipt_path)

    # ---- the frozen inputs -------------------------------------------------------------------

    @staticmethod
    def _load_plan(path: str) -> dict[str, dict[str, Any]]:
        with open(path, "r", encoding="utf-8") as handle:
            document = json.load(handle)
        entries: dict[str, dict[str, Any]] = {}
        for entry in document.get("exchanges", []):
            if set(entry) != PLAN_FIELDS:
                raise RelayRefusal("the plan carries an entry with an unexpected field")
            entries[str(entry["logicalId"])] = entry
        return entries

    @staticmethod
    def _load_receipt(path: str) -> dict[str, Any]:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    def _check_receipt(self) -> None:
        """The live receipt must bind the EXACT closure that is about to run.

        The verification is the SHARED one of the stage: the launcher and the relay use
        the same implementation, so they can never disagree about what a valid receipt
        is. A receipt of another source, of another build, of another plan, of another
        software manifest or of another job is refused before a single name is resolved
        and before a single socket is opened.
        """
        try:
            self.receipt_verification = receipt_module.verify_receipt(
                str(self.receipt_path),
                plan_path=self.plan_path,
                source_freeze_path=self.source_freeze_path,
                build_manifest_path=self.build_manifest_path,
                software_manifest_path=self.software_manifest_path,
                job_id=self.job_id,
            )
        except receipt_module.ReceiptRefusal as refusal:
            raise RelayRefusal(str(refusal)) from refusal

    def validate(self, request: dict[str, Any]) -> tuple[dict[str, Any], bytes]:
        """Validate the closed fields of the request and the plan of the exchange.

        The validation is INDEPENDENT of the caller: the arguments of the exchange are
        recomputed from the bytes of the frame, so a frame of another stock, of another
        date or of another adjust flag is refused even when its checksum is valid and
        even when the caller declares the arguments of another exchange.
        """
        if set(request) != REQUEST_FIELDS:
            raise RelayRefusal("the exchange request carries an unexpected field")
        if request.get("op") != "exchange":
            raise RelayRefusal("unknown relay operation")
        logical_id = str(request.get("logicalId", ""))
        if self.forensics and (logical_id not in self.forensic_plan["freshDataLogicalIds"]+self.forensic_plan["freshSessionControls"] or not isinstance(request["page"],int) or not 1<=request["page"]<=2):raise RelayRefusal("forensic_logical_id_or_page_not_allowed")
        entry = self.plan.get(logical_id)
        if entry is None:
            raise RelayRefusal("the exchange is not part of the frozen plan")
        if str(entry["method"]) != str(request.get("method", "")):
            raise RelayRefusal("the exchange method does not match the plan")
        page = int(request.get("page", 0))
        pages = int(entry.get("pages", 1))
        if page < 1 or page > pages:
            raise RelayRefusal("the exchange page is outside the planned pages")
        raw = bytes.fromhex(str(request.get("requestHex", "")))
        if not raw or len(raw) > wire.MAX_WIRE_BYTES:
            raise RelayRefusal("the request frame is empty or exceeds the frozen wire limit")
        frame = wire.decode_request(raw)
        if frame.method not in wire.PLANNED_METHODS:
            raise RelayRefusal("the request carries a method that the plan does not allow")
        if frame.method != str(entry["method"]):
            raise RelayRefusal("the request bytes carry a method that does not match the plan")
        segments = wire.segments_of_request(frame)
        if str(segments.get("page", "1")) != str(page):
            raise RelayRefusal("the request bytes carry a page that does not match the plan")
        # The arguments of the exchange are RECOMPUTED from the bytes of the frame. The
        # digest that the caller declares is never trusted: a frame of another stock, of
        # another date or of another adjust flag has another digest and is refused.
        actual_digest = wire.args_digest_for(frame)
        if actual_digest != str(entry["argsDigest"]):
            raise RelayRefusal(
                "the arguments of the request bytes do not match the arguments of the plan"
            )
        if actual_digest != str(request.get("argsDigest", "")):
            raise RelayRefusal(
                "the declared arguments of the exchange do not match the arguments of the bytes"
            )
        return entry, raw

    def accountant_alive(self):
        channel=getattr(self.ledger,'connection',None)
        if channel is not None and select.select([channel],[],[],0)[0]:
            if not channel.recv(1,socket.MSG_PEEK|socket.MSG_DONTWAIT):raise RelayRefusal('accountant_lost_stop_network')
            raise RelayRefusal('unexpected_accountant_message')

    def resolve(self, deadline: float) -> str:
        """Resolve the frozen host, once the accountant paid for the resolver call.

        The resolver call is part of the deadline of the exchange: the call is refused
        when the deadline has already expired, and the call is never made without the
        durable reservation of the accountant.
        """
        answer = self.ledger.call_raw(
            {"op": "reserve-dns", "namespace": self.namespace, "host": PUBLIC_HOST}
        )
        self.counters["dnsCalls"] += 1
        if deadline - time.monotonic() <= 0:
            raise RelayRefusal("the deadline of the exchange expired before the resolver call")
        # libc getaddrinfo has no portable timeout. Run exactly the prepaid
        # resolver call in a disposable child; the parent enforces the shared
        # exchange deadline and reaps it, even when libc never returns.
        rd,wr=os.pipe();pid=os.fork()
        if pid==0:
            os.close(rd)
            try:
                infos=socket.getaddrinfo(PUBLIC_HOST,PUBLIC_PORT,socket.AF_UNSPEC,socket.SOCK_STREAM)
                payload=canonical({"addresses":list(dict.fromkeys(i[4][0] for i in infos))}).encode()
                if len(payload)>32768:raise ValueError("resolver result exceeds bound")
            except BaseException as error:
                payload=canonical({"error":str(error)[:512]}).encode()
            try:os.write(wr,payload)
            finally:os._exit(0)
        os.close(wr)
        try:
            remaining=deadline-time.monotonic()
            channels=[rd]+([self.ledger.connection] if hasattr(self.ledger,"connection") else [])
            readable=select.select(channels,[],[],max(0,remaining))[0]
            self.accountant_alive()
            if remaining<=0 or rd not in readable:
                raise RelayRefusal("resolver exceeded the exchange deadline")
            payload=os.read(rd,32769)
            if len(payload)>32768:raise RelayRefusal("resolver result exceeds bound")
            result=json.loads(payload)
            if "error" in result:raise RelayRefusal("resolver failed: "+result["error"])
            infos=[(None,None,None,None,(a,PUBLIC_PORT)) for a in result["addresses"]]
        finally:
            os.close(rd)
            try:os.kill(pid,signal.SIGKILL)
            except ProcessLookupError:pass
            os.waitpid(pid,0)
        if deadline-time.monotonic()<=0:raise RelayRefusal("resolver exceeded the exchange deadline")
        addresses: list[str] = []
        for info in infos:
            address = info[4][0]
            if address not in addresses:
                addresses.append(address)
        if not addresses:
            raise RelayRefusal("the resolver returned no address for the frozen host")
        for address in addresses:
            if not is_globally_routable(address):
                raise RelayRefusal(f"the resolver returned a non routable address: {address}")
        self.resolved_addresses = addresses
        self.resolved_address = addresses[0]
        return addresses[0]

    def connect_provider(self, deadline: float) -> socket.socket:
        """Return the live provider connection, opening one when there is none.

        The provider connection is reused for the exchanges of the job. A NEW connection
        always costs a resolver call, so the relay never resolves a name twice for the
        same connection and never borrows a cached address for a new one.
        """
        if self.connection is not None:
            return self.connection
        if self.mode == "fixture":
            address = self.fixture_address
        else:
            address = (self.resolve(deadline), PUBLIC_PORT)
        self.accountant_alive()
        self.counters["connectAttempts"] += 1
        connection = socket.socket(socket.AF_INET6 if ":" in str(address[0]) else socket.AF_INET, socket.SOCK_STREAM)
        connection.setblocking(False)
        try:
            code=connection.connect_ex(address)
            while code in (errno.EINPROGRESS,errno.EWOULDBLOCK,errno.EALREADY):
                remaining=deadline-time.monotonic()
                if remaining<=0:raise OSError('connect deadline expired')
                readers=[self.ledger.connection] if hasattr(self.ledger,'connection') else []
                _,writable,_=select.select(readers,[connection],[],remaining)
                self.accountant_alive()
                if not writable:raise OSError('connect deadline expired')
                code=connection.getsockopt(socket.SOL_SOCKET,socket.SO_ERROR)
            if code:raise OSError(code,os.strerror(code))
            self.accountant_alive()
            connection.settimeout(max(0.001,deadline-time.monotonic()))
        except (OSError,RelayRefusal) as error:
            connection.close();self.counters['connectFailures']+=1
            if isinstance(error,RelayRefusal):raise
            raise TransientProviderError('provider connection failed: '+str(error)) from error
        peer = connection.getpeername()
        if not isinstance(peer, tuple):
            connection.close()
            raise RelayRefusal("the peer of the provider is unknown")
        if int(peer[1]) != int(address[1]):
            connection.close()
            raise RelayRefusal("the peer port of the provider is not the frozen port")
        if self.mode == "public-provider":
            if not is_globally_routable(str(peer[0])):
                connection.close()
                raise RelayRefusal("the peer address of the provider is not globally routable")
            # The peer must be EXACTLY the numeric address that the resolver returned and
            # that the relay selected: a provider behind another address is refused.
            if str(peer[0]) != self.resolved_address:
                connection.close()
                raise RelayRefusal(
                    "the peer of the provider "
                    + str(peer[0])
                    + " is not the resolved address "
                    + self.resolved_address
                )
        elif str(peer[0]) != str(address[0]):
            connection.close()
            raise RelayRefusal("the peer of the fixture provider is not the frozen address")
        self.connected_address = str(peer[0])
        self.connection = connection
        return connection

    def classify(self, frame: wire.ResponseFrame) -> str:
        """The terminal state of one exchange."""
        segments = frame.body.split("\x01")
        if len(segments) < 2:
            return "FAILED"
        error_code = segments[0]
        if error_code != "0":
            return "FAILED"
        if len(segments) >= 7:
            document = segments[6].strip()
            if not document and frame.message_type not in ("01","03"):
                return "VERIFIED_EMPTY"
            if document:
                try:
                    parsed = json.loads(document)
                except json.JSONDecodeError:
                    return "FAILED"
                if not isinstance(parsed,dict) or not isinstance(parsed.get("record"),list):
                    return "FAILED"
                if not parsed["record"]:
                    return "VERIFIED_EMPTY"
        return "SUCCESS"

    def exchange_once(self, entry: dict[str, Any], raw: bytes, deadline: float) -> tuple[bytes, dict[str, Any], bytes]:
        """Send one frame and read the answer, sharing the deadline of the exchange.

        The partial bytes of a failed attempt are returned as well, so that the failure
        is evidenced by the accountant and not only by a counter.
        """
        connection = self.connect_provider(deadline)
        report: dict[str, Any] = {
            "connectAttempts": self.counters["connectAttempts"],
            "dnsCalls": self.counters["dnsCalls"],
            "resolvedAddresses": list(self.resolved_addresses),
        }
        partial = b""
        buffer = bytearray()
        try:
            sent=0
            while sent<len(raw):
                remaining=deadline-time.monotonic()
                if remaining<=0:raise TransientProviderError('partial-send deadline expired')
                self.accountant_alive()
                connection.settimeout(remaining)
                n=connection.send(raw[sent:])
                if n<=0:raise TransientProviderError('partial-send EOF')
                sent+=n;self.counters['sendBytes']+=n
            buffer = bytearray()
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    partial = bytes(buffer)
                    raise TransientProviderError("the exchange deadline expired")
                readers=[connection]+([self.ledger.connection] if hasattr(self.ledger,'connection') else [])
                readable=select.select(readers,[],[],remaining)[0]
                self.accountant_alive()
                if connection not in readable:raise TransientProviderError('receive deadline expired')
                connection.settimeout(remaining)
                chunk = connection.recv(65536)
                if not chunk:
                    partial = bytes(buffer)
                    raise TransientProviderError("the provider closed the connection")
                self.counters["receiveBytes"]+=len(chunk)
                self.counters["wireBytes"]+=len(chunk)
                buffer += chunk
                if len(buffer) > wire.MAX_WIRE_BYTES:
                    partial = bytes(buffer)
                    raise RelayRefusal("the response exceeds the frozen wire limit")
                if buffer.endswith(wire.TERMINATOR):
                    break
            response = bytes(buffer)
        except (OSError, TransientProviderError, RelayRefusal) as error:
            partial = bytes(buffer)
            # A broken connection is dropped: the next attempt opens a NEW connection and
            # therefore costs a resolver call again.
            self.drop_connection()
            failure = (RelayRefusal if isinstance(error,RelayRefusal) else TransientProviderError)(f"{error}: {len(partial)} partial bytes")
            failure.partial = partial  # type: ignore[attr-defined]
            raise failure
        self.counters["wireBytes"] += len(raw)
        report["sendBytes"] = len(raw)
        report["receiveBytes"] = len(response)
        return response, report, partial

    def drop_connection(self) -> None:
        """Close the provider connection, if there is one."""
        if self.connection is not None:
            try:
                self.connection.close()
            except OSError:
                pass
            self.connection = None

    def handle_exchange(self, request):
        if self.paused:return {"ok":False,"refused":True,"error":"INPUT_DRIFT: relay paused after protocol mismatch"}
        try:
            entry, raw = self.validate(request)
            identity={key:request[key] for key in ("logicalId","attempt","page","method","argsDigest")}
            identity["namespace"]=self.namespace
            ticket_id=str(request["ticketId"])
            self.ledger.call_raw({"op":"consume-ticket","ticketId":ticket_id,**identity})
        except (RelayRefusal, ValueError, KeyError) as exc:
            self.counters["refusals"]+=1
            return {"ok":False,"refused":True,"error":str(exc)}
        deadline=time.monotonic()+EXCHANGE_DEADLINE_SECONDS
        last_error=""
        for retry in range(MAX_TRANSIENT_RETRIES+1):
            if retry:
                remaining=deadline-time.monotonic()
                delay=RETRY_BACKOFF_SECONDS[retry-1]
                if remaining<=delay:break
                time.sleep(delay)
                try:
                    paid=self.ledger.call_raw({"op":"reserve-wire",**identity})
                    ticket_id=paid["ticket"]["ticketId"]
                    self.ledger.call_raw({"op":"consume-ticket","ticketId":ticket_id,**identity})
                except RelayRefusal as exc:
                    last_error=str(exc);break
                self.counters["retries"]+=1
            response=b""
            report={}
            try:
                response,report,_=self.exchange_once(entry,raw,deadline)
                frame=wire.inspect_forensic_response(response) if self.forensics else wire.decode_response(response,"FULL_POOL_DIAGNOSTIC_V1_4" if getattr(self,"full_diagnostic",False) else "STRICT")
                outcome="QUARANTINED" if self.forensics else self.classify(frame)
                parts=frame.body.split("\x01")
                document=json.loads(parts[6]) if len(parts)>6 and parts[6].strip() else {"record":[]}
                if not isinstance(document,dict) or not isinstance(document.get("record"),list):raise wire.WireError("record observation is not an object with an array")
                records=document["record"]
                per_page=int(parts[5]) if len(parts)>5 and parts[5].isdigit() else 10000
                report["terminal"]=len(records)<per_page
                if self.forensics:report["verification"]="NOT_EVALUATED_FORENSIC_RAW"
                if getattr(self,"full_diagnostic",False):report["checksumAssurance"]=frame.checksum_assurance
                report["rowCount"]=len(records)
                report["perPage"]=per_page
                error="" if outcome!="FAILED" else self._error_of(frame)
            except (TransientProviderError,OSError,wire.WireError,RelayRefusal,ValueError) as exc:
                response=bytes(getattr(exc,"partial",response))
                last_error=str(exc)
                self._persist(entry,request,ticket_id,raw,response,"FAILED",last_error,{"partialBytes":len(response),"failed":True})
                if isinstance(exc,(wire.WireError,RelayRefusal,ValueError)):
                    self.paused=True
                    break
                continue
            self._persist(entry,request,ticket_id,raw,response,outcome,error,report)
            return {"ok":outcome!="FAILED","outcome":outcome,"responseHex":response.hex(),"error":error,"relayReport":report}
        return {"ok":False,"outcome":"FAILED","error":last_error or "provider_unavailable"}

    def _persist(self, entry, request, ticket_id, raw, response, outcome, error, report):
        report.update(sourceKind='PUBLIC_PROVIDER' if self.mode=='public-provider' else 'C_FIXTURE',providerHost=PUBLIC_HOST if self.mode=='public-provider' else 'private-fixture',providerPort=PUBLIC_PORT if self.mode=='public-provider' else self.fixture_address[1],connectedAddress=self.connected_address,resolvedAddresses=list(self.resolved_addresses),liveReceiptSha256=hashlib.sha256(open(self.receipt_path,'rb').read()).hexdigest() if self.mode=='public-provider' else None)
        metadata={"logicalId":entry["logicalId"],"attempt":int(request["attempt"]),"page":int(request["page"]),
                  "method":entry["method"],"namespace":self.namespace,"outcome":outcome,
                  "error":error,"relayReport":report,"ticketId":ticket_id}
        try:
            self.ledger.persist_raw(metadata,raw,response)
        except RuntimeError as exc:
            # A lost writer is a hard stop, never a provider retry.
            raise RelayRefusal("raw_evidence_not_durable:"+str(exc)) from exc

    @staticmethod
    def _error_of(frame: wire.ResponseFrame) -> str:
        segments = frame.body.split("\x01")
        if len(segments) >= 2:
            return f"{segments[0]}:{segments[1]}"
        return "the provider returned an error without a message"

    # ---- the service -------------------------------------------------------------------------

    def serve(self):
        channel=ipc.JsonChannel(self.client)
        while True:
            try:
                request=channel.receive()
            except (RuntimeError,OSError,ValueError):
                return
            try:
                if request=={"op":"ready"}:
                    channel.send({"ok":True,"ready":True})
                    continue
                response=self.handle_exchange(request)
            except Exception as exc:
                channel.send({"ok":False,"refused":True,"error":str(exc)})
                return
            raw=bytes.fromhex(response.pop("responseHex",""))
            if raw:
                channel.send({**response,"streamBytes":len(raw)})
                for offset in range(0,len(raw),65536):
                    channel.send({"offset":offset,"hex":raw[offset:offset+65536].hex()})
                channel.send({"done":len(raw),"sha256":hashlib.sha256(raw).hexdigest()})
            else:
                channel.send(response)


def main() -> int:
    parser = argparse.ArgumentParser(description="the restricted source relay of the acquisition")
    parser.add_argument("--mode", required=True, choices=["fixture", "public-provider"])
    parser.add_argument("--plan", required=True)
    parser.add_argument("--live-receipt", default="")
    parser.add_argument("--ledger-fd", type=int, required=True)
    parser.add_argument("--client-fd", type=int, required=True)
    parser.add_argument("--fixture-host", default="127.0.0.1")
    parser.add_argument("--fixture-port", type=int, default=0)
    parser.add_argument("--source-freeze", default="")
    parser.add_argument("--build-manifest", default="")
    parser.add_argument("--software-manifest", default="")
    parser.add_argument("--report-file", default="")
    parser.add_argument("--forensics",action="store_true")
    parser.add_argument("--full-diagnostic",action="store_true")
    arguments = parser.parse_args()
    try:
        relay = Relay(arguments)
    except RelayRefusal as refusal:
        sys.stderr.write(f"relay refused to start: {refusal}\n")
        return 2
    if arguments.report_file:
        raise RelayRefusal("persistent report files must use the accountant")
    relay.serve()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
