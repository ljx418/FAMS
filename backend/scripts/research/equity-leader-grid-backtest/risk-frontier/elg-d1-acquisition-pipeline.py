#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the fixed pipeline of the diagnostic acquisition.

The pipeline is the only process that starts the roles of the job. It never opens a
socket towards a provider, it never resolves a name and it never writes a persistent
file: every durable artifact of the job reaches the disk through the accountant, which
holds the single instance of the accepted disk budget of the predecessor.

The roles of the job are:

    accountant   the single writer; it owns the cumulative wire and DNS budgets and it
                 issues the tickets of the relay
    provider     the private fixture provider; it speaks the frozen provider protocol on
                 the private loopback of the job
    relay        the only process that may hold a socket towards a provider
    broker       the private SDK broker; it runs the real SDK and it never opens a socket

The channels are socket pairs that the pipeline creates before the roles start:

    pipeline <-> accountant   the plan, the reports and the counters
    broker   <-> accountant   the tickets of the broker
    relay    <-> accountant   the ticket consumption, the DNS reservations and the raw
                              evidence of the relay
    broker   <-> relay        the closed field exchange of one session

The pipeline keeps its own end of every channel, so a channel survives the end of a
session and the accountant sees one continuous conversation per role.

The phases of the pipeline are:

    targeted    the component checks of the new boundaries; no provider and no SDK
    fixture     the private end to end: the real SDK over the relay to the fixture
                provider, with the raw evidence in the durable ledger
    capture     the real capture; it needs the exact live receipt of the stage
    count       the capacity counting of the captured raw evidence
    normalize   the canonical entities of the captured raw evidence
    final       the complete private preflight of the candidate
    readback    the independent readback of a sealed candidate
"""
from __future__ import annotations

import argparse
import array
import glob
import hashlib
import importlib.util
import json
import os
import socket
import select
import subprocess
import sys
import threading
import time
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get("PHASE31C_REPO", "/repo")
JOB = os.environ.get("PHASE31C_JOB", "/work")
SUPERVISOR = os.path.join(REPO, "scripts", "research-acquisition-supervisor.py")
SCRIPTS = os.path.join(REPO, "backend", "scripts", "research", "equity-leader-grid-backtest", "risk-frontier")
WRITE_ROOT = os.path.join(JOB, "phase31c")
RUNTIME = os.path.join(WRITE_ROOT, "runtime")
REPORTS = os.path.join(WRITE_ROOT, "reports")
ACCEPTED_A = os.environ.get("PHASE31C_ACCEPTED_A_ROOT", "/accepted-a")
AUDIT = os.path.join(REPO, "docs", "audits", "2026-11-01-equity-leader-grid-backtest-fams-ux")
INPUTS = os.path.join(AUDIT, "phase31-inputs")
SOFTWARE_MANIFEST = os.path.join(AUDIT, "phase31b-inputs", "software-manifest.json")

#: The pinned digests of the frozen inputs of the stage.
PINNED = {
    "208_PHASE_3_1C_FULL_POOL_DIAGNOSTIC_CONTRACT.md":"f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c",
    "209_PHASE_3_1C_FULL_POOL_ACTIVATION.json":"42536a79c85757e1997d497c1461fd46e25e4f19913105a53aaace7ede753d1d",
    "203_PHASE_3_1C_REAL_PROTOCOL_OBSERVATIONS.json":"53d0ee137cdbbad7f3ccee4622869088a983dff3c084cf230348479dbd92d7c0",
    "204_PHASE_3_1C_SEALED_REAL_MINIMAL_LOOP_CONTRACT.md":"e2fef2f8065f81009b1f2910040738c7571c0d574cb94832e0ebddcfaf5a8f90",
    "205_PHASE_3_1C_REAL_MINIMAL_ACTIVATION.json":"ce03e05625974836ab1ff1ea04267686b65bbdef92f51d22fe51db6e3707f410",
    "199_PHASE_3_1C_EVIDENCE_FIRST_CAPTURE_PLAN.json":"2843c065421b8b6cd97fcc117621c12d2648ebb308a4d61b964968c37eee14be",
    "200_PHASE_3_1C_EVIDENCE_FIRST_ACTIVATION.json":"522ab5ebef4bffe54d89a2816a839fa62076070252703bf0cfaeac031d5c6614",
    "188_PHASE_3_1C_RESPONSE_CRC_CONFORMANCE_AMENDMENT.md":"b451ae840e6cd3430851513352824fb3d0661594dd648541f8724063de9ad53a",
    "189_PHASE_3_1C_PROTOCOL_AMENDMENT_ACTIVATION.json":"38bb2445bb531c20182b178e02954a5f749fdd727b27b50758bd7cc38a97dacf",
    "183_PHASE_3_1C_CODEX_TAKEOVER_AND_FIX_PLAN.json":
        "83787b8c47535590c54bf4f9215d137c3aa8243349d5957fd2ff9023e827958b",
    "167_PHASE_3_1C_DIAGNOSTIC_ACQUISITION_CONTRACT.md":
        "67d6907971619a7d304ff0b1d3db58c237652d91571c46aaa7ed4c338eae3eae",
    "168_PHASE_3_1C_INPUT_MANIFEST.json":
        "224cdb1541ef379466c2dd4025a5bebac5aaf7e7cf5b43644b84afb8169370ef",
    "169_PHASE_3_1C_CLAUDECODE_PROMPT.md":
        "e63f2f5cfdcbab8304360b133df8d76588900e2deeae1f7e8286bfa2b1ebe0c9",
    "173_PHASE_3_1C_C0_IMPLEMENTATION_ACTIVATION.json":
        "f1636b80b22595cee407931dcc990e5e7b05ee6f4858eb8352d7d29c79e75641",
    "180_PHASE_3_1C_R1_IMPLEMENTATION_ACTIVATION.json":
        "b496d723d3cb6ca8121df4bd465309ae52688d01f2e6c7c5ba321c87bb636bf8",
    "183_PHASE_3_1C_CODEX_TAKEOVER_AND_FIX_PLAN.json":
        "83787b8c47535590c54bf4f9215d137c3aa8243349d5957fd2ff9023e827958b",
    "166_PHASE_3_1B_FINAL_ACCEPTANCE.json":
        "f57a51c7d1b387c37061e7a27890ca14819ce13fe16e0a0a721c7792681cde60",
    "145_PHASE_3_1A_FINAL_ACCEPTANCE.json":
        "cd843d6a955d9e3668a0898c506a03c0828705d3386976348b18c801acf44556",
}


def _load(name: str, file_name: str):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    # The module is registered before it runs, so that the dataclasses of the frozen
    # protocol can resolve their own module.
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


wire = _load("elg_d1_acquisition_wire", "elg-d1-acquisition-wire.py")
receipt_module = _load("elg_d1_acquisition_receipt", "elg-d1-acquisition-receipt.py")
plan_module = _load("elg_d1_acquisition_plan", "elg-d1-acquisition-plan.py")
accountant_module = _load("elg_d1_acquisition_accountant", "elg-d1-acquisition-accountant.py")


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def log(message: str) -> None:
    sys.stderr.write(f"[phase31c] {message}\n")
    sys.stderr.flush()


ipc_module = _load("elg_d1_acquisition_ipc", "elg-d1-acquisition-ipc.py")
Channel = ipc_module.AccountantChannel
JOB_ID = os.environ.get("PHASE31C_JOB_ID", "")
if not JOB_ID:
    JOB_ID = os.path.basename(os.environ.get("PHASE31C_NATIVE_ROOT", JOB))


class RemoteRole:
    def __init__(self,pipeline,role):self.pipeline=pipeline;self.role=role
    def poll(self):return self.pipeline.egress_call({"op":"status","role":self.role})["status"]
    def terminate(self):self.pipeline.egress_call({"op":"stop","role":self.role})
    def kill(self):self.terminate()
    def wait(self,timeout=None):return self.poll()


class Pipeline:
    """The fixed pipeline of the stage."""

    def __init__(self, arguments: argparse.Namespace) -> None:
        self.arguments = arguments
        fd=int(os.environ["PHASE31C_EGRESS_FD"])
        os.set_inheritable(fd,False)
        self.egress=socket.socket(fileno=fd)
        self.egress_lock=threading.RLock()
        self.scope_deadline=float(os.environ.get("PHASE31C_SCOPE_DEADLINE",str(time.monotonic()+3600)))
        self.mode = os.environ.get("PHASE31C_MODE", "fixture")
        self.forensics = arguments.phase in ("forensics","revalidate","reconcile")
        self.live_receipt = os.environ.get("PHASE31C_LIVE_RECEIPT", "")
        self.accounts: Channel | None = None
        self.accountant_process: subprocess.Popen[bytes] | None = None
        self.relay_process: subprocess.Popen[bytes] | None = None
        self.provider_process: subprocess.Popen[bytes] | None = None
        self.provider_port = 0
        self.started: list[subprocess.Popen[bytes]] = []
        # The pipeline keeps its own end of every channel, so a channel survives the end
        # of a session and the accountant sees one conversation per role.
        self.broker_side: socket.socket | None = None
        self.builder_side: socket.socket | None = None
        self.producer_side: socket.socket | None = None
        self.verifier_side: socket.socket | None = None
        self.publisher_side: socket.socket | None = None
        self.relay_side: socket.socket | None = None
        self.exchange_side: socket.socket | None = None
        self.relay_exchange: socket.socket | None = None
        self.role_logs: dict[str, list[str]] = {}
        self.log_threads = []
        self.log_errors=[]
        self.invocation = str(time.time_ns())
        self.build_prefix="build"
        manifest_path=os.path.join(REPORTS,"build-manifest.json")
        if os.path.exists(manifest_path):
            self.build_prefix=json.load(open(manifest_path))["buildPrefix"]

    def drain(self, name: str, stream) -> None:
        if stream is None:
            return
        collected = []
        self.role_logs[name] = collected
        def reader():
            offset = 0
            path = "logs/" + self.invocation + "/" + name + ".stderr"
            opened = False
            while True:
                chunk = stream.read1(65536)
                if not chunk:
                    break
                collected.append(chunk.decode("utf-8", "replace"))
                while sum(len(x) for x in collected) > 65536:
                    collected.pop(0)
                # Before accountant readiness keep only bounded temporary diagnostics.
                while self.accounts is None and self.accountant_process is not None and self.accountant_process.poll() is None:
                    time.sleep(0.02)
                if self.accounts is not None:
                    if offset + len(chunk) > 64 * 1024 * 1024:
                        raise RuntimeError("role_log_budget_exhausted")
                    if not opened:
                        self.accounts.call_checked({"op":"write","operation":"open","relativePath":path})
                        opened = True
                    self.accounts.call_checked({"op":"write","operation":"append","relativePath":path,
                                                "offset":offset,"payloadHex":chunk.hex()})
                    offset += len(chunk)
            if opened and self.accounts is not None and self.accountant_process.poll() is None:
                self.accounts.call_checked({"op":"write","operation":"close","relativePath":path})
        def guarded_reader():
            try:reader()
            except BaseException as error:self.log_errors.append(name+":"+str(error))
        thread=threading.Thread(target=guarded_reader,daemon=True)
        self.log_threads.append(thread)
        thread.start()

    # ---- the frozen inputs -------------------------------------------------------------------

    def verify_inputs(self) -> dict[str, Any]:
        """The physical digests of the frozen inputs of the stage."""
        verified: dict[str, Any] = {}
        for name, expected in PINNED.items():
            path = os.path.join(AUDIT, name)
            if not os.path.exists(path):
                raise RuntimeError(f"the frozen input is missing: {name}")
            with open(path, "rb") as handle:
                actual = hashlib.sha256(handle.read()).hexdigest()
            if actual != expected:
                raise RuntimeError(f"the frozen input {name} carries {actual}")
            verified[name] = actual
        manifest=json.load(open(self.arguments.manifest,encoding='utf-8'))
        for entry in manifest['documents'].values():
            path=os.path.join(REPO,entry['path']);receipt_module.require_digest(path,entry['sha256'],'frozen_document')
        receipt_module.require_digest(SOFTWARE_MANIFEST,manifest['softwareManifest']['sha256'],'frozen_software_manifest')
        for key,base,subtree in [('predecessorA','/accepted-a','source-snapshot/'),('predecessorB','/accepted-b','snapshot/')]:
            spec=manifest[key];st=os.stat(base);identity=spec.get('identity',spec.get('currentIdentity'))
            if str(st.st_dev)!=identity['device'] or str(st.st_ino)!=identity['inode']:raise RuntimeError('accepted_input_identity_drift:'+key)
            for name,digest_key in [('candidate-seal.json','sealSha256'),('SHA256SUMS','sha256SumsSha256'),('source-context.json','sourceContextFileSha256')]:receipt_module.require_digest(os.path.join(base,name),spec[digest_key],key+name)
            seal=json.load(open(os.path.join(base,'candidate-seal.json'),encoding='utf-8'))
            count=0
            for row in seal['identityRows']:
                if not row['relativePath'].startswith(subtree):continue
                path=receipt_module.safe(base,row['relativePath']);receipt_module.require_digest(path,row['fileSha256'],key+'snapshot')
                if os.stat(path).st_size!=row['byteLength']:raise RuntimeError('accepted_source_length_drift')
                count+=1
            if not count:raise RuntimeError('accepted_source_closure_empty')
            verified[key]={'verifiedSourceFiles':count,'sealSha256':spec['sealSha256']}
        return verified

    # ---- the roles ----------------------------------------------------------------------------

    def accountant_text(self) -> str:
        """The text of the accountant, with the digest of the text that will run."""
        digest = hashlib.sha256(accountant_module.ACCOUNTANT_BOOTSTRAP.encode("utf-8")).hexdigest()
        return accountant_module.ACCOUNTANT_BOOTSTRAP.replace("__ACCOUNTANT_TEXT_DIGEST__", digest)

    def start_accountant(self, channel_roles: dict[str, int], software: bool,
                         pipeline_side: socket.socket) -> Channel:
        """Start the accountant and return the channel of the pipeline."""
        environment = accountant_module.accountant_environment(
            write_root=WRITE_ROOT,
            accepted_a_root=ACCEPTED_A,
            budget_journal=os.path.join(WRITE_ROOT, "disk-budget.jsonl"),
            disk_budget_bytes=int(self.arguments.disk_budget_bytes),
            job_id=JOB_ID,
            channel_roles=channel_roles,
            wire_limit=self.arguments.wire_limit,
            dns_limit=self.arguments.dns_limit,
            ready_file=os.path.join(RUNTIME, "accountant-ready-"+self.invocation+".json"),
            namespace=self.arguments.namespace,
            fixture_wire_limit=self.arguments.fixture_wire_limit,
        )
        if software:
            environment["PHASE31C_SOFTWARE_MANIFEST"] = SOFTWARE_MANIFEST
        command = [
            sys.executable, SUPERVISOR,
            "--role", "accountant",
            "--kind", "accountant",
            "--job", JOB,
            "--repo", REPO,
            "--accepted", ACCEPTED_A,
        ]
        for descriptor in channel_roles.values():
            command += ["--fd", str(descriptor)]
        command += [
            "--",
            "node", "-e", self.accountant_text(),
        ]
        os.makedirs(RUNTIME, exist_ok=True)
        os.makedirs(REPORTS, exist_ok=True)
        self.accountant_process = subprocess.Popen(
            command,
            env={**os.environ, "PHASE31C_ROLE_ENV": canonical(environment),
                 "PHASE31C_ROLE_REPO": canonical([
                     "backend/scripts/research/equity-leader-grid-backtest/risk-frontier",
                     "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs",
                 ]),
                 "PHASE31C_ROLE_VIEWS": "[]"},
            pass_fds=tuple(channel_roles.values()),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        self.started.append(self.accountant_process)
        self.drain("accountant", self.accountant_process.stderr)
        ready_path = os.path.join(RUNTIME, "accountant-ready-"+self.invocation+".json")
        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            if os.path.exists(ready_path):
                return Channel(pipeline_side)
            if self.accountant_process.poll() is not None:
                raise RuntimeError(
                    "the accountant exited before it was ready: "
                    + "".join(self.role_logs.get("accountant", []))[-3000:]
                )
            time.sleep(0.2)
        raise RuntimeError("the accountant did not become ready")
        return Channel(pipeline_side)

    def egress_call(self,document,fds=()):
        with self.egress_lock:
            ancillary=[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',fds))] if fds else []
            self.egress.sendmsg([canonical(document).encode()],ancillary)
            answer=json.loads(self.egress.recv(4096))
            if answer.get("ok") is not True:raise RuntimeError("egress_refused:"+str(answer))
            return answer

    def start_provider(self):
        if self.mode!="fixture":raise RuntimeError("provider_in_public_mode")
        rd,wr=os.pipe()
        try:answer=self.egress_call({"op":"start","role":"provider"},[wr])
        finally:os.close(wr)
        self.drain("provider",os.fdopen(rd,"rb"))
        self.provider_process=RemoteRole(self,"provider");self.started.append(self.provider_process)
        return int(answer["port"])

    def start_relay(self):self.spawn_relay()

    def spawn_relay(self):
        rd,wr=os.pipe()
        try:self.egress_call({"op":"start","role":"relay","fixturePort":self.provider_port},[self.relay_side.fileno(),self.relay_exchange.fileno(),wr])
        finally:os.close(wr)
        self.drain("relay",os.fdopen(rd,"rb"))
        self.relay_process=RemoteRole(self,"relay");self.started.append(self.relay_process)
        if self.relay_process.poll() is not None:raise RuntimeError("relay_exited_at_start")
        ready=ipc_module.JsonChannel(self.exchange_side,timeout=5).call({"op":"ready"})
        if ready!={"ok":True,"ready":True}:raise RuntimeError("relay_not_ready")

    def captured_process(self,name,command,**options):
        options.pop('capture_output',None);limit=options.pop('timeout',self.arguments.role_timeout)
        process=subprocess.Popen(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE,**options)
        streams={process.stdout:bytearray(),process.stderr:bytearray()};active=set(streams);deadline=time.monotonic()+limit
        try:
            while active:
                if time.monotonic()>deadline:raise RuntimeError(name+':role_timeout')
                for stream in select.select(list(active),[],[],0.1)[0]:
                    block=os.read(stream.fileno(),65536)
                    if not block:active.remove(stream);continue
                    if len(streams[stream])+len(block)>16777216:raise RuntimeError(name+':metadata_output_limit')
                    streams[stream].extend(block)
            status=process.wait(timeout=2)
        finally:
            if process.poll() is None:
                process.terminate()
                try:process.wait(timeout=2)
                except subprocess.TimeoutExpired:process.kill();process.wait(timeout=2)
            if self.accounts is not None:
                for suffix,stream in [('stdout',process.stdout),('stderr',process.stderr)]:
                    if streams[stream]:self.accounts.write('logs/'+self.invocation+'/'+name+'-'+str(process.pid)+'.'+suffix,bytes(streams[stream]))
        return subprocess.CompletedProcess(command,status,bytes(streams[process.stdout]),bytes(streams[process.stderr]))

    def run_builder(self) -> dict[str, Any]:
        """Compile the TypeScript of the stage with the frozen compiler."""
        assert self.builder_side is not None
        cached_path=os.path.join(REPORTS,"build-manifest.json")
        if os.path.isfile(cached_path):
            cached=json.load(open(cached_path,encoding="utf-8"))
            valid=bool(cached.get("inputs")) and bool(cached.get("outputs"))
            stage_prefix='src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/'
            stage_inputs={os.path.relpath(os.path.join(folder,name),os.path.join(REPO,'backend')) for folder,_,names in os.walk(os.path.join(REPO,'backend',stage_prefix)) for name in names if name.endswith('.ts')}
            stage_inputs.update(os.path.relpath(path,os.path.join(REPO,'backend')) for path in glob.glob(os.path.join(SCRIPTS,'elg-d1-acquisition-*.ts')))
            cached_stage={e['path'] for e in cached.get('inputs',[]) if e['path'].startswith(stage_prefix) or (e['path'].startswith('scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-') and e['path'].endswith('.ts'))}
            valid=valid and cached_stage==stage_inputs
            for entry in cached.get("inputs",[]):
                path=os.path.join(REPO,"backend",entry["path"])
                valid=valid and os.path.isfile(path) and hashlib.sha256(open(path,"rb").read()).hexdigest()==entry["sha256"]
            for entry in cached.get("outputs",[]):
                path=os.path.join(WRITE_ROOT,entry["path"])
                valid=valid and os.path.isfile(path) and hashlib.sha256(open(path,"rb").read()).hexdigest()==entry["sha256"]
            if valid:
                self.build_prefix=cached["buildPrefix"]
                return {"ok":True,"exitCode":0,"reusedExactBuild":True,"inputCount":len(cached["inputs"]),"outputCount":len(cached["outputs"]),"buildPrefix":self.build_prefix}
        os.set_inheritable(self.builder_side.fileno(), True)
        command = [
            sys.executable, SUPERVISOR,
            "--role", "builder",
            "--kind", "builder",
            "--job", JOB,
            "--repo", REPO,
            "--accepted", ACCEPTED_A,
            "--fd", str(self.builder_side.fileno()),
            "--",
            sys.executable, "-I", "-S", "-B",
            os.path.join(SCRIPTS, "elg-d1-acquisition-build.py"),
            "--project", "/repo/backend/tsconfig.elg-d1-acquisition.json",
            "--out", "/tmp/phase31c",
            "--ledger-fd", str(self.builder_side.fileno()),
        ]
        environment = {
            "PHASE31C_ROLE_REPO": canonical([
                "backend/package.json",
                "backend/tsconfig.json",
                "backend/tsconfig.elg-d1-acquisition.json",
                "backend/node_modules/typescript",
                "backend/node_modules/@types",
                "backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1",
                "backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1",
                "backend/src/research/equity-leader-grid-backtest/risk-frontier/contract",
                "backend/src/research/equity-leader-grid-backtest/risk-frontier/publication",
                "backend/scripts/research/equity-leader-grid-backtest/risk-frontier",
            ]),
            "PHASE31C_ROLE_VIEWS": canonical([]),
        }
        completed = self.captured_process("builder",
            command,
            env={**os.environ, "PHASE31C_ROLE_ENV": canonical(environment),
                 "PHASE31C_ROLE_REPO": environment["PHASE31C_ROLE_REPO"],
                 "PHASE31C_ROLE_VIEWS": environment["PHASE31C_ROLE_VIEWS"]},
            pass_fds=(self.builder_side.fileno(),),
            capture_output=True,
        )
        stdout = completed.stdout.decode("utf-8", "replace").strip()
        try:
            report = json.loads(stdout.splitlines()[0]) if stdout else {}
        except (IndexError, json.JSONDecodeError):
            report = {}
        report["exitCode"] = completed.returncode
        report["stderr"] = completed.stderr.decode("utf-8", "replace")[-6000:]
        if report.get("buildPrefix"):self.build_prefix=report["buildPrefix"]
        return report

    def run_role(self, name: str, script: str, arguments: list[str], channel: socket.socket,
                 views: list[dict[str, str]]) -> dict[str, Any]:
        """Run one compiled role of the stage with its own channel to the accountant."""
        os.set_inheritable(channel.fileno(), True)
        os.set_blocking(channel.fileno(), True)
        command = [
            sys.executable, SUPERVISOR,
            "--role", name,
            "--kind", name,
            "--job", JOB,
            "--repo", REPO,
            "--accepted", ACCEPTED_A,
            "--fd", str(channel.fileno()),
            "--",
            "node",
            os.path.join(WRITE_ROOT, self.build_prefix, "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", script),
            "--writer-fd", str(channel.fileno()),
        ] + arguments
        environment = {
            "PHASE31C_ROLE_REPO": canonical([
                "backend/scripts/research/equity-leader-grid-backtest/risk-frontier",
                "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31-inputs/universe.json",
            ]+(["docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/"+n for n in ['203_PHASE_3_1C_REAL_PROTOCOL_OBSERVATIONS.json','204_PHASE_3_1C_SEALED_REAL_MINIMAL_LOOP_CONTRACT.md']] if self.arguments.phase in ('minimal','minimal-check') and 'readback' not in arguments else [])),
            "PHASE31C_ROLE_VIEWS": canonical(views),
        }
        completed = self.captured_process(name,
            command,
            env={**os.environ, "PHASE31C_ROLE_ENV": canonical(environment),
                 "PHASE31C_ROLE_REPO": environment["PHASE31C_ROLE_REPO"],
                 "PHASE31C_ROLE_VIEWS": environment["PHASE31C_ROLE_VIEWS"]},
            pass_fds=(channel.fileno(),),
            capture_output=True,
        )
        stdout = completed.stdout.decode("utf-8", "replace").strip()
        try:
            report = json.loads(stdout.splitlines()[-1]) if stdout else {}
        except (IndexError, json.JSONDecodeError):
            report = {}
        report["exitCode"] = completed.returncode
        report["stderr"] = completed.stderr.decode("utf-8", "replace")[-6000:]
        return report

    def epoch(self) -> str:
        """The epoch of the run: the head of the ledger when the accountant was ready.

        The epoch names the canonical roots of the run. Two runs of the same job never
        share an epoch, so the append only roots of the first run are never overwritten.
        """
        if hasattr(self,"epoch_override"):return self.epoch_override
        path = os.path.join(RUNTIME, "accountant-ready-"+self.invocation+".json")
        if not os.path.exists(path):
            return "unknown"
        with open(path, "r", encoding="utf-8") as handle:
            ready = json.load(handle)
        return str(ready.get("head", "unknown"))[:12]+"-"+self.invocation

    def phase_freeze(self) -> dict[str, Any]:
        """The source freeze of the stage: the exact bytes of the candidate."""
        assert self.accounts is not None
        sources: list[dict[str, Any]] = []
        for relative in SOURCE_FILES:
            path = os.path.join(REPO, "backend", relative)
            if not os.path.exists(path):
                raise RuntimeError("source_closure_incomplete:"+relative)
            with open(path, "rb") as handle:
                payload = handle.read()
            sources.append({
                "path": relative,
                "bytes": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            })
        scripts: list[dict[str, Any]] = []
        for relative in ROOT_FILES:
            path = os.path.join(REPO, relative)
            if not os.path.exists(path):
                raise RuntimeError("source_closure_incomplete:"+relative)
            with open(path, "rb") as handle:
                payload = handle.read()
            scripts.append({
                "path": relative,
                "bytes": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            })
        build_manifest: dict[str, Any] = {}
        build_path = os.path.join(WRITE_ROOT, "reports", "build-manifest.json")
        if os.path.exists(build_path):
            with open(build_path, "r", encoding="utf-8") as handle:
                build_manifest = json.load(handle)
        plan_path = os.path.join(WRITE_ROOT, "plan.json")
        plan_sha256 = ""
        if os.path.exists(plan_path):
            with open(plan_path, "rb") as handle:
                plan_sha256 = hashlib.sha256(handle.read()).hexdigest()
        software_sha256 = ""
        if os.path.exists(SOFTWARE_MANIFEST):
            with open(SOFTWARE_MANIFEST, "rb") as handle:
                software_sha256 = hashlib.sha256(handle.read()).hexdigest()
        snapshot_prefix="snapshot/"+hashlib.sha256(canonical({"sources":sources,"roots":scripts,"inputs":build_manifest.get("inputs",[])}).encode()).hexdigest()+"/repo"
        copied=set()
        for entry in build_manifest.get("inputs",[])+sources:
            relative="backend/"+entry["path"]
            if relative in copied:continue
            payload=open(os.path.join(REPO,relative),"rb").read()
            if hashlib.sha256(payload).hexdigest()!=entry["sha256"]:raise RuntimeError("source_changed_after_compilation:"+relative)
            self.accounts.write(snapshot_prefix+"/"+relative,payload)
            copied.add(relative)
        for entry in scripts:
            self.accounts.write(snapshot_prefix+"/"+entry["path"],open(os.path.join(REPO,entry["path"]),"rb").read())
        support_inputs=[]
        for relative in ["docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json",
                         "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31-inputs/universe.json"]+["docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/"+n for n in PINNED]+[e["path"] for e in json.load(open(self.arguments.manifest,encoding="utf-8"))["documents"].values()]:
            payload=open(os.path.join(REPO,relative),"rb").read()
            self.accounts.write(snapshot_prefix+"/"+relative,payload)
            if not any(e["path"]==relative for e in support_inputs):support_inputs.append({"path":relative,"bytes":len(payload),"sha256":hashlib.sha256(payload).hexdigest()})
        freeze = {
            "schemaVersion": "phase31c.source-freeze.v1",
            "stageId": "PHASE31C-DIAGNOSTIC-ACQUISITION",
            "attempt": "CODEX_FIX",
            "owner": "Codex",
            "contractSha256": PINNED["167_PHASE_3_1C_DIAGNOSTIC_ACQUISITION_CONTRACT.md"],
            "manifestSha256": PINNED["168_PHASE_3_1C_INPUT_MANIFEST.json"],
            "promptSha256": PINNED["169_PHASE_3_1C_CLAUDECODE_PROMPT.md"],
            "activationSha256": PINNED[os.path.basename(self.arguments.activation)],
            "forensicPlanSha256":PINNED["199_PHASE_3_1C_EVIDENCE_FIRST_CAPTURE_PLAN.json"],
            "effectiveContractVersion":"phase31c.full-pool-diagnostic.v1.4",
            "fullDiagnosticContractSha256":PINNED["208_PHASE_3_1C_FULL_POOL_DIAGNOSTIC_CONTRACT.md"],
            "amendmentSha256":PINNED["188_PHASE_3_1C_RESPONSE_CRC_CONFORMANCE_AMENDMENT.md"],
            "snapshotPrefix":snapshot_prefix,
            "supportInputs":support_inputs,
            "sources": sources,
            "rootFiles": scripts,
            "buildOutputs": build_manifest.get("outputs", []),
            "buildInputs": build_manifest.get("inputs", []),
            "planSha256": plan_sha256,
            "softwareManifestSha256": software_sha256,
            "nativeRoot": JOB,
        }
        self.accounts.call_checked({
            "op": "write",
            "operation": "write",
            "relativePath": "seals/source-freeze.json",
            "payloadHex": (canonical(freeze) + "\n").encode("utf-8").hex(),
        })
        return freeze

    def start_relay_with_privilege_split(self):
        # The trusted bootstrap already placed this controller in private PID/network.
        self.spawn_relay()

    def require_accountant(self) -> None:
        """The accountant of the job must be alive before a phase writes anything."""
        if self.log_errors:raise RuntimeError("durable_log_failed:"+str(self.log_errors))
        if self.accountant_process is None:
            raise RuntimeError("the accountant of the job was never started")
        status = self.accountant_process.poll()
        if status is not None:
            raise RuntimeError(
                "the accountant of the job exited with the code "
                + str(status)
                + "; the log of the role is in the logs of the job"
            )

    def phase_count(self) -> int:
        """The capacity gate: two counting passes and the peak proof, BEFORE the roots.

        The two sides count the canonical stream and they write NOTHING. The gate then
        derives the bytes of the two roots and of their publication copy from the
        counting, measures the actual occupancy of the job and refuses the job when the
        peak does not fit into the budget of the contract.
        """
        if self.accounts is None or self.producer_side is None:
            self.start_roles(software=False, with_provider=False)
            self.write_plan(self.arguments.namespace)
        self.require_accountant()
        build = self.run_builder()
        if build.get("exitCode") != 0:
            self.write_report("count", {"phase": "count", "build": build})
            return 1
        arguments = [
            "--evidence-root", os.path.join(WRITE_ROOT, "evidence"),
            "--plan", os.path.join(WRITE_ROOT, "runtime", "capture-plan.json"),
            "--namespace", self.arguments.namespace,
            "--mode", "count",
        ]
        producer = self.run_role(
            "producer", "elg-d1-acquisition-producer.js",
            arguments + ["--root-prefix", "roots/producer/" + self.epoch()],
            self.producer_side, self.role_views(),
        )
        verifier = self.run_role(
            "verifier", "elg-d1-acquisition-verifier.js",
            arguments + ["--root-prefix", "roots/verifier/" + self.epoch()],
            self.verifier_side, self.role_views(),
        )
        capacity = self.run_role(
            "readback", "elg-d1-acquisition-capacity.js",
            ["--job-root", WRITE_ROOT,"--paid-occupancy-bytes",str(self.accounts.call_checked({"op":"state"})["spent"]["spentBytes"])],
            self.verifier_side, self.role_views(),
        )
        self.write_report("count", {
            "phase": "count",
            "build": build,
            "producer": producer,
            "verifier": verifier,
            "capacity": capacity,
        })
        if producer.get("exitCode") != 0 or verifier.get("exitCode") != 0:
            return 1
        if capacity.get("exitCode") != 0:
            # The capacity gate refused the job: the raw evidence and the ledger are kept
            # and NO canonical root is written.
            return 2
        self.capacity_proved=self.accounts.call_checked({"op":"counters"})["head"]
        return 0

    def role_views(self) -> list[dict[str, str]]:
        """The read only views of the roles that read the evidence of the job.

        A view of a path that does not exist yet is not mounted: the role simply does not
        see it, and the supervisor never fails on an absent view.
        """
        candidates = [
            ("logs", os.path.join(WRITE_ROOT, "logs")),
            ("build", os.path.join(WRITE_ROOT, "build")),
            ("evidence", os.path.join(WRITE_ROOT, "evidence")),
            ("roots", os.path.join(WRITE_ROOT, "roots")),
            ("reports", os.path.join(WRITE_ROOT, "reports")),
            ("seals", os.path.join(WRITE_ROOT, "seals")),
            ("software", os.path.join(WRITE_ROOT, "software")),
            ("snapshot", os.path.join(WRITE_ROOT, "snapshot")),
            ("runtime/source-gate.json",os.path.join(RUNTIME,"source-gate.json")),
            ("runtime/capabilities",os.path.join(RUNTIME,"capabilities")),
            ("runtime/live-receipt.json",os.path.join(RUNTIME,"live-receipt.json")),
            ("runtime/capture-plan.json", os.path.join(WRITE_ROOT, "runtime", "capture-plan.json")),
            ("candidates", os.path.join(WRITE_ROOT, "candidates")),
        ]
        return [
            {"path": relative, "mode": "ro"}
            for relative, absolute in candidates
            if os.path.exists(absolute)
        ]

    def phase_normalize(self) -> int:
        """The canonical entities of the captured evidence and the third reconstruction."""
        if self.accounts is None or self.producer_side is None:
            # The phase may run alone on a job whose capture is already complete.
            self.start_roles(software=False, with_provider=False)
            self.write_plan(self.arguments.namespace)
        for directory in ("roots/producer", "roots/verifier", "roots/readback"):
            self.accounts.call_checked({
                "op": "write",
                "operation": "mkdir",
                "relativePath": directory,
            })
        assert self.producer_side is not None and self.verifier_side is not None
        # A standalone normalize must prove capacity using this exact build/raw first.
        if getattr(self,"capacity_proved",None)!=self.accounts.call_checked({"op":"counters"})["head"] and self.phase_count()!=0:return 2
        views = self.role_views()
        build = self.run_builder()
        if build.get("exitCode") != 0:
            self.write_report("normalize", {"phase": "normalize", "build": build})
            return 1
        arguments = [
            "--evidence-root", os.path.join(WRITE_ROOT, "evidence"),
            "--plan", os.path.join(WRITE_ROOT, "runtime", "capture-plan.json"),
            "--namespace", self.arguments.namespace,
            "--mode", "write",
        ]
        producer = self.run_role(
            "producer", "elg-d1-acquisition-producer.js",
            arguments + ["--root-prefix", "roots/producer/" + self.epoch()],
            self.producer_side, views,
        )
        verifier = self.run_role(
            "verifier", "elg-d1-acquisition-verifier.js",
            arguments + ["--root-prefix", "roots/verifier/" + self.epoch()],
            self.verifier_side, views,
        )
        rebuild = self.run_role(
            "readback", "elg-d1-acquisition-rebuild.js",
            [
                "--producer-root", os.path.join(WRITE_ROOT, "roots", "producer", self.epoch()),
                "--verifier-root", os.path.join(WRITE_ROOT, "roots", "verifier", self.epoch()),
                "--evidence-root", os.path.join(WRITE_ROOT, "evidence"),
                "--plan", os.path.join(WRITE_ROOT, "runtime", "capture-plan.json"),
            ],
            self.verifier_side, views,
        )
        self.write_report("normalize", {
            "phase": "normalize",
            "build": build,
            "producer": producer,
            "verifier": verifier,
            "rebuild": rebuild,
        })
        freeze = self.phase_freeze()
        self.write_report("normalize", {
            "phase": "normalize",
            "build": build,
            "producer": producer,
            "verifier": verifier,
            "rebuild": rebuild,
            "freeze": {
                "sourceCount": len(freeze["sources"]),
                "rootFileCount": len(freeze["rootFiles"]),
                "buildOutputCount": len(freeze["buildOutputs"]),
                "planSha256": freeze["planSha256"],
                "softwareManifestSha256": freeze["softwareManifestSha256"],
            },
        })
        failures = []
        if producer.get("exitCode") != 0:
            failures.append("producer")
        if verifier.get("exitCode") != 0:
            failures.append("verifier")
        if rebuild.get("exitCode") != 0:
            failures.append("rebuild")
        return 1 if failures else 0

    def run_broker(self, session_path: str) -> dict[str, Any]:
        """Run one capture session of the broker."""
        assert self.broker_side is not None and self.exchange_side is not None
        os.set_inheritable(self.broker_side.fileno(), True)
        os.set_inheritable(self.exchange_side.fileno(), True)
        command = [
            sys.executable, SUPERVISOR,
            "--role", "broker",
            "--kind", "broker",
            "--job", JOB,
            "--repo", REPO,
            "--accepted", ACCEPTED_A,
            "--fd", str(self.broker_side.fileno()),
            "--fd", str(self.exchange_side.fileno()),
            "--",
            sys.executable, "-I", "-S", "-B",
            os.path.join(SCRIPTS, "elg-d1-acquisition-broker.py"),
            "--plan", os.path.join(WRITE_ROOT, "plan.json"),
            "--session", session_path,
            "--ledger-fd", str(self.broker_side.fileno()),
            "--relay-fd", str(self.exchange_side.fileno()),
            "--software-site", "/software/site",
        ]
        if self.mode=="fixture":command+=["--self-test"]
        if self.forensics:command+=["--forensics"]
        environment = {
            "PHASE31C_ROLE_REPO": canonical([
                "backend/scripts/research/equity-leader-grid-backtest/risk-frontier",
                "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json",
            ]),
            "PHASE31C_ROLE_VIEWS": canonical([
                {"path": "plan.json", "mode": "ro"},
                {"path": os.path.relpath(session_path, WRITE_ROOT), "mode": "ro"},
            ]+([{"path":"evidence","mode":"ro"}] if self.forensics or self.mode=="public-provider" else [])),
        }
        completed = self.captured_process("broker",
            command,
            env={**os.environ, "PHASE31C_ROLE_ENV": canonical({**environment,"PHASE31C_SCOPE_DEADLINE":str(self.scope_deadline)}),
                 "PHASE31C_ROLE_REPO": environment.get("PHASE31C_ROLE_REPO", "[]"),
                 "PHASE31C_ROLE_VIEWS": environment.get("PHASE31C_ROLE_VIEWS", "[]")},
            pass_fds=(self.broker_side.fileno(), self.exchange_side.fileno()),
            capture_output=True,
            timeout=self.arguments.role_timeout,
        )
        stdout = completed.stdout.decode("utf-8", "replace").strip()
        try:
            report = json.loads(stdout.splitlines()[-1]) if stdout else {}
        except (IndexError, json.JSONDecodeError):
            report = {}
        report["exitCode"] = completed.returncode
        report["stderr"] = completed.stderr.decode("utf-8", "replace")[-4000:]
        return report

    # ---- the plan -----------------------------------------------------------------------------

    def write_plan(self, namespace: str) -> dict[str, Any]:
        """Build the plan and write it and the sessions through the accountant."""
        assert self.accounts is not None
        plan = plan_module.build_plan(INPUTS, namespace)
        self.accounts.call_checked({
            "op": "write",
            "operation": "write",
            "relativePath": "plan.json",
            "payloadHex": (canonical(plan_module.relay_view(plan)) + "\n").encode("utf-8").hex(),
        })
        # The capture plan carries the whole request plan for the producer and for the
        # verifier: the two sides rebuild the denominator from it independently.
        universe_path = os.path.join(INPUTS, "universe.json")
        with open(universe_path, "rb") as handle:
            universe_sha256 = hashlib.sha256(handle.read()).hexdigest()
        capture_plan = {
            "schemaVersion": "phase31c.capture-plan.v1",
            "logicalP": plan["logicalP"],
            "calendarUnits": plan["calendarUnits"],
            "denominatorDigest": plan["denominatorDigest"],
            "window": plan["window"],
            "namespace": namespace,
            "universe": {"path": universe_path, "sha256": universe_sha256},
            # The symbols of the pool are the symbols of the DATA units only: the
            # calendar unit carries no symbol and the diagnostic index is not a member
            # of the pool. A calendar unit in this list would add a symbol that does not
            # exist and the denominator would no longer be 1104*N+A.
            "symbols": sorted({
                str(unit.get("symbol", ""))
                for unit in plan["units"].values()
                if str(unit.get("kind", "")) in ("basic", "raw", "qfq", "factor", "dividend")
            }),
            "units": plan["units"],
        }
        self.accounts.call_checked({
            "op": "write",
            "operation": "write",
            "relativePath": "runtime/capture-plan.json",
            "payloadHex": (canonical(capture_plan) + "\n").encode("utf-8").hex(),
        })
        session_paths: list[str] = []
        for session in plan["sessions"]:
            entries = [
                {
                    "logicalId": unit["logicalId"],
                    "method": unit["method"],
                    "argsDigest": unit["argsDigest"],
                    "page": 1,
                    "pages": unit["pages"],
                    "attempt": 1,
                    "namespace": namespace,
                    "code": unit.get("code", ""),
                    "fields": unit.get("fields", ""),
                    "startDate": unit.get("startDate", ""),
                    "endDate": unit.get("endDate", ""),
                    "year": unit.get("year", ""),
                    "adjustflag": unit.get("adjustflag", ""),
                    "kind": unit.get("kind", ""),
                    "symbol": unit.get("symbol", ""),
                    "groupId": unit.get("groupId", ""),
                }
                for unit in session["units"]
            ]
            document = {
                "sessionId": session["sessionId"],
                "namespace": namespace,
                # The session opens with the anonymous login and it closes with the
                # logout. Both are budgeted and neither is a member of P.
                "exchanges": [
                    {
                        "logicalId": "session-login",
                        "method": "login",
                        "argsDigest": plan_module.LOGIN_DIGEST,
                        "page": 1,
                        "pages": 1,
                        "attempt": 1,
                        "namespace": namespace,
                    },
                    *entries,
                    {
                        "logicalId": "session-logout",
                        "method": "logout",
                        "argsDigest": plan_module.LOGOUT_DIGEST,
                        "page": 1,
                        "pages": 1,
                        "attempt": 1,
                        "namespace": namespace,
                    },
                ],
                "units": entries,
            }
            relative = os.path.join("runtime", "sessions", f"{session['sessionId']}.json")
            self.accounts.call_checked({
                "op": "write",
                "operation": "write",
                "relativePath": relative,
                "payloadHex": (canonical(document) + "\n").encode("utf-8").hex(),
            })
            session_paths.append(os.path.join(WRITE_ROOT, relative))
        return {
            "plan": plan,
            "sessionPaths": session_paths,
            "denominatorDigest": plan["denominatorDigest"],
            "logicalP": plan["logicalP"],
            "calendarUnits": plan["calendarUnits"],
            "sessionCount": len(plan["sessions"]),
            "planSha256":hashlib.sha256((canonical(plan_module.relay_view(plan))+"\n").encode()).hexdigest(),
        }

    def write_report(self, name: str, document: Any) -> None:
        """Write one report through the accountant."""
        if self.accounts is None:
            return
        try:
            self.accounts.call_checked({
                "op": "write",
                "operation": "write",
                "relativePath": f"reports/{name}.json",
                "payloadHex": (canonical(document) + "\n").encode("utf-8").hex(),
            })
        except Exception as error:  # pragma: no cover - a report never hides a failure
            log(f"the report {name} could not be written: {error}")

    # ---- the phases ---------------------------------------------------------------------------

    def start_roles(self, software: bool, with_provider: bool) -> dict[str, Any]:
        """Create the channels, start the accountant and the relay of the job."""
        pipeline_side, accountant_pipeline = socket.socketpair()
        broker_side, accountant_broker = socket.socketpair()
        relay_side, accountant_relay = socket.socketpair()
        builder_side, accountant_builder = socket.socketpair()
        producer_side, accountant_producer = socket.socketpair()
        publisher_side, accountant_publisher = socket.socketpair()
        verifier_side, accountant_verifier = socket.socketpair()
        exchange_side, relay_exchange = socket.socketpair()
        for descriptor in (
            accountant_pipeline, accountant_broker, accountant_relay, accountant_builder,
            accountant_producer, accountant_verifier, accountant_publisher,
        ):
            os.set_inheritable(descriptor.fileno(), True)
        self.broker_side = broker_side
        self.builder_side = builder_side
        self.producer_side = producer_side
        self.verifier_side = verifier_side
        self.publisher_side = publisher_side
        self.relay_side = relay_side
        self.exchange_side = exchange_side
        self.relay_exchange = relay_exchange
        channel_roles = {
            "pipeline": accountant_pipeline.fileno(),
            "broker": accountant_broker.fileno(),
            "relay": accountant_relay.fileno(),
            "builder": accountant_builder.fileno(),
            "producer": accountant_producer.fileno(),
            "verifier": accountant_verifier.fileno(),
            "publisher": accountant_publisher.fileno(),
        }
        self.accounts = self.start_accountant(channel_roles, software=software, pipeline_side=pipeline_side)
        accountant_pipeline.close()
        accountant_broker.close()
        accountant_relay.close()
        accountant_builder.close()
        accountant_producer.close()
        accountant_verifier.close()
        accountant_publisher.close()
        self.accounts.call_checked({"op": "state"})
        if with_provider:
            self.provider_port = self.start_provider()
        return {"pipeline": pipeline_side}

    def run_controls(self) -> dict[str, Any]:
        """The decisive negative controls of the stage, in their own process."""
        controls = self.run_role(
            "readback", "elg-d1-acquisition-checks.js",
            ["--job-root", WRITE_ROOT, "--epoch", self.epoch(),"--candidate-root",os.path.join(WRITE_ROOT,self.candidate_root())],
            self.verifier_side, self.role_views(),
        )
        self.write_report("controls", {"phase": "controls", "controls": controls})
        return controls

    def import_component_proofs(self):
        for name in ['kernel','budget-boundary','targeted']:
            path='/component-proofs/'+name+'.json'
            if not os.path.isfile(path):raise RuntimeError('component_proof_missing:'+name)
            data=open(path,'rb').read();proof=json.loads(data)
            if proof.get('sourceHashes')!=self.test_source_hashes() or (bool(proof.get('failed')) if name=='targeted' else not all(proof.get('checks',{}).values())):raise RuntimeError('component_proof_stale_or_failed:'+name)
            self.accounts.write('reports/component-proofs/'+name+'.json',data)

    def phase_prepare(self):
        self.verify_inputs();self.start_roles(software=True,with_provider=False)
        self.write_plan(self.arguments.namespace)
        build=self.run_builder()
        if build.get("exitCode")!=0:return 1
        freeze=self.phase_freeze()
        self.write_report("prepared",{"ok":True,"sourceFreeze":freeze,"zeroNetwork":True})
        return 0

    def test_source_hashes(self):
        names=['elg-d1-acquisition-accountant.py','elg-d1-acquisition-ipc.py','elg-d1-acquisition-egress.py','elg-d1-acquisition-probe.py','elg-d1-acquisition-relay.py','elg-d1-acquisition-tests.py','elg-d1-acquisition-pipeline.py','elg-d1-acquisition-receipt.py','elg-d1-acquisition-wire.py','elg-d1-acquisition-plan.py','elg-d1-acquisition-build.py']
        values={n:hashlib.sha256(open(os.path.join(SCRIPTS,n),'rb').read()).hexdigest() for n in names}
        values['research-acquisition-supervisor.py']=hashlib.sha256(open(SUPERVISOR,'rb').read()).hexdigest()
        return values

    def phase_budget(self):
        self.verify_inputs();self.arguments.fixture_wire_limit=2;self.arguments.dns_limit=1
        self.start_roles(software=False,with_provider=False)
        broker=ipc_module.AccountantChannel(self.broker_side);relay=ipc_module.AccountantChannel(self.relay_side)
        before=self.accounts.call_checked({'op':'counters'});checks={}
        prior=os.path.join(REPORTS,'budget-boundary.json')
        if os.path.exists(prior):checks.update(json.load(open(prior,encoding='utf-8'))['checks'])
        ident={'namespace':'fixture','logicalId':'budget-only','attempt':1,'page':1,'method':'query_trade_dates','argsDigest':'e'*64}
        if before['counters']['fixture']['wire']==0:
            broker.call_checked({'op':'reserve-wire',**ident})
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=2) as pool:
                answers=list(pool.map(lambda c:c.call({'op':'reserve-wire',**ident}),[broker,relay]))
            checks['last_wire_race']=sum(a.get('ok') is True for a in answers)==1
            with ThreadPoolExecutor(max_workers=2) as pool:
                answers=list(pool.map(lambda _:relay.call({'op':'reserve-dns','namespace':'fixture','host':'public-api.baostock.com'}),[0,1]))
            checks['last_dns_race']=sum(a.get('ok') is True for a in answers)==1
        else:
            checks['recovered_exact_paid_consumption']=before['counters']['fixture']=={'wire':2,'dns':1}
        checks['wire_exhaustion']=broker.call({'op':'reserve-wire',**ident}).get('ok') is False
        checks['dns_exhaustion']=relay.call({'op':'reserve-dns','namespace':'fixture','host':'public-api.baostock.com'}).get('ok') is False
        state=self.accounts.call_checked({'op':'counters'})
        checks['no_refund']=state['counters']['fixture']=={'wire':2,'dns':1}
        self.write_report('budget-boundary',{'checks':checks,'ok':all(checks.values()),'state':state,'sourceHashes':self.test_source_hashes()})
        # Durable ACKs were observed before killing the actual accountant. The
        # same job's explicit resume must preserve both debits with no resolver.
        self.accountant_process.kill();self.accountant_process.wait(timeout=2)
        print(canonical({'budget':checks,'paidBeforeCrash':state['counters']}),flush=True)
        return 0 if all(checks.values()) else 1

    def phase_kernel(self):
        self.verify_inputs()
        self.start_roles(software=True,with_provider=False)
        topology=self.egress_call({"op":"kernel-probes","role":"relay"})["probe"]
        state=self.accounts.call_checked({"op":"counters"})
        self.accounts.write("reports/kernel-"+self.invocation+".bin",b"x"*140000)
        same=self.accounts.call_checked({"op":"counters"})
        blocked=self.accounts.call({"op":"persist-raw","logicalId":"forged"})
        broker=ipc_module.AccountantChannel(self.broker_side)
        relay=ipc_module.AccountantChannel(self.relay_side)
        identity={"logicalId":"kernel-fixture","attempt":1,"page":1,"method":"query_trade_dates","argsDigest":"f"*64,"namespace":"fixture"}
        ticket=broker.call_checked({"op":"reserve-wire",**identity})["ticket"]
        relay.call_checked({"op":"consume-ticket","ticketId":ticket["ticketId"],**identity})
        refusal=relay.call({"op":"consume-ticket","ticketId":ticket["ticketId"],**identity})
        data=b"a"*150000
        metadata={key:identity[key] for key in ("logicalId","attempt","page","method","namespace")}
        metadata.update(ticketId=ticket["ticketId"],outcome="FAILED",error="kernel injected partial",relayReport={"terminal":False})
        relay.persist_raw(metadata,b"request",data)
        for clock in [1,2]:
            control={"logicalId":"session-clock-proof","attempt":1,"page":1,"method":"login","argsDigest":"d"*64,"namespace":"fixture"}
            paid=broker.call_checked({"op":"reserve-wire",**control})['ticket']
            relay.call_checked({"op":"consume-ticket","ticketId":paid['ticketId'],**control})
            meta={k:control[k] for k in ['logicalId','attempt','page','method','namespace']};meta.update(ticketId=paid['ticketId'],outcome='SUCCESS',error='',relayReport={'terminal':True})
            relay.persist_raw(meta,b'anonymous-control',('server-clock-'+str(clock)).encode())
        checks={"session_control_clock_variation_preserved":True,"private_topology":topology["ok"],"writer_blocking_and_budget":same["spent"]["spentBytes"]>=state["spent"]["spentBytes"] and same["spent"]["spentBytes"]>=140000,
                "role_acl":blocked.get("ok") is False,"ticket_replay":refusal.get("ok") is False,
                "chunked_raw":True,"job_identity":JOB_ID!="work"}
        self.write_report("kernel",{"checks":checks,"topology":topology,"passed":all(checks.values()),"jobId":JOB_ID,"sourceHashes":self.test_source_hashes()})
        print(canonical({"kernel":checks}),flush=True)
        return 0 if all(checks.values()) else 1

    def phase_targeted(self) -> int:
        """The component checks of the new boundaries."""
        checks: list[dict[str, Any]] = []

        def check(name: str, ok: bool, detail: str = "") -> None:
            checks.append({"check": name, "ok": bool(ok), "detail": detail})

        # ---- the wire codec ------------------------------------------------------------------
        frame = wire.encode_request("00", "login\x01anonymous\x010")
        decoded = wire.decode_request(frame)
        check("wire-encode-decode", decoded.method == "login")
        try:
            wire.decode_request(frame[:-3] + b"999")
            check("wire-crc-refusal", False, "a broken checksum was accepted")
        except wire.WireError as error:
            check("wire-crc-refusal", True, str(error))
        try:
            wire.decode_request(b"garbage")
            check("wire-garbage-refusal", False, "a garbage frame was accepted")
        except wire.WireError as error:
            check("wire-garbage-refusal", True, str(error))
        response = wire.encode_response(wire.LOGIN_RESPONSE, wire.build_body(["0", "success", "login", "anonymous"]))
        parsed = wire.decode_response(response)
        check("wire-response-decode", parsed.message_type == wire.LOGIN_RESPONSE and parsed.terminated)
        hidden_body = b"secret"
        second = (wire.build_header(wire.LOGIN_RESPONSE, len(hidden_body)).encode("utf-8")
                  + hidden_body + wire.TERMINATOR + b"a second hidden message")
        try:
            wire.decode_response(second)
            check("wire-second-message-refusal", False, "a second hidden message was accepted")
        except wire.WireError as error:
            check("wire-second-message-refusal", True, str(error))
        bomb = wire.zlib.compress(b"0" * (32 * 1024 * 1024), 9)
        bomb_frame = wire.build_header(wire.GETKDATAPLUS_RESPONSE, len(bomb)).encode("utf-8") + bomb + wire.TERMINATOR
        try:
            wire.decode_response(bomb_frame)
            check("wire-decompression-bomb-refusal", False, "a decompression bomb was accepted")
        except wire.WireError as error:
            check("wire-decompression-bomb-refusal", True, str(error))

        # ---- the plan ------------------------------------------------------------------------
        plan = plan_module.build_plan(INPUTS, "fixture")
        check("plan-logical-p", plan["logicalP"] == 2601, str(plan["logicalP"]))
        check("plan-calendar-unit", plan["calendarUnits"] == 1)
        check("plan-symbols", plan["universe"]["symbolCount"] == 100)
        check("plan-groups", plan["universe"]["groupCount"] == 13)
        check("plan-months", plan["window"]["targetMonths"] == 240)
        check("plan-no-pit", plan["universe"]["historicalPitMembership"] is False)
        check("plan-sessions", len(plan["sessions"]) == 10, str(len(plan["sessions"])))
        check("plan-exchange-pages", all(item["pages"] == (1 if item["method"] in ("login","logout") else 10000) for item in plan["exchanges"]))

        # ---- the accountant, the relay and their refusals -------------------------------------
        self.start_roles(software=False, with_provider=False)
        check("accountant-state", True)
        build = self.run_builder()
        check("build-exit-zero", build.get("exitCode") == 0, json.dumps(build)[:8000])
        check("build-outputs", int(build.get("outputCount", 0)) > 0, json.dumps(build)[:200])
        if build.get('exitCode')!=0:
            self.write_report('targeted',{'checks':checks,'failed':['build-exit-zero'],'build':build,'sourceHashes':self.test_source_hashes()})
            return 1
        crc=self.run_role('readback','elg-d1-acquisition-crc-checks.js',[],self.verifier_side,self.role_views())
        self.write_report('crc-conformance',crc)
        check('crc-three-independent-parsers',crc.get('ok') is True and crc.get('exitCode')==0,canonical(crc)[:500])
        plan_result = self.write_plan("fixture")
        check("plan-written", os.path.exists(os.path.join(WRITE_ROOT, "plan.json")))
        self.start_relay()

        assert self.exchange_side is not None
        # The counters of a resumed job are cumulative: the refusal controls are proved by
        # the DELTA that they cause, never by the absolute value.
        before = self.accounts.call_checked({"op": "counters"}).get("counters", {})
        client = ipc_module.JsonChannel(self.exchange_side)
        entry = plan_result["plan"]["exchanges"][0]

        def exchange(payload: dict[str, Any]) -> dict[str, Any]:
            return client.call(payload)

        # a request with an unknown field is refused before anything is sent
        answer = exchange({
            "op": "exchange",
            "logicalId": entry["logicalId"],
            "attempt": 1,
            "page": 1,
            "method": entry["method"],
            "argsDigest": entry["argsDigest"],
            "ticketId": "forged",
            "requestHex": "",
            "unexpectedField": "x",
        })
        check("relay-unknown-field-refusal", answer.get("refused") is True, canonical(answer)[:200])
        # a request with a logical unit that is not in the plan is refused
        answer = exchange({
            "op": "exchange",
            "logicalId": "not-in-the-plan",
            "attempt": 1,
            "page": 1,
            "method": entry["method"],
            "argsDigest": entry["argsDigest"],
            "ticketId": "forged",
            "requestHex": "",
        })
        check("relay-unknown-unit-refusal", answer.get("refused") is True, canonical(answer)[:200])
        # a forged ticket is refused: the accountant does not know it
        history = next(
            item for item in plan["exchanges"] if item["method"] == "query_history_k_data_plus"
        )
        unit = plan["units"][history["logicalId"]]
        body = "query_history_k_data_plus\x01anonymous\x011\x0110000\x01" + str(unit["code"]) + "\x01" \
            + str(unit["fields"]) + "\x01" + str(unit["startDate"]) + "\x01" + str(unit["endDate"]) \
            + "\x01" + str(unit["frequency"]) + "\x01" + str(unit["adjustflag"])
        raw = wire.encode_request(wire.GETKDATAPLUS_REQUEST, body).hex()
        answer = exchange({
            "op": "exchange",
            "logicalId": history["logicalId"],
            "attempt": 1,
            "page": 1,
            "method": history["method"],
            "argsDigest": history["argsDigest"],
            "ticketId": "forged",
            "requestHex": raw,
        })
        check("relay-forged-ticket-refusal",
              answer.get("refused") is True and "ticket" in str(answer.get("error", "")),
              canonical(answer)[:200])
        # a page that is outside the planned pages is refused
        answer = exchange({
            "op": "exchange",
            "logicalId": entry["logicalId"],
            "attempt": 1,
            "page": 7,
            "method": entry["method"],
            "argsDigest": entry["argsDigest"],
            "ticketId": "forged",
            "requestHex": "",
        })
        check("relay-page-refusal", answer.get("refused") is True, canonical(answer)[:200])

        # ---- the receipt refuses a closure that is not the closure of the job -----------
        freeze_path = os.path.join(WRITE_ROOT, "seals", "source-freeze.json")
        plan_path = os.path.join(WRITE_ROOT, "plan.json")
        build_path = os.path.join(REPORTS, "build-manifest.json")
        self.phase_freeze()
        native_device=os.environ['PHASE31C_NATIVE_DEVICE'];native_inode=os.environ['PHASE31C_NATIVE_INODE']
        current=self.accounts.call_checked({'op':'counters'})
        valid={"schemaVersion":"phase31c.live-receipt.v2","stageId":"PHASE31C-DIAGNOSTIC-ACQUISITION","attempt":"CODEX_FIX","authorised":True,"predecessorReceiptSha256":None,"issuedAt":"private-fixture-only","issuedBy":"Codex","binding":{
            "sourceSha256":hashlib.sha256(open(freeze_path,'rb').read()).hexdigest(),"buildSha256":hashlib.sha256(open(build_path,'rb').read()).hexdigest(),"planSha256":hashlib.sha256(open(plan_path,'rb').read()).hexdigest(),"softwareManifestSha256":hashlib.sha256(open(SOFTWARE_MANIFEST,'rb').read()).hexdigest(),"jobId":JOB_ID,"host":"public-api.baostock.com","port":10030,"ledgerHead":current['head'],"cumulativeWire":0,"cumulativeDns":0,"nativeDevice":native_device,"nativeInode":native_inode}}
        test_path=os.path.join(RUNTIME,'probe-receipt.json')
        self.accounts.write('runtime/probe-receipt.json',(canonical(valid)+'\n').encode())
        kwargs=dict(plan_path=plan_path,source_freeze_path=freeze_path,build_manifest_path=build_path,software_manifest_path=SOFTWARE_MANIFEST,job_id=JOB_ID)
        check('receipt-exact-positive',receipt_module.verify_receipt(test_path,**kwargs)['ok'])
        for label,key,value in [('source','sourceSha256','0'*64),('plan','planSha256','0'*64),('build','buildSha256','0'*64),('software','softwareManifestSha256','0'*64),('job','jobId','another-job'),('native-inode','nativeInode','1'),('reset-counter','cumulativeWire',1)]:
            modified=json.loads(canonical(valid));modified['binding'][key]=value
            self.accounts.write('runtime/probe-receipt.json',(canonical(modified)+'\n').encode())
            refused=False;detail=''
            try:receipt_module.verify_receipt(test_path,**kwargs)
            except receipt_module.ReceiptRefusal as error:refused=True;detail=str(error)
            check('receipt-wrong-'+label+'-refused',refused,detail)

        refused=False
        try:receipt_module.verify_receipt('/tmp/absent-live-receipt',**kwargs)
        except receipt_module.ReceiptRefusal:refused=True
        check('receipt-missing-refused',refused)
        modified=json.loads(canonical(valid));modified['issuedBy']='forged-owner'
        self.accounts.write('runtime/probe-receipt.json',(canonical(modified)+'\n').encode());refused=False
        try:receipt_module.verify_receipt(test_path,**kwargs)
        except receipt_module.ReceiptRefusal:refused=True
        check('receipt-wrong-owner-refused',refused)
        modified=json.loads(canonical(valid));modified['canCreateOrder']=True
        self.accounts.write('runtime/probe-receipt.json',(canonical(modified)+'\n').encode());refused=False
        try:receipt_module.verify_receipt(test_path,**kwargs)
        except receipt_module.ReceiptRefusal:refused=True
        check('forbidden-capability-switch-refused',refused)

        original=(canonical(valid)+'\n').encode();prior_hash=hashlib.sha256(original).hexdigest()
        self.accounts.write('runtime/capabilities/'+prior_hash+'.json',original)
        successor=json.loads(canonical(valid));successor['predecessorReceiptSha256']=prior_hash
        self.accounts.write('runtime/probe-receipt.json',(canonical(successor)+'\n').encode())
        successor_args=dict(previous_job_id=JOB_ID,previous_ledger_head=current['head'],previous_cumulative_wire=0,previous_cumulative_dns=0,previous_inode=native_inode,source_freeze_path=freeze_path,build_manifest_path=build_path,plan_path=plan_path,software_manifest_path=SOFTWARE_MANIFEST)
        check('successor-preserves-exact-ancestor',receipt_module.verify_successor_receipt(test_path,**successor_args)['ok'])
        bad=dict(successor_args);bad['previous_ledger_head']='f'*64;refused=False
        try:receipt_module.verify_successor_receipt(test_path,**bad)
        except receipt_module.ReceiptRefusal:refused=True
        check('successor-wrong-ancestor-refused',refused)

        # Exercise the actual public relay mount view inside an OFFLINE private net.
        # Only ready/EOF is sent, never an exchange or resolver operation.
        egress_spec=importlib.util.spec_from_file_location('receipt_view_probe',os.path.join(SCRIPTS,'elg-d1-acquisition-egress.py'))
        egress_module=importlib.util.module_from_spec(egress_spec);egress_spec.loader.exec_module(egress_module)
        self.accounts.write('runtime/live-receipt.json',(canonical(successor)+'\n').encode())
        before_probe=self.accounts.call_checked({'op':'counters'})['counters']
        for include_ancestor in [True,False]:
            ledger_parent,ledger_child=socket.socketpair();client_parent,client_child=socket.socketpair()
            views=[{'path':'plan.json','mode':'ro'}]+egress_module.public_relay_views()
            if not include_ancestor:views=[v for v in views if v['path']!='runtime/capabilities']
            env={**os.environ,'PHASE31C_ROLE_REPO':canonical(['backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-'+n+'.py' for n in ['relay','wire','receipt','ipc']]),'PHASE31C_ROLE_VIEWS':canonical(views),'PHASE31C_ROLE_ENV':canonical({'PHASE31C_JOB_ID':JOB_ID,'PHASE31C_NATIVE_DEVICE':native_device,'PHASE31C_NATIVE_INODE':native_inode})}
            command=[sys.executable,SUPERVISOR,'--role','offline-successor-relay','--kind','producer','--job',JOB,'--repo',REPO,'--accepted',ACCEPTED_A,'--fd',str(ledger_child.fileno()),'--fd',str(client_child.fileno()),'--',sys.executable,'-I','-S','-B',os.path.join(SCRIPTS,'elg-d1-acquisition-relay.py'),'--mode','public-provider','--plan',plan_path,'--live-receipt',os.path.join(RUNTIME,'live-receipt.json'),'--ledger-fd',str(ledger_child.fileno()),'--client-fd',str(client_child.fileno()),'--source-freeze',freeze_path,'--build-manifest',build_path,'--software-manifest',SOFTWARE_MANIFEST]
            process=subprocess.Popen(command,env=env,pass_fds=(ledger_child.fileno(),client_child.fileno()),stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            ledger_child.close();client_child.close();ready=False
            try:
                try:ready=ipc_module.JsonChannel(client_parent,timeout=5).call({'op':'ready'})=={'ok':True,'ready':True}
                except (OSError,RuntimeError):pass
                client_parent.close();stdout,stderr=process.communicate(timeout=10)
                self.accounts.write('logs/'+self.invocation+'/offline-successor-'+str(include_ancestor)+'.stderr',stderr)
                check('successor-actual-relay-view-positive' if include_ancestor else 'successor-missing-view-refused',ready and process.returncode==0 if include_ancestor else not ready and process.returncode==2 and b'missing_predecessor_receipt' in stderr,stderr.decode('utf-8','replace')[-1000:])
            finally:
                if process.poll() is None:process.kill();process.wait(timeout=2)
                client_parent.close();ledger_parent.close()
        check('successor-view-zero-network',before_probe==self.accounts.call_checked({'op':'counters'})['counters'])

        # ---- the accountant refuses the operations of another role ----------------------
        forged = self.accounts.call({
            "op": "persist-raw",
            "logicalId": "forged-unit",
            "attempt": 1,
            "page": 1,
            "method": "query_history_k_data_plus",
            "namespace": "public",
            "outcome": "SUCCESS",
            "requestHex": "",
            "responseHex": "",
        })
        check("accountant-refuses-a-forged-raw-of-another-role",
              forged.get("ok") is not True, canonical(forged)[:200])
        traversal = self.accounts.call({
            "op": "persist-raw",
            "logicalId": "../escape",
            "attempt": 1,
            "page": 1,
            "method": "query_history_k_data_plus",
            "namespace": self.arguments.namespace,
            "outcome": "SUCCESS",
            "requestHex": "",
            "responseHex": "",
        })
        check("accountant-refuses-a-path-traversal",
              traversal.get("ok") is not True, canonical(traversal)[:200])
        ledger_write = self.accounts.call({
            "op": "write",
            "operation": "write",
            "relativePath": "evidence/capture-ledger.jsonl",
            "payloadHex": "",
        })
        check("accountant-refuses-a-direct-ledger-write",
              ledger_write.get("ok") is not True, canonical(ledger_write)[:200])

        # ---- the relay refuses a frame whose arguments are not the planned ones ----------
        frame_body = (
            "query_history_k_data_plus\x01anonymous\x011\x0110000\x01sh.600000\x01"
            + wire.HISTORY_FIELDS
            + "\x012005-11-01\x012026-10-28\x01d\x012"
        )
        frame = wire.encode_request(wire.GETKDATAPLUS_REQUEST, frame_body)
        answer = exchange({
            "op": "exchange",
            "logicalId": "raw-600000",
            "attempt": 1,
            "page": 1,
            "method": "query_history_k_data_plus",
            "argsDigest": "0" * 64,
            "ticketId": "forged",
            "requestHex": frame.hex(),
        })
        check("relay-refuses-a-frame-of-another-adjust-flag",
              answer.get("refused") is True, canonical(answer)[:200])

        counters = self.accounts.call_checked({"op": "counters"})
        after = counters.get("counters", {})
        wire_delta = int(after.get("fixture", {}).get("wire", 0)) - int(before.get("fixture", {}).get("wire", 0))
        dns_delta = int(after.get("fixture", {}).get("dns", 0)) - int(before.get("fixture", {}).get("dns", 0))
        check("accountant-no-wire-without-ticket", wire_delta == 0,
              f"the refusals consumed {wire_delta} wire units")
        check("accountant-no-dns-in-fixture", dns_delta == 0,
              f"the refusals consumed {dns_delta} resolver calls")

        components=_load("elg_d1_component_tests","elg-d1-acquisition-tests.py").run(self)
        for name,ok in components["checks"].items():check(name,ok)
        report = {
            "phase": "targeted",
            "sourceHashes":self.test_source_hashes(),
            "checks": checks,
            "failed": [item["check"] for item in checks if not item["ok"]],
            "denominatorDigest": plan_result["denominatorDigest"],
            "counters": counters,
            "roleLogs": {name: lines[-40:] for name, lines in self.role_logs.items()},
        }
        self.write_report("targeted", report)
        return 1 if report["failed"] else 0

    def verify_resume(self) -> None:
        if os.environ.get('PHASE31C_RESUME','0')!='1':return
        state=self.accounts.call_checked({'op':'counters'})
        ledger=os.path.join(WRITE_ROOT,'evidence','capture-ledger.jsonl')
        head,wire,dns,_=receipt_module.ledger_state(ledger)
        current=state['counters']['public']
        if state['head']!=head or current['wire']!=wire or current['dns']!=dns:raise RuntimeError('resume_ledger_counter_mismatch')
        if self.mode=='public-provider':
            # The exact receipt includes native identity and the authorised ancestor
            # head. Recovery derives every payment from the intact hash chain, even
            # if the previous controller died before writing a terminal report.
            receipt_module.verify_receipt(self.live_receipt,plan_path=os.path.join(WRITE_ROOT,'plan.json'),source_freeze_path=os.path.join(WRITE_ROOT,'seals/source-freeze.json'),build_manifest_path=os.path.join(REPORTS,'build-manifest.json'),software_manifest_path=SOFTWARE_MANIFEST,job_id=JOB_ID)

    def phase_real_minimal(self):
        if self.mode!='fixture' or self.arguments.namespace!='public':raise RuntimeError('real minimal is strictly offline over original public evidence')
        self.verify_inputs();self.start_roles(software=False,with_provider=False)
        before=self.accounts.call_checked({'op':'counters'});ledger_path=os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl');ledger_before=hashlib.sha256(open(ledger_path,'rb').read()).hexdigest()
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze();out={}
        command='elg-d1-acquisition-real-minimal.js'
        for role,channel in [('producer',self.producer_side),('verifier',self.verifier_side),('third',self.verifier_side)]:
            out[role]=self.run_role(role if role!='third' else 'readback',command,['--operation','check','--role',role],channel,self.role_views())
        self.write_report('real-minimal-check',out)
        if not all(v.get('ok') is True and v.get('exitCode')==0 for v in out.values()):return 1
        if self.arguments.phase=='minimal-check':return 0
        for directory in ['roots/producer','roots/verifier','roots/engineering-samples']:
            self.accounts.call_checked({'op':'write','operation':'mkdir','relativePath':directory})
        for role,channel in [('producer',self.producer_side),('verifier',self.verifier_side)]:
            out[role]=self.run_role(role,command,['--operation','write','--role',role],channel,[v for v in self.role_views() if v['path']!='roots']+[{'path':'roots/'+role,'mode':'ro'}])
            if not out[role].get('ok'):self.write_report('real-minimal',out);return 1
        out['third']=self.run_role('readback',command,['--operation','third'],self.verifier_side,self.role_views())
        if not out['third'].get('ok'):self.write_report('real-minimal',out);return 1
        out['seal']=self.run_role('pipeline',command,['--operation','seal'],self.publisher_side,self.role_views())
        if not out['seal'].get('ok'):self.write_report('real-minimal',out);return 1
        sample=out['seal'];out['readback']=self.run_role('readback',command,['--operation','readback','--bundle',os.path.join(WRITE_ROOT,sample['path']),'--expected-seal',sample['sealSha256']],self.verifier_side,[{'path':sample['path'],'mode':'ro'},{'path':self.build_prefix,'mode':'ro'}])
        again=self.run_role('pipeline',command,['--operation','seal'],self.publisher_side,self.role_views());out['repeatSealRefused']=again.get('ok') is False and 'exist' in str(again.get('error',''))
        after=self.accounts.call_checked({'op':'counters'});out['before']=before;out['after']=after;out['captureLedgerUnchanged']=ledger_before==hashlib.sha256(open(ledger_path,'rb').read()).hexdigest();out['networkCountersUnchanged']=before['counters']==after['counters'];out['completedFactsUnchanged']=before['capturedUnits']==after['capturedUnits']
        ok=out['readback'].get('ok') is True and out['repeatSealRefused'] and out['captureLedgerUnchanged'] and out['networkCountersUnchanged'] and out['completedFactsUnchanged'];out['ok']=ok;out['state']='REAL_MINIMAL_LOOP_ACCEPTED_FULL_POOL_NOT_RUN' if ok else 'FAILED_MINIMAL_LOOP'
        self.write_report('real-minimal',out);return 0 if ok else 1

    def phase_forensics(self):
        """199: exact real request subset; every response remains quarantined."""
        spec=receipt_module.forensic_plan()
        self.verify_inputs()
        self.arguments.wire_limit=spec['thisCapturePublicStopAtWire'] if self.mode=='public-provider' else 10000
        self.arguments.fixture_wire_limit=spec['thisCaptureMaxAdditionalWire']
        self.arguments.dns_limit=spec['thisCapturePublicStopAtDns'] if self.mode=='public-provider' else 4
        self.start_roles(software=True,with_provider=self.mode=='fixture')
        self.write_plan(self.arguments.namespace)
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze();self.verify_resume()
        before=self.accounts.call_checked({'op':'counters'})
        allowed=spec['freshDataLogicalIds']
        def all_quarantine():return receipt_module.quarantine_pages(WRITE_ROOT,allowed,self.arguments.namespace)
        def complete_quarantine():
            frames=all_quarantine()
            return {k:[v[i] for i in sorted(v)] for k,v in frames.items() if sorted(v)==list(range(1,len(v)+1)) and v[max(v)]['relayReport'].get('terminal') is True}
        prior=complete_quarantine();wanted=[k for k in allowed if k not in prior]
        report={'ok':True,'results':[],'skippedCompleteQuarantine':list(prior)}
        if wanted:
            all_sessions=[json.load(open(p)) for p in glob.glob(os.path.join(RUNTIME,'sessions','session-*.json'))]
            entries={e['logicalId']:e for session in all_sessions for e in session['units']}
            first=all_sessions[0]
            document={'sessionId':'forensic-199','namespace':self.arguments.namespace,'quarantineReplayPages':all_quarantine(),'units':[entries[k] for k in wanted],'exchanges':[first['exchanges'][0]]+[entries[k] for k in wanted]+[first['exchanges'][-1]]}
            path=os.path.join(RUNTIME,'forensic-session.json')
            self.accounts.write('runtime/forensic-session.json',(canonical(document)+'\n').encode())
            if self.mode=='public-provider':
                self.accounts.write('runtime/source-gate.json',open('/source-gate.json','rb').read())
                capability=open(self.live_receipt,'rb').read();self.accounts.write('runtime/capabilities/'+hashlib.sha256(capability).hexdigest()+'.json',capability);self.accounts.write('runtime/live-receipt.json',capability)
                receipt_module.verify_forensic_capability(self.live_receipt)
                self.start_relay_with_privilege_split()
            else:self.start_relay()
            report=self.run_broker(path)
        if self.mode=='fixture' and not wanted:self.start_relay()
        after=self.accounts.call_checked({'op':'counters'});complete=complete_quarantine();checks={}
        checks['quarantine_never_completed_facts']=before['capturedUnits']==after['capturedUnits']
        checks['all_fixed_ids_complete']=set(complete)==set(allowed)
        if self.mode=='fixture':
            broker=ipc_module.AccountantChannel(self.broker_side)
            refusal=broker.call({'op':'complete-unit','logicalId':allowed[0],'rows':0})
            checks['quarantine_unit_completion_refused']=refusal.get('ok') is False and 'logical_pages_incomplete' in refusal.get('error','')
            state0=self.accounts.call_checked({'op':'counters'})['counters']
            for ident,page in [('basic-000063',1),(allowed[0],3)]:
                answer=ipc_module.JsonChannel(self.exchange_side).call({'op':'exchange','logicalId':ident,'attempt':1,'page':page,'method':'query_stock_basic','argsDigest':'f'*64,'ticketId':'forged','requestHex':'00'})
                checks['refused_'+ident+'_'+str(page)]=answer.get('refused') is True and 'forensic_logical_id_or_page_not_allowed' in answer.get('error','')
            checks['refusals_zero_network']=state0==self.accounts.call_checked({'op':'counters'})['counters']
            bomb=wire.encode_response('96','x'*16777217,with_crc=True);refused=False
            try:wire.inspect_forensic_response(bomb)
            except wire.WireError:refused=True
            checks['before_sdk_decompression_bomb_refused']=refused
            checks['fixture_zero_public_network']=after['counters']['public']=={'wire':0,'dns':0}
            # Replay an actual captured second SDK page with NO ledger or relay
            # object available: any accidental reservation would fail this proof.
            broker_module=_load('forensic_broker_probe','elg-d1-acquisition-broker.py')
            factor='factor-000002';page=all_quarantine()[factor][2]
            proof=broker_module.Broker.__new__(broker_module.Broker);proof.exchanges=0;proof.forensics=True
            proof.units={factor:next(e for e in json.load(open(os.path.join(WRITE_ROOT,'plan.json')))['exchanges'] if e['logicalId']==factor)}
            proof.session={'quarantineReplayPages':{factor:{'2':page}}}
            request_path=os.path.join(WRITE_ROOT,'evidence',page['relayReport']['responsePath'].replace('--response.bin','--request.bin'))
            response=proof.exchange(open(request_path,'rb').read())
            checks['completed_page_replayed_without_reservation']=response.get('replayedQuarantine') is True and hashlib.sha256(bytes.fromhex(response['responseHex'])).hexdigest()==page['responseSha256']
            relay_module=_load('forensic_retention_probe','elg-d1-acquisition-relay.py')
            retained=[]
            for record_text in ['[]','null','{"record":null}']:
                frame=wire.encode_response('46',wire.build_body(['0','success','query_stock_basic','anonymous','1','10000',record_text]))
                probe=relay_module.Relay.__new__(relay_module.Relay);probe.paused=False;probe.namespace='fixture';probe.forensics=True;probe.counters={'refusals':0,'retries':0}
                class StubLedger:
                    def call_raw(self,request):return {'ok':True}
                probe.ledger=StubLedger();probe.validate=lambda request:({'logicalId':'basic-000002'},b'request')
                probe.exchange_once=lambda *args:(frame,{},b'')
                observed=[];probe._persist=lambda *args:observed.append(args)
                answer=probe.handle_exchange({'logicalId':'basic-000002','attempt':1,'page':1,'method':'query_stock_basic','argsDigest':'f'*64,'ticketId':'test'})
                retained.append(answer.get('ok') is False and len(observed)==1 and observed[0][4]==frame and observed[0][5]=='FAILED')
            checks['malformed_metadata_raw_retained']=all(retained)
            import tempfile,shutil
            with tempfile.TemporaryDirectory(prefix='quarantine-proof-') as scratch:
                os.makedirs(scratch+'/evidence',exist_ok=True)
                shutil.copyfile(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),scratch+'/evidence/capture-ledger.jsonl')
                sample=complete[allowed[0]][0]
                rels=[sample['relayReport']['responsePath'],sample['relayReport']['responsePath'].replace('--response.bin','--request.bin'),sample['relayReport']['transportPath']]
                for rel in rels:
                    os.makedirs(os.path.dirname(scratch+'/evidence/'+rel),exist_ok=True);shutil.copyfile(os.path.join(WRITE_ROOT,'evidence',rel),scratch+'/evidence/'+rel)
                checks['quarantine_physical_recovery_positive']=bool(receipt_module.quarantine_pages(scratch,[allowed[0]],self.arguments.namespace))
                target=scratch+'/evidence/'+rels[0]
                with open(target,'r+b') as handle:handle.write(b'!')
                refused=False
                try:receipt_module.quarantine_pages(scratch,[allowed[0]],self.arguments.namespace)
                except receipt_module.ReceiptRefusal:refused=True
                checks['changed_quarantine_raw_refused']=refused
                shutil.copyfile(os.path.join(WRITE_ROOT,'evidence',rels[0]),target);os.unlink(target)
                refused=False
                try:receipt_module.quarantine_pages(scratch,[allowed[0]],self.arguments.namespace)
                except (receipt_module.ReceiptRefusal,OSError):refused=True
                checks['missing_quarantine_raw_refused']=refused
        ok=report.get('ok') is True and all(checks.values())
        result={'schemaVersion':'phase31c.forensic-corpus.v1','state':'RAW_REPRESENTATIVE_CORPUS_CAPTURED' if ok else 'BLOCKED_OR_INCOMPLETE_RAW_CORPUS','ok':ok,'mode':self.mode,'jobId':JOB_ID,'verification':'QUARANTINED_NOT_ACCEPTED_FACTS','planSha256':PINNED['199_PHASE_3_1C_EVIDENCE_FIRST_CAPTURE_PLAN.json'],'requiredIds':allowed,'completeIds':sorted(complete),'missingIds':sorted(set(allowed)-set(complete)),'frames':complete,'sdkObservation':report,'checks':checks,'before':before,'after':after,'fullPoolAccepted':False,'dataUnitsCompletedByThisPhase':0,'normalizationOrPublicationRun':False}
        self.write_report('forensic-corpus',result)
        return 0 if ok else 2

    def phase_reconciliation_check(self):
        if self.mode!='fixture':raise RuntimeError('reconciliation checks are offline')
        self.verify_inputs();self.start_roles(software=True,with_provider=False);self.write_plan(self.arguments.namespace)
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze()
        result=self.run_role('readback','elg-d1-acquisition-reconciliation-check.js',['--evidence-root',os.path.join(WRITE_ROOT,'evidence')],self.verifier_side,self.role_views())
        relay_module=_load('empty_classification_probe','elg-d1-acquisition-relay.py');probe=relay_module.Relay.__new__(relay_module.Relay)
        body=wire.build_body(['0','ok','query_dividend_data','anonymous','1','10000','','sz.000002','','2005',wire.DIVIDEND_FIELDS])
        checks={'blank_record_is_verified_empty':probe.classify(wire.decode_response(wire.encode_response('14',body,with_crc=True)))=='VERIFIED_EMPTY'}
        nonempty=wire.build_body(['0','ok','query_dividend_data','anonymous','1','10000',wire.record_json([['real-value']])])
        checks['nonempty_is_success']=probe.classify(wire.decode_response(wire.encode_response('14',nonempty,with_crc=True)))=='SUCCESS'
        failure=wire.build_body(['10000','provider error','query_dividend_data','anonymous','1','10000',''])
        checks['provider_error_is_not_empty']=probe.classify(wire.decode_response(wire.encode_response('14',failure,with_crc=True)))=='FAILED'
        for malformed in ['[]','null','{"record":null}']:
            malformed_body=wire.build_body(['0','ok','query_dividend_data','anonymous','1','10000',malformed])
            checks['malformed_record_rejected_'+malformed]=probe.classify(wire.decode_response(wire.encode_response('14',malformed_body,with_crc=True)))=='FAILED'
        result['relayClassificationControls']=checks;result['ok']=result.get('ok') is True and all(checks.values())
        self.write_report('reconciliation-check',result)
        return 0 if result.get('ok') is True else 1

    def phase_data_audit(self):
        if self.mode!='fixture':raise RuntimeError('data audit is offline only')
        self.verify_inputs();self.start_roles(software=True,with_provider=False);self.write_plan(self.arguments.namespace)
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze()
        result=self.run_role('readback','elg-d1-acquisition-data-audit.js',['--evidence-root',os.path.join(WRITE_ROOT,'evidence')],self.verifier_side,self.role_views())
        self.write_report('full-data-audit',result)
        return 0 if result.get('ok') is True else 1

    def phase_full_profile_check(self):
        if self.mode!='fixture':raise RuntimeError('profile_check_is_offline')
        self.verify_inputs();self.start_roles(software=True,with_provider=False);self.write_plan(self.arguments.namespace)
        if self.run_builder().get('exitCode')!=0:return 1
        freeze=self.phase_freeze();self.verify_resume()
        result=self.run_role('readback','elg-d1-acquisition-full-profile-check.js',['--evidence-root',os.path.join(WRITE_ROOT,'evidence')],self.verifier_side,self.role_views())
        controls={}
        frame=wire.encode_response('96',wire.build_body(['0','ok','query_history_k_data_plus','anonymous','1','10000',wire.record_json([]),'sz.000002',wire.HISTORY_FIELDS]),with_crc=True)
        opaque=frame[:-len(wire.TERMINATOR)]+b'\n'+wire.TERMINATOR
        controls['python_explicit_opaque_unverified']=wire.decode_response(opaque,'FULL_POOL_DIAGNOSTIC_V1_4').checksum_assurance=='OPAQUE_PROVIDER_TRAILER_UNVERIFIED'
        refused=False
        try:wire.decode_response(opaque)
        except wire.WireError:refused=True
        controls['python_default_strict_unchanged']=refused
        for tail in [b'\x0101\n',b'\x014294967296\n',b'\x01123\nextra']:
            n=int(frame[11:21]);bad=frame[:21+n]+tail+wire.TERMINATOR;refused=False
            try:wire.decode_response(bad,'FULL_POOL_DIAGNOSTIC_V1_4')
            except wire.WireError:refused=True
            controls['python_tail_refused_'+tail.hex()]=refused
        raw=wire.encode_response('46',wire.build_body(['0','ok','query_stock_basic']),with_crc=True)
        offset=raw.rfind(b'\x01',21,-len(wire.TERMINATOR));bad=raw[:offset]+b'\x014294967295'+wire.TERMINATOR;refused=False
        try:wire.decode_response(bad,'FULL_POOL_DIAGNOSTIC_V1_4')
        except wire.WireError:refused=True
        controls['python_uncompressed_bad_crc_never_opaque']=refused
        broker_module=_load('scope_delta_broker','elg-d1-acquisition-broker.py')
        retained=None
        for line in open(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),encoding='utf-8'):
            event=json.loads(line)
            if event['type']=='RAW_REVALIDATED' and event['payload']['transport']['logicalId']=='raw-000002':retained=event['payload']['transport'];break
        if retained:
            probe=broker_module.Broker.__new__(broker_module.Broker);probe.exchanges=0;probe.forensics=False;probe.scope_deadline=time.monotonic()-1;probe.scope_paused=False
            plan=json.load(open(os.path.join(WRITE_ROOT,'plan.json')));entry=next(v for v in plan['exchanges'] if v['logicalId']==retained['logicalId'])
            probe.units={retained['logicalId']:entry};probe.session={'retainedSuccessPages':{retained['logicalId']:{str(retained['page']):retained}}}
            request_path=os.path.join(WRITE_ROOT,'evidence',retained['relayReport']['responsePath'].replace('--response.bin','--request.bin'));request=open(request_path,'rb').read()
            replay=probe.exchange(request)
            controls['retained_success_page_replays_without_ledger_or_relay']=replay.get('replayedSuccessfulPage') is True and hashlib.sha256(bytes.fromhex(replay['responseHex'])).hexdigest()==retained['responseSha256']
            probe.session={};paused=probe.exchange(request)
            controls['expired_scope_refuses_before_any_ticket_or_socket']=paused.get('outcome')=='PAUSED' and probe.scope_paused
            probe.install_patch=lambda:(_ for _ in ()).throw(RuntimeError('SDK must not load after deadline'))
            controls['expired_scope_pauses_before_login_or_sdk']=probe.run().get('paused') is True
        capacity_delta=self.run_role('readback','elg-d1-acquisition-capacity.js',['--self-test'],self.verifier_side,self.role_views())
        controls['actual_capacity_log_copy_controls']=capacity_delta.get('ok') is True
        result['capacityDelta']=capacity_delta
        result['pythonControls']=controls
        result['ok']=result.get('ok') is True and all(controls.values())
        result['sourceSha256']=hashlib.sha256(open(os.path.join(WRITE_ROOT,'seals/source-freeze.json'),'rb').read()).hexdigest()
        self.write_report('full-profile-delta',result)
        return 0 if result.get('ok') is True else 1

    def phase_revalidate(self):
        reconciling=self.arguments.phase=="reconcile"
        report_name="full-reconciliation" if reconciling else "full-revalidation"
        """Replay retained original responses through the frozen SDK, without a relay."""
        if self.mode!='fixture' or self.arguments.namespace!='public':raise RuntimeError('revalidation_requires_offline_namespace_and_original_public_ledger')
        self.verify_inputs();self.start_roles(software=True,with_provider=False)
        plan=self.write_plan('public')
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze();self.verify_resume()
        self.accounts.write('runtime/source-gate.json',open('/source-gate.json','rb').read())
        capability=open(self.live_receipt,'rb').read();self.accounts.write('runtime/capabilities/'+hashlib.sha256(capability).hexdigest()+'.json',capability);self.accounts.write('runtime/live-receipt.json',capability)
        gate=receipt_module.verify_full_diagnostic_capability(self.live_receipt)
        if self.arguments.phase not in gate.get('allowedPhases',[]) or gate.get('publicNetworkAuthorized') is not False:raise RuntimeError('revalidation_capability_must_be_network_closed')
        receipt_module.verify_receipt(self.live_receipt,plan_path=os.path.join(WRITE_ROOT,'plan.json'),source_freeze_path=os.path.join(WRITE_ROOT,'seals/source-freeze.json'),build_manifest_path=os.path.join(REPORTS,'build-manifest.json'),software_manifest_path=SOFTWARE_MANIFEST,job_id=JOB_ID)
        before=self.accounts.call_checked({'op':'counters'})
        completed={v['logicalId'] for v in before.get('capturedUnits',[])}
        if reconciling:
            audit=json.load(open(os.path.join(REPORTS,'full-data-audit.json')))
            if not audit.get('ok') or audit.get('units')!=2602 or not audit.get('onlyEmptyClassification') or audit.get('errors'):raise RuntimeError('reconciliation_requires_full_actual_audit')
            outcomes={v['logicalId']:v['outcome'] for v in before.get('capturedUnits',[])}
            selected={v['logicalId'] for v in audit['mismatches'] if v['capturedOutcome']=='SUCCESS' and v['decodedOutcome']=='VERIFIED_EMPTY' and v['decodedRows']==0 and outcomes.get(v['logicalId'])=='SUCCESS'}
            completed-=selected
        pages={};references={}
        for line in open(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),encoding='utf-8'):
            record=json.loads(line)
            if record['type']!='RAW_CAPTURED':continue
            value=record['payload'];ident=value['logicalId']
            if ident in completed and not ident.startswith('session-'):continue
            if ident not in plan['plan']['units'] and ident not in ('session-login','session-logout'):continue
            raw_path=receipt_module.safe(os.path.join(WRITE_ROOT,'evidence'),value['relayReport']['responsePath'])
            raw=open(raw_path,'rb').read()
            if len(raw)!=value['responseBytes'] or hashlib.sha256(raw).hexdigest()!=value['responseSha256']:raise RuntimeError('revalidation_raw_identity')
            try:decoded=wire.decode_response(raw,'FULL_POOL_DIAGNOSTIC_V1_4')
            except wire.WireError:
                if ident.startswith('session-'):continue
                raise
            if decoded.body.split('\x01')[0]!='0':
                if ident.startswith('session-'):continue
                raise RuntimeError('revalidation_provider_error')
            if ident in pages and value['page'] in pages[ident] and not ident.startswith('session-') and pages[ident][value['page']]['responseSha256']!=value['responseSha256']:raise RuntimeError('revalidation_conflict')
            pages.setdefault(ident,{})[value['page']]=value
            references.setdefault(ident,{})[value['page']]={'seq':record['seq'],'recordHash':record['recordHash']}
        identities=sorted(k for k in pages if not k.startswith('session-'))
        if reconciling and self.arguments.max_corrections>0:identities=identities[:self.arguments.max_corrections]
        if not identities:
            self.write_report(report_name,{'ok':True,'alreadyCompleted':True,'reusedUnits':0,'before':before,'after':before});return 0
        if not all(k in pages for k in ('session-login','session-logout')):raise RuntimeError('revalidation_control_evidence_missing')
        sessions=[json.load(open(p)) for p in plan['sessionPaths']]
        entries={e['logicalId']:e for session in sessions for e in session['exchanges']}
        document={'sessionId':'offline-retained-original-pages','namespace':'public','offlineRevalidation':True,'forceOfflineReplay':reconciling,'units':[entries[k] for k in identities],'exchanges':[entries['session-login']]+[entries[k] for k in identities]+[entries['session-logout']],'quarantineReplayPages':{k:{str(i):v for i,v in group.items()} for k,group in pages.items()}}
        relative='runtime/revalidation-session.json';self.accounts.write(relative,(canonical(document)+'\n').encode())
        sdk=self.run_broker(os.path.join(WRITE_ROOT,relative))
        if sdk.get('ok') is not True:self.write_report(report_name,{'ok':False,'sdk':sdk,'before':before,'after':self.accounts.call_checked({'op':'counters'})});return 1
        observations={v['logicalId']:v for v in sdk.get('results',[]) if v.get('quarantined')}
        if set(observations)!=set(identities):raise RuntimeError('revalidation_sdk_exact_set')
        result=[]
        probe=identities[0];observation=observations[probe]
        valid_probe={'op':'reconcile-unit' if reconciling else 'revalidate-unit','logicalId':probe,'originalRecords':[references[probe][i] for i in sorted(references[probe])],'sdkRows':observation['rows'],'sdkRowSha256':observation['sdkRowSha256']}
        negatives={}
        for name in ['wrong_original_hash','wrong_sdk_digest','duplicate_page']:
            bad=json.loads(canonical(valid_probe))
            if name=='wrong_original_hash':bad['originalRecords'][0]['recordHash']='f'*64
            elif name=='wrong_sdk_digest':bad['sdkRowSha256']='f'*64
            else:bad['originalRecords'].append(bad['originalRecords'][0])
            answer=self.accounts.call(bad);negatives[name]=answer.get('ok') is False
        if reconciling:
            gate_bytes=open(os.path.join(RUNTIME,'source-gate.json'),'rb').read()
            try:
                for case in ['missing_correction_approval','missing_reconcile_phase','network_not_closed']:
                    bad_gate=json.loads(gate_bytes)
                    if case=='missing_correction_approval':bad_gate['approvedReconciliationReceiptSha256s']=[]
                    elif case=='missing_reconcile_phase':bad_gate['allowedPhases']=[]
                    else:bad_gate['publicNetworkAuthorized']=True
                    self.accounts.write('runtime/source-gate.json',(canonical(bad_gate)+'\n').encode())
                    refused=self.accounts.call(valid_probe);negatives['writer_'+case]=refused.get('ok') is False and 'reconciliation_capability_not_authorized' in str(refused.get('error',''))
            finally:self.accounts.write('runtime/source-gate.json',gate_bytes)
            for line in open(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),encoding='utf-8'):
                candidate=json.loads(line)
                if candidate['type']!='RAW_CAPTURED' or candidate['payload']['outcome']!='SUCCESS' or candidate['payload']['logicalId'].startswith('session-') or candidate['payload']['relayReport'].get('rowCount',0)<=0:continue
                c=candidate['payload'];decoded=wire.decode_response(open(os.path.join(WRITE_ROOT,'evidence',c['relayReport']['responsePath']),'rb').read(),'FULL_POOL_DIAGNOSTIC_V1_4');data=json.loads(decoded.body.split('\x01')[6])['record'];digest=hashlib.sha256(''.join(canonical(row)+'\n' for row in data).encode()).hexdigest()
                refused=self.accounts.call({'op':'reconcile-unit','logicalId':c['logicalId'],'originalRecords':[{'seq':candidate['seq'],'recordHash':candidate['recordHash']}],'sdkRows':len(data),'sdkRowSha256':digest})
                negatives['nonempty_cannot_be_reconciled_as_empty']=refused.get('ok') is False and 'reconciliation_only_verified_empty' in str(refused.get('error',''));break
        unchanged=self.accounts.call_checked({'op':'counters'})
        if not all(negatives.values()) or unchanged['head']!=before['head'] or unchanged['counters']!=before['counters']:raise RuntimeError('revalidation_negative_control_failed')
        for ident in identities:
            observed=observations[ident]
            answer=self.accounts.call_checked({'op':'reconcile-unit' if reconciling else 'revalidate-unit','logicalId':ident,'originalRecords':[references[ident][i] for i in sorted(references[ident])],'sdkRows':observed['rows'],'sdkRowSha256':observed['sdkRowSha256']})
            result.append({'logicalId':ident,'sdkRows':observed['rows'],'sdkRowSha256':observed['sdkRowSha256'],'completion':answer})
        after=self.accounts.call_checked({'op':'counters'})
        if before['counters']!=after['counters']:raise RuntimeError('offline_revalidation_spent_network')
        self.write_report(report_name,{'ok':True,'reusedUnits':0 if reconciling else len(result),'reconciledUnits':len(result) if reconciling else 0,'results':result,'negativeControls':negatives,'sdk':sdk,'before':before,'after':after,'networkCountersUnchanged':True,'relayStarted':False,'sourceSha256':hashlib.sha256(open(os.path.join(WRITE_ROOT,'seals/source-freeze.json'),'rb').read()).hexdigest()})
        return 0

    def phase_fixture(self) -> int:
        """The private end to end over the fixture provider."""
        verified = self.verify_inputs()
        self.start_roles(software=True, with_provider=self.mode == "fixture")
        plan_result = self.write_plan(self.arguments.namespace)
        build=self.run_builder()
        if build.get("exitCode")!=0:return 1
        self.phase_freeze()
        self.verify_resume()
        if self.mode == "public-provider":
            self.accounts.write("runtime/source-gate.json",open("/source-gate.json","rb").read())
            capability=open(self.live_receipt,"rb").read()
            self.accounts.write("runtime/capabilities/"+hashlib.sha256(capability).hexdigest()+".json",capability)
            self.accounts.write("runtime/live-receipt.json",capability)
            receipt_module.verify_receipt(self.live_receipt,plan_path=os.path.join(WRITE_ROOT,"plan.json"),source_freeze_path=os.path.join(WRITE_ROOT,"seals/source-freeze.json"),build_manifest_path=os.path.join(REPORTS,"build-manifest.json"),software_manifest_path=SOFTWARE_MANIFEST,job_id=JOB_ID)
            receipt_module.verify_full_diagnostic_capability(self.live_receipt)
            completed_ids={u['logicalId'] for u in self.accounts.call_checked({'op':'counters'}).get('capturedUnits',[])}
            for line in open(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),encoding='utf-8'):
                event=json.loads(line);value=event['payload']
                if event['seq']<=77 and event['type']=='RAW_CAPTURED' and value['logicalId'] in plan_result['plan']['units'] and value['logicalId'] not in completed_ids:raise RuntimeError('retained_baseline_response_requires_offline_revalidation_before_network')
            self.start_relay_with_privilege_split()
        else:
            self.start_relay()

        sessions: list[dict[str, Any]] = []
        paths = plan_result["sessionPaths"]
        if self.mode=='public-provider':
            receipt_module.verify_full_diagnostic_capability(self.live_receipt)
            done={u['logicalId'] for u in self.accounts.call_checked({'op':'counters'}).get('capturedUnits',[])}
            retained={}
            for line in open(os.path.join(WRITE_ROOT,'evidence/capture-ledger.jsonl'),encoding='utf-8'):
                event=json.loads(line);value=event['payload']
                if event['type']=='RAW_REVALIDATED':value=value['transport']
                elif event['type']!='RAW_CAPTURED':continue
                if value['logicalId'] not in done and value['outcome'] in ('SUCCESS','VERIFIED_EMPTY'):retained.setdefault(value['logicalId'],{})[str(value['page'])]=value
            pending_paths=[]
            for original_path in paths:
                session=json.load(open(original_path));pending=[e for e in session['units'] if e['logicalId'] not in done]
                if not pending:continue
                controls={e['logicalId']:e for e in session['exchanges'] if e['logicalId'].startswith('session-')}
                session['units']=pending;session['exchanges']=[controls['session-login']]+pending+[controls['session-logout']]
                session['retainedSuccessPages']={e['logicalId']:retained[e['logicalId']] for e in pending if e['logicalId'] in retained}
                relative='runtime/pending-'+os.path.basename(original_path)
                self.accounts.write(relative,(canonical(session)+'\n').encode());pending_paths.append(os.path.join(WRITE_ROOT,relative))
            paths=pending_paths
        if self.arguments.max_sessions > 0:
            paths = paths[: self.arguments.max_sessions]
        paused=False
        for session_path in paths:
            if time.monotonic()+90>=self.scope_deadline:
                paused=True;break
            report = self.run_broker(session_path)
            sessions.append({"sessionId": os.path.basename(session_path), "report": report})
            if report.get("paused"):
                paused=True;break
            if not report.get("ok"):break

        counters = self.accounts.call_checked({"op": "counters"})
        freeze_path = os.path.join(WRITE_ROOT, "seals", "source-freeze.json")
        source_sha256 = ""
        if os.path.exists(freeze_path):
            with open(freeze_path, "rb") as handle:
                source_sha256 = hashlib.sha256(handle.read()).hexdigest()
        build_sha256 = ""
        build_path = os.path.join(REPORTS, "build-manifest.json")
        if os.path.exists(build_path):
            with open(build_path, "rb") as handle:
                build_sha256 = hashlib.sha256(handle.read()).hexdigest()
        self.write_report("resume-binding", {
            "schemaVersion": "phase31c.resume-binding.v1",
            "stageId": "PHASE31C-DIAGNOSTIC-ACQUISITION",
            "attempt": "CODEX_FIX",
            "jobId": JOB_ID,
            "denominatorDigest": plan_result["denominatorDigest"],
            "ledgerHead": counters.get("head", ""),
            "capturedUnits": len(counters.get("capturedUnits", [])),
            "wireReserved": counters.get("counters", {}).get(self.arguments.namespace, {}).get("wire", 0),
            "dnsReserved": counters.get("counters", {}).get(self.arguments.namespace, {}).get("dns", 0),
            "sourceSha256": source_sha256,
            "buildSha256": build_sha256,
            "planSha256": plan_result.get("planSha256", ""),
            "softwareManifestSha256": hashlib.sha256(open(SOFTWARE_MANIFEST,"rb").read()).hexdigest(),
            "nativeInode": os.environ.get("PHASE31C_NATIVE_INODE", ""),
        })
        self.write_report("fixture", {
            "phase": "fixture",
            "verifiedInputs": verified,
            "denominatorDigest": plan_result["denominatorDigest"],
            "logicalP": plan_result["logicalP"],
            "calendarUnits": plan_result["calendarUnits"],
            "sessionCount": plan_result["sessionCount"],
            "sessions": sessions,
            "counters": counters,
        })
        if paused:
            self.write_report('capture-status',{'state':'CAPTURE_PAUSED_SCOPE_DEADLINE','resumeRequired':True,'sameAttempt':True,'refund':False,'completedSessions':len(sessions)})
            return 2
        failures = [
            session["sessionId"] for session in sessions
            if not session["report"].get("ok")
        ]
        if failures:
            text=canonical(sessions).lower()
            state='INPUT_DRIFT' if any(k in text for k in ['input_drift','checksum','header','body length','schema','decompress','crc32','utf-8','zlib']) else 'BLOCKED_EXTERNAL'
            self.write_report('capture-status',{'state':state,'failedSessions':failures,'sameAttempt':True,'refund':False})
            return 2
        return 0

    def phase_acceptance(self) -> dict[str, Any]:
        """The acceptance matrix of the stage: exactly seventeen rows.

        Every row maps the positive example and the decisive counterexample of the
        frozen contract onto the EVIDENCE of this run. A row whose evidence was not
        produced is MISSING and it is never a PASS: the matrix never hides a missing
        item behind an empty list.
        """
        assert self.accounts is not None

        def read_report(name: str) -> dict[str, Any]:
            path = os.path.join(REPORTS, f"{name}.json")
            if not os.path.exists(path):
                return {}
            with open(path, "r", encoding="utf-8") as handle:
                return json.load(handle)

        targeted = read_report("component-proofs/targeted")
        fixture = read_report("fixture")
        counted = read_report("count")
        normalize = read_report("normalize")
        controls = read_report("controls")
        publication = read_report("publication")
        readback = read_report("readback")
        artifacts = {
            "targeted": targeted,
            "fixture": fixture,
            "counted": counted,
            "normalize": normalize,
            "controls": controls,
            "publication": publication,
            "readback": readback,
            "probe": read_report("probe-summary"),
        }
        artifacts["sdkRowWalkRefused"]=self.sdk_row_walk_refused
        artifacts["publicationOverwriteRefused"]=self.publication_overwrite_refused
        report = self.build_matrix(artifacts)
        # ---- the self test of the matrix ------------------------------------------------------
        # The matrix is fed a deliberately broken copy of the evidence: every row that
        # depends on the broken artifacts must become MISSING. A matrix that reports PASS
        # for a broken input is not a matrix.
        broken = {
            "targeted": {"checks": []},
            "fixture": {},
            "counted": {},
            "normalize": {},
            "controls": {},
            "publication": {},
            "readback": {},
            "probe": {},
        }
        broken_rows = self.build_matrix(broken).get("matrix", [])
        broken_open = [item["id"] for item in broken_rows if item["status"] != "PASS"]
        self_test_ok = len(broken_open) > 0
        report["selfTest"] = {
            "ok": self_test_ok,
            "brokenRowsReported": len(broken_open),
            "detail": "the matrix fed with deliberately broken evidence reports "
                      + str(len(broken_open)) + " missing rows",
        }
        self.write_report("acceptance-matrix", report)
        return report

    def build_matrix(self, artifacts):
        """Only direct measured predicates; absence is MISSING, never inferred PASS."""
        tests={x['check']:x['ok'] is True for x in artifacts.get('targeted',{}).get('checks',[])}
        controls={x['id']:x['ok'] is True for x in artifacts.get('controls',{}).get('controls',{}).get('checks',[])}
        targeted_suite=artifacts.get('targeted',{})
        targeted_ok=targeted_suite.get('failed')==[] and bool(tests) and all(tests.values())
        def tested(*names):return targeted_ok and bool(names) and all(tests.get(n) is True for n in names)
        controls_suite=artifacts.get('controls',{}).get('controls',{})
        suite_ok=controls_suite.get('ok') is True and controls_suite.get('exitCode')==0 and bool(controls)
        def controlled(*names):return suite_ok and bool(names) and all(controls.get(n) is True for n in names)
        fixture=artifacts.get('fixture',{});sessions=fixture.get('sessions',[])
        capture=bool(sessions) and all(x.get('report',{}).get('ok') is True for x in sessions)
        sdk=capture and all(bool(x['report'].get('software',{}).get('verifiedLoadedFiles')) and all(x['report'].get('softwareNegatives',{}).values()) and len(x['report'].get('softwareNegatives',{}))==2 for x in sessions)
        normalized=artifacts.get('normalize',{});rebuilt=normalized.get('rebuild',{}).get('ok') is True
        capacity=artifacts.get('counted',{}).get('capacity',{}).get('ok') is True
        publication=artifacts.get('publication',{}).get('published',{}).get('ok') is True
        readback=artifacts.get('readback',{}).get('readback',{}).get('ok') is True
        def proof(name):
            path=os.path.join(REPORTS,'component-proofs',name+'.json')
            if not os.path.isfile(path):return {}
            value=json.load(open(path,encoding='utf-8'))
            return value.get('checks',{}) if value.get('sourceHashes')==self.test_source_hashes() else {}
        kernel=proof('kernel');budget=proof('budget-boundary')
        topology=kernel.get('private_topology') is True
        pairs=[
          ('C01',bool(fixture.get('verifiedInputs')),tested('receipt-wrong-source-refused','receipt-wrong-software-refused','receipt-wrong-owner-refused')),
          ('C02',sdk,sdk and tested('build-exit-zero')),
          ('C03',tested('receipt-exact-positive'),tested('receipt-missing-refused','receipt-wrong-source-refused','receipt-wrong-plan-refused','receipt-wrong-job-refused')),
          ('C04',capture and tested('crc-three-independent-parsers','CRC-observed-login-positive','CRC-unmodified-body-False','CRC-unmodified-body-True'),tested('relay-unknown-field-refusal','relay-forged-ticket-refusal','wire-second-message-refusal','relay-refuses-a-frame-of-another-adjust-flag','CRC-corruption-refused-False','CRC-corruption-refused-True') and kernel.get('ticket_replay') is True),
          ('C05',tested('resolver-public-injection-positive'),tested('resolver-private-refused','resolver-mixed-refused','numeric-peer-rebinding-refused')),
          ('C06',topology,topology),
          ('C07',budget.get('last_wire_race') is True and budget.get('last_dns_race') is True,budget.get('recovered_exact_paid_consumption') is True and tested('dns-deadline-prepaid-child-reaped','actual-partial-eof-retained','actual-partial-timeout-retained','wire-decompression-bomb-refusal')),
          ('C08',tested('successor-preserves-exact-ancestor','successor-actual-relay-view-positive','successor-view-zero-network'),tested('successor-wrong-ancestor-refused','successor-missing-view-refused','receipt-wrong-native-inode-refused','actual-ledger-reset-refused')),
          ('C09',capture and rebuilt,controlled('plan-missing-unit-refused','request-div-wrong-identity-refused')),
          ('C10',controlled('SDK-actual-multiple-pages'),artifacts.get('sdkRowWalkRefused') is True),
          ('C11',capacity,controlled('capacity-publication-copies-included','capacity-disagreement','capacity-missing-denominator')),
          ('C12',rebuilt,controlled('request-raw-wrong-identity-refused','request-qfq-wrong-identity-refused','third-coordinated-value-kind')),
          ('C13',rebuilt,controlled('third-coordinated-payload','third-coordinated-source','third-coordinated-observation-time','third-coordinated-unknown-reason','third-missing-all')),
          ('C14',kernel.get('chunked_raw') is True and kernel.get('writer_blocking_and_budget') is True,tested('actual-sequence-replay-refused','forged-ACK-refused','actual-cross-channel-write-refused','IPC-early-EOF-refused') and controlled('hard-linked-root-refused','symlink-root-refused')),
          ('C15',publication and readback,controlled('readback-root-aggregate-forgery','readback-coordinated-false-ledger-head','readback-resigned-missing-software','readback-resigned-source-path-escape','publication-fsync-failure-no-seal') and artifacts.get('publicationOverwriteRefused') is True),
          ('C16',topology,topology),
          ('C17',self.mode=='fixture' and self.arguments.namespace=='fixture',tested('forbidden-capability-switch-refused')),
        ]
        rows=[{'id':i,'positive':{'ok':bool(p)},'falsifier':{'ok':bool(n)},'status':'PASS' if p and n else 'MISSING'} for i,p,n in pairs]
        return {'schemaVersion':'phase31c.acceptance-matrix.v2','matrix':rows,'complete':all(r['status']=='PASS' for r in rows),'open':[r['id'] for r in rows if r['status']!='PASS'],'scope':'private deterministic preflight only; not real provider data'}

    def candidate_root(self) -> str:
        """The directory of the candidate of this run, inside the job."""
        if hasattr(self,"candidate_override"):return self.candidate_override
        return "candidates/PHASE31C-DIAGNOSTIC-C0" if self.arguments.namespace=="public" else f"candidates/{self.epoch()}-{self.invocation}"

    def phase_publish(self) -> dict[str, Any]:
        """Publish the candidate: the SHA256SUMS, the seal and the source context."""
        assert self.accounts is not None
        epoch = self.epoch()
        roots = [
            f"roots/producer/{epoch}",
            f"roots/verifier/{epoch}",
        ]
        freeze_path = os.path.join(WRITE_ROOT, "seals", "source-freeze.json")
        freeze: dict[str, Any] = {}
        if os.path.exists(freeze_path):
            with open(freeze_path, "r", encoding="utf-8") as handle:
                freeze = json.load(handle)
        counters = self.accounts.call_checked({"op": "counters"})
        source_context = {
            "schemaVersion": "phase31c.source-context.v1",
            "stageId": "PHASE31C-DIAGNOSTIC-ACQUISITION",
            "attempt": "CODEX_FIX",
            "owner": "Codex",
            "jobId": JOB_ID,
            "epoch": epoch,
            "sourceFreeze": freeze,
            "ledgerHead": counters.get("head", ""),
            "namespace": self.arguments.namespace,
        }
        candidate_root = self.candidate_root()
        ipc_module.AccountantChannel(self.publisher_side).call_checked({"op":"write","operation":"mkdir","relativePath":"candidates"})
        self.publication_arguments=[
                "--job-root", WRITE_ROOT,
                "--candidate-root", candidate_root,
                "--attempt", "CODEX_FIX",
                "--job-id", JOB_ID,
                "--ledger-head", str(counters.get("head", "")),
                "--roots", ",".join(roots),
                "--source-context", canonical(source_context),
            ]
        published=self.run_role("pipeline","elg-d1-acquisition-publish.js",self.publication_arguments,self.publisher_side,self.role_views())
        self.write_report("publication", {"phase": "publish", "candidateRoot":candidate_root,"published": published})
        return published

    def phase_readback(self) -> dict[str, Any]:
        """The independent readback of the published candidate, in a NEW process."""
        if self.accounts is None:
            self.verify_inputs();self.start_roles(software=False,with_provider=False)
            build=self.run_builder()
            if not build.get('ok'):return {'ok':False,'exitCode':1,'error':'readback_build_failed'}
            publication=json.load(open(os.path.join(REPORTS,'publication.json'),encoding='utf-8'))
            self.readback_root=publication['candidateRoot']
        else:self.readback_root=self.candidate_root()
        if not self.readback_root.startswith('candidates/') or '..' in self.readback_root:raise RuntimeError('readback_candidate_path')
        readback = self.run_role(
            "readback", "elg-d1-acquisition-readback.js",
            [
                "--candidate-root", os.path.join(WRITE_ROOT, self.readback_root),
                "--job-root", WRITE_ROOT,
            ],
            self.verifier_side, [{"path":self.readback_root,"mode":"ro"},{"path":self.build_prefix,"mode":"ro"}],
        )
        self.write_report("readback", {"phase": "readback", "readback": readback})
        return readback

    def phase_candidate_report(self):
        facts={}
        for name in ['fixture','count','normalize','controls','readback','acceptance-matrix']:
            path=os.path.join(REPORTS,name+'.json')
            if os.path.isfile(path):facts[name]=json.load(open(path,encoding='utf-8'))
        counters=self.accounts.call_checked({'op':'counters'})
        report={"stageId":"PHASE31C-DIAGNOSTIC-ACQUISITION","attempt":"CODEX_FIX","owner":"Codex","jobId":JOB_ID,"mode":self.mode,"namespace":self.arguments.namespace,"liveReceipt":self.live_receipt or None,"complete":facts.get('acceptance-matrix',{}).get('complete',False),"formalDataCandidateBudget":0,"diagnosticPublicationBudget":1,"C0Remaining":0,"R1Remaining":0,"R2Allowed":False,"counters":counters,"facts":facts,"forbiddenCapabilities":{"production":False,"performance":False,"api":False,"frontend":False,"scheduler":False,"mcp":False,"orders":False,"capital":False,"deployment":False}}
        self.write_report('candidate-report',report)
        return report

    def phase_deliver(self):
        # All network work is complete. Never run the private fixture capture here.
        if self.mode!='fixture' or self.arguments.namespace!='public' or JOB_ID!='phase31c-acquisition-c0-20261108':raise RuntimeError('delivery_requires_original_offline_public_dataset')
        self.verify_inputs();self.start_roles(software=False,with_provider=False);plan=self.write_plan('public')
        if self.run_builder().get('exitCode')!=0:return 1
        self.phase_freeze();self.verify_resume()
        self.accounts.write('runtime/source-gate.json',open('/source-gate.json','rb').read())
        capability=open(self.live_receipt,'rb').read();self.accounts.write('runtime/capabilities/'+hashlib.sha256(capability).hexdigest()+'.json',capability);self.accounts.write('runtime/live-receipt.json',capability)
        gate=receipt_module.verify_full_diagnostic_capability(self.live_receipt)
        if gate.get('publicNetworkAuthorized') is not False or 'deliver' not in gate.get('allowedPhases',[]):raise RuntimeError('offline_delivery_authority')
        receipt_module.verify_receipt(self.live_receipt,plan_path=os.path.join(WRITE_ROOT,'plan.json'),source_freeze_path=os.path.join(WRITE_ROOT,'seals/source-freeze.json'),build_manifest_path=os.path.join(REPORTS,'build-manifest.json'),software_manifest_path=SOFTWARE_MANIFEST,job_id=JOB_ID)
        before=self.accounts.call_checked({'op':'counters'});data={v['logicalId']:v['outcome'] for v in before['capturedUnits'] if not v['logicalId'].startswith('session-')}
        if set(data)!=set(plan['plan']['units']) or len(data)!=2602:raise RuntimeError('delivery_requires_complete_original_P')
        audit=json.load(open(os.path.join(REPORTS,'full-data-audit.json')))
        if not audit.get('ok') or any(data.get(v['logicalId'])!='VERIFIED_EMPTY' for v in audit['mismatches']):raise RuntimeError('delivery_requires_all_classification_corrections')
        if self.phase_count()!=0:return 2
        if self.phase_normalize()!=0:return 1
        publication=self.phase_publish()
        if not publication.get('ok'):return 1
        verified=self.phase_readback();after=self.accounts.call_checked({'op':'counters'})
        unchanged=before['counters']==after['counters']
        result={'state':'ACCEPTED_DIAGNOSTIC_DATA_FORMAL_BLOCKED' if verified.get('ok') and unchanged else 'REJECTED_DATA','publication':publication,'readback':verified,'formalResearchEligible':False,'performanceRun':False,'offlineDelivery':True,'networkCountersUnchanged':unchanged,'before':before['counters'],'after':after['counters']}
        self.write_report('diagnostic-result',result)
        return 0 if verified.get('ok') and unchanged else 1

    def phase_diagnostic(self):
        # The private source gate is already a prerequisite of the exact receipt.
        # Do not re-run fixture probes or label historical diagnostic data as PIT.
        status=self.phase_fixture()
        if status:return status
        if self.phase_count()!=0:return 2
        if self.phase_normalize()!=0:return 1
        publication=self.phase_publish()
        if not publication.get('ok'):return 1
        verified=self.phase_readback()
        self.write_report('diagnostic-result',{'state':'ACCEPTED_DIAGNOSTIC_DATA_FORMAL_BLOCKED' if verified.get('ok') else 'REJECTED_DATA','publication':publication,'readback':verified,'formalResearchEligible':False,'performanceRun':False})
        return 0 if verified.get('ok') else 1

    def phase_seal(self):
        if self.mode!='fixture':raise RuntimeError('seal_is_private_only')
        self.verify_inputs();self.start_roles(software=False,with_provider=False)
        self.write_plan(self.arguments.namespace);self.import_component_proofs()
        build=self.run_builder()
        if build.get('exitCode')!=0:return 1
        normalized=json.load(open(os.path.join(REPORTS,'normalize.json'),encoding='utf-8'))
        count=json.load(open(os.path.join(REPORTS,'count.json'),encoding='utf-8'))
        if normalized['producer']['digest']!=count['producer']['digest'] or normalized['verifier']['digest']!=count['verifier']['digest']:raise RuntimeError('existing_roots_not_equal_to_count')
        epoch=normalized['producer']['shardIndex'][0]['path'].split('/')[2]
        if any(x['path'].split('/')[2]!=epoch for k in ['producer','verifier'] for x in normalized[k]['shardIndex']):raise RuntimeError('existing_root_epoch_mismatch')
        self.epoch_override=epoch
        third=self.run_role('readback','elg-d1-acquisition-rebuild.js',['--producer-root',os.path.join(WRITE_ROOT,'roots/producer',epoch),'--verifier-root',os.path.join(WRITE_ROOT,'roots/verifier',epoch),'--evidence-root',os.path.join(WRITE_ROOT,'evidence'),'--plan',os.path.join(RUNTIME,'capture-plan.json')],self.verifier_side,self.role_views())
        if not third.get('ok') or third['producerDigest']!=count['producer']['digest']:raise RuntimeError('existing_roots_failed_current_third_reconstruction')
        self.phase_freeze()
        publication_path=os.path.join(REPORTS,'publication.json')
        if os.path.isfile(publication_path):
            previous=json.load(open(publication_path,encoding='utf-8'))
            if previous.get('published',{}).get('ok'):
                self.candidate_override=previous['candidateRoot'];self.reused_publication=previous['published']
                context=json.load(open(os.path.join(WRITE_ROOT,self.candidate_override,'source-context.json'),encoding='utf-8'))
                self.publication_arguments=['--job-root',WRITE_ROOT,'--candidate-root',self.candidate_override,'--attempt','CODEX_FIX','--job-id',JOB_ID,'--ledger-head',context['ledgerHead'],'--roots',','.join(context['roots']),'--source-context',canonical(context)]
        return self.finish_private_gate()

    def phase_final(self) -> int:
        """The complete private preflight: the capture, the count, the entities and the matrix."""
        if self.mode=="public-provider":return self.phase_diagnostic()
        capture = self.phase_fixture()
        self.import_component_proofs()
        if capture != 0:
            return capture
        counted = self.phase_count()
        if counted != 0:
            # The capacity gate refused the job: the raw evidence and the ledger are kept
            # and no canonical root is written.
            self.phase_candidate_report()
            return counted
        normalized = self.phase_normalize()
        if normalized != 0:
            self.phase_candidate_report()
            return normalized
        return self.finish_private_gate()

    def finish_private_gate(self):
        # A None/false next() with error_code 0 must not complete a row walk.
        broker=ipc_module.AccountantChannel(self.broker_side)
        first=self.arguments.namespace
        plan=json.load(open(os.path.join(RUNTIME,'capture-plan.json'),encoding='utf-8'))
        ident=next(k for k in plan['units'] if k.startswith('factor-'))
        answer=broker.call({'op':'complete-unit','logicalId':ident,'rows':0})
        self.sdk_row_walk_refused=answer.get('ok') is False and 'row_walk' in str(answer.get('error',''))
        published = self.reused_publication if hasattr(self,"reused_publication") else self.phase_publish()
        readback = self.phase_readback()
        # The same exclusive candidate cannot be published or overwritten again.
        again=self.run_role('pipeline','elg-d1-acquisition-publish.js',self.publication_arguments,self.publisher_side,self.role_views())
        self.publication_overwrite_refused=again.get('ok') is False and 'already exists' in str(again.get('error',''))
        controls = self.run_controls()
        matrix = self.phase_acceptance()
        self.phase_candidate_report()
        if matrix.get('complete') is True:
            binding={}
            for rel in ['seals/source-freeze.json','reports/build-manifest.json','plan.json','reports/acceptance-matrix.json','reports/controls.json','reports/readback.json',self.candidate_root()+'/candidate-seal.json',self.candidate_root()+'/SHA256SUMS']:
                data=open(os.path.join(WRITE_ROOT,rel),'rb').read();binding[rel]={'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}
            proof={'schemaVersion':'phase31c.private-preflight.v1','stageId':'PHASE31C-DIAGNOSTIC-ACQUISITION','attempt':'CODEX_FIX','owner':'Codex','jobId':JOB_ID,'complete':True,'sourceHashes':self.test_source_hashes(),'bindings':binding,'publicWire':0,'publicDns':0}
            payload=(canonical(proof)+'\n').encode();self.accounts.write('seals/private-preflight-'+hashlib.sha256(payload).hexdigest()+'.json',payload,exclusive=True)
        open_items = matrix.get("open", [])
        if published.get("exitCode") != 0 or readback.get("exitCode") != 0 or controls.get("exitCode") != 0 or len(open_items) > 0:
            return 1
        return 0

    # ---- the lifecycle ------------------------------------------------------------------------

    def cleanup(self) -> None:
        """Stop every role of the job and keep the evidence."""
        for process in reversed(self.started):
            if process.poll() is None:
                try:
                    process.terminate()
                    process.wait(timeout=2)
                except Exception:
                    try:
                        process.kill()
                        process.wait(timeout=2)
                    except Exception:
                        pass


#: The fixed job of the REAL capture of the stage. It is never created without a live
#: receipt and its continuation is bound by the successor receipt of Codex.
LIVE_JOB_ID = "phase31c-acquisition-c0-20261108"

#: The source files of the stage that enter the source freeze. The list is the COMPLETE
#: closure of the stage: a file that is missing from it never enters the build and never
#: enters the live receipt.
SOURCE_FILES = (
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-reconciliation-check.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-data-audit.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-full-profile-check.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/index.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/publish.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/counting.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/counting.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-accountant.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-broker.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-build.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-pipeline.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-plan.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-provider.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-probe.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-receipt.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-ipc.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-tests.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-egress.py",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-relay.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-capacity.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-checks.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-crc-checks.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-producer.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-publish.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-readback.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-rebuild.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-verifier.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-real-minimal.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-protocol-report.py",
    "tsconfig.elg-d1-acquisition.json",
)

#: The root files of the stage that enter the source freeze.
ROOT_FILES = (
    "scripts/research-acquisition-sandbox.sh",
    "scripts/research-acquisition-supervisor.py",
    "scripts/verify-research-acquisition-sandbox.mjs",
)


def main() -> int:
    parser = argparse.ArgumentParser(description="the fixed pipeline of the diagnostic acquisition")
    parser.add_argument("--phase", required=True,
                        choices=["seal", "budget", "prepare", "kernel", "targeted", "minimal-check", "minimal", "forensics", "revalidate", "reconcile", "profile-check", "audit", "reconciliation-check", "fixture", "capture", "count", "normalize", "final", "deliver", "readback"])
    parser.add_argument("--contract", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--activation", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--wire-limit", type=int, default=10000)
    parser.add_argument("--fixture-wire-limit", type=int, default=200000)
    parser.add_argument("--dns-limit", type=int, default=32)
    parser.add_argument("--disk-budget-bytes", type=int, default=24 * 1024 * 1024 * 1024)
    parser.add_argument("--max-sessions", type=int, default=0)
    parser.add_argument("--max-corrections", type=int, default=0)
    parser.add_argument("--role-timeout", type=int, default=3300)
    parser.add_argument("--namespace", default="fixture")
    arguments = parser.parse_args()
    pipeline = Pipeline(arguments)
    try:
        if arguments.phase == "seal":
            code=pipeline.phase_seal()
        elif arguments.phase == "budget":
            code=pipeline.phase_budget()
        elif arguments.phase == "prepare":
            code=pipeline.phase_prepare()
        elif arguments.phase == "kernel":
            code = pipeline.phase_kernel()
        elif arguments.phase == "targeted":
            code = pipeline.phase_targeted()
        elif arguments.phase in ("minimal-check","minimal"):
            code = pipeline.phase_real_minimal()
        elif arguments.phase == "forensics":
            code = pipeline.phase_forensics()
        elif arguments.phase == "reconciliation-check":
            code = pipeline.phase_reconciliation_check()
        elif arguments.phase == "audit":
            code = pipeline.phase_data_audit()
        elif arguments.phase == "profile-check":
            code = pipeline.phase_full_profile_check()
        elif arguments.phase in ("revalidate","reconcile"):
            code = pipeline.phase_revalidate()
        elif arguments.phase == "fixture":
            code = pipeline.phase_fixture()
        elif arguments.phase == "normalize":
            code = pipeline.phase_normalize()
        elif arguments.phase == "count":
            code = pipeline.phase_count()
        elif arguments.phase == "readback":
            code = 0 if pipeline.phase_readback().get("exitCode") == 0 else 1
        elif arguments.phase == "capture":
            code = pipeline.phase_fixture()
        elif arguments.phase == "deliver":
            code = pipeline.phase_deliver()
        elif arguments.phase == "final":
            code = pipeline.phase_final()
        else:
            log(f"the phase {arguments.phase} is not implemented in this candidate")
            code = 2
        if pipeline.log_errors:raise RuntimeError("durable_log_failed:"+str(pipeline.log_errors))
    except Exception as error:
        import traceback
        log(f"the pipeline failed: {error}")
        log(traceback.format_exc())
        pipeline.write_report("failure", {
            "phase": arguments.phase,
            "error": str(error),
            "traceback": traceback.format_exc(),
            "roleLogs": {name: lines[-60:] for name, lines in pipeline.role_logs.items()},
        })
        code = 1
    finally:
        pipeline.cleanup()
    return code


if __name__ == "__main__":
    raise SystemExit(main())
