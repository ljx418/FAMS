#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the budget build of the boundary.

The build follows the accepted compiler broker pattern of the predecessor and it closes the
snapshot execution of finding F02: the compiler NEVER materializes a file. Its write
callback hands the bytes to this broker, the broker forwards them to the accountant, the
accountant debits the durable credit BEFORE it writes, and the compiler only continues when
the accountant has acknowledged the durable write.

The build compiles the FROZEN SNAPSHOT of the source closure and not the live repository,
and it verifies that the snapshot is stable before and after the compilation.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))

# The fixed compiler program. It emits through its write callback and it never writes.
COMPILER = r"""
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const requestFd = Number(process.env.PHASE31B_BUILD_REQUEST_FD);
const replyFd = Number(process.env.PHASE31B_BUILD_RESPONSE_FD);
const configPath = process.env.PHASE31B_TSCONFIG;
const outDir = process.env.PHASE31B_BUILD_OUTDIR;
const ts = require(process.env.PHASE31B_TYPESCRIPT);

function writeAll(buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const written = fs.writeSync(requestFd, buffer, offset, buffer.length - offset, null);
    if (written <= 0) throw new Error('the compiler request was not written completely');
    offset += written;
  }
}

function awaitAck() {
  const reply = Buffer.alloc(1);
  if (fs.readSync(replyFd, reply, 0, 1, null) !== 1 || reply[0] !== 49) {
    throw new Error('BLOCKED_RESOURCE the accountant refused a compiler write');
  }
}

const formatHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: () => path.dirname(configPath),
  getNewLine: () => '\n',
};

const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
if (configFile.error) {
  process.stderr.write(ts.formatDiagnostics([configFile.error], formatHost));
  process.exit(1);
}
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(configPath));
parsed.options.outDir = outDir;
parsed.options.declaration = false;
parsed.options.declarationMap = false;
parsed.options.sourceMap = false;
parsed.options.incremental = false;
parsed.options.noEmit = false;
const program = ts.createProgram(parsed.fileNames, parsed.options);
const emitResult = program.emit(undefined, (fileName, text, byteOrderMark) => {
  const relative = path.relative(outDir, fileName);
  const body = Buffer.from(text, 'utf8');
  const payload = byteOrderMark ? Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), body]) : body;
  writeAll(Buffer.from(JSON.stringify({ path: relative, bytes: payload.length }) + '\n', 'utf8'));
  writeAll(payload);
  awaitAck();
});
const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
if (diagnostics.length > 0) {
  process.stderr.write(ts.formatDiagnostics(diagnostics, formatHost));
  process.exit(1);
}
"""


def _load(module_name: str, file_name: str) -> Any:
    specification = importlib.util.spec_from_file_location(module_name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(specification)
    assert specification.loader is not None
    specification.loader.exec_module(module)
    return module


writer_module = _load("phase31b_writer", "elg-d1-network-writer.py")
WriterClient = writer_module.WriterClient


def digest_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


def snapshot_digests(root: str) -> dict[str, str]:
    """The digests of every source file of the frozen snapshot."""
    digests: dict[str, str] = {}
    for current, directories, files in os.walk(root):
        directories.sort()
        for name in sorted(files):
            absolute = os.path.join(current, name)
            relative = os.path.relpath(absolute, root).replace(os.sep, "/")
            digests[relative] = digest_of(absolute)
    return digests


def main() -> int:
    parser = argparse.ArgumentParser(description="the budget build of the boundary")
    parser.add_argument("--contract", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--activation", required=True)
    parser.add_argument("--precheck", default="")
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args()

    write_root = os.environ.get("PHASE31B_WRITE_ROOT", "/work/phase31b")
    snapshot_root = os.environ.get("PHASE31B_SNAPSHOT_ROOT", os.path.join(write_root, "snapshot"))
    writer_fd = int(os.environ.get("PHASE31B_WRITER_FD", "-1"))
    if writer_fd < 0:
        sys.stderr.write("[build] the build has no writer channel\n")
        return 2
    writer = WriterClient(
        writer_fd,
        os.environ.get("PHASE31B_JOB_ID", "phase31b-job"),
        "builder",
        int(os.environ.get("PHASE31B_WRITER_SEQUENCE", "0")),
    )

    tsconfig = os.path.join(snapshot_root, "backend", "tsconfig.elg-d1-network.json")
    typescript = os.path.join(snapshot_root, "backend", "node_modules", "typescript", "lib", "typescript.js")
    out_dir = os.path.join(snapshot_root, "backend", "build")
    for required in (tsconfig, typescript):
        if not os.path.exists(required):
            sys.stderr.write(f"[build] the frozen tool {required} is missing\n")
            return 1

    before = snapshot_digests(os.path.join(snapshot_root, "backend", "src"))
    before_scripts = snapshot_digests(os.path.join(snapshot_root, "backend", "scripts"))

    request_read, request_write = os.pipe()
    reply_read, reply_write = os.pipe()
    environment = {
        "PATH": "/usr/bin:/bin",
        "HOME": "/tmp",
        "TMPDIR": "/tmp",
        "LANG": "C.UTF-8",
        "LC_ALL": "C.UTF-8",
        "NODE_OPTIONS": "--max-old-space-size=1024",
        "PHASE31B_BUILD_REQUEST_FD": str(request_write),
        "PHASE31B_BUILD_RESPONSE_FD": str(reply_read),
        "PHASE31B_TSCONFIG": tsconfig,
        "PHASE31B_BUILD_OUTDIR": out_dir,
        "PHASE31B_TYPESCRIPT": typescript,
    }
    # The compiler runs INSIDE the frozen snapshot: its working directory is the backend
    # directory of the snapshot, so the type roots and the module resolution are the ones of
    # the snapshot and never the ones of the live repository.
    snapshot_backend = os.path.join(snapshot_root, "backend")
    os.chdir(snapshot_backend)
    child = subprocess.Popen(
        ["/usr/bin/node", "-e", COMPILER],
        pass_fds=(request_write, reply_read),
        env=environment,
        cwd=snapshot_backend,
    )
    os.close(request_write)
    os.close(reply_read)
    outputs: list[dict[str, Any]] = []
    refused = False
    try:
        with os.fdopen(request_read, "rb") as stream:
            while True:
                line = stream.readline(1024 * 1024 + 1)
                if not line:
                    break
                if len(line) > 1024 * 1024 or not line.endswith(b"\n"):
                    raise ValueError("invalid compiler request frame")
                header = json.loads(line)
                payload = stream.read(int(header["bytes"]))
                if len(payload) != int(header["bytes"]):
                    raise ValueError("the compiler request is truncated")
                relative = f"snapshot/backend/build/{header['path']}"
                answer = writer.write_file(relative, payload)
                outputs.append({
                    "relativePath": relative,
                    "bytes": len(payload),
                    "sha256": hashlib.sha256(payload).hexdigest(),
                    "accountantDigest": answer.get("fileSha256", ""),
                })
                os.write(reply_write, b"1")
    except Exception as error:
        refused = True
        sys.stderr.write(f"[build] the accountant refused a compiler write: {error}\n")
        try:
            os.write(reply_write, b"0")
        except OSError:
            pass
    finally:
        try:
            os.close(reply_write)
        except OSError:
            pass
    code = child.wait()
    if refused or code != 0:
        return code if code != 0 else 2
    if not outputs:
        sys.stderr.write("[build] the compilation produced no file\n")
        return 1

    after = snapshot_digests(os.path.join(snapshot_root, "backend", "src"))
    after_scripts = snapshot_digests(os.path.join(snapshot_root, "backend", "scripts"))
    drift = sorted(
        key for key in set(before) | set(after)
        if before.get(key) != after.get(key)
    )
    if drift:
        sys.stderr.write(f"[build] the frozen snapshot changed during the build: {drift[:5]}\n")
        return 1

    writer.write_file(
        "snapshot/backend/build/package.json",
        (json.dumps({"type": "module"}, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"),
    )
    manifest = {
        "schemaVersion": "fams.phase31b.build-manifest.v1",
        "compiler": {
            "path": "backend/node_modules/typescript/lib/typescript.js",
            "sha256": digest_of(typescript),
            "packageSha256": digest_of(os.path.join(snapshot_root, "backend", "node_modules", "typescript", "package.json")),
        },
        "tsconfig": {
            "path": "backend/tsconfig.elg-d1-network.json",
            "sha256": digest_of(tsconfig),
        },
        "accounting": {
            "rule": "the compiler write callback hands every byte to the accountant; the accountant debits the durable credit before it writes and acknowledges only after the write is durable",
            "temporaryBuildDirectory": "none; the compiler never materializes a file",
        },
        "snapshotStability": {
            "sourcesBefore": len(before),
            "sourcesAfter": len(after),
            "scriptsBefore": len(before_scripts),
            "scriptsAfter": len(after_scripts),
            "drift": drift,
        },
        "outputs": outputs,
        "outputCount": len(outputs),
        "outputBytes": sum(item["bytes"] for item in outputs),
    }
    writer.write_file(
        "reports/build-manifest.json",
        (json.dumps(manifest, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"),
    )
    sys.stderr.write(f"[build] {len(outputs)} outputs are durable\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
