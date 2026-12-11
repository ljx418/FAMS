/**
 * ELG-E2 — the producer.
 *
 * The producer is an EVENT-SOURCED engine: every persistent economic field originates at
 * genesis or at a named event, every transition is checked from the prior state and the
 * event deltas, and the journal is the complete source of truth.
 *
 * The session order is frozen:
 *
 *   1. `MARKET_FACTS_BOUND`
 *   2. the company actions: `COMPANY_ACTION_APPLIED` then the `ORDER_TERMINATED` events of
 *      the cancelled grid orders
 *   3. `PENDING_CASH_CREDITED`
 *   4. `LOT_SETTLED`
 *   5. the attempts and the fills: `ATTEMPT_RECORDED`, `BUY_FILL_APPLIED` or
 *      `SELL_FILL_APPLIED`, `ORDER_TERMINATED`
 *   6. `RECEIVABLE_TO_PENDING`
 *   7. `RISK_STATE_CHANGED`
 *   8. `POSITION_POLICY_CHANGED`
 *   9. the decisions: `CHAIN_CREATED`, `ORDER_CREATED`, `RESERVATION_CREATED`
 *  10. `SESSION_CLOSED`
 *
 * The producer never assigns a wholesale post-state: every handler mutates ONLY the fields
 * its event owns.
 */

import {
  canonicalBytes,
  canonicalDigest,
  canonicalJson,
  deterministicId,
  sha256OfBytes,
} from './canonical.js';
import {
  E2Attempt,
  E2Chain,
  E2Event,
  E2EventKind,
  E2Fill,
  E2Fixture,
  E2Liability,
  E2Lot,
  E2MarketFacts,
  E2Order,
  E2OrderReason,
  E2OrderType,
  E2PositionPolicy,
  E2ProjectedState,
  E2Receivable,
  E2Reservation,
  E2RiskState,
  E2Session,
  E2SessionClose,
  E2SymbolFact,
  E2_EVENT_SCHEMA_VERSION,
} from './types.js';
import { e2InitialRiskRows } from './economics.js';

/** The zero hash of the genesis predecessor. */
export const E2_ZERO_SHA256 = '0'.repeat(64);

/** The working state of the producer. */
export interface E2Working {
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
  readonly orders: Map<string, E2Order>;
  readonly reservations: Map<string, E2Reservation>;
  readonly attempts: Map<string, E2Attempt>;
  readonly fills: Map<string, E2Fill>;
  readonly lots: Map<string, E2Lot>;
  readonly chains: Map<string, E2Chain>;
  readonly receivables: Map<string, E2Receivable>;
  readonly liabilities: Map<string, E2Liability>;
  readonly appliedActions: Map<string, { actionId: string; factSha256: string; symbol: string; actionType: string; effectiveSessionIndex: number; appliedEventId: string }>;
  readonly marketFacts: E2MarketFacts[];
  readonly positionPolicies: Map<string, E2PositionPolicy>;
  readonly riskStates: Map<string, E2RiskState>;
  readonly sessionCloses: E2SessionClose[];
  readonly events: E2Event[];
}

/** One decision intent of one session. */
export interface E2Intent {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly orderType: E2OrderType;
  readonly reason: E2OrderReason;
  readonly requestedQty: number;
  readonly limitPriceFen: number | null;
  readonly gridLevel: number;
  readonly earliestSessionIndex: number;
}

/** The initial working state of one cohort. */
export function initialWorking(fixture: E2Fixture): E2Working {
  return {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    lastSequence: -1,
    lastEventSha256: E2_ZERO_SHA256,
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
    attempts: new Map(),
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
export function e2EventId(
  fixtureId: string,
  sequence: number,
  kind: E2EventKind,
  payload: unknown,
): string {
  return sha256OfBytes(
    Buffer.from(
      `${fixtureId}|${sequence}|${kind}|${canonicalJson(payload)}`,
      'utf8',
    ),
  );
}

/** The event hash of one event, over the event without its own hash. */
export function e2EventSha256(event: Omit<E2Event, 'eventSha256'>): string {
  return canonicalDigest(event);
}

/** Append one event to the journal and return it. */
export function emit(
  work: E2Working,
  kind: E2EventKind,
  sessionIndex: number,
  sessionDate: string,
  sourceFactIds: readonly string[],
  payload: Record<string, unknown>,
): E2Event {
  const sequence = work.lastSequence + 1;
  const eventId = e2EventId(work.fixtureId, sequence, kind, payload);
  const withoutHash = {
    schemaVersion: E2_EVENT_SCHEMA_VERSION,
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
  const eventSha256 = e2EventSha256(withoutHash);
  const event: E2Event = { ...withoutHash, eventSha256 };
  work.events.push(event);
  work.lastSequence = sequence;
  work.lastEventSha256 = eventSha256;
  return event;
}

/** The next canonical session index after the current one. */
export function nextCanonicalIndex(fixture: E2Fixture, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < fixture.sessions.length; index += 1) {
    if (fixture.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The symbol fact of one symbol of one session. */
export function symbolFactOf(session: E2Session, symbol: string): E2SymbolFact | undefined {
  return session.symbolFacts.find((fact) => fact.symbol === symbol);
}

/** The total live quantity of the lots of one symbol and sleeve. */
export function liveQty(work: E2Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.qty;
  }
  return total;
}

/** The settled quantity of the lots of one symbol and sleeve. */
export function settledQty(work: E2Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.settledQty;
  }
  return total;
}

/** The position policy of one symbol, created on demand. */
export function policyOf(work: E2Working, symbol: string): E2PositionPolicy {
  const existing = work.positionPolicies.get(symbol);
  if (existing !== undefined) return existing;
  const created: E2PositionPolicy = {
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

/** The risk row of one scope. */
export function riskRowOf(work: E2Working, scopeId: string): E2RiskState {
  const key = `${scopeId}|${scopeId === 'global' ? 'GLOBAL' : 'LOCAL'}`;
  const existing = work.riskStates.get(key);
  if (existing !== undefined) return existing;
  const created = e2InitialRiskRows().find((row) => row.scopeId === scopeId)!;
  work.riskStates.set(key, created);
  return created;
}

/** The deterministic lot identifier of one buy order. */
export function e2LotId(fixture: E2Fixture, orderId: string): string {
  return deterministicId(['e2-lot', fixture.fixtureId, fixture.cellId, orderId]);
}

/** The deterministic chain identifier of one grid decision. */
export function e2ChainId(fixture: E2Fixture, parts: readonly (string | number)[]): string {
  return deterministicId(['e2-chain', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic order identifier of one decision. */
export function e2OrderId(fixture: E2Fixture, parts: readonly (string | number)[]): string {
  return deterministicId(['e2-order', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic reservation identifier of one order. */
export function e2ReservationId(fixture: E2Fixture, orderId: string): string {
  return deterministicId(['e2-reservation', fixture.fixtureId, orderId]);
}

/** The deterministic attempt identifier of one attempt. */
export function e2AttemptId(fixture: E2Fixture, orderId: string, sessionIndex: number): string {
  return deterministicId(['e2-attempt', fixture.fixtureId, orderId, 1, sessionIndex]);
}

/** The deterministic fill identifier of one fill. */
export function e2FillId(fixture: E2Fixture, orderId: string, sequence: number): string {
  return deterministicId(['e2-fill', fixture.fixtureId, orderId, sequence]);
}

/** The deterministic allocation identifier of one allocation. */
export function e2AllocationId(fillId: string, lotId: string, index: number): string {
  return deterministicId(['e2-allocation', fillId, lotId, index]);
}

/**
 * The marked core and tactical values of the working state.
 *
 * The mark of a lot is the LAST VERIFIED RAW CLOSE of its symbol, so the value never
 * depends on the presence of a fact in the current session.
 */
export function e2MarkedValues(work: E2Working): { coreFen: number; tacticalFen: number } {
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
export function e2NavFen(work: E2Working): {
  navFen: number;
  coreFen: number;
  tacticalFen: number;
} {
  const marked = e2MarkedValues(work);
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

/** The number of the liquidation orders of one symbol. */
export function e2LiquidationOrderCount(work: E2Working, symbol: string): number {
  let count = 0;
  for (const order of work.orders.values()) {
    if (order.symbol !== symbol) continue;
    if (order.reason !== 'PORTFOLIO_DEPTH_EXIT' && order.reason !== 'PORTFOLIO_DURATION_EXIT') {
      continue;
    }
    count += 1;
  }
  return count;
}

/** The projected state of the working state. */
export function e2ProjectState(work: E2Working): E2ProjectedState {
  const byId = <T, K extends keyof T & string>(rows: readonly T[], key: K): T[] =>
    [...rows].sort((left, right) =>
      String(left[key]) < String(right[key]) ? -1 : String(left[key]) > String(right[key]) ? 1 : 0,
    );
  return {
    schemaVersion: 'fams.elg-e2.projected-state.v1',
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
    attempts: [...work.attempts.values()].sort((left, right) =>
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
export function e2StateDigest(state: E2ProjectedState): string {
  const {
    lastSequence: _lastSequence,
    lastEventSha256: _lastEventSha256,
    lastClosedSessionIndex: _lastClosedSessionIndex,
    sessionCloses: _sessionCloses,
    ...rest
  } = state;
  return canonicalDigest(rest);
}

/** The digest of the journal prefix through the given event index. */
export function e2JournalPrefixSha256(events: readonly E2Event[], throughIndex: number): string {
  const parts: Buffer[] = [];
  for (let index = 0; index <= throughIndex; index += 1) {
    parts.push(canonicalBytes(events[index]!));
  }
  return sha256OfBytes(Buffer.concat(parts));
}
