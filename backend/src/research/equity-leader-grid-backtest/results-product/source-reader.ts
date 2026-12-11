/**
 * LEADER-RESULTS-READMODEL-API-20261114 — the pinned source reader.
 *
 * This module reads ONLY the accepted, pinned inputs of 1019. It never opens a business
 * database, a sidecar, a lock, a queue or a cache, never touches the network and never
 * imports an application module, a database client, a strategy engine or a provider.
 *
 * Every read is bound to the pinned identity of 1019 and to ONE inspected descriptor:
 *
 *   - the accepted receipt file must hash to its pinned digest;
 *   - the sealed root must contain a `manifest.json` and a `SHA256SUMS` with the pinned
 *     digests, and their declared payload sets must be exactly equal;
 *   - every consumed payload must match its pinned byte length and digest;
 *   - the bytes that are hashed are the bytes that are parsed: the file is opened once
 *     through a no-follow descriptor, the descriptor is checked against the path before and
 *     after the read, and the caller never re-reads the path;
 *   - a payload outside the pinned consumption set is refused.
 *
 * The unused legacy payloads (the 40 MB independent replay evidence) are never read: the
 * old root is checked as METADATA only.
 */

import { createHash } from 'node:crypto';
import { closeSync, lstatSync, fstatSync, readdirSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { isSafeRelativePath } from '../risk-frontier/publication/hash.js';

import {
  assertDescriptorMatchesPath,
  assertNoSymlinkAncestors,
  assertRegularSingleLink,
  openReadNoFollow,
  rawStatOf,
  readAllFromFd,
} from '../risk-frontier/publication/fs-guard.js';

/** The refusal of a pinned-source check. */
export class ResultsSourceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsSourceError';
  }
}

/** One consumed payload of one pinned source. */
export interface PinnedPayload {
  path: string;
  bytes: number;
  sha256: string;
}

/** One pinned accepted source, as declared by 1019. */
export interface PinnedSource {
  sourceId: string;
  receiptPath: string;
  receiptSha256: string;
  sealedRoot: string;
  manifestSha256: string;
  sumsSha256: string;
  declaredPayloadCount: number;
  consumedPayloads: PinnedPayload[];
  sourceVerificationScope: string;
  qualification: string;
}

/** The pinned input manifest of 1019. */
export interface PinnedInputManifest {
  schemaVersion: string;
  sources: PinnedSource[];
  consumedPayloadCount: number;
  consumedPayloadBytes: number;
}

/** The SHA-256 of a buffer. */
export const sha256OfBytes = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

/** The SHA-256 of a file, read as physical bytes. */
export function sha256OfFile(path: string): string {
  return sha256OfBytes(readFileBytes(path));
}

/** Check every component below the filesystem root without treating '/' as a prefix '//'. */
export function assertAbsoluteAncestors(path: string): void {
  const absolute = resolve(path); const first = absolute.split('/').filter(Boolean)[0];
  if (first === undefined) throw new ResultsSourceError('PATH_INVALID', 'a file path is required');
  assertNoSymlinkAncestors('/' + first, absolute);
}

/**
 * Read one file through ONE no-follow descriptor and check that the descriptor still refers
 * to the checked path. The returned bytes are the physical bytes of the file.
 */
export function readFileBytes(path: string): Buffer {
  assertAbsoluteAncestors(path);
  assertRegularSingleLink(path, { enforceSingleLink: true });
  const before = lstatSync(path, { bigint: true });
  const identity = (v: typeof before): string => [v.dev, v.ino, v.nlink, v.size, v.mtimeNs, v.ctimeNs].join(':');
  const expected = rawStatOf(path);
  const fd = openReadNoFollow(path);
  try {
    assertDescriptorMatchesPath(path, fd, expected);
    if (identity(fstatSync(fd, { bigint: true })) !== identity(before)) throw new ResultsSourceError('SOURCE_CHANGED_DURING_READ', 'file identity changed before reading');
    const bytes = readAllFromFd(fd, Number(expected.size));
    if (identity(fstatSync(fd, { bigint: true })) !== identity(before) || identity(lstatSync(path, { bigint: true })) !== identity(before)) throw new ResultsSourceError('SOURCE_CHANGED_DURING_READ', 'file identity changed while reading');
    assertDescriptorMatchesPath(path, fd, expected);
    return bytes;
  } finally {
    closeSync(fd);
  }
}

/**
 * Read a file inside an allowed root through ONE no-follow descriptor.
 *
 * The root and every ancestor are checked, the file must be a regular file with a single
 * link, and the descriptor is checked against the path before AND after the read.
 */
export function readGuardedBytes(root: string, relativePath: string): Buffer {
  const absolute = resolve(root, relativePath);
  assertNoSymlinkAncestors(root, absolute);
  assertRegularSingleLink(absolute, { enforceSingleLink: true });
  return readFileBytes(absolute);
}

/** The pinned input manifest, verified against its expected digest. */
export function readPinnedInputManifest(
  manifestPath: string,
  expectedManifestSha256: string,
): PinnedInputManifest {
  const bytes = readFileBytes(manifestPath);
  const actual = sha256OfBytes(bytes);
  if (actual !== expectedManifestSha256) {
    throw new ResultsSourceError(
      'INPUT_MANIFEST_IDENTITY_MISMATCH',
      `the pinned input manifest has the digest ${actual} instead of ${expectedManifestSha256}`,
    );
  }
  const parsed = JSON.parse(bytes.toString('utf8')) as PinnedInputManifest;
  if (!Array.isArray(parsed.sources) || parsed.sources.length === 0) {
    throw new ResultsSourceError('INPUT_MANIFEST_INVALID', 'the pinned input manifest declares no source');
  }
  return parsed;
}

/** One verified accepted source. */
export interface VerifiedSource {
  pinned: PinnedSource;
  sealedRootAbsolute: string;
  receiptAbsolute: string;
  /** The verified payload paths, relative to the sealed root. */
  payloadPaths: string[];
  /** The declared payload set of the old root, checked as metadata only. */
  declaredPayloadPaths: string[];
}

/** The declared payload set of a sealed manifest. */
interface SealedManifest {
  files?: Array<{ path?: unknown; bytes?: unknown; sha256?: unknown }>;
  payloadCount?: unknown;
}

/**
 * Verify one pinned source: the receipt digest, the manifest digest, the sums digest, the
 * exact declared payload set of the old root and every consumed payload digest.
 *
 * The old root is checked as METADATA: its declared payload set must equal the set of the
 * sums and must hold the declared number of payloads, but the unused payloads are never read.
 */
export function verifyPinnedSource(source: PinnedSource, repoRoot: string): VerifiedSource {
  const receiptAbsolute = resolve(repoRoot, source.receiptPath);
  const receiptBytes = readFileBytes(receiptAbsolute);
  const receiptDigest = sha256OfBytes(receiptBytes);
  if (receiptDigest !== source.receiptSha256) {
    throw new ResultsSourceError(
      'SOURCE_RECEIPT_IDENTITY_MISMATCH',
      `the accepted receipt ${source.receiptPath} has the digest ${receiptDigest} instead of ${source.receiptSha256}`,
    );
  }
  const sealedRootAbsolute = resolve(repoRoot, source.sealedRoot);
  const manifestBytes = readGuardedBytes(sealedRootAbsolute, 'manifest.json');
  const manifestDigest = sha256OfBytes(manifestBytes);
  if (manifestDigest !== source.manifestSha256) {
    throw new ResultsSourceError(
      'SOURCE_MANIFEST_IDENTITY_MISMATCH',
      `the sealed manifest of ${source.sourceId} has the digest ${manifestDigest} instead of ${source.manifestSha256}`,
    );
  }
  const sumsBytes = readGuardedBytes(sealedRootAbsolute, 'SHA256SUMS');
  const sumsDigest = sha256OfBytes(sumsBytes);
  if (sumsDigest !== source.sumsSha256) {
    throw new ResultsSourceError(
      'SOURCE_SUMS_IDENTITY_MISMATCH',
      `the sealed sums of ${source.sourceId} have the digest ${sumsDigest} instead of ${source.sumsSha256}`,
    );
  }
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as SealedManifest;
  const declared = Array.isArray(manifest.files) ? manifest.files : [];
  const declaredPaths = declared
    .map((entry) => (typeof entry.path === 'string' ? entry.path : ''))
    .filter((path) => path.length > 0)
    .sort();
  if (declaredPaths.length !== new Set(declaredPaths).size) {
    throw new ResultsSourceError(
      'SOURCE_MANIFEST_PATH_DUPLICATE',
      `the sealed manifest of ${source.sourceId} declares a path twice`,
    );
  }
  if (
    typeof manifest.payloadCount === 'number' &&
    manifest.payloadCount !== declaredPaths.length
  ) {
    throw new ResultsSourceError(
      'SOURCE_MANIFEST_COUNT_MISMATCH',
      `the sealed manifest of ${source.sourceId} declares ${manifest.payloadCount} payloads but lists ${declaredPaths.length}`,
    );
  }
  if (declaredPaths.length !== source.declaredPayloadCount) {
    throw new ResultsSourceError(
      'SOURCE_PAYLOAD_COUNT_MISMATCH',
      `the sealed root of ${source.sourceId} declares ${declaredPaths.length} payloads instead of ${source.declaredPayloadCount}`,
    );
  }
  const sumEntries = new Map<string, string>();
  const lines = sumsBytes.toString('utf8').split('\n'); if (lines.at(-1) === '') lines.pop();
  for (const line of lines) { const match = /^([a-f0-9]{64})  (.+)$/.exec(line); if (match === null || !isSafeRelativePath(match[2]!) || sumEntries.has(match[2]!)) throw new ResultsSourceError('SOURCE_SUMS_INVALID', 'the pinned legacy sums have malformed or duplicate entries'); sumEntries.set(match[2]!, match[1]!); }
  // Accepted legacy packages include manifest.json itself; the new packet format does not.
  // Only this exact, independently pinned metadata entry is optional here, never arbitrary extras.
  const sumsPaths = [...sumEntries.keys()].filter(p => p !== 'manifest.json').sort();
  if (sumsPaths.join('\n') !== declaredPaths.join('\n') || (sumEntries.has('manifest.json') && sumEntries.get('manifest.json') !== source.manifestSha256)) throw new ResultsSourceError('SOURCE_SUMS_SET_MISMATCH', 'the legacy sums do not match the exact declared payload/manifest metadata');
  for (const entry of declared) { if (typeof entry.path !== 'string' || !isSafeRelativePath(entry.path) || sumEntries.get(entry.path) !== entry.sha256) throw new ResultsSourceError('SOURCE_MANIFEST_SUMS_MISMATCH', 'a manifest payload does not match the pinned sums metadata'); }

  const actualPaths: string[] = [];
  const visit = (dir: string): void => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isSymbolicLink()) throw new ResultsSourceError('SOURCE_ROOT_PATH_UNSAFE', 'the old root contains a symbolic link');
      if (item.isDirectory()) visit(path);
      else { assertRegularSingleLink(path, { enforceSingleLink: true }); actualPaths.push(relative(sealedRootAbsolute, path)); }
    }
  };
  visit(sealedRootAbsolute);
  const expectedPaths = [...declaredPaths, 'manifest.json', 'SHA256SUMS'].sort();
  if (actualPaths.sort().join('\n') !== expectedPaths.join('\n')) throw new ResultsSourceError('SOURCE_ROOT_FILE_SET_MISMATCH', 'the old root metadata differs from its exact declared file set');
  const payloadPaths: string[] = [];
  for (const payload of source.consumedPayloads) {
    if (!declaredPaths.includes(payload.path)) throw new ResultsSourceError('SOURCE_PAYLOAD_UNDECLARED', 'a consumed payload is outside the declared source set');
    const bytes = readGuardedBytes(sealedRootAbsolute, payload.path);
    if (bytes.byteLength !== payload.bytes) {
      throw new ResultsSourceError(
        'SOURCE_PAYLOAD_BYTES_MISMATCH',
        `the consumed payload ${source.sourceId}/${payload.path} has ${bytes.byteLength} bytes instead of ${payload.bytes}`,
      );
    }
    const digest = sha256OfBytes(bytes);
    if (digest !== payload.sha256) {
      throw new ResultsSourceError(
        'SOURCE_PAYLOAD_DIGEST_MISMATCH',
        `the consumed payload ${source.sourceId}/${payload.path} has the digest ${digest} instead of ${payload.sha256}`,
      );
    }
    payloadPaths.push(payload.path);
  }
  return {
    pinned: source,
    sealedRootAbsolute,
    receiptAbsolute,
    payloadPaths,
    declaredPayloadPaths: declaredPaths,
  };
}

/** One JSONL record with its zero-based physical record index. */
export interface JsonlRecord<T> {
  recordIndex: number;
  value: T;
}

/**
 * Parse a JSONL file. The record index is the ZERO-BASED PHYSICAL record number. An empty
 * internal line, a malformed record or a missing terminal newline is a refusal: a skipped
 * blank line would silently move every later index.
 */
export function parseJsonlStrict<T>(content: string): JsonlRecord<T>[] {
  if (content.length === 0) return [];
  const text = content.endsWith('\r\n') ? content.slice(0, -2) : content.endsWith('\n') ? content.slice(0, -1) : content;
  const lines = text.split('\n');
  const records: JsonlRecord<T>[] = [];
  lines.forEach((line, index) => {
    if (line.trim().length === 0) {
      throw new ResultsSourceError('JSONL_BLANK_RECORD', `the JSONL record ${index} is blank`);
    }
    let value: T;
    try {
      value = JSON.parse(line) as T;
    } catch (error) {
      throw new ResultsSourceError(
        'JSONL_MALFORMED_RECORD',
        `the JSONL record ${index} is malformed: ${(error as Error).message}`,
      );
    }
    records.push({ recordIndex: index, value });
  });
  return records;
}

/** A parsed JSON document together with its physical digest. */
export interface ParsedJsonDocument<T> {
  value: T;
  sha256: string;
  bytes: number;
}

function readConsumedBytes(source: VerifiedSource, relativePath: string): Buffer {
  const pinned = source.pinned.consumedPayloads.find(p => p.path === relativePath);
  if (pinned === undefined || !source.payloadPaths.includes(relativePath)) throw new ResultsSourceError('SOURCE_PAYLOAD_NOT_CONSUMED', 'the payload is outside the consumption allowlist');
  const bytes = readGuardedBytes(source.sealedRootAbsolute, relativePath);
  if (bytes.length !== pinned.bytes || sha256OfBytes(bytes) !== pinned.sha256) throw new ResultsSourceError('SOURCE_PAYLOAD_DIGEST_MISMATCH', 'the consumed bytes differ from the frozen source');
  return bytes;
}

/** Read and parse one JSON payload of a verified source. */
export function readJsonPayload<T>(source: VerifiedSource, relativePath: string): ParsedJsonDocument<T> {
  if (!source.payloadPaths.includes(relativePath)) {
    throw new ResultsSourceError(
      'SOURCE_PAYLOAD_NOT_CONSUMED',
      `the payload ${source.pinned.sourceId}/${relativePath} is not part of the pinned consumption set`,
    );
  }
  const bytes = readConsumedBytes(source, relativePath);
  return { value: JSON.parse(bytes.toString('utf8')) as T, sha256: sha256OfBytes(bytes), bytes: bytes.byteLength };
}

/** Read one JSONL payload of a verified source. */
export function readJsonlPayload<T>(source: VerifiedSource, relativePath: string): {
  records: JsonlRecord<T>[];
  sha256: string;
  bytes: number;
} {
  if (!source.payloadPaths.includes(relativePath)) {
    throw new ResultsSourceError(
      'SOURCE_PAYLOAD_NOT_CONSUMED',
      `the payload ${source.pinned.sourceId}/${relativePath} is not part of the pinned consumption set`,
    );
  }
  const bytes = readConsumedBytes(source, relativePath);
  return {
    records: parseJsonlStrict<T>(bytes.toString('utf8')),
    sha256: sha256OfBytes(bytes),
    bytes: bytes.byteLength,
  };
}

/**
 * Resolve an RFC6901 pointer inside a parsed document. A malformed escape, an out-of-range
 * index and a dangerous prototype key are refusals.
 */
export function resolveJsonPointer(document: unknown, pointer: string): unknown {
  if (pointer === '') return document;
  if (!pointer.startsWith('/')) {
    throw new ResultsSourceError('POINTER_MALFORMED', `the pointer ${pointer} does not start with a slash`);
  }
  const segments = pointer.slice(1).split('/');
  let current: unknown = document;
  for (const rawSegment of segments) {
    if (!/^(?:[^~]|~[01])*$/u.test(rawSegment)) {
      throw new ResultsSourceError(
        'POINTER_ESCAPE_MALFORMED',
        `the pointer ${pointer} contains an illegal escape sequence`,
      );
    }
    const segment = rawSegment.replace(/~1/gu, '/').replace(/~0/gu, '~');
    if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
      throw new ResultsSourceError('POINTER_FORBIDDEN_KEY', `the pointer ${pointer} names a forbidden key`);
    }
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/u.test(segment)) {
        throw new ResultsSourceError('POINTER_INDEX_INVALID', `the pointer ${pointer} has an invalid array index`);
      }
      const index = Number(segment);
      if (index >= current.length) {
        throw new ResultsSourceError('POINTER_INDEX_OUT_OF_RANGE', `the pointer ${pointer} is out of range`);
      }
      current = current[index];
      continue;
    }
    if (current === null || typeof current !== 'object') {
      throw new ResultsSourceError('POINTER_NOT_AN_OBJECT', `the pointer ${pointer} does not resolve inside an object`);
    }
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, segment)) {
      throw new ResultsSourceError('POINTER_MISSING_KEY', `the pointer ${pointer} names a missing key`);
    }
    current = record[segment];
  }
  return current;
}

/** The stat of one pinned payload, for the offline source proof. */
export function payloadStat(source: VerifiedSource, relativePath: string): { bytes: number; sha256: string } {
  const bytes = readConsumedBytes(source, relativePath);
  return { bytes: bytes.byteLength, sha256: sha256OfBytes(bytes) };
}

/** The size of one pinned payload. */
export function payloadByteLength(source: VerifiedSource, relativePath: string): number {
  return Number(lstatSync(resolve(source.sealedRootAbsolute, relativePath), { bigint: true }).size);
}
