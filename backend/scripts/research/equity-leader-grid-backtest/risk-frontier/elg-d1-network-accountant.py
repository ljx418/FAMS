#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the bootstrap accountant.

The accountant is the ONLY process that writes a persistent artifact of the job. It holds
the single instance of the accepted disk budget of the predecessor, it is the only process
that opens a persistent descriptor and it is the only process that publishes.

The accountant is started BEFORE any compilation of this stage, so it cannot be a compiled
module of this stage. It is therefore a FIXED Node text that is embedded in this frozen
Python entry: the text loads the accepted build of the predecessor, it opens the durable
budget and it serves the writer channel. The digest of the text and its arguments enter the
source context of the candidate.

The text never touches the network, it never resolves a name and it never reads a
credential.
"""
from __future__ import annotations

import os
import sys
from typing import Any

sys.dont_write_bytecode = True

# The fixed Node text of the bootstrap accountant.
ACCOUNTANT_BOOTSTRAP = r"""
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = process.env.PHASE31B_WRITE_ROOT;
const A_ROOT = process.env.PHASE31B_ACCEPTED_A_ROOT;
const JOURNAL = process.env.PHASE31B_BUDGET_JOURNAL;
const LIMIT = Number(process.env.PHASE31B_DISK_BUDGET_BYTES || String(24 * 1024 * 1024 * 1024));
const CLIENT_FDS = (process.env.PHASE31B_WRITER_FDS || '').split(',').filter((x) => x !== '').map(Number);
const CHANNEL_ROLES = JSON.parse(process.env.PHASE31B_CHANNEL_ROLES || '{}');
const PRECHECK_PATH = process.env.PHASE31B_PRECHECK || '';
const BUDGET_PROBE = process.env.PHASE31B_BUDGET_PROBE === '1';
const RESUME = process.env.PHASE31B_RESUME === '1';
const SOFTWARE_MANIFEST = process.env.PHASE31B_SOFTWARE_MANIFEST || '';

// The fixed operation and write subtree policy of every role of the boundary. A channel is
// bound to its role when it is created, so a role can never act as another role and it can
// never write outside its own subtree.
const ROLE_POLICY = {
  pipeline: {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'log', 'state', 'fixture-last-credit'],
    subtrees: ['inputs', 'reports', 'runtime', 'snapshot', 'logs', 'plan.json'],
    files: ['roots/producer/isolation-sentinel', 'roots/verifier/isolation-sentinel'],
  },
  builder: {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'state'],
    subtrees: ['snapshot/backend/build'],
    files: ['reports/build-manifest.json'],
  },
  broker: {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'open-append', 'state'],
    subtrees: ['evidence/envelopes', 'evidence/transport', 'evidence/wire', 'evidence/ledger'],
  },
  'worker-producer': {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'stream-begin', 'stream-chunk', 'stream-end', 'state'],
    subtrees: ['roots/producer'],
    files: ['reports/worker-producer.json'],
  },
  'worker-verifier': {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'stream-begin', 'stream-chunk', 'stream-end', 'state'],
    subtrees: ['roots/verifier'],
    files: ['reports/worker-verifier.json'],
  },
  acceptance: {
    operations: ['mkdir', 'mkdir-exclusive', 'open', 'write', 'close', 'publish', 'state'],
    subtrees: ['seals'],
    files: ['source-context.json', 'reports/worker-producer-params.json', 'reports/worker-verifier-params.json', 'reports/acceptance-matrix.json'],
  },
};

function pathAllowed(role, relativePath) {
  const policy = ROLE_POLICY[role];
  if (policy === undefined) return false;
  if (role === 'broker' && /^reports\/broker-report-[0-9]{4}\.json$/u.test(relativePath)) return true;
  if (policy.files !== undefined && policy.files.includes(relativePath)) return true;
  for (const subtree of policy.subtrees) {
    if (relativePath === subtree) return true;
    if (relativePath.startsWith(subtree + '/')) return true;
  }
  return false;
}
const STAGE_ID = process.env.PHASE31B_STAGE_ID || 'PHASE31B-PROVIDER-BOUNDARY';
const ATTEMPT = process.env.PHASE31B_ATTEMPT;
const OWNER = process.env.PHASE31B_OWNER;

const SAFE_SEGMENT = /^[A-Za-z0-9@_][A-Za-z0-9@._-]*$/u;

function refuse(reason) {
  return { status: 'NACK', reason: reason };
}

function safeRelative(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 255) return false;
  if (value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  const segments = value.split('/');
  for (const segment of segments) {
    if (!SAFE_SEGMENT.test(segment)) return false;
  }
  return true;
}

function absoluteOf(relativePath) {
  const target = path.resolve(ROOT, relativePath);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    throw new Error('the path escapes the write root');
  }
  return target;
}

function assertNoSymlinkAncestors(target) {
  let current = path.dirname(target);
  while (current.length >= ROOT.length) {
    let stat;
    try { stat = fs.lstatSync(current); } catch { break; }
    if (stat.isSymbolicLink()) throw new Error('a symlink ancestor is refused');
    if (current === ROOT) break;
    current = path.dirname(current);
  }
}

function hashFileOf(target) {
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.allocUnsafe(65536);
    let position = 0;
    const stat = fs.fstatSync(fd, { bigint: true });
    while (position < Number(stat.size)) {
      const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, Number(stat.size) - position), position);
      if (count <= 0) throw new Error('unexpected EOF during bounded file digest');
      hash.update(buffer.subarray(0, count));
      position += count;
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The exact reattachment of the accepted predecessor (finding F01).
 *
 * The check runs BEFORE the accepted build is imported and before any fact is written. It
 * verifies the root identity, the boot identity and every one of the payload files of the
 * precheck: the current device, inode, link count, size and digest, and the original
 * inode, link count, size and digest of the sealed predecessor. A copy of the root, a
 * different device, a changed inode and a changed digest are all refusals.
 */
function verifyPredecessor() {
  if (hashFileOf(PRECHECK_PATH) !== 'abe351ca2c5ee3fb3b225e853b1251e55a518e5d1ab83ceb57f92d0f65e55fd3') throw new Error('the reattachment file digest changed');
  for (const [name, expected] of Object.entries({
    'candidate-seal.json': 'e612f5918bd5f623c5715ac39c53111c6573d2a2237872f3055c2591730086d2',
    'SHA256SUMS': 'd6e71bb96625ce6a81805a5a22df448c334bf06b516f2fce596a1c129960f0a9',
    'source-context.json': '4835c0d852d59fb320cf6a30988af1b6979609b325d5f43b8cea3caea52df7f2',
  })) {
    if (hashFileOf(path.join(A_ROOT, name)) !== expected) throw new Error('the predecessor control file changed: ' + name);
  }
  const precheck = JSON.parse(fs.readFileSync(PRECHECK_PATH, 'utf8'));
  const rootStat = fs.lstatSync(A_ROOT, { bigint: true });
  const current = precheck.currentRootIdentity;
  const historical = precheck.historicalRootIdentity;
  if (rootStat.dev.toString() !== current.device || rootStat.ino.toString() !== current.inode) {
    throw new Error('the accepted root carries the identity ' + rootStat.dev + ':' + rootStat.ino +
      ' instead of ' + current.device + ':' + current.inode);
  }
  if (historical.inode !== current.inode) {
    throw new Error('the accepted root changed its inode');
  }
  const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  if (bootId !== precheck.bootId) {
    throw new Error('the boot identity ' + bootId + ' is not the bound identity ' + precheck.bootId);
  }
  const seal = JSON.parse(fs.readFileSync(path.join(A_ROOT, 'candidate-seal.json'), 'utf8'));
  const original = new Map();
  for (const row of seal.identityRows) original.set(row.relativePath, row);
  const rows = precheck.currentIdentityRows;
  if (rows.length !== precheck.payloadCount) {
    throw new Error('the precheck carries ' + rows.length + ' payload rows instead of ' + precheck.payloadCount);
  }
  if (original.size !== rows.length) {
    throw new Error('the sealed predecessor carries ' + original.size + ' identity rows instead of ' + rows.length);
  }
  for (const row of rows) {
    const target = path.join(A_ROOT, row.relativePath);
    const stat = fs.lstatSync(target, { bigint: true });
    if (stat.dev.toString() !== row.device || stat.ino.toString() !== row.inode ||
        Number(stat.size) !== row.byteLength || Number(stat.nlink) !== row.nlink) {
      throw new Error('the payload file ' + row.relativePath + ' carries another identity');
    }
    if (hashFileOf(target) !== row.fileSha256) {
      throw new Error('the payload file ' + row.relativePath + ' carries another digest');
    }
    const before = original.get(row.relativePath);
    if (before === undefined) {
      throw new Error('the payload file ' + row.relativePath + ' is not in the sealed predecessor');
    }
    if (before.inode !== row.inode || before.nlink !== row.nlink ||
        before.byteLength !== row.byteLength || before.fileSha256 !== row.fileSha256) {
      throw new Error('the payload file ' + row.relativePath + ' does not keep its original identity');
    }
    if (before.device !== historical.device && before.device !== row.device) {
      throw new Error('the payload file ' + row.relativePath + ' carries an undeclared device mapping');
    }
  }
  return {
    rootDevice: rootStat.dev.toString(),
    rootInode: rootStat.ino.toString(),
    historicalDevice: historical.device,
    bootId: bootId,
    payloadFiles: rows.length,
  };
}

async function main() {
  process.stderr.write('the accountant starts with the root ' + ROOT + ' and the accepted ' + A_ROOT + '\n');
  const attestation = verifyPredecessor();
  process.stderr.write('the accepted predecessor is verified: ' + attestation.payloadFiles +
    ' payload files, root ' + attestation.rootDevice + ':' + attestation.rootInode + ', boot ' + attestation.bootId + '\n');
  const accepted = path.join(A_ROOT, 'source-snapshot/build/src/research/equity-leader-grid-backtest/risk-frontier/data-v1');
  try {
    process.stderr.write('the accepted root lists ' + fs.readdirSync(A_ROOT).join(',') + '\n');
    process.stderr.write('the accepted budget exists ' + fs.existsSync(path.join(accepted, 'budget.js')) + '\n');
  } catch (error) {
    process.stderr.write('the accepted root is unreadable: ' + String(error.message || error) + '\n');
  }
  process.stderr.write('the accountant imports the accepted budget\n');
  const budgetModule = await import('file://' + path.join(accepted, 'budget.js'));
  process.stderr.write('the accountant imported the accepted budget\n');
  process.stderr.write('the accountant imports the accepted shards\n');
  const shardsModule = await import('file://' + path.join(accepted, 'shards.js'));
  process.stderr.write('the accountant imported the accepted shards\n');
  const publication = path.join(A_ROOT, 'source-snapshot/build/src/research/equity-leader-grid-backtest/risk-frontier/publication');
  process.stderr.write('the accountant imports the accepted publish\n');
  const publishModule = await import('file://' + path.join(publication, 'publish.js'));
  process.stderr.write('the accountant imported the accepted publish\n');
  process.stderr.write('the accountant imports the accepted streaming publication\n');
  const streamPublishModule = await import('file://' + path.join(accepted, 'streaming-publication.js'));
  process.stderr.write('the accountant imported the accepted streaming publication\n');
  process.stderr.write('the accountant imports the accepted fs guard\n');
  const fsGuard = await import('file://' + path.join(publication, 'fs-guard.js'));
  process.stderr.write('the accountant imported the accepted fs guard\n');
  const budget = budgetModule.Phase31DiskBudget.open(JOURNAL, LIMIT);
  // The software of the stage is copied statically by the accountant itself: no channel
  // can ask for the copy, so no role can trigger it.
  const softwareManifest = JSON.parse(fs.readFileSync(SOFTWARE_MANIFEST, 'utf8'));
  let copiedFiles = 0;
  let copiedBytes = 0;
  for (const file of softwareManifest.files) {
    const source = path.join('/software-source', file.bundlePath);
    const target = path.join(ROOT, 'software', file.bundlePath);
    if (RESUME) {
      if (hashFileOf(target) !== file.sha256) throw new Error('resume software changed: ' + file.bundlePath);
      continue;
    }
    const sourceFd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const sourceStat = fs.fstatSync(sourceFd, { bigint: true });
    if (!sourceStat.isFile() || Number(sourceStat.size) !== file.bytes) throw new Error('software source size/type mismatch');
    if (hashFileOf(source) !== file.sha256) throw new Error('software input digest mismatch: ' + file.bundlePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    budget.reserve(Number(sourceStat.size), 'the static copy of ' + file.bundlePath);
    const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
      file.bundlePath === 'system/usr/bin/python3.12' ? 0o500 : 0o600);
    try {
      const block = Buffer.allocUnsafe(65536);
      let cursor = 0;
      while (cursor < Number(sourceStat.size)) {
        const count = fs.readSync(sourceFd, block, 0, Math.min(block.length, Number(sourceStat.size) - cursor), cursor);
        if (count <= 0) throw new Error('early EOF in software copy');
        let written = 0;
        while (written < count) {
          const n = fs.writeSync(fd, block, written, count - written, cursor + written);
          if (n <= 0) throw new Error('short software write');
          written += n;
        }
        cursor += count;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
      fs.closeSync(sourceFd);
    }
    copiedFiles += 1;
    copiedBytes += Number(sourceStat.size);
  }
  process.stderr.write('the accountant copied ' + copiedFiles + ' software files (' + copiedBytes + ' bytes)\n');
  // The accountant owns the skeleton of the write root: no role creates a directory of the
  // boundary, so a role can never widen the tree it sees.
  for (const directory of ['evidence', 'evidence/envelopes', 'evidence/transport',
    'evidence/wire', 'evidence/ledger', 'inputs', 'inputs/phase31-inputs',
    'inputs/phase31b-inputs', 'logs', 'reports', 'roots', 'runs', 'runtime',
    'seals', 'snapshot']) {
    fs.mkdirSync(path.join(ROOT, directory), { recursive: true });
  }
  const wireLedger = path.join(ROOT, 'evidence/ledger/wire-ledger.jsonl');
  if (!RESUME) {
    const ledgerFd = fs.openSync(wireLedger,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);
    fs.fsyncSync(ledgerFd); fs.closeSync(ledgerFd);
  }
  const open = new Map();
  const streams = new Map();
  const clients = CLIENT_FDS.map((fd) => ({
    fd: fd,
    // The role of a channel is bound when the channel is created and it never changes.
    role: CHANNEL_ROLES[String(fd)] || null,
    buffer: Buffer.alloc(0),
    scratch: Buffer.allocUnsafe(65536),
    sequence: 0,
    alive: true,
  }));
  const events = [];

  function answer(client, frame, result) {
    const body = {
      schemaVersion: 'fams.phase31b.writer.v1',
      seq: frame.seq === undefined ? client.sequence : frame.seq,
      status: result.status === 'NACK' ? 'NACK' : 'ACK',
      reason: result.reason || '',
      bytesWritten: result.bytesWritten || 0,
      spentAfter: budget.spent,
      fileBytes: result.fileBytes || 0,
      fileSha256: result.fileSha256 || null,
      device: result.device || '',
      inode: result.inode || '',
      nlink: result.nlink || 0,
    };
    const payload = Buffer.from(JSON.stringify(body) + '\n', 'utf8');
    fs.writeSync(client.fd, payload, 0, payload.length);
  }

  function validate(frame, client) {
    if (frame === null || typeof frame !== 'object' || Array.isArray(frame)) return 'the frame is not an object';
    const expected = ['schemaVersion', 'jobId', 'role', 'seq', 'operation', 'relativePath', 'targetRelativePath', 'offset', 'bytesLength', 'bytesSha256', 'payloadBase64'];
    for (const key of Object.keys(frame)) {
      if (!expected.includes(key)) return 'the unknown field ' + key;
    }
    for (const key of expected) {
      if (!(key in frame)) return 'the missing field ' + key;
    }
    if (frame.schemaVersion !== 'fams.phase31b.writer.v1') return 'the frame carries another schema version';
    if (frame.jobId !== process.env.PHASE31B_JOB_ID) return 'the frame carries another job';
    if (!Number.isSafeInteger(frame.seq) || frame.seq !== client.sequence) return 'the frame carries a wrong sequence';
    if (typeof frame.role !== 'string' || frame.role.length === 0) return 'the frame carries no role';
    if (client.role === null) return 'the channel carries no bound role';
    if (frame.role !== client.role) return 'the frame does not carry the role bound to its channel';
    const policy = ROLE_POLICY[client.role];
    if (policy === undefined) return 'the role of the channel has no policy';
    if (!policy.operations.includes(frame.operation)) {
      return 'the operation ' + frame.operation + ' is not allowed for the role ' + client.role;
    }
    if (frame.operation !== 'state' && frame.operation !== 'publish' && frame.operation !== 'fixture-last-credit' && !pathAllowed(client.role, frame.relativePath)) {
      return 'the path ' + frame.relativePath + ' is outside the write subtree of the role ' + client.role;
    }
    if (frame.operation === 'open-append' && frame.relativePath !== 'evidence/ledger/wire-ledger.jsonl') return 'append is restricted to the wire ledger';
    if (frame.operation !== 'mkdir' && frame.operation !== 'mkdir-exclusive' && frame.operation !== 'open' && frame.operation !== 'write' && frame.operation !== 'close' && frame.operation !== 'rename' && frame.operation !== 'stream-begin' && frame.operation !== 'stream-chunk' && frame.operation !== 'stream-end' && frame.operation !== 'publish' && frame.operation !== 'bootstrap-software' && frame.operation !== 'state' && frame.operation !== 'log' && frame.operation !== 'open-append' && frame.operation !== 'fixture-last-credit') return 'the unknown operation ' + frame.operation;
    return '';
  }

  function decodePayload(frame) {
    if (!Number.isSafeInteger(frame.bytesLength) || frame.bytesLength < 0 || frame.bytesLength > 64 * 1024) return null;
    const payload = Buffer.from(frame.payloadBase64 || '', 'base64');
    if (payload.length !== frame.bytesLength) return null;
    if (crypto.createHash('sha256').update(payload).digest('hex') !== frame.bytesSha256) return null;
    return payload;
  }

  function fileIdentity(fd, target) {
    const stat = fs.fstatSync(fd, { bigint: true });
    return {
      device: stat.dev.toString(),
      inode: stat.ino.toString(),
      nlink: Number(stat.nlink),
      fileBytes: Number(stat.size),
    };
  }

  function walkPayload(root, relative, out) {
    const absolute = path.join(root, relative);
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const child = relative === '' ? entry.name : relative + '/' + entry.name;
      if (entry.isDirectory()) {
        walkPayload(root, child, out);
      } else if (entry.isFile()) {
        out.push(child);
      }
    }
    return out;
  }

  function digestFile(target) {
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const hash = crypto.createHash('sha256');
      const buffer = Buffer.allocUnsafe(64 * 1024);
      let position = 0;
      const stat = fs.fstatSync(fd, { bigint: true });
      while (position < Number(stat.size)) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, Number(stat.size) - position), position);
        if (count <= 0) throw new Error('unexpected EOF during bounded file digest');
        hash.update(buffer.subarray(0, count));
        position += count;
      }
      return { digest: hash.digest('hex'), bytes: Number(stat.size) };
    } finally {
      fs.closeSync(fd);
    }
  }

  function handle(client, frame) {
    const failure = validate(frame, client);
    if (frame !== null && typeof frame === 'object' && frame.seq === client.sequence) client.sequence += 1;
    if (failure !== '') return refuse(failure);
    const operation = frame.operation;

    if (operation === 'log') {
      if (!safeRelative(frame.relativePath)) return refuse('the path ' + frame.relativePath + ' is not a safe relative path');
      const payload = decodePayload(frame);
      if (payload === null) return refuse('the log payload does not match its digest or its bound');
      const target = absoluteOf(frame.relativePath);
      try {
        assertNoSymlinkAncestors(target);
      } catch (error) {
        return refuse(String(error.message || error));
      }
      let state = open.get(target);
      if (state === undefined) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
        state = { fd: fd, hash: crypto.createHash('sha256'), size: Number(fs.fstatSync(fd, { bigint: true }).size), owner: client.fd, identity: fileIdentity(fd, target) };
        open.set(target, state);
      }
      if (state.owner !== client.fd) return refuse('the log belongs to another channel');
      try {
        budget.reserve(payload.length, 'the log write of ' + frame.relativePath);
      } catch (error) {
        return refuse('the disk budget refused the log write: ' + String(error.message || error));
      }
      let sent = 0;
      while (sent < payload.length) {
        const n = fs.writeSync(state.fd, payload, sent, payload.length - sent, state.size + sent);
        if (n <= 0) throw new Error('short log write');
        sent += n;
      }
      fs.fsyncSync(state.fd);
      state.size += payload.length;
      return { status: 'ACK', reason: 'the log is durable', bytesWritten: payload.length, fileBytes: state.size };
    }

    if (operation === 'fixture-last-credit') {
      if (!BUDGET_PROBE || client.role !== 'pipeline') return refuse('last-credit control is only for the isolated resource probe');
      const prepaid = Number(Reflect.get(budget,'credit'));
      if (!Number.isSafeInteger(prepaid) || prepaid < 0) return refuse('the accepted budget credit is not inspectable');
      budget.reserve(budget.remaining + prepaid - 7000, 'fixture permanently discards unused capacity before the two-process last-credit race');
      return { status:'ACK', reason:'last-credit race armed without refund', fileBytes:budget.remaining };
    }

    if (operation === 'state') {
      const state = budget.state();
      return { status: 'ACK', reason: 'the accountant is ready', fileBytes: state.spentBytes, fileSha256: null, device: '', inode: '', nlink: 0 };
    }

    if (operation === 'mkdir' || operation === 'mkdir-exclusive') {
      if (!safeRelative(frame.relativePath)) return refuse('the path ' + frame.relativePath + ' is not a safe relative path');
      const target = absoluteOf(frame.relativePath);
      try {
        assertNoSymlinkAncestors(target);
      } catch (error) {
        return refuse(String(error.message || error));
      }
      try {
        if (operation === 'mkdir-exclusive') {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.mkdirSync(target);
        } else {
          fs.mkdirSync(target, { recursive: true });
        }
      } catch (error) {
        return refuse('the directory was not created: ' + String(error.message || error));
      }
      return { status: 'ACK', reason: 'the directory exists' };
    }

    if (operation === 'open') {
      if (!safeRelative(frame.relativePath)) return refuse('the path ' + frame.relativePath + ' is not a safe relative path');
      const target = absoluteOf(frame.relativePath);
      try {
        assertNoSymlinkAncestors(target);
      } catch (error) {
        return refuse(String(error.message || error));
      }
      if (open.has(target)) return refuse('the file is already open');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      let fd;
      try {
        fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      } catch (error) {
        return refuse('the file was not created: ' + String(error.message || error));
      }
      const identity = fileIdentity(fd, target);
      open.set(target, { fd: fd, hash: crypto.createHash('sha256'), size: 0, owner: client.fd, identity: identity });
      return { status: 'ACK', reason: 'the file is open', device: identity.device, inode: identity.inode, nlink: identity.nlink, fileBytes: 0 };
    }

    if (operation === 'open-append') {
      if (!safeRelative(frame.relativePath)) return refuse('the path ' + frame.relativePath + ' is not a safe relative path');
      const target = absoluteOf(frame.relativePath);
      try {
        assertNoSymlinkAncestors(target);
      } catch (error) {
        return refuse(String(error.message || error));
      }
      if (open.has(target)) return refuse('the file is already open');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      let fd;
      try {
        // The file is opened WITHOUT O_APPEND: the explicit offset of every chunk is
        // authoritative, so the bytes of an appended file are never interleaved.
        fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
      } catch (error) {
        return refuse('the file was not opened: ' + String(error.message || error));
      }
      const identity = fileIdentity(fd, target);
      open.set(target, { fd: fd, hash: null, size: identity.fileBytes, owner: client.fd, identity: identity });
      return { status: 'ACK', reason: 'the file is open for appending', device: identity.device, inode: identity.inode, nlink: identity.nlink, fileBytes: identity.fileBytes };
    }

    if (operation === 'write') {
      const target = absoluteOf(frame.relativePath);
      const state = open.get(target);
      if (state === undefined) return refuse('the file is not open');
      if (state.owner !== client.fd) return refuse('the open file belongs to another channel');
      if (!Number.isSafeInteger(frame.offset) || frame.offset !== state.size) return refuse('the offset is not the current length');
      const payload = decodePayload(frame);
      if (payload === null) return refuse('the payload does not match its digest or its bound');
      try {
        budget.reserve(payload.length, 'the write of ' + frame.relativePath);
      } catch (error) {
        return refuse('the disk budget refused the write: ' + String(error.message || error));
      }
      let offset = 0;
      try {
        while (offset < payload.length) {
          const written = fs.writeSync(state.fd, payload, offset, payload.length - offset, state.size + offset);
          if (written <= 0) throw new Error('short write');
          offset += written;
        }
        fs.fsyncSync(state.fd);
      } catch (error) {
        return refuse('the write failed: ' + String(error.message || error));
      }
      if (state.hash !== null) state.hash.update(payload);
      state.size += payload.length;
      return { status: 'ACK', reason: 'the bytes are durable', bytesWritten: payload.length, fileBytes: state.size };
    }

    if (operation === 'close') {
      const target = absoluteOf(frame.relativePath);
      const state = open.get(target);
      if (state === undefined) return refuse('the file is not open');
      if (state.owner !== client.fd) return refuse('the open file belongs to another channel');
      try {
        fs.fsyncSync(state.fd);
      } catch (error) {
        return refuse('the fsync failed: ' + String(error.message || error));
      }
      const digest = state.hash === null ? null : state.hash.digest('hex');
      const identity = fileIdentity(state.fd, target);
      fs.closeSync(state.fd);
      open.delete(target);
      return { status: 'ACK', reason: 'the file is closed', fileSha256: digest, fileBytes: state.size, device: identity.device, inode: identity.inode, nlink: identity.nlink };
    }

    if (operation === 'rename') {
      if (!safeRelative(frame.relativePath) || !safeRelative(frame.targetRelativePath)) return refuse('the path is not a safe relative path');
      const source = absoluteOf(frame.relativePath);
      const target = absoluteOf(frame.targetRelativePath);
      try {
        assertNoSymlinkAncestors(target);
      } catch (error) {
        return refuse(String(error.message || error));
      }
      if (fs.existsSync(target)) return refuse('the destination already exists');
      try {
        fs.renameSync(source, target);
      } catch (error) {
        return refuse('the rename failed: ' + String(error.message || error));
      }
      return { status: 'ACK', reason: 'the rename is atomic' };
    }

    if (operation === 'stream-begin') {
      if (!safeRelative(frame.relativePath)) return refuse('the path ' + frame.relativePath + ' is not a safe relative path');
      const directory = frame.relativePath;
      const writer = shardsModule.phase31CreateShardWriter({ root: ROOT, directory: directory, budget: budget });
      if (streams.has(directory)) return refuse('the canonical stream is already open');
      streams.set(directory, { writer, owner: client.fd });
      return { status: 'ACK', reason: 'the canonical stream is open' };
    }

    if (operation === 'stream-chunk') {
      const directory = frame.relativePath;
      const stream = streams.get(directory);
      if (stream === undefined) return refuse('the canonical stream is not open');
      if (stream.owner !== client.fd) return refuse('the stream belongs to another channel');
      const writer = stream.writer;
      const payload = decodePayload(frame);
      if (payload === null) return refuse('the payload does not match its digest or its bound');
      const text = payload.toString('utf8');
      const lines = text.split('\n');
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      for (const line of lines) {
        const tab = line.indexOf('\t');
        if (tab < 0) return refuse('a row of the canonical stream carries no key');
        const key = line.slice(0, tab);
        const value = JSON.parse(line.slice(tab + 1));
        writer.write(key, value);
      }
      return { status: 'ACK', reason: 'the rows are durable', bytesWritten: payload.length };
    }

    if (operation === 'stream-end') {
      const directory = frame.relativePath;
      const stream = streams.get(directory);
      if (stream === undefined) return refuse('the canonical stream is not open');
      if (stream.owner !== client.fd) return refuse('the stream belongs to another channel');
      const writer = stream.writer;
      const index = writer.finish();
      shardsModule.phase31WriteShardIndex(ROOT, directory, index, budget);
      streams.delete(directory);
      return { status: 'ACK', reason: 'the canonical stream is closed', fileSha256: index.indexSha256, fileBytes: index.totalBytes };
    }

    if (operation === 'publish') {
      const payload = decodePayload(frame) || Buffer.alloc(0);
      const options = JSON.parse(payload.toString('utf8'));
      if (options.stageId !== STAGE_ID || options.attempt !== ATTEMPT || options.implementationOwner !== OWNER) return refuse('publication authority mismatch');
      // The plan of the publication is written BEFORE the scan, so the candidate carries
      // it and the scan never sees a file that changes while it runs.
      const planBytes = Buffer.from(JSON.stringify({
        schemaVersion: 'fams.phase31b.publication-plan.v1',
        stageId: options.stageId,
        attempt: options.attempt,
        implementationOwner: options.implementationOwner,
        boundInputHashes: options.boundInputHashes,
        packageBaselineSha256: options.packageBaselineSha256,
        spentBytes: budget.spent,
        limitBytes: budget.state().limitBytes,
        excluded: ['runs/', 'software/', 'logs/', 'disk-budget.jsonl'],
      }) + '\n', 'utf8');
      budget.reserve(planBytes.length, 'the publication plan');
      fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(ROOT, 'reports', 'publication-plan.json'), planBytes, { mode: 0o600 });
      const files = walkPayload(ROOT, '', []);
      const entries = [];
      for (const relative of files.sort()) {
        if (relative.startsWith('runs/') || relative.startsWith('software/') || relative.startsWith('logs/')) continue;
        // The journal of the accountant grows while the publication is prepaid, so it is
        // never a payload file.
        if (relative === 'disk-budget.jsonl') continue;
        const digest = digestFile(path.join(ROOT, relative));
        entries.push({ relativePath: relative, byteLength: digest.bytes, fileSha256: digest.digest });
      }
      const total = entries.reduce((sum, entry) => sum + entry.byteLength, 0);
      // The copy, the sums and the seal are prepaid together: the seal carries one
      // identity row per payload file, so the bound of the metadata is generous.
      budget.reserve(total + Math.ceil(total / 8) + 16 * 1024 * 1024, 'the publication copy of the payload');
      const runsRoot = path.join(ROOT, 'runs');
      fs.mkdirSync(path.join(runsRoot, options.stageId), { recursive: true });
      publishModule.reserveAttempt({
        runsRoot: runsRoot,
        stageId: options.stageId,
        attempt: options.attempt,
        implementationOwner: options.implementationOwner,
        reservedAt: options.reservedAt,
      });
      const probe = fsGuard.probeHardlinkSupport(path.join(runsRoot, options.stageId));
      const result = streamPublishModule.phase31StreamPublishAttempt({
        runsRoot: runsRoot,
        stageId: options.stageId,
        attempt: options.attempt,
        implementationOwner: options.implementationOwner,
        workRootBuild: { root: ROOT, entries: entries, identities: [] },
        payloadFiles: [],
        boundInputHashes: options.boundInputHashes,
        packageBaselineSha256: options.packageBaselineSha256,
        nonce: options.nonce,
        reservedAt: options.reservedAt,
        hardlinkProbe: probe,
      });
      events.push({ event: 'publish', status: result.status, treeHash: result.payloadTreeHash });
      const report = {
        schemaVersion: 'fams.phase31b.publication.v1',
        status: result.status,
        payloadTreeHash: result.payloadTreeHash,
        sha256SumsSha256: result.sha256SumsSha256,
        sealSha256: result.sealSha256,
        payloadFileCount: result.payloadFileCount,
        hardlinkProbe: result.hardlinkProbe,
        boundInputHashes: options.boundInputHashes,
        packageBaselineSha256: options.packageBaselineSha256,
        publishedPath: result.publishedPath,
      };
      fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
      const reportBytes = Buffer.from(JSON.stringify(report) + '\n', 'utf8');
      // The report of the accountant is prepaid like every other durable byte.
      budget.reserve(reportBytes.length, 'the publication report');
      fs.writeFileSync(
        path.join(ROOT, 'reports', 'publication.json'),
        reportBytes,
        { mode: 0o600 },
      );
      return { status: 'ACK', reason: result.status, fileSha256: result.payloadTreeHash, fileBytes: result.payloadFileCount };
    }

    return refuse('the unknown operation ' + operation);
  }

  for (const client of clients) {
    try { fs.fstatSync(client.fd); } catch { client.alive = false; }
  }

  for (;;) {
    let progressed = false;
    for (const client of clients) {
      if (!client.alive) continue;
      let count;
      try {
        // The SAME buffer is used for the read and for the append: a fresh buffer would
        // discard the bytes that were actually received.
        count = fs.readSync(client.fd, client.scratch, 0, 65536, null);
      } catch (error) {
        if (error.code === 'EAGAIN' || error.code === 'EWOULDBLOCK') continue;
        client.alive = false;
        continue;
      }
      if (count === 0) { client.alive = false; continue; }
      client.buffer = Buffer.concat([client.buffer, client.scratch.subarray(0, count)]);
      if (client.buffer.length > 1024 * 1024) {
        // The frame of the writer channel is bounded: an oversized frame is a refusal and
        // the channel is closed instead of buffering without a bound.
        client.buffer = Buffer.alloc(0);
        client.alive = false;
        continue;
      }
      let newline = client.buffer.indexOf(0x0a);
      while (newline >= 0) {
        const line = client.buffer.subarray(0, newline).toString('utf8');
        client.buffer = client.buffer.subarray(newline + 1);
        let frame = null;
        try { frame = JSON.parse(line); } catch { frame = null; }
        let result;
        try {
          result = handle(client, frame);
        } catch (error) {
          result = refuse('the operation failed: ' + String(error.message || error));
        }
        try {
          answer(client, frame || {}, result);
        } catch (error) {
          client.alive = false;
        }
        progressed = true;
        newline = client.buffer.indexOf(0x0a);
      }
    }
    if (clients.every((client) => !client.alive)) break;
    if (!progressed) await new Promise((resolve) => setTimeout(resolve, 2));
  }
  process.stdout.write(JSON.stringify({ accountant: 'closed', events: events, spent: budget.spent }) + '\n');
}

main().catch((error) => {
  process.stderr.write('the accountant failed: ' + String(error && error.stack ? error.stack : error) + '\n');
  process.exit(1);
});
"""


def start_accountant(
    write_root: str,
    accepted_a_root: str,
    budget_journal: str,
    disk_budget_bytes: int,
    job_id: str,
    writer_fds: list[int],
    software_manifest: str,
) -> list[str]:
    """The argv of the bootstrap accountant."""
    return [
        "-e",
        ACCOUNTANT_BOOTSTRAP,
    ]


def accountant_environment(
    write_root: str,
    accepted_a_root: str,
    budget_journal: str,
    disk_budget_bytes: int,
    job_id: str,
    writer_fds: list[int],
    software_manifest: str,
) -> dict[str, str]:
    """The environment of the bootstrap accountant."""
    return {
        "PHASE31B_WRITE_ROOT": write_root,
        "PHASE31B_ACCEPTED_A_ROOT": accepted_a_root,
        "PHASE31B_BUDGET_JOURNAL": budget_journal,
        "PHASE31B_DISK_BUDGET_BYTES": str(disk_budget_bytes),
        "PHASE31B_JOB_ID": job_id,
        "PHASE31B_WRITER_FDS": ",".join(str(fd) for fd in writer_fds),
        "PHASE31B_SOFTWARE_MANIFEST": software_manifest,
        "PHASE31B_STAGE_ID": "PHASE31B-PROVIDER-BOUNDARY",
        "PHASE31B_ATTEMPT": "C0",
        "PHASE31B_OWNER": "ClaudeCode",
    }


def bootstrap_digest() -> str:
    """The digest of the fixed Node text of the accountant."""
    import hashlib

    return hashlib.sha256(ACCOUNTANT_BOOTSTRAP.encode("utf-8")).hexdigest()


def main() -> int:
    """Print the digest of the fixed text; the entry is not executable on its own."""
    sys.stdout.write(f"{bootstrap_digest()}  elg-d1-network-accountant.py\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
