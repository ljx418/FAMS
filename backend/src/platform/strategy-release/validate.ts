import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  CONCLUSIONS, LIMITS, STRATEGY_KEYS, ReleaseError, requireCondition as check,
  type ErrorCode, type FileEntry, type Identity, type Manifest, type ReadRequest, type SealedResult,
} from './contracts.js';

type ObjectValue = Record<string, unknown>;
export const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export const exactEqual = isDeepStrictEqual;

export function object(value: unknown, keys: string[]): ObjectValue {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  const obj = value as ObjectValue;
  check(exactEqual(Object.keys(obj).sort(), [...keys].sort()));
  return obj;
}
export function text(value: unknown, max = 128): asserts value is string {
  check(typeof value === 'string' && value.length > 0 && value === value.trim()
    && !/[\u0000-\u001f\u007f]/u.test(value) && Buffer.byteLength(value) <= max);
}
function hash(value: unknown): asserts value is string { check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)); }
function nullableHash(value: unknown) { if (value !== null) hash(value); }
export function timestamp(value: unknown): number {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value));
  const date = value.slice(0, 10);
  const days = new Date(`${date}T00:00:00Z`);
  check(Number.isFinite(days.getTime()) && days.toISOString().slice(0, 10) === date);
  const [hour, minute, second] = value.slice(11, 19).split(':').map(Number);
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  check(hour < 24 && minute < 60 && second < 60 && (!offset || (+offset[1] < 24 && +offset[2] < 60)));
  const millis = Date.parse(value); check(Number.isFinite(millis)); return millis;
}

// Native JSON.parse supplies grammar validation; this token walk adds duplicate-key/depth checks.
export function parseControlJson(bytes: Buffer): unknown {
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ReleaseError('CONTRACT_INVALID'); }
  check(source.charCodeAt(0) !== 0xfeff);
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { throw new ReleaseError('CONTRACT_INVALID'); }
  const tokens = source.match(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|[{}\[\]:,]|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? [];
  let index = 0;
  function walk(depth: number): void {
    check(depth <= LIMITS.depth);
    const token = tokens[index++];
    if (token === '{') {
      const keys = new Set<string>();
      if (tokens[index] !== '}') do {
        const key = JSON.parse(tokens[index++]) as string;
        check(!keys.has(key)); keys.add(key); check(tokens[index++] === ':'); walk(depth + 1);
      } while (tokens[index] === ',' && Boolean(index++));
      check(tokens[index++] === '}');
    } else if (token === '[') {
      if (tokens[index] !== ']') do { walk(depth + 1); } while (tokens[index] === ',' && Boolean(index++));
      check(tokens[index++] === ']');
    } else { check(token !== undefined && Number.isFinite(typeof parsed === 'number' ? parsed : 0)); }
  }
  try { walk(0); } catch (error) { if (error instanceof ReleaseError) throw error; throw new ReleaseError('CONTRACT_INVALID'); }
  check(index === tokens.length);
  function finite(value: unknown): void {
    if (typeof value === 'number') check(Number.isFinite(value));
    else if (Array.isArray(value)) value.forEach(finite);
    else if (value && typeof value === 'object') Object.values(value).forEach(finite);
  }
  finite(parsed); return parsed;
}
export function relativePath(value: unknown): asserts value is string {
  text(value, 4096);
  check(!value.includes('\\') && !value.includes(':') && !value.startsWith('/')
    && value.split('/').every(part => part !== '' && part !== '.' && part !== '..'), 'PATH_REJECTED');
}
export function ancestors(file: string) {
  const absolute = path.resolve(file);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split('/').filter(Boolean)) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    check(!stat.isSymbolicLink(), 'LINK_REJECTED');
  }
}
export function fingerprint(stat: fs.BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink, stat.mode].join(':');
}
export interface FileStamp { file: string; fingerprint: string; digest: string; }
export function readBounded(file: string, max: number, expectedHash?: string, expectedBytes?: number,
  options: { missingCode?: ErrorCode; hashCode?: ErrorCode; afterChunk?: () => void } = {}): { bytes: Buffer; stamp: FileStamp } {
  try {
  ancestors(file);
  const before = fs.lstatSync(file, { bigint: true });
  check(before.isFile() && before.nlink === 1n, before.isSymbolicLink() || before.nlink > 1n ? 'LINK_REJECTED' : 'INTEGRITY_INVALID');
  check(before.size <= BigInt(max) && (expectedBytes === undefined || before.size === BigInt(expectedBytes)), 'INTEGRITY_INVALID');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    check(fingerprint(opened) === fingerprint(before), 'INPUT_CHANGED');
    const chunks: Buffer[] = []; let total = 0;
    while (true) {
      const chunk = Buffer.alloc(Math.min(65536, max + 1 - total));
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      total += n; check(total <= max, 'INTEGRITY_INVALID'); chunks.push(chunk.subarray(0, n)); options.afterChunk?.();
    }
    const after = fs.fstatSync(fd, { bigint: true });
    check(fingerprint(after) === fingerprint(before) && fs.lstatSync(file, { bigint: true }).ino === before.ino, 'INPUT_CHANGED');
    const bytes = Buffer.concat(chunks, total); const digest = sha256(bytes);
    check(expectedHash === undefined || digest === expectedHash, options.hashCode ?? 'INTEGRITY_INVALID');
    return { bytes, stamp: { file, fingerprint: fingerprint(after), digest } };
  } finally { fs.closeSync(fd); }
  } catch (error) {
    if (options.missingCode && (error as NodeJS.ErrnoException).code === 'ENOENT') throw new ReleaseError(options.missingCode);
    throw error;
  }
}
function identity(value: ObjectValue): Identity {
  for (const key of ['programId', 'releaseId', 'runId']) text(value[key]);
  check(STRATEGY_KEYS.includes(value.strategyKey as typeof STRATEGY_KEYS[number]));
  return value as unknown as Identity;
}
function sameIdentity(value: Identity, expected: Identity): void {
  for (const key of ['programId', 'strategyKey', 'releaseId', 'runId'] as const) check(value[key] === expected[key], 'IDENTITY_MISMATCH');
}
function strings(value: unknown, min: number, max = 500): asserts value is string[] {
  check(Array.isArray(value) && value.length >= min && value.length <= max);
  for (const item of value) text(item, 4096);
  check(new Set(value).size === value.length);
}
function outside(file: string, root: string) { const rel = path.relative(root, path.resolve(file)); check(rel !== '' && (rel === '..' || rel.startsWith('../')), 'AUTHORIZATION_INVALID'); }

export interface VerifiedRelease {
  manifest: Manifest; result: SealedResult; expectedProjection: unknown;
  stamps: FileStamp[]; releaseRoot: string; allFiles: string[]; inputTreeSha256: string;
}
export function listFiles(root: string): string[] {
  const result: string[] = []; let entries = 0;
  function walk(relative: string, depth: number) {
    check(depth <= LIMITS.depth, 'FILE_SET_INVALID');
    const directory = fs.opendirSync(path.join(root, relative));
    try { let entry: fs.Dirent | null;
    while ((entry = directory.readSync()) !== null) {
      check(++entries <= 1000, 'FILE_SET_INVALID');
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      relativePath(rel); check(!entry.isSymbolicLink(), 'LINK_REJECTED');
      if (entry.isDirectory()) { const before = result.length; walk(rel, depth + 1); check(result.length > before, 'FILE_SET_INVALID'); }
      else { check(entry.isFile(), 'INTEGRITY_INVALID'); result.push(rel); }
    } } finally { directory.closeSync(); }
  }
  walk('', 0); return result.sort();
}
export interface SyntheticReadProbe { path: string; afterChunk: () => void; }
export function validateRelease(request: ReadRequest, now = new Date(), probe?: SyntheticReadProbe): VerifiedRelease {
  try {
    check(request && request.anchor && request.releaseRoot, 'BLOCKED_INPUT_NOT_HANDED_OVER');
    const { anchor } = request;
    object(anchor, ['programId', 'strategyKey', 'releaseId', 'runId', 'manifestSha256', 'sourceManifestSha256', 'acceptanceReceiptSha256', 'parentManifestSha256', 'authorizationSha256', 'expectedDtoSha256', 'consumerPrincipal', 'evaluationAt']);
    identity(anchor as unknown as ObjectValue); text(anchor.consumerPrincipal); timestamp(anchor.evaluationAt);
    for (const key of ['manifestSha256', 'sourceManifestSha256', 'acceptanceReceiptSha256', 'authorizationSha256', 'expectedDtoSha256'] as const) hash(anchor[key]);
    nullableHash(anchor.parentManifestSha256); check(Number.isFinite(now.getTime()));
    const root = path.resolve(request.releaseRoot); ancestors(root); check(fs.lstatSync(root).isDirectory(), 'PATH_REJECTED');
    if (probe) {
      check(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1' && /^\/work\/synthetic-\d+\/release$/.test(root));
      check(path.resolve(probe.path).startsWith(`${root}/`));
    }
    outside(request.authorizationPath, root); outside(request.expectedDtoPath, root);
    const auth = readBounded(request.authorizationPath, LIMITS.control, anchor.authorizationSha256, undefined, { missingCode: 'AUTHORIZATION_INVALID', hashCode: 'IDENTITY_MISMATCH' });
    const expected = readBounded(request.expectedDtoPath, LIMITS.control, anchor.expectedDtoSha256, undefined, { missingCode: 'IDENTITY_MISMATCH', hashCode: 'IDENTITY_MISMATCH' });
    const a = object(parseControlJson(auth.bytes), ['schemaVersion', 'authorizationId', 'userEvidenceRef', 'authorizedBy', 'consumerPrincipal', 'consumerProgram', 'programId', 'strategyKey', 'releaseId', 'runId', 'manifestSha256', 'acceptanceReceiptSha256', 'parentManifestSha256', 'scope', 'issuedAt', 'validUntil']);
    check(a.schemaVersion === 'fams.release-consumption.v1', 'AUTHORIZATION_INVALID'); identity(a); sameIdentity(a as unknown as Identity, anchor);
    for (const key of ['authorizationId', 'userEvidenceRef', 'authorizedBy', 'consumerPrincipal']) text(a[key]);
    check(a.consumerPrincipal === anchor.consumerPrincipal && a.consumerProgram === 'FAMS_PLATFORM_P1'
      && exactEqual(a.scope, ['read_result', 'read_evidence']) && timestamp(a.issuedAt) <= now.getTime() && timestamp(a.validUntil) > now.getTime(), 'AUTHORIZATION_INVALID');
    check(a.manifestSha256 === anchor.manifestSha256 && a.acceptanceReceiptSha256 === anchor.acceptanceReceiptSha256, 'IDENTITY_MISMATCH');
    check(a.parentManifestSha256 === anchor.parentManifestSha256, 'PARENT_IDENTITY_MISMATCH');
    const e = object(parseControlJson(expected.bytes), ['schemaVersion', 'approvedBy', 'userEvidenceRef', 'manifestSha256', 'sourceManifestSha256', 'acceptanceReceiptSha256', 'projection']);
    check(e.schemaVersion === 'fams.p1.expected.v1'); text(e.approvedBy); text(e.userEvidenceRef);
    for (const key of ['manifestSha256', 'sourceManifestSha256', 'acceptanceReceiptSha256'] as const) check(e[key] === anchor[key], 'IDENTITY_MISMATCH');
    const manifestRead = readBounded(path.join(root, 'manifest.json'), LIMITS.control, anchor.manifestSha256, undefined, { missingCode: 'FILE_SET_INVALID', hashCode: 'IDENTITY_MISMATCH' });
    const m = object(parseControlJson(manifestRead.bytes), ['schemaVersion', 'programId', 'strategyKey', 'releaseId', 'runId', 'sourceManifestSha256', 'acceptanceReceiptSha256', 'parentManifestSha256', 'files']);
    check(m.schemaVersion === 'fams.sealed-release.v1'); identity(m); sameIdentity(m as unknown as Identity, anchor);
    for (const key of ['sourceManifestSha256', 'acceptanceReceiptSha256'] as const) check(m[key] === anchor[key], 'IDENTITY_MISMATCH');
    check(m.parentManifestSha256 === anchor.parentManifestSha256, 'PARENT_IDENTITY_MISMATCH');
    check(Array.isArray(m.files) && m.files.length >= 3 && m.files.length <= LIMITS.files, 'FILE_SET_INVALID');
    const files = m.files as unknown[]; const paths = new Set<string>(['manifest.json']); const roles = new Map<string, number>(); let total = manifestRead.bytes.length;
    const prefixes = new Map<string, string>([['manifest.json', 'manifest.json']]);
    const stamps = [auth.stamp, expected.stamp, manifestRead.stamp]; const payloads = new Map<string, Buffer>();
    for (const value of files) {
      const row = object(value, ['path', 'bytes', 'sha256', 'role']); relativePath(row.path); hash(row.sha256);
      check(Number.isSafeInteger(row.bytes) && (row.bytes as number) >= 0 && (row.bytes as number) <= LIMITS.file, 'INTEGRITY_INVALID');
      check(['source_manifest', 'acceptance_receipt', 'result', 'evidence'].includes(row.role as string));
      const key = row.path.toLowerCase(); check(!paths.has(key), 'FILE_SET_INVALID'); paths.add(key);
      const parts = row.path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const prefix = parts.slice(0, i).join('/'); const folded = prefix.toLowerCase();
        const prior = prefixes.get(folded); check(prior === undefined || prior === prefix, 'FILE_SET_INVALID'); prefixes.set(folded, prefix);
      }
      roles.set(row.role as string, (roles.get(row.role as string) ?? 0) + 1);
      total += row.bytes as number; check(total <= LIMITS.total, 'INTEGRITY_INVALID');
      const file = path.join(root, row.path);
      const bytes = readBounded(file, row.role === 'result' ? LIMITS.result : LIMITS.file, row.sha256, row.bytes as number,
        { missingCode: 'FILE_SET_INVALID', afterChunk: probe?.path === file ? probe.afterChunk : undefined });
      stamps.push(bytes.stamp); payloads.set(row.path, bytes.bytes);
      if (row.role === 'source_manifest') check(row.sha256 === anchor.sourceManifestSha256, 'IDENTITY_MISMATCH');
      if (row.role === 'acceptance_receipt') check(row.sha256 === anchor.acceptanceReceiptSha256, 'IDENTITY_MISMATCH');
    }
    for (const role of ['source_manifest', 'acceptance_receipt', 'result']) check(roles.get(role) === 1, 'FILE_SET_INVALID');
    const manifest = m as unknown as Manifest; const allFiles = listFiles(root);
    check(exactEqual(allFiles, ['manifest.json', ...manifest.files.map(f => f.path)].sort()), 'FILE_SET_INVALID');
    const resultEntry = manifest.files.find(f => f.role === 'result') as FileEntry;
    const r = object(parseControlJson(payloads.get(resultEntry.path)!), ['schemaVersion', 'programId', 'strategyKey', 'releaseId', 'runId', 'dataAsOf', 'researchConclusion', 'qualificationValidUntil', 'summary', 'limitations', 'evidenceRefs']);
    check(r.schemaVersion === 'fams.sealed-result.v1'); identity(r); sameIdentity(r as unknown as Identity, anchor);
    timestamp(r.dataAsOf); if (r.qualificationValidUntil !== null) timestamp(r.qualificationValidUntil);
    check(CONCLUSIONS.includes(r.researchConclusion as typeof CONCLUSIONS[number])); text(r.summary, 4096);
    strings(r.limitations, 1); strings(r.evidenceRefs, 0);
    for (const ref of r.evidenceRefs) { relativePath(ref); check(payloads.has(ref), 'FILE_SET_INVALID'); }
    const ordered = [...manifest.files].sort((x, y) => Buffer.compare(Buffer.from(x.path), Buffer.from(y.path)));
    const verified = { manifest, result: r as unknown as SealedResult, expectedProjection: e.projection, stamps, releaseRoot: root, allFiles,
      inputTreeSha256: sha256(ordered.map(f => `${f.path}\0${f.bytes}\0${f.sha256}\n`).join('')) };
    assertUnchanged(verified); return verified;
  } catch (error) {
    if (error instanceof ReleaseError) throw error;
    throw new ReleaseError('IO_FAILURE');
  }
}
export function assertUnchanged(verified: VerifiedRelease): void {
  assertStableTree(verified.releaseRoot, verified.allFiles, verified.stamps);
}

export function assertStableTree(root: string, files: string[], stamps: FileStamp[]): void {
  try {
    check(exactEqual(listFiles(root), files), 'INPUT_CHANGED');
    for (const stamp of stamps) {
      ancestors(stamp.file); const stat = fs.lstatSync(stamp.file, { bigint: true });
      check(fingerprint(stat) === stamp.fingerprint, 'INPUT_CHANGED');
    }
  } catch { throw new ReleaseError('INPUT_CHANGED'); }
}
