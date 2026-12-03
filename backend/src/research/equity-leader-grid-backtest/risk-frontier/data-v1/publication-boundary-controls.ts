/** Real physical I/O observations and differential protocol controls; fixture orchestration only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { phase31PublishCandidate, phase31VerifyPublishedCandidate, phase31PayloadEntries } from './publication.js';
import { publishAttempt, reserveAttempt } from '../publication/publish.js';
import { verifyPublishedAttempt } from '../publication/verify.js';
import { phase31StreamVerifyPublishedAttempt } from './streaming-publication-verifier.js';
import { phase31StreamCopy, phase31StreamIdentity } from './streaming-io.js';
import { phase31CanonicalBytes } from './contracts.js';
import type { Phase31ControlResult } from './controls.js';

export interface Phase31IoObservation { maxReadBytes: number; maxAllocationBytes: number; readCalls: number; allocationCalls: number }
export function phase31ObservePhysicalIo<T>(run: () => T): { value: T; observed: Phase31IoObservation } {
  const observed = { maxReadBytes: 0, maxAllocationBytes: 0, readCalls: 0, allocationCalls: 0 };
  const savedRead = fs.readSync;
  const mutable = Buffer as unknown as Record<string, (...args: any[]) => Buffer>;
  const saved = new Map<string, (...args: any[]) => Buffer>();
  try {
    fs.readSync = ((...args: any[]) => {
      const count = typeof args[2] === 'object' ? args[2]?.length ?? args[1].byteLength : args[3] ?? args[1].byteLength;
      observed.maxReadBytes = Math.max(observed.maxReadBytes, Number(count)); observed.readCalls += 1;
      return (savedRead as (...values: any[]) => number)(...args);
    }) as typeof fs.readSync;
    for (const name of ['alloc', 'allocUnsafe', 'allocUnsafeSlow', 'from']) {
      const original = mutable[name]!; saved.set(name, original);
      mutable[name] = (...args: any[]) => {
        const output = original(...args);
        observed.maxAllocationBytes = Math.max(observed.maxAllocationBytes, output.byteLength); observed.allocationCalls += 1;
        return output;
      };
    }
    syncBuiltinESMExports();
    return { value: run(), observed };
  } finally {
    fs.readSync = savedRead;
    for (const [name, original] of saved) mutable[name] = original;
    syncBuiltinESMExports();
  }
}
const stageId = 'PHASE31-DATA-ADAPTER', attempt = 'CODEX_FIX', owner = 'Codex';
const reservedAt = '2026-11-05T00:00:00.000Z';
function makePayload(root: string, bytes: number): string {
  const payload = resolve(root, 'payload'); fs.mkdirSync(payload, { recursive: true });
  const fd = fs.openSync(resolve(payload, 'blob.bin'), 'wx');
  try {
    const block = Buffer.alloc(64 * 1024, 65);
    let position = 0;
    while (position < bytes) {
      const written = fs.writeSync(fd, block, 0, Math.min(block.length, bytes - position), position);
      if (written <= 0) throw new Error('fixture short write'); position += written;
    }
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  return payload;
}
function parameters(root: string, payload: string) {
  return { runsRoot: resolve(root, 'runs'), stageId, attempt, owner, workRoot: payload,
    boundInputHashes: { fixture: '1'.repeat(64) }, packageBaselineSha256: '2'.repeat(64), reservedAt, nonce: 'bounded-io-fixture' };
}

export function phase31RunPublicationBoundaryControls(root: string, includeLegacyProbe = false): readonly Phase31ControlResult[] {
  const results: Phase31ControlResult[] = [];
  const check = (id: string, name: string, run: () => string) => {
    try { results.push({ id, name, kind: 'falsifying', ok: true, expectedRule: 'bounded-physical-protocol', observedRule: 'bounded-physical-protocol', twinAccepted: true, detail: run() }); }
    catch (error) { results.push({ id, name, kind: 'falsifying', ok: false, expectedRule: 'bounded-physical-protocol', observedRule: (error as Error).name, twinAccepted: false, detail: String(error) }); }
  };
  check('A14-P2', 'actual large payload publication and physical verification use bounded reads and allocations', () => {
    const caseRoot = resolve(root, 'large'), payload = makePayload(caseRoot, 64 * 1024 * 1024 - 511);
    const params = parameters(caseRoot, payload);
    const measured = phase31ObservePhysicalIo(() => {
      const published = phase31PublishCandidate(params);
      assert.equal(published.status, 'PUBLISHED'); assert.ok(published.publishedPath);
      const report = phase31VerifyPublishedCandidate({ ...params, hardlinkEnforced: published.hardlinkEnforced,
        hardlinkLimitation: published.hardlinkLimitation, expectedPayloadFiles: ['blob.bin'], reportPath: '' });
      assert.equal(report.ok, true);
      return { published, report };
    });
    assert.ok(measured.observed.readCalls > 0 && measured.observed.allocationCalls > 0);
    assert.ok(measured.observed.maxReadBytes <= 16 * 1024 * 1024, JSON.stringify(measured.observed));
    assert.ok(measured.observed.maxAllocationBytes <= 16 * 1024 * 1024, JSON.stringify(measured.observed));
    assert.equal(fs.statSync(resolve(measured.value.published.publishedPath!, 'blob.bin')).size, 64 * 1024 * 1024 - 511);
    return JSON.stringify(measured.observed);
  });
  check('A14-F7', 'new physical verifier retains all twenty original checks and agrees on protocol tampering', () => {
    const caseRoot = resolve(root, 'differential'), payload = makePayload(caseRoot, 8192), params = parameters(caseRoot, payload);
    const published = phase31PublishCandidate(params); assert.ok(published.publishedPath);
    const expectation = { stageId, attempt, implementationOwner: owner, boundInputHashes: params.boundInputHashes,
      packageBaselineSha256: params.packageBaselineSha256, enforceSingleLink: published.hardlinkEnforced, hardlinkLimitation: published.hardlinkLimitation };
    const options = { stageRoot: resolve(params.runsRoot, stageId), expectation };
    const compare = (positive: boolean) => {
      const original = verifyPublishedAttempt(options), current = phase31StreamVerifyPublishedAttempt(options);
      assert.equal(original.ok, positive); assert.equal(current.ok, positive);
      assert.deepEqual(current.checks.map((row) => [row.checkId, row.ok]), original.checks.map((row) => [row.checkId, row.ok]));
      assert.deepEqual(current.failedCheckIds, original.failedCheckIds);
      return current;
    };
    const baseline = compare(true);
    assert.deepEqual(baseline.checks.map((row) => row.checkId), Array.from({ length: 20 }, (_, n) => `ER0-V-${String(n + 1).padStart(2, '0')}`));
    const sealPath = resolve(published.publishedPath!, 'candidate-seal.json'), sealBytes = fs.readFileSync(sealPath);
    const mutations: ((value: Record<string, any>) => void)[] = [
      (v) => { v.schemaVersion = 'forged'; }, (v) => { v.stageId = 'foreign'; }, (v) => { v.attempt = 'R2'; },
      (v) => { v.implementationOwner = 'foreign'; }, (v) => { v.packageBaselineSha256 = 'f'.repeat(64); },
      (v) => { v.boundInputHashes.fixture = 'f'.repeat(64); }, (v) => { v.identityRows[0].inode = '1'; },
      (v) => { v.identityRows[0].nlink = 2; }, (v) => { v.unexpected = true; },
      (v) => { v.payloadTreeHash = 'f'.repeat(64); }, (v) => { v.sha256SumsSha256 = 'f'.repeat(64); },
      (v) => { v.payloadFileCount += 1; }, (v) => { v.hardlinkEnforced = !v.hardlinkEnforced; },
      (v) => { v.hardlinkLimitation = 'forged'; }, (v) => { v.sealRule = 'forged'; }, (v) => { v.immutabilityDisclaimer = 'forged'; },
    ];
    for (const mutate of mutations) {
      const seal = JSON.parse(sealBytes.toString('utf8')); mutate(seal);
      fs.writeFileSync(sealPath, phase31CanonicalBytes(seal)); compare(false); fs.writeFileSync(sealPath, sealBytes);
    }
    const reservationPath = resolve(params.runsRoot, stageId, attempt, 'ATTEMPT_RESERVATION.json');
    const reservationBytes = fs.readFileSync(reservationPath), reservation = JSON.parse(reservationBytes.toString('utf8'));
    reservation.reservedAt = 'invalid'; fs.writeFileSync(reservationPath, phase31CanonicalBytes(reservation)); compare(false); fs.writeFileSync(reservationPath, reservationBytes);
    const sumsPath = resolve(published.publishedPath!, 'SHA256SUMS'), sumsBytes = fs.readFileSync(sumsPath);
    fs.writeFileSync(sumsPath, sumsBytes.toString('utf8') + sumsBytes.toString('utf8')); compare(false); fs.writeFileSync(sumsPath, sumsBytes);
    compare(true);
    return `20 check IDs preserved; ${mutations.length + 2} real protocol mutations agree with original verifier; restored baseline accepted`;
  });
  check('A14-F8', 'stream copier handles real short reads and writes and refuses early EOF or path replacement', () => {
    const caseRoot = resolve(root, 'copy'), payload = makePayload(caseRoot, 128 * 1024), source = resolve(payload, 'blob.bin');
    const savedRead = fs.readSync, savedWrite = fs.writeSync;
    try {
      fs.readSync = ((fd: number, buffer: NodeJS.ArrayBufferView, offset: number, length: number, position: number | null) => savedRead(fd, buffer, offset, Math.min(length, 777), position)) as typeof fs.readSync;
      fs.writeSync = ((fd: number, buffer: NodeJS.ArrayBufferView, offset: number, length: number, position: number | null) => savedWrite(fd, buffer, offset, Math.min(length, 333), position)) as typeof fs.writeSync;
      syncBuiltinESMExports();
      const row = phase31StreamCopy(source, resolve(caseRoot, 'short-copy.bin'), 'blob.bin');
      assert.equal(row.fileSha256, phase31StreamIdentity(source, 'blob.bin').fileSha256);
    } finally { fs.readSync = savedRead; fs.writeSync = savedWrite; syncBuiltinESMExports(); }
    try {
      fs.readSync = (() => 0) as typeof fs.readSync; syncBuiltinESMExports();
      assert.throws(() => phase31StreamCopy(source, resolve(caseRoot, 'early-eof.bin'), 'blob.bin'), (e: any) => e.violation === 'short_read');
    } finally { fs.readSync = savedRead; syncBuiltinESMExports(); }
    const savedOpen = fs.openSync;
    let changed = false;
    try {
      fs.openSync = ((...args: any[]) => {
        if (!changed && args[0] === source) {
          changed = true; fs.renameSync(source, resolve(payload, 'retained-original.bin')); fs.writeFileSync(source, 'replacement');
        }
        return (savedOpen as (...values: any[]) => number)(...args);
      }) as typeof fs.openSync; syncBuiltinESMExports();
      assert.throws(() => phase31StreamIdentity(source, 'blob.bin'), (e: any) => e.violation === 'path_replacement');
      assert.equal(changed, true);
    } finally { fs.openSync = savedOpen; syncBuiltinESMExports(); }
    return 'short read/write loops preserve bytes; actual early EOF and lstat/open path swap refused';
  });
  check('A14-F9', 'same-fd readback refuses target replacement and source mutation during the actual copy', () => {
    const caseRoot = resolve(root, 'replacement'), payload = makePayload(caseRoot, 128 * 1024);
    const source = resolve(payload, 'blob.bin'), target = resolve(caseRoot, 'target.bin');
    const savedFsync = fs.fsyncSync;
    let targetChanged = false;
    try {
      fs.fsyncSync = ((fd: number) => {
        savedFsync(fd);
        if (!targetChanged && fs.readlinkSync(`/proc/self/fd/${fd}`) === target) {
          targetChanged = true; fs.renameSync(target, resolve(caseRoot, 'retained-target.bin')); fs.writeFileSync(target, 'forged-target');
        }
      }) as typeof fs.fsyncSync; syncBuiltinESMExports();
      assert.throws(() => phase31StreamCopy(source, target, 'blob.bin'), (e: any) => e.violation === 'path_replacement');
      assert.equal(targetChanged, true);
    } finally { fs.fsyncSync = savedFsync; syncBuiltinESMExports(); }
    const savedRead = fs.readSync;
    let sourceChanged = false;
    try {
      fs.readSync = ((...args: any[]) => {
        const count = (savedRead as (...values: any[]) => number)(...args);
        if (!sourceChanged && fs.readlinkSync(`/proc/self/fd/${args[0]}`) === source) {
          sourceChanged = true;
          const fd = fs.openSync(source, 'r+');
          try { fs.writeSync(fd, Buffer.alloc(1, 88), 0, 1, 100000); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        }
        return count;
      }) as typeof fs.readSync; syncBuiltinESMExports();
      assert.throws(() => phase31StreamCopy(source, resolve(caseRoot, 'source-drift-copy.bin'), 'blob.bin'), (e: any) => e.violation === 'physical_drift');
      assert.equal(sourceChanged, true);
    } finally { fs.readSync = savedRead; syncBuiltinESMExports(); }
    return 'target was actually swapped after fsync and source was actually modified during read; both refused, partial files retained';
  });
  if (includeLegacyProbe) check('LEGACY-READALL-COUNTEREXAMPLE', 'the observation probe detects the rejected old large-file read-all chain', () => {
    const caseRoot = resolve(root, 'legacy'), payload = makePayload(caseRoot, 64 * 1024 * 1024 - 511), params = parameters(caseRoot, payload);
    const entries = phase31PayloadEntries(payload);
    reserveAttempt({ ...params, implementationOwner: owner });
    const measured = phase31ObservePhysicalIo(() => publishAttempt({ ...params, implementationOwner: owner,
      workRootBuild: { root: payload, entries, identities: [] }, payloadFiles: [], hardlinkProbe: { linkSupported: true, linkCountReliable: true, detail: 'fixture' } }));
    assert.equal(measured.value.status, 'PUBLISHED');
    assert.ok(measured.observed.maxReadBytes > 16 * 1024 * 1024 && measured.observed.maxAllocationBytes > 16 * 1024 * 1024);
    return JSON.stringify({ diagnosticOnly: true, expectedLegacyContractViolation: true, ...measured.observed });
  });
  return results;
}
