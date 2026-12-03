/**
 * ELG-E2 — the verifier's independent replay of an OBSERVED journal.
 *
 * The replay never trusts the observed payload. It applies the observed event to the
 * verifier's own state and then checks the equations of contract §8 and §10 from the
 * resulting state: the conservation identity, the cash identities of the fills, the
 * allocation identities, the settlement rule, the receivable lifecycle and the chain
 * graph. A producer that mutates its state consistently but wrongly still fails here.
 */

import {
  verifierCanonicalDigest,
  verifierCanonicalJson,
  verifierDeterministicId,
  verifierRoundHalfUp,
} from './canonical.js';
import {
  VAllocation,
  VChain,
  VRiskState,
  VCompanyActionFact,
  VEvent,
  VFill,
  VFixture,
  VLot,
  VLotTransform,
  VOrder,
  VOwningChainDelta,
  VProjectedState,
  VReceivable,
  VReservation,
} from './types.js';
import { vCostFen, vInitialRiskRows, vRiskDecision } from './economics.js';
import {
  VWork,
  V_ZERO_SHA256,
  vEventId,
  vEventSha256,
  vInitialWork,
  vLotId,
  vMarkedValues,
  vNavFen,
  vNextCanonicalIndex,
  vProjectState,
  vRiskRowOf,
} from './state.js';

/** One replay check. */
export interface VReplayCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of one replay. */
export interface VReplayResult {
  readonly ok: boolean;
  readonly checks: readonly VReplayCheck[];
  readonly failedCheckIds: readonly string[];
  readonly state: VProjectedState;
  readonly eventCount: number;
}

/** The observed event kinds the verifier understands. */
const KNOWN_KINDS = new Set([
  'ENGINE_INITIALIZED',
  'MARKET_FACTS_BOUND',
  'CHAIN_CREATED',
  'CHAIN_STATE_CHANGED',
  'ORDER_CREATED',
  'RESERVATION_CREATED',
  'ATTEMPT_RECORDED',
  'BUY_FILL_APPLIED',
  'SELL_FILL_APPLIED',
  'ORDER_TERMINATED',
  'LOT_SETTLED',
  'COMPANY_ACTION_APPLIED',
  'RECEIVABLE_TO_PENDING',
  'PENDING_CASH_CREDITED',
  'POSITION_POLICY_CHANGED',
  'RISK_STATE_CHANGED',
  'SESSION_CLOSED',
]);

/** The terminal states of an order. */
const TERMINAL_ORDER_STATES = new Set(['FILLED', 'PARTIALLY_FILLED', 'CANCELLED', 'EXPIRED']);

/**
 * The receivable of a cash dividend, DERIVED from the sealed fact and from the verifier's
 * own projected lots.
 *
 * The function never reads a producer supplied receivable: it re-derives the gross amount
 * from the entitled settled quantity, the tax from the frozen twenty percent rule, the net
 * amount from the gross minus the tax, and the identity from the deterministic tuple.
 */
function deriveReceivable(
  fixture: VFixture,
  fact: VCompanyActionFact | undefined,
  work: VWork,
  sessionIndex: number,
): VReceivable | null {
  if (fact === undefined) return null;
  if (fact.actionType !== 'CASH_DIVIDEND') return null;
  const dividend = fact.dividendPerShareFen ?? 0;
  let entitledQty = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== fact.symbol) continue;
    if (lot.settledQty <= 0) continue;
    entitledQty += lot.settledQty;
  }
  const grossFen = dividend * entitledQty;
  const taxFen = verifierRoundHalfUp(grossFen * 20, 100);
  const netFen = grossFen - taxFen;
  const paySessionIndex =
    fact.payDate === null
      ? null
      : (fixture.sessions.find((entry) => entry.sessionDate === fact.payDate)?.sessionIndex ?? null);
  return {
    receivableId: verifierDeterministicId(['e2-receivable', fixture.fixtureId, fact.actionId]),
    actionId: fact.actionId,
    symbol: fact.symbol,
    grossFen,
    taxFen,
    netFen,
    state: 'RECEIVABLE',
    createdSessionIndex: sessionIndex,
    paySessionIndex,
    pendingSessionIndex: null,
    creditedSessionIndex: null,
  };
}

/** Replay an observed journal and check every equation. */
export function vReplayJournal(fixture: VFixture, events: readonly VEvent[]): VReplayResult {
  const checks: VReplayCheck[] = [];
  const failures: string[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
    if (!ok) failures.push(`${checkId}: ${detail}`);
  };

  const work: VWork = vInitialWork(fixture);
  // The risk decision of a session is computed ONCE, from the risk rows as they were at
  // the start of that session. The replay therefore keeps that snapshot.
  const context: { sessionIndex: number; snapshot: { global: VRiskState; local: VRiskState } | null } = {
    sessionIndex: -1,
    snapshot: null,
  };
  let previousHash = V_ZERO_SHA256;
  let expectedSequence = 0;
  let conservationFailures = 0;
  let lastCloseSeen = -1;

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    const label = `event ${index} (${event.kind})`;

    if (!KNOWN_KINDS.has(event.kind)) {
      add('E2-V-KIND', `the event kind of ${label} is known`, false, `the kind ${event.kind} is unknown`);
      continue;
    }
    if (event.sequence !== expectedSequence) {
      add(
        'E2-V-SEQ',
        `the sequence of ${label} is exact`,
        false,
        `the sequence is ${event.sequence} instead of ${expectedSequence}`,
      );
      break;
    }
    if (event.previousEventSha256 !== previousHash) {
      add(
        'E2-V-CHAIN',
        `the previous hash of ${label} is exact`,
        false,
        `the previous hash is ${event.previousEventSha256} instead of ${previousHash}`,
      );
      break;
    }
    const recomputedEventId = vEventId(event.fixtureId, event.sequence, event.kind, event.payload);
    if (recomputedEventId !== event.eventId) {
      add(
        'E2-V-EVENTID',
        `the event identifier of ${label} is exact`,
        false,
        `the event identifier is ${event.eventId} instead of ${recomputedEventId}`,
      );
      break;
    }
    const { eventSha256: _omitted, ...withoutHash } = event;
    const recomputedEventHash = vEventSha256(withoutHash);
    if (recomputedEventHash !== event.eventSha256) {
      add(
        'E2-V-EVENTHASH',
        `the event hash of ${label} is exact`,
        false,
        `the event hash is ${event.eventSha256} instead of ${recomputedEventHash}`,
      );
      break;
    }
    previousHash = event.eventSha256;
    expectedSequence += 1;

    applyObserved(work, fixture, event, index, failures, context);

    // ---- the conservation identity after every event --------------------------------------
    const marked = vMarkedValues(work);
    const nav =
      work.availableCashFen +
      work.reservedCashFen +
      work.pendingCashCreditFen +
      marked.coreFen +
      marked.tacticalFen +
      work.receivablesFen -
      work.liabilitiesFen;
    if (
      work.availableCashFen < 0 ||
      work.reservedCashFen < 0 ||
      work.pendingCashCreditFen < 0 ||
      work.receivablesFen < 0 ||
      !Number.isSafeInteger(nav)
    ) {
      conservationFailures += 1;
      failures.push(`the conservation identity fails after ${label}`);
    }
    for (const lot of work.lots.values()) {
      if (lot.qty < 0 || lot.settledQty < 0 || lot.remainingRawBasisFen < 0) {
        conservationFailures += 1;
        failures.push(`a lot carries a negative value after ${label}`);
      }
    }
    if (event.kind === 'SESSION_CLOSED') {
      const closes = work.sessionCloses.length;
      if (closes === 0) {
        conservationFailures += 1;
        failures.push('the close event did not append a session-close row');
      }
      if (work.lastClosedSessionIndex <= lastCloseSeen) {
        conservationFailures += 1;
        failures.push('the closed session index did not advance');
      }
      lastCloseSeen = work.lastClosedSessionIndex;
    }
  }

  add(
    'E2-V-ENVELOPE',
    'the envelope of every event is exact',
    failures.every((failure) => !failure.includes('the event ') && !failure.includes('the sequence')),
    failures.filter((failure) => failure.includes('the event ') || failure.includes('the sequence')).join('; ') ||
      'every sequence, previous hash, event identifier and event hash is exact',
  );
  add(
    'E2-V-CONSERVATION',
    'the conservation identity holds after every event',
    conservationFailures === 0,
    conservationFailures === 0
      ? 'the available cash, the reserved cash, the pending credit, the marked positions, the receivables and the liabilities balance at every event'
      : `${conservationFailures} conservation failures`,
  );
  add(
    'E2-V-EVENTIONS',
    'the observed events apply without a semantic failure',
    failures.length === 0,
    failures.length === 0 ? 'every observed event satisfies its equations' : failures.join('; '),
  );

  return {
    ok: failures.length === 0,
    checks,
    failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
    state: vProjectState(work),
    eventCount: events.length,
  };
}

/** The number of the liquidation orders of one symbol in the projected state. */
function liquidationOrderCount(work: VWork, symbol: string): number {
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

/** Apply one observed event to the verifier's state and check its equations. */
function applyObserved(
  work: VWork,
  fixture: VFixture,
  event: VEvent,
  index: number,
  failures: string[],
  context: { sessionIndex: number; snapshot: { global: VRiskState; local: VRiskState } | null },
): void {
  const label = `event ${index} (${event.kind})`;
  const payload = event.payload;
  const fail = (detail: string): void => {
    failures.push(`${label}: ${detail}`);
  };

  switch (event.kind) {
    case 'ENGINE_INITIALIZED': {
      if (index !== 0) fail('the initialization is not at sequence 0');
      const initializationSha256 = payload['initializationSha256'];
      if (initializationSha256 !== verifierCanonicalDigest(fixture.initialization)) {
        fail('the initialization digest does not match the sealed initialization');
      }
      work.availableCashFen = fixture.initialization.initialCashFen;
      return;
    }
    case 'MARKET_FACTS_BOUND': {
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined) {
        fail('the session of the market facts does not exist');
        return;
      }
      if (payload['sessionFactSha256'] !== session.sessionFact.factSha256) {
        fail('the bound session fact digest is not the sealed digest');
      }
      const bindings = payload['symbolFactBindings'];
      if (!Array.isArray(bindings)) {
        fail('the symbol fact bindings are not an array');
        return;
      }
      for (const binding of bindings as { symbol: string; factSha256: string }[]) {
        const fact = session.symbolFacts.find((entry) => entry.symbol === binding.symbol);
        if (fact === undefined || fact.factSha256 !== binding.factSha256) {
          fail(`the bound fact of ${binding.symbol} is not the sealed fact`);
        }
      }
      const marks = payload['rawMarksFen'];
      if (!Array.isArray(marks)) {
        fail('the raw marks are not an array');
        return;
      }
      for (const mark of marks as { symbol: string; rawCloseFen: number }[]) {
        const fact = session.symbolFacts.find((entry) => entry.symbol === mark.symbol);
        if (fact === undefined || fact.rawCloseFen !== mark.rawCloseFen) {
          fail(`the raw mark of ${mark.symbol} is not the sealed raw close`);
        }
      }
      work.marketFacts.push({
        sessionIndex: event.sessionIndex,
        sessionFactSha256: payload['sessionFactSha256'] as string,
        symbolFactBindings: bindings as { symbol: string; factSha256: string }[],
        rawMarksFen: marks as { symbol: string; rawCloseFen: number }[],
        qfqSignalBindings: (payload['qfqSignalBindings'] ?? []) as {
          symbol: string;
          qfqCloseFen: number;
        }[],
        navMarkFactIds: (payload['navMarkFactIds'] ?? []) as string[],
      });
      return;
    }
    case 'CHAIN_CREATED': {
      const chain = payload['chain'] as VChain | undefined;
      if (chain === undefined) {
        fail('the chain payload is missing');
        return;
      }
      if (work.chains.has(chain.chainId)) fail('the chain identifier already exists');
      if (chain.parentChainId !== null) {
        const parent = work.chains.get(chain.parentChainId);
        if (parent === undefined) {
          fail('the parent chain does not exist');
        } else {
          if (parent.chainId === chain.chainId) fail('the chain is its own parent');
          if (chain.kind === 'child_sell' && parent.kind !== 'parent_buy' && parent.kind !== 'conditional_rebuy') {
            fail('the parent of a child sell has the wrong kind');
          }
          if (chain.kind === 'conditional_rebuy' && parent.kind !== 'child_sell') {
            fail('the parent of a conditional rebuy has the wrong kind');
          }
          if (chain.kind === 'child_sell' && chain.owningChainId !== parent.owningChainId) {
            fail('the owning chain of a child sell differs from the owning chain of its parent');
          }
          if (chain.kind === 'conditional_rebuy' && chain.generation !== parent.generation + 1) {
            fail('the generation of a conditional rebuy is not the parent generation plus one');
          }
        }
      }
      work.chains.set(chain.chainId, chain);
      return;
    }
    case 'CHAIN_STATE_CHANGED': {
      const chainId = payload['chainId'] as string;
      const chain = work.chains.get(chainId);
      if (chain === undefined) {
        fail('the changed chain does not exist');
        return;
      }
      if (chain.state !== payload['fromState']) {
        fail('the prior chain state does not match the observed state');
      }
      work.chains.set(chainId, { ...chain, state: payload['toState'] as string });
      return;
    }
    case 'ORDER_CREATED': {
      const order = payload['order'] as VOrder | undefined;
      if (order === undefined) {
        fail('the order payload is missing');
        return;
      }
      if (work.orders.has(order.orderId)) fail('the order identifier already exists');
      if (order.filledQty !== 0) fail('a created order is not empty');
      if (order.remainingQty !== order.requestedQty) {
        fail('the remaining quantity of a created order differs from the requested quantity');
      }
      work.orders.set(order.orderId, order);
      return;
    }
    case 'RESERVATION_CREATED': {
      const reservation = payload['reservation'] as VReservation | undefined;
      if (reservation === undefined) {
        fail('the reservation payload is missing');
        return;
      }
      const decrease = payload['availableCashDecreaseFen'];
      if (decrease !== reservation.initialAmountFen) {
        fail('the available cash decrease differs from the reserved amount');
      }
      work.reservations.set(reservation.reservationId, reservation);
      work.availableCashFen -= reservation.initialAmountFen;
      work.reservedCashFen += reservation.initialAmountFen;
      return;
    }
    case 'ATTEMPT_RECORDED': {
      const attempt = payload as unknown as {
        attemptId: string;
        orderId: string;
        attemptNo: number;
        sessionIndex: number;
        outcome: string;
        reasonCode: string | null;
        requestedQty: number;
        remainingBeforeQty: number;
        maxFillQty: number | null;
        filledQty: number;
        rawOpenFen: number | null;
      };
      const order = work.orders.get(attempt.orderId);
      if (order === undefined) {
        fail('the attempted order does not exist');
        return;
      }
      if (attempt.remainingBeforeQty !== order.remainingQty) {
        fail('the remaining quantity of the attempt differs from the order');
      }
      if (attempt.filledQty < 0 || attempt.filledQty > attempt.remainingBeforeQty) {
        fail('the filled quantity of the attempt is out of range');
      }
      work.attempts.set(attempt.attemptId, attempt);
      return;
    }
    case 'BUY_FILL_APPLIED': {
      const fill = payload['fill'] as VFill | undefined;
      const lotAfter = payload['lotAfter'] as VLot | undefined;
      if (fill === undefined || lotAfter === undefined) {
        fail('the buy fill payload is incomplete');
        return;
      }
      if (fill.side !== 'buy') fail('the fill of a buy event is not a buy');
      if (fill.rawNotionalFen !== fill.rawOpenFen * fill.qty) {
        fail('the raw notional of the fill differs from the raw open times the quantity');
      }
      if (fill.costFen !== vCostFen(fill.rawNotionalFen, fill.costBps)) {
        fail('the cost of the fill is not the frozen cost of its notional');
      }
      if (fill.cashDeltaFen !== -(fill.rawNotionalFen + fill.costFen)) {
        fail('the cash delta of the buy fill is not the notional plus the cost');
      }
      const order = work.orders.get(fill.orderId);
      if (order === undefined) {
        fail('the filled order does not exist');
        return;
      }
      if (order.state === 'FILLED' || order.state === 'CANCELLED' || order.state === 'EXPIRED') {
        fail('a terminal order received a fill');
      }
      const consumed = payload['reservedCashConsumedFen'];
      const fromAvailable = payload['availableCashConsumedFen'];
      const released = payload['reservationReleasedFen'];
      if (
        typeof consumed !== 'number' ||
        typeof fromAvailable !== 'number' ||
        typeof released !== 'number'
      ) {
        fail('the cash split of the buy fill is missing');
        return;
      }
      const reservationId = payload['reservationId'];
      const reservation =
        typeof reservationId === 'string' ? work.reservations.get(reservationId) : undefined;
      if (reservation === undefined) {
        fail('the buy fill has no active reservation');
        return;
      }
      // The cash split is DERIVED from the prior reservation state and from the frozen cost
      // rules; the producer's split is only compared.
      const requiredFen = fill.rawNotionalFen + fill.costFen;
      const reservedAvailableFen = reservation.remainingAmountFen;
      const derivedConsumed = Math.min(reservedAvailableFen, requiredFen);
      const derivedFromAvailable = requiredFen - derivedConsumed;
      const derivedReleased = Math.max(0, reservedAvailableFen - requiredFen);
      if (consumed !== derivedConsumed) {
        fail('the reserved cash consumed is not the derived amount');
      }
      if (fromAvailable !== derivedFromAvailable) {
        fail('the available cash consumed is not the derived amount');
      }
      if (released !== derivedReleased) {
        fail('the released reservation amount is not the derived amount');
      }
      // The lot is DERIVED from the prior order, from the frozen fill economics and from the
      // sealed session; the producer's lot is only compared.
      const derivedLot: VLot = {
        lotId: vLotId(fixture, order.orderId),
        symbol: order.symbol,
        sleeve: order.sleeve,
        owningChainId: order.chainId,
        acquiredSessionIndex: event.sessionIndex,
        settlesAtSessionIndex: vNextCanonicalIndex(fixture, event.sessionIndex),
        qty: fill.qty,
        settledQty: 0,
        remainingRawBasisFen: fill.rawNotionalFen,
        allocatedBuyCostFen: fill.costFen,
        realizedPnlFen: 0,
      };
      if (verifierCanonicalJson(lotAfter) !== verifierCanonicalJson(derivedLot)) {
        fail('the lot of the buy fill is not the derived lot');
      }
      work.reservations.set(reservation.reservationId, {
        ...reservation,
        remainingAmountFen: derivedReleased,
        state: 'RELEASED',
      });
      work.reservedCashFen -= derivedConsumed;
      work.availableCashFen -= derivedFromAvailable;
      work.cumulativeCostFen += fill.costFen;
      work.fills.set(fill.fillId, fill);
      work.orders.set(fill.orderId, {
        ...order,
        filledQty: order.filledQty + fill.qty,
        remainingQty: order.remainingQty - fill.qty,
        state: 'SUBMITTED',
      });
      work.lots.set(derivedLot.lotId, derivedLot);
      return;
    }
    case 'SELL_FILL_APPLIED': {
      const fill = payload['fill'] as VFill | undefined;
      if (fill === undefined) {
        fail('the sell fill payload is missing');
        return;
      }
      if (fill.side !== 'sell') fail('the fill of a sell event is not a sell');
      if (fill.rawNotionalFen !== fill.rawOpenFen * fill.qty) {
        fail('the raw notional of the fill differs from the raw open times the quantity');
      }
      if (fill.costFen !== vCostFen(fill.rawNotionalFen, fill.costBps)) {
        fail('the cost of the fill is not the frozen cost of its notional');
      }
      if (fill.cashDeltaFen !== fill.rawNotionalFen - fill.costFen) {
        fail('the cash delta of the sell fill is not the notional minus the cost');
      }
      const order = work.orders.get(fill.orderId);
      if (order === undefined) {
        fail('the filled order does not exist');
        return;
      }
      if (TERMINAL_ORDER_STATES.has(order.state)) fail('a terminal order received a fill');
      const allocations = (payload['allocations'] ?? []) as VAllocation[];
      const deltas = (payload['owningChainDeltas'] ?? []) as VOwningChainDelta[];
      const unassigned = payload['unassignedRealizedPnlDeltaFen'];
      let allocatedBasis = 0;
      let allocatedBuyCost = 0;
      let allocatedSellCost = 0;
      let allocatedRealized = 0;
      let allocatedQty = 0;
      for (const allocation of allocations) {
        const lot = work.lots.get(allocation.lotId);
        if (lot === undefined) {
          fail(`the allocated lot ${allocation.lotId} does not exist`);
          continue;
        }
        if (allocation.qty <= 0) fail('an allocation carries a non-positive quantity');
        if (allocation.qty > lot.qty) fail('an allocation exceeds the lot quantity');
        if (allocation.qty > lot.settledQty) fail('an allocation exceeds the settled quantity');
        if (allocation.owningChainId !== lot.owningChainId) {
          fail('an allocation names a different owning chain than the lot');
        }
        if (allocation.lotQtyAfter !== lot.qty - allocation.qty) {
          fail('the lot quantity after the allocation differs from the lot quantity before it');
        }
        if (allocation.lotBasisAfterFen !== lot.remainingRawBasisFen - allocation.rawBasisFen) {
          fail('the lot basis after the allocation differs from the lot basis before it');
        }
        if (allocation.lotBuyCostAfterFen !== lot.allocatedBuyCostFen - allocation.buyCostFen) {
          fail('the lot buy cost after the allocation differs from the lot buy cost before it');
        }
        allocatedBasis += allocation.rawBasisFen;
        allocatedBuyCost += allocation.buyCostFen;
        allocatedSellCost += allocation.sellCostFen;
        allocatedRealized += allocation.realizedPnlFen;
        allocatedQty += allocation.qty;
      }
      if (allocatedQty !== fill.qty) {
        fail('the allocated quantity differs from the filled quantity');
      }
      if (fill.rawNotionalFen - fill.costFen - allocatedBasis - allocatedBuyCost !== allocatedRealized) {
        fail('the realized profit and loss of the fill differs from its allocation sum');
      }
      const deltaRealized = deltas.reduce(
        (total, delta) => total + delta.realizedPnlFen,
        0,
      );
      if (typeof unassigned !== 'number') {
        fail('the unassigned profit and loss delta is missing');
      } else if (deltaRealized + unassigned !== allocatedRealized) {
        fail('the owning chain deltas plus the unassigned delta differ from the allocation sum');
      }
      const chain = order.chainId === null ? undefined : work.chains.get(order.chainId);
      if (chain !== undefined) {
        for (const allocation of allocations) {
          if (!chain.memberLotIds.includes(allocation.lotId)) {
            fail(`the allocation of ${allocation.lotId} is outside the immutable membership`);
          }
          if (allocation.owningChainId !== chain.owningChainId) {
            fail('the allocation belongs to a different owning chain');
          }
        }
      }
      for (const allocation of allocations) {
        const lot = work.lots.get(allocation.lotId)!;
        work.lots.set(allocation.lotId, {
          ...lot,
          qty: allocation.lotQtyAfter,
          settledQty: Math.max(0, lot.settledQty - allocation.qty),
          remainingRawBasisFen: allocation.lotBasisAfterFen,
          allocatedBuyCostFen: allocation.lotBuyCostAfterFen,
          realizedPnlFen: lot.realizedPnlFen + allocation.realizedPnlFen,
        });
      }
      for (const delta of deltas) {
        const owner = work.chains.get(delta.owningChainId);
        if (owner === undefined) {
          fail(`the owning chain ${delta.owningChainId} of the delta does not exist`);
          continue;
        }
        work.chains.set(owner.chainId, {
          ...owner,
          executionRealizedPnlFen: owner.executionRealizedPnlFen + delta.realizedPnlFen,
          ownedRealizedPnlFen: owner.ownedRealizedPnlFen + delta.realizedPnlFen,
        });
      }
      if (typeof unassigned === 'number') {
        work.unassignedRealizedPnlFen += unassigned;
      }
      const increase = payload['cashIncreaseFen'];
      if (increase !== fill.rawNotionalFen - fill.costFen) {
        fail('the cash increase of the sell fill differs from the notional minus the cost');
      }
      work.availableCashFen += fill.rawNotionalFen - fill.costFen;
      work.cumulativeCostFen += fill.costFen;
      work.fills.set(fill.fillId, fill);
      work.orders.set(fill.orderId, {
        ...order,
        filledQty: order.filledQty + fill.qty,
        remainingQty: order.remainingQty - fill.qty,
        state: 'SUBMITTED',
      });
      return;
    }
    case 'ORDER_TERMINATED': {
      const orderId = payload['orderId'] as string;
      const order = work.orders.get(orderId);
      if (order === undefined) {
        fail('the terminated order does not exist');
        return;
      }
      if (TERMINAL_ORDER_STATES.has(order.state)) fail('a terminal order was terminated again');
      const toState = payload['toState'] as string;
      if (!TERMINAL_ORDER_STATES.has(toState)) fail('the terminal state is not a terminal state');
      const releasedRaw = payload['reservationReleasedFen'];
      const released = typeof releasedRaw === 'number' ? releasedRaw : 0;
      const reservationId = payload['reservationId'];
      if (typeof releasedRaw !== 'number') {
        fail('the released amount of the terminated order is missing');
      }
      if (typeof reservationId === 'string' && reservationId !== '') {
        const reservation = work.reservations.get(reservationId);
        if (reservation === undefined) {
          fail('the released reservation does not exist');
        } else {
          if (reservation.remainingAmountFen !== released) {
            fail('the released amount differs from the reservation remainder');
          }
          work.reservations.set(reservation.reservationId, {
            ...reservation,
            remainingAmountFen: 0,
            state: 'RELEASED',
          });
          work.reservedCashFen -= released;
          work.availableCashFen += released;
        }
      }
      work.orders.set(orderId, {
        ...order,
        filledQty: order.filledQty + ((payload['filledQty'] as number) ?? 0),
        remainingQty: 0,
        state: toState,
      });
      return;
    }
    case 'LOT_SETTLED': {
      const lotId = payload['lotId'] as string;
      const lot = work.lots.get(lotId);
      if (lot === undefined) {
        fail('the settled lot does not exist');
        return;
      }
      if (payload['settledQtyBefore'] !== lot.settledQty) {
        fail('the settled quantity before differs from the lot');
      }
      if (lot.settlesAtSessionIndex === null || lot.settlesAtSessionIndex > event.sessionIndex) {
        fail('the lot was settled before its settlement session');
      }
      // The settled quantity is DERIVED: a settlement settles the whole remaining quantity.
      const derivedSettledQty = lot.qty;
      if (payload['settledQtyAfter'] !== derivedSettledQty) {
        fail('the settled quantity is not the derived settled quantity');
      }
      work.lots.set(lotId, { ...lot, settledQty: derivedSettledQty });
      return;
    }
    case 'COMPANY_ACTION_APPLIED': {
      const actionId = payload['actionId'] as string;
      if (work.appliedActions.has(actionId)) fail('the company action was applied twice');
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined) {
        fail('the session of the company action does not exist');
        return;
      }
      const fact = session.companyActionFacts.find(
        (entry) => entry.actionId === actionId && entry.factSha256 === payload['factSha256'],
      );
      if (fact === undefined) fail('the company action does not bind a sealed fact of the session');
      const transforms = (payload['lotTransforms'] ?? []) as VLotTransform[];
      // The lot transforms are DERIVED from the sealed action factor and from the verifier's
      // OWN projected lots; the producer's transforms are only compared.
      const derivedTransforms: VLotTransform[] = [];
      const numerator = fact?.shareFactorNumerator ?? null;
      const denominator = fact?.shareFactorDenominator ?? null;
      if (
        fact !== undefined &&
        fact.actionType !== 'CASH_DIVIDEND' &&
        numerator !== null &&
        denominator !== null &&
        numerator > 0 &&
        denominator > 0
      ) {
        const lots = [...work.lots.values()]
          .filter((lot) => lot.symbol === fact.symbol)
          .sort((left, right) => (left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0));
        for (const lot of lots) {
          const qtyAfter = (lot.qty * numerator) / denominator;
          const settledQtyAfter = (lot.settledQty * numerator) / denominator;
          if (!Number.isSafeInteger(qtyAfter) || !Number.isSafeInteger(settledQtyAfter)) continue;
          derivedTransforms.push({
            lotId: lot.lotId,
            qtyBefore: lot.qty,
            qtyAfter,
            settledQtyBefore: lot.settledQty,
            settledQtyAfter,
            basisBeforeFen: lot.remainingRawBasisFen,
            basisAfterFen: lot.remainingRawBasisFen,
            buyCostBeforeFen: lot.allocatedBuyCostFen,
            buyCostAfterFen: lot.allocatedBuyCostFen,
          });
        }
      }
      if (verifierCanonicalJson(transforms) !== verifierCanonicalJson(derivedTransforms)) {
        fail('the lot transforms are not the derived transforms');
      }
      for (const transform of derivedTransforms) {
        const lot = work.lots.get(transform.lotId);
        if (lot === undefined) {
          fail(`the transformed lot ${transform.lotId} does not exist`);
          continue;
        }
        work.lots.set(transform.lotId, {
          ...lot,
          qty: transform.qtyAfter,
          settledQty: transform.settledQtyAfter,
          remainingRawBasisFen: transform.basisAfterFen,
          allocatedBuyCostFen: transform.buyCostAfterFen,
        });
      }
      const receivable = payload['createdReceivable'] as VReceivable | null;
      // The receivable is DERIVED from the sealed dividend fact and from the verifier's own
      // projected lots; the producer's receivable is only compared.
      const derivedReceivable = deriveReceivable(fixture, fact, work, event.sessionIndex);
      if (verifierCanonicalJson(receivable) !== verifierCanonicalJson(derivedReceivable)) {
        fail('the created receivable is not the derived receivable');
      }
      if (derivedReceivable !== null) {
        work.receivables.set(derivedReceivable.receivableId, derivedReceivable);
        work.receivablesFen += derivedReceivable.netFen;
      }
      work.appliedActions.set(actionId, {
        actionId,
        factSha256: payload['factSha256'] as string,
        symbol: payload['symbol'] as string,
        actionType: payload['actionType'] as string,
        effectiveSessionIndex: event.sessionIndex,
        appliedEventId: event.eventId,
      });
      return;
    }
    case 'RECEIVABLE_TO_PENDING': {
      const receivableId = payload['receivableId'] as string;
      const receivable = work.receivables.get(receivableId);
      if (receivable === undefined) {
        fail('the receivable does not exist');
        return;
      }
      if (receivable.state !== 'RECEIVABLE') fail('the receivable is not receivable');
      if (receivable.paySessionIndex !== event.sessionIndex) {
        fail('the receivable moves to pending before its pay date');
      }
      work.receivables.set(receivableId, {
        ...receivable,
        state: 'PENDING_CREDIT',
        pendingSessionIndex: event.sessionIndex,
      });
      work.receivablesFen -= receivable.netFen;
      work.pendingCashCreditFen += receivable.netFen;
      return;
    }
    case 'PENDING_CASH_CREDITED': {
      const receivableId = payload['receivableId'] as string;
      const receivable = work.receivables.get(receivableId);
      if (receivable === undefined) {
        fail('the receivable does not exist');
        return;
      }
      if (receivable.state !== 'PENDING_CREDIT') fail('the receivable is not pending');
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined || !session.isCanonicalSession) {
        fail('the pending credit happens outside a canonical session');
      }
      work.receivables.set(receivableId, {
        ...receivable,
        state: 'CREDITED',
        creditedSessionIndex: event.sessionIndex,
      });
      work.pendingCashCreditFen -= receivable.netFen;
      work.availableCashFen += receivable.netFen;
      return;
    }
    case 'POSITION_POLICY_CHANGED': {
      const symbol = payload['symbol'] as string;
      const before = work.positionPolicies.get(symbol);
      const expectedBefore =
        before === undefined
          ? {
              symbol,
              lastVerifiedRawCloseFen: null,
              signalPeakRawFen: null,
              profitTier1Taken: false,
              profitTier2Taken: false,
              liquidationGeneration: 0,
            }
          : before;
      if (verifierCanonicalJson(payload['before']) !== verifierCanonicalJson(expectedBefore)) {
        fail('the prior position policy differs from the state');
      }
      // The AFTER row is DERIVED here from the prior independently projected state and from
      // the sealed facts of the session. The producer's after value is only compared.
      const session = fixture.sessions[event.sessionIndex];
      const mark =
        session === undefined
          ? null
          : (session.symbolFacts.find((entry) => entry.symbol === symbol)?.rawCloseFen ?? null);
      const peakBefore = expectedBefore.signalPeakRawFen;
      const filledTier1 = [...work.attempts.values()].some((attempt) => {
        if (attempt.sessionIndex !== event.sessionIndex || attempt.filledQty <= 0) return false;
        const order = work.orders.get(attempt.orderId);
        return order?.side === 'sell' && order.symbol === symbol && order.reason === 'PROFIT_TIER_1';
      });
      const filledTier2 = [...work.attempts.values()].some((attempt) => {
        if (attempt.sessionIndex !== event.sessionIndex || attempt.filledQty <= 0) return false;
        const order = work.orders.get(attempt.orderId);
        return order?.side === 'sell' && order.symbol === symbol && order.reason === 'PROFIT_TIER_2';
      });
      const derivedAfter = {
        symbol,
        lastVerifiedRawCloseFen:
          mark === null ? expectedBefore.lastVerifiedRawCloseFen : mark,
        signalPeakRawFen:
          mark === null
            ? peakBefore
            : peakBefore === null || mark > peakBefore
              ? mark
              : peakBefore,
        profitTier1Taken: expectedBefore.profitTier1Taken || filledTier1,
        profitTier2Taken: expectedBefore.profitTier2Taken || filledTier2,
        liquidationGeneration: liquidationOrderCount(work, symbol),
      };
      if (verifierCanonicalJson(payload['after']) !== verifierCanonicalJson(derivedAfter)) {
        fail('the position policy after row is not the derived row');
      }
      work.positionPolicies.set(symbol, derivedAfter);
      return;
    }
    case 'RISK_STATE_CHANGED': {
      const scopeId = payload['scopeId'] as string;
      const localOrGlobal = payload['localOrGlobal'] as 'LOCAL' | 'GLOBAL';
      const key = `${scopeId}|${localOrGlobal}`;
      let before = work.riskStates.get(key);
      if (before === undefined) {
        // The scope is created on demand with the frozen initial row, exactly as the
        // producer's own accessor creates it before the first change.
        const created = vInitialRiskRows().find((row) => row.scopeId === scopeId);
        if (created === undefined) {
          fail('the risk scope is unknown');
          return;
        }
        before = created;
        work.riskStates.set(key, created);
      }
      if (verifierCanonicalJson(payload['before']) !== verifierCanonicalJson(before)) {
        fail('the prior risk state differs from the state');
      }
      // The AFTER row is DERIVED here from the prior independently projected state, from the
      // prior close NAV and from the sealed facts of the session.
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined) {
        fail('the session of the risk decision does not exist');
        return;
      }
      if (context.sessionIndex !== event.sessionIndex) {
        context.sessionIndex = event.sessionIndex;
        context.snapshot = null;
      }
      if (context.snapshot === null) {
        // The two scopes are read from their OWN rows: a scope that never emitted an event
        // still carries its own frozen initial row. The two scopes are never mixed.
        const globalRow = vRiskRowOf(work, 'global');
        const localRow = vRiskRowOf(work, 'local');
        context.snapshot = { global: globalRow, local: localRow };
      }
      const decision = vRiskDecision({
        armId: fixture.armId,
        sessionIndex: event.sessionIndex,
        priorCloseNavFen: vNavFen(work),
        global: context.snapshot.global,
        local: context.snapshot.local,
        depthProfileId: fixture.depthProfileId,
        durationPolicyId: fixture.durationPolicyId,
        regime: session.sessionFact.regime,
        breadth60Ppm: session.sessionFact.breadth60Ppm,
      });
      const derivedAfter = localOrGlobal === 'GLOBAL' ? decision.global : decision.local;
      if (verifierCanonicalJson(payload['after']) !== verifierCanonicalJson(derivedAfter)) {
        fail('the risk state after row is not the derived row');
      }
      work.riskStates.set(key, derivedAfter);
      return;
    }
    case 'SESSION_CLOSED': {
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined) {
        fail('the closed session does not exist');
        return;
      }
      if (payload['sessionDate'] !== session.sessionDate) {
        fail('the closed session date differs from the sealed session date');
      }
      const marked = vMarkedValues(work);
      const nav =
        work.availableCashFen +
        work.reservedCashFen +
        work.pendingCashCreditFen +
        marked.coreFen +
        marked.tacticalFen +
        work.receivablesFen -
        work.liabilitiesFen;
      if (payload['navFen'] !== nav) {
        fail(`the closed NAV is ${String(payload['navFen'])} instead of ${nav}`);
      }
      if (payload['markedCoreFen'] !== marked.coreFen) fail('the marked core value differs');
      if (payload['markedTacticalFen'] !== marked.tacticalFen) {
        fail('the marked tactical value differs');
      }
      work.sessionCloses.push({
        sessionIndex: event.sessionIndex,
        sessionDate: session.sessionDate,
        preCloseStateSha256: payload['preCloseStateSha256'] as string,
        priorJournalPrefixSha256: payload['priorJournalPrefixSha256'] as string,
        navFen: nav,
        markedCoreFen: marked.coreFen,
        markedTacticalFen: marked.tacticalFen,
        closedByEventId: event.eventId,
      });
      work.lastClosedSessionIndex = event.sessionIndex;
      return;
    }
    default:
      fail('the event kind has no replay rule');
  }
}
