/**
 * ELG-E2 — the verifier's own state, identity and projection.
 *
 * The verifier owns its own working state, its own identifier functions, its own projection
 * and its own digests. Nothing here is imported from `engine-v2`: the two closures are
 * disjoint by construction.
 */

import {
  verifierCanonicalBytes,
  verifierCanonicalDigest,
  verifierCanonicalJson,
  verifierDeterministicId,
  verifierSha256,
} from './canonical.js';
import {
  VAppliedAction,
  VAttempt,
  VChain,
  VEvent,
  VFill,
  VFixture,
  VLiability,
  VLot,
  VMarketFacts,
  VOrder,
  VPositionPolicy,
  VProjectedState,
  VReceivable,
  VReservation,
  VRiskState,
  VSessionClose,
} from './types.js';
import { vInitialRiskRows } from './economics.js';

/** The zero hash of the genesis predecessor. */
export const V_ZERO_SHA256 = '0'.repeat(64);

/** The verifier's mutable working state. */
export interface VWork {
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
  readonly orders: Map<string, VOrder>;
  readonly reservations: Map<string, VReservation>;
  readonly attempts: Map<string, VAttempt>;
  readonly fills: Map<string, VFill>;
  readonly lots: Map<string, VLot>;
  readonly chains: Map<string, VChain>;
  readonly receivables: Map<string, VReceivable>;
  readonly liabilities: Map<string, VLiability>;
  readonly appliedActions: Map<string, VAppliedAction>;
  readonly marketFacts: VMarketFacts[];
  readonly positionPolicies: Map<string, VPositionPolicy>;
  readonly riskStates: Map<string, VRiskState>;
  readonly sessionCloses: VSessionClose[];
  readonly events: VEvent[];
}

/** The initial working state of one cohort. */
export function vInitialWork(fixture: VFixture): VWork {
  return {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    lastSequence: -1,
    lastEventSha256: V_ZERO_SHA256,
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

/** The identifier of one event. */
export function vEventId(
  fixtureId: string,
  sequence: number,
  kind: string,
  payload: unknown,
): string {
  return verifierSha256(
    Buffer.from(`${fixtureId}|${sequence}|${kind}|${verifierCanonicalJson(payload)}`, 'utf8'),
  );
}

/** The hash of one event, over the event without its own hash. */
export function vEventSha256(event: Omit<VEvent, 'eventSha256'>): string {
  return verifierCanonicalDigest(event);
}

/** Append one event to the verifier's journal and return it. */
export function vEmit(
  work: VWork,
  kind: string,
  sessionIndex: number,
  sessionDate: string,
  sourceFactIds: readonly string[],
  payload: Record<string, unknown>,
): VEvent {
  const sequence = work.lastSequence + 1;
  const eventId = vEventId(work.fixtureId, sequence, kind, payload);
  const withoutHash = {
    schemaVersion: 'fams.elg-e2.event.v1',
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
  const eventSha256 = vEventSha256(withoutHash);
  const event: VEvent = { ...withoutHash, eventSha256 };
  work.events.push(event);
  work.lastSequence = sequence;
  work.lastEventSha256 = eventSha256;
  return event;
}

/** The next canonical session index after the current one. */
export function vNextCanonicalIndex(fixture: VFixture, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < fixture.sessions.length; index += 1) {
    if (fixture.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The symbol fact of one symbol of one session. */
export function vSymbolFactOf(
  session: { readonly symbolFacts: readonly { readonly symbol: string }[] },
  symbol: string,
): { readonly symbol: string; readonly rawOpenFen: number | null; readonly rawCloseFen: number | null; readonly qfqCloseFen: number | null; readonly qfqAtr20Fen: number | null; readonly maxFillQty: number | null; readonly isSuspended: boolean | null; readonly upperLimitFen: number | null; readonly lowerLimitFen: number | null; readonly grade: string; readonly factId: string; readonly factSha256: string } | undefined {
  return session.symbolFacts.find((fact) => fact.symbol === symbol) as never;
}

/** The total live quantity of the lots of one symbol and sleeve. */
export function vLiveQty(work: VWork, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.qty;
  }
  return total;
}

/** The position policy of one symbol, created on demand. */
export function vPolicyOf(work: VWork, symbol: string): VPositionPolicy {
  const existing = work.positionPolicies.get(symbol);
  if (existing !== undefined) return existing;
  const created: VPositionPolicy = {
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
export function vRiskRowOf(work: VWork, scopeId: string): VRiskState {
  const key = `${scopeId}|${scopeId === 'global' ? 'GLOBAL' : 'LOCAL'}`;
  const existing = work.riskStates.get(key);
  if (existing !== undefined) return existing;
  const created = vInitialRiskRows().find((row) => row.scopeId === scopeId)!;
  work.riskStates.set(key, created);
  return created;
}

/** The deterministic lot identifier of one buy order. */
export function vLotId(fixture: VFixture, orderId: string): string {
  return verifierDeterministicId(['e2-lot', fixture.fixtureId, fixture.cellId, orderId]);
}

/** The deterministic chain identifier of one grid decision. */
export function vChainId(fixture: VFixture, parts: readonly (string | number)[]): string {
  return verifierDeterministicId(['e2-chain', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic order identifier of one decision. */
export function vOrderId(fixture: VFixture, parts: readonly (string | number)[]): string {
  return verifierDeterministicId(['e2-order', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic reservation identifier of one order. */
export function vReservationId(fixture: VFixture, orderId: string): string {
  return verifierDeterministicId(['e2-reservation', fixture.fixtureId, orderId]);
}

/** The deterministic attempt identifier of one attempt. */
export function vAttemptId(fixture: VFixture, orderId: string, sessionIndex: number): string {
  return verifierDeterministicId(['e2-attempt', fixture.fixtureId, orderId, 1, sessionIndex]);
}

/** The deterministic fill identifier of one fill. */
export function vFillId(fixture: VFixture, orderId: string, sequence: number): string {
  return verifierDeterministicId(['e2-fill', fixture.fixtureId, orderId, sequence]);
}

/** The deterministic allocation identifier of one allocation. */
export function vAllocationId(fillKey: string, lotId: string, index: number): string {
  return verifierDeterministicId(['e2-allocation', fillKey, lotId, index]);
}

/** The projected state of the working state. */
export function vProjectState(work: VWork): VProjectedState {
  const sorted = <T>(rows: readonly T[], key: (row: T) => string): T[] =>
    [...rows].sort((left, right) => {
      const a = key(left);
      const b = key(right);
      return a < b ? -1 : a > b ? 1 : 0;
    });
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
    orders: sorted([...work.orders.values()], (row) => row.orderId),
    reservations: sorted([...work.reservations.values()], (row) => row.reservationId),
    attempts: [...work.attempts.values()].sort((left, right) => {
      if (left.sessionIndex !== right.sessionIndex) return left.sessionIndex - right.sessionIndex;
      if (left.orderId !== right.orderId) return left.orderId < right.orderId ? -1 : 1;
      return left.attemptNo - right.attemptNo;
    }),
    fills: sorted([...work.fills.values()], (row) => row.fillId),
    lots: [...work.lots.values()].sort((left, right) => {
      if (left.symbol !== right.symbol) return left.symbol < right.symbol ? -1 : 1;
      if (left.sleeve !== right.sleeve) return left.sleeve < right.sleeve ? -1 : 1;
      if (left.acquiredSessionIndex !== right.acquiredSessionIndex) {
        return left.acquiredSessionIndex - right.acquiredSessionIndex;
      }
      return left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0;
    }),
    chains: sorted([...work.chains.values()], (row) => row.chainId),
    receivables: sorted([...work.receivables.values()], (row) => row.receivableId),
    liabilities: sorted([...work.liabilities.values()], (row) => row.liabilityId),
    appliedActions: sorted([...work.appliedActions.values()], (row) => row.actionId),
    marketFacts: [...work.marketFacts].sort((left, right) => left.sessionIndex - right.sessionIndex),
    positionPolicies: sorted([...work.positionPolicies.values()], (row) => row.symbol),
    riskStates: [...work.riskStates.values()].sort((left, right) => {
      if (left.scopeId !== right.scopeId) return left.scopeId < right.scopeId ? -1 : 1;
      return left.localOrGlobal < right.localOrGlobal ? -1 : left.localOrGlobal > right.localOrGlobal ? 1 : 0;
    }),
    sessionCloses: [...work.sessionCloses].sort(
      (left, right) => left.sessionIndex - right.sessionIndex,
    ),
  };
}

/** The digest of the projected state, excluding the close metadata. */
export function vStateDigest(state: VProjectedState): string {
  const copy: Record<string, unknown> = { ...state };
  delete copy['lastSequence'];
  delete copy['lastEventSha256'];
  delete copy['lastClosedSessionIndex'];
  delete copy['sessionCloses'];
  return verifierCanonicalDigest(copy);
}

/** The digest of the journal prefix through the given event index. */
export function vJournalPrefixSha256(events: readonly VEvent[], throughIndex: number): string {
  const parts: Buffer[] = [];
  for (let index = 0; index <= throughIndex; index += 1) {
    parts.push(verifierCanonicalBytes(events[index]!));
  }
  return verifierSha256(Buffer.concat(parts));
}

/** The marked core and tactical values of the working state. */
export function vMarkedValues(work: VWork): { coreFen: number; tacticalFen: number } {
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

/** The number of the liquidation orders of one symbol. */
export function vLiquidationOrderCount(work: VWork, symbol: string): number {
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

/** The NAV of the working state, under the frozen conservation formula. */
export function vNavFen(work: VWork): number {
  const marked = vMarkedValues(work);
  return (
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen
  );
}
