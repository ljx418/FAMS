/**
 * DLV3 C1-T operational shadow — the isolated shadow store.
 *
 * The store is a DEDICATED SQLite file under the candidate root the VERIFIED START pins. It
 * never touches the production database and it never uses the global Prisma client: the
 * client would point at production, and the whole point of this store is that it does not.
 *
 * THE CONSTRUCTOR IS THE BOUNDARY. It takes a verified start, and EVERY path, link,
 * identity and sidecar check runs inside it BEFORE the SQLite client exists. A caller can
 * neither forge the boundary nor supply a different allowed root.
 *
 * The economic tables are APPEND-ONLY, and the fence is a TRIGGER, not a convention. Every
 * revision owns an ISOLATED namespace (`revision_id`): the journal events, the daily NAV and
 * the modeled orders of a drift revision never mix into the canonical journal.
 */

import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

import { C1TShadowError, type VerifiedStart } from './contracts.js';
import { assertShadowDatabasePath } from './production-guard.js';
import { assertVerifiedStart } from './startup.js';
import type { JournalEvent } from '../../ledger/contracts.js';

type Statement = { run(...values: unknown[]): unknown; get(...params: unknown[]): Record<string, unknown> | undefined; all(...params: unknown[]): unknown[] };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { timeout?: number; readOnly?: boolean }) => Database;
};

const SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS fact_envelopes (
  envelope_id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  identity TEXT NOT NULL,
  fact_date TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  request_json TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  available_at TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  raw_bytes_sha256 TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  UNIQUE(domain, identity, fact_date, content_hash)
);
CREATE TABLE IF NOT EXISTS predictions (
  prediction_id TEXT PRIMARY KEY,
  strategy_version TEXT NOT NULL,
  decision_date TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  prediction_recorded_at TEXT NOT NULL,
  earliest_outcome_available_at TEXT NOT NULL,
  plan_hash TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  envelope_ids_json TEXT NOT NULL,
  UNIQUE(strategy_version, decision_date, input_hash)
);
CREATE TABLE IF NOT EXISTS target_positions (
  prediction_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  industry_code TEXT NOT NULL,
  score REAL NOT NULL,
  weight REAL NOT NULL,
  PRIMARY KEY(prediction_id, symbol)
);
CREATE TABLE IF NOT EXISTS realizations (
  realization_id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL,
  trading_date TEXT NOT NULL,
  revision INTEGER NOT NULL,
  revision_id TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  idempotency_hash TEXT NOT NULL,
  prior_state_hash TEXT NOT NULL,
  realized_at TEXT NOT NULL,
  drift INTEGER NOT NULL,
  realization_json TEXT NOT NULL,
  UNIQUE(prediction_id, trading_date, revision)
);
CREATE TABLE IF NOT EXISTS daily_nav (
  daily_nav_id TEXT PRIMARY KEY,
  realization_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  trading_date TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  nav_fen INTEGER NOT NULL,
  cash_fen INTEGER NOT NULL,
  receivable_fen INTEGER NOT NULL,
  market_value_fen INTEGER NOT NULL,
  provenance TEXT NOT NULL,
  daily_nav_json TEXT NOT NULL,
  UNIQUE(revision_id, trading_date)
);
CREATE TABLE IF NOT EXISTS session_states (
  revision_id TEXT NOT NULL,
  trading_date TEXT NOT NULL,
  state_json TEXT NOT NULL,
  PRIMARY KEY(revision_id, trading_date)
);
CREATE TABLE IF NOT EXISTS session_qualifications (
  qualification_id TEXT PRIMARY KEY,
  strategy_version TEXT NOT NULL,
  trading_date TEXT NOT NULL,
  revision INTEGER NOT NULL,
  revision_id TEXT NOT NULL UNIQUE,
  input_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  forward INTEGER NOT NULL,
  qualification_json TEXT NOT NULL,
  UNIQUE(strategy_version, trading_date, revision)
);
CREATE TABLE IF NOT EXISTS modeled_orders (
  revision_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  decision_date TEXT NOT NULL,
  execution_date TEXT NOT NULL,
  waited_trading_days INTEGER NOT NULL DEFAULT 0,
  order_json TEXT NOT NULL,
  PRIMARY KEY(revision_id, order_id)
);
CREATE TABLE IF NOT EXISTS modeled_order_attempts (
  revision_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  execution_date TEXT NOT NULL,
  attempt_json TEXT NOT NULL,
  PRIMARY KEY(revision_id, order_id, attempt_no)
);
CREATE TABLE IF NOT EXISTS leases (
  scope TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  owner TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_events (
  revision_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_date TEXT NOT NULL,
  event_type TEXT NOT NULL,
  symbol TEXT,
  payload_json TEXT NOT NULL,
  PRIMARY KEY(revision_id, event_id)
);
CREATE TABLE IF NOT EXISTS receivables (
  revision_id TEXT NOT NULL,
  action_key TEXT NOT NULL,
  symbol TEXT NOT NULL,
  bucket TEXT NOT NULL,
  gross_fen INTEGER NOT NULL,
  ex_date TEXT NOT NULL,
  pay_date TEXT NOT NULL,
  lot_id TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY(revision_id, action_key)
);
CREATE TABLE IF NOT EXISTS request_ledger (
  sequence INTEGER PRIMARY KEY,
  attempt_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS network_attempt_authority (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  authority_id TEXT NOT NULL,
  total INTEGER NOT NULL,
  baseline_consumed INTEGER NOT NULL,
  authorization_receipt_sha256 TEXT NOT NULL,
  baseline_evidence_sha256 TEXT NOT NULL,
  schema_version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS network_attempt_reservations (
  sequence INTEGER PRIMARY KEY,
  authority_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  request_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS network_attempt_terminals (
  sequence INTEGER PRIMARY KEY,
  terminal_hash TEXT NOT NULL,
  terminal_json TEXT NOT NULL,
  FOREIGN KEY(sequence) REFERENCES network_attempt_reservations(sequence)
);
`;

/**
 * The append-only fence.
 *
 * The economic tables accept an INSERT and refuse an UPDATE or a DELETE. The fence is a
 * TRIGGER, not a convention: a mutable overwrite is refused by the database itself, so a
 * second writer cannot silently rewrite a published row.
 */
const APPEND_ONLY_TABLES = Object.freeze([
  'fact_envelopes', 'predictions', 'target_positions', 'realizations',
  'daily_nav', 'session_states', 'modeled_orders', 'modeled_order_attempts',
  'journal_events', 'receivables', 'session_qualifications',
  // The durable attempt authority is APPEND-ONLY: a reservation and a terminal are never
  // updated and never deleted.
  'network_attempt_reservations', 'network_attempt_terminals',
]);

const appendOnlyFence = APPEND_ONLY_TABLES.flatMap((table) => [
  `CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
   BEGIN SELECT RAISE(ABORT, 'C1T_SHADOW_APPEND_ONLY'); END;`,
  `CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
   BEGIN SELECT RAISE(ABORT, 'C1T_SHADOW_APPEND_ONLY'); END;`,
]).join('\n');

/** A transaction handle: the caller commits or rolls back, and nothing else. */
export class StoreTransaction {
  constructor(private readonly database: Database, private finished = false) {}

  /** Run a statement inside the transaction. */
  run(sql: string, ...values: unknown[]): unknown {
    if (this.finished) throw new C1TShadowError('C1T_SHADOW_PREDICTION_INPUT_MISSING', 'the transaction is already finished');
    return this.database.prepare(sql).run(...values);
  }

  get(sql: string, ...values: unknown[]): Record<string, unknown> | undefined {
    return this.database.prepare(sql).get(...values);
  }

  all(sql: string, ...values: unknown[]): unknown[] {
    return this.database.prepare(sql).all(...values);
  }

  /**
   * The WRITE FENCE: the caller must hold the lease of the scope.
   *
   * The check happens INSIDE the transaction, so it is atomic with the write it protects.
   * A writer whose token was taken over is refused here and cannot commit.
   */
  requireLease(scope: string, token: string, now: string): void {
    const row = this.get('SELECT token, expires_at FROM leases WHERE scope = ?', scope);
    if (!row) {
      throw new C1TShadowError('C1T_SHADOW_LEASE_NOT_HELD', `the scope ${scope} has no lease`, { scope });
    }
    if (String(row.token) !== token) {
      throw new C1TShadowError('C1T_SHADOW_LEASE_TOKEN_STALE', `the token of the scope ${scope} is not the one held`, { scope });
    }
    if (String(row.expires_at) <= now) {
      throw new C1TShadowError('C1T_SHADOW_LEASE_LOST', `the lease of the scope ${scope} expired before the protected write`, {
        scope, expiresAt: String(row.expires_at), now,
      });
    }
  }

  commit(): void {
    if (this.finished) return;
    this.database.exec('COMMIT');
    this.finished = true;
  }

  rollback(): void {
    if (this.finished) return;
    this.database.exec('ROLLBACK');
    this.finished = true;
  }
}

/**
 * The isolated shadow store.
 *
 * The constructor is the boundary: it refuses a path that is not under the candidate root
 * the verified start pins, and it refuses the production database, its aliases and its
 * links BEFORE the SQLite client is created.
 */
/**
 * The options of the store.
 *
 * `createSchema: false` opens an EXISTING database WITHOUT any DDL and without any
 * PRAGMA: the formal attempt authority must not gain a table, a trigger or a WAL when it
 * is opened. `readOnly: true` opens it read-only: the identity check of the authority may
 * not write a single byte.
 */
export interface OperationalShadowStoreOptions {
  readonly createSchema?: boolean;
  readonly readOnly?: boolean;
}

export class OperationalShadowStore {
  readonly database: Database;
  readonly databasePath: string;
  readonly start: VerifiedStart;

  constructor(databasePath: string, start: VerifiedStart, options: OperationalShadowStoreOptions = {}) {
    assertVerifiedStart(start);
    const absolute = assertShadowDatabasePath(start, databasePath);
    const isFormalAuthority = start.authorityDatabasePath !== undefined
      && absolute === resolve(start.authorityDatabasePath);
    const providerRoot = start.providerCandidateRoot;
    const insideProviderRoot = providerRoot !== undefined && absolute.startsWith(resolve(providerRoot));
    if (!isFormalAuthority && !insideProviderRoot) {
      const root = realpathSync(start.candidateRoot);
      const rel = dirname(absolute).slice(root.length);
      if (rel.startsWith('..') || rel.includes('..')) {
        throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the shadow store ${absolute} is outside ${root}`, { path: absolute, root });
      }
      mkdirSync(dirname(absolute), { recursive: true });
    }
    this.start = start;
    this.databasePath = absolute;
    this.database = options.readOnly === true
      ? new DatabaseSync(absolute, { readOnly: true, timeout: 5_000 })
      : new DatabaseSync(absolute, { timeout: 5_000 });
    if (options.createSchema === false) {
      // NO DDL, NO PRAGMA: the file must stay byte-identical.
      return;
    }
    // Independent processes may open the same isolated shadow file at the same instant.
    // SQLite's default busy handler fails immediately, including while the idempotent
    // schema bootstrap is taking its short writer lock. A bounded timeout makes the
    // loser wait for that lock and then enter the explicit lease CAS; it does not weaken
    // the lease fence or retry an economic write outside its transaction.
    this.database.exec('PRAGMA busy_timeout=5000');
    const initialized = Number(this.database.prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE (type = 'table' AND name IN ('predictions', 'session_qualifications'))
          OR (type = 'trigger' AND name = 'session_qualifications_no_delete')`,
    ).get()?.n ?? 0) === 3;
    if (initialized) {
      this.database.exec('PRAGMA foreign_keys=ON');
      // Additive lineage-only schema: old accepted shadow databases remain readable while
      // acquiring the durable budget authority required by the accepted network contract.
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS network_attempt_authority (
          singleton INTEGER PRIMARY KEY CHECK(singleton = 1), authority_id TEXT NOT NULL,
          total INTEGER NOT NULL, baseline_consumed INTEGER NOT NULL,
          authorization_receipt_sha256 TEXT NOT NULL, baseline_evidence_sha256 TEXT NOT NULL,
          schema_version TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS network_attempt_reservations (
          sequence INTEGER PRIMARY KEY, authority_id TEXT NOT NULL,
          request_hash TEXT NOT NULL, request_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS network_attempt_terminals (
          sequence INTEGER PRIMARY KEY, terminal_hash TEXT NOT NULL, terminal_json TEXT NOT NULL,
          FOREIGN KEY(sequence) REFERENCES network_attempt_reservations(sequence)
        );
      `);
    } else {
      this.database.exec(SCHEMA);
      this.database.exec(appendOnlyFence);
    }
  }

  /** Begin an IMMEDIATE transaction: the write fence of the store. */
  transaction(): StoreTransaction {
    this.database.exec('BEGIN IMMEDIATE');
    return new StoreTransaction(this.database);
  }

  /** Run a statement outside a transaction. */
  run(sql: string, ...values: unknown[]): unknown { return this.database.prepare(sql).run(...values); }
  get(sql: string, ...values: unknown[]): Record<string, unknown> | undefined { return this.database.prepare(sql).get(...values); }
  all(sql: string, ...values: unknown[]): unknown[] { return this.database.prepare(sql).all(...values); }

  /**
   * Take the lease of a scope with a compare-and-swap.
   *
   * The winner is the caller that changed the row. A holder that lost its lease cannot
   * renew it: the token no longer matches.
   */
  acquireLease(scope: string, owner: string, token: string, expiresAt: string, now: string): boolean {
    const inserted = this.run(
      'INSERT INTO leases(scope, token, owner, expires_at) VALUES(?,?,?,?) ON CONFLICT(scope) DO NOTHING',
      scope, token, owner, expiresAt,
    );
    if (Number((inserted as { changes?: number }).changes ?? 0) === 1) return true;
    const changed = this.run(
      `UPDATE leases SET token = ?, owner = ?, expires_at = ?
       WHERE scope = ? AND ((token = ? AND expires_at > ?) OR expires_at <= ?)`,
      token, owner, expiresAt, scope, token, now, now,
    );
    return Number((changed as { changes?: number }).changes ?? 0) === 1;
  }

  /** The lease of a scope, if any. */
  leaseOf(scope: string): { token: string; owner: string; expiresAt: string } | null {
    const row = this.get('SELECT token, owner, expires_at FROM leases WHERE scope = ?', scope);
    if (!row) return null;
    return { token: String(row.token), owner: String(row.owner), expiresAt: String(row.expires_at) };
  }

  /** Release the lease. Only the holder may release it. */
  releaseLease(scope: string, token: string): boolean {
    const changed = this.run('DELETE FROM leases WHERE scope = ? AND token = ?', scope, token);
    return Number((changed as { changes?: number }).changes ?? 0) === 1;
  }

  /** The journal of ONE revision, in the canonical order. */
  revisionJournal(revisionId: string): JournalEvent[] {
    return (this.all(
      'SELECT event_id, seq, event_date, event_type, symbol, payload_json FROM journal_events WHERE revision_id = ? ORDER BY event_date, seq, event_id',
      revisionId,
    ) as Array<Record<string, unknown>>).map((row) => ({
      eventId: String(row.event_id),
      seq: Number(row.seq),
      date: String(row.event_date),
      type: String(row.event_type) as JournalEvent['type'],
      symbol: row.symbol === null ? undefined : String(row.symbol),
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
    }));
  }

  /**
   * The CANONICAL journal: the events of the revisions that are NOT drift.
   *
   * A drift revision owns an isolated namespace and never mixes into the canonical
   * journal: the canonical series stays a single, uncontaminated series.
   */
  canonicalJournal(excludingRevisionId?: string, beforeTradingDate?: string): JournalEvent[] {
    const rows = this.all(
      `SELECT e.event_id, e.seq, e.event_date, e.event_type, e.symbol, e.payload_json
       FROM journal_events e
       JOIN realizations r ON r.revision_id = e.revision_id
       WHERE r.drift = 0 AND (? IS NULL OR e.revision_id <> ?)
         AND (? IS NULL OR r.trading_date < ?)
       ORDER BY e.event_date, e.seq, e.event_id`,
      excludingRevisionId ?? null, excludingRevisionId ?? null,
      beforeTradingDate ?? null, beforeTradingDate ?? null,
    ) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      eventId: String(row.event_id),
      seq: Number(row.seq),
      date: String(row.event_date),
      type: String(row.event_type) as JournalEvent['type'],
      symbol: row.symbol === null ? undefined : String(row.symbol),
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
    }));
  }

  /** The journal rows of one revision, raw. */
  events(revisionId?: string): Array<{ event_id: string; seq: number; event_date: string; event_type: string; symbol: string | null; payload_json: string }> {
    if (revisionId === undefined) {
      return this.all('SELECT event_id, seq, event_date, event_type, symbol, payload_json FROM journal_events ORDER BY event_date, seq, event_id') as Array<{ event_id: string; seq: number; event_date: string; event_type: string; symbol: string | null; payload_json: string }>;
    }
    return this.all('SELECT event_id, seq, event_date, event_type, symbol, payload_json FROM journal_events WHERE revision_id = ? ORDER BY event_date, seq, event_id', revisionId) as Array<{ event_id: string; seq: number; event_date: string; event_type: string; symbol: string | null; payload_json: string }>;
  }

  /** The receivables that are still open. A settled one is settled by the JOURNAL. */
  openReceivables(beforeTradingDate?: string): Array<{ actionKey: string; symbol: string; bucket: string; grossFen: number; exDate: string; payDate: string; lotId: string }> {
    const settled = new Set<string>();
    for (const row of this.all(
      `SELECT e.payload_json FROM journal_events e
       JOIN realizations r ON r.revision_id = e.revision_id
       WHERE e.event_type = 'dividend_receivable_settled' AND r.drift = 0
         AND (? IS NULL OR r.trading_date < ?)`,
      beforeTradingDate ?? null, beforeTradingDate ?? null,
    )) {
      const payload = JSON.parse(String((row as { payload_json: string }).payload_json)) as { actionKey?: string };
      if (payload.actionKey) settled.add(payload.actionKey);
    }
    return (this.all(
      `SELECT q.action_key, q.symbol, q.bucket, q.gross_fen, q.ex_date, q.pay_date, q.lot_id
       FROM receivables q JOIN realizations r ON r.revision_id = q.revision_id
       WHERE r.drift = 0 AND (? IS NULL OR r.trading_date < ?)
       ORDER BY q.ex_date, q.action_key`,
      beforeTradingDate ?? null, beforeTradingDate ?? null,
    ) as Array<Record<string, unknown>>).map((row) => ({
      actionKey: String(row.action_key),
      symbol: String(row.symbol),
      bucket: String(row.bucket),
      grossFen: Number(row.gross_fen),
      exDate: String(row.ex_date),
      payDate: String(row.pay_date),
      lotId: String(row.lot_id),
    })).filter((row) => !settled.has(row.actionKey));
  }

  /** The maximum sequence number of the journal. */
  maxSequence(beforeTradingDate?: string): number {
    const row = this.get(
      `SELECT COALESCE(MAX(e.seq), 0) AS seq FROM journal_events e
       JOIN realizations r ON r.revision_id = e.revision_id
       WHERE r.drift = 0 AND (? IS NULL OR r.trading_date < ?)`,
      beforeTradingDate ?? null, beforeTradingDate ?? null,
    );
    return Number(row?.seq ?? 0);
  }

  /**
   * The modeled orders that are STILL WAITING, from the canonical revisions.
   *
   * The latest row per order id wins: an order that was attempted in several sessions
   * carries the LATEST attempt count.
   */
  pendingModeledOrders(beforeTradingDate?: string): Array<{ orderId: string; symbol: string; side: 'buy' | 'sell'; quantity: number; decisionDate: string; waitedTradingDays: number }> {
    const rows = this.all(
      `SELECT o.order_id, o.symbol, o.side, o.quantity, o.decision_date, o.waited_trading_days, o.state
       FROM modeled_orders o
       JOIN realizations r ON r.revision_id = o.revision_id
       WHERE r.drift = 0 AND (? IS NULL OR r.trading_date < ?)
       ORDER BY o.execution_date, o.order_id`,
      beforeTradingDate ?? null, beforeTradingDate ?? null,
    ) as Array<Record<string, unknown>>;
    // The LATEST row of every order wins: an order that was filled or expired in a later
    // session is no longer waiting.
    const latest = new Map<string, Record<string, unknown>>();
    for (const row of rows) latest.set(String(row.order_id), row);
    return [...latest.values()].filter((row) => String(row.state) === 'not_filled').map((row) => ({
      orderId: String(row.order_id),
      symbol: String(row.symbol),
      side: String(row.side) as 'buy' | 'sell',
      quantity: Number(row.quantity),
      decisionDate: String(row.decision_date),
      waitedTradingDays: Number(row.waited_trading_days),
    }));
  }

  /** Record one network attempt. The ledger is lineage, not economics. */
  recordAttempt(sequence: number, attemptJson: string): void {
    this.run('INSERT OR REPLACE INTO request_ledger(sequence, attempt_json) VALUES(?,?)', sequence, attemptJson);
  }

  /** The recorded network attempts. */
  attempts(): string[] {
    return (this.all('SELECT attempt_json FROM request_ledger ORDER BY sequence') as Array<{ attempt_json: string }>).map((row) => row.attempt_json);
  }

  close(): void { this.database.close(); }
}
