#!/usr/bin/env python3
"""Offline compiler write broker. A durable debit ACK precedes every actual compiler write.

Runs the pinned TypeScript CLI, not another compiler. IPC is local inherited pipes, no sockets.
The journal format is the same strict serial prepaid journal consumed by budget.ts.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys

sys.dont_write_bytecode = True

LIMIT = 24 * 1024**3
JOURNAL = Path('/work/phase31/disk-budget.jsonl')
MAX_ROW = 1024**2

def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n').encode('utf-8')

def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as handle:
        for block in iter(lambda: handle.read(65536), b''):
            h.update(block)
    return h.hexdigest()

def reserve(requested: int, what: str, limit: int) -> int:
    if type(requested) is not int or requested < 0 or len(what) > 4096 or not what:
        raise ValueError('invalid bootstrap reservation')
    seq = spent = 0
    identity = None
    if JOURNAL.exists():
        fd = os.open(JOURNAL, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as handle:
            before = os.fstat(handle.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
                raise ValueError('invalid bootstrap budget identity')
            while line := handle.readline(MAX_ROW + 1):
                if len(line) > MAX_ROW or not line.endswith(b'\n'):
                    raise ValueError('partial/oversized bootstrap budget record')
                row = json.loads(line)
                if set(row) != {'seq', 'bytes', 'spentAfter', 'what'} or any(type(row[key]) is not int for key in ('seq', 'bytes', 'spentAfter')):
                    raise ValueError('invalid bootstrap budget fields')
                if row['seq'] != seq or row['bytes'] <= 0 or row['spentAfter'] != spent + row['bytes'] or row['spentAfter'] > limit or not isinstance(row['what'], str) or not row['what']:
                    raise ValueError('invalid bootstrap budget sequence/arithmetic')
                seq += 1
                spent = row['spentAfter']
            after = os.fstat(handle.fileno())
            identity = (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns)
            if identity != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                raise ValueError('bootstrap budget changed during inspection')
    charge = requested
    for _ in range(12):
        row = {'seq': seq, 'bytes': charge, 'what': what, 'spentAfter': spent + charge}
        data = canonical(row)
        total = requested + len(data)
        if total == charge:
            break
        charge = total
    else:
        raise ValueError('bootstrap debit did not converge')
    if spent + charge > limit:
        raise MemoryError('BLOCKED_RESOURCE compiler write exceeds prepaid disk quota')
    # This is only the accountant's structural parent, as in budget.ts; no payload is
    # created until the self-inclusive journal record has been durably committed.
    JOURNAL.parent.mkdir(parents=True, exist_ok=True)
    flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW
    fd = os.open(JOURNAL, flags, 0o600)
    try:
        current = os.fstat(fd)
        if not stat.S_ISREG(current.st_mode) or current.st_nlink != 1 or (identity is not None and (current.st_dev, current.st_ino, current.st_size, current.st_mtime_ns, current.st_ctime_ns) != identity) or (identity is None and current.st_size != 0):
            raise ValueError('bootstrap budget changed before debit')
        view = memoryview(data)
        while view:
            written = os.write(fd, view)
            if written <= 0:
                raise OSError('short bootstrap budget write')
            view = view[written:]
        os.fsync(fd)
    finally:
        os.close(fd)
    directory = os.open(JOURNAL.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    return spent + charge

COMPILER = r'''
const fs = require('node:fs');
const path = require('node:path');
const [root, mode, probeBytes, ...compilerArgs] = process.argv.slice(1);
const requestFd = Number(process.env.PHASE31_BUDGET_REQUEST_FD);
const responseFd = Number(process.env.PHASE31_BUDGET_RESPONSE_FD);
const originalWrite = fs.writeSync, originalWriteFile = fs.writeFileSync, originalMkdir = fs.mkdirSync, originalOpen = fs.openSync, originalClose = fs.closeSync;
const descriptors = new Map();
let inside = false;
function prepay(name, target, bytes) {
  const absolute = path.resolve(String(target));
  const ancestor = name === 'compiler:mkdir' && root.startsWith(absolute + '/') && (absolute === '/work/phase31' || absolute.startsWith('/work/phase31/'));
  if (!ancestor && absolute !== root && !absolute.startsWith(root + '/')) throw new Error('compiler write escapes build root');
  const request = Buffer.from(JSON.stringify({name, path:absolute, bytes}) + '\n');
  let offset = 0;
  while(offset < request.length) offset += originalWrite(requestFd, request, offset, request.length-offset, null);
  const reply = Buffer.alloc(1);
  if (fs.readSync(responseFd, reply, 0, 1, null) !== 1 || reply[0] !== 49) {
    const error = new Error('BLOCKED_RESOURCE compiler debit was refused'); error.code = 'PHASE31_QUOTA'; throw error;
  }
}
fs.mkdirSync = function(target, ...args) {
  if (inside) return originalMkdir(target, ...args);
  let missing = 0, ancestor = path.resolve(String(target));
  while (!fs.existsSync(ancestor)) { missing += 1; ancestor = path.dirname(ancestor); }
  prepay('compiler:mkdir', target, Math.max(1, missing) * 4096);
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) return;
  return originalMkdir(target, ...args);
};
fs.writeFileSync = function(target, data, options) {
  if (inside) return originalWriteFile(target, data, options);
  const encoding = typeof options === 'string' ? options : options?.encoding;
  const bytes = typeof data === 'string' ? Buffer.byteLength(data, encoding || 'utf8') : data.byteLength;
  prepay('compiler:writeFile', target, bytes + 4096);
  inside = true;
  try { return originalWriteFile(target, data, options); } finally { inside = false; }
};
fs.openSync = function(target, flags, ...args) {
  const writing = typeof flags === 'string' ? /[wa+]/.test(flags) : (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND)) !== 0;
  if (writing && !inside) prepay('compiler:open', target, 4096);
  const fd = originalOpen(target, flags, ...args);
  if (writing) descriptors.set(fd, path.resolve(String(target)));
  return fd;
};
fs.writeSync = function(fd, data, ...args) {
  if (inside || fd <= 2) return originalWrite(fd, data, ...args);
  const target = descriptors.get(fd);
  if (target === undefined) throw new Error('compiler write descriptor is not owned');
  const bytes = typeof data === 'string' ? Buffer.byteLength(data, args[1] || 'utf8') : typeof args[1] === 'number' ? args[1] : data.byteLength;
  prepay('compiler:writeSync', target, bytes);
  return originalWrite(fd, data, ...args);
};
fs.closeSync = function(fd) {
  try { if(descriptors.has(fd)) fs.fsyncSync(fd); return originalClose(fd); }
  finally { descriptors.delete(fd); }
};
try {
  if (mode === 'probe') {
    fs.mkdirSync(root, {recursive:true});
    fs.writeFileSync(path.join(root, 'probe.js'), Buffer.alloc(Number(probeBytes)));
  } else {
    process.argv = [process.execPath, '/repo/backend/node_modules/typescript/lib/tsc.js', ...compilerArgs];
    require('/repo/backend/node_modules/typescript/lib/tsc.js');
  }
} catch(error) {
  process.stderr.write(String(error) + '\n'); process.exitCode = error.code === 'PHASE31_QUOTA' ? 2 : 1;
}
'''

def write_paid(path: Path, data: bytes, what: str, limit: int) -> None:
    reserve(len(data) + 4096, what, limit)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        view = memoryview(data)
        while view:
            count = os.write(fd, view)
            if count <= 0:
                raise OSError('short bootstrap artifact write')
            view = view[count:]
        os.fsync(fd)
    finally:
        os.close(fd)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', default='/work/phase31')
    parser.add_argument('--limit', type=int, default=LIMIT)
    parser.add_argument('--probe-bytes', type=int)
    args = parser.parse_args()
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise ValueError('compiler broker requires the offline sandbox')
    if args.limit < 0 or args.limit > LIMIT:
        raise ValueError('invalid compiler quota')
    out = Path(args.out)
    if not out.is_absolute() or '..' in out.parts or (str(out) != '/work/phase31' and not str(out).startswith('/work/phase31/')):
        raise ValueError('invalid compiler output root')
    build = out / 'build'
    if build.exists():
        raise ValueError('compiler build root already exists; partial evidence is never overwritten')
    compiler_args = ['-p', '/repo/backend/tsconfig.elg-d1.json', '--noEmit', 'false', '--incremental', 'false', '--outDir', str(build), '--declaration', 'false', '--declarationMap', 'false', '--sourceMap', 'false']
    request_read, request_write = os.pipe()
    reply_read, reply_write = os.pipe()
    environment = dict(os.environ, PHASE31_BUDGET_REQUEST_FD=str(request_write), PHASE31_BUDGET_RESPONSE_FD=str(reply_read))
    command = ['node', '-e', COMPILER, str(build), 'probe' if args.probe_bytes is not None else 'compile', str(args.probe_bytes or 0), *compiler_args]
    child = subprocess.Popen(command, pass_fds=(request_write, reply_read), env=environment)
    os.close(request_write); os.close(reply_read)
    denied = False
    emitted: set[str] = set()
    try:
        with os.fdopen(request_read, 'rb') as stream:
            while line := stream.readline(MAX_ROW + 1):
                allowed = False
                try:
                    if len(line) > MAX_ROW or not line.endswith(b'\n'):
                        raise ValueError('invalid compiler debit frame')
                    request = json.loads(line)
                    target = request['path']
                    ancestor = request.get('name') == 'compiler:mkdir' and isinstance(target, str) and str(build).startswith(target + '/') and (target == '/work/phase31' or target.startswith('/work/phase31/'))
                    if not isinstance(target, str) or (not ancestor and target != str(build) and not target.startswith(str(build) + '/')):
                        raise ValueError('compiler debit escapes build root')
                    if denied:
                        raise MemoryError('previous compiler debit was refused')
                    reserve(request['bytes'], request['name'], args.limit)
                    allowed = True
                    if request['name'] in ('compiler:writeFile', 'compiler:writeSync'):
                        emitted.add(target)
                except MemoryError:
                    denied = True
                os.write(reply_write, b'1' if allowed else b'0')
    except BaseException:
        child.terminate()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill(); child.wait()
        raise
    finally:
        os.close(reply_write)
    status = child.wait()
    if denied:
        return 2
    if status != 0:
        print(f'COMPILER_FAILED raw_exit={status}', file=sys.stderr)
        return 1
    write_paid(build / 'package.json', b'{"type":"module"}\n', 'compiler module-mode marker', args.limit)
    files = [{'path': str(Path(path).relative_to(out)), 'bytes': Path(path).stat().st_size, 'sha256': digest(Path(path))} for path in sorted(emitted)]
    report = {'schemaVersion': 'phase31.compiler-write-accounting.v1', 'compilerMode': 'probe' if args.probe_bytes is not None else 'compile', 'compilerArguments': compiler_args,
              'bootstrapSourceSha256': digest(Path(__file__)), 'files': files,
              'compilerFiles': [{'path': name, 'sha256': digest(Path('/repo/backend') / name)} for name in ['node_modules/typescript/lib/_tsc.js', 'node_modules/typescript/lib/tsc.js', 'node_modules/typescript/package.json']],
              'allCompilerWritesPrepaid': True, 'bytecodeCacheEnabled': False, 'pythonVersion': sys.version.split()[0]}
    write_paid(out / 'compilation-accounting.json', canonical(report), 'compiler write accounting report', args.limit)
    print(json.dumps({'compiled': len(files), 'allCompilerWritesPrepaid': True, 'report': str(out / 'compilation-accounting.json')}))
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except MemoryError as error:
        print(str(error), file=sys.stderr); sys.exit(2)
    except Exception as error:
        print(f'COMPILER_ACCOUNTING_REJECTED {error}', file=sys.stderr); sys.exit(1)
