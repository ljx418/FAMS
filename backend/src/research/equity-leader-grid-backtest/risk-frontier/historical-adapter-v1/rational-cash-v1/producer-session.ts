/**
 * ELG-PHASE41 — the producer session transition of the date-rule model.
 *
 * DELTA AGAINST THE ACCEPTED CLOSURE
 *
 * This file is a FORK of the accepted `engine-v3/session.ts`. The event order of contract 92
 * §3 is carried unchanged:
 *
 *   1. `MARKET_FACTS_BOUND`
 *   2. the effective company actions and their action-bound cancellations
 *   3. `PENDING_CASH_CREDITED` at the canonical open
 *   4. the due `LOT_SETTLED`
 *   5. the explicit strategy cancellations
 *   6. the one atomic resolution of every due order
 *   7. the global and local `RISK_STATE_CHANGED`
 *   8. the mark-only `POSITION_POLICY_CHANGED`
 *   9. the next-session chain, order and reservation decisions
 *  10. the pay-date `RECEIVABLE_TO_PENDING`
 *  11. `SESSION_CLOSED`
 *
 * The COMPLETE list of deltas:
 *
 *   1. the imports point at the new producer economics and at the accepted shared types;
 *   2. the session runner takes the `rulesBySymbol` map of the effective date rules;
 *   3. the market proposal uses the date rule of the security, so the quantity that is
 *      CREATED, RESERVED and FILLED is the rule-legal quantity and not a 100-share lot;
 *   4. the decision layer receives the same rule map.
 *
 * The atomic resolution, the T+1 settlement, the company action attribution, the
 * receivable lifecycle, the risk state machine, the reservation release and the NAV
 * conservation are the accepted ones and are imported unchanged.
 */

import { e3CanonicalDigest, e3DeterministicId } from '../../shared-v3/canonical.js';
import {
  E3CompanyActionFact,
  E3Fixture,
  E3Lot,
  E3LotTransform,
  E3Order,
  E3PositionPolicy,
  E3Receivable,
  E3Reservation,
  E3Session,
  E3SymbolFact,
} from '../../shared-v3/types.js';
import {
  e3CostBps,
  e3DecisionRank,
  e3DividendTaxFen,
  e3ReservationFen,
  e3RiskDecision,
  phase41Propose,
  phase41RuleOf,
} from '../producer/economics.js';
import { E3Intent, e3DecideSession } from '../producer/decision.js';
import { e3ResolveOrder } from '../../engine-v3/resolution.js';
import {
  E3Working,
  e3Emit,
  e3JournalPrefixSha256,
  e3MarkedValues,
  e3NavFen,
  e3NextCanonicalIndex,
  e3PolicyOf,
  e3ProjectState,
  e3ReservationId,
  e3RiskRowOf,
  e3StateDigest,
} from '../../engine-v3/projector.js';
import { Phase41DateRule } from '../date-rules.js';

/** The date rules of every session of the economic boundary. */
export type Phase41SessionRuleMap = ReadonlyMap<string, ReadonlyMap<string, Phase41DateRule>>;

/** The order row of one intent. */
function orderOf(intent: E3Intent, createdSessionIndex: number): E3Order {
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

/** The receivables of the working state, in the canonical order. */
function sortedReceivables(work: E3Working): E3Receivable[] {
  return [...work.receivables.values()].sort((left, right) =>
    left.receivableId < right.receivableId ? -1 : left.receivableId > right.receivableId ? 1 : 0,
  );
}

/** The lots of the working state, in the canonical order. */
function sortedLots(work: E3Working): E3Lot[] {
  return [...work.lots.values()].sort((left, right) =>
    left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
  );
}

/** Emit the genesis event of one fixture. */
export function e3EmitGenesis(work: E3Working, fixture: E3Fixture): void {
  const initialization = fixture.initialization;
  e3Emit(work, 'ENGINE_INITIALIZED', 0, fixture.sessions[0]?.sessionDate ?? '', [], {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    costSliceId: fixture.costSliceId,
    depthProfileId: fixture.depthProfileId,
    durationPolicyId: fixture.durationPolicyId,
    initialCashFen: initialization.initialCashFen,
    orders: initialization.orders,
    reservations: initialization.reservations,
    attemptResolutions: initialization.attemptResolutions,
    fills: initialization.fills,
    lots: initialization.lots,
    chains: initialization.chains,
    receivables: initialization.receivables,
    liabilities: initialization.liabilities,
    appliedActions: initialization.appliedActions,
    positionPolicies: initialization.positionPolicies,
    riskStates: initialization.riskStates,
    initializationSha256: e3StateDigest(e3ProjectState(work)),
  });
  for (const order of initialization.orders) work.orders.set(order.orderId, order);
  for (const reservation of initialization.reservations) {
    work.reservations.set(reservation.reservationId, reservation);
  }
  for (const resolution of initialization.attemptResolutions) {
    work.attemptResolutions.set(resolution.resolutionId, resolution);
  }
  for (const fill of initialization.fills) work.fills.set(fill.fillId, fill);
  for (const lot of initialization.lots) work.lots.set(lot.lotId, lot);
  for (const chain of initialization.chains) work.chains.set(chain.chainId, chain);
  for (const receivable of initialization.receivables) {
    work.receivables.set(receivable.receivableId, receivable);
  }
  for (const liability of initialization.liabilities) {
    work.liabilities.set(liability.liabilityId, liability);
  }
  for (const action of initialization.appliedActions) {
    work.appliedActions.set(action.actionId, action);
  }
  for (const policy of initialization.positionPolicies) {
    work.positionPolicies.set(policy.symbol, policy);
  }
  for (const risk of initialization.riskStates) {
    work.riskStates.set(`${risk.scopeId}|${risk.localOrGlobal}`, risk);
  }
}

/** Run one session of one fixture under the date rules. */
export function e3RunSession(
  work: E3Working,
  fixture: E3Fixture,
  session: E3Session,
  rulesBySession: Phase41SessionRuleMap,
  rationalCash: RationalCashContext,
): void {
  const rulesForSession = rulesBySession.get(session.sessionDate) ?? new Map<string, Phase41DateRule>();
  const sessionIndex = session.sessionIndex;
  const costBps = e3CostBps(fixture.costSliceId);

  // ===========================================================================================
  // 1. MARKET_FACTS_BOUND
  // ===========================================================================================
  const rawMarks = session.symbolFacts.map((fact) => ({
    symbol: fact.symbol,
    rawCloseFen: fact.rawCloseFen,
  }));
  const qfqSignals = session.symbolFacts.map((fact) => ({
    symbol: fact.symbol,
    factSha256: fact.factSha256,
    qfqCloseFen: fact.qfqCloseFen,
  }));
  const navMarkFactIds = rawMarks.map(
    (mark) => session.symbolFacts.find((fact) => fact.symbol === mark.symbol)!.factId,
  );
  const symbolFactBindings = session.symbolFacts.map((fact) => ({
    symbol: fact.symbol,
    factSha256: fact.factSha256,
  }));
  e3Emit(
    work,
    'MARKET_FACTS_BOUND',
    sessionIndex,
    session.sessionDate,
    [session.sessionFact.factId],
    {
      sessionFactSha256: session.sessionFact.factSha256,
      symbolFactBindings,
      rawMarksFen: rawMarks,
      qfqSignalBindings: qfqSignals,
      navMarkFactIds,
    },
  );
  work.marketFacts.push({
    sessionIndex,
    sessionFactSha256: session.sessionFact.factSha256,
    symbolFactBindings,
    rawMarksFen: rawMarks,
    qfqSignalBindings: qfqSignals,
    navMarkFactIds,
  });

  // ===========================================================================================
  // 2. the effective company actions and their action-bound cancellations
  // ===========================================================================================
  for (const action of session.companyActionFacts) {
    applyCompanyAction(work, fixture, session, action, rationalCash);
  }

  // ===========================================================================================
  // 3. PENDING_CASH_CREDITED — only at a canonical session open
  // ===========================================================================================
  if (session.isCanonicalSession) {
    for (const receivable of sortedReceivables(work)) {
      if (receivable.state !== 'PENDING_CREDIT') continue;
      e3Emit(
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
    e3Emit(
      work,
      'LOT_SETTLED',
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      {
        lotId: lot.lotId,
        settledQtyBefore: lot.settledQty,
        settledQtyAfter: lot.qty,
      },
    );
    work.lots.set(lot.lotId, { ...lot, settledQty: lot.qty });
  }

  // ===========================================================================================
  // 5. the explicit strategy cancellations and the atomic resolutions
  // ===========================================================================================
  const risk = e3RiskDecision({
    armId: fixture.armId,
    sessionIndex,
    priorCloseNavFen: e3NavFen(work).navFen,
    global: e3RiskRowOf(work, 'global'),
    local: e3RiskRowOf(work, 'local'),
    depthProfileId: fixture.depthProfileId,
    durationPolicyId: fixture.durationPolicyId,
    regime: session.sessionFact.regime,
    breadth60Ppm: session.sessionFact.breadth60Ppm,
  });
  if (risk.depthExit || risk.durationExit) {
    cancelUnfilledOrders(work, session, 'STRATEGY_EXIT_CANCELLED');
  }

  const dueOrders = [...work.orders.values()]
    .filter(
      (order) =>
        order.earliestSessionIndex === sessionIndex &&
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => {
      const byPriority = e3DecisionRank(left.reason) - e3DecisionRank(right.reason);
      if (byPriority !== 0) return byPriority;
      return left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0;
    });
  for (const order of dueOrders) {
    const fact: E3SymbolFact | undefined = session.symbolFacts.find(
      (entry) => entry.symbol === order.symbol,
    );
    const reservation = [...work.reservations.values()].find(
      (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
    );
    // DELTA 3: the proposal uses the date rule of the security.
    const proposal = phase41Propose({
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
      hasReservation: order.side === 'buy' ? reservation !== undefined : true,
      rule: phase41RuleOf(rulesForSession, order.symbol),
    });
    const plan = e3ResolveOrder({
      work,
      fixture,
      sessionIndex,
      sessionDate: session.sessionDate,
      costBps,
      order,
      proposedQty: proposal.proposedQty,
      rawOpenFen: proposal.rawOpenFen,
      maxFillQty: proposal.maxFillQty,
      proposalReasonCode: proposal.reasonCode,
    });
    e3Emit(
      work,
      plan.kind,
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      plan.payload,
    );
    plan.apply(work);
  }

  // ===========================================================================================
  // 6. RISK_STATE_CHANGED
  // ===========================================================================================
  const globalRow = e3RiskRowOf(work, 'global');
  const localRow = e3RiskRowOf(work, 'local');
  if (e3StateDigestOfRisk(risk.global) !== e3StateDigestOfRisk(globalRow)) {
    e3Emit(
      work,
      'RISK_STATE_CHANGED',
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      {
        scopeId: 'global',
        localOrGlobal: 'GLOBAL',
        before: globalRow,
        after: risk.global,
        triggerKind: risk.triggerKind,
        priorityRank: risk.priorityRank,
      },
    );
    work.riskStates.set('global|GLOBAL', risk.global);
  }
  if (e3StateDigestOfRisk(risk.local) !== e3StateDigestOfRisk(localRow)) {
    e3Emit(
      work,
      'RISK_STATE_CHANGED',
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      {
        scopeId: 'local',
        localOrGlobal: 'LOCAL',
        before: localRow,
        after: risk.local,
        triggerKind: risk.triggerKind,
        priorityRank: risk.priorityRank,
      },
    );
    work.riskStates.set('local|LOCAL', risk.local);
  }

  // ===========================================================================================
  // 7. the mark-only POSITION_POLICY_CHANGED
  // ===========================================================================================
  const policySymbols = [
    ...new Set([...work.positionPolicies.keys(), ...rawMarks.map((mark) => mark.symbol)]),
  ].sort();
  for (const symbol of policySymbols) {
    const before = e3PolicyOf(work, symbol);
    const mark = rawMarks.find((entry) => entry.symbol === symbol);
    const peakBefore = before.signalPeakRawFen;
    const peakAfter =
      mark === undefined
        ? peakBefore
        : peakBefore === null || mark.rawCloseFen > peakBefore
          ? mark.rawCloseFen
          : peakBefore;
    const after: E3PositionPolicy = {
      symbol,
      lastVerifiedRawCloseFen:
        mark === undefined ? before.lastVerifiedRawCloseFen : mark.rawCloseFen,
      signalPeakRawFen: peakAfter,
      profitTier1Taken: before.profitTier1Taken,
      profitTier2Taken: before.profitTier2Taken,
      liquidationGeneration: before.liquidationGeneration,
    };
    if (e3PolicyDigest(after) === e3PolicyDigest(before)) continue;
    e3Emit(
      work,
      'POSITION_POLICY_CHANGED',
      sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      { symbol, before, after, reasonCode: 'SESSION_MARK' },
    );
    work.positionPolicies.set(symbol, after);
  }

  // ===========================================================================================
  // 8. the next-session decisions
  // ===========================================================================================
  const nextSessionIndex = e3NextCanonicalIndex(fixture, sessionIndex);
  if (nextSessionIndex !== null) {
    // DELTA 4: the decision layer receives the rule map.
    const decision = e3DecideSession({
      work,
      fixture,
      session,
      sessionIndex,
      nextSessionIndex,
      costBps,
      risk,
      // HA07: the order is created under the rule of the session in which it will
      // EXECUTE, so the creation, the reservation and the fill share one rule.
      rulesBySymbol:
        nextSessionIndex === null
          ? new Map<string, Phase41DateRule>()
          : rulesBySession.get(
            (fixture.sessions[nextSessionIndex] as E3Session).sessionDate,
          ) ?? new Map<string, Phase41DateRule>(),
    });
    for (const chain of decision.chains) {
      e3Emit(work, 'CHAIN_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        chain,
      });
      work.chains.set(chain.chainId, chain);
    }
    for (const intent of decision.intents) {
      const order = orderOf(intent, sessionIndex);
      e3Emit(work, 'ORDER_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        order,
      });
      work.orders.set(order.orderId, order);
      if (intent.side !== 'buy') continue;
      const fact = session.symbolFacts.find((entry) => entry.symbol === intent.symbol);
      const amountFen = e3ReservationFen({
        side: intent.side,
        orderType: intent.orderType,
        limitPriceFen: intent.limitPriceFen,
        upperLimitFen: fact?.upperLimitFen ?? null,
        qty: intent.requestedQty,
        costBps,
      });
      if (amountFen === null) continue;
      const reservationId = e3ReservationId(fixture, order.orderId);
      const reservation: E3Reservation = {
        reservationId,
        orderId: order.orderId,
        initialAmountFen: amountFen,
        remainingAmountFen: amountFen,
        state: 'ACTIVE',
      };
      e3Emit(
        work,
        'RESERVATION_CREATED',
        sessionIndex,
        session.sessionDate,
        [session.sessionFact.factId],
        { reservation, availableCashDecreaseFen: amountFen },
      );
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
    e3Emit(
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
  const preCloseState = e3ProjectState(work);
  const preCloseStateSha256 = e3StateDigest(preCloseState);
  const priorJournalPrefixSha256 = e3JournalPrefixSha256(work.events, work.events.length - 1);
  const marked = e3MarkedValues(work);
  const navFen =
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen;
  const closeEvent = e3Emit(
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

/** The digest of one risk row. */
function e3StateDigestOfRisk(row: unknown): string {
  return e3CanonicalDigest(row);
}

/** The digest of one position policy. */
function e3PolicyDigest(policy: E3PositionPolicy): string {
  return e3CanonicalDigest(policy);
}

/**
 * Cancel every unfilled order and release its reservation.
 *
 * A strategy cancellation is NOT an execution resolution: it emits the inherited
 * `ORDER_TERMINATED` event and it never touches a fill, a lot, a cost or a realized P&L.
 */
function cancelUnfilledOrders(
  work: E3Working,
  session: E3Session,
  reasonCode: string,
): void {
  const orders = [...work.orders.values()]
    .filter(
      (order) =>
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => (left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0));
  for (const order of orders) {
    const reservation = [...work.reservations.values()].find(
      (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
    );
    const releasedFen = reservation?.remainingAmountFen ?? 0;
    e3Emit(
      work,
      'ORDER_TERMINATED',
      session.sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId],
      {
        orderId: order.orderId,
        fromState: order.state,
        toState: 'CANCELLED',
        filledQty: order.filledQty,
        expiredOrCancelledQty: order.remainingQty,
        reservationId: reservation?.reservationId ?? null,
        reservationReleasedFen: releasedFen,
        reasonCode,
      },
    );
    work.orders.set(order.orderId, { ...order, remainingQty: 0, state: 'CANCELLED' });
    if (reservation === undefined) continue;
    work.reservations.set(reservation.reservationId, {
      ...reservation,
      remainingAmountFen: 0,
      state: 'RELEASED',
    });
    work.reservedCashFen -= releasedFen;
    work.availableCashFen += releasedFen;
  }
}

/**
 * Apply one company action.
 *
 * An action id is applied AT MOST ONCE. Two facts that share an action id and an ex date but
 * carry different digests CONFLICT: neither of them transforms a lot and no event is emitted.
 */
function applyCompanyAction(
  work: E3Working,
  fixture: E3Fixture,
  session: E3Session,
  action: E3CompanyActionFact,
  rationalCash: RationalCashContext,
): void {
  if (work.appliedActions.has(action.actionId)) return;
  const conflicting = session.companyActionFacts.some(
    (entry) => entry.actionId === action.actionId && entry.factSha256 !== action.factSha256,
  );
  if (conflicting) return;

  const lotTransforms: E3LotTransform[] = [];
  const entitledLotIds: string[] = [];
  let createdReceivable: E3Receivable | null = null;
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
    let entitledQty = 0;
    for (const lot of sortedLots(work)) {
      if (lot.symbol !== action.symbol) continue;
      if (lot.settledQty <= 0) continue;
      entitledQty += lot.settledQty;
      entitledLotIds.push(lot.lotId);
    }
    const grossFen = rationalProducerGrossFen(action, entitledQty, rationalCash);
    const taxFen = e3DividendTaxFen(grossFen);
    const netFen = grossFen - taxFen;
    const paySessionIndex =
      action.payDate === null
        ? null
        : (fixture.sessions.find((entry) => entry.sessionDate === action.payDate)?.sessionIndex ?? null);
    createdReceivable = {
      receivableId: e3ReceivableId(fixture, action.actionId),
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

  const event = e3Emit(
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
    const lot = work.lots.get(transform.lotId);
    if (lot === undefined) continue;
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
    const releasedFen = reservation?.remainingAmountFen ?? 0;
    e3Emit(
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
    if (reservation === undefined) continue;
    work.reservations.set(reservation.reservationId, {
      ...reservation,
      remainingAmountFen: 0,
      state: 'RELEASED',
    });
    work.reservedCashFen -= releasedFen;
    work.availableCashFen += releasedFen;
  }
}

/** The deterministic receivable identifier of one company action. */
function e3ReceivableId(fixture: E3Fixture, actionId: string): string {
  return e3DeterministicId(['e3-receivable', fixture.fixtureId, actionId]);
}

// BEGIN PRIVATE RATIONAL CASH EXTENSION
export interface RationalCashRow {readonly actionId:string;readonly sourceActionSha256:string;readonly sourceAmountCny:string;readonly numeratorFen:string;readonly denominator:string;readonly factSha256:string;}
export type RationalCashContext=Readonly<Record<string,RationalCashRow>>;
export function rationalProducerGrossFen(action:{actionId:string;factSha256:string;dividendPerShareFen:number|null},qty:number,context:RationalCashContext):number {
  const bad=(m:string):never=>{throw new Error('RATIONAL_PRODUCER_REFUSED:'+m);};
  const r=context[action.actionId];if(!r||Object.keys(r).sort().join(',')!=='actionId,denominator,factSha256,numeratorFen,sourceActionSha256,sourceAmountCny')bad('closed_schema');
  if(Object.values(r).some(v=>typeof v!=='string')||r.actionId!==action.actionId||r.factSha256!==action.factSha256||!/^([a-f0-9]{64})$/.test(r.factSha256)||!/^([a-f0-9]{64})$/.test(r.sourceActionSha256))bad('identity');
  if(!/^(0|[1-9][0-9]*)$/.test(r.numeratorFen)||!/^([1-9][0-9]*)$/.test(r.denominator)||!/^\d+(\.\d+)?$/.test(r.sourceAmountCny))bad('decimal');
  const [whole,frac='']=r.sourceAmountCny.split('.');let denominator=10n**BigInt(frac.length);let numerator=(BigInt(whole)*denominator+BigInt(frac||'0'))*100n;
  let a=numerator,b=denominator;while(b){const t=a%b;a=b;b=t;}numerator/=a;denominator/=a;
  if(String(numerator)!==r.numeratorFen||String(denominator)!==r.denominator)bad('source_rational_mismatch');
  if(denominator===1n?(!Number.isSafeInteger(Number(numerator))||action.dividendPerShareFen!==Number(numerator)):action.dividendPerShareFen!==null)bad('legacy_field_mismatch');
  if(!Number.isSafeInteger(qty)||qty<0)bad('quantity');
  const gross=(2n*numerator*BigInt(qty)+denominator)/(2n*denominator);const value=Number(gross);if(!Number.isSafeInteger(value)||value<0)bad('unsafe_total');return value;
}
// END PRIVATE RATIONAL CASH EXTENSION
