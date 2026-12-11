/**
 * LEADER-RESULTS-READMODEL-API-20261114 — the offline preparation of the sealed read model.
 *
 * This module turns the pinned accepted originals of 1019 into the seven frozen profiles of
 * 1017 section 2. It is an OFFLINE projection:
 *
 *   - it reads the stored report, journal, fixture, session and decision files;
 *   - it never calls a producer, a strategy, a ledger, a provider or the network;
 *   - it never recomputes an economic result; every accepted scalar keeps its source value
 *     and every accepted report number is used as it was written;
 *   - the only permitted derivations are the four registered display derivations of 1017
 *     section 3, and every derived field declares its lineage.
 *
 * The journal of 867 and 893 is replayed READ ONLY: the after-state of every event is
 * applied to an in-memory projection, the sequence and the hash chain are checked, an
 * unknown state-changing event kind is a refusal, the terminal projection is compared with
 * the accepted final state, and every session is reconciled with the accepted daily row.
 */

import {
  RESULTS_PRODUCT_PROGRAM,
  RESULTS_PRODUCT_SCHEMA_VERSION,
  type ResultsArmData,
  type ResultsAuditRow,
  type ResultsCaseData,
  type ResultsCatalog,
  type ResultsClassification,
  type ResultsCurvePoint,
  type ResultsDerivationId,
  type ResultsEpisode,
  type ResultsEvidence,
  type ResultsExact,
  type ResultsGap,
  type ResultsGridPoint,
  type ResultsHolding,
  type ResultsInstrument,
  type ResultsMetric,
  type ResultsPricePoint,
  type ResultsProfile,
  type ResultsRank,
  type ResultsRiskLabel,
  type ResultsSession,
  type ResultsSignal,
  type ResultsStatus,
  type ResultsSymbol,
  type ResultsTarget,
} from './contracts.js';
import {
  readJsonPayload,
  readJsonlPayload,
  resolveJsonPointer,
  type VerifiedSource,
} from './source-reader.js';

/** The refusal of a preparation step. */
export class ResultsPrepareError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsPrepareError';
  }
}

/** The identity of the preparation. */
export interface PrepareIdentity {
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
  preparedAt: string;
}

/** One prepared case. */
export interface PreparedCase {
  profileId: string;
  caseId: string;
  data: ResultsCaseData;
}

/** The prepared read model. */
export interface PreparedModel {
  sourceProof?: { cases: number; evidenceLocations: number; scopedReferences: number; directMetrics: number };
  catalog: ResultsCatalog;
  cases: PreparedCase[];
}

/** The verification report of one journal replay. */
export interface JournalVerification {
  eventCount: number;
  sessionCount: number;
  orders: number;
  reservations: number;
  fills: number;
  chains: number;
  lots: number;
  attemptResolutions: number;
  appliedActions: number;
  receivables: number;
  reconciledSessions: number;
}

const ZERO_SHA = '0'.repeat(64);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const asInteger = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const asBoolean = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null;

/** An exact rational string of the source, kept verbatim. */
const asExact = (value: unknown): ResultsExact => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value === 'string') return /^-?[0-9]+(?:\/[1-9][0-9]*|\.[0-9]+)?$/u.test(value) ? value : null;
  return null;
};

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const SYMBOL_PATTERN = /^(?:(?:sh|sz)\.)?[0-9]{6}$/u;

/** The sealed symbol spelling of one source value. A value that is not a symbol is refused. */
const asSymbol = (value: unknown): ResultsSymbol | null => {
  if (typeof value !== 'string' || !SYMBOL_PATTERN.test(value)) return null;
  return value;
};

/** A metric with an explicit unit and an explicit status. */
const metric = (
  key: string,
  label: string,
  value: ResultsExact,
  unit: ResultsMetric['unit'],
  status: ResultsStatus,
  classification: ResultsClassification,
  sourceRefs: string[],
  note: string,
  derivationId: ResultsDerivationId | null = null,
): ResultsMetric => ({ key, label, value, unit, status, classification, sourceRefs, derivationId, note });

/** The evidence id of one consumed payload. */

/** One journal event of the 867/893 projection journals. */
interface JournalEvent {
  eventId: string;
  fixtureId: string;
  sequence: number;
  previousEventSha256: string;
  sessionIndex: number;
  sessionDate: string;
  kind: string;
  payload: Record<string, unknown>;
  eventSha256: string;
}

/** The journal event kinds this read model understands. */
const KNOWN_EVENT_KINDS = new Set([
  'ENGINE_INITIALIZED',
  'CHAIN_CREATED',
  'CHAIN_STATE_CHANGED',
  'ORDER_CREATED',
  'RESERVATION_CREATED',
  'ORDER_FILL_COMMITTED',
  'ORDER_NO_FILL_TERMINATED',
  'ORDER_TERMINATED',
  'LOT_SETTLED',
  'COMPANY_ACTION_APPLIED',
  'RECEIVABLE_TO_PENDING',
  'PENDING_CASH_CREDITED',
  'MARKET_FACTS_BOUND',
  'RISK_STATE_CHANGED',
  'POSITION_POLICY_CHANGED',
  'SESSION_CLOSED',
]);

/** The identity keys of a projected collection. */
const COLLECTION_ID_KEYS: Record<string, string> = {
  orders: 'orderId',
  reservations: 'reservationId',
  attemptResolutions: 'resolutionId',
  fills: 'fillId',
  lots: 'lotId',
  chains: 'chainId',
  receivables: 'receivableId',
  appliedActions: 'actionId',
  positionPolicies: 'symbol',
  riskStates: 'scopeId',
  liabilities: 'liabilityId',
};

/** The projected terminal state of one arm. */
interface ProjectedState {
  orders: Map<string, Record<string, unknown>>;
  reservations: Map<string, Record<string, unknown>>;
  attemptResolutions: Map<string, Record<string, unknown>>;
  fills: Map<string, Record<string, unknown>>;
  lots: Map<string, Record<string, unknown>>;
  chains: Map<string, Record<string, unknown>>;
  receivables: Map<string, Record<string, unknown>>;
  appliedActions: Map<string, Record<string, unknown>>;
  positionPolicies: Map<string, Record<string, unknown>>;
  riskStates: Map<string, Record<string, unknown>>;
  liabilities: Map<string, Record<string, unknown>>;
  marketFacts: Map<number, Record<string, unknown>>;
  sessionCloses: Map<number, Record<string, unknown>>;
}

const emptyState = (): ProjectedState => ({
  orders: new Map(),
  reservations: new Map(),
  attemptResolutions: new Map(),
  fills: new Map(),
  lots: new Map(),
  chains: new Map(),
  receivables: new Map(),
  appliedActions: new Map(),
  positionPolicies: new Map(),
  riskStates: new Map(),
  liabilities: new Map(),
  marketFacts: new Map(),
  sessionCloses: new Map(),
});

/** One snapshot of the projected state at a session close. */
interface SessionSnapshot {
  sessionIndex: number;
  date: string;
  navFen: number | null;
  availableCashFen: number | null;
  reservedCashFen: number | null;
  pendingCashFen: number | null;
  receivablesFen: number | null;
  heldValueFen: number | null;
  coreValueFen: number | null;
  tacticalValueFen: number | null;
  holdings: ResultsHolding[];
  lots: Array<{ lotId: string; symbol: string; sleeve: string; qty: number; basisFen: number; owningChainId: string | null }>;
  chains: Array<{
    chainId: string;
    symbol: string;
    gridLevel: number | null;
    state: string;
    anchorFen: number | null;
    realizedFen: number | null;
    parentChainId: string | null;
  }>;
  /** The raw marks of this session, used for the gross market value of the owned lots. */
  marks: Map<string, number>;
  reservations: Array<{ reservationId: string; orderId: string; chainId: string | null; amountFen: number; state: string }>;
}

/**
 * Replay one accepted journal and verify it against the accepted final state.
 *
 * The replay is READ ONLY: it records the after value of every event, it never executes a
 * decision, a matching rule, a tax rule or a ledger.
 */
/** The canonical JSON of a value: the sorted keys, the arrays in their frozen order. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return `{${Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(source[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};

/**
 * Assert that the recorded BEFORE state of one event is the state of the projection.
 *
 * A before state that contradicts the projection means that an event was skipped, replayed
 * out of order or interpreted with the wrong shape: the preparation fails instead of
 * silently accepting a plausible terminal state.
 */
function assertBeforeState(
  before: unknown,
  current: Record<string, unknown> | undefined,
  label: string,
): void {
  if (before === undefined) return;
  if (before === null) { if (current !== undefined) throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_MISMATCH', `the absent before state of ${label} contradicts an existing row`); return; }
  if (!isRecord(before)) {
    throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `the before state of ${label} is not an object`);
  }
  if (current === undefined) {
    throw new ResultsPrepareError(
      'JOURNAL_BEFORE_STATE_MISSING',
      `the before state of ${label} refers to a row that the projection does not hold`,
    );
  }
  if (canonical(before) !== canonical(current)) {
    throw new ResultsPrepareError(
      'JOURNAL_BEFORE_STATE_MISMATCH',
      `the before state of ${label} contradicts the projected state`,
    );
  }
}

/** Assert that every row of a before array matches the projection. */
function assertBeforeRows(
  before: unknown,
  current: Map<string, Record<string, unknown>>,
  idKey: string,
  label: string,
): void {
  if (before !== undefined && !Array.isArray(before)) throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `the before rows of ${label} are not an array`);
  for (const row of asArray(before)) {
    if (!isRecord(row)) throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `the before rows of ${label} contain a non-object`);
    const id = row[idKey];
    if (typeof id !== 'string') {
      throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `the before state of ${label} has no ${idKey}`);
    }
    assertBeforeState(row, current.get(id), `${label} ${id}`);
  }
}

/**
 * Replay one accepted journal and verify it against the accepted final state.
 *
 * The replay is READ ONLY: it records the after value of every event, it never executes a
 * decision, a matching rule, a tax rule or a ledger. Every event that carries a before
 * state must match the projection, every known kind must be understood, and the terminal
 * projection must equal the accepted final state exactly.
 */
function replayJournal(
  events: JournalEvent[],
  finalState: Record<string, unknown>,
  daily: Array<Record<string, unknown>>,
): { state: ProjectedState; snapshots: SessionSnapshot[]; verification: JournalVerification } {
  const state = emptyState();
  const snapshots: SessionSnapshot[] = [];
  let availableCashFen: number | null = null;
  let reservedCashFen: number | null = null;
  let pendingCashFen: number | null = null;
  let cumulativeCostFen = 0;
  let unassignedRealizedPnlFen = 0;
  const marks = new Map<number, Map<string, number>>();
  const eventIds = new Set<string>();

  const applyObject = (
    collection: Map<string, Record<string, unknown>>,
    idKey: string,
    value: unknown,
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) applyObject(collection, idKey, item);
      return;
    }
    if (!isRecord(value)) return;
    const id = value[idKey];
    if (typeof id !== 'string') return;
    collection.set(id, structuredClone(value));
  };

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    if (!isRecord(event.payload) || typeof event.eventId !== 'string' || event.eventId.length === 0 || !/^[a-f0-9]{64}$/.test(event.eventSha256) || !Number.isSafeInteger(event.sessionIndex) || event.fixtureId !== events[0]!.fixtureId) throw new ResultsPrepareError('JOURNAL_EVENT_STRUCTURE_INVALID', 'an event has invalid structure or scope');
    if ((index === 0) !== (event.kind === 'ENGINE_INITIALIZED')) throw new ResultsPrepareError('JOURNAL_INITIALIZATION_INVALID', 'exactly the first event must initialize state');
    if (event.sequence !== index) {
      throw new ResultsPrepareError(
        'JOURNAL_SEQUENCE_BROKEN',
        `the journal event ${index} declares the sequence ${event.sequence}`,
      );
    }
    const expectedPrevious = index === 0 ? ZERO_SHA : events[index - 1]!.eventSha256;
    if (event.previousEventSha256 !== expectedPrevious) {
      throw new ResultsPrepareError(
        'JOURNAL_HASH_CHAIN_BROKEN',
        `the journal event ${index} does not link to the previous event digest`,
      );
    }
    if (eventIds.has(event.eventId)) {
      throw new ResultsPrepareError(
        'JOURNAL_EVENT_ID_DUPLICATE',
        `the journal event ${index} repeats the event id ${event.eventId}`,
      );
    }
    eventIds.add(event.eventId);
    if (!KNOWN_EVENT_KINDS.has(event.kind)) {
      throw new ResultsPrepareError(
        'JOURNAL_UNKNOWN_EVENT_KIND',
        `the journal event ${index} has the unknown kind ${event.kind}`,
      );
    }
    const payload = event.payload;
    // A required witness may be explicitly nullable; it must never be silently missing.
    const requireObject = (key: string, nullable = false): void => {
      if (!Object.prototype.hasOwnProperty.call(payload, key) || !(isRecord(payload[key]) || (nullable && payload[key] === null))) {
        throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `${event.kind} requires ${key}${nullable ? ' (object or explicit null)' : ' (object)'}`);
      }
    };
    if (event.kind === 'ORDER_FILL_COMMITTED' || event.kind === 'ORDER_NO_FILL_TERMINATED') {
      for (const key of ['orderBefore', 'orderAfter', 'positionPolicyBefore', 'positionPolicyAfter']) requireObject(key);
      for (const key of ['reservationBefore', 'reservationAfter']) requireObject(key, true);
      if (event.kind === 'ORDER_FILL_COMMITTED') {
        for (const key of ['lotsBefore', 'lotsAfter', 'chainsBefore', 'chainsAfter']) {
          if (!Array.isArray(payload[key]) || (payload[key] as unknown[]).some(row => !isRecord(row))) throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_INVALID', `${event.kind} requires the complete ${key} array`);
        }
      } else {
        requireObject('executionChainBefore', true); requireObject('executionChainAfter', true);
      }
    }
    if (event.kind === 'RISK_STATE_CHANGED' || event.kind === 'POSITION_POLICY_CHANGED') { requireObject('before'); requireObject('after'); }

    if (event.kind === 'ENGINE_INITIALIZED') {
      for (const [collection, idKey] of Object.entries(COLLECTION_ID_KEYS)) {
        const map = (state as unknown as Record<string, Map<string, Record<string, unknown>>>)[collection];
        for (const item of asArray(payload[collection])) applyObject(map, idKey, item);
      }
      const cash = asInteger(payload['initialCashFen']);
      if (cash !== null) availableCashFen = cash;
      reservedCashFen = [...state.reservations.values()].reduce((n, row) => n + (asInteger(row['remainingAmountFen']) ?? 0), 0);
      pendingCashFen = 0;
    }

    if (event.kind === 'MARKET_FACTS_BOUND') {
      state.marketFacts.set(event.sessionIndex, { sessionIndex: event.sessionIndex, ...payload });
      const sessionMarks = new Map<string, number>();
      for (const mark of asArray(payload['rawMarksFen'])) {
        if (!isRecord(mark)) continue;
        const symbol = asSymbol(mark['symbol']);
        const close = asInteger(mark['rawCloseFen']);
        if (symbol !== null && close !== null) sessionMarks.set(symbol, close);
      }
      marks.set(event.sessionIndex, sessionMarks);
    }

    if (event.kind === 'CHAIN_CREATED') {
      applyObject(state.chains, 'chainId', payload['chain'] ?? payload['chainAfter']);
    }
    if (event.kind === 'CHAIN_STATE_CHANGED') {
      const chainId = asString(payload['chainId']);
      const chain = chainId === null ? undefined : state.chains.get(chainId);
      if (chain === undefined) {
        throw new ResultsPrepareError(
          'JOURNAL_CHAIN_UNKNOWN',
          `the chain state change of the event ${index} refers to the unknown chain ${String(chainId)}`,
        );
      }
      const fromState = asString(payload['fromState']);
      if (fromState !== null && chain['state'] !== fromState) {
        throw new ResultsPrepareError(
          'JOURNAL_CHAIN_STATE_MISMATCH',
          `the chain state change of the event ${index} starts from ${String(chain['state'])} instead of ${fromState}`,
        );
      }
      const toState = asString(payload['toState']);
      if (toState !== null) chain['state'] = toState;
    }
    if (event.kind === 'ORDER_CREATED') {
      applyObject(state.orders, 'orderId', payload['order'] ?? payload['orderAfter']);
    }
    if (event.kind === 'RESERVATION_CREATED') {
      const reservationRow = payload['reservation'] ?? payload['reservationAfter'];
      if (!isRecord(reservationRow)) throw new ResultsPrepareError('JOURNAL_RESERVATION_INVALID', 'reservation creation has no row');
      const order = state.orders.get(String(reservationRow['orderId']));
      if (order === undefined || order['state'] !== 'INTENT') throw new ResultsPrepareError('JOURNAL_RESERVATION_ORDER_INVALID', 'reservation creation must bind an existing intent order');
      order['state'] = 'RESERVED';
      applyObject(state.reservations, 'reservationId', payload['reservation'] ?? payload['reservationAfter']);
      const decrease = asInteger(payload['availableCashDecreaseFen']);
      if (decrease !== null) {
        availableCashFen = (availableCashFen ?? 0) - decrease;
        reservedCashFen = (reservedCashFen ?? 0) + decrease;
      }
    }
    if (event.kind === 'ORDER_FILL_COMMITTED' || event.kind === 'ORDER_NO_FILL_TERMINATED') {
      if (payload['availableCashBeforeFen'] !== availableCashFen || payload['reservedCashBeforeFen'] !== reservedCashFen) throw new ResultsPrepareError('JOURNAL_CASH_BEFORE_MISMATCH', 'execution before cash contradicts the current recorded cash');
      if (isRecord(payload['orderBefore'])) {
        const id = payload['orderBefore']['orderId'];
        assertBeforeState(
          payload['orderBefore'],
          typeof id === 'string' ? state.orders.get(id) : undefined,
          `the order of the event ${index}`,
        );
      }
      const currentOrder = state.orders.get(String((payload['orderBefore'] as Record<string, unknown>)['orderId']));
      // Resolve the current witness by the recorded order relation, never by an optional
      // before object's own ID. Explicit null proves absence and must be checked as well.
      const activeReservations = [...state.reservations.values()].filter(row => row['orderId'] === currentOrder?.['orderId'] && row['state'] === 'ACTIVE');
      if (activeReservations.length > 1) throw new ResultsPrepareError('JOURNAL_BEFORE_STATE_MISMATCH', 'an order has multiple active reservation witnesses');
      assertBeforeState(payload['reservationBefore'], activeReservations[0], `the reservation of the event ${index}`);
      assertBeforeRows(payload['chainsBefore'], state.chains, 'chainId', `the chains of the event ${index}`);
      assertBeforeRows(payload['lotsBefore'], state.lots, 'lotId', `the lots of the event ${index}`);
      if (event.kind === 'ORDER_NO_FILL_TERMINATED') {
        const chainId = currentOrder?.['chainId'];
        assertBeforeState(payload['executionChainBefore'], typeof chainId === 'string' ? state.chains.get(chainId) : undefined, `the execution chain of the event ${index}`);
      }
      if (isRecord(payload['positionPolicyBefore'])) {
        const id = payload['positionPolicyBefore']['symbol'];
        assertBeforeState(
          payload['positionPolicyBefore'],
          typeof id === 'string' ? state.positionPolicies.get(id) : undefined,
          `the position policy of the event ${index}`,
        );
      }
      if (payload['cumulativeCostBeforeFen'] !== undefined && payload['cumulativeCostBeforeFen'] !== cumulativeCostFen) throw new ResultsPrepareError('JOURNAL_COST_BEFORE_MISMATCH', 'recorded cumulative cost contradicts the current state');
      if (payload['unassignedRealizedPnlBeforeFen'] !== undefined && payload['unassignedRealizedPnlBeforeFen'] !== unassignedRealizedPnlFen) throw new ResultsPrepareError('JOURNAL_PNL_BEFORE_MISMATCH', 'recorded unassigned profit contradicts the current state');
      if (payload['cumulativeCostAfterFen'] !== undefined) { const value = asInteger(payload['cumulativeCostAfterFen']); if (value === null) throw new ResultsPrepareError('JOURNAL_COST_AFTER_INVALID', 'invalid recorded cumulative cost'); cumulativeCostFen = value; }
      if (payload['unassignedRealizedPnlAfterFen'] !== undefined) { const value = asInteger(payload['unassignedRealizedPnlAfterFen']); if (value === null) throw new ResultsPrepareError('JOURNAL_PNL_AFTER_INVALID', 'invalid recorded unassigned profit'); unassignedRealizedPnlFen = value; }
      applyObject(state.attemptResolutions, 'resolutionId', payload['resolution']);
      applyObject(state.fills, 'fillId', payload['fill']);
      applyObject(state.orders, 'orderId', payload['orderAfter']);
      applyObject(state.reservations, 'reservationId', payload['reservationAfter']);
      applyObject(state.chains, 'chainId', payload['chainsAfter'] ?? payload['executionChainAfter']);
      applyObject(state.positionPolicies, 'symbol', payload['positionPolicyAfter']);
      for (const lot of asArray(payload['lotsAfter'])) applyObject(state.lots, 'lotId', lot);
      const cashAfter = asInteger(payload['availableCashAfterFen']);
      if (cashAfter !== null) availableCashFen = cashAfter;
      const reservedAfter = asInteger(payload['reservedCashAfterFen']);
      if (reservedAfter !== null) reservedCashFen = reservedAfter;
    }
    if (event.kind === 'ORDER_TERMINATED') {
      const orderId = asString(payload['orderId']);
      const order = orderId === null ? undefined : state.orders.get(orderId);
      if (order === undefined) {
        throw new ResultsPrepareError(
          'JOURNAL_ORDER_UNKNOWN',
          `the order termination of the event ${index} refers to the unknown order ${String(orderId)}`,
        );
      }
      const fromState = asString(payload['fromState']);
      if (fromState !== null && order['state'] !== fromState) {
        throw new ResultsPrepareError(
          'JOURNAL_ORDER_STATE_MISMATCH',
          `the order termination of the event ${index} starts from ${String(order['state'])} instead of ${fromState}`,
        );
      }
      const toState = asString(payload['toState']);
      if (toState !== null) order['state'] = toState;
      const filled = asInteger(payload['filledQty']);
      if (filled !== null) order['filledQty'] = filled;
      const requested = asInteger(order['requestedQty']) ?? 0;
      const expired = asInteger(payload['expiredOrCancelledQty']) ?? 0;
      order['remainingQty'] = Math.max(0, requested - (filled ?? 0) - expired);
      const reservationId = asString(payload['reservationId']);
      const released = asInteger(payload['reservationReleasedFen']) ?? 0;
      if (reservationId !== null) {
        const reservation = state.reservations.get(reservationId);
        if (reservation === undefined) {
          throw new ResultsPrepareError(
            'JOURNAL_RESERVATION_UNKNOWN',
            `the order termination of the event ${index} refers to the unknown reservation ${reservationId}`,
          );
        }
        reservation['remainingAmountFen'] = Math.max(
          0,
          (asInteger(reservation['remainingAmountFen']) ?? 0) - released,
        );
        reservation['state'] = 'RELEASED';
        availableCashFen = (availableCashFen ?? 0) + released;
        reservedCashFen = Math.max(0, (reservedCashFen ?? 0) - released);
      }
    }
    if (event.kind === 'LOT_SETTLED') {
      const lotId = asString(payload['lotId']);
      const settledAfter = asInteger(payload['settledQtyAfter']);
      if (lotId !== null && settledAfter !== null) {
        const lot = state.lots.get(lotId);
        if (lot === undefined) {
          throw new ResultsPrepareError(
            'JOURNAL_LOT_UNKNOWN',
            `the settled lot ${lotId} of the event ${index} was never projected`,
          );
        }
        if (lot['settledQty'] !== payload['settledQtyBefore']) throw new ResultsPrepareError('JOURNAL_LOT_SETTLEMENT_MISMATCH', 'lot settlement contradicts its before quantity');
        lot['settledQty'] = settledAfter;
      }
    }
    if (event.kind === 'COMPANY_ACTION_APPLIED') {
      const actionId = asString(payload['actionId']);
      if (actionId !== null) {
        state.appliedActions.set(actionId, {
          actionId,
          factSha256: asString(payload['factSha256']) ?? '',
          symbol: asString(payload['symbol']) ?? '',
          actionType: asString(payload['actionType']) ?? '',
          effectiveSessionIndex: event.sessionIndex,
          appliedEventId: event.eventId,
        });
      }
      applyObject(state.receivables, 'receivableId', payload['createdReceivable']);
      for (const transform of asArray(payload['lotTransforms'])) {
        if (!isRecord(transform)) continue;
        const lotId = asString(transform['lotId']);
        if (lotId === null) {
          throw new ResultsPrepareError(
            'JOURNAL_LOT_TRANSFORM_INVALID',
            `the lot transform of the event ${index} has no lot id`,
          );
        }
        const lot = state.lots.get(lotId);
        if (lot === undefined) {
          throw new ResultsPrepareError(
            'JOURNAL_LOT_UNKNOWN',
            `the lot transform of the event ${index} refers to the unknown lot ${lotId}`,
          );
        }
        const mapping = [['qty', 'qtyBefore', 'qtyAfter'], ['settledQty', 'settledQtyBefore', 'settledQtyAfter'], ['remainingRawBasisFen', 'basisBeforeFen', 'basisAfterFen'], ['allocatedBuyCostFen', 'buyCostBeforeFen', 'buyCostAfterFen']];
        for (const [field, beforeField, afterField] of mapping) {
          if (lot[field!] !== transform[beforeField!] || asInteger(transform[afterField!]) === null) throw new ResultsPrepareError('JOURNAL_LOT_TRANSFORM_MISMATCH', `the lot transform for ${lotId} contradicts its recorded before/after state`);
          lot[field!] = transform[afterField!];
        }
      }
    }
    if (event.kind === 'RECEIVABLE_TO_PENDING' || event.kind === 'PENDING_CASH_CREDITED') {
      const receivableId = asString(payload['receivableId']);
      const receivable = receivableId === null ? undefined : state.receivables.get(receivableId);
      if (receivable === undefined) {
        throw new ResultsPrepareError(
          'JOURNAL_RECEIVABLE_UNKNOWN',
          `the receivable transition of the event ${index} refers to the unknown receivable ${String(receivableId)}`,
        );
      }
      const fromState = asString(payload['fromState']);
      if (fromState !== null && receivable['state'] !== fromState) {
        throw new ResultsPrepareError(
          'JOURNAL_RECEIVABLE_STATE_MISMATCH',
          `the receivable transition of the event ${index} starts from ${String(receivable['state'])} instead of ${fromState}`,
        );
      }
      const toState = asString(payload['toState']);
      if (toState !== null) receivable['state'] = toState;
      const netFen = asInteger(payload['netFen']);
      if (netFen === null || netFen !== receivable['netFen']) throw new ResultsPrepareError('JOURNAL_RECEIVABLE_AMOUNT_MISMATCH', 'receivable transition changes its recorded amount');
      if (event.kind === 'RECEIVABLE_TO_PENDING') {
        receivable['pendingSessionIndex'] = event.sessionIndex;
        pendingCashFen = (pendingCashFen ?? 0) + netFen;
      } else {
        receivable['creditedSessionIndex'] = event.sessionIndex;
        pendingCashFen = Math.max(0, (pendingCashFen ?? 0) - netFen);
        availableCashFen = (availableCashFen ?? 0) + netFen;
      }
    }
    if (event.kind === 'RISK_STATE_CHANGED') {
      const scopeId = asString(payload['scopeId']);
      if (scopeId !== null) {
        assertBeforeState(
          payload['before'],
          state.riskStates.get(scopeId) ?? ((scopeId === 'global' || scopeId === 'local') ? { scopeId, localOrGlobal: scopeId === 'global' ? 'GLOBAL' : 'LOCAL', state: scopeId === 'global' ? 'NORMAL' : 'LOCAL_NORMAL', reportingPeakFen: 0, policyPeakFen: 0, drawdownPpm: 0, durationCounter: 0, cooldownUntilIndex: null, recoveryCounter: 0, targetExposurePpm: 0, scalePpm: 1000000 } : undefined),
          `the risk state ${scopeId} of the event ${index}`,
        );
      }
      applyObject(state.riskStates, 'scopeId', payload['after']);
    }
    if (event.kind === 'POSITION_POLICY_CHANGED') {
      const symbol = asString(payload['symbol']);
      if (symbol !== null) {
        assertBeforeState(
          payload['before'],
          state.positionPolicies.get(symbol) ?? { symbol, lastVerifiedRawCloseFen: null, signalPeakRawFen: null, profitTier1Taken: false, profitTier2Taken: false, liquidationGeneration: 0 },
          `the position policy ${symbol} of the event ${index}`,
        );
      }
      applyObject(state.positionPolicies, 'symbol', payload['after']);
    }

    if (event.kind === 'SESSION_CLOSED') {
      state.sessionCloses.set(event.sessionIndex, { ...payload, closedByEventId: event.eventId });
      const sessionMarks = marks.get(event.sessionIndex) ?? new Map<string, number>();
      const holdings = new Map<string, { qty: number; tradableQty: number; basisFen: number; valueFen: number; coreFen: number; tacticalFen: number }>();
      const lotRows: Array<{ lotId: string; symbol: string; sleeve: string; qty: number; settledQty: number; basisFen: number; owningChainId: string | null }> = [];
      for (const [lotId, lot] of state.lots) {
        const symbol = asSymbol(lot['symbol']);
        if (symbol === null) continue;
        const qty = asInteger(lot['qty']) ?? 0;
        const settledQty = asInteger(lot['settledQty']) ?? 0;
        const basisFen = asInteger(lot['remainingRawBasisFen']) ?? 0;
        const sleeve = asString(lot['sleeve']) ?? 'unknown';
        const mark = sessionMarks.get(symbol) ?? null;
        const valueFen = mark === null ? null : qty * mark;
        const row = holdings.get(symbol) ?? {
          qty: 0,
          tradableQty: 0,
          basisFen: 0,
          valueFen: 0,
          coreFen: 0,
          tacticalFen: 0,
        };
        row.qty += qty;
        row.tradableQty += settledQty;
        row.basisFen += basisFen;
        if (valueFen !== null) {
          row.valueFen += valueFen;
          if (sleeve === 'core') row.coreFen += valueFen;
          else row.tacticalFen += valueFen;
        }
        holdings.set(symbol, row);
        lotRows.push({
          lotId,
          symbol,
          sleeve,
          qty,
          settledQty,
          basisFen,
          owningChainId: asString(lot['owningChainId']),
        });
      }
      const chainRows: Array<{
        chainId: string;
        symbol: string;
        gridLevel: number | null;
        state: string;
        anchorFen: number | null;
        realizedFen: number | null;
        parentChainId: string | null;
      }> = [];
      for (const [chainId, chain] of state.chains) {
        const symbol = asSymbol(chain['symbol']);
        if (symbol === null) continue;
        chainRows.push({
          chainId,
          symbol,
          gridLevel: asInteger(chain['gridLevel']),
          state: asString(chain['state']) ?? 'UNKNOWN',
          anchorFen: asInteger(chain['anchorRawFen']),
          realizedFen: asInteger(chain['executionRealizedPnlFen']),
          parentChainId: asString(chain['parentChainId']),
        });
      }
      const reservationRows: Array<{ reservationId: string; orderId: string; chainId: string | null; amountFen: number; state: string }> = [];
      for (const [reservationId, reservation] of state.reservations) {
        const orderId = asString(reservation['orderId']);
        if (orderId === null) continue;
        reservationRows.push({
          reservationId,
          orderId,
          chainId: asString(state.orders.get(orderId)?.['chainId']),
          amountFen: asInteger(reservation['remainingAmountFen']) ?? 0,
          state: asString(reservation['state']) ?? 'UNKNOWN',
        });
      }
      const holdingRows: ResultsHolding[] = [...holdings.entries()]
        .filter(([, row]) => row.qty !== 0 || row.basisFen !== 0)
        .sort((left, right) => left[0].localeCompare(right[0]))
        .map(([symbol, row]) => ({
          symbol,
          economicQty: row.qty,
          tradableQty: row.tradableQty,
          pendingListingQty: null,
          marketValueFen: row.valueFen,
          basisFen: row.basisFen,
          sourceRefs: [],
          derivations: [
            { field: '/economicQty', derivationId: 'accepted-field-sum.v1', sourceRefs: [] },
            { field: '/tradableQty', derivationId: 'accepted-field-sum.v1', sourceRefs: [] },
            { field: '/marketValueFen', derivationId: 'accepted-field-sum.v1', sourceRefs: [] },
            { field: '/basisFen', derivationId: 'accepted-field-sum.v1', sourceRefs: [] },
          ],
        }));
      snapshots.push({
        sessionIndex: event.sessionIndex,
        date: event.sessionDate,
        navFen: asInteger(payload['navFen']),
        availableCashFen,
        reservedCashFen,
        pendingCashFen,
        receivablesFen: [...state.receivables.values()]
          .filter((receivable) => {
            return receivable['state'] === 'RECEIVABLE';
          })
          .reduce((sum, receivable) => sum + (asInteger(receivable['netFen']) ?? 0), 0),
        heldValueFen: [...holdings.values()].reduce((sum, row) => sum + row.valueFen, 0),
        coreValueFen: [...holdings.values()].reduce((sum, row) => sum + row.coreFen, 0),
        tacticalValueFen: [...holdings.values()].reduce((sum, row) => sum + row.tacticalFen, 0),
        holdings: holdingRows,
        lots: lotRows,
        chains: chainRows,
        reservations: reservationRows,
        marks: sessionMarks,
      });
    }
  }

  compareWithFinalState(state, finalState);
  const expectedGlobals: Record<string, unknown> = { fixtureId: events[0]?.fixtureId, armId: events[0]?.payload['armId'], cellId: events[0]?.payload['cellId'], lastSequence: events.length - 1, lastEventSha256: events.at(-1)?.eventSha256, lastClosedSessionIndex: snapshots.at(-1)?.sessionIndex ?? -1, availableCashFen, reservedCashFen, pendingCashCreditFen: pendingCashFen, receivablesFen: [...state.receivables.values()].filter(r => r['state'] === 'RECEIVABLE').reduce((n, r) => n + (asInteger(r['netFen']) ?? 0), 0), liabilitiesFen: 0, cumulativeCostFen, unassignedRealizedPnlFen };
  if (state.liabilities.size !== 0) throw new ResultsPrepareError('JOURNAL_LIABILITY_UNSUPPORTED', 'this accepted projection version has no liability transition event');
  for (const [field, expected] of Object.entries(expectedGlobals)) { if (expected === undefined || expected === null || !Object.prototype.hasOwnProperty.call(finalState, field) || canonical(finalState[field]) !== canonical(expected)) throw new ResultsPrepareError('FINAL_STATE_GLOBAL_MISMATCH', 'terminal source field does not close: ' + field); }
  for (const [name, projected] of [['marketFacts', state.marketFacts], ['sessionCloses', state.sessionCloses]] as const) {
    const expected = finalState[name]; if (!Array.isArray(expected)) throw new ResultsPrepareError('FINAL_STATE_COLLECTION_INVALID', 'terminal source collection is missing: ' + name);
    const byIndex = new Map(expected.filter(isRecord).map(row => [asInteger(row['sessionIndex']), row]));
    if (byIndex.size !== expected.length || byIndex.size !== projected.size) throw new ResultsPrepareError('FINAL_STATE_COLLECTION_MISMATCH', 'terminal recorded session set differs: ' + name);
    for (const [id, value] of projected) if (canonical(byIndex.get(id)) !== canonical(value)) throw new ResultsPrepareError('FINAL_STATE_COLLECTION_MISMATCH', 'terminal recorded session row differs: ' + name + '/' + id);
  }
  const reconciled = reconcileWithDaily(snapshots, daily);

  return {
    state,
    snapshots,
    verification: {
      eventCount: events.length,
      sessionCount: snapshots.length,
      orders: state.orders.size,
      reservations: state.reservations.size,
      fills: state.fills.size,
      chains: state.chains.size,
      lots: state.lots.size,
      attemptResolutions: state.attemptResolutions.size,
      appliedActions: state.appliedActions.size,
      receivables: state.receivables.size,
      reconciledSessions: reconciled,
    },
  };
}

/** Compare the terminal projection with the accepted final state. */
function compareWithFinalState(state: ProjectedState, finalState: Record<string, unknown>): void {
  for (const [collection, idKey] of Object.entries(COLLECTION_ID_KEYS)) {
    if (!Array.isArray(finalState[collection])) throw new ResultsPrepareError('FINAL_STATE_COLLECTION_INVALID', 'terminal source collection is absent: ' + collection);
    const accepted = asArray(finalState[collection]).filter(isRecord);
    const projected = (state as unknown as Record<string, Map<string, Record<string, unknown>>>)[collection];
    const acceptedById = new Map<string, Record<string, unknown>>();
    for (const item of accepted) {
      const id = item[idKey];
      if (typeof id !== 'string') {
        throw new ResultsPrepareError(
          'FINAL_STATE_ID_INVALID',
          `the accepted final state holds a ${collection} row without a ${idKey}`,
        );
      }
      if (acceptedById.has(id)) {
        throw new ResultsPrepareError(
          'FINAL_STATE_ID_DUPLICATE',
          `the accepted final state holds the ${collection} row ${id} twice`,
        );
      }
      acceptedById.set(id, item);
    }
    for (const id of acceptedById.keys()) {
      if (!projected.has(id)) {
        throw new ResultsPrepareError(
          'FINAL_STATE_EXTRA_ROW',
          `the accepted final state holds the ${collection} row ${id} that the projection never produced`,
        );
      }
    }
    for (const [id, projectedRow] of projected) {
      const acceptedRow = acceptedById.get(id);
      if (acceptedRow === undefined) {
        throw new ResultsPrepareError(
          'FINAL_STATE_MISSING_ROW',
          `the projected ${collection} row ${id} is absent from the accepted final state`,
        );
      }
      if (canonical(projectedRow) !== canonical(acceptedRow)) {
        throw new ResultsPrepareError(
          'FINAL_STATE_FIELD_MISMATCH',
          `the projected ${collection} row ${id} differs from the accepted final state`,
        );
      }
    }
  }
}

/**
 * Reconcile every session with the accepted daily row.
 *
 * The session set is checked in BOTH directions and every mandatory economic column is
 * reconciled; a missing value is never skipped.
 */
function reconcileWithDaily(snapshots: SessionSnapshot[], daily: Array<Record<string, unknown>>): number {
  const dailyByIndex = new Map<number, Record<string, unknown>>();
  for (const row of daily) {
    const index = asInteger(row['sessionIndex']);
    if (index === null) {
      throw new ResultsPrepareError('DAILY_ROW_INVALID', 'an accepted daily row has no session index');
    }
    if (dailyByIndex.has(index)) {
      throw new ResultsPrepareError(
        'DAILY_ROW_DUPLICATE',
        `the accepted daily rows hold the session ${index} twice`,
      );
    }
    dailyByIndex.set(index, row);
  }
  for (const index of dailyByIndex.keys()) {
    if (!snapshots.some((snapshot) => snapshot.sessionIndex === index)) {
      throw new ResultsPrepareError(
        'DAILY_RECONCILIATION_MISSING_SESSION',
        `the accepted daily rows hold the session ${index} that the projection does not close`,
      );
    }
  }
  let reconciled = 0;
  for (const snapshot of snapshots) {
    const row = dailyByIndex.get(snapshot.sessionIndex);
    if (row === undefined) {
      throw new ResultsPrepareError(
        'DAILY_RECONCILIATION_MISSING',
        `the session ${snapshot.sessionIndex} has no accepted daily row`,
      );
    }
    if (row['sessionDate'] !== snapshot.date) throw new ResultsPrepareError('DAILY_RECONCILIATION_DATE_MISMATCH', 'daily and journal dates differ');
    const columns: Array<[string, number | null, number | null]> = [
      ['navFen', snapshot.navFen, asInteger(row['navFen'])],
      ['heldValueFen', snapshot.heldValueFen, asInteger(row['heldValueFen'])],
      ['heldCoreFen', snapshot.coreValueFen, asInteger(row['heldCoreFen'])],
      ['heldTacticalFen', snapshot.tacticalValueFen, asInteger(row['heldTacticalFen'])],
      ['availableCashFen', snapshot.availableCashFen, asInteger(row['availableCashFen'])],
      ['reservedCashFen', snapshot.reservedCashFen, asInteger(row['reservedCashFen'])],
      ['pendingCashFen', snapshot.pendingCashFen, asInteger(row['pendingCashFen'])],
      ['receivablesFen', snapshot.receivablesFen, asInteger(row['receivablesFen'])],
    ];
    for (const [name, projectedValue, acceptedValue] of columns) {
      if (projectedValue === null || acceptedValue === null) {
        throw new ResultsPrepareError(
          'DAILY_RECONCILIATION_VALUE_MISSING',
          `the session ${snapshot.sessionIndex} cannot reconcile the column ${name}`,
        );
      }
      if (projectedValue !== acceptedValue) {
        throw new ResultsPrepareError(
          'DAILY_RECONCILIATION_MISMATCH',
          `the session ${snapshot.sessionIndex} projects the ${name} ${projectedValue} instead of ${acceptedValue}`,
        );
      }
    }
    reconciled += 1;
  }
  return reconciled;
}

export { replayJournal, JOURNAL_EVENT_KINDS_FOR_TESTS };

/** The event kinds this module understands, for the negative controls. */
const JOURNAL_EVENT_KINDS_FOR_TESTS = KNOWN_EVENT_KINDS;

/** The input of the preparation. */
export interface PrepareInput {
  identity: PrepareIdentity;
  /** The verified sources, keyed by their source id. */
  sources: Map<string, VerifiedSource>;
}

/** The pinned source descriptor of the catalog. */
const sourceDescriptorOf = (source: VerifiedSource) => ({
  sourceId: source.pinned.sourceId,
  receiptPath: source.pinned.receiptPath,
  receiptSha256: source.pinned.receiptSha256,
  sealedRoot: source.pinned.sealedRoot,
  manifestSha256: source.pinned.manifestSha256,
  sumsSha256: source.pinned.sumsSha256,
  qualification: source.pinned.qualification,
});

/** One accepted provider label of the eight conditional symbols. */
interface ProviderLabel {
  name: string;
  observedAt: string | null;
  sourceId: string;
  path: string;
  pointer: string;
}

/**
 * The accepted Chinese labels of the eight conditional symbols.
 *
 * The label is used ONLY for the exact provider symbol of the same spelling. A symbol
 * without a matching provider row keeps an unknown name.
 */
function readProviderLabels(source: VerifiedSource): Map<string, ProviderLabel> {
  const labels = new Map<string, ProviderLabel>();
  const document = readJsonPayload<Record<string, unknown>>(source, 'data/capture/qualification.json');
  const facts = document.value['factsByRequest'];
  if (!isRecord(facts)) return labels;
  for (const [requestId, fact] of Object.entries(facts)) {
    if (!requestId.startsWith('BASIC-')) continue;
    const symbol = requestId.slice('BASIC-'.length);
    if (!SYMBOL_PATTERN.test(symbol)) continue;
    if (!isRecord(fact)) continue;
    const fields = asArray(fact['fields']).filter((value): value is string => typeof value === 'string');
    const rows = asArray(fact['rows']);
    const first = rows[0];
    if (!isRecord(first)) continue;
    const values = asArray(first['values']);
    const codeIndex = fields.indexOf('code');
    const nameIndex = fields.indexOf('code_name');
    if (codeIndex === -1 || nameIndex === -1) continue;
    const code = asString(values[codeIndex]);
    const name = asString(values[nameIndex]);
    if (code === null || name === null) continue;
    if (code !== symbol) continue;
    const sourceRefs = isRecord(first['sourceRefs']) ? first['sourceRefs'] : {};
    labels.set(symbol, {
      name,
      observedAt: asString(sourceRefs['observedAt']),
      sourceId: source.pinned.sourceId,
      path: 'data/capture/qualification.json',
      pointer: `/factsByRequest/${requestId}/rows/0/values/${nameIndex}`,
    });
  }
  return labels;
}

/** The pinned digests of every consumed payload, keyed by source and path. */
const pinnedDigests = (sources: Map<string, VerifiedSource>): Map<string, string> => {
  const digests = new Map<string, string>();
  for (const source of sources.values()) {
    for (const payload of source.pinned.consumedPayloads) {
      digests.set(`${source.pinned.sourceId}:${payload.path}`, payload.sha256);
    }
  }
  return digests;
};

/** The deterministic id of one evidence location. */
/**
 * The evidence of one case.
 *
 * Every entry names a REAL location: an RFC6901 pointer inside a JSON payload, or the zero
 * based physical record index of a JSONL payload together with a record local pointer. The
 * evidence of a case never exposes a record of another case, an arm or a date.
 */
class CaseEvidence {
  private readonly entries = new Map<string, ResultsEvidence>();

  constructor(private readonly digests: Map<string, string>) {}

  /** Register one location and return its evidence id. */
  add(input: {
    sourceId: string;
    path: string;
    pointer: string;
    recordIndex?: number | null;
    role: string;
    classification?: ResultsClassification;
    observedAt?: string | null;
    note?: string;
  }): string {
    const recordIndex = input.recordIndex ?? null;
    const coordinate = JSON.stringify([input.sourceId, input.path, recordIndex, input.pointer]);
    const existing = this.entries.get(coordinate);
    if (existing !== undefined) return existing.id;
    // The ID is a case-local dictionary key, not a checksum. Full source and file SHA256
    // remain mandatory evidence fields, and the complete packet is independently pinned.
    const id = 'e-' + this.entries.size.toString(36);
    const digest = this.digests.get(`${input.sourceId}:${input.path}`);
    if (digest === undefined) {
      throw new ResultsPrepareError(
        'EVIDENCE_SOURCE_NOT_CONSUMED',
        `the evidence location ${input.sourceId}/${input.path} is not part of the pinned consumption set`,
      );
    }
    this.entries.set(coordinate, {
      id,
      sourceId: input.sourceId,
      path: input.path,
      fileSha256: digest,
      pointer: input.pointer,
      classification: input.classification ?? 'SOURCE_FACT',
      observedAt: input.observedAt ?? null,
      availableAt: null,
      role: input.role,
      note: input.note ?? '',
      format: recordIndex === null ? 'JSON' : 'JSONL',
      recordIndex,
    });
    return id;
  }

  /** Every registered evidence entry of the case. */
  list(): ResultsEvidence[] {
    return [...this.entries.values()].sort((left, right) => left.id.localeCompare(right.id));
  }
}

/** The accepted metric of one arm, when the source has it, and an explicit gap otherwise. */
const summaryMetrics = (
  rows: Array<{ key: string; label: string; value: ResultsExact; unit: ResultsMetric['unit']; note?: string }>,
  sourceRefs: string[],
  unknownNote: string,
): ResultsMetric[] =>
  rows.map((row) =>
    metric(
      row.key,
      row.label,
      row.value,
      row.unit,
      row.value === null ? 'UNKNOWN' : 'SEALED',
      row.value === null ? 'UNKNOWN' : 'SOURCE_FACT',
      row.value === null ? [] : sourceRefs,
      row.value === null ? unknownNote : (row.note ?? ''),
    ),
  );

/** The ten summary metrics every arm carries, with an explicit absence of evidence. */
const SUMMARY_KEYS = [
  { key: 'initial_nav_fen', label: '初始NAV(分)', unit: 'FEN' },
  { key: 'final_nav_fen', label: '期末NAV(分)', unit: 'FEN' },
  { key: 'net_pnl_fen', label: '净损益(分)', unit: 'FEN' },
  { key: 'fees_fen', label: '交易费用(分)', unit: 'FEN' },
  { key: 'max_drawdown_percent', label: '最大回撤(%)', unit: 'PERCENT' },
  { key: 'longest_completed_underwater_sessions', label: '最长已完成水下(session)', unit: 'COUNT' },
  { key: 'current_unfinished_underwater_lower_bound', label: '当前未完成水下下界(session)', unit: 'COUNT' },
  { key: 'fill_count', label: '成交笔数', unit: 'COUNT' },
  { key: 'order_count', label: '委托笔数', unit: 'COUNT' },
  { key: 'chain_count', label: '链数量', unit: 'COUNT' },
] as const;

/** One conditional arm of a conditional profile. */
interface ConditionalArmSpec {
  armId: string;
  sourceArmId: string;
  label: string;
  fixturePath: string;
  journalPath: string;
  finalStatePath: string;
  metrics: Record<string, unknown>;
  /** The RFC6901 prefix of the metrics of this arm inside the accepted report. */
  metricsPointer: string;
  isGrid: boolean;
}

/** One conditional arm of a conditional profile. */
interface ConditionalArmInput {
  source: VerifiedSource;
  armId: string;
  sourceArmId: string;
  label: string;
  fixturePath: string;
  journalPath: string;
  finalStatePath: string;
  metrics: Record<string, unknown>;
  /** The RFC6901 prefix of the metrics of this arm inside the accepted report. */
  metricsPointer: string;
  labels: Map<string, ProviderLabel>;
  evidence: CaseEvidence;
  isGrid: boolean;
}

/** Build one conditional arm from the accepted report, fixture, journal and final state. */
function buildConditionalArm(input: ConditionalArmInput): ResultsArmData {
  const { source, metrics } = input;
  const sourceId = source.pinned.sourceId;
  const fixture = readJsonPayload<Record<string, unknown>>(source, input.fixturePath).value;
  const journal = readJsonPayload<Record<string, unknown>>(source, input.journalPath).value;
  const finalState = readJsonPayload<Record<string, unknown>>(source, input.finalStatePath).value;
  const daily = asArray(metrics['daily']).filter(isRecord);
  const events = asArray(journal['events']).filter(isRecord) as unknown as JournalEvent[];
  const replay = replayJournal(events, finalState, daily);
  const evidence = input.evidence;

  const dailyByIndex = new Map<number, Record<string, unknown>>();
  for (const row of daily) {
    const index = asInteger(row['sessionIndex']);
    if (index !== null) dailyByIndex.set(index, row);
  }
  const dateOfIndex = (index: number | null): string | null => {
    if (index === null) return null;
    const row = dailyByIndex.get(index);
    return row === undefined ? null : asString(row['sessionDate']);
  };
  const sessionCloseEventIndex = new Map<number, number>();
  events.forEach((event, index) => {
    if (event.kind === 'SESSION_CLOSED') sessionCloseEventIndex.set(event.sessionIndex, index);
  });

  const initialCashFen = asInteger(metrics['initialCashFen']);
  let peak = initialCashFen ?? Number.NEGATIVE_INFINITY;
  const curve: ResultsCurvePoint[] = [];
  daily.forEach((row, index) => {
    const navFen = asInteger(row['navFen']);
    if (navFen === null) return;
    if (navFen > peak) peak = navFen;
    const drawdownPct = peak > 0 ? ((peak - navFen) / peak) * 100 : null;
    const rowRefs = [
      evidence.add({
        sourceId,
        path: 'report.json',
        pointer: `${input.metricsPointer}/daily/${index}`,
        role: 'the accepted daily row of this arm',
      }),
    ];
    curve.push({
      date: asString(row['sessionDate']) ?? '',
      sessionIndex: asInteger(row['sessionIndex']) ?? 0,
      navFen,
      availableCashFen: asInteger(row['availableCashFen']),
      reservedCashFen: asInteger(row['reservedCashFen']),
      pendingCashFen: asInteger(row['pendingCashFen']),
      receivablesFen: asInteger(row['receivablesFen']),
      heldValueFen: asInteger(row['heldValueFen']),
      coreValueFen: asInteger(row['heldCoreFen']),
      tacticalValueFen: asInteger(row['heldTacticalFen']),
      drawdownPct,
      sourceRefs: rowRefs,
      derivations:
        drawdownPct === null
          ? []
          : [{ field: '/drawdownPct', derivationId: 'accepted-nav-drawdown.v1', sourceRefs: [...rowRefs, evidence.add({ sourceId, path: 'report.json', pointer: input.metricsPointer + '/initialCashFen', role: 'the accepted initial NAV anchor' }), evidence.add({ sourceId, path: 'report.json', pointer: input.metricsPointer + '/daily', role: 'the complete accepted NAV prefix calendar' })] }],
    });
  });

  const episodes: ResultsEpisode[] = asArray(metrics['episodes']).filter(isRecord).map((episode, index) => {
    const peakIndex = asInteger(episode['peakIndex']);
    const firstUnderwaterIndex = asInteger(episode['firstUnderwaterIndex']);
    const troughIndex = asInteger(episode['troughIndex']);
    const recoveryIndex = asInteger(episode['recoveryIndex']);
    const episodeRefs = [
      evidence.add({
        sourceId,
        path: 'report.json',
        pointer: `${input.metricsPointer}/episodes/${index}`,
        role: 'the accepted underwater episode',
      }),
    ];
    const calendarRefs = [
      evidence.add({
        sourceId,
        path: 'report.json',
        pointer: `${input.metricsPointer}/daily`,
        role: 'the accepted daily calendar of this arm',
      }),
    ];
    return {
      peakDate: dateOfIndex(peakIndex),
      peakIsAnchor: episode['peakIsAnchor'] === true,
      firstUnderwaterDate: dateOfIndex(firstUnderwaterIndex) ?? '',
      troughDate: dateOfIndex(troughIndex) ?? '',
      recoveryDate: dateOfIndex(recoveryIndex),
      depthPct: null,
      underwaterSessions: asInteger(episode['underwaterSessions']) ?? 0,
      recoveryLagSessions: asInteger(episode['recoveryLagSessions']),
      rightCensored: episode['rightCensored'] === true,
      sourceRefs: episodeRefs,
      derivations: [
        { field: '/peakDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: calendarRefs },
        { field: '/firstUnderwaterDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: calendarRefs },
        { field: '/troughDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: calendarRefs },
        { field: '/recoveryDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: calendarRefs },
      ],
    };
  });

  const riskLabels: ResultsRiskLabel[] = asArray(metrics['nineGrid']).filter(isRecord).map((label, index) => ({
    drawdownLimitPpm: asInteger(label['drawdownLimitPpm']) ?? 0,
    underwaterLimitSessions: asInteger(label['underwaterLimitSessions']) ?? 0,
    label: asString(label['label']) ?? 'UNKNOWN',
    reason: asString(label['reason']) ?? 'UNKNOWN',
    interpretation: 'PASSIVE_LABEL_NOT_ACTIVE_POLICY',
    sourceRefs: [
      evidence.add({
        sourceId,
        path: 'report.json',
        pointer: `${input.metricsPointer}/nineGrid/${index}`,
        role: 'the accepted passive risk label',
      }),
    ],
  }));

  const instruments = buildConditionalInstruments(fixture, input.labels, evidence, sourceId, input.fixturePath);
  const sessions = buildConditionalSessions(replay.snapshots, fixture, evidence, sourceId, input.fixturePath, input.journalPath, sessionCloseEventIndex, events);
  const rows = buildConditionalRows(replay, dailyByIndex, events, evidence, sourceId, input.finalStatePath, input.journalPath);
  const grid = buildConditionalGrid(replay.snapshots, evidence, sourceId, input.journalPath, events);

  const lastDaily = daily.length > 0 ? daily[daily.length - 1]! : {};
  const underwater = isRecord(metrics['underwater']) ? metrics['underwater'] : {};
  const drawdown = isRecord(metrics['drawdown']) ? metrics['drawdown'] : {};
  const reportRef = [
    evidence.add({
      sourceId,
      path: 'report.json',
      pointer: input.metricsPointer,
      role: 'the accepted metrics of this arm',
    }),
  ];
  const summary = summaryMetrics(
    SUMMARY_KEYS.map((entry) => {
      switch (entry.key) {
        case 'initial_nav_fen':
          return { ...entry, value: initialCashFen, note: 'the accepted initial cash of this arm' };
        case 'final_nav_fen':
          return { ...entry, value: asInteger(metrics['finalNavFen']), note: 'the accepted final NAV of this arm' };
        case 'net_pnl_fen':
          return { ...entry, value: asInteger(metrics['netPnlFen']), note: 'the accepted net profit of this arm' };
        case 'fees_fen':
          return { ...entry, value: asInteger(lastDaily['cumulativeTradingFeesFen']), note: 'the accepted cumulative trading fees' };
        case 'max_drawdown_percent':
          return { ...entry, value: asNumber(drawdown['maxDrawdownDisplay']), note: 'the accepted maximum drawdown of this arm' };
        case 'longest_completed_underwater_sessions':
          return { ...entry, value: asInteger(underwater['longestCompletedUnderwaterSessions']), note: 'the accepted longest completed underwater span' };
        case 'current_unfinished_underwater_lower_bound':
          return { ...entry, value: asInteger(underwater['currentUnfinishedLowerBound']), note: 'the accepted unfinished underwater lower bound' };
        case 'fill_count':
          return { ...entry, value: replay.verification.fills, note: 'the count of the accepted projected fills' };
        case 'order_count':
          return { ...entry, value: replay.verification.orders, note: 'the count of the accepted projected orders' };
        default:
          return { ...entry, value: replay.verification.chains, note: 'the count of the accepted projected chains' };
      }
    }),
    reportRef,
    'this arm has no accepted evidence for this metric',
  );

  const summaryPointers: Record<string, string> = { initial_nav_fen: '/initialCashFen', final_nav_fen: '/finalNavFen', net_pnl_fen: '/netPnlFen', fees_fen: `/daily/${daily.length - 1}/cumulativeTradingFeesFen`, max_drawdown_percent: '/drawdown/maxDrawdownDisplay', longest_completed_underwater_sessions: '/underwater/longestCompletedUnderwaterSessions', current_unfinished_underwater_lower_bound: '/underwater/currentUnfinishedLowerBound' };
  for (const m of summary) {
    if (m.value === null) continue;
    const field = summaryPointers[m.key];
    if (field !== undefined) m.sourceRefs = [evidence.add({ sourceId, path: 'report.json', pointer: input.metricsPointer + field, role: 'the exact accepted summary field of this arm' })];
    else { const collection = m.key === 'fill_count' ? 'fills' : m.key === 'order_count' ? 'orders' : 'chains'; m.sourceRefs = [evidence.add({ sourceId, path: input.finalStatePath, pointer: '/' + collection, role: 'the accepted collection being counted' })]; m.status = 'DERIVED_VISUALISATION'; m.classification = 'DERIVED'; m.derivationId = 'accepted-field-sum.v1'; }
  }
  const gaps: ResultsGap[] = [];
  if (!input.isGrid) {
    gaps.push({
      id: 'grid-not-applicable',
      axis: 'grid',
      message: '该arm不使用网格，层占用不适用；不得伪造网格',
      status: 'NOT_APPLICABLE',
      count: null,
      denominator: null,
      sourceRefs: reportRef,
    });
  }
  gaps.push({
    id: 'episode-depth-percent-unavailable',
    axis: 'episode',
    message: '接受的水下episode行没有深度百分比；没有已注册派生可产生该字段，因此保持缺证',
    status: 'UNKNOWN',
    count: episodes.length,
    denominator: episodes.length,
    sourceRefs: reportRef,
  });

  return {
    armId: input.armId,
    summary,
    curve,
    episodes,
    riskLabels,
    instruments,
    sessions,
    rows,
    grid,
    gaps,
  };
}

/** The instruments of one conditional arm. */
function buildConditionalInstruments(
  fixture: Record<string, unknown>,
  labels: Map<string, ProviderLabel>,
  evidence: CaseEvidence,
  sourceId: string,
  fixturePath: string,
): ResultsInstrument[] {
  const sessions = asArray(fixture['sessions']).filter(isRecord);
  const bySymbol = new Map<string, ResultsPricePoint[]>();
  sessions.forEach((session, sessionIndex) => {
    const date = asString(session['sessionDate']);
    if (date === null) return;
    asArray(session['symbolFacts']).filter(isRecord).forEach((fact, factIndex) => {
      const symbol = asSymbol(fact['symbol']);
      if (symbol === null) return;
      const points = bySymbol.get(symbol) ?? [];
      points.push({
        date,
        rawCloseFen: asInteger(fact['rawCloseFen']),
        qfqClose: asNumber(fact['qfqCloseFen']) === null ? null : asNumber(fact['qfqCloseFen'])! / 100,
        stale: asBoolean(fact['isSuspended']),
        sourceRefs: [
          evidence.add({
            sourceId,
            path: fixturePath,
            pointer: `/sessions/${sessionIndex}/symbolFacts/${factIndex}`,
            role: 'the accepted symbol fact of this session',
          }),
        ],
        derivations: [],
      });
      bySymbol.set(symbol, points);
    });
  });
  return [...bySymbol.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([symbol, prices]) => {
      const label = labels.get(symbol);
      const labelRefs: string[] = [];
      if (label !== undefined) {
        labelRefs.push(
          evidence.add({
            sourceId: label.sourceId,
            path: label.path,
            pointer: label.pointer,
            role: 'the accepted provider label of this symbol',
            observedAt: label.observedAt,
            classification: 'SOURCE_FACT',
          }),
        );
      }
      return {
        symbol,
        name: label?.name ?? null,
        groupId: null,
        nameObservedAt: label?.observedAt ?? null,
        nameQualification: label === undefined ? 'NOT_IN_INPUT' : 'CURRENT_PROVIDER_LABEL',
        prices,
        sourceRefs: labelRefs,
        derivations: [],
      };
    });
}

/** The sessions of one conditional arm. */
function buildConditionalSessions(
  snapshots: SessionSnapshot[],
  fixture: Record<string, unknown>,
  evidence: CaseEvidence,
  sourceId: string,
  fixturePath: string,
  journalPath: string,
  sessionCloseEventIndex: Map<number, number>,
  events: JournalEvent[],
): ResultsSession[] {
  const fixtureSessions = new Map<number, Record<string, unknown>>();
  asArray(fixture['sessions']).filter(isRecord).forEach((session, index) => {
    const sessionIndex = asInteger(session['sessionIndex']);
    if (sessionIndex !== null) fixtureSessions.set(sessionIndex, { session, index });
  });
  return snapshots.map((snapshot) => {
    const located = fixtureSessions.get(snapshot.sessionIndex);
    const fixtureSession: Record<string, unknown> = (located?.session as Record<string, unknown> | undefined) ?? {};
    const fixtureIndex = located?.index ?? 0;
    const sessionFact = isRecord(fixtureSession['sessionFact']) ? (fixtureSession['sessionFact'] as Record<string, unknown>) : {};
    const breadth20Ppm = asNumber(sessionFact['breadth20Ppm']);
    const breadth60Ppm = asNumber(sessionFact['breadth60Ppm']);
    const selected = asArray(sessionFact['selectedSymbols'])
      .map((value) => asSymbol(value))
      .filter((value): value is string => value !== null);
    const factRefs = [
      evidence.add({
        sourceId,
        path: fixturePath,
        pointer: `/sessions/${fixtureIndex}/sessionFact`,
        role: 'the accepted session fact of this session',
      }),
    ];
    const closeIndex = sessionCloseEventIndex.get(snapshot.sessionIndex);
    const closeRefs =
      closeIndex === undefined
        ? []
        : [
            evidence.add({
              sourceId,
              path: journalPath,
              pointer: `/events/${closeIndex}`,
              role: 'the accepted session close of this session',
            }),
          ];
    const signal: ResultsSignal = {
      regime: asString(sessionFact['regime']) ?? 'UNKNOWN',
      breadth20: breadth20Ppm === null ? null : breadth20Ppm / 1_000_000,
      breadth60: breadth60Ppm === null ? null : breadth60Ppm / 1_000_000,
      targetExposure: null,
      heldSymbols: [],
      selectedSymbols: selected,
      groupRanks: [],
      stockRanks: [],
      sourceRefs: factRefs,
      derivations: [],
    };
    const targets: ResultsTarget[] = asArray(sessionFact['symbolWeights']).filter(isRecord).map((weight, weightIndex) => ({
      symbol: asSymbol(weight['symbol']) ?? '',
      weight: (asNumber(weight['weightPpm']) ?? 0) / 1_000_000,
      currentQty: null,
      targetQty: null,
      deltaQty: null,
      reason: null,
      sourceRefs: [
        evidence.add({
          sourceId,
          path: fixturePath,
          pointer: `/sessions/${fixtureIndex}/sessionFact/symbolWeights/${weightIndex}`,
          role: 'the accepted symbol weight of this session',
        }),
      ],
      derivations: [],
    }));
    return {
      date: snapshot.date,
      sessionIndex: snapshot.sessionIndex,
      holdings: snapshot.holdings.map(holding => {
        const lots = new Set(snapshot.lots.filter(l => l.symbol === holding.symbol).map(l => l.lotId));
        const refs = acceptedStateWitnesses(events, closeIndex ?? -1, { lots, chains: new Set(), reservations: new Set() }).map(pointer => evidence.add({ sourceId, path: journalPath, pointer, role: 'complete latest holding snapshots and subsequent as-of deltas plus the accepted close/mark' }));
        return { ...holding, sourceRefs: refs, derivations: holding.derivations.map(d => ({ ...d, sourceRefs: refs })) };
      }),
      signal,
      targets,
      sourceRefs: [...factRefs, ...closeRefs],
      derivations: [],
    };
  });
}

/** The audit rows of one conditional arm. */
function buildConditionalRows(
  replay: { state: ProjectedState; verification: JournalVerification },
  dailyByIndex: Map<number, Record<string, unknown>>,
  events: JournalEvent[],
  evidence: CaseEvidence,
  sourceId: string,
  finalStatePath: string,
  journalPath: string,
): ResultsAuditRow[] {
  const rows: ResultsAuditRow[] = [];
  const dateOf = (index: number | null): string | null => {
    if (index === null) return null;
    const row = dailyByIndex.get(index);
    return row === undefined ? null : asString(row['sessionDate']);
  };
  const finalStateRows = new Map<string, number>();
  const indexRows = (collection: string, rowsOfCollection: Array<Record<string, unknown>>, idKey: string): void => {
    rowsOfCollection.forEach((row, index) => {
      const id = row[idKey];
      if (typeof id === 'string') finalStateRows.set(`${collection}:${id}`, index);
    });
  };
  indexRows('orders', [...replay.state.orders.values()], 'orderId');
  indexRows('reservations', [...replay.state.reservations.values()], 'reservationId');
  indexRows('attemptResolutions', [...replay.state.attemptResolutions.values()], 'resolutionId');
  indexRows('fills', [...replay.state.fills.values()], 'fillId');
  indexRows('chains', [...replay.state.chains.values()], 'chainId');
  indexRows('appliedActions', [...replay.state.appliedActions.values()], 'actionId');
  const refOf = (collection: string, id: string): string[] => {
    const index = finalStateRows.get(`${collection}:${id}`);
    if (index === undefined) return [];
    return [
      evidence.add({
        sourceId,
        path: finalStatePath,
        pointer: `/${collection}/${index}`,
        role: `the accepted ${collection} row`,
      }),
    ];
  };

  for (const order of replay.state.orders.values()) {
    const orderId = String(order['orderId']);
    rows.push({
      rowId: orderId,
      kind: 'orders',
      sequence: null,
      date: dateOf(asInteger(order['createdSessionIndex'])),
      symbol: asSymbol(order['symbol']),
      state: asString(order['state']),
      chainId: asString(order['chainId']),
      parentIds: [],
      fields: {
        side: asString(order['side']),
        sleeve: asString(order['sleeve']),
        orderType: asString(order['orderType']),
        reason: asString(order['reason']),
        requestedQty: asInteger(order['requestedQty']),
        filledQty: asInteger(order['filledQty']),
        remainingQty: asInteger(order['remainingQty']),
        limitPriceFen: asInteger(order['limitPriceFen']),
        generation: asInteger(order['generation']),
        createdSessionIndex: asInteger(order['createdSessionIndex']),
        earliestSessionIndex: asInteger(order['earliestSessionIndex']),
      },
      units: { requestedQty: 'SHARES', filledQty: 'SHARES', remainingQty: 'SHARES', limitPriceFen: 'FEN' },
      sourceRefs: refOf('orders', orderId),
      derivations: [],
    });
  }
  for (const resolution of replay.state.attemptResolutions.values()) {
    const resolutionId = String(resolution['resolutionId']);
    const orderId = asString(resolution['orderId']);
    const order = orderId === null ? undefined : replay.state.orders.get(orderId);
    rows.push({
      rowId: resolutionId,
      kind: 'attempts',
      sequence: null,
      date: dateOf(asInteger(resolution['sessionIndex'])),
      symbol: asSymbol(order?.['symbol']),
      state: asString(resolution['kind']),
      chainId: asString(order?.['chainId']),
      parentIds: orderId === null ? [] : [orderId],
      fields: {
        orderId,
        attemptNo: asInteger(resolution['attemptNo']),
        proposedQty: asInteger(resolution['proposedQty']),
        rawOpenFen: asInteger(resolution['rawOpenFen']),
        maxFillQty: asInteger(resolution['maxFillQty']),
        reasonCode: asString(resolution['reasonCode']),
        fillId: asString(resolution['fillId']),
      },
      units: { proposedQty: 'SHARES', rawOpenFen: 'FEN', maxFillQty: 'SHARES' },
      sourceRefs: refOf('attemptResolutions', resolutionId),
      derivations: [],
    });
  }
  for (const fill of replay.state.fills.values()) {
    const fillId = String(fill['fillId']);
    const orderId = asString(fill['orderId']);
    const order = orderId === null ? undefined : replay.state.orders.get(orderId);
    const resolution = [...replay.state.attemptResolutions.values()].find(
      (row) => asString(row['fillId']) === fillId,
    );
    const sessionIndex = resolution === undefined ? null : asInteger(resolution['sessionIndex']);
    rows.push({
      rowId: fillId,
      kind: 'fills',
      sequence: null,
      date: dateOf(sessionIndex),
      symbol: asSymbol(fill['symbol']),
      state: null,
      chainId: asString(order?.['chainId']),
      parentIds: orderId === null ? [] : [orderId],
      fields: {
        orderId,
        side: asString(fill['side']),
        sleeve: asString(fill['sleeve']),
        qty: asInteger(fill['qty']),
        rawOpenFen: asInteger(fill['rawOpenFen']),
        rawNotionalFen: asInteger(fill['rawNotionalFen']),
        costBps: asNumber(fill['costBps']),
        costFen: asInteger(fill['costFen']),
        cashDeltaFen: asInteger(fill['cashDeltaFen']),
      },
      units: { qty: 'SHARES', rawOpenFen: 'FEN', rawNotionalFen: 'FEN', costFen: 'FEN', cashDeltaFen: 'FEN' },
      sourceRefs: refOf('fills', fillId),
      derivations: [],
    });
  }
  for (const chain of replay.state.chains.values()) {
    const chainId = String(chain['chainId']);
    const parentChainId = asString(chain['parentChainId']);
    rows.push({
      rowId: chainId,
      kind: 'chains',
      sequence: null,
      date: null,
      symbol: asSymbol(chain['symbol']),
      state: asString(chain['state']),
      chainId,
      parentIds: parentChainId === null ? [] : [parentChainId],
      fields: {
        kind: asString(chain['kind']),
        parentChainId,
        owningChainId: asString(chain['owningChainId']),
        generation: asInteger(chain['generation']),
        sleeve: asString(chain['sleeve']),
        gridLevel: asInteger(chain['gridLevel']),
        anchorRawFen: asInteger(chain['anchorRawFen']),
        executionRealizedPnlFen: asInteger(chain['executionRealizedPnlFen']),
        ownedRealizedPnlFen: asInteger(chain['ownedRealizedPnlFen']),
        memberLotCount: asArray(chain['memberLotIds']).length,
      },
      units: { anchorRawFen: 'FEN', executionRealizedPnlFen: 'FEN', ownedRealizedPnlFen: 'FEN' },
      sourceRefs: refOf('chains', chainId),
      derivations: [],
    });
  }
  for (const reservation of replay.state.reservations.values()) {
    const reservationId = String(reservation['reservationId']);
    const orderId = asString(reservation['orderId']);
    const order = orderId === null ? undefined : replay.state.orders.get(orderId);
    rows.push({
      rowId: reservationId,
      kind: 'reservations',
      sequence: null,
      date: dateOf(asInteger(order?.['createdSessionIndex'])),
      symbol: asSymbol(order?.['symbol']),
      state: asString(reservation['state']),
      chainId: asString(order?.['chainId']),
      parentIds: orderId === null ? [] : [orderId],
      fields: {
        orderId,
        initialAmountFen: asInteger(reservation['initialAmountFen']),
        remainingAmountFen: asInteger(reservation['remainingAmountFen']),
      },
      units: { initialAmountFen: 'FEN', remainingAmountFen: 'FEN' },
      sourceRefs: refOf('reservations', reservationId),
      derivations: [],
    });
  }
  for (const action of replay.state.appliedActions.values()) {
    const actionId = String(action['actionId']);
    const actionEventIndex = events.findIndex(e => e.kind === 'COMPANY_ACTION_APPLIED' && e.payload['actionId'] === actionId);
    const actionPayload = actionEventIndex < 0 ? {} : events[actionEventIndex]!.payload;
    const receivable = [...replay.state.receivables.values()].find(r => r['actionId'] === actionId);
    rows.push({
      rowId: actionId,
      kind: 'actions',
      sequence: null,
      date: dateOf(asInteger(action['effectiveSessionIndex'])),
      symbol: asSymbol(action['symbol']),
      state: asString(action['actionType']),
      chainId: null,
      parentIds: [],
      fields: {
        actionType: asString(action['actionType']),
        effectiveSessionIndex: asInteger(action['effectiveSessionIndex']),
        factSha256: asString(action['factSha256']),
        dividendPerShareFen: asInteger(actionPayload['dividendPerShareFen']),
        shareFactorNumerator: asInteger(actionPayload['shareFactorNumerator']),
        shareFactorDenominator: asInteger(actionPayload['shareFactorDenominator']),
        grossCashFen: asInteger(receivable?.['grossFen']),
        taxFen: asInteger(receivable?.['taxFen']),
        netCashFen: asInteger(receivable?.['netFen']),
        receivableState: asString(receivable?.['state']),
      },
      units: { effectiveSessionIndex: 'COUNT', dividendPerShareFen: 'FEN', shareFactorNumerator: 'COUNT', shareFactorDenominator: 'COUNT', grossCashFen: 'FEN', taxFen: 'FEN', netCashFen: 'FEN' },
      sourceRefs: [...refOf('appliedActions', actionId), ...(actionEventIndex < 0 ? [] : [evidence.add({ sourceId, path: journalPath, pointer: `/events/${actionEventIndex}`, role: 'the accepted recorded action and receivable amounts' })])],
      derivations: [],
    });
  }
  events.forEach((event, index) => {
    const payload = event.payload;
    const reservation = isRecord(payload['reservation']) ? payload['reservation'] : isRecord(payload['reservationAfter']) ? payload['reservationAfter'] : undefined;
    const explicitOrder = isRecord(payload['order']) ? payload['order'] : isRecord(payload['orderAfter']) ? payload['orderAfter'] : undefined;
    const orderId = asString(explicitOrder?.['orderId']) ?? asString(payload['orderId']) ?? asString(reservation?.['orderId']);
    const order = explicitOrder ?? (orderId === null ? undefined : replay.state.orders.get(orderId));
    const chain = isRecord(payload['chain']) ? payload['chain'] : undefined;
    const chainId = asString(chain?.['chainId']) ?? asString(order?.['chainId']) ?? asString(payload['chainId']);
    const parentChainId = asString(chain?.['parentChainId']) ?? (chainId === null ? null : asString(replay.state.chains.get(chainId)?.['parentChainId']));
    const lotId = asString(payload['lotId']); const lot = lotId === null ? undefined : replay.state.lots.get(lotId);
    const symbol = asSymbol(order?.['symbol']) ?? asSymbol(chain?.['symbol']) ?? asSymbol(payload['symbol']) ?? asSymbol(lot?.['symbol']);
    const fields: ResultsAuditRow['fields'] = { eventKind: event.kind, sessionIndex: event.sessionIndex, orderId, chainId, symbol };
    const units: ResultsAuditRow['units'] = { sessionIndex: 'COUNT' };
    for (const [key, value] of Object.entries(payload)) {
      if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        fields[key] = value;
        if (key.endsWith('Fen')) units[key] = 'FEN';
        else if (key.endsWith('Qty')) units[key] = 'SHARES';
        else if (typeof value === 'number' && /(?:Index|Count|Rank|No)$/.test(key)) units[key] = 'COUNT';
      }
    }
    for (const [container, key] of [['resolution', 'resolutionId'], ['fill', 'fillId'], ['reservation', 'reservationId'], ['reservationAfter', 'reservationId']] as const) { const value = payload[container]; if (isRecord(value)) fields[key] = asString(value[key]); }
    rows.push({ rowId: event.eventId, kind: 'events', sequence: event.sequence, date: event.sessionDate, symbol, state: event.kind, chainId, parentIds: [...new Set([orderId, parentChainId, lotId].filter((id): id is string => id !== null))], fields, units, sourceRefs: [evidence.add({ sourceId, path: journalPath, pointer: `/events/${index}`, role: 'the accepted journal event and its scalar payload' })], derivations: [] });
  });
  return rows;
}

/** Exact as-of state inputs: latest full snapshots subsume old snapshots, never future records. */
export function acceptedStateWitnesses(events: JournalEvent[], closeIndex: number, requested: { lots: ReadonlySet<string>; chains: ReadonlySet<string>; reservations: ReadonlySet<string> }): string[] {
  if (!Number.isSafeInteger(closeIndex) || closeIndex < 0 || closeIndex >= events.length || events[closeIndex]!.kind !== 'SESSION_CLOSED') throw new ResultsPrepareError('STATE_WITNESS_CLOSE_INVALID', 'a concrete accepted close event is required');
  const rows = new Map<string, { base: string | null; deltas: string[] }>();
  for (const [kind, ids] of [['lots', requested.lots], ['chains', requested.chains], ['reservations', requested.reservations]] as const) for (const id of ids) rows.set(kind + ':' + id, { base: null, deltas: [] });
  const full = (kind: string, key: string, value: unknown, pointer: string): void => {
    if (!isRecord(value) || typeof value[key] !== 'string') return; const row = rows.get(kind + ':' + value[key]); if (row !== undefined) { row.base = pointer; row.deltas = []; }
  };
  const delta = (kind: string, id: unknown, pointer: string): void => { if (typeof id !== 'string') return; const row = rows.get(kind + ':' + id); if (row !== undefined) row.deltas.push(pointer); };
  let mark: string | null = null;
  for (let i = 0; i <= closeIndex; i++) {
    const e = events[i]!; const p = e.payload; const base = `/events/${i}`;
    for (const [kind, key] of [['lots', 'lotId'], ['chains', 'chainId'], ['reservations', 'reservationId']] as const) {
      if (e.kind === 'ENGINE_INITIALIZED') asArray(p[kind]).forEach((r, j) => full(kind, key, r, `${base}/payload/${kind}/${j}`));
      const after = kind === 'lots' ? 'lotsAfter' : kind === 'chains' ? 'chainsAfter' : null;
      if (after !== null) asArray(p[after]).forEach((r, j) => full(kind, key, r, `${base}/payload/${after}/${j}`));
    }
    full('chains', 'chainId', p['chain'], base + '/payload/chain'); full('chains', 'chainId', p['chainAfter'], base + '/payload/chainAfter'); full('chains', 'chainId', p['executionChainAfter'], base + '/payload/executionChainAfter');
    full('reservations', 'reservationId', p['reservation'], base + '/payload/reservation'); full('reservations', 'reservationId', p['reservationAfter'], base + '/payload/reservationAfter');
    if (e.kind === 'LOT_SETTLED') delta('lots', p['lotId'], base + '/payload');
    if (e.kind === 'COMPANY_ACTION_APPLIED') asArray(p['lotTransforms']).filter(isRecord).forEach((t, j) => delta('lots', t['lotId'], `${base}/payload/lotTransforms/${j}`));
    if (e.kind === 'CHAIN_STATE_CHANGED') delta('chains', p['chainId'], base + '/payload');
    if (e.kind === 'ORDER_TERMINATED') delta('reservations', p['reservationId'], base + '/payload');
    if (e.kind === 'MARKET_FACTS_BOUND' && e.sessionIndex === events[closeIndex]!.sessionIndex) mark = base;
  }
  const refs = new Set<string>([`/events/${closeIndex}`]); if (mark !== null) refs.add(mark);
  for (const row of rows.values()) { if (row.base === null) throw new ResultsPrepareError('STATE_WITNESS_MISSING', 'an as-of entity has no complete source snapshot'); refs.add(row.base); row.deltas.forEach(p => refs.add(p)); }
  return [...refs];
}

/** The grid layer occupancy points of one conditional arm. */
function buildConditionalGrid(
  snapshots: SessionSnapshot[],
  evidence: CaseEvidence,
  sourceId: string,
  journalPath: string,
  events: JournalEvent[],
): ResultsGridPoint[] {
  const points: ResultsGridPoint[] = [];
  for (const snapshot of snapshots) {
    const lotsByChain = new Map<string, { qty: number; basisFen: number }>();
    for (const lot of snapshot.lots) {
      if (lot.owningChainId === null) continue;
      const row = lotsByChain.get(lot.owningChainId) ?? { qty: 0, basisFen: 0 };
      row.qty += lot.qty;
      row.basisFen += lot.basisFen;
      lotsByChain.set(lot.owningChainId, row);
    }
    const reservationsByChain = new Map<string, number>();
    for (const reservation of snapshot.reservations) {
      if (reservation.chainId === null) continue;
      if (reservation.state !== 'ACTIVE') continue;
      reservationsByChain.set(
        reservation.chainId,
        (reservationsByChain.get(reservation.chainId) ?? 0) + reservation.amountFen,
      );
    }
    for (const chain of snapshot.chains) {
      if (chain.gridLevel === null) continue;
      const owned = lotsByChain.get(chain.chainId);
      const reservationFen = reservationsByChain.get(chain.chainId) ?? 0;
      if ((owned?.qty ?? 0) === 0 && reservationFen === 0) continue;
      const ownedQty = owned?.qty ?? 0;
      const basisFen = owned?.basisFen ?? 0;
      const mark = snapshot.marks.get(chain.symbol);
      const ownedMarketValueFen = mark === undefined ? null : ownedQty * mark;
      const unrealizedGrossPnlFen = ownedMarketValueFen === null ? null : ownedMarketValueFen - basisFen;
      const closeIndex = events.findIndex(e => e.kind === 'SESSION_CLOSED' && e.sessionIndex === snapshot.sessionIndex);
      if (closeIndex < 0) throw new ResultsPrepareError('GRID_CLOSE_MISSING', 'grid point has no accepted session close');
      const lotIds = new Set(snapshot.lots.filter(l => l.owningChainId === chain.chainId).map(l => l.lotId));
      const reservationIds = new Set(snapshot.reservations.filter(r => r.chainId === chain.chainId).map(r => r.reservationId));
      const chainRefs = acceptedStateWitnesses(events, closeIndex, { lots: lotIds, chains: new Set([chain.chainId]), reservations: reservationIds }).map(pointer => evidence.add({ sourceId, path: journalPath, pointer, role: 'complete latest chain/lot/reservation snapshots and subsequent as-of deltas plus close/mark' }));
      points.push({
        date: snapshot.date,
        symbol: chain.symbol,
        level: chain.gridLevel,
        chainId: chain.chainId,
        parentChainId: chain.parentChainId,
        anchorPriceFen: chain.anchorFen,
        ownedQty,
        ownedMarketValueFen,
        availableBuyReservationFen: reservationFen,
        realizedGrossPnlFen: chain.realizedFen,
        unrealizedGrossPnlFen,
        state: chain.state,
        sourceRefs: chainRefs,
        derivations: [
          { field: '/ownedQty', derivationId: 'accepted-field-sum.v1', sourceRefs: chainRefs },
          { field: '/ownedMarketValueFen', derivationId: 'accepted-field-sum.v1', sourceRefs: chainRefs },
          { field: '/availableBuyReservationFen', derivationId: 'accepted-field-sum.v1', sourceRefs: chainRefs },
          { field: '/unrealizedGrossPnlFen', derivationId: 'accepted-lot-mark-minus-basis.v1', sourceRefs: chainRefs },
        ],
      });
    }
  }
  void journalPath;
  return points;
}

/** The mapping of one accepted signal object. */
function mapSignal(signal: Record<string, unknown>, heldSymbols: string[], sourceRefs: string[]): ResultsSignal {
  const groupRanks: ResultsRank[] = asArray(signal['groupRanks']).filter(isRecord).map((rank) => ({
    id: asString(rank['groupId']) ?? '',
    groupId: asString(rank['groupId']),
    score: asNumber(rank['score']),
    baseScore: asNumber(rank['baseScore']),
    overheatAdjustment: asNumber(rank['overheatAdjustment']),
    eligible: asBoolean(rank['eligible']),
    sourceRefs,
  }));
  const stockRanks: ResultsRank[] = asArray(signal['stockRanks']).filter(isRecord).map((rank) => ({
    id: asString(rank['symbol']) ?? '',
    groupId: asString(rank['groupId']),
    score: asNumber(rank['score']),
    baseScore: asNumber(rank['baseScore']),
    overheatAdjustment: asNumber(rank['overheatAdjustment']),
    eligible: asBoolean(rank['eligible']),
    sourceRefs,
  }));
  return {
    regime: asString(signal['regime']) ?? 'UNKNOWN',
    breadth20: asNumber(signal['breadth20']),
    breadth60: asNumber(signal['breadth60']),
    targetExposure: asNumber(signal['targetExposure']),
    heldSymbols,
    selectedSymbols: asArray(signal['selectedSymbols'])
      .map((value) => asSymbol(value))
      .filter((value): value is string => value !== null),
    groupRanks,
    stockRanks,
    sourceRefs,
    derivations: [],
  };
}

/** The fixed-universe stateless signal profile of 913. */
function buildSignalsProfile(
  source: VerifiedSource,
  evidence: CaseEvidence,
): { profile: ResultsProfile; cases: PreparedCase[] } {
  const sourceId = source.pinned.sourceId;
  const payload = readJsonlPayload<Record<string, unknown>>(source, 'canonical-stateless-signals.jsonl');
  const coverage = readJsonPayload<Record<string, unknown>>(source, 'canonical-coverage.json');
  const gapsDocument = readJsonPayload<Record<string, unknown>>(source, 'source-and-data-gaps.json');
  const signalPath = 'canonical-stateless-signals.jsonl';

  const armIds = [
    ...new Set(
      payload.records
        .map((record) => asString(record.value['armId']))
        .filter((value): value is string => value !== null),
    ),
  ].sort();
  const dates = [
    ...new Set(
      payload.records.map((record) => asString(record.value['date'])).filter((value): value is string => value !== null),
    ),
  ].sort();
  const observableCounts = [
    ...new Set(
      payload.records
        .map((record) => asInteger(record.value['observableDenominator']))
        .filter((value): value is number => value !== null),
    ),
  ];
  if (observableCounts.length > 1) {
    throw new ResultsPrepareError(
      'SIGNAL_OBSERVABLE_DENOMINATOR_INCONSISTENT',
      `the accepted signal rows declare the observable denominators ${observableCounts.join(', ')}`,
    );
  }
  const observableCount = observableCounts[0] ?? null;

  const arms: ResultsArmData[] = armIds.map((armId) => {
    const records = payload.records.filter((record) => record.value['armId'] === armId);
    const armRefs = records.map((record) =>
      evidence.add({
        sourceId,
        path: signalPath,
        pointer: '',
        recordIndex: record.recordIndex,
        role: 'the accepted stateless signal row',
      }),
    );
    const sessions: ResultsSession[] = records.map((record, index) => {
      const signal = isRecord(record.value['signal']) ? record.value['signal'] : {};
      const held = asArray(record.value['heldSymbols'])
        .map((value) => asSymbol(value))
        .filter((value): value is string => value !== null);
      const recordRefs = [
        evidence.add({
          sourceId,
          path: signalPath,
          pointer: '',
          recordIndex: record.recordIndex,
          role: 'the accepted stateless signal row',
        }),
      ];
      return {
        date: asString(record.value['date']) ?? '',
        sessionIndex: index,
        holdings: [],
        signal: mapSignal(signal, held, recordRefs),
        targets: [],
        sourceRefs: recordRefs,
        derivations: [{ field: '/sessionIndex', derivationId: 'accepted-field-sum.v1', sourceRefs: armRefs.slice(0, index + 1) }],
      };
    });
    const symbols = new Set<string>();
    for (const session of sessions) {
      for (const symbol of session.signal?.selectedSymbols ?? []) symbols.add(symbol);
      for (const rank of session.signal?.stockRanks ?? []) if (rank.id.length > 0) symbols.add(rank.id);
    }
    const instruments: ResultsInstrument[] = [...symbols].sort().map((symbol) => ({
      symbol,
      name: null,
      groupId: (() => { const groups = [...new Set(sessions.flatMap(s => (s.signal?.stockRanks ?? []).filter(r => r.id === symbol && r.groupId !== null).map(r => r.groupId)))]; return groups.length === 1 ? groups[0]! : null; })(),
      nameObservedAt: null,
      nameQualification: 'NOT_IN_INPUT',
      prices: [],
      sourceRefs: armRefs,
      derivations: [],
    }));
    const summary = summaryMetrics(
      SUMMARY_KEYS.map((entry) => ({ ...entry, value: null })),
      [],
      '该profile是无持仓的无状态筛选信号，不产生NAV、损益、费用、回撤或成交',
    );
    const first = records[0];
    if (first === undefined) throw new ResultsPrepareError('SIGNAL_ARM_EMPTY', 'signal arm has no physical source record');
    const scalarRef = (field: string): string[] => [evidence.add({ sourceId, path: signalPath, pointer: '/' + field, recordIndex: first.recordIndex, role: 'the exact accepted signal denominator field' })];
    summary.push(
      metric('signal_row_count', '接受信号行数', records.length, 'COUNT', 'DERIVED_VISUALISATION', 'DERIVED', armRefs, '该臂已接受物理记录计数，不是新增策略输出', 'accepted-field-sum.v1'),
      metric('observed_universe_count', '可观察母集数', observableCount, 'COUNT', 'SEALED', 'SOURCE_FACT', scalarRef('observableDenominator'), 'the accepted observable denominator'),
      metric('parent_denominator', '母集分母', asInteger(first.value['parentDenominator']), 'COUNT', 'SEALED', 'SOURCE_FACT', scalarRef('parentDenominator'), 'the accepted parent denominator'),
    );
    return {
      armId,
      summary,
      curve: [],
      episodes: [],
      riskLabels: [],
      instruments,
      sessions,
      rows: [],
      grid: [],
      gaps: [],
    };
  });

  const coverageRef = [
    evidence.add({
      sourceId,
      path: 'canonical-coverage.json',
      pointer: '',
      role: 'the accepted coverage report',
    }),
  ];
  const gaps: ResultsGap[] = asArray(gapsDocument.value['issues']).filter(isRecord).map((issue, index) => {
    const status = asString(issue['status']);
    return {
      id: asString(issue['id']) ?? 'gap',
      axis: asString(issue['axis']) ?? 'unknown',
      message: asString(issue['closure']) ?? asString(issue['proof']) ?? 'the accepted gap has no closure statement',
      status: status === 'BLOCKED' || status === 'UNKNOWN' || status === 'NOT_APPLICABLE' ? status : 'UNKNOWN',
      count: null,
      denominator: null,
      sourceRefs: [
        evidence.add({
          sourceId,
          path: 'source-and-data-gaps.json',
          pointer: `/issues/${index}`,
          role: 'the accepted source and data gap',
        }),
      ],
    };
  });
  if (coverage.value['economicReady'] !== true) {
    gaps.push({
      id: 'economic-ready-false',
      axis: 'economic',
      message: '接受的覆盖报告声明经济结果未就绪；该profile不得展示任何绩效',
      status: 'BLOCKED',
      count: null,
      denominator: null,
      sourceRefs: coverageRef,
    });
  }

  const profile: ResultsProfile = {
    profileId: 'signals-fixed100',
    label: '固定100母集真实价格信号',
    description: '913接受的真实价格无状态信号：固定100母集、51可观察、原20个交易日；不是持仓，不是绩效。',
    mode: 'FIXED_UNIVERSE_STATELESS_SIGNAL',
    state: 'AVAILABLE',
    universeId: 'fixed-100',
    parentCount: asNumber(coverage.value['fixedMotherCount']) ?? 100,
    observableCount,
    costBps: null,
    strategyVersion: '913 canonical-stateless-signals',
    cashTaxPolicy: '不适用：无持仓与成交',
    cases: [
      {
        caseId: 'default',
        label: '原20个交易日信号',
        window: {
          startDate: dates[0] ?? '',
          endDate: dates[dates.length - 1] ?? '',
          expectedSessionCount: dates.length,
          observedSessionCount: dates.length,
          basis: '913 canonical-stateless-signals.jsonl 的物理行日期',
        },
        armIds,
      },
    ],
    arms: armIds.map((armId) => ({ armId, label: armId, sourceArmId: armId })),
    sourceIds: [sourceId],
    gaps,
    formalDataReady: false,
    pitQualified: false,
    alphaQualified: false,
    forwardEvidence: false,
    productionEligible: false,
  };

  return {
    profile,
    cases: [
      {
        profileId: profile.profileId,
        caseId: 'default',
        data: {
          schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
          profileId: profile.profileId,
          caseId: 'default',
          sourceIds: [sourceId],
          evidence: evidence.list(),
          arms,
        },
      },
    ],
  };
}

/** The gap status of one accepted gap: a proven non blocking gap is not a blocker. */
const gapStatusOf = (gap: Record<string, unknown>): 'UNKNOWN' | 'BLOCKED' | 'NOT_APPLICABLE' => {
  const blocking = gap['blocking'];
  if (blocking === true) return 'BLOCKED';
  if (blocking === false) return gap['gapClass'] === 'model_assumption' ? 'NOT_APPLICABLE' : 'UNKNOWN';
  const gapClass = asString(gap['gapClass']);
  if (gapClass === 'model_assumption') return 'NOT_APPLICABLE';
  return 'UNKNOWN';
};

/** The fact recovery profile of 960 with the current gaps of 1004. It has no economic result. */
function buildFactsProfile(
  source: VerifiedSource,
  current: VerifiedSource,
  evidence: CaseEvidence,
): { profile: ResultsProfile; cases: PreparedCase[] } {
  const sourceId = source.pinned.sourceId;
  const currentId = current.pinned.sourceId;
  const report = readJsonPayload<Record<string, unknown>>(source, 'results/report.json');
  const actions = readJsonPayload<unknown>(source, 'independent/effective-window-action-fields.json');
  const recoveredAdmission = readJsonPayload<Record<string, unknown>>(source, 'actual-source-admission.json');
  const admission = readJsonPayload<Record<string, unknown>>(current, 'real-admission.json');
  const reportRef = [
    evidence.add({
      sourceId,
      path: 'results/report.json',
      pointer: '',
      role: 'the accepted fact recovery report',
    }),
  ];
  const actionRows: Array<Record<string, unknown>> = [];
  if (!Array.isArray(actions.value) || actions.value.some(v => !isRecord(v))) throw new ResultsPrepareError('FACT_ACTION_ROWS_INVALID', 'the accepted action document must be a row array');
  actionRows.push(...actions.value as Array<Record<string, unknown>>);
  const rows: ResultsAuditRow[] = actionRows.map((action, index) => ({
    rowId: asString(action['logicalId']) ?? `action-${index}`,
    kind: 'actions',
    sequence: index,
    date: asString(action['ex']) ?? null,
    symbol: asSymbol(action['symbol']),
    state: action['cashOnlyV1Unsupported'] === true ? 'CASH_ONLY_UNSUPPORTED' : 'ACCEPTED_FIELD',
    chainId: null,
    parentIds: [],
    fields: {
      record: asString(action['record']),
      ex: asString(action['ex']),
      pay: asString(action['pay']),
      shareRatio: typeof action['shareRatio'] === 'string' && /^-?[0-9]+(?:\.[0-9]+)?$/.test(action['shareRatio']) ? Number(action['shareRatio']) : null,
      cashBeforeTax: asString(action['cashBeforeTax']),
      providerDescription: asString(action['providerDescription']),
      sourceSha256: asString(action['sourceSha256']),
    },
    units: { shareRatio: 'RATIO', cashBeforeTax: 'CNY' },
    sourceRefs: [
      evidence.add({
        sourceId,
        path: 'independent/effective-window-action-fields.json',
        pointer: `/${index}`,
        role: 'the accepted effective window action field',
      }),
    ],
    derivations: [],
  }));

  const gaps: ResultsGap[] = asArray(admission.value['gaps']).filter(isRecord).map((gap, index) => ({
    id: asString(gap['id']) ?? 'gap',
    axis: asString(gap['axis']) ?? 'unknown',
    message: `${asString(gap['detail']) ?? 'the accepted gap has no detail'}（gap class: ${asString(gap['gapClass']) ?? 'unknown'}）`,
    status: gapStatusOf(gap),
    count: asInteger(gap['observedCount']),
    denominator: asInteger(gap['requiredCount']),
    sourceRefs: [
      evidence.add({
        sourceId: currentId,
        path: 'real-admission.json',
        pointer: `/gaps/${index}`,
        role: 'the current real admission gap',
      }),
    ],
  }));

  const summary = summaryMetrics(
    SUMMARY_KEYS.map((entry) => ({ ...entry, value: null })),
    [],
    '该profile是事实恢复结果，没有经济指标',
  );
  const factMetric = (key: string, label: string, field: string): ResultsMetric => metric(key, label, asInteger(recoveredAdmission.value[field]), 'COUNT', 'SEALED', 'SOURCE_FACT', [evidence.add({ sourceId, path: 'actual-source-admission.json', pointer: '/' + field, role: 'the accepted recovered fact field' })], '960已接受事实；当前资格缺口另列1004，旧cash-only不支持数不是当前引擎能力');
  summary.push(factMetric('parent_count', '母集数', 'parentCount'), factMetric('raw_row_count', '接受原始行数', 'rawRows'), factMetric('actual_corporate_action_count', '实际公司行动数', 'actualCorporateActionCount'), factMetric('unsupported_action_count', '旧cash-only V1未支持行动数', 'unsupportedActionCount'), metric('economic_producer_invocations', '真实经济producer调用数', asInteger(admission.value['producerInvocations']), 'COUNT', 'SEALED', 'SOURCE_FACT', [evidence.add({ sourceId: currentId, path: 'real-admission.json', pointer: '/producerInvocations', role: 'current actual producer invocation count' })], '1004当前真实回放仍未执行'));


  const profile: ResultsProfile = {
    profileId: 'facts-fixed100',
    label: '固定100母集事实诊断',
    description: '960接受的事实闭合结果加1004当前的real-admission缺口：1071行原始事实、1709行动行、14个实际公司行动；没有策略曲线、没有绩效。',
    mode: 'FACT_RECOVERY_ONLY',
    state: 'AVAILABLE',
    universeId: 'fixed-100',
    parentCount: asNumber(report.value['parentCount']) ?? 100,
    observableCount: asNumber(report.value['observableParentCount']) ?? null,
    costBps: null,
    strategyVersion: '960 fact closure plus the current 1004 real admission',
    cashTaxPolicy: '不适用：没有成交',
    cases: [
      {
        caseId: 'default',
        label: '事实诊断',
        window: {
          startDate: '2009-05-18',
          endDate: '2009-06-17',
          expectedSessionCount: 21,
          observedSessionCount: asArray(report.value['fixedWindow']).length,
          basis: '960 accepted fixedWindow',
        },
        armIds: ['facts'],
      },
    ],
    arms: [{ armId: 'facts', label: '事实（无策略曲线）', sourceArmId: 'facts' }],
    sourceIds: [sourceId, currentId],
    gaps,
    formalDataReady: false,
    pitQualified: false,
    alphaQualified: false,
    forwardEvidence: false,
    productionEligible: false,
  };

  return {
    profile,
    cases: [
      {
        profileId: profile.profileId,
        caseId: 'default',
        data: {
          schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
          profileId: profile.profileId,
          caseId: 'default',
          sourceIds: [sourceId, currentId],
          evidence: evidence.list(),
          arms: [
            {
              armId: 'facts',
              summary,
              curve: [],
              episodes: [],
              riskLabels: [],
              instruments: [],
              sessions: [],
              rows,
              grid: [],
              gaps,
            },
          ],
        },
      },
    ],
  };
}

/** The engineering fixture profile of 1004. It is never market performance. */
function buildEngineeringProfile(
  source: VerifiedSource,
  newEvidence: () => CaseEvidence,
): { profile: ResultsProfile; cases: PreparedCase[] } {
  const sourceId = source.pinned.sourceId;
  const report = readJsonPayload<Record<string, unknown>>(source, 'report.json');
  const sessions = readJsonlPayload<Record<string, unknown>>(source, 'sessions.jsonl');
  const decisions = readJsonlPayload<Record<string, unknown>>(source, 'decisions.jsonl');
  const sourceInputs = readJsonPayload<Record<string, unknown>>(source, 'inputs.json');
  const fixtures = asArray(sourceInputs.value['fixtures']).filter(isRecord);
  const acceptedArms = asArray(report.value['arms']).filter(isRecord);
  const fixtureIds = [
    ...new Set(
      asArray(report.value['arms'])
        .filter(isRecord)
        .map((arm) => asString(arm['fixtureId']))
        .filter((value): value is string => value !== null),
    ),
  ].sort();
  const armIds = [
    ...new Set(
      asArray(report.value['arms'])
        .filter(isRecord)
        .map((arm) => asString(arm['armId']))
        .filter((value): value is string => value !== null),
    ),
  ].sort();

  const cases: PreparedCase[] = fixtureIds.map((fixtureId) => {
    const evidence = newEvidence();
    const arms: ResultsArmData[] = armIds.map((armId) => {
      const acceptedArmIndex = acceptedArms.findIndex(arm => arm['armId'] === armId && arm['fixtureId'] === fixtureId);
      const acceptedArm = acceptedArms[acceptedArmIndex];
      const fixtureIndex = fixtures.findIndex(f => f['fixtureId'] === fixtureId);
      const fixture = fixtures[fixtureIndex];
      if (acceptedArm === undefined || fixture === undefined) throw new ResultsPrepareError('ENGINEERING_SCOPE_MISSING', 'an exact fixture/arm source is absent');
      const armPointer = `/arms/${acceptedArmIndex}`;
      const reportFieldRefs = (field: string): string[] => [evidence.add({ sourceId, path: 'report.json', pointer: armPointer + '/' + field, role: 'the exact accepted engineering field' })];
      const armSessions = sessions.records.filter(
        (record) => record.value['fixtureId'] === fixtureId && record.value['armId'] === armId,
      );
      const armDecisions = decisions.records.filter(
        (record) => record.value['fixtureId'] === fixtureId && record.value['armId'] === armId,
      );
      const sessionRef = (record: { recordIndex: number }): string[] => [
        evidence.add({
          sourceId,
          path: 'sessions.jsonl',
          pointer: '',
          recordIndex: record.recordIndex,
          role: 'the accepted engineering session',
        }),
      ];
      const decisionRef = (record: { recordIndex: number }): string[] => [
        evidence.add({
          sourceId,
          path: 'decisions.jsonl',
          pointer: '',
          recordIndex: record.recordIndex,
          role: 'the accepted engineering decision',
        }),
      ];
      const equityCurve = acceptedArm !== undefined ? asArray(acceptedArm['equityCurve']).filter(isRecord) : [];
      const anchorFen = asInteger(acceptedArm?.['initialCashFen']);
      const curveDates = equityCurve.map((point) => asString(point['date']) ?? '');
      const curveValues = equityCurve.map((point) => asInteger(point['equityFen']));
      let peak = anchorFen ?? Number.NEGATIVE_INFINITY;
      const curve: ResultsCurvePoint[] = equityCurve.map((point, index) => {
        const navFen = asInteger(point['equityFen']);
        if (navFen !== null && navFen > peak) peak = navFen;
        const drawdownPct = navFen !== null && peak > 0 ? ((peak - navFen) / peak) * 100 : null;
        const reportRefs = [
          evidence.add({
            sourceId,
            path: 'report.json',
            pointer: `${armPointer}/equityCurve/${index}`,
            role: 'the accepted engineering equity curve point',
          }),
        ];
        const session = armSessions.find((record) => asString(record.value['date']) === asString(point['date']));
        return {
          date: asString(point['date']) ?? '',
          sessionIndex: asInteger(session?.value['sessionIndex']) ?? index,
          navFen,
          availableCashFen: asInteger(session?.value['cashFen']) !== null && asInteger(session?.value['reservedFenAtClose']) !== null ? (asInteger(session?.value['cashFen'])! - asInteger(session?.value['reservedFenAtClose'])!) : null,
          reservedCashFen: asInteger(session?.value['reservedFenAtClose']) ?? null,
          pendingCashFen: null,
          receivablesFen: null,
          heldValueFen: asInteger(session?.value['marketValueFen']) ?? null,
          coreValueFen: null,
          tacticalValueFen: null,
          drawdownPct,
          sourceRefs: [...reportRefs, ...(session === undefined ? [] : sessionRef(session))],
          derivations:
            drawdownPct === null
              ? []
              : [{ field: '/drawdownPct', derivationId: 'accepted-nav-drawdown.v1', sourceRefs: [...reportRefs, ...reportFieldRefs('initialCashFen'), ...reportFieldRefs('equityCurve')] }, ...(session === undefined ? [] : [{ field: '/availableCashFen', derivationId: 'accepted-field-sum.v1' as const, sourceRefs: sessionRef(session) }])],
        };
      });
      const sessionRows: ResultsSession[] = armSessions.map((record) => {
        const decision = isRecord(record.value['decision']) ? record.value['decision'] : {};
        const sourceDecision = isRecord(decision['sourceDecision']) ? decision['sourceDecision'] : {};
        const signal = isRecord(sourceDecision['signal']) ? sourceDecision['signal'] : {};
        const exposure = isRecord(sourceDecision['exposure']) ? sourceDecision['exposure'] : {};
        const heldSymbols = asArray(sourceDecision['heldSymbols'])
          .map((value) => asSymbol(value))
          .filter((value): value is string => value !== null);
        const stateAtClose = isRecord(record.value['stateAtClose']) ? record.value['stateAtClose'] : {};
        const recordRefs = sessionRef(record);
        const positions = asArray(record.value['positions']).filter(isRecord);
        const stateHoldings = asArray(stateAtClose['holdings']).filter(isRecord);
        const basisBySymbol = new Map<string, ResultsExact>();
        for (const holding of stateHoldings) {
          const symbol = asSymbol(holding['symbol']);
          const basisFen = asExact(holding['basisFen']);
          if (symbol === null || basisFen === null) continue;
          if (basisBySymbol.has(symbol)) throw new ResultsPrepareError('ENGINEERING_HOLDING_DUPLICATE', 'state has duplicate symbol holdings');
          basisBySymbol.set(symbol, basisFen);
        }
        const positionBySymbol = new Map<string, Record<string, unknown>>();
        for (const position of positions) {
          const symbol = asSymbol(position['symbol']);
          if (symbol !== null) positionBySymbol.set(symbol, position);
        }
        return {
          date: asString(record.value['date']) ?? '',
          sessionIndex: asInteger(record.value['sessionIndex']) ?? 0,
          holdings: [...positionBySymbol.entries()].map(([symbol, position]) => ({
            symbol,
            economicQty: asExact(position['economicQty']),
            tradableQty: asExact(position['tradableQty']),
            pendingListingQty: asExact(position['pendingListingQty']),
            marketValueFen: asInteger(position['marketValueFen']),
            basisFen: basisBySymbol.get(symbol) ?? null,
            sourceRefs: recordRefs,
            derivations: [],
          })),
          signal: {
            ...mapSignal(signal, heldSymbols, recordRefs),
            targetExposure: asNumber(exposure['targetExposure']),
          },
          targets: asArray(sourceDecision['targets']).filter(isRecord).map((target) => ({
            symbol: asSymbol(target['symbol']) ?? '',
            weight: asNumber(target['weight']),
            currentQty: asExact(target['currentQty']),
            targetQty: asExact(target['targetQty']),
            deltaQty: asExact(target['deltaQty']),
            reason: asString(target['riskReason']),
            sourceRefs: recordRefs,
            derivations: [],
          })),
          sourceRefs: recordRefs,
          derivations: [],
        };
      });
      const rows: ResultsAuditRow[] = [];
      for (const record of armDecisions) {
        const decision = isRecord(record.value['sourceDecision']) ? record.value['sourceDecision'] : {};
        for (const intent of asArray(decision['intents']).filter(isRecord)) {
          rows.push({
            rowId: asString(intent['orderId']) ?? 'intent',
            kind: 'orders',
            sequence: null,
            date: asString(decision['decisionDate']) ?? null,
            symbol: asSymbol(intent['symbol']),
            state: 'INTENT',
            chainId: null,
            parentIds: [],
            fields: {
              side: asString(intent['side']),
              requestedQty: asExact(intent['requestedQty']),
              reasonCode: asString(intent['reasonCode']),
              fullLiquidationIntent: asBoolean(intent['fullLiquidationIntent']),
            },
            units: { requestedQty: 'SHARES' },
            sourceRefs: decisionRef(record),
            derivations: [],
          });
        }
      }
      for (const record of armSessions) {
        const recordRefs = sessionRef(record);
        for (const attempt of asArray(record.value['attempts']).filter(isRecord)) {
          rows.push({
            rowId: `${asString(record.value['date']) ?? 'session'}-${asString(attempt['orderId']) ?? 'attempt'}`,
            kind: 'attempts',
            sequence: null,
            date: asString(record.value['date']) ?? null,
            symbol: asSymbol(attempt['symbol']),
            state: asString(attempt['outcome']),
            chainId: null,
            parentIds: [],
            fields: {
              orderId: asString(attempt['orderId']),
              side: asString(attempt['side']),
              requestedQty: asExact(attempt['requestedQty']),
              filledQty: asExact(attempt['filledQty']),
              outcome: asString(attempt['outcome']),
              reasonCode: asString(attempt['reasonCode']),
              strategyReasonCode: asString(attempt['strategyReasonCode']),
              fillPriceFen: asInteger(attempt['fillPriceFen']),
              feeFen: asInteger(attempt['feeFen']),
              cashDeltaFen: asInteger(attempt['cashDeltaFen']),
              limitRuleId: asString(attempt['limitRuleId']),
              limitBandBps: asInteger(attempt['limitBandBps']),
              stStatus: asString(attempt['stStatus']),
            },
            units: { requestedQty: 'SHARES', filledQty: 'SHARES', fillPriceFen: 'FEN', feeFen: 'FEN', cashDeltaFen: 'FEN' },
            sourceRefs: recordRefs,
            derivations: [],
          });
        }
        for (const fill of asArray(record.value['fills']).filter(isRecord)) {
          rows.push({
            rowId: `${asString(record.value['date']) ?? 'session'}-${asString(fill['orderId']) ?? 'fill'}`,
            kind: 'fills',
            sequence: null,
            date: asString(record.value['date']) ?? null,
            symbol: asSymbol(fill['symbol']),
            state: null,
            chainId: null,
            parentIds: [],
            fields: {
              orderId: asString(fill['orderId']),
              side: asString(fill['side']),
              quantity: asExact(fill['quantity']),
              referenceOpenFen: asInteger(fill['referenceOpenFen']),
              fillPriceFen: asInteger(fill['fillPriceFen']),
              notionalFen: asInteger(fill['notionalFen']),
              feeFen: asInteger(fill['feeFen']),
              cashDeltaFen: asInteger(fill['cashDeltaFen']),
              realizedPnlFen: asExact(fill['realizedPnlFen']),
              releasedBasisFen: asExact(fill['releasedBasisFen']),
              strategyReasonCode: asString(fill['strategyReasonCode']),
            },
            units: { quantity: 'SHARES', fillPriceFen: 'FEN', notionalFen: 'FEN', feeFen: 'FEN', cashDeltaFen: 'FEN' },
            sourceRefs: recordRefs,
            derivations: [],
          });
        }
        for (const action of asArray(record.value['actionEvents']).filter(isRecord)) {
          rows.push({
            rowId: `${asString(record.value['date']) ?? 'session'}-action-${rows.length}`,
            kind: 'actions',
            sequence: null,
            date: asString(record.value['date']) ?? null,
            symbol: asSymbol(action['symbol']),
            state: asString(action['kind']) ?? 'ACTION',
            chainId: null,
            parentIds: [],
            fields: { kind: asString(action['kind']), qty: asExact(action['qty']), actionId: asString(action['actionId']) },
            units: { qty: 'SHARES' },
            sourceRefs: recordRefs,
            derivations: [],
          });
        }
        for (const dividend of asArray(record.value['dividendEvents']).filter(isRecord)) {
          rows.push({
            rowId: `${asString(record.value['date']) ?? 'session'}-dividend-${rows.length}`,
            kind: 'actions',
            sequence: null,
            date: asString(record.value['date']) ?? null,
            symbol: asSymbol(dividend['symbol']),
            state: 'DIVIDEND',
            chainId: null,
            parentIds: [],
            fields: {
              actionId: asString(dividend['actionId']),
              grossFen: asInteger(dividend['grossFen']),
              taxFen: asInteger(dividend['taxFen']),
              netFen: asInteger(dividend['netFen']),
            },
            units: { grossFen: 'FEN', taxFen: 'FEN', netFen: 'FEN' },
            sourceRefs: recordRefs,
            derivations: [],
          });
        }
        rows.push({
          rowId: `${fixtureId}-${armId}-${asString(record.value['date']) ?? 'session'}`,
          kind: 'events',
          sequence: asInteger(record.value['sessionIndex']),
          date: asString(record.value['date']) ?? null,
          symbol: null,
          state: 'SESSION_CLOSED',
          chainId: null,
          parentIds: [],
          fields: {
            sessionIndex: asInteger(record.value['sessionIndex']),
            navFen: asInteger(record.value['navFen']),
            cashFen: asInteger(record.value['cashFen']),
            marketValueFen: asInteger(record.value['marketValueFen']),
          },
          units: { navFen: 'FEN', cashFen: 'FEN', marketValueFen: 'FEN' },
          sourceRefs: recordRefs,
          derivations: [],
        });
      }
      const calendarRefs = reportFieldRefs('equityCurve');
      const initialRefs = reportFieldRefs('initialCashFen');
      const episodes: ResultsEpisode[] = asArray(acceptedArm['underwaterEpisodes']).filter(isRecord).map((episode, episodeIndex) => {
        const startDate = asString(episode['startDate']); const troughDate = asString(episode['troughDate']); const endDate = asString(episode['endDate']);
        const startIndex = startDate === null ? -1 : curveDates.indexOf(startDate); const troughIndex = troughDate === null ? -1 : curveDates.indexOf(troughDate); const endIndex = endDate === null ? curveDates.length : curveDates.indexOf(endDate);
        if (startIndex < 0 || troughIndex < startIndex || endIndex < 0) throw new ResultsPrepareError('ENGINEERING_EPISODE_CALENDAR_MISMATCH', 'source episode dates do not resolve in the accepted calendar');
        const peakValue = curveValues[startIndex];
        const firstIndex = curveValues.findIndex((value, index) => index > startIndex && index < endIndex && value !== null && peakValue !== null && value < peakValue);
        if (firstIndex < 0) throw new ResultsPrepareError('ENGINEERING_EPISODE_NOT_UNDERWATER', 'source episode has no observed underwater session');
        const episodeRefs = reportFieldRefs(`underwaterEpisodes/${episodeIndex}`);
        const countRefs = [...episodeRefs, ...calendarRefs];
        return { peakDate: startDate, peakIsAnchor: startIndex === 0 && peakValue === anchorFen, firstUnderwaterDate: curveDates[firstIndex]!, troughDate: troughDate!, recoveryDate: endDate, depthPct: asNumber(episode['depthPercent']), underwaterSessions: endIndex - firstIndex, recoveryLagSessions: endDate === null ? null : endIndex - startIndex, rightCensored: episode['censored'] === true, sourceRefs: episodeRefs, derivations: [ { field: '/peakDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: countRefs }, { field: '/peakIsAnchor', derivationId: 'accepted-index-calendar.v1', sourceRefs: [...countRefs, ...initialRefs] }, { field: '/firstUnderwaterDate', derivationId: 'accepted-index-calendar.v1', sourceRefs: countRefs }, { field: '/underwaterSessions', derivationId: 'accepted-field-sum.v1', sourceRefs: countRefs }, { field: '/recoveryLagSessions', derivationId: 'accepted-field-sum.v1', sourceRefs: countRefs } ] };
      });
      const symbols = asArray(fixture['symbols']).map(asSymbol).filter((x): x is string => x !== null);
      const rawBySymbol = isRecord(fixture['rawCloseFen']) ? fixture['rawCloseFen'] : {};
      const qfqBySymbol = isRecord(fixture['qfqClose']) ? fixture['qfqClose'] : {};
      const groups = isRecord(fixture['groupOf']) ? fixture['groupOf'] : {};
      const instruments: ResultsInstrument[] = symbols.map(symbol => ({ symbol, name: null, groupId: asString(groups[symbol]), nameObservedAt: null, nameQualification: 'NOT_IN_INPUT', sourceRefs: [evidence.add({ sourceId, path: 'inputs.json', pointer: `/fixtures/${fixtureIndex}/symbols`, role: 'the exact fixture symbol set' })], derivations: [], prices: armSessions.map(record => {
        const index = asInteger(record.value['sessionIndex']); if (index === null) throw new ResultsPrepareError('ENGINEERING_PRICE_INDEX_MISSING', 'session has no source calendar index');
        return { date: String(record.value['date']), rawCloseFen: asInteger(asArray(rawBySymbol[symbol])[index]), qfqClose: asNumber(asArray(qfqBySymbol[symbol])[index]), stale: asBoolean(asArray(record.value['positions']).filter(isRecord).find(p => p['symbol'] === symbol)?.['stale']), sourceRefs: [...sessionRef(record), evidence.add({ sourceId, path: 'inputs.json', pointer: `/fixtures/${fixtureIndex}/rawCloseFen/${symbol}/${index}`, role: 'the accepted fixture raw price' }), evidence.add({ sourceId, path: 'inputs.json', pointer: `/fixtures/${fixtureIndex}/qfqClose/${symbol}/${index}`, role: 'the accepted fixture adjusted price' })], derivations: [] };
      }) }));
      const reportFields: Record<string, string> = { initial_nav_fen: 'initialCashFen', final_nav_fen: 'finalEquityFen', fees_fen: 'totalFeesFen', max_drawdown_percent: 'maxDrawdownPercent', fill_count: 'fillCount', order_count: 'orderCount' };
      const summary: ResultsMetric[] = SUMMARY_KEYS.map(entry => {
        const field = reportFields[entry.key];
        if (field !== undefined) { const value = entry.unit === 'PERCENT' ? asNumber(acceptedArm[field]) : asExact(acceptedArm[field]); return metric(entry.key, entry.label, value, entry.unit, value === null ? 'UNKNOWN' : 'SEALED', value === null ? 'UNKNOWN' : 'SOURCE_FACT', value === null ? [] : reportFieldRefs(field), '原工程报告字段；非市场绩效'); }
        if (entry.key === 'longest_completed_underwater_sessions' || entry.key === 'current_unfinished_underwater_lower_bound') {
          const spans = entry.key === 'longest_completed_underwater_sessions' ? episodes.filter(e => !e.rightCensored) : episodes.filter(e => e.rightCensored);
          const value = Math.max(0, ...spans.map(e => e.underwaterSessions));
          return metric(entry.key, entry.label, value, 'COUNT', 'DERIVED_VISUALISATION', 'DERIVED', [...reportFieldRefs('underwaterEpisodes'), ...calendarRefs], '按源episode边界在已接受交易日历计数；不包含峰值和已修复日，删失期仅为已观察下界', 'accepted-field-sum.v1');
        }
        return metric(entry.key, entry.label, null, entry.unit, 'UNKNOWN', 'UNKNOWN', [], entry.key === 'net_pnl_fen' ? '源无净损益字段；已实现损益和总回报单列，不将已实现损益当净值变化' : '源没有该指标');
      });
      summary.push(metric('realized_pnl_fen', '已实现损益(分)', asExact(acceptedArm['realizedPnlFen']), 'FEN', 'SEALED', 'SOURCE_FACT', reportFieldRefs('realizedPnlFen'), '原已实现损益；不等于期末净值减初始资金'), metric('total_return_percent', '总回报(%)', asNumber(acceptedArm['totalReturnPercent']), 'PERCENT', 'SEALED', 'SOURCE_FACT', reportFieldRefs('totalReturnPercent'), '原工程报告总回报百分比；非市场绩效'));
      return {
        armId,
        summary,
        curve,
        episodes,
        riskLabels: [],
        instruments,
        sessions: sessionRows,
        rows,
        grid: [],
        gaps: [],
      };
    });
    return {
      profileId: 'engineering-shares',
      caseId: fixtureId,
      data: {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        profileId: 'engineering-shares',
        caseId: fixtureId,
        sourceIds: [sourceId],
        evidence: evidence.list(),
        arms,
      },
    };
  });

  const profile: ResultsProfile = {
    profileId: 'engineering-shares',
    label: '股份生命周期工程夹具（非市场绩效）',
    description: '1004接受的五个工程夹具：四个真实事件字段加一个synthetic pending夹具；显著标注为工程验证，不是市场策略绩效，也不是选股排名。',
    mode: 'ENGINEERING_FIXTURE',
    state: 'AVAILABLE',
    universeId: 'share-lifecycle-fixtures',
    parentCount: fixtureIds.length,
    observableCount: fixtureIds.length,
    costBps: null,
    strategyVersion: '1004 share lifecycle v2',
    cashTaxPolicy: 'accepted policy of 1004 (fee bps one way all in, dividend withholding, share factor, share tax)',
    cases: fixtureIds.map((fixtureId) => ({
      caseId: fixtureId,
      label: fixtureId,
      window: {
        startDate: '2009-05-18',
        endDate: '2009-06-17',
        expectedSessionCount: 21,
        observedSessionCount: 21,
        basis: 'the accepted engineering fixture calendar',
      },
      armIds,
    })),
    arms: armIds.map((armId) => ({ armId, label: armId, sourceArmId: armId })),
    sourceIds: [sourceId],
    gaps: [
      {
        id: 'engineering-fixture-not-market-performance',
        axis: 'classification',
        message: '该分栏是工程夹具：数值不得当作市场策略绩效，也不得当作选股排名',
        status: 'NOT_APPLICABLE',
        count: null,
        denominator: null,
        sourceRefs: [],
      },
    ],
    formalDataReady: false,
    pitQualified: false,
    alphaQualified: false,
    forwardEvidence: false,
    productionEligible: false,
  };
  return { profile, cases };
}

/** The blocked real replay profile. Every economic metric stays null. */
function buildBlockedRealProfile(
  source: VerifiedSource,
  evidence: CaseEvidence,
): { profile: ResultsProfile; cases: PreparedCase[] } {
  const sourceId = source.pinned.sourceId;
  const admission = readJsonPayload<Record<string, unknown>>(source, 'real-admission.json');
  const armIds = ['r15-band6', 'c4-overheat-only-stock-ablation'];
  const gaps: ResultsGap[] = asArray(admission.value['gaps']).filter(isRecord).map((gap, index) => ({
    id: asString(gap['id']) ?? 'gap',
    axis: asString(gap['axis']) ?? 'unknown',
    message: `${asString(gap['detail']) ?? 'the accepted gap has no detail'}（gap class: ${asString(gap['gapClass']) ?? 'unknown'}）`,
    status: gapStatusOf(gap),
    count: asInteger(gap['observedCount']),
    denominator: asInteger(gap['requiredCount']),
    sourceRefs: [
      evidence.add({
        sourceId,
        path: 'real-admission.json',
        pointer: `/gaps/${index}`,
        role: 'the current real admission gap',
      }),
    ],
  }));
  const arms: ResultsArmData[] = armIds.map((armId) => ({
    armId,
    summary: summaryMetrics(
      SUMMARY_KEYS.map((entry) => ({ ...entry, value: null })),
      [],
      '真实两臂尚未被接受：该指标没有证据，必须保持缺证而不是0',
    ),
    curve: [],
    episodes: [],
    riskLabels: [],
    instruments: [],
    sessions: [],
    rows: [],
    grid: [],
    gaps,
  }));
  const profile: ResultsProfile = {
    profileId: 'real-fixed100',
    label: '固定100母集真实两臂（阻断）',
    description: '真实两臂尚未被接受：所有经济指标为null，曲线与行为空；不得用夹具替代。',
    mode: 'BLOCKED_REAL_REPLAY',
    state: 'BLOCKED',
    universeId: 'fixed-100',
    parentCount: asNumber(admission.value['parentCount']) ?? 100,
    observableCount: null,
    costBps: null,
    strategyVersion: 'R15 / C4 original arms (dormant)',
    cashTaxPolicy: '未接受',
    cases: [
      {
        caseId: 'default',
        label: '真实两臂（未接受）',
        window: {
          startDate: '2009-05-18',
          endDate: '2009-06-17',
          expectedSessionCount: 21,
          observedSessionCount: 0,
          basis: 'the original fixed mother set window; no accepted run',
        },
        armIds,
      },
    ],
    arms: armIds.map((armId) => ({ armId, label: armId, sourceArmId: armId })),
    sourceIds: [sourceId],
    gaps,
    formalDataReady: false,
    pitQualified: false,
    alphaQualified: false,
    forwardEvidence: false,
    productionEligible: false,
  };
  return {
    profile,
    cases: [
      {
        profileId: profile.profileId,
        caseId: 'default',
        data: {
          schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
          profileId: profile.profileId,
          caseId: 'default',
          sourceIds: [sourceId],
          evidence: evidence.list(),
          arms,
        },
      },
    ],
  };
}

/** The conditional fixed pool diagnostic profile. */
function buildConditionalProfile(input: {
  profileId: string;
  label: string;
  description: string;
  sourceIds: string[];
  source: VerifiedSource;
  labels: Map<string, ProviderLabel>;
  evidence: CaseEvidence;
  armSpecs: ConditionalArmSpec[];
  costBps: number | null;
  strategyVersion: string;
  cashTaxPolicy: string;
  window: { startDate: string; endDate: string; expectedSessionCount: number; basis: string };
}): { profile: ResultsProfile; cases: PreparedCase[] } {
  const evidence = input.evidence;
  const refs = [
    evidence.add({
      sourceId: input.source.pinned.sourceId,
      path: 'report.json',
      pointer: '',
      role: 'the accepted report of this cell',
    }),
  ];

  const arms: ResultsArmData[] = input.armSpecs.map((spec) =>
    buildConditionalArm({
      source: input.source,
      armId: spec.armId,
      sourceArmId: spec.sourceArmId,
      label: spec.label,
      fixturePath: spec.fixturePath,
      journalPath: spec.journalPath,
      finalStatePath: spec.finalStatePath,
      metrics: spec.metrics,
      metricsPointer: spec.metricsPointer,
      labels: input.labels,
      evidence,
      isGrid: spec.isGrid,
    }),
  );

  const profile: ResultsProfile = {
    profileId: input.profileId,
    label: input.label,
    description: input.description,
    mode: 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC',
    state: 'AVAILABLE',
    universeId: 'fixed-eight-conditional',
    parentCount: 8,
    observableCount: 8,
    costBps: input.costBps,
    strategyVersion: input.strategyVersion,
    cashTaxPolicy: input.cashTaxPolicy,
    cases: [
      {
        caseId: 'default',
        label: `${input.costBps ?? 0}bp 固定8只条件诊断`,
        window: {
          startDate: input.window.startDate,
          endDate: input.window.endDate,
          expectedSessionCount: input.window.expectedSessionCount,
          observedSessionCount: input.window.expectedSessionCount,
          basis: input.window.basis,
        },
        armIds: input.armSpecs.map((spec) => spec.armId),
      },
    ],
    arms: input.armSpecs.map((spec) => ({ armId: spec.armId, label: spec.label, sourceArmId: spec.sourceArmId })),
    sourceIds: input.sourceIds,
    gaps: [
      {
        id: 'conditional-not-alpha',
        axis: 'qualification',
        message: '该分栏是固定8只条件诊断，不是alpha、不是完整C4选股，不得改名或扩窗',
        status: 'NOT_APPLICABLE',
        count: null,
        denominator: null,
        sourceRefs: refs,
      },
    ],
    formalDataReady: false,
    pitQualified: false,
    alphaQualified: false,
    forwardEvidence: false,
    productionEligible: false,
  };

  return {
    profile,
    cases: [
      {
        profileId: profile.profileId,
        caseId: 'default',
        data: {
          schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
          profileId: profile.profileId,
          caseId: 'default',
          sourceIds: input.sourceIds,
          evidence: evidence.list(),
          arms,
        },
      },
    ],
  };
}

/**
 * Prepare the whole sealed read model of the seven frozen profiles.
 *
 * The preparation is a pure projection of the pinned accepted originals: no producer, no
 * strategy, no ledger, no provider, no network and no database.
 */
function projectReadModel(input: PrepareInput, selected?: ReadonlySet<string>): PreparedModel {
  const includes = (profile: string): boolean => selected === undefined || selected.has(profile);
  const { identity, sources } = input;
  const required = (sourceId: string): VerifiedSource => {
    const source = sources.get(sourceId);
    if (source === undefined) {
      throw new ResultsPrepareError('SOURCE_MISSING', `the pinned source ${sourceId} is not available`);
    }
    return source;
  };

  const digests = pinnedDigests(sources);
  const newEvidence = (): CaseEvidence => new CaseEvidence(digests);
  const labels = ['conditional-5bp', 'conditional-20bp', 'conditional-50bp'].some(includes) ? readProviderLabels(required('807')) : new Map<string, ProviderLabel>();
  const profiles: ResultsProfile[] = [];
  const cases: PreparedCase[] = [];

  const add = (built: { profile: ResultsProfile; cases: PreparedCase[] }): void => {
    profiles.push(built.profile);
    cases.push(...built.cases);
  };

  if (includes('conditional-5bp')) {
  const source867 = required('867');
  const report867 = readJsonPayload<Record<string, unknown>>(source867, 'report.json').value;
  const grid867 = isRecord(report867['grid']) ? report867['grid'] : {};
  const control867 = isRecord(report867['control']) ? report867['control'] : {};
  const daily867 = asArray(grid867['daily']).filter(isRecord);
  add(
    buildConditionalProfile({
      profileId: 'conditional-5bp',
      label: '固定8只条件网格 5bp',
      description: '867接受的5bp grid/control配对诊断；841只提供不可变血缘；原8只、日期、费用与假设不变。',
      sourceIds: ['867', '841', '807'],
      source: source867,
      labels,
      evidence: newEvidence(),
      costBps: 5,
      strategyVersion: '867 grid ablation C0',
      cashTaxPolicy: 'accepted 867 cell policy (5bp)',
      window: {
        startDate: asString(daily867[0]?.['sessionDate']) ?? '',
        endDate: asString(daily867[daily867.length - 1]?.['sessionDate']) ?? '',
        expectedSessionCount: daily867.length,
        basis: 'the accepted 867 daily rows of the grid arm',
      },
      armSpecs: [
        {
          armId: 'grid',
          sourceArmId: asString(grid867['armId']) ?? 'ELG-C4-D3-ATR15',
          label: '网格臂',
          fixturePath: 'grid/fixture.json',
          journalPath: 'grid/journal.json',
          finalStatePath: 'grid/final-state.json',
          metrics: grid867,
          metricsPointer: '/grid',
          isGrid: true,
        },
        {
          armId: 'control',
          sourceArmId: asString(control867['armId']) ?? 'ELG-C4-CONTROL',
          label: '对照臂（无网格）',
          fixturePath: 'control/fixture.json',
          journalPath: 'control/journal.json',
          finalStatePath: 'control/final-state.json',
          metrics: control867,
          metricsPointer: '/control',
          isGrid: false,
        },
      ],
    }),
  );

  }
  if (includes('conditional-20bp') || includes('conditional-50bp')) {
  const source893 = required('893');
  const report893 = readJsonPayload<Record<string, unknown>>(source893, 'report.json').value;
  const arms893 = isRecord(report893['arms']) ? (report893['arms'] as Record<string, unknown>) : {};
  for (const cost of [20, 50]) {
    if (!includes(`conditional-${cost}bp`)) continue;
    const armKeys = [`${cost}bp-grid`, `${cost}bp-control`];
    const specs: ConditionalArmSpec[] = armKeys.map((armKey) => {
      const arm = isRecord(arms893[armKey]) ? arms893[armKey] : {};
      const metrics = isRecord(arm['report']) ? (arm['report'] as Record<string, unknown>) : {};
      return {
        armId: armKey.endsWith('grid') ? 'grid' : 'control',
        sourceArmId: asString(metrics['armId']) ?? armKey,
        label: armKey.endsWith('grid') ? '网格臂' : '对照臂（无网格）',
        fixturePath: `cells/${armKey}/fixture.json`,
        journalPath: `cells/${armKey}/journal.json`,
        finalStatePath: `cells/${armKey}/final-state.json`,
        metrics,
        metricsPointer: `/arms/${armKey}/report`,
        isGrid: armKey.endsWith('grid'),
      };
    });
    const dailyRows = asArray(specs[0]!.metrics['daily']).filter(isRecord);
    add(
      buildConditionalProfile({
        profileId: `conditional-${cost}bp`,
        label: `固定8只条件网格 ${cost}bp`,
        description: `893接受的${cost}bp grid/control配对诊断；原8只、日期、费用与假设不变。`,
        sourceIds: ['893', '807'],
        source: source893,
        labels,
        evidence: newEvidence(),
        costBps: cost,
        strategyVersion: '893 cost robustness C0',
        cashTaxPolicy: `accepted 893 cell policy (${cost}bp)`,
        window: {
          startDate: asString(dailyRows[0]?.['sessionDate']) ?? '',
          endDate: asString(dailyRows[dailyRows.length - 1]?.['sessionDate']) ?? '',
          expectedSessionCount: dailyRows.length,
          basis: `the accepted 893 ${cost}bp daily rows of the grid arm`,
        },
        armSpecs: specs,
      }),
    );
  }

  }
  if (includes('signals-fixed100')) add(buildSignalsProfile(required('913'), newEvidence()));
  if (includes('facts-fixed100')) add(buildFactsProfile(required('960'), required('1004'), newEvidence()));
  if (includes('engineering-shares')) add(buildEngineeringProfile(required('1004'), newEvidence));
  if (includes('real-fixed100')) add(buildBlockedRealProfile(required('1004'), newEvidence()));

  const catalog: ResultsCatalog = {
    schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
    program: RESULTS_PRODUCT_PROGRAM,
    contractSha256: identity.contractSha256,
    schemaSha256: identity.schemaSha256,
    inputManifestSha256: identity.inputManifestSha256,
    preparedAt: identity.preparedAt,
    sources: [...sources.values()].map(sourceDescriptorOf).sort((left, right) => left.sourceId.localeCompare(right.sourceId)),
    profiles: profiles.sort((left, right) => left.profileId.localeCompare(right.profileId)),
    permissions: {
      productionDatabase: false,
      productionService: false,
      scheduler: false,
      mcp: false,
      orders: false,
      capital: false,
      deployment: false,
    },
  };

  return { catalog, cases };
}

export function prepareReadModel(input: PrepareInput): PreparedModel {
  const prepared = projectReadModel(input);
  prepared.sourceProof = verifyPreparedSourceProof(prepared, input.sources);
  return prepared;
}


/** The two-day acceptance fixture enters the same conditional preparation kernel as real sources. */
function projectConditionalSlice(input: { source: VerifiedSource; identity: PrepareIdentity }): PreparedModel {
  const document = readJsonPayload<Record<string, unknown>>(input.source, 'report.json').value;
  if (!isRecord(document['grid'])) throw new ResultsPrepareError('MINIMAL_FIXTURE_REPORT_INVALID', 'the fixture uses the same /grid report layout as the actual source');
  const report = document['grid'];
  const daily = asArray(report['daily']).filter(isRecord);
  if (daily.length !== 2) throw new ResultsPrepareError('MINIMAL_FIXTURE_WINDOW_INVALID', 'the engineering slice requires exactly two accepted rows');
  const sources = new Map([[input.source.pinned.sourceId, input.source]]);
  const built = buildConditionalProfile({ profileId: 'conditional-5bp', label: 'Two-day engineering fixture only', description: 'Synthetic fixture of the actual preparation kernel; not market evidence.', sourceIds: [input.source.pinned.sourceId], source: input.source, labels: new Map(), evidence: new CaseEvidence(pinnedDigests(sources)), costBps: 5, strategyVersion: 'synthetic-only', cashTaxPolicy: 'synthetic-only', window: { startDate: String(daily[0]!['sessionDate']), endDate: String(daily[1]!['sessionDate']), expectedSessionCount: 2, basis: 'two-day synthetic fixture' }, armSpecs: [{ armId: 'grid', sourceArmId: 'synthetic-arm', label: 'Synthetic only', fixturePath: 'grid/fixture.json', journalPath: 'grid/journal.json', finalStatePath: 'grid/final-state.json', metrics: report, metricsPointer: '/grid', isGrid: true }] });
  const catalog: ResultsCatalog = { schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION, program: RESULTS_PRODUCT_PROGRAM, contractSha256: input.identity.contractSha256, schemaSha256: input.identity.schemaSha256, inputManifestSha256: input.identity.inputManifestSha256, preparedAt: input.identity.preparedAt, sources: [sourceDescriptorOf(input.source)], profiles: [built.profile], permissions: { productionDatabase: false, productionService: false, scheduler: false, mcp: false, orders: false, capital: false, deployment: false } };
  const prepared: PreparedModel = { catalog, cases: built.cases };
  return prepared;
}

export function prepareConditionalSlice(input: { source: VerifiedSource; identity: PrepareIdentity }): PreparedModel {
  const prepared = projectConditionalSlice(input);
  prepared.sourceProof = verifyPreparedSourceProof(prepared, new Map([[input.source.pinned.sourceId, input.source]]));
  return prepared;
}

/** Offline source verification only. API requests never call this or open old originals. */
export function verifyPreparedSourceProof(prepared: PreparedModel, sources: Map<string, VerifiedSource>): { cases: number; evidenceLocations: number; scopedReferences: number; directMetrics: number } {
  const documents = new Map<string, unknown>(); let locations = 0; let references = 0; let directMetrics = 0;
  const read = (e: ResultsEvidence): { document: unknown; record: unknown; value: unknown } => {
    const source = sources.get(e.sourceId); if (source === undefined) throw new ResultsPrepareError('SOURCE_PROOF_SOURCE_UNKNOWN', 'evidence source is not a controller input');
    const key = e.sourceId + ':' + e.path;
    if (!documents.has(key)) documents.set(key, e.format === 'JSONL' ? readJsonlPayload<unknown>(source, e.path).records.map(r => r.value) : readJsonPayload<unknown>(source, e.path).value);
    const document = documents.get(key); let record = document;
    if (e.format === 'JSONL') { if (!Array.isArray(document) || e.recordIndex === null || !Number.isSafeInteger(e.recordIndex) || e.recordIndex < 0 || e.recordIndex >= document.length) throw new ResultsPrepareError('SOURCE_PROOF_RECORD_INVALID', 'physical JSONL record is absent'); record = document[e.recordIndex]; }
    else if (e.recordIndex !== null) throw new ResultsPrepareError('SOURCE_PROOF_RECORD_INVALID', 'JSON evidence cannot carry a record number');
    return { document, record, value: resolveJsonPointer(record, e.pointer) };
  };
  const sameValue = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true;
    if (typeof a === 'number' && Number.isSafeInteger(a) && typeof b === 'string' && /^-?(?:0|[1-9][0-9]*)$/.test(b)) return BigInt(a) === BigInt(b);
    if (typeof b === 'number' && Number.isSafeInteger(b) && typeof a === 'string' && /^-?(?:0|[1-9][0-9]*)$/.test(a)) return BigInt(a) === BigInt(b);
    return false;
  };
  for (const entry of prepared.cases) {
    const evidence = new Map(entry.data.evidence.map(e => [e.id, e])); const resolved = new Map<string, ReturnType<typeof read>>();
    for (const e of entry.data.evidence) { if (resolved.has(e.id)) throw new ResultsPrepareError('SOURCE_PROOF_DUPLICATE_EVIDENCE', 'case repeats an evidence key'); resolved.set(e.id, read(e)); locations++; }
    for (const arm of entry.data.arms) {
      const assertScope = (e: ResultsEvidence, data: ReturnType<typeof read>, context: { date?: string; exactDate?: boolean }): void => {
        if (entry.profileId.startsWith('conditional-') && (e.sourceId === '867' || e.sourceId === '893')) {
          const cell = entry.profileId.slice('conditional-'.length) + '-' + arm.armId;
          const pathPrefix = e.sourceId === '867' ? arm.armId + '/' : 'cells/' + cell + '/';
          const reportPrefix = e.sourceId === '867' ? '/' + arm.armId : '/arms/' + cell + '/report';
          if (e.path === 'report.json') { if (e.pointer !== reportPrefix && !e.pointer.startsWith(reportPrefix + '/')) throw new ResultsPrepareError('SOURCE_PROOF_ARM_MISMATCH', 'conditional report evidence refers to another arm'); }
          else if (!e.path.startsWith(pathPrefix)) throw new ResultsPrepareError('SOURCE_PROOF_ARM_MISMATCH', 'conditional source path refers to another arm');
          if (context.date !== undefined) {
            let sourceDate: string | null = null;
            if (e.path === 'report.json') { const match = /^(.+\/daily\/(?:0|[1-9][0-9]*))(?:\/|$)/.exec(e.pointer); if (match !== null) { const row = resolveJsonPointer(data.document, match[1]!); if (isRecord(row)) sourceDate = asString(row['sessionDate']); } }
            else if (e.path.endsWith('/fixture.json')) { const match = /^\/sessions\/(0|[1-9][0-9]*)(?:\/|$)/.exec(e.pointer); if (match !== null) { const row = resolveJsonPointer(data.document, '/sessions/' + match[1]); if (isRecord(row)) sourceDate = asString(row['sessionDate']); } }
            else if (e.path.endsWith('/journal.json')) { const match = /^\/events\/(0|[1-9][0-9]*)(?:\/|$)/.exec(e.pointer); if (match !== null) { const row = resolveJsonPointer(data.document, '/events/' + match[1]); if (isRecord(row)) sourceDate = asString(row['sessionDate']); } }
            if (sourceDate !== null && (context.exactDate ? sourceDate !== context.date : sourceDate > context.date)) throw new ResultsPrepareError('SOURCE_PROOF_DATE_MISMATCH', 'an accepted source date is outside this exact row/as-of prefix');
          }

        }
        if (entry.profileId === 'engineering-shares' && e.sourceId === '1004') {
          let sourceArm: Record<string, unknown> | null = null;
          if (e.format === 'JSONL') { if (!isRecord(data.record) || data.record['fixtureId'] !== entry.caseId || data.record['armId'] !== arm.armId) throw new ResultsPrepareError('SOURCE_PROOF_ENGINEERING_SCOPE_MISMATCH', 'JSONL source record belongs to another fixture/arm'); sourceArm = data.record; }
          else if (e.path === 'report.json') { const match = /^\/arms\/(0|[1-9][0-9]*)(?:\/|$)/.exec(e.pointer); const rows = isRecord(data.document) ? asArray(data.document['arms']) : []; const row = match === null ? null : rows[Number(match[1])]; if (!isRecord(row) || row['fixtureId'] !== entry.caseId || row['armId'] !== arm.armId) throw new ResultsPrepareError('SOURCE_PROOF_ENGINEERING_SCOPE_MISMATCH', 'report source is not localized to this fixture/arm'); sourceArm = row; }
          else if (e.path === 'inputs.json') { const match = /^\/fixtures\/(0|[1-9][0-9]*)(?:\/|$)/.exec(e.pointer); const rows = isRecord(data.document) ? asArray(data.document['fixtures']) : []; const row = match === null ? null : rows[Number(match[1])]; if (!isRecord(row) || row['fixtureId'] !== entry.caseId) throw new ResultsPrepareError('SOURCE_PROOF_ENGINEERING_SCOPE_MISMATCH', 'input source is not localized to this fixture'); }
          if (context.exactDate && context.date !== undefined && isRecord(data.value) && typeof data.value['date'] === 'string' && data.value['date'] !== context.date) throw new ResultsPrepareError('SOURCE_PROOF_DATE_MISMATCH', 'report point evidence belongs to another date');
          if (context.date !== undefined && e.format === 'JSONL' && sourceArm !== null) { const date = asString(sourceArm['date']) ?? asString(sourceArm['decisionDate']); if (date !== context.date) throw new ResultsPrepareError('SOURCE_PROOF_DATE_MISMATCH', 'JSONL reference belongs to another date'); }
        }
        if (entry.profileId === 'signals-fixed100' && e.format === 'JSONL' && isRecord(data.record) && (data.record['armId'] !== arm.armId || (context.date !== undefined && data.record['date'] !== context.date))) throw new ResultsPrepareError('SOURCE_PROOF_SIGNAL_SCOPE_MISMATCH', 'signal reference belongs to another arm/date');
      };
      const walk = (object: unknown, context: { date?: string; exactDate?: boolean } = {}): void => {
        if (Array.isArray(object)) { for (const item of object) walk(item, context); return; }
        if (!isRecord(object)) return;
        const date = asString(object['date']); const next = date === null ? { ...context, exactDate: false } : { date, exactDate: !('ownedQty' in object) };
        for (const ref of asArray(object['sourceRefs'])) { if (typeof ref !== 'string') throw new ResultsPrepareError('SOURCE_PROOF_REF_INVALID', 'invalid evidence reference'); const e = evidence.get(ref); const value = resolved.get(ref); if (e === undefined || value === undefined) throw new ResultsPrepareError('SOURCE_PROOF_REF_MISSING', 'source reference is not in this case'); assertScope(e, value, next); references++; }
        if (typeof object['key'] === 'string' && 'unit' in object && object['value'] !== null && object['derivationId'] === null) {
          const refs = asArray(object['sourceRefs']); if (!refs.some(id => typeof id === 'string' && resolved.has(id) && sameValue(object['value'], resolved.get(id)!.value))) throw new ResultsPrepareError('SOURCE_PROOF_METRIC_VALUE_MISMATCH', 'a direct metric does not equal its exact source field: ' + object['key']); directMetrics++;
        }
        for (const [key, value] of Object.entries(object)) if (key !== 'sourceRefs' && key !== 'derivations') walk(value, next);
        for (const d of asArray(object['derivations']).filter(isRecord)) for (const ref of asArray(d['sourceRefs'])) { if (typeof ref !== 'string' || !resolved.has(ref)) throw new ResultsPrepareError('SOURCE_PROOF_REF_MISSING', 'derivation input is not in this case'); assertScope(evidence.get(ref)!, resolved.get(ref)!, {}); references++; }
      };
      walk(arm);
    }
  }
  // Bind every fixed display field AND its precise source/derivation input set to a fresh
  // read-only projection of pinned originals. No economic producer or engine is invoked.
  // Independent original-value acceptance checks separately test the projection's correctness.
  const selected = new Set(prepared.cases.map(entry => entry.profileId));
  const identity: PrepareIdentity = prepared.catalog;
  const expected = sources.size === 1 && selected.size === 1 && selected.has('conditional-5bp')
    ? projectConditionalSlice({ source: sources.values().next().value!, identity })
    : projectReadModel({ identity, sources }, selected);
  const expectedCases = new Map(expected.cases.map(entry => [entry.profileId + ':' + entry.caseId, entry]));
  const mismatch = (actual: unknown, original: unknown, path: string): string | null => {
    if (Object.is(actual, original)) return null;
    if (Array.isArray(actual) && Array.isArray(original)) {
      if (actual.length !== original.length) return path + '/length';
      for (let index = 0; index < actual.length; index++) { const at = mismatch(actual[index], original[index], path + '/' + index); if (at !== null) return at; }
      return null;
    }
    if (isRecord(actual) && isRecord(original)) {
      const a = Object.keys(actual).sort(), b = Object.keys(original).sort();
      if (a.length !== b.length || a.some((key, index) => key !== b[index])) return path + '/keys';
      for (const key of a) { const at = mismatch(actual[key], original[key], path + '/' + key.replace(/~/g, '~0').replace(/\//g, '~1')); if (at !== null) return at; }
      return null;
    }
    return path;
  };
  for (const profileId of selected) {
    const at = mismatch(prepared.catalog.profiles.find(profile => profile.profileId === profileId), expected.catalog.profiles.find(profile => profile.profileId === profileId), '/profiles/' + profileId);
    if (at !== null) throw new ResultsPrepareError('SOURCE_PROOF_FIELD_LINEAGE_MISMATCH', 'profile interpretation differs from pinned projection at ' + at);
  }
  for (const entry of prepared.cases) {
    const original = expectedCases.get(entry.profileId + ':' + entry.caseId);
    if (original === undefined) throw new ResultsPrepareError('SOURCE_PROOF_CASE_UNKNOWN', 'the selected case is absent from pinned originals');
    const at = mismatch(entry, original, '/' + entry.profileId + '/' + entry.caseId);
    if (at !== null) throw new ResultsPrepareError('SOURCE_PROOF_FIELD_LINEAGE_MISMATCH', 'display value or exact source/derivation scope differs from pinned projection at ' + at);
  }
  return { cases: prepared.cases.length, evidenceLocations: locations, scopedReferences: references, directMetrics };
}
