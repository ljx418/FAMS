/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the closed contracts of the capture stage.
 *
 * The module holds the constants of the frozen contract of stage 3.1C, the canonical
 * encoding of the stage and the validators of its closed field schemas. It never reads
 * a file, it never opens a socket and it never resolves a name.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from '../contract/canonical.js';

export const PHASE31C_STAGE_ID = 'PHASE31C-DIAGNOSTIC-ACQUISITION' as const;
export const PHASE31C_CONTRACT_VERSION = 'phase31c.diagnostic-acquisition.v1.1' as const;
export const PHASE31C_ATTEMPT = 'CODEX_FIX' as const;
export const PHASE31C_OWNER = 'Codex' as const;

/** The frozen window and the report months of the diagnostic pool. */
export const PHASE31C_WINDOW = Object.freeze({
  start: '2005-11-01',
  end: '2026-10-28',
  reportStart: '2006-11',
  reportEnd: '2026-10',
  targetMonths: 240,
});

/** The size of the frozen denominator P and of the calendar unit M0. */
export const PHASE31C_LOGICAL_P = 2601;
export const PHASE31C_CALENDAR_UNITS = 1;
export const PHASE31C_SYMBOL_COUNT = 100;
export const PHASE31C_GROUP_COUNT = 13;

/** The cumulative budgets of the whole stage. */
export const PHASE31C_WIRE_BUDGET_MAX = 10_000;
export const PHASE31C_DNS_BUDGET_MAX = 32;
export const PHASE31C_CONCURRENCY = 1;

/** The exchange limits of the frozen contract. */
export const PHASE31C_EXCHANGE_DEADLINE_SECONDS = 40;
export const PHASE31C_MAX_TRANSIENT_RETRIES = 2;
export const PHASE31C_RETRY_BACKOFF_SECONDS = Object.freeze([5, 20]);
export const PHASE31C_MAX_WIRE_BYTES = 8 * 1024 * 1024;
export const PHASE31C_MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;
export const PHASE31C_MAX_LOGICAL_CACHE_BYTES = 32 * 1024 * 1024;
export const PHASE31C_MAX_ROW_BYTES = 1024 * 1024;
export const PHASE31C_MAX_SHARD_BYTES = 64 * 1024 * 1024;
export const PHASE31C_MAX_METADATA_BYTES = 16 * 1024 * 1024;
export const PHASE31C_MAX_IPC_BYTES = 1024 * 1024;
export const PHASE31C_DISK_BUDGET_BYTES = 24 * 1024 * 1024 * 1024;
export const PHASE31C_WRITE_BLOCK_BYTES = 64 * 1024;

/** The only destination of the frozen contract. */
export const PHASE31C_LIVE_HOST = 'public-api.baostock.com' as const;
export const PHASE31C_LIVE_PORT = 10_030;

/** The frozen provider software. */
export const PHASE31C_PACKAGE_VERSION = '0.9.1';
export const PHASE31C_MODULE_VERSION = '00.9.10';

/** The source kinds of the stage. A fixture is never promoted to a real capture. */
export const PHASE31C_SOURCE_KIND_FIXTURE = 'NETWORK_BOUNDARY_FIXTURE' as const;
export const PHASE31C_SOURCE_KIND_PUBLIC = 'PUBLIC_PROVIDER' as const;

/** The terminal states of the captured exchange. */
export const PHASE31C_EXCHANGE_STATUSES: readonly string[] = Object.freeze([
  'SUCCESS',
  'VERIFIED_EMPTY',
  'FAILED',
]);

/** The closed fields of the plan entry of one exchange. */
export const PHASE31C_PLAN_FIELDS: readonly string[] = Object.freeze([
  'logicalId',
  'method',
  'argsDigest',
  'page',
  'pages',
]);

/** The closed fields of the live receipt of the stage. */
export const PHASE31C_LIVE_RECEIPT_FIELDS: readonly string[] = Object.freeze([
  'schemaVersion',
  'stageId',
  'attempt',
  'authorised',
  'issuedAt',
  'issuedBy',
  'binding',
  'remainingBudget',
]);

/** The closed fields of the binding of the live receipt. */
export const PHASE31C_LIVE_BINDING_FIELDS: readonly string[] = Object.freeze([
  'sourceSha256',
  'buildSha256',
  'planSha256',
  'softwareManifestSha256',
  'jobId',
  'host',
  'port',
  'ledgerHead',
  'cumulativeWire',
  'cumulativeDns',
]);

export class Phase31CError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'Phase31CError';
  }
}

/**
 * The canonical JSON of a value.
 *
 * The canonical form is the one of the accepted shared contract of the programme, so the
 * two roots of the stage and the sealed bytes of the predecessor agree on it.
 */
export function phase31cCanonicalJson(value: unknown): string {
  return canonicalJson(value);
}

/**
 * The canonical bytes of a value.
 *
 * The canonical FILE bytes are the canonical JSON and a final line feed, exactly like the
 * accepted shared contract of the programme, so a row of a shard is one line.
 */
export function phase31cCanonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${phase31cCanonicalJson(value)}\n`, 'utf8');
}

/**
 * The canonical digest of a value.
 *
 * The digest covers the canonical JSON WITHOUT the final line feed: the digest of a
 * record of the capture ledger is the digest of its canonical content, and the line
 * feed belongs to the FILE form of a canonical row.
 */
export function phase31cCanonicalDigest(value: unknown): string {
  return createHash('sha256').update(phase31cCanonicalJson(value), 'utf8').digest('hex');
}

/** The digest of a byte sequence. */
export function phase31cSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Is the value a plain object? */
export function phase31cIsPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The closed field errors of a document.
 *
 * The comparison is EXACT: an unknown field and a missing field are both an error, so a
 * caller can never smuggle an extra field into a closed schema.
 */
export function phase31cClosedFieldErrors(
  value: unknown,
  fields: readonly string[],
): string[] {
  if (!phase31cIsPlainObject(value)) return ['the document is not an object'];
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  const errors: string[] = [];
  for (const key of actual) {
    if (!expected.includes(key)) errors.push(`the unknown field ${key}`);
  }
  for (const key of expected) {
    if (!actual.includes(key)) errors.push(`the missing field ${key}`);
  }
  return errors;
}

/** A safe relative path: no absolute path, no parent reference, no empty segment. */
export function phase31cSafeRelativePath(value: string): boolean {
  if (value === '' || value.startsWith('/')) return false;
  if (value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false;
  }
  return !value.includes('\\');
}
