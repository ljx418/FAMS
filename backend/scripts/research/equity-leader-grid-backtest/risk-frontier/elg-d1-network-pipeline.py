#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the fixed pipeline of the boundary.

The pipeline runs inside the isolated job. It verifies the activation, it starts the single
accountant, it pays for the software, it freezes the source closure into a snapshot, it
builds FROM that snapshot, it starts the private provider and the trusted broker, it runs
the phase of the attempt and it propagates the exit code of every step.

The pipeline never executes the SDK itself, it never resolves a name and it never opens a
socket to the provider. The roles write only through the accountant and the accountant is
the only process that holds a persistent descriptor.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import select
import socket
import subprocess
import sys
import threading
import time
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get("PHASE31B_REPO", "/repo")
JOB = os.environ.get("PHASE31B_JOB", "/work")
SUPERVISOR = os.path.join(REPO, "scripts", "research-provider-supervisor.py")
SCRIPTS = os.path.join(REPO, "backend", "scripts", "research", "equity-leader-grid-backtest", "risk-frontier")
WRITE_ROOT = os.path.join(JOB, "phase31b")
INPUTS = os.path.join(WRITE_ROOT, "inputs")
AUDIT = os.path.join(REPO, "docs", "audits", "2026-11-01-equity-leader-grid-backtest-fams-ux")
PLAN_PATH = os.path.join(WRITE_ROOT, "plan.json")

PINNED = {
    "145_PHASE_3_1A_FINAL_ACCEPTANCE.json": "cd843d6a955d9e3668a0898c506a03c0828705d3386976348b18c801acf44556",
    "146_PHASE_3_1B_NETWORK_BOUNDARY_CONTRACT.md": "a4dba4768ca5d569e7c7fd36cdacb3c1d78fba38cd9f6db6e2b06e78afc55cb9",
    "147_PHASE_3_1B_INPUT_MANIFEST.json": "3c4e053d9723d5670ec94f383a5cfbb540f472801a43f875a46057acae8ecb87",
    "148_PHASE_3_1B_CLAUDECODE_PROMPT.md": "e6f1d4f0540b3c89cdef9d7074bb9c615a9463c2d35252c0fef4465d14a32c4b",
    "149_PHASE_3_1B_CONTRACT_REVIEW_AND_CLOSURE.md": "4033d4edc847d7106e0cb76fd652259a4907b55e200c7d65e19db7b76ee34e72",
    "150_PHASE_3_1B_PREPARATION_ACCEPTANCE.json": "76b2302360527a0db12d213d059805b98877fb72dd2b6fc7b313c3dcb6999aeb",
    "151_PHASE_3_1B_RESUME_PRECHECK.json": "abe351ca2c5ee3fb3b225e853b1251e55a518e5d1ab83ceb57f92d0f65e55fd3",
    "152_PHASE_3_1B_MOUNT_REATTACHMENT_AMENDMENT.md": "321e31bdca9b9d302033755a9d5e161e8453357b130a049bb2b8389de44cc528",
    "153_PHASE_3_1B_C0_ACTIVATION.json": "3a894883b0728f364ca07c1bf1ec89cafea75af05a3e642bf58df42014e309a0",
    "156_PHASE_3_1B_C0_CANDIDATE_INTAKE.json": "a237ac6a52110f2582f9be538ab59324346ba2b88a0ffa76ede221e9d72b8940",
    "157_PHASE_3_1B_C0_CONSOLIDATED_REVIEW.md": "d12f60503474fd812ac7e2788253747f64c595606c1d7a6cefcc099fe1329e70",
    "158_PHASE_3_1B_R1_CLAUDECODE_PROMPT.md": "8a46cd84acc5788970709b9907817322885de2ba106f50d314cc25e8ee692221",
    "159_PHASE_3_1B_R1_ACTIVATION.json": "392e988a75252a7f7c23da036fda55944088e3f05a001ccaadf7705711d357e6",
    "161_PHASE_3_1B_R1_INTERRUPTION_AND_CODEX_CONTINUATION.json": "95bdd5db51deb862864f6e6438b7f67ef320c4d31c225eecfc476b32dbf536c3",
    "software-manifest.json": "a987a0b56610f6e1d68d5c556266101afa6918a46e33012f73803e71a2154b5d",
}

RUNTIME_SCRIPTS = (
    "elg-d1-network-wire.py",
    "elg-d1-network-writer.py",
    "elg-d1-network-fake-provider.py",
    "elg-d1-network-broker.py",
    "elg-d1-network-component.py",
    "elg-d1-network-oracle.py",
)

# The frozen source closure of the boundary. The snapshot carries every one of them and the
# build and the execution use the snapshot, never the live repository.
SNAPSHOT_FILES = (
    "backend/tsconfig.elg-d1-network.json",
    "backend/tsconfig.json",
    "backend/package.json",
    "scripts/research-provider-sandbox.sh",
    "scripts/research-provider-supervisor.py",
    "scripts/verify-research-provider-sandbox.mjs",
)

# The read only view of every role of the boundary. The whole job, the software source and
# the results of a sibling role are never mapped into a role that does not need them.
ROLE_VIEWS: dict[str, list[dict[str, str]]] = {
    "accountant": [],
    "provider": [{"path": "runtime", "mode": "ro"}],
    "broker": [
        {"path":"evidence/ledger","mode":"ro"},
        {"path":"evidence/envelopes","mode":"ro"},
        {"path": "inputs/phase31b-inputs/software-manifest.json", "mode": "ro"},
        {"path": "runtime", "mode": "ro"},
        {"path": "software", "mode": "ro"},
        {"path": "plan.json", "mode": "ro"},
    ],
    "builder": [{"path": "snapshot", "mode": "ro"}],
    "credit-broker": [{"path":"runtime","mode":"ro"}],
    "credit-worker": [{"path":"runtime","mode":"ro"}],
    "worker-boundary-control": [
        {"path":"snapshot/backend/build","mode":"ro"},
        {"path":"roots","mode":"ro"},
        {"path":"reports/isolation-sibling-sentinel","mode":"ro"},
    ],
    "planner": [{"path": "snapshot/backend/build", "mode": "ro"}, {"path": "inputs/phase31-inputs/universe.json", "mode": "ro"}],
    "worker-producer": [
        {"path": "evidence/envelopes", "mode": "ro"},
        {"path": "evidence/transport", "mode": "ro"},
        {"path": "reports/worker-producer-params.json", "mode": "ro"},
        {"path": "snapshot/backend/build", "mode": "ro"},
        {"path": "seals", "mode": "ro"},
        {"path": "inputs", "mode": "ro"},
    ],
    "worker-verifier": [
        {"path": "evidence/envelopes", "mode": "ro"},
        {"path": "evidence/transport", "mode": "ro"},
        {"path": "reports/worker-verifier-params.json", "mode": "ro"},
        {"path": "snapshot/backend/build", "mode": "ro"},
        {"path": "seals", "mode": "ro"},
        {"path": "inputs", "mode": "ro"},
    ],
    "suite": [
        {"path": "snapshot/backend/build", "mode": "ro"},
        {"path": "inputs", "mode": "ro"},
        {"path": "reports", "mode": "ro"},
        {"path": "evidence", "mode": "ro"},
        {"path": "runtime", "mode": "ro"},
        {"path": "software", "mode": "ro"},
    ],
    "acceptance": [
        {"path": "evidence", "mode": "ro"},
        {"path": "inputs", "mode": "ro"},
        {"path": "plan.json", "mode": "ro"},
        {"path": "reports", "mode": "ro"},
        {"path": "roots", "mode": "ro"},
        {"path": "runs", "mode": "ro"},
        {"path": "seals", "mode": "ro"},
        {"path": "snapshot", "mode": "ro"},
    ],
    "readback": [
        {"path": "snapshot/backend/build", "mode": "ro"},
        {"path": "seals", "mode": "ro"},
        {"path": "evidence", "mode": "ro"},
        {"path": "inputs", "mode": "ro"},
        {"path": "plan.json", "mode": "ro"},
        {"path": "reports", "mode": "ro"},
        {"path": "roots", "mode": "ro"},
        {"path": "runs", "mode": "ro"},
    ],
}

# The channels of the job. Every channel is bound to its role when it is created.
CHANNEL_ROLES = {
    "pipeline": "pipeline",
    "builder": "builder",
    "broker": "broker",
    "worker-producer": "worker-producer",
    "worker-verifier": "worker-verifier",
    "acceptance": "acceptance",
}


def _load(module_name: str, file_name: str) -> Any:
    specification = importlib.util.spec_from_file_location(module_name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(specification)
    assert specification.loader is not None
    specification.loader.exec_module(module)
    return module


writer_module = _load("phase31b_writer", "elg-d1-network-writer.py")
accountant_module = _load("phase31b_accountant", "elg-d1-network-accountant.py")
WriterClient = writer_module.WriterClient
WriterRefusal = writer_module.WriterRefusal


def log(message: str) -> None:
    sys.stderr.write(f"[pipeline] {message}\n")
    sys.stderr.flush()


def digest_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


class Pipeline:
    """The orchestrator of one job."""

    def __init__(self, arguments: argparse.Namespace) -> None:
        self.phase = arguments.phase
        self.resume = os.environ.get("PHASE31B_RESUME") == "1"
        self.contract = arguments.contract
        self.manifest = arguments.manifest
        self.activation = arguments.activation
        # The precheck is a pinned input of the stage and it lives next to the manifest, so
        # its path is derived and the command line of the contract stays unchanged.
        self.precheck = arguments.precheck or os.path.join(
            os.path.dirname(os.path.abspath(arguments.manifest)),
            "151_PHASE_3_1B_RESUME_PRECHECK.json",
        )
        self.out = arguments.out
        self.job_id = os.environ.get("PHASE31B_JOB_ID", "phase31b-job")
        self.write_root = WRITE_ROOT
        self.accepted_a = os.environ.get("PHASE31B_ACCEPTED_A_ROOT", "/accepted-a")
        self.activation_sha256 = ""
        self.attempt = "R1"
        self.final_job_id = ""
        self.accountant_process: subprocess.Popen[bytes] | None = None
        self.writer: Any = None
        self.channels: list[socket.socket] = []
        self.channel_servers: list[socket.socket] = []
        self.channel_fds: dict[str, int] = {}
        self.channel_server_fds: dict[str, int] = {}
        self.channel_clients: dict[str, Any] = {}
        self.channel_roles: dict[str, str] = {}
        self.roles: list[subprocess.Popen[bytes]] = []
        self.log_threads: list[threading.Thread] = []
        self.log_failures: list[str] = []
        self.process_log_threads: dict[int, list[threading.Thread]] = {}
        self.snapshot_manifest: list[dict[str, Any]] = []

    # ---- the authority ----------------------------------------------------------------------------
    def verify_authority(self) -> dict[str, Any]:
        """Verify the activation and every bound input on their physical bytes."""
        for name, expected in PINNED.items():
            if name == "software-manifest.json":
                path = os.path.join(AUDIT, "phase31b-inputs", name)
            elif name == os.path.basename(self.activation):
                path = self.activation
            else:
                path = os.path.join(AUDIT, name)
            if not os.path.exists(path):
                raise SystemExit(f"the bound input {name} is missing")
            actual = digest_of(path)
            if actual != expected:
                raise SystemExit(f"the bound input {name} carries {actual}")
        with open(self.activation, "r", encoding="utf-8") as handle:
            receipt = json.load(handle)
        if receipt["stageId"] != "PHASE31B-PROVIDER-BOUNDARY":
            raise SystemExit("the activation belongs to another stage")
        if receipt["implementationAuthorized"] is not True:
            raise SystemExit("the activation does not authorize an implementation")
        budgets = receipt["budgets"]
        if budgets["publicNetworkRequests"] != 0 or budgets["liveDataCandidates"] != 0:
            raise SystemExit("the activation allows a live request")
        routing = receipt.get("routingSupplement")
        self.attempt = str(receipt["attempt"])
        self.final_job_id = str(routing["finalJobId"]) if routing else str(receipt["finalJobId"])
        self.activation_sha256 = PINNED[os.path.basename(self.activation)]
        native = os.environ.get("PHASE31B_NATIVE_ROOT", "")
        actual = os.stat("/work")
        if native != "/home/administrator/.local/share/fams-research/jobs/" + self.job_id or                 str(actual.st_dev) != os.environ.get("PHASE31B_NATIVE_DEVICE") or                 str(actual.st_ino) != os.environ.get("PHASE31B_NATIVE_INODE"):
            raise SystemExit("the /work attachment is not the exact declared native job")
        if self.phase == "final" and native != routing["finalNativeRoot"]:
            raise SystemExit("the actual native root differs from the R1 final routing")

        if self.phase == "final" and self.job_id != self.final_job_id:
            raise SystemExit(
                f"the final phase runs in the job {self.job_id} instead of the fixed job {self.final_job_id}"
            )
        if os.path.basename(self.activation) != "161_PHASE_3_1B_R1_INTERRUPTION_AND_CODEX_CONTINUATION.json" or receipt["implementationOwner"] != "Codex":
            raise SystemExit("only the current Codex continuation may execute")
        self.receipt = receipt
        return receipt

    # ---- the accountant --------------------------------------------------------------------------
    def create_channels(self) -> None:
        """Create every writer channel of the job before the accountant starts."""
        for name, role in CHANNEL_ROLES.items():
            server, client = socket.socketpair()
            os.set_blocking(server.fileno(), False)
            os.set_inheritable(client.fileno(), True)
            self.channel_fds[name] = client.fileno()
            self.channel_roles[name] = role
            self.channel_server_fds[name] = server.fileno()
            self.channels.append(client)
            self.channel_servers.append(server)
            self.channel_clients[name] = WriterClient(client.fileno(), self.job_id, role)

    def start_accountant(self) -> None:
        """Start the single accountant with every writer channel of the job."""
        self.create_channels()
        server_fds = [server.fileno() for server in self.channel_servers]
        environment = accountant_module.accountant_environment(
            write_root=self.write_root,
            accepted_a_root="/accepted-a",
            budget_journal=os.path.join(self.write_root, "disk-budget.jsonl"),
            disk_budget_bytes=24 * 1024 * 1024 * 1024,
            job_id=self.job_id,
            writer_fds=server_fds,
            software_manifest=os.path.join(
                REPO, "docs", "audits", "2026-11-01-equity-leader-grid-backtest-fams-ux",
                "phase31b-inputs", "software-manifest.json",
            ),
        )
        environment["PATH"] = "/usr/bin:/bin"
        environment["PHASE31B_BUDGET_PROBE"] = "1" if self.phase == "budget-probe" else "0"
        environment["PHASE31B_RESUME"] = "1" if self.resume else "0"
        environment["PHASE31B_OWNER"] = self.receipt["implementationOwner"]
        environment["PHASE31B_ATTEMPT"] = self.attempt
        # The role of every channel is bound to the descriptor that the ACCOUNTANT reads:
        # the client end belongs to the role and the server end belongs to the accountant.
        environment["PHASE31B_CHANNEL_ROLES"] = json.dumps(
            {str(self.channel_server_fds[name]): self.channel_roles[name] for name in CHANNEL_ROLES},
        )
        environment["PHASE31B_PRECHECK"] = os.path.join(
            REPO, "docs", "audits", "2026-11-01-equity-leader-grid-backtest-fams-ux",
            "151_PHASE_3_1B_RESUME_PRECHECK.json",
        )
        argv = [
            sys.executable, SUPERVISOR,
            "--role", "accountant",
            "--kind", "accountant",
            "--job", JOB,
            "--repo", REPO,
            "--accepted", self.accepted_a,
        ]
        for fd in server_fds:
            argv += ["--fd", str(fd)]
        argv += ["--", "/usr/bin/node", "-e", accountant_module.ACCOUNTANT_BOOTSTRAP]
        self.accountant_process = subprocess.Popen(
            argv,
            env={
                **os.environ,
                "PHASE31B_ROLE_REPO": json.dumps([
                    "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/151_PHASE_3_1B_RESUME_PRECHECK.json",
                    "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json",
                ]),
                "PHASE31B_ROLE_VIEWS": json.dumps([]),
                "PHASE31B_ROLE_ENV": json.dumps(environment),
            },
            pass_fds=tuple(server_fds),
        )
        for server in self.channel_servers:
            server.close()
        self.writer = self.channel_clients["pipeline"]
        log("the accountant is starting")

    def channel(self, name: str) -> int:
        """The descriptor of one writer channel of the job."""
        if name not in self.channel_fds:
            raise KeyError(f"the writer channel {name} was never created")
        return self.channel_fds[name]

    def ping_channels(self) -> list[str]:
        """Send one real frame on EVERY writer channel and read its acknowledgement."""
        failures: list[str] = []
        for name in CHANNEL_ROLES:
            client = self.channel_clients[name]
            try:
                answer = client.operation("state", "")
                if answer.get("status") != "ACK":
                    failures.append(f"the channel {name} was refused")
            except Exception as error:
                failures.append(f"the channel {name} carries no accountant: {error}")
        return failures

    # ---- the roles ------------------------------------------------------------------------------
    def spawn_role(self, role: str, kind: str, command: list[str], fds: list[int],
                   repo_view: list[str] | None = None,
                   environment: dict[str, str] | None = None) -> subprocess.Popen[bytes]:
        """Spawn one role in its own mount, PID and, when it must not reach the network,
        its own network namespace."""
        argv = [
            sys.executable, SUPERVISOR,
            "--role", role,
            "--kind", kind,
            "--job", JOB,
            "--repo", REPO,
            "--accepted", self.accepted_a,
        ]
        for fd in fds:
            argv += ["--fd", str(fd)]
        argv += ["--", *command]
        child_environment = dict(os.environ)
        child_environment["PHASE31B_ROLE_REPO"] = json.dumps(repo_view or [])
        # The view of a role is the view of its KIND: every role of the same kind sees the
        # same paths and no other path.
        child_environment["PHASE31B_ROLE_VIEWS"] = json.dumps(ROLE_VIEWS.get(role, ROLE_VIEWS.get(kind, [])))
        child_environment["PHASE31B_ROLE_ENV"] = json.dumps(environment or {})
        process = subprocess.Popen(
            argv,
            env=child_environment,
            pass_fds=tuple(fds),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        self.roles.append(process)
        self.start_log_relay(role, process)
        return process

    def start_log_relay(self, role: str, process: subprocess.Popen[bytes]) -> None:
        """Forward the output of a role through the accountant.

        The role never holds a descriptor of a host file: its standard output and its
        standard error are pipes, and every persistent byte of them is prepaid by the
        accountant before it reaches the disk.
        """
        def relay(stream: Any, name: str) -> None:
            client = self.channel_clients["pipeline"]
            buffer = b""
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                buffer += chunk
                while len(buffer) >= 65536:
                    piece, buffer = buffer[:65536], buffer[65536:]
                    try:
                        client.operation("log", f"logs/{name}.log", piece)
                    except Exception as error:
                        self.log_failures.append(f"{name}: {error}")
                        return
            if buffer:
                try:
                    client.operation("log", f"logs/{name}.log", buffer)
                except Exception as error:
                    self.log_failures.append(f"{name}: {error}")
                    return

        for stream, name in ((process.stdout, f"{role}.out"), (process.stderr, f"{role}.err")):
            if stream is None:
                continue
            thread = threading.Thread(target=relay, args=(stream, name), daemon=True)
            thread.start()
            self.log_threads.append(thread)
            self.process_log_threads.setdefault(process.pid, []).append(thread)

    def wait_for(self, process: subprocess.Popen[bytes], label: str, role: str | None = None) -> int:
        """Wait for one role and return its exit code.

        The output of the role is prepaid and written by the accountant; the tail of the log
        of the role is reported so that a failure is readable.
        """
        code = process.wait()
        for thread in self.process_log_threads.get(process.pid, []):
            thread.join(timeout=10.0)
            if thread.is_alive():
                raise RuntimeError("a role log relay did not finish")
        if self.log_failures:
            raise RuntimeError("persistent log relay failed: " + "; ".join(self.log_failures))
        if code != 0:
            # The relay of the role writes the log through the accountant; the wait lets the
            # relay finish before the log is read.
            time.sleep(0.5)
            log(f"{label} failed with the exit code {code}")
            for name in (f"{role or label}.err.log", f"{role or label}.out.log"):
                path = os.path.join(self.write_root, "logs", name)
                if not os.path.exists(path):
                    continue
                with open(path, "r", encoding="utf-8", errors="replace") as handle:
                    tail = handle.read()[-4000:]
                if tail.strip():
                    log(f"the log of {name} ends with:\n{tail}")
        return code

    # ---- the snapshot ----------------------------------------------------------------------------
    def snapshot_sources(self) -> list[dict[str, Any]]:
        """Freeze the actual source closure of the boundary into the snapshot.

        The snapshot carries the sources of this stage, the accepted sources of the
        predecessor that the build compiles, the build tools and the pinned inputs. The
        build and the execution use the snapshot and never the live repository.
        """
        entries: list[dict[str, Any]] = []

        def freeze(source: str, relative: str) -> None:
            if not os.path.exists(source):
                raise SystemExit(f"the frozen source {relative} is missing")
            before = os.stat(source, follow_symlinks=False)
            if not os.path.isfile(source) or os.path.islink(source):
                raise RuntimeError("source snapshot requires a regular non-symlink file")
            with open(source, "rb") as handle:
                payload = handle.read(16 * 1024 * 1024 + 1)
            after = os.stat(source, follow_symlinks=False)
            if len(payload) > 16 * 1024 * 1024 or (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns) != (after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns):
                raise RuntimeError("source changed during snapshot or exceeded metadata bound")
            digest = hashlib.sha256(payload).hexdigest()
            self.writer.write_file(f"snapshot/{relative}", payload)
            entries.append({"relativePath": relative, "sha256": digest, "bytes": len(payload)})

        for relative in SNAPSHOT_FILES:
            freeze(os.path.join(REPO, relative), relative)
        for relative in self.source_closure():
            freeze(os.path.join(REPO, relative), relative)
        for directory in ("backend/node_modules/typescript", "backend/node_modules/@types/node"):
            base = os.path.join(REPO, directory)
            if not os.path.isdir(base):
                raise SystemExit(f"the frozen tool {directory} is missing")
            for current, directories, files in os.walk(base):
                directories.sort()
                for name in sorted(files):
                    absolute = os.path.join(current, name)
                    child = os.path.relpath(absolute, REPO).replace(os.sep, "/")
                    freeze(absolute, child)
        return entries

    @staticmethod
    def source_closure() -> list[str]:
        """The source files of this stage and of the accepted predecessor it compiles."""
        manifest_path = os.path.join(AUDIT, "147_PHASE_3_1B_INPUT_MANIFEST.json")
        with open(manifest_path, "r", encoding="utf-8") as handle:
            manifest = json.load(handle)
        for entry in manifest["acceptedASourceClosure"]:
            if entry["relativePath"].startswith("backend/src/") and digest_of(os.path.join(REPO,entry["relativePath"])) != entry["sha256"]:
                raise RuntimeError("accepted A source closure drift: " + entry["relativePath"])
        closure = [
            entry["relativePath"] for entry in manifest["acceptedASourceClosure"]
            if entry["relativePath"].startswith("backend/src/")
        ]
        library = "backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1"
        for current, directories, files in os.walk(os.path.join(REPO, library)):
            directories.sort()
            for name in sorted(files):
                absolute = os.path.join(current, name)
                closure.append(os.path.relpath(absolute, REPO).replace(os.sep, "/"))
        scripts = "backend/scripts/research/equity-leader-grid-backtest/risk-frontier"
        for name in sorted(os.listdir(os.path.join(REPO, scripts))):
            if name.startswith("elg-d1-network-"):
                closure.append(f"{scripts}/{name}")
        return sorted(set(closure))

    def copy_inputs(self) -> None:
        """Copy the pinned inputs of the stage into the write root."""
        for name, expected in PINNED.items():
            if name == "software-manifest.json":
                source = os.path.join(AUDIT, "phase31b-inputs", name)
            else:
                source = os.path.join(AUDIT, name)
            with open(source, "rb") as handle:
                payload = handle.read()
            if hashlib.sha256(payload).hexdigest() != expected:
                raise SystemExit(f"the bound input {name} drifted")
            if name == "software-manifest.json":
                # The software manifest lives in its own directory, so the derivation of
                # its path from the manifest of the stage is the same for every role.
                self.writer.write_file("inputs/phase31b-inputs/software-manifest.json", payload)
            else:
                self.writer.write_file(f"inputs/{name}", payload)
        with open(os.path.join(AUDIT, "phase31-inputs", "universe.json"), "rb") as handle:
            self.writer.write_file("inputs/phase31-inputs/universe.json", handle.read())
        for name in RUNTIME_SCRIPTS:
            with open(os.path.join(self.write_root, "snapshot", "backend/scripts/research/equity-leader-grid-backtest/risk-frontier", name), "rb") as handle:
                self.writer.write_file(f"runtime/{name}", handle.read())
        probe_evidence = []
        probe_summary = "/probe-evidence/probe-summary.json"
        if os.path.exists(probe_summary):
            with open(probe_summary, "rb") as handle:
                payload = handle.read()
            self.writer.write_file("reports/external-boundary-probe.json", payload)
            probe_evidence.append({
                "path": "probe-evidence/probe-summary.json",
                "sha256": hashlib.sha256(payload).hexdigest(),
                "bytes": len(payload),
            })
        self.writer.write_file(
            "reports/probe-evidence.json",
            (json.dumps({"schemaVersion": "fams.phase31b.probe-evidence.v1", "files": probe_evidence},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"),
        )

    def verify_writer_boundaries(self) -> None:
        """Exercise the real accountant channels before any SDK import, with zero forbidden writes."""
        results = []
        for role, relative, operation in [
            ("worker-producer", "evidence/envelopes/forbidden.bin", "open"),
            ("worker-verifier", "inputs/forbidden.bin", "open"),
            ("broker", "evidence/wire/not-the-ledger.bin", "open-append"),
            ("builder", "reports/forbidden.bin", "open"),
            ("acceptance", "runs/forbidden.bin", "open"),
            ("acceptance", "plan.json", "open"),
        ]:
            client = self.channel_clients[role]
            try:
                client.operation(operation, relative)
                raise RuntimeError("forbidden path was accepted: " + role + "/" + relative)
            except WriterRefusal:
                if os.path.exists(os.path.join(self.write_root, relative)):
                    raise RuntimeError("a rejected ACL operation wrote bytes")
                results.append({"role":role,"path":relative,"refused":True,"bytesWritten":0})
        relative = "reports/broker-report-0000.json"
        self.writer.open(relative)
        other = self.channel_clients["broker"]
        try:
            other.write(relative,0,b"forged")
            raise RuntimeError("cross-channel open-file ownership was bypassed")
        except WriterRefusal:
            if os.stat(self.write_root+"/"+relative).st_size != 0: raise RuntimeError("cross-channel refusal wrote bytes")
        frame = self.writer._frame("write",relative,0,b"once")
        self.writer._send(frame)
        try:
            self.writer._send(frame)
            raise RuntimeError("duplicate sequence was accepted")
        except WriterRefusal:
            if os.stat(self.write_root+"/"+relative).st_size != 4: raise RuntimeError("a replay wrote twice")
        self.writer.close(relative)
        results.append({"crossChannelRefused":True,"replayedSequenceRefused":True,"actualBytes":4})
        self.writer.write_file("reports/writer-boundaries.json", (json.dumps(results,sort_keys=True)+"\n").encode())

    # ---- the phases -----------------------------------------------------------------------------
    def build(self) -> int:
        """The budget build of this stage, from the frozen snapshot."""
        fd = self.channel("builder")
        # The builder runs the FROZEN copy of its own entry: the role never reaches the
        # live repository.
        command = [
            sys.executable, "-I", "-S", "-B",
            os.path.join(self.write_root, "snapshot", "backend", "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", "elg-d1-network-build.py"),
            *self.role_arguments([]),
        ]
        environment = {
            "PHASE31B_WRITE_ROOT": self.write_root,
            "PHASE31B_JOB_ID": self.job_id,
            "PHASE31B_WRITER_FD": str(fd),
            "PHASE31B_WRITER_SEQUENCE": str(self.channel_clients["builder"].sequence),
            "PHASE31B_SNAPSHOT_ROOT": os.path.join(self.write_root, "snapshot"),
        }
        process = self.spawn_role("builder", "builder", command, [fd], [], environment)
        return self.wait_for(process, "the builder", "builder")

    def create_plan(self) -> None:
        """Generate the plan in a network-disabled child, then durably store through the accountant."""
        base = self.write_root + "/snapshot/backend/build/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/"
        code = ("import {phase31bBuildPlan} from '" + base + "plan.js';"
                "import {phase31bReadUniverse} from '" + base + "universe.js';"
                "const u=phase31bReadUniverse('/work/phase31b/inputs/phase31-inputs/universe.json');"
                "process.stdout.write(JSON.stringify(phase31bBuildPlan(u.symbols.map(x=>x.symbol)))+'\\n');")
        child = self.spawn_role("planner", "worker", ["/usr/bin/node", "--input-type=module", "-e", code], [])
        if self.wait_for(child, "request planner", "planner") != 0:
            raise RuntimeError("request plan generation failed")
        with open(self.write_root + "/logs/planner.out.log", "rb") as handle:
            payload = handle.read(4 * 1024 * 1024 + 1)
        if len(payload) > 4 * 1024 * 1024:
            raise RuntimeError("request plan exceeded its metadata bound")
        json.loads(payload)
        self.writer.write_file("plan.json", payload)
        def identity(relative):
            value = os.stat(self.write_root + "/" + relative, follow_symlinks=False)
            return {"device":str(value.st_dev),"inode":str(value.st_ino),"nlink":value.st_nlink}
        binding = {"activationSha256":self.activation_sha256,"softwareManifestSha256":PINNED["software-manifest.json"],
            "planSha256":hashlib.sha256(payload).hexdigest(),"jobId":self.job_id,
            "sourceFilesSha256":digest_of(self.write_root+"/reports/source-files.json"),
            "buildManifestSha256":digest_of(self.write_root+"/reports/build-manifest.json"),
            "wireLedgerIdentity":identity("evidence/ledger/wire-ledger.jsonl"),"diskJournalIdentity":identity("disk-budget.jsonl")}
        self.writer.write_file("reports/resume-binding.json", (json.dumps(binding,sort_keys=True)+"\n").encode())

    def verify_resume_binding(self) -> None:
        """Resume only a frozen acquisition partial; never replace normalized or sealed output."""
        root = self.write_root
        with open(root+"/reports/resume-binding.json", encoding="utf-8") as handle:
            binding = json.load(handle)
        if binding["activationSha256"] != self.activation_sha256 or binding["softwareManifestSha256"] != PINNED["software-manifest.json"] or binding["jobId"] != self.job_id:
            raise RuntimeError("resume authority/plan/software identity mismatch")
        for relative, key in [("plan.json","planSha256"),("reports/source-files.json","sourceFilesSha256"),("reports/build-manifest.json","buildManifestSha256")]:
            if digest_of(root+"/"+relative) != binding[key]: raise RuntimeError("resume bound file drift: "+relative)
        for relative,key in [("evidence/ledger/wire-ledger.jsonl","wireLedgerIdentity"),("disk-budget.jsonl","diskJournalIdentity")]:
            st = os.stat(root+"/"+relative,follow_symlinks=False)
            if {"device":str(st.st_dev),"inode":str(st.st_ino),"nlink":st.st_nlink} != binding[key] or st.st_nlink != 1:
                raise RuntimeError("resume ledger physical identity drift")
        with open(root+"/reports/source-files.json") as handle:
            entries = json.load(handle)["files"]
        for entry in entries:
            if digest_of(root+"/snapshot/"+entry["relativePath"]) != entry["sha256"] or digest_of(REPO+"/"+entry["relativePath"]) != entry["sha256"]:
                raise RuntimeError("resume source snapshot differs from the original implementation")
        with open(root+"/reports/build-manifest.json") as handle:
            outputs = json.load(handle)["outputs"]
        for output in outputs:
            if digest_of(root+"/"+output["relativePath"]) != output["sha256"]: raise RuntimeError("resume build drift")
        if any(os.scandir(root+"/runs")): raise RuntimeError("sealed/reserved candidate cannot resume")
        for side in ["producer","verifier"]:
            directory = root+"/roots/"+side
            if os.path.isdir(directory) and any(x.name != "isolation-sentinel" for x in os.scandir(directory)):
                raise RuntimeError("resume is restricted to the acquisition boundary before normalization")
        log("explicit original-job resume verified; disk and wire debits are retained")

    def run_resume_probe(self, fd: int) -> int:
        with open(self.write_root+"/plan.json") as handle: plan = json.load(handle)
        frames = [(plan["calendar"],"execute"),(plan["units"][0],"execute"),(plan["calendar"],"shutdown")]
        results = []
        for sequence,(unit,operation) in enumerate(frames):
            frame = {"schemaVersion":"fams.phase31b.ipc.v1","jobId":self.job_id,"activationSha256":self.activation_sha256,
                "planSha256":plan["planSha256"],"sequence":sequence,"logicalId":unit["logicalId"],"operation":operation,"args":unit["args"]}
            os.write(fd,(json.dumps(frame)+"\n").encode())
            response = b""
            while b"\n" not in response:
                chunk = os.read(fd,65536)
                if not chunk: raise RuntimeError("resume probe broker ended")
                response += chunk
                if len(response)>1024*1024: raise RuntimeError("resume probe IPC bound")
            answer = json.loads(response)
            if answer["status"] != "OK": raise RuntimeError("resume probe rejected: "+str(answer))
            results.append(answer)
        name = "reports/resume-probe-" + ("resumed" if self.resume else "initial") + ".json"
        self.writer.write_file(name,(json.dumps({"resume":self.resume,"results":results},sort_keys=True)+"\n").encode())
        return 0

    def activation_name(self) -> str:
        """The name of the activation receipt of this attempt."""
        return os.path.basename(self.activation)

    def role_arguments(self, extra: list[str]) -> list[str]:
        """The mandatory arguments of a role, taken from the copied inputs."""
        return [
            "--contract", os.path.join(INPUTS, "146_PHASE_3_1B_NETWORK_BOUNDARY_CONTRACT.md"),
            "--manifest", os.path.join(INPUTS, "147_PHASE_3_1B_INPUT_MANIFEST.json"),
            "--activation", os.path.join(INPUTS, self.activation_name()),
            "--out", self.out,
            *extra,
        ]

    def run_suite(self, name: str, extra: list[str]) -> int:
        """Run one compiled suite as a restricted role."""
        command = [
            "/usr/bin/node",
            os.path.join(self.write_root, "snapshot", "backend", "build", "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", name),
            *self.role_arguments(extra),
        ]
        process = self.spawn_role(name.replace(".js", ""), "suite", command, [])
        return self.wait_for(process, name, name.replace(".js", ""))

    def pick_port(self) -> int:
        """Reserve a port of the private loopback of the job."""
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
        probe.close()
        return int(port)

    def start_provider(self, port: int) -> None:
        """Start the private fixture provider."""
        command = [
            sys.executable, "-I", "-S", "-B",
            os.path.join(self.write_root, "runtime", "elg-d1-network-fake-provider.py"),
            "--port", str(port),
        ]
        self.spawn_role("provider", "provider", command, [])

    def start_broker(self, port: int, ipc_fd: int) -> None:
        """Start the trusted broker."""
        writer_fd = self.channel("broker")
        command = [
            "/software/system/usr/bin/python3.12", "-I", "-S", "-B",
            os.path.join(self.write_root, "runtime", "elg-d1-network-broker.py"),
            "--job-id", self.job_id,
            "--plan", PLAN_PATH,
            "--endpoint-host", "127.0.0.1",
            "--endpoint-port", str(port),
            "--writer-fd", str(writer_fd),
            "--ipc-fd", str(ipc_fd),
            "--wire-budget", "10000",
            "--clock", "injected",
            *(["--resume"] if self.resume else []),
            "--software-manifest-sha256", PINNED["software-manifest.json"],
            "--software-site", "/software/site",
            "--writer-sequence", str(self.channel_clients["broker"].sequence),
            "--activation-sha256", self.activation_sha256,
        ]
        environment = {
            "PHASE31B_WRITE_ROOT": self.write_root,
            "PHASE31B_JOB_ID": self.job_id,
        }
        self.broker_process = self.spawn_role("broker", "broker", command, [writer_fd, ipc_fd], [], environment)

    def serve_control(self, fd: int, process: subprocess.Popen[bytes]) -> dict[str, Any]:
        """Serve the control channel of the acceptance suite.

        The wait is BOUNDED: when the acceptance suite dies without a request, the wait ends
        with a refusal instead of blocking the job forever.
        """
        buffer = b""
        while b"\n" not in buffer:
            ready, _, _ = select.select([fd], [], [], 0.5)
            if not ready:
                if process.poll() is not None:
                    return {"status": "FAILED", "reason": "the acceptance suite ended without a control request"}
                continue
            chunk = os.read(fd, 65536)
            if not chunk:
                return {"status": "FAILED", "reason": "the control channel was closed"}
            buffer += chunk
        line, _, _ = buffer.partition(b"\n")
        request = json.loads(line.decode("utf-8"))
        if request.get("command") != "spawn-workers":
            answer = {"status": "FAILED", "reason": "the unknown control command"}
        else:
            self.verify_worker_probe_positive_control()
            producer = self.spawn_worker("producer")
            verifier = self.spawn_worker("verifier")
            third = 1
            if producer == 0 and verifier == 0:
                command = ["/usr/bin/node", os.path.join(self.write_root, "snapshot/backend/build/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-network-prepublication-readback.js"), *self.role_arguments([])]
                child = self.spawn_role("prepublication-readback", "readback", command, [])
                third = self.wait_for(child, "prepublication third readback", "prepublication-readback")
            answer = {
                "status": "OK" if producer == 0 and verifier == 0 and third == 0 else "FAILED",
                "exitCodes": {"producer": producer, "verifier": verifier, "thirdReadback": third},
            }
        os.write(fd, (json.dumps(answer, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"))
        return answer

    def broker_worker_pid(self) -> int:
        parent = self.broker_process.pid
        with open(f"/proc/{parent}/task/{parent}/children", "r", encoding="ascii") as handle:
            children = handle.read(4096).split()
        if len(children) != 1:
            raise RuntimeError("broker child process identity is not unique")
        return int(children[0])

    def run_budget_probe(self) -> int:
        """Two real isolated processes contend for one accountant's last paid write."""
        assignments = [("credit-broker","broker","evidence/wire/last-credit.bin"),
                       ("credit-worker","worker-producer","roots/producer/last-credit.bin")]
        for _,channel,relative in assignments:
            self.channel_clients[channel].open(relative)
        self.writer.operation("fixture-last-credit", "")
        children = []
        gate_read, gate_write = os.pipe()
        ready_read, ready_write = os.pipe()
        code = ("import importlib.util,os,json;"
                "s=importlib.util.spec_from_file_location('w','/work/phase31b/runtime/elg-d1-network-writer.py');"
                "m=importlib.util.module_from_spec(s);s.loader.exec_module(m);"
                "c=m.WriterClient(int(os.environ['WRITER_FD']),os.environ['JOB_ID'],os.environ['BOUND_ROLE'],int(os.environ['WRITER_SEQ']));"
                "p=os.environ['TARGET'];ok=False;os.write(int(os.environ['READY_FD']),b'r');os.read(int(os.environ['GATE_FD']),1)\n"
                "try:\n c.write(p,0,b'x'*4096);ok=True\n"
                "except m.WriterRefusal: pass\n"
                "c.close(p);print(json.dumps({'ack':ok,'role':os.environ['BOUND_ROLE']}))")
        for role,channel,relative in assignments:
            fd = self.channel(channel)
            child = self.spawn_role(role,"worker",["/usr/bin/python3","-I","-S","-B","-c",code],[fd,gate_read,ready_write],[],{
                "WRITER_FD":str(fd),"JOB_ID":self.job_id,"BOUND_ROLE":channel,
                "WRITER_SEQ":str(self.channel_clients[channel].sequence),"TARGET":relative,"READY_FD":str(ready_write),"GATE_FD":str(gate_read)})
            children.append((role,child,relative))
        os.close(ready_write); os.close(gate_read)
        ready = b""
        while len(ready)<2:
            chunk = os.read(ready_read,2-len(ready))
            if not chunk: raise RuntimeError("a contender died before the simultaneous release")
            ready += chunk
        os.write(gate_write,b"go")
        os.close(gate_write); os.close(ready_read)
        outcomes = []
        for role,child,relative in children:
            if self.wait_for(child,"last-credit contender",role) != 0: raise RuntimeError("resource probe process failed")
            with open(self.write_root+"/logs/"+role+".out.log") as handle: result=json.load(handle)
            result["actualBytes"] = os.stat(self.write_root+"/"+relative).st_size
            outcomes.append(result)
        if sum(x["ack"] for x in outcomes) != 1 or sorted(x["actualBytes"] for x in outcomes) != [0,4096]:
            raise RuntimeError("last-credit race violated no-unpaid-write invariant")
        self.writer.write_file("reports/last-credit-proof.json",(json.dumps({"outcomes":outcomes,"oneWinner":True,"rejectedBytes":0,"readyBeforeRelease":len(ready)},sort_keys=True)+"\n").encode())
        return 0

    def verify_worker_probe_positive_control(self) -> None:
        command = ["/usr/bin/node", self.write_root + "/snapshot/backend/build/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-network-worker.js", "producer"]
        child = self.spawn_role("worker-boundary-control", "boundary-control", command, [], [], {
            "PHASE31B_PROBE_ONLY":"1", "PHASE31B_FIXTURE_PORT":str(self.fixture_port),
            "PHASE31B_SIBLING_PID":str(self.broker_worker_pid()),
        })
        code = self.wait_for(child,"deliberately relaxed worker positive control","worker-boundary-control")
        with open(self.write_root + "/logs/worker-boundary-control.out.log", "rb") as handle:
            payload = handle.read(1024*1024+1)
        if len(payload)>1024*1024:
            raise RuntimeError("oversized worker control")
        boundary = json.loads(payload)["boundary"]
        expected = ["the sibling root is not mapped", "the private network refuses a connection", "the sibling process root is not mapped", "the sibling descriptor directory is not mapped"]
        if code != 1 or any(boundary[name]["refused"] for name in expected):
            raise RuntimeError("the worker probes failed to detect deliberately relaxed isolation")
        self.writer.write_file("reports/worker-boundary-positive-control.json", payload)

    def spawn_worker(self, role: str) -> int:
        """Spawn one restricted worker role.

        The acceptance suite never holds the writer descriptor of a worker: the job
        infrastructure starts the role and hands the descriptor to the role itself.
        """
        fd = self.channel(f"worker-{role}")
        parameters_path = os.path.join(self.write_root, "reports", f"worker-{role}-params.json")
        if not os.path.exists(parameters_path):
            log(f"the acceptance suite wrote no parameters for the {role} role")
            return 1
        with open(parameters_path, "r", encoding="utf-8") as handle:
            parameters = json.load(handle)
        command = [
            "/usr/bin/node",
            os.path.join(self.write_root, "snapshot", "backend", "build", "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", "elg-d1-network-worker.js"),
            role,
        ]
        environment = {
            "PHASE31B_WRITE_ROOT": self.write_root,
            "PHASE31B_JOB_ID": self.job_id,
            "PHASE31B_WRITER_FD": str(fd),
            "PHASE31B_WRITER_SEQUENCE": str(self.channel_clients[f"worker-{role}"].sequence),
            "PHASE31B_FIXTURE_PORT": str(self.fixture_port),
            "PHASE31B_SIBLING_PID": str(self.broker_worker_pid()),
        }
        process = self.spawn_role(f"worker-{role}", "worker", command, [fd], [], environment)
        return self.wait_for(process, f"the {role} role", f"worker-{role}")

    def run_acceptance(self, mode: str, ipc_fd: int) -> tuple[int, str]:
        """Run the acceptance suite and return its exit code and the published candidate."""
        writer_fd = self.channel("acceptance")
        control_server, control_client = socket.socketpair()
        os.set_inheritable(control_client.fileno(), True)
        self.channels.append(control_server)
        self.channels.append(control_client)
        command = [
            "/usr/bin/node",
            os.path.join(self.write_root, "snapshot", "backend", "build", "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", "elg-d1-network-acceptance.js"),
            "--mode", mode,
            *self.role_arguments([]),
        ]
        environment = {
            "PHASE31B_WRITE_ROOT": self.write_root,
            "PHASE31B_JOB_ID": self.job_id,
            "PHASE31B_IPC_FD": str(ipc_fd),
            "PHASE31B_WRITER_FD": str(writer_fd),
            "PHASE31B_WRITER_SEQUENCE": str(self.channel_clients["acceptance"].sequence),
            "PHASE31B_CONTROL_FD": str(control_client.fileno()),
            "PHASE31B_ATTEMPT": self.attempt,
            "PHASE31B_FINAL_JOB": self.final_job_id,
        }
        process = self.spawn_role(
            "acceptance", "acceptance", command,
            [writer_fd, ipc_fd, control_client.fileno()], [], environment,
        )
        control_client.close()
        self.serve_control(control_server.fileno(), process)
        control_server.close()
        code = self.wait_for(process, "the acceptance suite")
        return code, self.read_candidate()

    def read_candidate(self) -> str:
        """The published candidate of the attempt, read from the runs root."""
        runs = os.path.join(self.write_root, "runs", "PHASE31B-PROVIDER-BOUNDARY", self.attempt)
        if not os.path.isdir(runs):
            return ""
        for name in sorted(os.listdir(runs)):
            if name.startswith(".publish-"):
                continue
            if os.path.isdir(os.path.join(runs, name)):
                return os.path.join(runs, name)
        return ""

    def run_readback(self, candidate: str) -> int:
        """Run the independent read-back in a new restricted process."""
        command = [
            "/usr/bin/node",
            os.path.join(self.write_root, "snapshot", "backend", "build", "scripts", "research",
                         "equity-leader-grid-backtest", "risk-frontier", "elg-d1-network-readback.js"),
            "--candidate", candidate,
            *self.role_arguments([]),
        ]
        process = self.spawn_role("readback", "readback", command, [])
        return self.wait_for(process, "the read-back", "readback")

    # ---- the orchestration ------------------------------------------------------------------------
    def run(self) -> int:
        """Execute the phase of the attempt."""
        self.verify_authority()
        if self.resume:
            self.verify_resume_binding()
        self.start_accountant()
        # The accountant verifies the accepted predecessor and copies the software before it
        # serves its channels, so the handshake waits for it.
        deadline = time.monotonic() + 600.0
        channel_failures = ["the accountant did not answer the handshake"]
        while time.monotonic() < deadline:
            if self.accountant_process is not None and self.accountant_process.poll() is not None:
                raise RuntimeError("the accountant exited before serving channels")
            channel_failures = self.ping_channels()
            if not channel_failures:
                break
            time.sleep(2.0)
        if channel_failures:
            for failure in channel_failures:
                log(failure)
            return 2
        log("every writer channel is served by the accountant")
        if not self.resume:
            # Runtime copies are derived from this frozen source view, never re-read from live files.
            self.snapshot_manifest = self.snapshot_sources()
            self.copy_inputs()
            self.verify_writer_boundaries()
            self.writer.write_file("reports/bootstrap-execution.json", (json.dumps({
                "schemaVersion":"fams.phase31b.bootstrap-execution.v1",
                "accountantNodeTextSha256":hashlib.sha256(accountant_module.ACCOUNTANT_BOOTSTRAP.encode()).hexdigest(),
                "accountantArgv":["/usr/bin/node","-e","<bound accountantNodeTextSha256>"],
                "pipelineArgv":sys.argv,"jobId":self.job_id,
                "nativeRoot":os.environ["PHASE31B_NATIVE_ROOT"],
                "attachment":{"device":os.environ["PHASE31B_NATIVE_DEVICE"],"inode":os.environ["PHASE31B_NATIVE_INODE"]},
            },sort_keys=True)+"\n").encode())
            log(f"the source snapshot carries {len(self.snapshot_manifest)} files")
            self.writer.write_file(
                "reports/source-files.json",
                (json.dumps({"schemaVersion": "fams.phase31b.source-files.v1", "files": self.snapshot_manifest},
                             ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"),
            )
            if self.phase == "budget-probe":
                return self.run_budget_probe()
            code = self.build()
            if code != 0:
                return code
            unit = self.run_suite("elg-d1-network-unit.js", [])
            if unit != 0: return unit
            integration = self.run_suite("elg-d1-network-integration.js", [])
            if integration != 0: return integration
            if self.phase == "targeted": return 0
            self.create_plan()
        mode = "rehearsal" if self.phase == "rehearsal" else "final"
        port = self.pick_port()
        self.fixture_port = port
        if not self.resume:
            self.writer.write_file("roots/producer/isolation-sentinel", b"producer\n")
            self.writer.write_file("roots/verifier/isolation-sentinel", b"verifier\n")
            self.writer.write_file("reports/isolation-sibling-sentinel", b"broker-parent-view\n")
        broker_end, acceptance_end = socket.socketpair()
        os.set_inheritable(acceptance_end.fileno(), True)
        self.channels.append(broker_end)
        self.channels.append(acceptance_end)
        self.start_provider(port)
        time.sleep(1.0)
        self.start_broker(port, broker_end.fileno())
        broker_end.close()
        time.sleep(1.0)
        if self.phase == "resume-probe":
            return self.run_resume_probe(acceptance_end.fileno())
        code, candidate = self.run_acceptance(mode, acceptance_end.fileno())
        if code != 0:
            return code
        if not candidate:
            log("the acceptance suite published no candidate")
            return 1
        return self.run_readback(candidate)

    def shutdown(self) -> None:
        """Stop the roles and the accountant; the partial evidence stays visible.

        Every role is terminated and then KILLED, so the scope of the job never keeps a
        descendant alive after the pipeline has ended.
        """
        processes = list(self.roles)
        if self.accountant_process is not None:
            processes.append(self.accountant_process)
        for process in processes:
            if process.poll() is None:
                try:
                    process.terminate()
                except OSError:
                    pass
        deadline = time.monotonic() + 2.0
        for process in processes:
            remaining = max(0.0, deadline - time.monotonic())
            try:
                process.wait(timeout=remaining)
            except subprocess.TimeoutExpired:
                try:
                    process.kill()
                except OSError:
                    pass
            except OSError:
                pass
        for channel in self.channels:
            try:
                channel.close()
            except OSError:
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description="the fixed pipeline of the boundary")
    parser.add_argument("--phase", required=True, choices=["targeted", "rehearsal", "final", "resume-probe", "budget-probe"])
    parser.add_argument("--contract", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--activation", required=True)
    parser.add_argument("--precheck", default="")
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args()
    pipeline = Pipeline(arguments)
    try:
        return pipeline.run()
    finally:
        pipeline.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
