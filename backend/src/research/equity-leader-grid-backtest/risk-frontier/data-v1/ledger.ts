/**
 * PHASE31-DATA-ADAPTER — the append-only attempt ledger.
 *
 * Every record carries its sequence number, its predecessor hash and its own hash, and the
 * file is only ever appended and fsynced. A missing record, a reordered record, a broken
 * link and a rewritten record all fail the independent verification.
 */

import { closeSync, constants, existsSync, fsyncSync, lstatSync, openSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { phase31BoundedLines } from './io.js';
import { fsyncDirectory } from '../publication/fs-guard.js';

import {
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
  phase31ValidateLedgerRecord,
} from './contracts.js';

/** The predecessor hash of the first record of a chain. */
export const PHASE31_LEDGER_GENESIS = '0'.repeat(64);

/** One record of the ledger. */
export interface Phase31LedgerRecord {
  readonly seq: number;
  readonly type: string;
  readonly logicalId: string;
  readonly attemptNo: number;
  readonly requestHash: string;
  readonly wireReservationId: string | null;
  readonly envelopeSha256: string | null;
  readonly envelopePath: string | null;
  readonly responseContentSha256: string | null;
  readonly budgetBefore: number;
  readonly budgetAfter: number;
  readonly detail: string;
  readonly prevHash: string;
  readonly recordHash: string;
}

/** The hash of one ledger record. */
export function phase31LedgerRecordHash(
  record: Omit<Phase31LedgerRecord, 'recordHash'>,
): string {
  return phase31CanonicalDigest({
    seq: record.seq,
    type: record.type,
    logicalId: record.logicalId,
    attemptNo: record.attemptNo,
    requestHash: record.requestHash,
    wireReservationId: record.wireReservationId,
    envelopeSha256: record.envelopeSha256,
    envelopePath: record.envelopePath,
    responseContentSha256: record.responseContentSha256,
    budgetBefore: record.budgetBefore,
    budgetAfter: record.budgetAfter,
    detail: record.detail,
    prevHash: record.prevHash,
  });
}

/** The state of one ledger file. */
export interface Phase31LedgerState {
  readonly seq: number;
  readonly lastHash: string;
  readonly records: readonly Phase31LedgerRecord[];
}

/**
 * Read the state of one ledger file.
 *
 * The chain is verified while it is read: the sequence numbers must be contiguous, every
 * predecessor hash must be the hash of the previous record and every record hash must be
 * the hash of its own content.
 */
export function phase31ReadLedger(path: string): Phase31LedgerState {
  if (!existsSync(path)) {
    return Object.freeze({ seq: 0, lastHash: PHASE31_LEDGER_GENESIS, records: Object.freeze([]) });
  }
  const identity = ledgerIdentity(path);
  const cached = phase31LedgerCache.get(path);
  if (cached !== undefined && cached.identity === identity) return cached.state;
  const records: Phase31LedgerRecord[] = [];
  let previousHash = PHASE31_LEDGER_GENESIS;
  for (const { line, lineNumber } of phase31BoundedLines(path)) {
    const index = lineNumber - 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      throw new Phase31ContractError('ledger', `the ledger record ${index} is not JSON`);
    }
    const failures = phase31ValidateLedgerRecord(parsed);
    if (failures.length > 0) {
      throw new Phase31ContractError('ledger', failures.join('; '));
    }
    const record = parsed as Phase31LedgerRecord;
    if (record.seq !== index) {
      throw new Phase31ContractError(
        'ledger',
        `the ledger record ${index} carries the sequence ${record.seq}`,
      );
    }
    if (record.prevHash !== previousHash) {
      throw new Phase31ContractError('ledger', `the ledger record ${index} breaks the chain`);
    }
    const expected = phase31LedgerRecordHash(record);
    if (expected !== record.recordHash) {
      throw new Phase31ContractError('ledger', `the ledger record ${index} carries a wrong hash`);
    }
    // The budget of the ledger never decreases and the running total never falls back.
    if (index > 0) {
      const previous = records[index - 1] as Phase31LedgerRecord;
      if (record.budgetAfter < previous.budgetAfter) {
        throw new Phase31ContractError(
          'ledger',
          `the ledger record ${index} carries a decreasing budget`,
        );
      }
    }
    previousHash = record.recordHash;
    records.push(record);
  }
  const state = Object.freeze({
    seq: records.length,
    lastHash: previousHash,
    records: Object.freeze(records),
  });
  if (ledgerIdentity(path) !== identity) throw new Phase31ContractError('ledger', 'ledger changed during verification');
  phase31LedgerCache.set(path, { identity, state });
  return state;
}

/**
 * The read cache of the ledger.
 *
 * The cache is only a speed device: it is keyed by the path and it is invalidated by the
 * exact device/inode, size, nanosecond modification and change times. A same-size rewrite
 * with restored mtime is read again; symlinks and multi-link files are refused.
 */
const phase31LedgerCache = new Map<
  string,
  { readonly identity: string; readonly state: Phase31LedgerState }
>();

/** Exact stat identity prevents a same-size replacement from reusing an old chain. */
function ledgerIdentity(path: string): string {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n) throw new Phase31ContractError('ledger', 'ledger must be a regular single-link file');
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/**
 * Append one record to the ledger and fsync it.
 *
 * The file is opened with the append flag, the record is written in one call and the
 * descriptor is fsynced before the function returns. Nothing is ever rewritten.
 */
export function phase31AppendLedger(
  path: string,
  record: Omit<Phase31LedgerRecord, 'seq' | 'prevHash' | 'recordHash'>,
): Phase31LedgerRecord {
  const state = phase31ReadLedger(path);
  const base = {
    ...record,
    seq: state.seq,
    prevHash: state.lastHash,
  };
  const complete = { ...base, recordHash: phase31LedgerRecordHash(base) };
  const bytes = phase31CanonicalBytes(complete);
  const created = !existsSync(path);
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(fd, bytes, offset, bytes.length - offset, null);
      if (count <= 0) throw new Phase31ContractError('ledger', 'short ledger write');
      offset += count;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (created) fsyncDirectory(dirname(path));
  // The cache is refreshed with the state that the file carries now, so the next append
  // does not read the file again.
  phase31LedgerCache.set(path, {
    identity: ledgerIdentity(path),
    state: Object.freeze({
      seq: complete.seq + 1,
      lastHash: complete.recordHash,
      records: Object.freeze([...state.records, complete]),
    }),
  });
  return complete;
}

/** Generic entity ordering only: no envelope parsing, value selection or normalization. */
const entityOrderCache = new Map<string, { hash: string; order: ReadonlyMap<string, number> }>();
export function phase31OrderResponseFiles(rawRoot: string, files: readonly string[]): readonly string[] {
  const path = resolve(rawRoot, '..', 'attempt-ledger.jsonl');
  const state = phase31ReadLedger(path);
  let cached = entityOrderCache.get(path);
  if (cached === undefined || cached.hash !== state.lastHash) {
    const order = new Map<string, number>();
    for (const record of state.records) if (record.envelopePath !== null && !order.has(record.envelopePath)) order.set(record.envelopePath, record.seq);
    cached = { hash: state.lastHash, order }; entityOrderCache.set(path, cached);
  }
  const order = cached.order;
  return [...files].sort((a, b) => {
    const x = order.get(a), y = order.get(b);
    if (x !== undefined || y !== undefined) {
      if (x === undefined) return 1; if (y === undefined) return -1;
      if (x !== y) return x - y;
    }
    const an = /\.a(\d+)\.json$/u.exec(a), bn = /\.a(\d+)\.json$/u.exec(b);
    if (an !== null && bn !== null) {
      const ai = BigInt(an[1]!), bi = BigInt(bn[1]!);
      if (ai !== bi) return ai < bi ? -1 : 1;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  });
}
