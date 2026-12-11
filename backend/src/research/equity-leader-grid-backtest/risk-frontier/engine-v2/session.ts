/**
 * ELG-E2 — the producer's session transition.
 *
 * One session emits its events in the frozen order and applies ONLY the state fields its
 * own event owns. Every transition is checked from the prior state and the event deltas:
 * no handler assigns a producer-supplied wholesale post-state.
 */

import { canonicalDigest, deterministicId, roundHalfUp } from './canonical.js';
import {
  e2AllocateRealizedPnlFen,
  e2CostBps,
  e2CostFen,
  e2EvaluateAttempt,
  e2ReservationFen,
  e2RiskDecision,
} from './economics.js';
import { decideSession } from './decisions.js';
import {
  E2Allocation,
  E2ChainState,
  E2CompanyActionFact,
  E2OrderState,
  E2Fill,
  E2Fixture,
  E2Lot,
  E2LotTransform,
  E2Order,
  E2OwningChainDelta,
  E2PositionPolicy,
  E2Receivable,
  E2Reservation,
  E2Session,
  E2SymbolFact,
} from './types.js';
import {
  E2Intent,
  E2Working,
  e2AllocationId,
  e2AttemptId,
  e2FillId,
  e2JournalPrefixSha256,
  e2LiquidationOrderCount,
  e2LotId,
  e2MarkedValues,
  e2NavFen,
  e2ProjectState,
  e2ReservationId,
  e2StateDigest,
  emit,
  nextCanonicalIndex,
  policyOf,
  riskRowOf,
} from './engine.js';

/** Run one session of one fixture. */
export function runSession(work: E2Working, fixture: E2Fixture, session: E2Session): void {
  const sessionIndex = session.sessionIndex;
  const costBps = e2CostBps(fixture.costSliceId);

  // ===========================================================================================
  // 1. MARKET_FACTS_BOUND
  // ===========================================================================================
  const rawMarks = session.symbolFacts
    .filter((fact) => fact.rawCloseFen !== null)
    .map((fact) => ({ symbol: fact.symbol, rawCloseFen: fact.rawCloseFen as number }));
  const qfqSignals = session.symbolFacts
    .filter((fact) => fact.qfqCloseFen !== null)
    .map((fact) => ({ symbol: fact.symbol, qfqCloseFen: fact.qfqCloseFen as number }));
  const navMarkFactIds = rawMarks.map(
    (mark) => session.symbolFacts.find((fact) => fact.symbol === mark.symbol)!.factId,
  );
  const symbolFactBindings = session.symbolFacts.map((fact) => ({
    symbol: fact.symbol,
    factSha256: fact.factSha256,
  }));
  emit(work, 'MARKET_FACTS_BOUND', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    sessionFactSha256: session.sessionFact.factSha256,
    symbolFactBindings,
    rawMarksFen: rawMarks,
    qfqSignalBindings: qfqSignals,
    navMarkFactIds,
  });
  work.marketFacts.push({
    sessionIndex,
    sessionFactSha256: session.sessionFact.factSha256,
    symbolFactBindings,
    rawMarksFen: rawMarks,
    qfqSignalBindings: qfqSignals,
    navMarkFactIds,
  });

  // ===========================================================================================
  // 2. the company actions
  // ===========================================================================================
  for (const action of session.companyActionFacts) {
    applyCompanyAction(work, fixture, session, action);
  }

  // ===========================================================================================
  // 3. PENDING_CASH_CREDITED — only at a canonical session open
  // ===========================================================================================
  if (session.isCanonicalSession) {
    for (const receivable of sortedReceivables(work)) {
      if (receivable.state !== 'PENDING_CREDIT') continue;
      emit(
        work,
        'PENDING_CASH_CREDITED',
        sessionIndex,
        session.sessionDate,
        [session.sessionFact.factId],
        {
          receivableId: receivable.receivableId,
          netFen: receivable.netFen,
          fromState: 'PENDING_CREDIT',
          toState: 'CREDITED',
        },
      );
      work.receivables.set(receivable.receivableId, {
        ...receivable,
        state: 'CREDITED',
        creditedSessionIndex: sessionIndex,
      });
      work.pendingCashCreditFen -= receivable.netFen;
      work.availableCashFen += receivable.netFen;
    }
  }

  // ===========================================================================================
  // 4. LOT_SETTLED
  // ===========================================================================================
  for (const lot of sortedLots(work)) {
    if (lot.settlesAtSessionIndex === null) continue;
    if (lot.settlesAtSessionIndex > sessionIndex) continue;
    if (lot.settledQty >= lot.qty) continue;
    emit(work, 'LOT_SETTLED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      lotId: lot.lotId,
      settledQtyBefore: lot.settledQty,
      settledQtyAfter: lot.qty,
    });
    work.lots.set(lot.lotId, { ...lot, settledQty: lot.qty });
  }

  // ===========================================================================================
  // 5. the attempts and the fills
  // ===========================================================================================
  const dueOrders = [...work.orders.values()]
    .filter(
      (order) =>
        order.earliestSessionIndex === sessionIndex &&
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => (left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0));
  for (const order of dueOrders) {
    runAttempt(work, fixture, session, order, costBps);
  }

  // Profit tiers advance only after a real positive fill in this session.  The attempt ledger
  // supplies the session boundary and the order ledger supplies the frozen economic reason; a
  // blocked/no-fill order therefore cannot advance either flag.
  const filledProfitTiers = new Map<string, { tier1: boolean; tier2: boolean }>();
  for (const attempt of work.attempts.values()) {
    if (attempt.sessionIndex !== sessionIndex || attempt.filledQty <= 0) continue;
    const order = work.orders.get(attempt.orderId);
    if (order === undefined || order.side !== 'sell') continue;
    if (order.reason !== 'PROFIT_TIER_1' && order.reason !== 'PROFIT_TIER_2') continue;
    const current = filledProfitTiers.get(order.symbol) ?? { tier1: false, tier2: false };
    filledProfitTiers.set(order.symbol, {
      tier1: current.tier1 || order.reason === 'PROFIT_TIER_1',
      tier2: current.tier2 || order.reason === 'PROFIT_TIER_2',
    });
  }

  // ===========================================================================================
  // 6. RISK_STATE_CHANGED
  // ===========================================================================================
  const globalRow = riskRowOf(work, 'global');
  const localRow = riskRowOf(work, 'local');
  const risk = e2RiskDecision({
    armId: fixture.armId,
    sessionIndex,
    priorCloseNavFen: e2NavFen(work).navFen,
    global: globalRow,
    local: localRow,
    depthProfileId: fixture.depthProfileId,
    durationPolicyId: fixture.durationPolicyId,
    regime: session.sessionFact.regime,
    breadth60Ppm: session.sessionFact.breadth60Ppm,
  });
  if (canonicalDigest(risk.global) !== canonicalDigest(globalRow)) {
    emit(work, 'RISK_STATE_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      scopeId: 'global',
      localOrGlobal: 'GLOBAL',
      before: globalRow,
      after: risk.global,
      triggerKind: risk.triggerKind,
      priorityRank: risk.priorityRank,
    });
    work.riskStates.set('global|GLOBAL', risk.global);
  }
  if (canonicalDigest(risk.local) !== canonicalDigest(localRow)) {
    emit(work, 'RISK_STATE_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      scopeId: 'local',
      localOrGlobal: 'LOCAL',
      before: localRow,
      after: risk.local,
      triggerKind: risk.triggerKind,
      priorityRank: risk.priorityRank,
    });
    work.riskStates.set('local|LOCAL', risk.local);
  }

  // ===========================================================================================
  // 7. POSITION_POLICY_CHANGED
  // ===========================================================================================
  const policySymbols = [
    ...new Set([...work.positionPolicies.keys(), ...rawMarks.map((mark) => mark.symbol)]),
  ].sort();
  for (const symbol of policySymbols) {
    const before = policyOf(work, symbol);
    const mark = rawMarks.find((entry) => entry.symbol === symbol);
    const peakBefore = before.signalPeakRawFen;
    const peakAfter =
      mark === undefined
        ? peakBefore
        : peakBefore === null || mark.rawCloseFen > peakBefore
          ? mark.rawCloseFen
          : peakBefore;
    const filledTier = filledProfitTiers.get(symbol);
    const after: E2PositionPolicy = {
      symbol,
      lastVerifiedRawCloseFen:
        mark === undefined ? before.lastVerifiedRawCloseFen : mark.rawCloseFen,
      signalPeakRawFen: peakAfter,
      profitTier1Taken: before.profitTier1Taken || filledTier?.tier1 === true,
      profitTier2Taken: before.profitTier2Taken || filledTier?.tier2 === true,
      liquidationGeneration: e2LiquidationOrderCount(work, symbol),
    };
    if (canonicalDigest(after) === canonicalDigest(before)) continue;
    emit(work, 'POSITION_POLICY_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      symbol,
      before,
      after,
      reasonCode:
        filledTier?.tier1 === true || filledTier?.tier2 === true
          ? 'PROFIT_TIER_FILLED'
          : 'SESSION_MARK',
    });
    work.positionPolicies.set(symbol, after);
  }

  // ===========================================================================================
  // 8. the decisions
  // ===========================================================================================
  const nextSessionIndex = nextCanonicalIndex(fixture, sessionIndex);
  if (nextSessionIndex !== null) {
    const decision = decideSession({
      work,
      fixture,
      session,
      sessionIndex,
      nextSessionIndex,
      costBps,
      risk,
    });
    for (const chain of decision.chains) {
      emit(work, 'CHAIN_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        chain,
      });
      work.chains.set(chain.chainId, chain);
    }
    for (const intent of decision.intents) {
      const order = orderOf(intent, sessionIndex);
      emit(work, 'ORDER_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        order,
      });
      work.orders.set(order.orderId, order);
      if (intent.side !== 'buy') continue;
      const fact = session.symbolFacts.find((entry) => entry.symbol === intent.symbol);
      const amountFen = e2ReservationFen({
        side: intent.side,
        orderType: intent.orderType,
        limitPriceFen: intent.limitPriceFen,
        upperLimitFen: fact?.upperLimitFen ?? null,
        qty: intent.requestedQty,
        costBps,
      });
      if (amountFen === null) continue;
      const reservationId = e2ReservationId(fixture, order.orderId);
      const reservation: E2Reservation = {
        reservationId,
        orderId: order.orderId,
        initialAmountFen: amountFen,
        remainingAmountFen: amountFen,
        state: 'ACTIVE',
      };
      emit(work, 'RESERVATION_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        reservation,
        availableCashDecreaseFen: amountFen,
      });
      work.reservations.set(reservationId, reservation);
      work.availableCashFen -= amountFen;
      work.reservedCashFen += amountFen;
      work.orders.set(order.orderId, { ...order, state: 'RESERVED' });
    }
  }

  // ===========================================================================================
  // 9. RECEIVABLE_TO_PENDING — at the pay-date close
  // ===========================================================================================
  for (const receivable of sortedReceivables(work)) {
    if (receivable.state !== 'RECEIVABLE') continue;
    if (receivable.paySessionIndex !== sessionIndex) continue;
    emit(
      work,
      'RECEIVABLE_TO_PENDING',
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      {
        receivableId: receivable.receivableId,
        netFen: receivable.netFen,
        fromState: 'RECEIVABLE',
        toState: 'PENDING_CREDIT',
      },
    );
    work.receivables.set(receivable.receivableId, {
      ...receivable,
      state: 'PENDING_CREDIT',
      pendingSessionIndex: sessionIndex,
    });
    work.receivablesFen -= receivable.netFen;
    work.pendingCashCreditFen += receivable.netFen;
  }

  // ===========================================================================================
  // 10. SESSION_CLOSED
  // ===========================================================================================
  const preCloseState = e2ProjectState(work);
  const preCloseStateSha256 = e2StateDigest(preCloseState);
  const priorJournalPrefixSha256 = e2JournalPrefixSha256(work.events, work.events.length - 1);
  const marked = e2MarkedValues(work);
  const navFen =
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen;
  const closeEvent = emit(
    work,
    'SESSION_CLOSED',
    sessionIndex,
    session.sessionDate,
    [session.sessionFact.factId],
    {
      sessionIndex,
      sessionDate: session.sessionDate,
      priorJournalPrefixSha256,
      preCloseStateSha256,
      navFen,
      markedCoreFen: marked.coreFen,
      markedTacticalFen: marked.tacticalFen,
    },
  );
  work.sessionCloses.push({
    sessionIndex,
    sessionDate: session.sessionDate,
    preCloseStateSha256,
    priorJournalPrefixSha256,
    navFen,
    markedCoreFen: marked.coreFen,
    markedTacticalFen: marked.tacticalFen,
    closedByEventId: closeEvent.eventId,
  });
  work.lastClosedSessionIndex = sessionIndex;
}

/** The receivables of the working state, in the canonical order. */
function sortedReceivables(work: E2Working): E2Receivable[] {
  return [...work.receivables.values()].sort((left, right) =>
    left.receivableId < right.receivableId ? -1 : left.receivableId > right.receivableId ? 1 : 0,
  );
}

/** The lots of the working state, in the canonical order. */
function sortedLots(work: E2Working): E2Lot[] {
  return [...work.lots.values()].sort((left, right) =>
    left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
  );
}

/** The order row of one intent. */
function orderOf(intent: E2Intent, createdSessionIndex: number): E2Order {
  return {
    orderId: intent.orderId,
    chainId: intent.chainId,
    generation: intent.generation,
    symbol: intent.symbol,
    sleeve: intent.sleeve,
    side: intent.side,
    orderType: intent.orderType,
    reason: intent.reason,
    requestedQty: intent.requestedQty,
    filledQty: 0,
    remainingQty: intent.requestedQty,
    limitPriceFen: intent.limitPriceFen,
    createdSessionIndex,
    earliestSessionIndex: intent.earliestSessionIndex,
    state: 'INTENT',
  };
}

/**
 * Apply one company action.
 *
 * An action id is applied AT MOST ONCE. Two facts that share an action id and an ex date but
 * carry different digests CONFLICT: neither of them transforms a lot and no event is emitted.
 * A second fact with an already applied action id is refused.
 */
function applyCompanyAction(
  work: E2Working,
  fixture: E2Fixture,
  session: E2Session,
  action: E2CompanyActionFact,
): void {
  if (work.appliedActions.has(action.actionId)) return;
  const conflicting = session.companyActionFacts.some(
    (entry) => entry.actionId === action.actionId && entry.factSha256 !== action.factSha256,
  );
  if (conflicting) return;

  const lotTransforms: E2LotTransform[] = [];
  const entitledLotIds: string[] = [];
  let createdReceivable: E2Receivable | null = null;
  const numerator = action.shareFactorNumerator;
  const denominator = action.shareFactorDenominator;
  const isShareAction = action.actionType !== 'CASH_DIVIDEND';

  if (isShareAction) {
    if (numerator === null || denominator === null || numerator <= 0 || denominator <= 0) return;
    for (const lot of sortedLots(work)) {
      if (lot.symbol !== action.symbol) continue;
      const qtyBefore = lot.qty;
      const settledQtyBefore = lot.settledQty;
      const qtyAfter = (qtyBefore * numerator) / denominator;
      const settledQtyAfter = (settledQtyBefore * numerator) / denominator;
      if (!Number.isSafeInteger(qtyAfter) || !Number.isSafeInteger(settledQtyAfter)) return;
      lotTransforms.push({
        lotId: lot.lotId,
        qtyBefore,
        qtyAfter,
        settledQtyBefore,
        settledQtyAfter,
        basisBeforeFen: lot.remainingRawBasisFen,
        basisAfterFen: lot.remainingRawBasisFen,
        buyCostBeforeFen: lot.allocatedBuyCostFen,
        buyCostAfterFen: lot.allocatedBuyCostFen,
      });
      entitledLotIds.push(lot.lotId);
    }
  } else {
    const dividend = action.dividendPerShareFen ?? 0;
    let entitledQty = 0;
    for (const lot of sortedLots(work)) {
      if (lot.symbol !== action.symbol) continue;
      if (lot.settledQty <= 0) continue;
      entitledQty += lot.settledQty;
      entitledLotIds.push(lot.lotId);
    }
    const grossFen = dividend * entitledQty;
    const taxFen = roundHalfUp(grossFen * 20, 100);
    const netFen = grossFen - taxFen;
    const paySessionIndex =
      action.payDate === null
        ? null
        : (fixture.sessions.find((entry) => entry.sessionDate === action.payDate)?.sessionIndex ?? null);
    createdReceivable = {
      receivableId: deterministicId(['e2-receivable', fixture.fixtureId, action.actionId]),
      actionId: action.actionId,
      symbol: action.symbol,
      grossFen,
      taxFen,
      netFen,
      state: 'RECEIVABLE',
      createdSessionIndex: session.sessionIndex,
      paySessionIndex,
      pendingSessionIndex: null,
      creditedSessionIndex: null,
    };
  }

  const event = emit(
    work,
    'COMPANY_ACTION_APPLIED',
    session.sessionIndex,
    session.sessionDate,
    [session.sessionFact.factId, action.factId],
    {
      actionId: action.actionId,
      factSha256: action.factSha256,
      symbol: action.symbol,
      actionType: action.actionType,
      entitledLotIds,
      shareFactorNumerator: isShareAction ? numerator : null,
      shareFactorDenominator: isShareAction ? denominator : null,
      dividendPerShareFen: isShareAction ? null : action.dividendPerShareFen,
      lotTransforms,
      createdReceivable,
    },
  );

  for (const transform of lotTransforms) {
    const lot = work.lots.get(transform.lotId)!;
    work.lots.set(transform.lotId, {
      ...lot,
      qty: transform.qtyAfter,
      settledQty: transform.settledQtyAfter,
      remainingRawBasisFen: transform.basisAfterFen,
      allocatedBuyCostFen: transform.buyCostAfterFen,
    });
  }
  if (createdReceivable !== null) {
    work.receivables.set(createdReceivable.receivableId, createdReceivable);
    work.receivablesFen += createdReceivable.netFen;
  }
  work.appliedActions.set(action.actionId, {
    actionId: action.actionId,
    factSha256: action.factSha256,
    symbol: action.symbol,
    actionType: action.actionType,
    effectiveSessionIndex: session.sessionIndex,
    appliedEventId: event.eventId,
  });

  // The affected unfilled grid orders are cancelled by their OWN immediately following
  // ORDER_TERMINATED events bound to the same action fact.
  const gridOrders = [...work.orders.values()]
    .filter(
      (order) =>
        order.symbol === action.symbol &&
        order.chainId !== null &&
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => (left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0));
  for (const order of gridOrders) {
    const reservation = [...work.reservations.values()].find(
      (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
    );
    const releasedFen = reservation === undefined ? 0 : reservation.remainingAmountFen;
    emit(
      work,
      'ORDER_TERMINATED',
      session.sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId, action.factId],
      {
        orderId: order.orderId,
        fromState: order.state,
        toState: 'CANCELLED',
        filledQty: order.filledQty,
        expiredOrCancelledQty: order.remainingQty,
        reservationId: reservation?.reservationId ?? null,
        reservationReleasedFen: releasedFen,
        reasonCode: 'COMPANY_ACTION_CANCELLED',
      },
    );
    work.orders.set(order.orderId, { ...order, remainingQty: 0, state: 'CANCELLED' });
    applyChainState(work, session, order.chainId, 'CANCELLED', 'COMPANY_ACTION_CANCELLED');
    if (reservation !== undefined) {
      work.reservations.set(reservation.reservationId, {
        ...reservation,
        remainingAmountFen: 0,
        state: 'RELEASED',
      });
      work.reservedCashFen -= reservation.remainingAmountFen;
      work.availableCashFen += reservation.remainingAmountFen;
    }
  }
}

/** Run one attempt of one order. */
function runAttempt(
  work: E2Working,
  fixture: E2Fixture,
  session: E2Session,
  order: E2Order,
  costBps: number,
): void {
  const fact: E2SymbolFact | undefined = session.symbolFacts.find(
    (entry) => entry.symbol === order.symbol,
  );
  const activeReservation = [...work.reservations.values()].find(
    (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
  );
  const evaluation = e2EvaluateAttempt({
    side: order.side,
    orderType: order.orderType,
    limitPriceFen: order.limitPriceFen,
    remainingQty: order.remainingQty,
    rawOpenFen: fact?.rawOpenFen ?? null,
    maxFillQty: fact?.maxFillQty ?? null,
    isSuspended: fact?.isSuspended ?? null,
    upperLimitFen: fact?.upperLimitFen ?? null,
    lowerLimitFen: fact?.lowerLimitFen ?? null,
    grade: fact?.grade ?? 'U',
  });
  const attemptId = e2AttemptId(fixture, order.orderId, session.sessionIndex);
  const blockedByReservation =
    order.side === 'buy' && activeReservation === undefined ? 'NO_RESERVATION' : null;
  const outcome = blockedByReservation === null ? evaluation.outcome : 'BLOCKED';
  const reasonCode = blockedByReservation ?? evaluation.reasonCode;
  const filledQty = blockedByReservation === null ? evaluation.filledQty : 0;
  const rawOpenFen = evaluation.rawOpenFen;
  emit(work, 'ATTEMPT_RECORDED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    attemptId,
    orderId: order.orderId,
    attemptNo: 1,
    sessionIndex: session.sessionIndex,
    outcome,
    reasonCode,
    requestedQty: order.requestedQty,
    remainingBeforeQty: order.remainingQty,
    maxFillQty: fact?.maxFillQty ?? null,
    filledQty,
    rawOpenFen,
  });
  work.attempts.set(attemptId, {
    attemptId,
    orderId: order.orderId,
    attemptNo: 1,
    sessionIndex: session.sessionIndex,
    outcome,
    reasonCode,
    requestedQty: order.requestedQty,
    remainingBeforeQty: order.remainingQty,
    maxFillQty: fact?.maxFillQty ?? null,
    filledQty,
    rawOpenFen,
  });

  let filled = 0;
  if (filledQty > 0 && rawOpenFen !== null) {
    const rawNotionalFen = rawOpenFen * filledQty;
    const costFen = e2CostFen(rawNotionalFen, costBps);
    const fillId = e2FillId(fixture, order.orderId, work.lastSequence + 1);
    if (order.side === 'buy') {
      const lotId = e2LotId(fixture, order.orderId);
      const lot: E2Lot = {
        lotId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        owningChainId: order.chainId,
        acquiredSessionIndex: session.sessionIndex,
        settlesAtSessionIndex: nextCanonicalIndex(fixture, session.sessionIndex),
        qty: filledQty,
        settledQty: 0,
        remainingRawBasisFen: rawNotionalFen,
        allocatedBuyCostFen: costFen,
        realizedPnlFen: 0,
      };
      const reservedAvailable = activeReservation?.remainingAmountFen ?? 0;
      const requiredFen = rawNotionalFen + costFen;
      const reservedConsumedFen = Math.min(reservedAvailable, requiredFen);
      const availableConsumedFen = requiredFen - reservedConsumedFen;
      const reservationReleasedFen = Math.max(0, reservedAvailable - requiredFen);
      const fill: E2Fill = {
        fillId,
        orderId: order.orderId,
        declaredChainId: order.chainId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        side: order.side,
        qty: filledQty,
        rawOpenFen,
        rawNotionalFen,
        costBps,
        costFen,
        cashDeltaFen: -(rawNotionalFen + costFen),
        allocationIds: [],
      };
      emit(work, 'BUY_FILL_APPLIED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        fill,
        reservationId: activeReservation?.reservationId ?? null,
        reservedCashConsumedFen: reservedConsumedFen,
        availableCashConsumedFen: availableConsumedFen,
        reservationReleasedFen,
        orderFilledDeltaQty: filledQty,
        lotAfter: lot,
      });
      work.fills.set(fillId, fill);
      work.lots.set(lotId, lot);
      if (activeReservation !== undefined) {
        work.reservations.set(activeReservation.reservationId, {
          ...activeReservation,
          remainingAmountFen: activeReservation.remainingAmountFen - reservedConsumedFen,
          state:
            activeReservation.remainingAmountFen - reservedConsumedFen === 0 ? 'RELEASED' : 'ACTIVE',
        });
        work.reservedCashFen -= reservedConsumedFen;
      }
      work.availableCashFen -= availableConsumedFen;
      work.cumulativeCostFen += costFen;
      filled = filledQty;
    } else {
      const allocation = allocateSell(
        work,
        fixture,
        order,
        filledQty,
        rawOpenFen,
        costFen,
        rawNotionalFen,
      );
      if (allocation === null) {
        terminateOrder(
          work,
          session,
          order,
          0,
          order.remainingQty,
          'EXPIRED',
          'ALLOCATION_INSUFFICIENT',
          null,
          0,
        );
        work.orders.set(order.orderId, { ...order, state: 'EXPIRED' });
        return;
      }
      const fill: E2Fill = {
        fillId,
        orderId: order.orderId,
        declaredChainId: order.chainId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        side: order.side,
        qty: filledQty,
        rawOpenFen,
        rawNotionalFen,
        costBps,
        costFen,
        cashDeltaFen: rawNotionalFen - costFen,
        allocationIds: allocation.allocations.map((entry) => entry.allocationId),
      };
      emit(work, 'SELL_FILL_APPLIED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        fill,
        orderFilledDeltaQty: filledQty,
        cashIncreaseFen: rawNotionalFen - costFen,
        allocations: allocation.allocations,
        owningChainDeltas: allocation.owningChainDeltas,
        unassignedRealizedPnlDeltaFen: allocation.unassignedDeltaFen,
      });
      work.fills.set(fillId, fill);
      work.availableCashFen += rawNotionalFen - costFen;
      work.cumulativeCostFen += costFen;
      filled = filledQty;
    }
  }

  // ---- the terminal record ------------------------------------------------------------------
  const remaining = order.remainingQty - filled;
  const terminalState =
    filled > 0 ? (remaining === 0 ? 'FILLED' : 'PARTIALLY_FILLED') : 'EXPIRED';
  const reservation = [...work.reservations.values()].find(
    (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
  );
  const releasedFen = reservation === undefined ? 0 : reservation.remainingAmountFen;
  terminateOrder(
    work,
    session,
    order,
    filled,
    remaining,
    terminalState,
    terminalState === 'FILLED'
      ? 'ORDER_FILLED'
      : terminalState === 'PARTIALLY_FILLED'
        ? 'ORDER_PARTIALLY_FILLED'
        : 'ORDER_EXPIRED',
    reservation?.reservationId ?? null,
    releasedFen,
  );
  if (reservation !== undefined) {
    work.reservations.set(reservation.reservationId, {
      ...reservation,
      remainingAmountFen: 0,
      state: 'RELEASED',
    });
    work.reservedCashFen -= reservation.remainingAmountFen;
    work.availableCashFen += reservation.remainingAmountFen;
  }
  work.orders.set(order.orderId, {
    ...order,
    filledQty: order.filledQty + filled,
    remainingQty: 0,
    state: terminalState,
  });
  applyChainState(work, session, order.chainId, terminalState, 'ORDER_TERMINATED');
}

/**
 * Apply the terminal state of an order to its chain.
 *
 * The chain owns no cash and no lot: it only records the lifecycle of its order, and it is
 * the ONLY state field the CHAIN_STATE_CHANGED event may mutate.
 */
function applyChainState(
  work: E2Working,
  session: E2Session,
  chainId: string | null,
  toState: E2ChainState,
  reasonCode: string,
): void {
  if (chainId === null) return;
  const chain = work.chains.get(chainId);
  if (chain === undefined) return;
  if (chain.state === toState) return;
  emit(work, 'CHAIN_STATE_CHANGED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    chainId,
    fromState: chain.state,
    toState,
    reasonCode,
  });
  work.chains.set(chainId, { ...chain, state: toState });
}

/** Terminate one order. */
function terminateOrder(
  work: E2Working,
  session: E2Session,
  order: E2Order,
  filledQty: number,
  remainingQty: number,
  terminalState: E2OrderState,
  reasonCode: string,
  reservationId: string | null,
  reservationReleasedFen: number,
): void {
  emit(work, 'ORDER_TERMINATED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    orderId: order.orderId,
    fromState: order.state,
    toState: terminalState,
    filledQty,
    expiredOrCancelledQty: remainingQty,
    reservationId,
    reservationReleasedFen,
    reasonCode,
  });
}

/** The allocation of one sell fill. */
function allocateSell(
  work: E2Working,
  fixture: E2Fixture,
  order: E2Order,
  qty: number,
  rawOpenFen: number,
  costFen: number,
  rawNotionalFen: number,
): {
  allocations: E2Allocation[];
  owningChainDeltas: E2OwningChainDelta[];
  unassignedDeltaFen: number;
} | null {
  const chain = order.chainId === null ? undefined : work.chains.get(order.chainId);
  const eligible = [...work.lots.values()]
    .filter((lot) => {
      if (lot.symbol !== order.symbol || lot.sleeve !== order.sleeve) return false;
      if (lot.qty <= 0 || lot.settledQty <= 0) return false;
      if (chain !== undefined) {
        if (!chain.memberLotIds.includes(lot.lotId)) return false;
        if (lot.owningChainId !== chain.owningChainId) return false;
      }
      return true;
    })
    .sort((left, right) =>
      left.acquiredSessionIndex !== right.acquiredSessionIndex
        ? left.acquiredSessionIndex - right.acquiredSessionIndex
        : left.lotId < right.lotId
          ? -1
          : left.lotId > right.lotId
            ? 1
            : 0,
    );
  let remaining = qty;
  const consumed: { lot: E2Lot; take: number; basisFen: number; buyCostFen: number }[] = [];
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    const basisFen = lot.qty === 0 ? 0 : roundHalfUp(lot.remainingRawBasisFen * take, lot.qty);
    const buyCostFen =
      lot.qty === 0 ? 0 : roundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    consumed.push({ lot, take, basisFen, buyCostFen });
  }
  if (remaining > 0) return null;

  const allocatedBasisFen = consumed.reduce((total, entry) => total + entry.basisFen, 0);
  const allocatedBuyCostFen = consumed.reduce((total, entry) => total + entry.buyCostFen, 0);
  const fillRealizedFen = rawNotionalFen - costFen - allocatedBasisFen - allocatedBuyCostFen;
  const signed = e2AllocateRealizedPnlFen(
    fillRealizedFen,
    consumed.map((entry) => ({
      lotId: entry.lot.lotId,
      rawBasisFen: entry.basisFen,
      buyCostFen: entry.buyCostFen,
    })),
  );
  const allocations: E2Allocation[] = [];
  const ownerTotals = new Map<string, E2OwningChainDelta>();
  let unassignedDeltaFen = 0;
  for (let index = 0; index < consumed.length; index += 1) {
    const entry = consumed[index]!;
    const lot = entry.lot;
    const realizedFen = signed.get(lot.lotId) ?? 0;
    const sellCostFen = roundHalfUp(costFen * entry.take, qty);
    const allocation: E2Allocation = {
      allocationId: e2AllocationId(
        `${fixture.fixtureId}|${order.orderId}|${fillKey(order, rawOpenFen)}`,
        lot.lotId,
        index,
      ),
      lotId: lot.lotId,
      owningChainId: lot.owningChainId,
      qty: entry.take,
      rawBasisFen: entry.basisFen,
      buyCostFen: entry.buyCostFen,
      sellCostFen,
      realizedPnlFen: realizedFen,
      lotQtyAfter: lot.qty - entry.take,
      lotBasisAfterFen: lot.remainingRawBasisFen - entry.basisFen,
      lotBuyCostAfterFen: lot.allocatedBuyCostFen - entry.buyCostFen,
    };
    allocations.push(allocation);
    if (lot.owningChainId === null) {
      unassignedDeltaFen += realizedFen;
      continue;
    }
    const current = ownerTotals.get(lot.owningChainId);
    ownerTotals.set(lot.owningChainId, {
      owningChainId: lot.owningChainId,
      qty: (current?.qty ?? 0) + entry.take,
      basisFen: (current?.basisFen ?? 0) + entry.basisFen,
      buyCostFen: (current?.buyCostFen ?? 0) + entry.buyCostFen,
      sellCostFen: (current?.sellCostFen ?? 0) + sellCostFen,
      realizedPnlFen: (current?.realizedPnlFen ?? 0) + realizedFen,
    });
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
  work.unassignedRealizedPnlFen += unassignedDeltaFen;
  const owningChainDeltas = [...ownerTotals.values()].sort((left, right) =>
    left.owningChainId < right.owningChainId ? -1 : left.owningChainId > right.owningChainId ? 1 : 0,
  );
  for (const delta of owningChainDeltas) {
    const owner = work.chains.get(delta.owningChainId);
    if (owner === undefined) continue;
    work.chains.set(delta.owningChainId, {
      ...owner,
      executionRealizedPnlFen: owner.executionRealizedPnlFen + delta.realizedPnlFen,
      ownedRealizedPnlFen: owner.ownedRealizedPnlFen + delta.realizedPnlFen,
    });
  }
  return { allocations, owningChainDeltas, unassignedDeltaFen };
}

/** The key of one fill inside the allocation identifiers. */
function fillKey(order: E2Order, rawOpenFen: number): string {
  return `${order.orderId}|${rawOpenFen}`;
}
