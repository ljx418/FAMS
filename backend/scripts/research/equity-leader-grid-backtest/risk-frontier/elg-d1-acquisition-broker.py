#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the private SDK broker.

The broker runs inside the private network of the job. It loads the REAL provider SDK
from the frozen software copy, it executes the REAL login, query, ResultData.next,
get_row_data and logout semantics, and it never opens a socket towards a provider: every
byte leaves the process over the closed field channel of the relay.

The patch boundary is exactly one function of the frozen software: the factory of the
default socket. The send and receive path of the SDK is NOT modified: the broker
installs a socket object that carries the bytes over the relay channel, and the original
``send_msg`` of the SDK performs the framing, the decompression and the terminator
handling. The digest of the patched source file and of the replaced function enter the
report of the session.

The broker asks the accountant for a ticket before every exchange. It never writes a
persistent file: the report of the session is handed to the accountant, which is the
only writer.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import socket
import sys
import time
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))


def _load_wire():
    """The wire codec of this stage, loaded from the frozen source path."""
    spec = importlib.util.spec_from_file_location(
        "elg_d1_acquisition_wire", os.path.join(HERE, "elg-d1-acquisition-wire.py")
    )
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    # The module is registered before it runs, so that the dataclasses of the frozen
    # protocol can resolve their own module.
    sys.modules["elg_d1_acquisition_wire"] = module
    spec.loader.exec_module(module)
    return module


wire = _load_wire()


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


_ipc_spec = importlib.util.spec_from_file_location("elg_d1_ipc", os.path.join(HERE, "elg-d1-acquisition-ipc.py"))
ipc = importlib.util.module_from_spec(_ipc_spec)
_ipc_spec.loader.exec_module(ipc)
Channel = ipc.AccountantChannel


class RelaySocket:
    """The socket object that the SDK sees.

    The SDK sends its protocol bytes here and reads the answer of the provider from
    here. The bytes travel over the closed field channel of the relay; the broker never
    resolves a name and never opens a socket towards a provider.
    """

    def __init__(self, broker: "Broker") -> None:
        self.broker = broker
        self.inbox = bytearray()
        self.closed = False

    def send(self, payload: bytes) -> int:
        response = self.broker.exchange(payload)
        if response.get("ok"):
            self.inbox += bytes.fromhex(str(response.get("responseHex", "")))
            return len(payload)
        self.broker.failures.append(str(response.get("error", "unknown relay failure")))
        self.inbox += b""
        return len(payload)

    def recv(self, size: int = 8192) -> bytes:
        if not self.inbox:
            # The SDK reads until the terminator of the frame. An empty answer would
            # loop forever inside the SDK, so the failure is raised instead: the SDK
            # catches it and reports the error of the exchange.
            raise OSError("the relay refused the exchange: " + "; ".join(self.broker.failures[-1:]))
        chunk = bytes(self.inbox[:size])
        del self.inbox[:size]
        return chunk

    def close(self) -> None:
        self.closed = True

    def settimeout(self, value: float) -> None:
        return None

    def gettimeout(self) -> float:
        return 0.0


class Broker:
    """The broker of one session."""

    def __init__(self, arguments: argparse.Namespace) -> None:
        self.plan = self._load_plan(arguments.plan)
        self.session = self._load_plan(arguments.session)
        self.ledger = Channel(arguments.ledger_fd)
        self.relay = ipc.JsonChannel(arguments.relay_fd)
        self.failures: list[str] = []
        self.exchanges = 0
        self.pages: dict[str, int] = {}
        self.captured: list[str] = []
        self.units: dict[str, dict[str, Any]] = {}
        for entry in self.session.get("exchanges", []):
            self.units[str(entry["logicalId"])] = entry
        self.software_site = arguments.software_site
        self.self_test=arguments.self_test
        self.forensics=getattr(arguments,"forensics",False)
        self.scope_deadline=float(os.environ.get("PHASE31C_SCOPE_DEADLINE",str(time.monotonic()+3600)))
        self.scope_paused=False
        self.software_negatives={}
        self.sdk: Any = None
        self.socketutil: Any = None
        self.patch_report: dict[str, Any] = {}

    @staticmethod
    def _load_plan(path: str) -> dict[str, Any]:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    # ---- the exchange ------------------------------------------------------------------------

    def exchange(self, payload: bytes) -> dict[str, Any]:
        """Send one SDK frame through the relay."""
        self.exchanges += 1
        frame = wire.decode_request(payload)
        args_digest = wire.args_digest_for(frame)
        entry = self._entry_of(frame.method, args_digest)
        if entry is None:
            return {"ok": False, "error": "the request is not part of the frozen plan"}
        logical_id = str(entry["logicalId"])
        page = self._page_of(frame)
        attempt = int(entry.get("attempt", 1))
        replay=(self.session.get('quarantineReplayPages',{}) if self.forensics else self.session.get('retainedSuccessPages',{})).get(logical_id,{}).get(str(page))
        if replay:
            path=os.path.join('/work/phase31c/evidence',replay['relayReport']['responsePath'])
            if hashlib.sha256(open(path,'rb').read()).hexdigest()!=replay['responseSha256'] or (not (self.session.get('offlineRevalidation') and logical_id in ('session-login','session-logout')) and hashlib.sha256(payload).hexdigest()!=replay['requestSha256']):raise RuntimeError('quarantine_replay_identity_mismatch')
            raw=open(path,'rb').read()
            if len(raw)!=replay['responseBytes'] or len(raw)>wire.MAX_WIRE_BYTES:raise RuntimeError('quarantine_replay_size')
            if self.session.get('offlineRevalidation') or not self.forensics:wire.decode_response(raw,'FULL_POOL_DIAGNOSTIC_V1_4')
            else:wire.inspect_forensic_response(raw)
            return {'ok':True,'outcome':'QUARANTINED' if self.forensics else replay['outcome'],'responseHex':raw.hex(),'replayedQuarantine':self.forensics,'replayedSuccessfulPage':not self.forensics}
        if self.session.get('offlineRevalidation'):raise RuntimeError('offline_revalidation_has_no_network_fallback')
        if time.monotonic()+50>=getattr(self,'scope_deadline',float('inf')):
            self.scope_paused=True
            return {'ok':False,'outcome':'PAUSED','error':'scope_deadline_before_new_exchange'}
        ticket = self.ledger.call_checked(
            {
                "op": "reserve-wire",
                "namespace": str(entry.get("namespace", "fixture")),
                "logicalId": logical_id,
                "attempt": attempt,
                "page": page,
                "method": frame.method,
                "argsDigest": args_digest,
            }
        )
        response = self.relay.call(
            {
                "op": "exchange",
                "logicalId": logical_id,
                "attempt": attempt,
                "page": page,
                "method": frame.method,
                "argsDigest": args_digest,
                "ticketId": str(ticket["ticket"]["ticketId"]),
                "requestHex": payload.hex(),
            }
        )
        if response.get("ok"):
            self.pages[logical_id] = page
            self.captured.append(logical_id)
        return response

    def _entry_of(self, method: str, args_digest: str) -> dict[str, Any] | None:
        for entry in self.units.values():
            if str(entry["method"]) == method and str(entry["argsDigest"]) == args_digest:
                return entry
        return None

    @staticmethod
    def _page_of(frame: wire.RequestFrame) -> int:
        segments = frame.segments
        if frame.method in ("login", "logout"):
            return 1
        if len(segments) > 2 and segments[2].isdigit():
            return int(segments[2])
        return 1

    # ---- the SDK ----------------------------------------------------------------------------

    def install_patch(self) -> None:
        """Install the single allowed patch: the factory of the default socket."""
        if self.software_site and self.software_site not in sys.path:
            sys.path.insert(0, self.software_site)
        self.verify_loaded_software()
        import baostock  # noqa: F401  (the real frozen SDK)
        import baostock.util.socketutil as socketutil

        original_source = socketutil.__file__
        with open(original_source, "rb") as handle:
            original_sha256 = hashlib.sha256(handle.read()).hexdigest()
        original_connect = socketutil.SocketUtil.connect
        original_send_msg = socketutil.send_msg
        original_send_msg_source = None
        try:
            original_send_msg_source = original_send_msg.__code__.co_filename
        except AttributeError:  # pragma: no cover - the frozen SDK is a Python function
            original_send_msg_source = original_source

        broker = self

        def patched_connect(self_socket):  # noqa: N807 - the frozen signature
            """The patch: the default socket becomes the relay channel."""
            broker.new_session_socket()
            setattr(socketutil.context, "default_socket", broker.current_socket)

        socketutil.SocketUtil.connect = patched_connect
        self.sdk = baostock
        self.socketutil = socketutil
        self.patch_report = {
            "patchedModule": "baostock.util.socketutil",
            "patchedFunction": "SocketUtil.connect",
            "originalSourcePath": original_source,
            "originalSourceSha256": original_sha256,
            "sendMsgSourcePath": original_send_msg_source,
            "sendMsgModified": False,
            "note": "the SDK send and receive path is unmodified; the default socket carries the bytes",
        }

    def new_session_socket(self) -> None:
        """Start a new provider session: the SDK asks for a fresh socket at login."""
        self.current_socket = RelaySocket(self)

    # ---- the session -------------------------------------------------------------------------

    def run(self) -> dict[str, Any]:
        """Run one session: login, the planned exchanges, logout."""
        if time.monotonic()+90>=self.scope_deadline:return {'ok':True,'paused':True,'reason':'scope_deadline_before_login','results':[],'exchanges':0}
        self.install_patch()
        if self.self_test:
            import types,mmap
            stub=types.ModuleType('phase31c_unlisted_stub');stub.__file__='/tmp/unlisted-stub.py';sys.modules[stub.__name__]=stub
            try:
                rejected=False
                try:self.verify_loaded_software()
                except RuntimeError as error:rejected='unlisted_loaded_software' in str(error)
                self.software_negatives['unlisted_module']=rejected
            finally:del sys.modules[stub.__name__]
            path='/tmp/unlisted-native.so'
            with open(path,'wb') as f:f.write(b'x'*4096)
            with open(path,'r+b') as f:
                mapped=mmap.mmap(f.fileno(),4096)
                try:
                    rejected=False
                    try:self.verify_loaded_software()
                    except RuntimeError as error:rejected='unlisted_loaded_software' in str(error)
                    self.software_negatives['unlisted_DSO']=rejected
                finally:mapped.close()
            os.unlink(path)
            if not all(self.software_negatives.values()):raise RuntimeError('software_negative_control_failed')
        self.new_session_socket()
        results: list[dict[str, Any]] = []
        sys.stderr.write("the broker opens the session " + str(self.session.get("sessionId", "")) + "\n")
        sys.stderr.flush()
        login = self.sdk.login()
        sys.stderr.write("the login returned the code " + str(login.error_code) + "\n")
        sys.stderr.flush()
        if str(login.error_code) != "0":
            return {
                "ok": False,
                "error": "the anonymous login failed: " + str(login.error_msg),
                "failures":list(self.failures),
                "exchanges": self.exchanges,
            }
        for logical_id in [entry["logicalId"] for entry in self.session.get("units", [])]:
            if time.monotonic()+90>=self.scope_deadline:
                self.scope_paused=True;break
            entry = self.units[logical_id]
            captured = False if self.session.get('offlineRevalidation') and self.session.get('forceOfflineReplay') else self._already_captured(logical_id)
            if captured:
                results.append({"logicalId": logical_id, "skipped": True, "reason": "already captured"})
                continue
            outcome = self._run_unit(entry)
            results.append(outcome)
            if not outcome.get("ok"):
                sys.stderr.write(
                    "the unit " + logical_id + " failed: " + str(outcome.get("error", "")) + "\n"
                )
                sys.stderr.flush()
                break
        try:
            if time.monotonic()+50<self.scope_deadline:self.sdk.logout()
        except Exception as error:  # pragma: no cover - the logout never raises outward
            results.append({"logicalId": "logout", "ok": False, "error": str(error)})
        return {
            "ok": all(result.get("ok",result.get("skipped",False)) for result in results),
            "paused":self.scope_paused,
            "reason":"scope_deadline" if self.scope_paused else None,
            "sessionId": str(self.session.get("sessionId", "")),
            "exchanges": self.exchanges,
            "results": results,
            "failures": self.failures,
            "patch": self.patch_report,
            "software": self.software_report(),
            "softwareNegatives":self.software_negatives,
        }

    def _already_captured(self, logical_id: str) -> bool:
        answer = self.ledger.call({"op": "captured_units", "logicalId":logical_id})
        for unit in answer.get("capturedUnits", []):
            if str(unit.get("logicalId")) == logical_id and str(unit.get("outcome")) in ("SUCCESS", "VERIFIED_EMPTY"):
                return True
        return False

    def _run_unit(self, entry: dict[str, Any]) -> dict[str, Any]:
        """Run one logical unit through the real SDK."""
        method = str(entry["method"])
        code = str(entry.get("code", ""))
        start = str(entry.get("startDate", ""))
        end = str(entry.get("endDate", ""))
        year = str(entry.get("year", ""))
        adjustflag = str(entry.get("adjustflag", ""))
        try:
            if method == "query_stock_basic":
                data = self.sdk.query_stock_basic(code=code)
            elif method == "query_history_k_data_plus":
                data = self.sdk.query_history_k_data_plus(
                    code, str(entry.get("fields", wire.HISTORY_FIELDS)), start, end, "d", adjustflag
                )
            elif method == "query_adjust_factor":
                data = self.sdk.query_adjust_factor(code, start, end)
            elif method == "query_dividend_data":
                data = self.sdk.query_dividend_data(code, year, "report")
            elif method == "query_trade_dates":
                data = self.sdk.query_trade_dates(start, end)
            else:
                return {"logicalId": entry["logicalId"], "ok": False, "error": "unknown method"}
        except Exception as error:
            return {"logicalId": entry["logicalId"], "ok": False, "error": str(error)}
        if str(data.error_code) != "0":
            return {
                "logicalId": entry["logicalId"],
                "ok": False,
                "error": f"{data.error_code}:{data.error_msg}",
            }
        rows = 0
        sdk_hash=hashlib.sha256()
        # The REAL pagination of the SDK: next() asks for the next page and
        # get_row_data() walks the current page.
        while data.error_code == "0" and data.next():
            row = data.get_row_data()
            if not isinstance(row, list):
                raise RuntimeError("SDK row is not a list")
            rows += 1
            sdk_hash.update((canonical(row)+"\n").encode("utf-8"))
        if str(data.error_code) != "0":
            return {"logicalId": entry["logicalId"], "ok": False,
                    "error": f"{data.error_code}:{data.error_msg}"}
        if self.forensics:return {"logicalId":entry["logicalId"],"ok":True,"rows":rows,"fields":data.fields,"sdkRowSha256":sdk_hash.hexdigest(),"quarantined":True}
        completed=self.ledger.call_checked({"op":"complete-unit","logicalId":entry["logicalId"],"rows":rows})
        return {"logicalId":entry["logicalId"],"ok":True,"rows":rows,"completion":completed}

    def verify_loaded_software(self):
        manifest_path="/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json"
        manifest=json.load(open(manifest_path,encoding="utf-8"))
        known={}
        for entry in manifest["files"]:
            physical="/software/"+entry["bundlePath"] if entry["role"]=="third_party" else entry["sourcePath"]
            known[os.path.realpath(physical)]=entry
        selected=set()
        # Builtin/frozen modules have no file; every actual module and DSO must
        # correspond to a frozen file or this stage's own source closure.
        for module in list(sys.modules.values()):
            path=getattr(module,"__file__",None)
            if not path:continue
            path=os.path.realpath(path)
            if path.endswith('.pyc'):path=path.rsplit('/__pycache__/',1)[0]+'/'+os.path.basename(path).split('.cpython-')[0]+'.py'
            if path.startswith(os.path.dirname(os.path.realpath(__file__))+'/elg-d1-acquisition-'):continue
            selected.add(path)
        for line in open('/proc/self/maps',encoding='utf-8'):
            fields=line.split()
            if len(fields)>=6 and fields[5].startswith('/') and '.so' in fields[5]:selected.add(os.path.realpath(fields[5]))
        observed=[]
        for path in sorted(selected):
            entry=known.get(path)
            if entry is None:raise RuntimeError('unlisted_loaded_software:'+path)
            digest=hashlib.sha256(open(path,'rb').read()).hexdigest()
            if os.path.getsize(path)!=entry['bytes'] or digest!=entry['sha256']:raise RuntimeError('loaded_software_hash_mismatch:'+path)
            observed.append({'path':path,'sha256':digest})
        return observed

    def software_report(self) -> dict[str, Any]:
        verified=self.verify_loaded_software()
        return {"verifiedLoadedFiles":verified,"loadedPandas":"pandas" in sys.modules,"loadedNumpy":"numpy" in sys.modules,"pythonVersion":sys.version.split()[0]}


def main() -> int:
    parser = argparse.ArgumentParser(description="the private SDK broker of the acquisition")
    parser.add_argument("--plan", required=True)
    parser.add_argument("--session", required=True)
    parser.add_argument("--ledger-fd", type=int, required=True)
    parser.add_argument("--relay-fd", type=int, required=True)
    parser.add_argument("--software-site", default="")
    parser.add_argument("--self-test",action="store_true")
    parser.add_argument("--forensics",action="store_true")
    parser.add_argument("--report-file", default="")
    arguments = parser.parse_args()
    broker = Broker(arguments)
    try:
        report = broker.run()
    except Exception as error:
        report = {"ok": False, "error": str(error), "exchanges": broker.exchanges}
    payload = canonical(report) + "\n"
    if arguments.report_file:
        try:
            broker.ledger.call(
                {
                    "op": "write",
                    "operation": "write",
                    "relativePath": "evidence/broker/" + os.path.basename(arguments.report_file),
                    "payloadHex": payload.encode("utf-8").hex(),
                }
            )
        except Exception:
            pass
    sys.stdout.write(payload)
    return 0 if report.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
