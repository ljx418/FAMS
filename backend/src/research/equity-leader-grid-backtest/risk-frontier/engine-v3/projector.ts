/**
 * ELG-E3 — the producer's projector.
 *
 * The projector owns the working state, the deterministic identities, the closed-schema
 * validator and the projection of the working state into the canonical projected state.
 *
 * Every persistent economic field originates at genesis or at a named event, and the
 * projector NEVER assigns a wholesale producer-supplied post-state: the atomic resolution
 * derives its own after rows and compares them with the declaration.
 */

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3CanonicalJson,
  e3DeterministicId,
  e3Sha256OfBytes,
} from '../shared-v3/canonical.js';
import { E3_SCHEMA_IDS } from '../shared-v3/constants.js';
import {
  E3AppliedAction,
  E3Chain,
  E3Event,
  E3Fill,
  E3Fixture,
  E3Liability,
  E3Lot,
  E3MarketFact,
  E3Order,
  E3PositionPolicy,
  E3ProjectedState,
  E3Receivable,
  E3Reservation,
  E3Resolution,
  E3RiskState,
  E3SchemaNode,
  E3Session,
  E3SessionClose,
  E3SymbolFact,
} from '../shared-v3/types.js';
import { e3InitialRiskRows } from './economics.js';

/** The zero hash of the genesis predecessor. */
export const E3_ZERO_SHA256 = '0'.repeat(64);

/** The working state of the producer. */
export interface E3Working {
  fixtureId: string;
  armId: string;
  cellId: string;
  lastSequence: number;
  lastEventSha256: string;
  lastClosedSessionIndex: number;
  availableCashFen: number;
  reservedCashFen: number;
  pendingCashCreditFen: number;
  receivablesFen: number;
  liabilitiesFen: number;
  unassignedRealizedPnlFen: number;
  cumulativeCostFen: number;
  readonly orders: Map<string, E3Order>;
  readonly reservations: Map<string, E3Reservation>;
  readonly attemptResolutions: Map<string, E3Resolution>;
  readonly fills: Map<string, E3Fill>;
  readonly lots: Map<string, E3Lot>;
  readonly chains: Map<string, E3Chain>;
  readonly receivables: Map<string, E3Receivable>;
  readonly liabilities: Map<string, E3Liability>;
  readonly appliedActions: Map<string, E3AppliedAction>;
  readonly marketFacts: E3MarketFact[];
  readonly positionPolicies: Map<string, E3PositionPolicy>;
  readonly riskStates: Map<string, E3RiskState>;
  readonly sessionCloses: E3SessionClose[];
  readonly events: E3Event[];
}

/** The initial working state of one cohort. */
export function e3InitialWorking(fixture: E3Fixture): E3Working {
  return {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    lastSequence: -1,
    lastEventSha256: E3_ZERO_SHA256,
    lastClosedSessionIndex: -1,
    availableCashFen: fixture.initialization.initialCashFen,
    reservedCashFen: 0,
    pendingCashCreditFen: 0,
    receivablesFen: 0,
    liabilitiesFen: 0,
    unassignedRealizedPnlFen: 0,
    cumulativeCostFen: 0,
    orders: new Map(),
    reservations: new Map(),
    attemptResolutions: new Map(),
    fills: new Map(),
    lots: new Map(),
    chains: new Map(),
    receivables: new Map(),
    liabilities: new Map(),
    appliedActions: new Map(),
    marketFacts: [],
    positionPolicies: new Map(),
    riskStates: new Map(),
    sessionCloses: [],
    events: [],
  };
}

/** The event identifier of one event. */
export function e3EventId(
  fixtureId: string,
  sequence: number,
  kind: string,
  payload: unknown,
): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${sequence}|${kind}|${e3CanonicalJson(payload)}`, 'utf8'),
  );
}

/** The event hash of one event, over the event without its own hash. */
export function e3EventSha256(event: Omit<E3Event, 'eventSha256'>): string {
  return e3CanonicalDigest(event);
}

/** Append one event to the journal and return it. */
export function e3Emit(
  work: E3Working,
  kind: string,
  sessionIndex: number,
  sessionDate: string,
  sourceFactIds: readonly string[],
  payload: Record<string, unknown>,
): E3Event {
  const sequence = work.lastSequence + 1;
  const eventId = e3EventId(work.fixtureId, sequence, kind, payload);
  const withoutHash = {
    schemaVersion: E3_SCHEMA_IDS.event,
    eventId,
    fixtureId: work.fixtureId,
    sequence,
    previousEventSha256: work.lastEventSha256,
    sessionIndex,
    sessionDate,
    kind,
    sourceFactIds: [...sourceFactIds],
    payload,
  };
  const eventSha256 = e3EventSha256(withoutHash);
  const event: E3Event = { ...withoutHash, eventSha256 };
  work.events.push(event);
  work.lastSequence = sequence;
  work.lastEventSha256 = eventSha256;
  return event;
}

/** The next canonical session index after the current one. */
export function e3NextCanonicalIndex(fixture: E3Fixture, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < fixture.sessions.length; index += 1) {
    if (fixture.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The symbol fact of one symbol of one session. */
export function e3SymbolFactOf(
  session: E3Session,
  symbol: string,
): E3SymbolFact | undefined {
  return session.symbolFacts.find((fact) => fact.symbol === symbol);
}

/** The total live quantity of the lots of one symbol and sleeve. */
export function e3LiveQty(work: E3Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.qty;
  }
  return total;
}

/** The settled quantity of the lots of one symbol and sleeve. */
export function e3SettledQty(work: E3Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.settledQty;
  }
  return total;
}

/** The position policy of one symbol, created on demand. */
export function e3PolicyOf(work: E3Working, symbol: string): E3PositionPolicy {
  const existing = work.positionPolicies.get(symbol);
  if (existing !== undefined) return existing;
  const created: E3PositionPolicy = {
    symbol,
    lastVerifiedRawCloseFen: null,
    signalPeakRawFen: null,
    profitTier1Taken: false,
    profitTier2Taken: false,
    liquidationGeneration: 0,
  };
  work.positionPolicies.set(symbol, created);
  return created;
}

/** The risk row of one scope, created on demand. */
export function e3RiskRowOf(work: E3Working, scopeId: string): E3RiskState {
  const key = `${scopeId}|${scopeId === 'global' ? 'GLOBAL' : 'LOCAL'}`;
  const existing = work.riskStates.get(key);
  if (existing !== undefined) return existing;
  const created = e3InitialRiskRows().find((row) => row.scopeId === scopeId);
  if (created === undefined) throw new Error(`the risk scope ${scopeId} is unknown`);
  work.riskStates.set(key, created);
  return created;
}

/** The deterministic lot identifier of one buy order. */
export function e3LotId(fixture: E3Fixture, orderId: string): string {
  return e3DeterministicId(['e3-lot', fixture.fixtureId, fixture.cellId, orderId]);
}

/** The deterministic chain identifier of one grid decision. */
export function e3ChainId(fixture: E3Fixture, parts: readonly (string | number)[]): string {
  return e3DeterministicId(['e3-chain', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic order identifier of one decision. */
export function e3OrderId(fixture: E3Fixture, parts: readonly (string | number)[]): string {
  return e3DeterministicId(['e3-order', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic reservation identifier of one order. */
export function e3ReservationId(fixture: E3Fixture, orderId: string): string {
  return e3DeterministicId(['e3-reservation', fixture.fixtureId, orderId]);
}

/**
 * The deterministic resolution identifier of one resolution.
 *
 * The identifier is exactly `sha256(fixtureId|orderId|attemptNo|sessionIndex)`, the frozen
 * identity tuple of contract 92 §4.
 */
export function e3ResolutionId(
  fixtureId: string,
  orderId: string,
  attemptNo: number,
  sessionIndex: number,
): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${orderId}|${attemptNo}|${sessionIndex}`, 'utf8'),
  );
}

/** The deterministic fill identifier of one fill. */
export function e3FillId(fixture: E3Fixture, orderId: string, sequence: number): string {
  return e3DeterministicId(['e3-fill', fixture.fixtureId, orderId, sequence]);
}

/** The deterministic allocation identifier of one allocation. */
export function e3AllocationId(fillKey: string, lotId: string, index: number): string {
  return e3DeterministicId(['e3-allocation', fillKey, lotId, index]);
}

/**
 * The marked core and tactical values of the working state.
 *
 * The mark of a lot is the LAST VERIFIED RAW CLOSE of its symbol, so the value never
 * depends on the presence of a fact in the current session.
 */
export function e3MarkedValues(work: E3Working): { coreFen: number; tacticalFen: number } {
  let coreFen = 0;
  let tacticalFen = 0;
  for (const lot of work.lots.values()) {
    if (lot.qty <= 0) continue;
    const policy = work.positionPolicies.get(lot.symbol);
    const mark = policy?.lastVerifiedRawCloseFen ?? null;
    if (mark === null) continue;
    const value = mark * lot.qty;
    if (lot.sleeve === 'core') coreFen += value;
    else tacticalFen += value;
  }
  return { coreFen, tacticalFen };
}

/** The NAV of the working state, under the frozen conservation formula. */
export function e3NavFen(work: E3Working): {
  navFen: number;
  coreFen: number;
  tacticalFen: number;
} {
  const marked = e3MarkedValues(work);
  const navFen =
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen;
  return { navFen, coreFen: marked.coreFen, tacticalFen: marked.tacticalFen };
}

/**
 * The number of the persistent liquidation RESOLUTIONS of one symbol.
 *
 * The liquidation generation of a position policy is the number of the persistent
 * liquidation orders that already resolved for that symbol.
 */
export function e3LiquidationResolutionCount(work: E3Working, symbol: string): number {
  let count = 0;
  for (const resolution of work.attemptResolutions.values()) {
    const order = work.orders.get(resolution.orderId);
    if (order === undefined || order.symbol !== symbol) continue;
    if (order.reason !== 'PORTFOLIO_DEPTH_EXIT' && order.reason !== 'PORTFOLIO_DURATION_EXIT') {
      continue;
    }
    count += 1;
  }
  return count;
}

/** The projected state of the working state. */
export function e3ProjectState(work: E3Working): E3ProjectedState {
  const byId = <T, K extends keyof T & string>(rows: readonly T[], key: K): T[] =>
    [...rows].sort((left, right) =>
      String(left[key]) < String(right[key]) ? -1 : String(left[key]) > String(right[key]) ? 1 : 0,
    );
  return {
    schemaVersion: E3_SCHEMA_IDS.projectedState,
    fixtureId: work.fixtureId,
    armId: work.armId,
    cellId: work.cellId,
    lastSequence: work.lastSequence,
    lastEventSha256: work.lastEventSha256,
    lastClosedSessionIndex: work.lastClosedSessionIndex,
    availableCashFen: work.availableCashFen,
    reservedCashFen: work.reservedCashFen,
    pendingCashCreditFen: work.pendingCashCreditFen,
    receivablesFen: work.receivablesFen,
    liabilitiesFen: work.liabilitiesFen,
    unassignedRealizedPnlFen: work.unassignedRealizedPnlFen,
    cumulativeCostFen: work.cumulativeCostFen,
    orders: byId([...work.orders.values()], 'orderId'),
    reservations: byId([...work.reservations.values()], 'reservationId'),
    attemptResolutions: [...work.attemptResolutions.values()].sort((left, right) =>
      left.sessionIndex !== right.sessionIndex
        ? left.sessionIndex - right.sessionIndex
        : left.orderId < right.orderId
          ? -1
          : left.orderId > right.orderId
            ? 1
            : 0,
    ),
    fills: byId([...work.fills.values()], 'fillId'),
    lots: [...work.lots.values()].sort((left, right) =>
      left.symbol !== right.symbol
        ? left.symbol < right.symbol
          ? -1
          : 1
        : left.sleeve !== right.sleeve
          ? left.sleeve < right.sleeve
            ? -1
            : 1
          : left.acquiredSessionIndex !== right.acquiredSessionIndex
            ? left.acquiredSessionIndex - right.acquiredSessionIndex
            : left.lotId < right.lotId
              ? -1
              : left.lotId > right.lotId
                ? 1
                : 0,
    ),
    chains: byId([...work.chains.values()], 'chainId'),
    receivables: byId([...work.receivables.values()], 'receivableId'),
    liabilities: byId([...work.liabilities.values()], 'liabilityId'),
    appliedActions: byId([...work.appliedActions.values()], 'actionId'),
    marketFacts: [...work.marketFacts].sort((left, right) => left.sessionIndex - right.sessionIndex),
    positionPolicies: byId([...work.positionPolicies.values()], 'symbol'),
    riskStates: [...work.riskStates.values()].sort((left, right) =>
      left.scopeId !== right.scopeId
        ? left.scopeId < right.scopeId
          ? -1
          : 1
        : left.localOrGlobal < right.localOrGlobal
          ? -1
          : left.localOrGlobal > right.localOrGlobal
            ? 1
            : 0,
    ),
    sessionCloses: [...work.sessionCloses].sort(
      (left, right) => left.sessionIndex - right.sessionIndex,
    ),
  };
}

/** The digest of the projected state, excluding the close metadata. */
export function e3StateDigest(state: E3ProjectedState): string {
  const {
    lastSequence: _lastSequence,
    lastEventSha256: _lastEventSha256,
    lastClosedSessionIndex: _lastClosedSessionIndex,
    sessionCloses: _sessionCloses,
    ...rest
  } = state;
  return e3CanonicalDigest(rest);
}

/** The digest of the journal prefix through the given event index. */
export function e3JournalPrefixSha256(
  events: readonly E3Event[],
  throughIndex: number,
): string {
  const parts: Buffer[] = [];
  for (let index = 0; index <= throughIndex; index += 1) {
    parts.push(e3CanonicalBytes(events[index]!));
  }
  return e3Sha256OfBytes(Buffer.concat(parts));
}

/** The result of one closed-schema validation. */
export interface E3SchemaResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/**
 * Validate one value against one closed schema.
 *
 * Every object is closed: an unknown field is a failure. Every nullable field is explicit.
 */
export function e3ValidateClosed(schema: E3SchemaNode, value: unknown): E3SchemaResult {
  const errors: string[] = [];
  const walk = (node: E3SchemaNode, candidate: unknown, at: string): void => {
    if (candidate === null) {
      if (node.nullable === true) return;
      errors.push(`${at} may not be null`);
      return;
    }
    switch (node.kind) {
      case 'any':
        return;
      case 'string':
        if (typeof candidate !== 'string') {
          errors.push(`${at} must be a string`);
          return;
        }
        if (node.minLength !== undefined && candidate.length < node.minLength) {
          errors.push(`${at} is shorter than ${node.minLength}`);
        }
        if (node.pattern !== undefined && !new RegExp(node.pattern, 'u').test(candidate)) {
          errors.push(`${at} does not match ${node.pattern}`);
        }
        return;
      case 'number':
        if (typeof candidate !== 'number' || !Number.isInteger(candidate)) {
          errors.push(`${at} must be an integer`);
          return;
        }
        if (node.minimum !== undefined && candidate < node.minimum) {
          errors.push(`${at} is below ${node.minimum}`);
        }
        return;
      case 'boolean':
        if (typeof candidate !== 'boolean') errors.push(`${at} must be a boolean`);
        return;
      case 'array': {
        if (!Array.isArray(candidate)) {
          errors.push(`${at} must be an array`);
          return;
        }
        if (node.items !== undefined) {
          candidate.forEach((entry, index) => walk(node.items as E3SchemaNode, entry, `${at}[${index}]`));
        }
        return;
      }
      case 'map': {
        if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
          errors.push(`${at} must be a map`);
          return;
        }
        for (const [key, entry] of Object.entries(candidate as Record<string, unknown>)) {
          if (node.value === 'number' && (typeof entry !== 'number' || !Number.isInteger(entry))) {
            errors.push(`${at}.${key} must be an integer`);
          }
          if (node.value === 'boolean' && typeof entry !== 'boolean') {
            errors.push(`${at}.${key} must be a boolean`);
          }
          if (node.value === 'string' && typeof entry !== 'string') {
            errors.push(`${at}.${key} must be a string`);
          }
          if (node.value === 'string[]' && !Array.isArray(entry)) {
            errors.push(`${at}.${key} must be a string array`);
          }
        }
        return;
      }
      case 'object': {
        if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
          errors.push(`${at} must be an object`);
          return;
        }
        const record = candidate as Record<string, unknown>;
        for (const key of Object.keys(record)) {
          const child = node.properties?.[key];
          if (child === undefined) {
            errors.push(`${at}.${key} is not allowed`);
            continue;
          }
          walk(child, record[key], `${at}.${key}`);
        }
        for (const key of node.required ?? []) {
          if (record[key] === undefined) errors.push(`${at}.${key} is missing`);
        }
        return;
      }
      default:
        errors.push(`${at} has an unknown schema kind`);
    }
  };
  walk(schema, value, '$');
  return { valid: errors.length === 0, errors };
}

/**
 * The invalid-evidence condition of contract 92 §5.3.
 *
 * A malformed fact, a future fact, a missing required fact, an unsafe integer, a wrong
 * symbol, a cross-chain allocation, an impossible tier precondition, a duplicate
 * resolution, a malformed state or a failed commit equation is invalid evidence. It is never
 * converted into a no-fill event.
 */
export class E3InvalidEvidenceError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`INVALID_EVIDENCE ${rule}: ${detail}`);
    this.name = 'E3InvalidEvidenceError';
  }
}
