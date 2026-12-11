#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the builder of the stage.

The builder compiles the TypeScript of the stage with the FROZEN compiler of the
accepted predecessor. It never installs a dependency, it never downloads anything and it
never writes a persistent file of the job: the compiler writes into the private
temporary view of its own role and every compiled artifact is handed to the accountant,
which is the only writer of the job.

The builder records the manifest of the build: the digest of every input file and the
digest of every output file. The manifest enters the source context of the candidate.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from typing import Any

sys.dont_write_bytecode = True


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest_of_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            block = handle.read(1024 * 1024)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="the builder of the acquisition stage")
    parser.add_argument("--project", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--ledger-fd", type=int, required=True)
    arguments = parser.parse_args()

    # The compiler writes into the private temporary view of the role. Nothing of the
    # job is written by the compiler itself.
    work = os.path.join(arguments.out, ".build")
    if os.path.exists(work):
        shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work, exist_ok=True)
    command = [
        "node",
        "node_modules/typescript/bin/tsc",
        "--project",
        arguments.project,
        "--outDir",
        work,
        "--noEmitOnError",
        "--listFiles",
    ]
    # Ask the frozen compiler for its transitive input set, then copy exactly
    # those bytes to disposable memory before emitting. Compilation never reads
    # mutable repository sources after this point.
    discovery=subprocess.run(command[:]+['--listFilesOnly'],capture_output=True)
    if discovery.returncode:
        sys.stderr.buffer.write(discovery.stdout+discovery.stderr);return discovery.returncode
    listed=[line.strip() for line in discovery.stdout.decode().splitlines() if line.strip().startswith('/repo/backend/')]
    extras=['tsconfig.json','tsconfig.elg-d1-acquisition.json','package.json',
            'node_modules/typescript/package.json','node_modules/typescript/bin/tsc',
            'node_modules/typescript/lib/tsc.js','node_modules/typescript/lib/_tsc.js',
            'node_modules/@types/node/package.json','node_modules/undici-types/package.json']
    selected=set(listed)
    selected.update('/repo/backend/'+p for p in extras if os.path.isfile('/repo/backend/'+p))
    inputs=[];staged='/tmp/phase31c-input/backend'
    os.makedirs(staged,exist_ok=True)
    for absolute in sorted(selected):
        relative=os.path.relpath(absolute,'/repo/backend')
        if relative.startswith('../') or not os.path.isfile(absolute):raise RuntimeError('build_input_missing:'+absolute)
        payload=open(absolute,'rb').read();target=os.path.join(staged,relative)
        os.makedirs(os.path.dirname(target),exist_ok=True)
        with open(target,'xb') as handle:handle.write(payload)
        inputs.append({'path':relative,'bytes':len(payload),'sha256':hashlib.sha256(payload).hexdigest()})
    command[command.index('--project')+1]=os.path.join(staged,'tsconfig.elg-d1-acquisition.json')
    completed = subprocess.run(command,cwd=staged,capture_output=True)
    stdout = completed.stdout.decode('utf-8','replace');stderr=completed.stderr.decode('utf-8','replace')
    if completed.returncode:
        sys.stderr.write(stdout+stderr);return completed.returncode

    outputs: list[dict[str, Any]] = []
    for root, _directories, files in os.walk(work):
        for name in sorted(files):
            absolute = os.path.join(root, name)
            relative = os.path.relpath(absolute, work).replace(os.sep, "/")
            with open(absolute, "rb") as handle:
                payload = handle.read()
            outputs.append({
                "path": f"build/{relative}",
                "bytes": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            })
    outputs.sort(key=lambda item: str(item["path"]))

    revision=hashlib.sha256(canonical(outputs).encode()).hexdigest()[:20]
    build_prefix="build/"+revision
    for output in outputs:
        output["path"]=build_prefix+"/"+output["path"][len("build/"):]
    manifest = {
        "schemaVersion": "phase31c.build-manifest.v1",
        "stageId": "PHASE31C-DIAGNOSTIC-ACQUISITION",
        "attempt": "CODEX_FIX",
        "buildPrefix": build_prefix,
        "project": arguments.project,
        "compiler": "the frozen typescript of the accepted predecessor",
        "outputs": outputs,
        "inputs": inputs,
    }
    document = (canonical(manifest) + "\n").encode("utf-8")
    sys.stdout.write(canonical({
        "ok": True,
        "buildPrefix": build_prefix,
        "outputCount": len(outputs),
        "inputCount": len(inputs),
        "manifestSha256": hashlib.sha256(document).hexdigest(),
    }) + "\n")
    # The compiled artifacts are handed to the accountant through the writer channel of
    # the job. The channel is the inherited descriptor of the builder.
    sys.stdout.flush()
    for output in outputs:
        absolute = os.path.join(work, output["path"][len(build_prefix)+1:])
        with open(absolute, "rb") as handle:
            payload = handle.read()
        write_to_accountant(arguments.ledger_fd, output["path"], payload)
    write_to_accountant(arguments.ledger_fd, "reports/build-manifest.json", document)
    return 0


_WRITER: Any = None

def write_to_accountant(descriptor: int, relative_path: str, payload: bytes) -> None:
    global _WRITER
    if _WRITER is None:
        import importlib.util
        spec=importlib.util.spec_from_file_location("elg_d1_ipc",os.path.join(os.path.dirname(__file__),"elg-d1-acquisition-ipc.py"))
        ipc=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ipc)
        _WRITER=ipc.AccountantChannel(descriptor)
    _WRITER.write(relative_path,payload)


#: The source files of the stage that enter the build manifest.
SOURCE_FILES = (
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/counting.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/counting.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.ts",
    "src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/index.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-acceptance.ts",
    "scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-readback.ts",
    "tsconfig.elg-d1-acquisition.json",
)


if __name__ == "__main__":
    raise SystemExit(main())
