/**
 * PHASE31B-PROVIDER-BOUNDARY — the frozen contracts of the restricted acquisition boundary.
 *
 * This module owns the schema versions, the closed field sets, the byte budgets and the
 * canonical serialization of the boundary. It shares NO semantic implementation with the
 * producer, with the independent verifier or with the third read-back: every one of them
 * owns its own parser and its own normalizer, and they only share the schema, the canonical
 * serialization and the semantics free hash.
 *
 * Nothing in this module reads the network, writes a file or decides an economic fact.
 */

import { createHash } from 'node:crypto';

/** The stage of this boundary. */
export const PHASE31B_STAGE_ID = 'PHASE31B-PROVIDER-BOUNDARY' as const;

/** The version of the frozen contract 146. */
export const PHASE31B_CONTRACT_VERSION = 'phase31b.provider-boundary.v1' as const;

/** The attempt of this candidate. */
export const PHASE31B_ATTEMPT = 'R1' as const;

/** The schema version of one provider envelope. */
export const PHASE31B_PROVIDER_ENVELOPE_SCHEMA = 'fams.phase31b.provider-envelope.v1' as const;

/** The schema version of the typed request IPC. */
export const PHASE31B_IPC_SCHEMA = 'fams.phase31b.ipc.v1' as const;

/** The schema version of the writer IPC between a role and the accountant. */
export const PHASE31B_WRITER_SCHEMA = 'fams.phase31b.writer.v1' as const;

/** The schema version of the wire ledger of the boundary. */
export const PHASE31B_WIRE_LEDGER_SCHEMA = 'fams.phase31b.wire-ledger.v1' as const;

/** The only source kind that this stage may write. */
export const PHASE31B_SOURCE_KIND_FIXTURE = 'NETWORK_BOUNDARY_FIXTURE' as const;

/** The source kind that only a later, separately activated stage may write. */
export const PHASE31B_SOURCE_KIND_PUBLIC = 'PUBLIC_PROVIDER' as const;

/** The statuses of one provider envelope. */
export const PHASE31B_ENVELOPE_STATUSES: readonly string[] = Object.freeze([
  'SUCCESS',
  'VERIFIED_EMPTY',
  'INCOMPLETE',
  'FAILED',
]);

/** The types of one wire ledger record. */
export const PHASE31B_LEDGER_TYPES: readonly string[] = Object.freeze([
  'RESERVATION',
  'COMPLETION',
  'REUSE',
  'CONFLICT',
  'TERMINAL',
]);

/** The maximum number of wire exchanges of one job. */
export const PHASE31B_WIRE_BUDGET_MAX = 10_000;

/** The maximum number of transient retries of one exchange. */
export const PHASE31B_MAX_RETRIES = 2;

/** The backoff of the transient retries, in milliseconds. */
export const PHASE31B_RETRY_BACKOFF_MS: readonly number[] = Object.freeze([5_000, 20_000]);

/** The total deadline of one protocol exchange, in milliseconds. */
export const PHASE31B_EXCHANGE_TIMEOUT_MS = 40_000;

/** The maximum size of one writer chunk. */
export const PHASE31B_MAX_CHUNK_BYTES = 64 * 1024;

/** The maximum size of one IPC frame. */
export const PHASE31B_MAX_FRAME_BYTES = 1024 * 1024;

/** The maximum size of one compressed or transmitted page. */
export const PHASE31B_MAX_PAGE_BYTES = 8 * 1024 * 1024;

/** The maximum size of one decompressed page. */
export const PHASE31B_MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

/** The maximum size of one logical cache. */
export const PHASE31B_MAX_LOGICAL_CACHE_BYTES = 32 * 1024 * 1024;

/** The maximum size of one canonical row. */
export const PHASE31B_MAX_ROW_BYTES = 1024 * 1024;

/** The maximum size of one shard. */
export const PHASE31B_MAX_SHARD_BYTES = 64 * 1024 * 1024;

/** The maximum size of one metadata file. */
export const PHASE31B_MAX_METADATA_BYTES = 16 * 1024 * 1024;

/** The maximum size of the complete work disk of one job. */
export const PHASE31B_DISK_BUDGET_BYTES = 24 * 1024 * 1024 * 1024;

/** The pinned digest of the software manifest of the stage. */
export const PHASE31B_SOFTWARE_MANIFEST_SHA256 =
  'a987a0b56610f6e1d68d5c556266101afa6918a46e33012f73803e71a2154b5d';

/** The package version of the pinned SDK. */
export const PHASE31B_PACKAGE_VERSION = '0.9.1';

/** The module version of the pinned SDK. */
export const PHASE31B_MODULE_VERSION = '00.9.10';

/** The fixed live destination of the provider, which this stage never opens. */
export const PHASE31B_LIVE_HOST = 'public-api.baostock.com' as const;

/** The fixed live destination port of the provider, which this stage never opens. */
export const PHASE31B_LIVE_PORT = 10_030;

/** The refusal of the boundary. */
export class Phase31BError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`${['resource', 'wire-budget', 'disk-budget', 'environment'].includes(rule)
      ? 'BLOCKED_RESOURCE'
      : 'EVIDENCE_REJECTED'} ${rule}: ${detail}`);
    this.name = 'Phase31BError';
  }
}

/** The canonical JSON of a value: the sorted keys and the frozen array order. */
export function phase31bCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => phase31bCanonicalJson(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${phase31bCanonicalJson(source[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The canonical bytes of a value: the canonical JSON and the final line feed. */
export function phase31bCanonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${phase31bCanonicalJson(value)}\n`, 'utf8');
}

/** The SHA-256 of the canonical bytes of a value. */
export function phase31bCanonicalDigest(value: unknown): string {
  return createHash('sha256').update(phase31bCanonicalJson(value), 'utf8').digest('hex');
}

/** The SHA-256 of the canonical FILE bytes of a value. */
export function phase31bCanonicalFileDigest(value: unknown): string {
  return createHash('sha256').update(phase31bCanonicalBytes(value)).digest('hex');
}

/** The closed field set of one provider envelope. */
export const PHASE31B_ENVELOPE_FIELDS: readonly string[] = Object.freeze([
  'schemaVersion',
  'sourceKind',
  'logicalId',
  'method',
  'args',
  'softwareManifestSha256',
  'packageVersion',
  'moduleVersion',
  'attemptId',
  'startedAt',
  'completedAt',
  'fields',
  'rows',
  'pages',
  'status',
  'errorCode',
  'errorMessage',
  'responseContentSha256',
]);

/** The closed field set of one page of one provider envelope. */
export const PHASE31B_PAGE_FIELDS: readonly string[] = Object.freeze([
  'pageNumber',
  'rowCount',
  'reservationId',
  'transportEvidencePath',
  'transportEvidenceSha256',
  'complete',
  'errorCode',
]);

/** The closed field set of one transport evidence record. */
export const PHASE31B_TRANSPORT_FIELDS: readonly string[] = Object.freeze([
  'seq',
  'logicalId',
  'attemptId',
  'pageNumber',
  'connectionStartedAt',
  'connectionEndedAt',
  'sendStartedAt',
  'sendEndedAt',
  'receiveStartedAt',
  'receiveEndedAt',
  'reservationId',
  'reservationChainIdentity',
  'requestBytesPath',
  'requestBytesSha256',
  'responseBytesPath',
  'responseBytesSha256',
  'receivedBytes',
  'sendStatus',
  'receiveStatus',
  'error',
]);

/** The closed field set of one wire ledger record. */
export const PHASE31B_LEDGER_FIELDS: readonly string[] = Object.freeze([
  'seq',
  'prevHash',
  'type',
  'payload',
  'recordHash',
]);

/** The closed field set of one typed request IPC frame. */
export const PHASE31B_IPC_FIELDS: readonly string[] = Object.freeze([
  'schemaVersion',
  'jobId',
  'activationSha256',
  'planSha256',
  'sequence',
  'logicalId',
  'operation',
  'args',
]);

/** The closed field set of one writer IPC frame. */
export const PHASE31B_WRITER_FIELDS: readonly string[] = Object.freeze([
  'schemaVersion',
  'jobId',
  'role',
  'seq',
  'operation',
  'relativePath',
  'targetRelativePath',
  'offset',
  'bytesLength',
  'bytesSha256',
  'payloadBase64',
]);

/**
 * The exact key set of an object.
 *
 * The function returns the list of the differences: a missing key, an extra key or a key
 * with an unexpected type is a refusal. It never repairs a value.
 */
export function phase31bClosedFieldErrors(
  value: unknown,
  fields: readonly string[],
  options: { readonly types?: Readonly<Record<string, string>> } = {},
): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return ['the value is not an object'];
  }
  const source = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(source)) {
    if (!fields.includes(key)) errors.push(`the unknown field ${key}`);
  }
  for (const field of fields) {
    if (!(field in source)) {
      errors.push(`the missing field ${field}`);
      continue;
    }
    const expected = options.types?.[field];
    if (expected === undefined) continue;
    const actual = source[field];
    const actualType = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
    if (actualType !== expected) {
      errors.push(`the field ${field} is a ${actualType} instead of a ${expected}`);
    }
  }
  return errors;
}

/** The SHA-256 of a byte buffer, in lower case hexadecimal. */
export function phase31bSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Is the value a plain object? */
export function phase31bIsPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The relative path guard of the boundary.
 *
 * A path is accepted only when it is relative, when it never escapes its root and when it
 * carries no empty, dot or hidden segment. A symlink is never followed: the caller opens
 * the target with O_NOFOLLOW.
 */
export function phase31bSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.length > 255) return false;
  if (value.startsWith('/')) return false;
  if (value.includes('\\') || value.includes('\0')) return false;
  const segments = value.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') return false;
    if (segment.startsWith('.')) return false;
    if (!/^[A-Za-z0-9@_][A-Za-z0-9@._-]*$/u.test(segment)) return false;
  }
  return true;
}
