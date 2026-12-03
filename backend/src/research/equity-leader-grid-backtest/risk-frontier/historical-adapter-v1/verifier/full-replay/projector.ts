/** PHASE41 independent replay fork. Origin verifier-v3/projector.ts SHA256 4b1a1f4b397b7d97db3050fbf19eda0cedfa4ed854ce39f3228885f8e95108b4.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the VERIFIER's own working state, identities and digests.
 *
 * The verifier keeps its OWN working state. It never adopts a producer-supplied post-state:
 * every field is derived from the prior state and the sealed facts, and the producer's
 * declared after rows are COMPARED with the derived rows, never consumed as reducer input.
 *
 * The deterministic identities follow contract 92 §4. The `resolutionId` is EXACTLY
 * `sha256(fixtureId|orderId|attemptNo|sessionIndex)` and it carries no prefix. The remaining
 * identifiers follow the named identity tuple of contract 70 §4; contract 92 §4 delegates to
 * it and does not pin the tuple itself, so the verifier adopts the declared tuple FORMAT
 * (`prefix|tuple`) in order to be able to validate the producer's bytes.
 */

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3CanonicalJson,
  e3Sha256OfBytes,
} from '../../../shared-v3/canonical.js';
import type {
  V3AppliedAction,
  V3Chain,
  V3Event,
  V3Fill,
  V3Fixture,
  V3Liability,
  V3Lot,
  V3MarketFact,
  V3Order,
  V3PositionPolicy,
  V3ProjectedState,
  V3Receivable,
  V3Reservation,
  V3Resolution,
  V3RiskState,
  V3Session,
  V3SessionClose,
  V3SymbolFact,
} from './types.js';
import { v3InitialRiskRows } from './economics.js';

/** The zero hash of the genesis predecessor. */
export const V3_ZERO_SHA256 = '0'.repeat(64);

/** The working state of the verifier. */
export interface V3Working {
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
  readonly orders: Map<string, V3Order>;
  readonly reservations: Map<string, V3Reservation>;
  readonly attemptResolutions: Map<string, V3Resolution>;
  readonly fills: Map<string, V3Fill>;
  readonly lots: Map<string, V3Lot>;
  readonly chains: Map<string, V3Chain>;
  readonly receivables: Map<string, V3Receivable>;
  readonly liabilities: Map<string, V3Liability>;
  readonly appliedActions: Map<string, V3AppliedAction>;
  readonly marketFacts: V3MarketFact[];
  readonly positionPolicies: Map<string, V3PositionPolicy>;
  readonly riskStates: Map<string, V3RiskState>;
  readonly sessionCloses: V3SessionClose[];
  readonly events: V3Event[];
}

/** The initial working state of one cohort. */
export function v3InitialWorking(fixture: V3Fixture): V3Working {
  return {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    lastSequence: -1,
    lastEventSha256: V3_ZERO_SHA256,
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

/** The verifier's own deterministic identifier of one named tuple. */
export function v3DeterministicId(parts: readonly (string | number | null)[]): string {
  return e3Sha256OfBytes(
    Buffer.from(parts.map((part) => String(part)).join('|'), 'utf8'),
  );
}

/**
 * The deterministic resolution identifier of one resolution.
 *
 * The identifier is EXACTLY `sha256(fixtureId|orderId|attemptNo|sessionIndex)`, the frozen
 * identity tuple of contract 92 §4. It carries no prefix.
 */
export function v3ResolutionId(
  fixtureId: string,
  orderId: string,
  attemptNo: number,
  sessionIndex: number,
): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${orderId}|${attemptNo}|${sessionIndex}`, 'utf8'),
  );
}

/** The deterministic lot identifier of one buy order. */
export function v3LotId(fixture: V3Fixture, orderId: string): string {
  return v3DeterministicId(['e3-lot', fixture.fixtureId, fixture.cellId, orderId]);
}

/** The deterministic chain identifier of one grid decision. */
export function v3ChainId(fixture: V3Fixture, parts: readonly (string | number)[]): string {
  return v3DeterministicId(['e3-chain', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic order identifier of one decision. */
export function v3OrderId(fixture: V3Fixture, parts: readonly (string | number)[]): string {
  return v3DeterministicId(['e3-order', fixture.fixtureId, fixture.cellId, ...parts]);
}

/** The deterministic reservation identifier of one order. */
export function v3ReservationId(fixture: V3Fixture, orderId: string): string {
  return v3DeterministicId(['e3-reservation', fixture.fixtureId, orderId]);
}

/** The deterministic fill identifier of one fill. */
export function v3FillId(fixture: V3Fixture, orderId: string, sequence: number): string {
  return v3DeterministicId(['e3-fill', fixture.fixtureId, orderId, sequence]);
}

/** The deterministic allocation identifier of one allocation. */
export function v3AllocationId(fillKey: string, lotId: string, index: number): string {
  return v3DeterministicId(['e3-allocation', fillKey, lotId, index]);
}

/** The deterministic receivable identifier of one company action. */
export function v3ReceivableId(fixture: V3Fixture, actionId: string): string {
  return v3DeterministicId(['e3-receivable', fixture.fixtureId, actionId]);
}

/** The event identifier of one event, per contract 70 §7. */
export function v3EventId(
  fixtureId: string,
  sequence: number,
  kind: string,
  payload: unknown,
): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${sequence}|${kind}|${e3CanonicalJson(payload)}`, 'utf8'),
  );
}

/** The event hash of one event, over the event without its own hash, per contract 70 §7. */
export function v3EventSha256(event: Omit<V3Event, 'eventSha256'>): string {
  return e3CanonicalDigest(event);
}

/** The next canonical session index after the current one. */
export function v3NextCanonicalIndex(fixture: V3Fixture, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < fixture.sessions.length; index += 1) {
    if (fixture.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The symbol fact of one symbol of one session. */
export function v3SymbolFactOf(
  session: V3Session,
  symbol: string,
): V3SymbolFact | undefined {
  return session.symbolFacts.find((fact) => fact.symbol === symbol);
}

/** The total live quantity of the lots of one symbol and sleeve. */
export function v3LiveQty(work: V3Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.qty;
  }
  return total;
}

/** The settled quantity of the lots of one symbol and sleeve. */
export function v3SettledQty(work: V3Working, symbol: string, sleeve: string): number {
  let total = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    total += lot.settledQty;
  }
  return total;
}

/** The position policy of one symbol, created on demand. */
export function v3PolicyOf(work: V3Working, symbol: string): V3PositionPolicy {
  const existing = work.positionPolicies.get(symbol);
  if (existing !== undefined) return existing;
  const created: V3PositionPolicy = {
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
export function v3RiskRowOf(work: V3Working, scopeId: string): V3RiskState {
  const key = `${scopeId}|${scopeId === 'global' ? 'GLOBAL' : 'LOCAL'}`;
  const existing = work.riskStates.get(key);
  if (existing !== undefined) return existing;
  const created = v3InitialRiskRows().find((row) => row.scopeId === scopeId);
  if (created === undefined) throw new Error(`the risk scope ${scopeId} is unknown`);
  work.riskStates.set(key, created);
  return created;
}

/**
 * The marked core and tactical values of the working state.
 *
 * The mark of a lot is the LAST VERIFIED RAW CLOSE of its symbol, so the value never depends
 * on the presence of a fact in the current session.
 */
export function v3MarkedValues(work: V3Working): { coreFen: number; tacticalFen: number } {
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
export function v3NavFen(work: V3Working): {
  navFen: number;
  coreFen: number;
  tacticalFen: number;
} {
  const marked = v3MarkedValues(work);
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

/** The projected state of the working state, in the canonical order of contract 70 §6. */
export function v3ProjectState(work: V3Working): V3ProjectedState {
  const byId = <T, K extends keyof T & string>(rows: readonly T[], key: K): T[] =>
    [...rows].sort((left, right) =>
      String(left[key]) < String(right[key]) ? -1 : String(left[key]) > String(right[key]) ? 1 : 0,
    );
  return {
    schemaVersion: 'fams.elg-e3.projected-state.v1',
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

/**
 * The digest of the projected state, excluding the close metadata.
 *
 * The excluded fields are EXACTLY `lastSequence`, `lastEventSha256`, `lastClosedSessionIndex`
 * and `sessionCloses`, per contract 70 §11.
 */
export function v3StateDigest(state: V3ProjectedState): string {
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
export function v3JournalPrefixSha256(
  events: readonly V3Event[],
  throughIndex: number,
): string {
  const parts: Buffer[] = [];
  for (let index = 0; index <= throughIndex; index += 1) {
    parts.push(e3CanonicalBytes(events[index]!));
  }
  return e3Sha256OfBytes(Buffer.concat(parts));
}

/** The canonical JSON of a value, through the shared canonicalizer. */
export function v3CanonicalJson(value: unknown): string {
  return e3CanonicalJson(value);
}

/** The canonical digest of a value, through the shared canonicalizer. */
export function v3CanonicalDigest(value: unknown): string {
  return e3CanonicalDigest(value);
}
