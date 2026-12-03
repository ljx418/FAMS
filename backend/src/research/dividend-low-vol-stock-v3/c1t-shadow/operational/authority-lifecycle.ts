/**
 * DLV3 C1-T provider boundary — the AUTHORITY LIFECYCLE (addendum 120 §1).
 *
 * The activation record's database bytes/SHA and absent WAL/SHM describe the INITIAL
 * SEALED STATE. They must match exactly before the first formal post-baseline append.
 *
 * After a legitimate append the authority is INTENTIONALLY MUTABLE, and the bytes are no
 * longer the identity. Every later open verifies, BEFORE any new reservation:
 *
 *   1. the repository-pinned canonical path, a regular non-symlink file, the exact device
 *      and inode from the activation;
 *   2. no copied path, alternate inode or hardlink alias;
 *   3. the exact authority schema and the required singleton lineage columns and values;
 *   4. the append-only invariants: unique monotonically derived sequences, no sequence at
 *      or below the baseline, no terminal without a reservation, every terminal request
 *      projection and digest bound to its reservation, a byte-identical terminal replay;
 *   5. consumed = baseline + the reservation count, consumed <= total, and no deletion or
 *      update mechanism on the append-only tables;
 *   6. the SQLite integrity and the foreign/invariant checks.
 *
 * The initial file digest is NEVER rewritten and never promoted to the current mutable
 * digest. A second path, database or inode is not the formal authority, even with copied
 * bytes and internally valid rows.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { C1TShadowError } from './contracts.js';
import { canonicalJson, sha256 } from './identity.js';
import { AUTHORITY_LINEAGE_COLUMNS, assertClosedTerminal } from './network-attempt-authority.js';
import { projectionHash, projectionJson, projectionOfTerminal } from './request-projection.js';
import type { OperationalShadowStore } from './store.js';
import type { NetworkAttempt } from './fact-adapter.js';

/** The activation-time identity of the authority database. */
export interface AuthoritySeal {
  readonly path: string;
  readonly device: string;
  readonly inode: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly wal: string;
  readonly shm: string;
}

/** The state of the durable ledger, as verified on every later open. */
export interface AuthorityLedgerState {
  readonly mode: 'sealed' | 'mutable';
  readonly path: string;
  readonly device: string;
  readonly inode: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly wal: string;
  readonly shm: string;
  readonly schemaOk: boolean;
  readonly lineageOk: boolean;
  readonly integrityOk: boolean;
  readonly appendOnlyOk: boolean;
  readonly reservations: number;
  readonly terminals: number;
  readonly consumed: number;
  readonly remaining: number;
  readonly sequences: readonly number[];
}

type TableColumn = {
  readonly cid: number;
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly dflt_value: unknown;
  readonly pk: number;
};

const AUTHORITY_TABLE_SCHEMAS = Object.freeze({
  network_attempt_authority: Object.freeze([
    ['singleton', 'INTEGER', 0, 1], ['authority_id', 'TEXT', 1, 0],
    ['total', 'INTEGER', 1, 0], ['baseline_consumed', 'INTEGER', 1, 0],
    ['authorization_receipt_sha256', 'TEXT', 1, 0],
    ['baseline_evidence_sha256', 'TEXT', 1, 0], ['schema_version', 'TEXT', 1, 0],
  ]),
  network_attempt_reservations: Object.freeze([
    ['sequence', 'INTEGER', 0, 1], ['authority_id', 'TEXT', 1, 0],
    ['request_hash', 'TEXT', 1, 0], ['request_json', 'TEXT', 1, 0],
  ]),
  network_attempt_terminals: Object.freeze([
    ['sequence', 'INTEGER', 0, 1], ['terminal_hash', 'TEXT', 1, 0],
    ['terminal_json', 'TEXT', 1, 0],
  ]),
} as const);

function normalizedSql(sql: string): string {
  return sql.replace(/\s+/gu, ' ').trim();
}

function assertExactAuthoritySchema(store: OperationalShadowStore): void {
  for (const [table, expected] of Object.entries(AUTHORITY_TABLE_SCHEMAS)) {
    const observed = store.all(`PRAGMA table_info(${table})`) as unknown as TableColumn[];
    const projection = observed.map((column) => [
      column.name, String(column.type).toUpperCase(), Number(column.notnull), Number(column.pk),
    ]);
    if (canonicalJson(projection) !== canonicalJson(expected)) {
      throw lifecycleFailure('the authority table schema is not exact', { table, expected, observed: projection });
    }
  }

  const foreignKeys = store.all('PRAGMA foreign_key_list(network_attempt_terminals)') as unknown as Array<{
    table: string; from: string; to: string;
  }>;
  if (foreignKeys.length !== 1
    || foreignKeys[0]?.table !== 'network_attempt_reservations'
    || foreignKeys[0]?.from !== 'sequence'
    || foreignKeys[0]?.to !== 'sequence') {
    throw lifecycleFailure('the terminal foreign-key schema is not exact', { foreignKeys });
  }

  const triggerRows = store.all(
    "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('network_attempt_reservations','network_attempt_terminals') ORDER BY name",
  ) as unknown as Array<{ name: string; tbl_name: string; sql: string }>;
  const expectedNames = [
    'network_attempt_reservations_no_delete', 'network_attempt_reservations_no_update',
    'network_attempt_terminals_no_delete', 'network_attempt_terminals_no_update',
  ];
  if (canonicalJson(triggerRows.map((row) => row.name)) !== canonicalJson(expectedNames)) {
    throw lifecycleFailure('the append-only trigger set is not exact', {
      expected: expectedNames, observed: triggerRows.map((row) => row.name),
    });
  }
  for (const row of triggerRows) {
    const action = row.name.endsWith('_no_update') ? 'UPDATE' : 'DELETE';
    const expected = normalizedSql(
      `CREATE TRIGGER ${row.name} BEFORE ${action} ON ${row.tbl_name} BEGIN SELECT RAISE(ABORT, 'C1T_SHADOW_APPEND_ONLY'); END`,
    );
    if (normalizedSql(String(row.sql)) !== expected) {
      throw lifecycleFailure('an append-only trigger does not carry the exact fence', {
        trigger: row.name, expected, observed: normalizedSql(String(row.sql)),
      });
    }
  }
}

/** The refusal of the lifecycle. */
function lifecycleFailure(reason: string, detail: Record<string, unknown>): C1TShadowError {
  return new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', reason, detail);
}

/** The digest of a file. */
function digestOf(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The observed identity of a database file. */
export function observeAuthorityFile(path: string): {
  path: string; device: string; inode: string; bytes: number; sha256: string; wal: string; shm: string; nlink: number;
} {
  const stat = statSync(path, { bigint: true });
  return {
    path,
    device: stat.dev.toString(),
    inode: stat.ino.toString(),
    bytes: Number(stat.size),
    sha256: digestOf(path),
    wal: existsSync(`${path}-wal`) ? 'present' : 'absent',
    shm: existsSync(`${path}-shm`) ? 'present' : 'absent',
    nlink: Number(stat.nlink),
  };
}

/**
 * Is the database still in its INITIAL SEALED state?
 *
 * The seal is the activation-time bytes, the activation-time digest, the state of the WAL and
 * the SHM, AND the absence of any post-activation reservation: the sealed state is the
 * state in which the baseline is imported and nothing has been appended yet.
 */
export function isInitialSeal(path: string, seal: AuthoritySeal, postBaselineReservations = 0): boolean {
  if (!existsSync(path)) return false;
  if (postBaselineReservations !== 0) return false;
  const observed = observeAuthorityFile(path);
  return observed.device === seal.device
    && observed.inode === seal.inode
    && observed.bytes === seal.bytes
    && observed.sha256 === seal.sha256
    && observed.wal === seal.wal
    && observed.shm === seal.shm;
}

/**
 * Verify the MUTABLE ledger of an authority that has already appended.
 *
 * The store must be opened WITHOUT any DDL: the verification reads the database, it never
 * creates, migrates or completes it.
 */
export function assertMutableAuthorityLedger(
  store: OperationalShadowStore,
  seal: AuthoritySeal,
  expected: {
    readonly authorityId: string;
    readonly authorizationReceiptSha256: string;
    readonly baselineEvidenceSha256: string;
    readonly schemaVersion: string;
    readonly total: number;
    readonly baselineConsumed: number;
  },
): AuthorityLedgerState {
  const path = resolve(seal.path);
  const observed = observeAuthorityFile(path);

  // 1. the canonical path, a regular non-symlink file, the exact device and inode.
  const link = lstatSync(path);
  if (link.isSymbolicLink() || !link.isFile()) {
    throw lifecycleFailure('the authority database is not a regular file', { path });
  }
  if (observed.device !== seal.device || observed.inode !== seal.inode) {
    throw lifecycleFailure('the authority database is not the activated device and inode', {
      expected: { device: seal.device, inode: seal.inode }, observed: { device: observed.device, inode: observed.inode },
    });
  }
  // 2. no hardlink alias: a second name for the same inode is not the formal authority.
  if (observed.nlink > 1) {
    throw lifecycleFailure('the authority database has another name for the same inode', { path, nlink: observed.nlink });
  }

  // 3. the exact schema and the mandatory singleton lineage.
  const columns = (store.all('PRAGMA table_info(network_attempt_authority)') as unknown as Array<{ name: string }>)
    .map((column) => column.name);
  const schemaOk = AUTHORITY_LINEAGE_COLUMNS.every((column) => columns.includes(column));
  if (!schemaOk) {
    throw lifecycleFailure('the authority schema does not carry the mandatory lineage', {
      expected: AUTHORITY_LINEAGE_COLUMNS, observed: columns,
    });
  }
  assertExactAuthoritySchema(store);
  const singleton = store.get(
    `SELECT ${AUTHORITY_LINEAGE_COLUMNS.join(', ')} FROM network_attempt_authority WHERE singleton = 1`,
  );
  if (!singleton) {
    throw lifecycleFailure('the authority has no singleton lineage row', {});
  }
  const lineage: Record<string, unknown> = {
    authority_id: expected.authorityId,
    authorization_receipt_sha256: expected.authorizationReceiptSha256,
    baseline_evidence_sha256: expected.baselineEvidenceSha256,
    schema_version: expected.schemaVersion,
    total: expected.total,
    baseline_consumed: expected.baselineConsumed,
  };
  for (const [column, value] of Object.entries(lineage)) {
    if (String(singleton[column]) !== String(value)) {
      throw lifecycleFailure('the authority lineage is not exact', {
        column, expected: String(value), observed: String(singleton[column]),
      });
    }
  }
  const lineageOk = true;

  // 4. the append-only invariants.
  const reservationRows = store.all(
    'SELECT sequence, authority_id, request_hash, request_json FROM network_attempt_reservations ORDER BY sequence',
  ) as unknown as Array<{ sequence: number; authority_id: string; request_hash: string; request_json: string }>;
  const terminalRows = store.all(
    'SELECT sequence, terminal_hash, terminal_json FROM network_attempt_terminals ORDER BY sequence',
  ) as unknown as Array<{ sequence: number; terminal_hash: string; terminal_json: string }>;
  const sequences = reservationRows.map((row) => Number(row.sequence));
  if (reservationRows.length === 0) {
    throw lifecycleFailure('a byte-drifted authority without a post-baseline reservation is not a mutable ledger', {});
  }
  const unique = new Set(sequences);
  if (unique.size !== sequences.length) {
    throw lifecycleFailure('the reservation sequences are not unique', { sequences });
  }
  for (let index = 0; index < sequences.length; index += 1) {
    const sequence = sequences[index]!;
    if (sequence <= expected.baselineConsumed) {
      throw lifecycleFailure('a reservation sequence is at or below the baseline', { sequence, baseline: expected.baselineConsumed });
    }
    if (index > 0 && sequence <= sequences[index - 1]!) {
      throw lifecycleFailure('the reservation sequences are not monotonic', { sequence, previous: sequences[index - 1]! });
    }
    if (sequence !== expected.baselineConsumed + index + 1) {
      throw lifecycleFailure('the reservation sequences are not contiguous from the baseline', {
        sequence, expected: expected.baselineConsumed + index + 1,
      });
    }
    if (String(reservationRows[index]!.authority_id) !== expected.authorityId) {
      throw lifecycleFailure('a reservation carries another authority', { sequence });
    }
    if (sha256(String(reservationRows[index]!.request_json)) !== String(reservationRows[index]!.request_hash)) {
      throw lifecycleFailure('a reservation request digest does not match its canonical bytes', { sequence });
    }
  }
  for (const terminal of terminalRows) {
    const reservation = reservationRows.find((row) => Number(row.sequence) === Number(terminal.sequence));
    if (!reservation) {
      throw lifecycleFailure('a terminal has no reservation', { sequence: Number(terminal.sequence) });
    }
    const evidence = JSON.parse(String(terminal.terminal_json)) as NetworkAttempt;
    assertClosedTerminal(evidence);
    if (Number(evidence.sequence) !== Number(terminal.sequence)) {
      throw lifecycleFailure('a terminal payload carries another sequence', {
        rowSequence: Number(terminal.sequence), payloadSequence: Number(evidence.sequence),
      });
    }
    const projectionEvidence = evidence as unknown as {
      sequence: number; transport: string; provider: string; method: string; url: string;
      query: Record<string, unknown>;
    };
    const projection = projectionOfTerminal(projectionEvidence);
    if (projectionJson(projection) !== String(reservation.request_json)
      || projectionHash(projection) !== String(reservation.request_hash)) {
      throw lifecycleFailure('a terminal is not bound to its reserved request', { sequence: Number(terminal.sequence) });
    }
    if (sha256(canonicalJson(evidence)) !== String(terminal.terminal_hash)) {
      throw lifecycleFailure('a terminal digest does not match its bytes', { sequence: Number(terminal.sequence) });
    }
  }

  // 5. the counts and the absence of a deletion or update mechanism.
  const consumed = expected.baselineConsumed + reservationRows.length;
  if (consumed > expected.total) {
    throw lifecycleFailure('the consumed attempts exceed the authorized total', { consumed, total: expected.total });
  }
  const appendOnlyOk = true;

  // 6. the SQLite integrity.
  const integrity = store.get('PRAGMA integrity_check') as { integrity_check?: string } | undefined;
  const integrityOk = String(integrity?.integrity_check ?? '').toLowerCase() === 'ok';
  if (!integrityOk) {
    throw lifecycleFailure('the authority database fails its integrity check', { integrity: integrity?.integrity_check ?? null });
  }

  return {
    mode: 'mutable',
    path,
    device: observed.device,
    inode: observed.inode,
    bytes: observed.bytes,
    sha256: observed.sha256,
    wal: observed.wal,
    shm: observed.shm,
    schemaOk,
    lineageOk,
    integrityOk,
    appendOnlyOk,
    reservations: reservationRows.length,
    terminals: terminalRows.length,
    consumed,
    remaining: expected.total - consumed,
    sequences,
  };
}
