/**
 * Durable network-attempt authority for the accepted C1-T shadow.
 *
 * A reservation is committed in the isolated shadow database before a child or socket may
 * exist.  Reservations are never deleted and a missing terminal row still consumes budget.
 *
 * R1 — the terminal evidence is BOUND TO ITS RESERVATION:
 *
 *   - the reservation stores the canonical request projection and its digest;
 *   - `recordTerminal(sequence, terminal)` requires `terminal.sequence === sequence`, the
 *     same authority, and the SAME projection: the transport, the provider, the method, the
 *     URL and the query must be equal, and the recomputed projection digest must equal the
 *     digest the reservation stored;
 *   - a mismatch writes ZERO terminal rows;
 *   - a replay is accepted only when it is BYTE-IDENTICAL.
 *
 * R1 — the formal lineage FAILS CLOSED: the authority schema and every lineage column and
 * value are MANDATORY and exact. A missing column, a missing value or a mutated value
 * refuses, and the authority is never initialised, migrated or column-completed by a client.
 */

import { C1TShadowError } from './contracts.js';
import { canonicalJson, sha256 } from './identity.js';
import type { NetworkAttempt } from './fact-adapter.js';
import type { OperationalShadowStore } from './store.js';
import {
  projectionHash, projectionJson, projectionOfTerminal, type RequestProjection,
} from './request-projection.js';

export interface AttemptReservation {
  readonly sequence: number;
  readonly requestHash: string;
  readonly requestJson: string;
  readonly projection: RequestProjection;
}

export interface AttemptAuthority {
  readonly total: number;
  readonly consumed: number;
  readonly remaining: number;
  reserve(requestIdentity: unknown): AttemptReservation;
  recordTerminal(sequence: number, terminal: NetworkAttempt): void;
}

/**
 * The PINNED authority identity.
 *
 * It is the identity the checkpoint-anchored activation record DERIVED. When it is
 * supplied, the authority binds to THAT identity and to the formal database: the row must
 * already exist and must match, so a disposable database can never initialize itself as
 * the formal authority.
 */
export interface PinnedAuthorityIdentity {
  readonly authorityId: string;
  readonly authorizationReceiptSha256: string;
  readonly baselineEvidenceSha256: string;
  readonly schemaVersion: string;
  /** the total the authority row must carry */
  readonly total: number;
  /** the baseline the authority row must carry */
  readonly baselineConsumed: number;
}

/** The closed schema of a terminal evidence row. */
const TERMINAL_KEYS = Object.freeze([
  'sequence', 'transport', 'provider', 'method', 'url', 'query', 'status', 'redirectChain',
  'responseHeadersSha256', 'rawBytesSha256', 'byteLength', 'connections', 'terminal', 'reason',
]);
const TERMINAL_TRANSPORTS = Object.freeze(['http', 'baostock']);
const TERMINAL_STATES = Object.freeze(['ok', 'refused', 'budget_exhausted', 'failed']);
const SECRET_KEYS = Object.freeze([
  'authorization', 'cookie', 'apiKey', 'api_key', 'token', 'password', 'secret', 'credentials',
  'set-cookie', 'x-api-key', 'bearer',
]);

/** The lineage columns of the authority row. Every one of them is MANDATORY. */
export const AUTHORITY_LINEAGE_COLUMNS = Object.freeze([
  'singleton', 'authority_id', 'total', 'baseline_consumed',
  'authorization_receipt_sha256', 'baseline_evidence_sha256', 'schema_version',
]);

/**
 * The terminal evidence has a CLOSED schema.
 *
 * No extra key, no missing key, a pinned transport and terminal state, a 64-lowercase-hex
 * digest or null, a non-negative integer count, an integer status or null, a string reason or
 * null, an array of redirect strings, an object query and no credential material anywhere.
 */
export function assertClosedTerminal(terminal: NetworkAttempt): void {
  const keys = Object.keys(terminal).sort();
  const expected = [...TERMINAL_KEYS].sort();
  if (keys.join('|') !== expected.join('|')) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence does not carry the closed schema', {
      expected, observed: keys,
    });
  }
  if (!TERMINAL_TRANSPORTS.includes(terminal.transport)) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries an unknown transport', {
      transport: terminal.transport,
    });
  }
  if (!TERMINAL_STATES.includes(terminal.terminal)) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries an unknown terminal state', {
      terminal: terminal.terminal,
    });
  }
  for (const digest of [terminal.responseHeadersSha256, terminal.rawBytesSha256]) {
    if (digest !== null && (typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest))) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed digest', { digest });
    }
  }
  for (const count of [terminal.byteLength, terminal.connections, terminal.sequence]) {
    if (!Number.isInteger(count) || count < 0) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a negative or fractional count', { count });
    }
  }
  if (terminal.status !== null && !Number.isInteger(terminal.status)) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed status', { status: terminal.status });
  }
  if (terminal.reason !== null && typeof terminal.reason !== 'string') {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed reason', {});
  }
  if (!Array.isArray(terminal.redirectChain) || terminal.redirectChain.some((entry) => typeof entry !== 'string')) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed redirect chain', {});
  }
  if (terminal.query === null || typeof terminal.query !== 'object' || Array.isArray(terminal.query)) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed query', {});
  }
  if (typeof terminal.url !== 'string' || terminal.url === '') {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed url', {});
  }
  if (typeof terminal.provider !== 'string' || typeof terminal.method !== 'string') {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries a malformed provider or method', {});
  }
  const serialized = canonicalJson(terminal).toLowerCase();
  for (const secret of SECRET_KEYS) {
    if (serialized.includes(`"${secret}"`)) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries credential material', { secret });
    }
  }
}

export class StoreAttemptAuthority implements AttemptAuthority {
  readonly authorityId: string;
  /** the pinned formal identity, when there is one */
  readonly pinnedIdentity: PinnedAuthorityIdentity | undefined;

  constructor(
    private readonly store: OperationalShadowStore,
    readonly total: number,
    readonly baselineConsumed: number,
    receiptIdentity: string,
    pinned?: PinnedAuthorityIdentity,
  ) {
    /** the pinned identity, when the authority is the formal one */
    this.pinnedIdentity = pinned;
    if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(baselineConsumed)
      || baselineConsumed < 0 || baselineConsumed > total || receiptIdentity.length === 0) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'invalid durable attempt authority configuration', {
        total, baselineConsumed, receiptIdentity,
      });
    }
    this.authorityId = pinned?.authorityId ?? sha256(canonicalJson({
      schemaVersion: 'dlv3.c1t-network-attempt-authority.v1', receiptIdentity, total, baselineConsumed,
    }));
    const tx = this.store.transaction();
    try {
      const columns = (tx.all('PRAGMA table_info(network_attempt_authority)') as unknown as Array<{ name: string }>)
        .map((column) => column.name);
      for (const column of AUTHORITY_LINEAGE_COLUMNS) {
        if (!columns.includes(column)) {
          // The lineage is MANDATORY: its absence refuses, it is never created here.
          throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the durable attempt authority is missing a mandatory lineage column', {
            column, columns,
          });
        }
      }
      const existing = tx.get(
        `SELECT ${AUTHORITY_LINEAGE_COLUMNS.join(', ')} FROM network_attempt_authority WHERE singleton = 1`,
      );
      if (existing) {
        if (String(existing.authority_id) !== this.authorityId
          || Number(existing.total) !== total
          || Number(existing.baseline_consumed) !== baselineConsumed) {
          throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the durable attempt authority conflicts with the existing lineage', {
            expected: { authorityId: this.authorityId, total, baselineConsumed }, existing,
          });
        }
        if (pinned) {
          // EVERY lineage value must be exact.
          const lineage = {
            authorization_receipt_sha256: pinned.authorizationReceiptSha256,
            baseline_evidence_sha256: pinned.baselineEvidenceSha256,
            schema_version: pinned.schemaVersion,
          };
          for (const [column, expected] of Object.entries(lineage)) {
            if (String(existing[column]) !== expected) {
              throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the pinned authority carries another lineage', {
                column, expected, observed: String(existing[column]),
              });
            }
          }
          if (Number(existing.total) !== pinned.total || Number(existing.baseline_consumed) !== pinned.baselineConsumed) {
            throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the pinned authority carries another budget', {
              expected: { total: pinned.total, baselineConsumed: pinned.baselineConsumed },
              observed: { total: Number(existing.total), baselineConsumed: Number(existing.baseline_consumed) },
            });
          }
        }
      } else if (pinned) {
        // The FORMAL authority is never initialized by a client: it exists, it is pinned,
        // and its absence is a failure, never a creation.
        throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the pinned formal authority does not exist', {
          authorityId: pinned.authorityId,
        });
      } else {
        tx.run(
          `INSERT INTO network_attempt_authority(${AUTHORITY_LINEAGE_COLUMNS.join(', ')}) VALUES(1,?,?,?,?,?,?)`,
          this.authorityId, total, baselineConsumed,
          receiptIdentity, sha256(canonicalJson({ baselineEvidence: receiptIdentity })), 'dlv3.c1t-network-attempt-authority.v1',
        );
      }
      tx.commit();
    } catch (error) {
      tx.rollback();
      throw error;
    }
  }

  get consumed(): number {
    const row = this.store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations');
    return this.baselineConsumed + Number(row?.n ?? 0);
  }

  get remaining(): number { return this.total - this.consumed; }

  reserve(requestIdentity: unknown): AttemptReservation {
    const requestJson = canonicalJson(requestIdentity);
    const requestHash = sha256(requestJson);
    const tx = this.store.transaction();
    try {
      const authority = tx.get(
        'SELECT authority_id, total, baseline_consumed FROM network_attempt_authority WHERE singleton = 1',
      );
      if (!authority || String(authority.authority_id) !== this.authorityId) {
        throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the durable attempt authority is absent or changed');
      }
      const count = Number(tx.get('SELECT COUNT(*) AS n FROM network_attempt_reservations')?.n ?? 0);
      const sequence = this.baselineConsumed + count + 1;
      if (sequence > this.total) {
        throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', `the shared attempt budget of ${this.total} is exhausted`, {
          total: this.total, consumed: this.baselineConsumed + count,
        });
      }
      tx.run(
        'INSERT INTO network_attempt_reservations(sequence, authority_id, request_hash, request_json) VALUES(?,?,?,?)',
        sequence, this.authorityId, requestHash, requestJson,
      );
      tx.commit();
      return {
        sequence,
        requestHash,
        requestJson,
        projection: requestIdentity as RequestProjection,
      };
    } catch (error) {
      tx.rollback();
      throw error;
    }
  }

  /**
   * Record the terminal evidence of a reservation.
   *
   * The evidence MUST be the SAME request as the reservation: the same sequence, the same
   * authority, the same projection and the same projection digest. A mismatch writes ZERO
   * terminal rows. A replay is accepted only when it is byte-identical.
   */
  recordTerminal(sequence: number, terminal: NetworkAttempt): void {
    assertClosedTerminal(terminal);
    if (terminal.sequence !== sequence) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence carries another sequence', {
        expected: sequence, observed: terminal.sequence,
      });
    }
    const projection = projectionOfTerminal(terminal);
    const projectionJsonValue = projectionJson(projection);
    const projectionDigest = projectionHash(projection);
    const terminalJson = canonicalJson(terminal);
    const terminalHash = sha256(terminalJson);
    const tx = this.store.transaction();
    try {
      const reservation = tx.get(
        'SELECT authority_id, request_hash, request_json FROM network_attempt_reservations WHERE sequence = ?',
        sequence,
      );
      if (!reservation || String(reservation.authority_id) !== this.authorityId) {
        throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'terminal evidence has no matching reservation', { sequence });
      }
      // The reservation must carry THE SAME canonical projection and digest.
      if (String(reservation.request_json) !== projectionJsonValue
        || String(reservation.request_hash) !== projectionDigest) {
        throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the terminal evidence does not match the reserved request', {
          sequence,
          expected: { requestJson: String(reservation.request_json), requestHash: String(reservation.request_hash) },
          observed: { requestJson: projectionJsonValue, requestHash: projectionDigest },
        });
      }
      const existing = tx.get(
        'SELECT terminal_hash, terminal_json FROM network_attempt_terminals WHERE sequence = ?', sequence,
      );
      if (existing) {
        if (String(existing.terminal_hash) !== terminalHash || String(existing.terminal_json) !== terminalJson) {
          throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'terminal evidence conflicts with the append-only ledger', { sequence });
        }
      } else {
        tx.run(
          'INSERT INTO network_attempt_terminals(sequence, terminal_hash, terminal_json) VALUES(?,?,?)',
          sequence, terminalHash, terminalJson,
        );
      }
      tx.commit();
    } catch (error) {
      tx.rollback();
      throw error;
    }
  }
}
