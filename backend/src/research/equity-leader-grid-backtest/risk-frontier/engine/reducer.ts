/**
 * ELG-E1 — the session reducer: the ONLY state transition boundary.
 *
 * The reducer receives the immutable prior state and one fully declared fixture session
 * and returns the new immutable state plus the append-only events.
 *
 * The session processing order is the frozen pipeline:
 *
 *   1. effective company actions and their cancellations (the ex-date open);
 *   2. the pending pay-date cash credit of a PRIOR session (the open, before the orders);
 *   3. the T+1 settlement;
 *   4. the attempts of the orders whose earliest session is this one, with their
 *      reservations — these are the orders created by the DECISIONS of the previous
 *      session, so the decision block of the pipeline precedes them;
 *   5. the pay-date-close receivable transfer;
 *   6. the raw-close mark and the NAV;
 *   7. the risk and the strategy decisions for the NEXT canonical session, which consume
 *      the mark of this session.
 *
 * R1 (review 41):
 *
 *   - F3: a sell returns the EXACT allocated parent basis it consumed and the realized
 *     P&L it produced; the partial remainder stays bound to the chain;
 *   - F4: a company action cancels EVERY unfilled GRID order, buys AND sells, releases
 *     each reservation and emits exactly ONE terminal record per cancelled order; the
 *     ordinary core orders are NEVER cancelled; an exact duplicate is idempotent and a
 *     conflicting action fails closed;
 *   - F5: the transition is PURE. The working state is a DEEP COPY, so nothing that is
 *     reachable from the input state, the fixture or the prior account is ever mutated;
 *   - F6: every event is a FLAT, CLOSED record of its kind and binds the EXACT
 *     `sourceFactIds` of the facts it used;
 *   - F8: every terminal record carries the amount that was ACTUALLY released;
 *   - F9: the conditional rebuy of a fully sold child is implemented.
 */

import {
  canonicalDigest,
  compareBuyCompetition,
  deterministicId,
  floorToBuyLot,
  roundHalfUp,
} from './canonical.js';
import {
  applyCashDividend,
  applyShareAction,
  isKnownByBoundary,
} from './company-actions.js';
import {
  companyActionFactIds,
  ElgE1FixtureValidation,
  isFactBlocked,
  isFactUsableAt,
  isMarkableFact,
  symbolFactIds,
} from './fixtures.js';
import {
  ELG_E1_MAX_GRID_LEVELS,
  gridChildSellLimitFen,
  gridLevelQuantity,
  gridMultiplierOf,
  gridOrderAffordable,
  gridParentBuyLimitFen,
  gridRebuyLimitFen,
  gridSpacingFen,
  isGridArm,
  lowestFreeLevel,
} from './grid.js';
import {
  computeNav,
  fifoLots,
  reduceReservation,
  reservedCashFen,
  sellableQty,
  totalQty,
} from './ledger.js';
import {
  buildAttempt,
  buildFill,
  allocateRealizedPnlFen,
  evaluateAttempt,
  factOf,
  isTerminalOrderState,
  lotsForFill,
  reservationAmountFen,
} from './orders.js';
import { applyRiskPolicy, initialRiskState } from './risk.js';
import {
  ELG_E1_BUY_LOT_SIZE,
  ELG_E1_COST_SLICE_BPS,
  ELG_E1_DECISION_PRIORITY_ORDER,
  ELG_E1_SCHEMA_VERSION,
  ELG_E1_STAGE_ID,
  ELG_E1_STRATEGY_ID,
  ElgE1Attempt,
  ElgE1Chain,
  ElgE1EngineState,
  ElgE1Event,
  ElgE1Fill,
  ElgE1FixtureBundle,
  ElgE1GridLevel,
  ElgE1Lot,
  ElgE1Order,
  ElgE1OrderReason,
  ElgE1OrderType,
  ElgE1Receivable,
  ElgE1Reservation,
  ElgE1RiskState,
  ElgE1Sleeve,
  ElgE1Side,
  decisionPriorityRank,
} from './types.js';

/** The accepted maximum position weight, in parts per million. */
export const ELG_E1_MAX_POSITION_PPM = 230_000;
/** The accepted maximum group weight, in parts per million. */
export const ELG_E1_MAX_GROUP_PPM = 460_000;
/** The accepted trade band, in parts per million. */
export const ELG_E1_TRADE_BAND_PPM = 60_000;
/** The accepted hard stop, in parts per million. */
export const ELG_E1_HARD_STOP_PPM = 90_000;
/** The accepted trailing activation, in parts per million. */
export const ELG_E1_TRAILING_ACTIVATION_PPM = 180_000;
/** The accepted trailing stop, in parts per million. */
export const ELG_E1_TRAILING_STOP_PPM = 120_000;
/** The accepted first profit tier, in parts per million. */
export const ELG_E1_PROFIT_TIER_1_PPM = 200_000;
/** The accepted second profit tier, in parts per million. */
export const ELG_E1_PROFIT_TIER_2_PPM = 350_000;
/** The profit-tier scale sequence. */
export const ELG_E1_PROFIT_TIER_SCALES = Object.freeze([1, 0.75, 0.5625] as const);
/** The core weight of a grid arm. */
export const ELG_E1_CORE_WEIGHT_PPM = 700_000;
/** The tactical weight of a grid arm. */
export const ELG_E1_TACTICAL_WEIGHT_PPM = 300_000;

/** The decision priority of the order reasons. */
export const ELG_E1_DECISION_PRIORITY = ELG_E1_DECISION_PRIORITY_ORDER;

/** The rank of an order reason. */
export function decisionRank(reason: ElgE1OrderReason): number {
  return decisionPriorityRank(reason);
}

/**
 * The body of one event: the kind-specific fields of a FLAT, CLOSED record.
 *
 * The distributive conditional keeps the narrowed `kind` of every member of the union.
 */
export type ElgE1EventBody = ElgE1Event extends infer T
  ? T extends ElgE1Event
    ? Omit<
        T,
        | 'schemaVersion'
        | 'strategyId'
        | 'stageId'
        | 'fixtureId'
        | 'armId'
        | 'cellId'
        | 'eventId'
        | 'sessionIndex'
        | 'sessionDate'
        | 'sequence'
      >
    : never
  : never;

/** The private mutable working state of one session. */
interface Work {
  availableCashFen: number;
  pendingCashCreditFen: number;
  receivablesNetFen: number;
  liabilitiesFen: number;
  lots: ElgE1Lot[];
  reservations: ElgE1Reservation[];
  orders: ElgE1Order[];
  chains: ElgE1Chain[];
  attempts: ElgE1Attempt[];
  fills: ElgE1Fill[];
  receivables: ElgE1Receivable[];
  appliedActionIds: string[];
  appliedActionDigests: Record<string, string>;
  entitlements: Record<string, number>;
  lastVerifiedRawCloseFen: Record<string, number>;
  signalPeakFen: Record<string, number>;
  tier20Filled: Record<string, boolean>;
  tier35Filled: Record<string, boolean>;
  liquidationGenerations: Record<string, number>;
  risk: ElgE1RiskState;
  events: ElgE1Event[];
  sequence: number;
  blockedFactCount: number;
}

/** The initial engine state of a bundle. */
export function initialEngineState(bundle: ElgE1FixtureBundle): ElgE1EngineState {
  return {
    fixtureId: bundle.fixtureId,
    armId: bundle.armId,
    cellId: bundle.cellId,
    sessionIndex: -1,
    account: {
      availableCashFen: bundle.initialCapitalFen,
      reservedCashFen: 0,
      pendingCashCreditFen: 0,
      receivablesNetFen: 0,
      liabilitiesFen: 0,
      lots: [],
      reservations: [],
      orders: [],
      chains: [],
      attempts: [],
      fills: [],
      receivables: [],
      appliedActionIds: [],
      appliedActionDigests: {},
      entitlements: {},
      navFen: bundle.initialCapitalFen,
      coreMarketValueFen: 0,
      tacticalMarketValueFen: 0,
    },
    risk: initialRiskState(),
    events: [],
    sequence: 0,
    blockedFactCount: 0,
    liquidationGenerations: {},
    lastVerifiedRawCloseFen: {},
    signalPeakFen: {},
    tier20Filled: {},
    tier35Filled: {},
  };
}

/**
 * The canonical digest of the MUTABLE part of a state.
 *
 * F5: the digest of the input state is taken before every focused transition and after it.
 * The two digests MUST be identical: the transition never mutates its input.
 */
export function stateMutableDigest(state: ElgE1EngineState): string {
  return canonicalDigest({
    account: state.account,
    risk: state.risk,
    lastVerifiedRawCloseFen: state.lastVerifiedRawCloseFen,
    signalPeakFen: state.signalPeakFen,
    tier20Filled: state.tier20Filled,
    tier35Filled: state.tier35Filled,
    liquidationGenerations: state.liquidationGenerations,
    blockedFactCount: state.blockedFactCount,
  });
}

/** Freeze the working state back into the immutable engine state. */
function freeze(state: ElgE1EngineState, work: Work, sessionIndex: number): ElgE1EngineState {
  const nav = computeNav(
    {
      availableCashFen: work.availableCashFen,
      reservedCashFen: reservedCashFen(work.reservations),
      pendingCashCreditFen: work.pendingCashCreditFen,
      receivablesNetFen: work.receivablesNetFen,
      liabilitiesFen: work.liabilitiesFen,
      lots: work.lots,
    },
    work.lastVerifiedRawCloseFen,
  );
  return {
    ...state,
    sessionIndex,
    account: {
      availableCashFen: work.availableCashFen,
      reservedCashFen: nav.reservedCashFen,
      pendingCashCreditFen: work.pendingCashCreditFen,
      receivablesNetFen: work.receivablesNetFen,
      liabilitiesFen: work.liabilitiesFen,
      lots: work.lots,
      reservations: work.reservations,
      orders: work.orders,
      chains: work.chains,
      attempts: work.attempts,
      fills: work.fills,
      receivables: work.receivables,
      appliedActionIds: work.appliedActionIds,
      appliedActionDigests: work.appliedActionDigests,
      entitlements: work.entitlements,
      navFen: nav.navFen,
      coreMarketValueFen: nav.coreMarketValueFen,
      tacticalMarketValueFen: nav.tacticalMarketValueFen,
    },
    risk: work.risk,
    events: work.events,
    sequence: work.sequence,
    blockedFactCount: work.blockedFactCount,
    liquidationGenerations: work.liquidationGenerations,
    lastVerifiedRawCloseFen: work.lastVerifiedRawCloseFen,
    signalPeakFen: work.signalPeakFen,
    tier20Filled: work.tier20Filled,
    tier35Filled: work.tier35Filled,
  };
}

/** The depth profile of a bundle. */
export function depthProfileOf(bundle: ElgE1FixtureBundle): { brake: number; exit: number } {
  switch (bundle.depthProfileId) {
    case 'MODERATE':
      return { brake: 0.15, exit: 0.2 };
    case 'RELAXED':
      return { brake: 0.2, exit: 0.3 };
    default:
      return { brake: 0.1, exit: 0.16 };
  }
}

/** The duration limit of a bundle. */
export function durationLimitOf(bundle: ElgE1FixtureBundle): number | null {
  switch (bundle.durationPolicyId) {
    case '30':
      return 30;
    case '60':
      return 60;
    case '90':
      return 90;
    default:
      return null;
  }
}

/** The next CANONICAL session index after the current one. */
export function nextCanonicalSessionIndex(
  bundle: ElgE1FixtureBundle,
  sessionIndex: number,
): number | null {
  for (let index = sessionIndex + 1; index < bundle.sessions.length; index += 1) {
    if (bundle.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The index of the session with the given date. */
function sessionIndexOf(bundle: ElgE1FixtureBundle, sessionDate: string): number | null {
  const index = bundle.sessions.findIndex((session) => session.sessionDate === sessionDate);
  return index < 0 ? null : index;
}

/** The volume-weighted signal cost of the lots of one symbol, in fen. */
function signalCostOf(lots: ElgE1Lot[], symbol: string): number | null {
  const held = fifoLots(lots, symbol, undefined).filter((lot) => lot.qty > 0);
  const heldQty = held.reduce((total, lot) => total + lot.qty, 0);
  if (heldQty === 0) return null;
  const weighted = held.reduce((total, lot) => total + lot.signalCostFen * lot.qty, 0);
  return roundHalfUp(weighted, heldQty);
}

/** The risk reason and the profit scale of one held symbol. */
interface ElgE1HoldingRisk {
  readonly riskReason: ElgE1OrderReason | null;
  readonly profitScale: number;
  readonly gain: number;
  readonly signalPeakFen: number;
}

/** Compute the risk reason and the profit scale of one held symbol. */
function holdingRisk(
  work: Work,
  symbol: string,
  priorQfqCloseFen: number | null,
  signalPeakFen: number,
  trendValid: boolean | null,
): ElgE1HoldingRisk {
  const signalCostFen = signalCostOf(work.lots, symbol);
  if (signalCostFen === null || signalCostFen <= 0 || priorQfqCloseFen === null) {
    return { riskReason: null, profitScale: 1, gain: 0, signalPeakFen };
  }
  const gain = priorQfqCloseFen / signalCostFen - 1;
  const trailingDrawdown = signalPeakFen > 0 ? priorQfqCloseFen / signalPeakFen - 1 : 0;
  const tier20Filled = work.tier20Filled[symbol] === true;
  const tier35Filled = work.tier35Filled[symbol] === true;
  let riskReason: ElgE1OrderReason | null = null;
  if (gain <= -ELG_E1_HARD_STOP_PPM / 1_000_000) riskReason = 'HARD_STOP';
  else if (
    signalPeakFen / signalCostFen - 1 >= ELG_E1_TRAILING_ACTIVATION_PPM / 1_000_000 &&
    trailingDrawdown <= -ELG_E1_TRAILING_STOP_PPM / 1_000_000
  ) {
    riskReason = 'TRAILING_STOP';
  } else if (!tier35Filled && gain >= ELG_E1_PROFIT_TIER_2_PPM / 1_000_000) {
    riskReason = 'PROFIT_TIER_2';
  } else if (trendValid === false) {
    // The trend is INVALID: the signal is invalidated and the position is exited. The
    // invalidation has the frozen precedence over the profit tiers.
    riskReason = 'INVALIDATION';
  } else if (!tier20Filled && gain >= ELG_E1_PROFIT_TIER_1_PPM / 1_000_000) {
    riskReason = 'PROFIT_TIER_1';
  }
  const triggeredTierCount =
    (tier20Filled ? 1 : 0) +
    (tier35Filled ? 1 : 0) +
    (riskReason === 'PROFIT_TIER_1' || riskReason === 'PROFIT_TIER_2' ? 1 : 0);
  const profitScale =
    triggeredTierCount === 0
      ? ELG_E1_PROFIT_TIER_SCALES[0]
      : triggeredTierCount === 1
        ? ELG_E1_PROFIT_TIER_SCALES[1]
        : ELG_E1_PROFIT_TIER_SCALES[2];
  return { riskReason, profitScale, gain, signalPeakFen };
}

/** One intent of a decision session. */
interface ElgE1Intent {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: ElgE1Sleeve;
  readonly side: ElgE1Side;
  readonly orderType: ElgE1OrderType;
  readonly requestedQty: number;
  readonly limitPriceFen: number | null;
  readonly reason: ElgE1OrderReason;
  readonly gridLevel: ElgE1GridLevel;
  readonly earliestSessionIndex: number;
  readonly liquidationObligation: boolean;
}

/**
 * Reduce one session.
 *
 * The function is pure: the same prior state and the same session always produce the same
 * next state and the same events, and nothing reachable from the input is mutated.
 */
export function reduceSession(
  state: ElgE1EngineState,
  bundle: ElgE1FixtureBundle,
  sessionIndex: number,
  validation: ElgE1FixtureValidation,
): ElgE1EngineState {
  const session = bundle.sessions[sessionIndex];
  if (session === undefined) {
    throw new Error(`the bundle ${bundle.fixtureId} has no session ${sessionIndex}`);
  }
  const costBps = ELG_E1_COST_SLICE_BPS[bundle.costSliceId];

  // F5: every mutable object that is reachable from the input is DEEP COPIED. The events
  // are append-only and are never mutated, so the array is copied but its elements are
  // shared.
  const work: Work = {
    availableCashFen: state.account.availableCashFen,
    pendingCashCreditFen: state.account.pendingCashCreditFen,
    receivablesNetFen: state.account.receivablesNetFen,
    liabilitiesFen: state.account.liabilitiesFen,
    lots: state.account.lots.map((lot) => ({ ...lot })),
    reservations: state.account.reservations.map((reservation) => ({ ...reservation })),
    orders: state.account.orders.map((order) => ({ ...order })),
    chains: state.account.chains.map((chain) => ({ ...chain, boundLotIds: [...chain.boundLotIds] })),
    attempts: state.account.attempts.map((attempt) => ({ ...attempt })),
    fills: state.account.fills.map((fill) => ({ ...fill, boundLotIds: [...fill.boundLotIds] })),
    receivables: state.account.receivables.map((receivable) => ({ ...receivable })),
    appliedActionIds: [...state.account.appliedActionIds],
    appliedActionDigests: { ...state.account.appliedActionDigests },
    entitlements: { ...state.account.entitlements },
    lastVerifiedRawCloseFen: { ...state.lastVerifiedRawCloseFen },
    signalPeakFen: { ...state.signalPeakFen },
    tier20Filled: { ...state.tier20Filled },
    tier35Filled: { ...state.tier35Filled },
    liquidationGenerations: { ...state.liquidationGenerations },
    risk: { ...state.risk },
    events: [...state.events],
    sequence: state.sequence,
    blockedFactCount: state.blockedFactCount,
  };

  // The facts that are USED by this session: the usable facts that carry a raw close are
  // the marks, and the session-wide events bind exactly them.
  const markableFacts = session.facts.filter((fact) => isMarkableFact(fact, session));
  const markFactIds = [session.factId, ...markableFacts.map((fact) => fact.factId)].sort();

  const push = (body: ElgE1EventBody): void => {
    work.sequence += 1;
    work.events.push({
      schemaVersion: ELG_E1_SCHEMA_VERSION,
      strategyId: ELG_E1_STRATEGY_ID,
      stageId: ELG_E1_STAGE_ID,
      fixtureId: bundle.fixtureId,
      armId: bundle.armId,
      cellId: bundle.cellId,
      eventId: deterministicId([
        'event',
        bundle.fixtureId,
        bundle.cellId,
        sessionIndex,
        work.sequence,
        body.kind,
      ]),
      sessionIndex,
      sessionDate: session.sessionDate,
      sequence: work.sequence,
      ...body,
    } as ElgE1Event);
  };

  // =========================================================================================
  // 1. effective company actions and their cancellations
  // =========================================================================================
  const effectiveActions = bundle.companyActions.filter(
    (action) => action.exDate !== null && action.exDate === session.sessionDate,
  );
  for (const action of effectiveActions) {
    const actionSourceFactIds = companyActionFactIds(session, action.symbol, action.factId);
    const digest = companyActionDigestOf(action);
    const appliedDigest = work.appliedActionDigests[action.actionId];
    if (appliedDigest !== undefined) {
      // F4: an EXACT duplicate is idempotent; a CONFLICTING action fails closed and the
      // affected symbol is counted as blocked.
      if (appliedDigest === digest) {
        push({
          kind: 'COMPANY_ACTION',
          sourceFactIds: actionSourceFactIds,
          actionId: action.actionId,
          symbol: action.symbol,
          actionType: action.actionType,
          entitlementQty: 0,
          shareFactorNumerator: action.shareFactorNumerator,
          shareFactorDenominator: action.shareFactorDenominator,
          dividendPerShareFen: action.dividendPerShareFen,
          grossReceivableFen: null,
          taxLiabilityFen: null,
          netReceivableFen: null,
          state: 'IDEMPOTENT_DUPLICATE',
        });
        continue;
      }
      work.blockedFactCount += 1;
      push({
        kind: 'COMPANY_ACTION',
        sourceFactIds: actionSourceFactIds,
        actionId: action.actionId,
        symbol: action.symbol,
        actionType: action.actionType,
        entitlementQty: 0,
        shareFactorNumerator: action.shareFactorNumerator,
        shareFactorDenominator: action.shareFactorDenominator,
        dividendPerShareFen: action.dividendPerShareFen,
        grossReceivableFen: null,
        taxLiabilityFen: null,
        netReceivableFen: null,
        state: 'BLOCKED_CONFLICT',
      });
      continue;
    }
    if (!isKnownByBoundary(action, session.sessionCloseAt)) {
      push({
        kind: 'COMPANY_ACTION',
        sourceFactIds: actionSourceFactIds,
        actionId: action.actionId,
        symbol: action.symbol,
        actionType: action.actionType,
        entitlementQty: 0,
        shareFactorNumerator: action.shareFactorNumerator,
        shareFactorDenominator: action.shareFactorDenominator,
        dividendPerShareFen: action.dividendPerShareFen,
        grossReceivableFen: null,
        taxLiabilityFen: null,
        netReceivableFen: null,
        state: 'DEFERRED',
      });
      continue;
    }

    // F4: EVERY unfilled GRID order of the symbol is cancelled — the buys AND the sells.
    // The ordinary core orders are NEVER cancelled by a company action.
    for (const order of work.orders) {
      if (order.symbol !== action.symbol) continue;
      if (isTerminalOrderState(order.state)) continue;
      if (order.chainId === null) continue;
      const releasedFen = releaseOrderReservation(work, order, sessionIndex);
      work.availableCashFen += releasedFen;
      order.state = 'CANCELLED';
      order.terminalSessionIndex = sessionIndex;
      order.attemptReason = 'CANCELLED_BY_COMPANY_ACTION';
      // The unfilled quantity STAYS the remaining quantity: the cancellation is the
      // terminal STATE and the quantity conservation still holds.
      order.releasedReservationFen = releasedFen;
      if (releasedFen > 0) {
        const reservation = work.reservations.find(
          (entry) => entry.reservationId === order.reservationId,
        );
        if (reservation !== undefined) {
          push({
            kind: 'RESERVATION',
            sourceFactIds: actionSourceFactIds,
            reservationId: reservation.reservationId,
            orderId: order.orderId,
            amountFen: reservation.amountFen,
            state: 'RELEASED',
            releasedFen: reservation.releasedFen,
          });
        }
      }
      // F8: exactly ONE terminal record per cancelled order, with the true release.
      push({
        kind: 'ORDER_TERMINAL',
        sourceFactIds: actionSourceFactIds,
        orderId: order.orderId,
        terminalState: 'CANCELLED',
        filledQty: order.filledQty,
        expiredOrCancelledQty: Math.max(0, order.requestedQty - order.filledQty),
        releasedReservationFen: releasedFen,
      });
    }

    if (action.actionType === 'CASH_DIVIDEND') {
      const entitledQty =
        work.entitlements[action.symbol] ??
        work.lots
          .filter((lot) => lot.symbol === action.symbol)
          .reduce((total, lot) => total + lot.settledQty, 0);
      const applied = applyCashDividend({
        action,
        entitledQty,
        exSessionIndex: sessionIndex,
        paySessionIndex: action.payDate === null ? null : sessionIndexOf(bundle, action.payDate),
        appliedActionIds: work.appliedActionIds,
      });
      work.receivables.push(...applied.receivables);
      work.appliedActionIds = applied.appliedActionIds;
      work.appliedActionDigests[action.actionId] = digest;
      work.receivablesNetFen += applied.detail['netReceivableFen'] as number;
      push({
        kind: 'COMPANY_ACTION',
        sourceFactIds: actionSourceFactIds,
        actionId: action.actionId,
        symbol: action.symbol,
        actionType: action.actionType,
        entitlementQty: entitledQty,
        shareFactorNumerator: null,
        shareFactorDenominator: null,
        dividendPerShareFen: action.dividendPerShareFen,
        grossReceivableFen: applied.detail['grossReceivableFen'] as number,
        taxLiabilityFen: applied.detail['taxLiabilityFen'] as number,
        netReceivableFen: applied.detail['netReceivableFen'] as number,
        state: 'APPLIED',
      });
    } else {
      const applied = applyShareAction({
        action,
        lots: work.lots,
        chains: work.chains,
        appliedActionIds: work.appliedActionIds,
      });
      if (applied.block !== null) {
        work.blockedFactCount += 1;
        push({
          kind: 'COMPANY_ACTION',
          sourceFactIds: actionSourceFactIds,
          actionId: action.actionId,
          symbol: action.symbol,
          actionType: action.actionType,
          entitlementQty: 0,
          shareFactorNumerator: action.shareFactorNumerator,
          shareFactorDenominator: action.shareFactorDenominator,
          dividendPerShareFen: null,
          grossReceivableFen: null,
          taxLiabilityFen: null,
          netReceivableFen: null,
          state: applied.block.status,
        });
        continue;
      }
      work.lots = applied.lots;
      work.chains = applied.chains;
      work.appliedActionIds = applied.appliedActionIds;
      work.appliedActionDigests[action.actionId] = digest;
      push({
        kind: 'COMPANY_ACTION',
        sourceFactIds: actionSourceFactIds,
        actionId: action.actionId,
        symbol: action.symbol,
        actionType: action.actionType,
        entitlementQty: 0,
        shareFactorNumerator: action.shareFactorNumerator,
        shareFactorDenominator: action.shareFactorDenominator,
        dividendPerShareFen: null,
        grossReceivableFen: null,
        taxLiabilityFen: null,
        netReceivableFen: null,
        state: 'APPLIED',
      });
    }
  }

  // =========================================================================================
  // 2. the pending pay-date cash credit of a prior session
  // =========================================================================================
  {
    let creditFen = 0;
    const credited: ElgE1Receivable[] = [];
    for (const receivable of work.receivables) {
      if (receivable.state !== 'PENDING_CASH_CREDIT') continue;
      creditFen += receivable.netFen;
      receivable.state = 'CREDITED';
      credited.push(receivable);
    }
    if (creditFen > 0) {
      // F7: the pending credit moves INTO the available cash. The pending amount leaves
      // the pending balance and the receivable was ALREADY removed from the receivable
      // balance at the pay-date close, so the NAV is unchanged by the credit itself.
      work.availableCashFen += creditFen;
      work.pendingCashCreditFen -= creditFen;
      for (const receivable of credited) {
        const sourceAction = bundle.companyActions.find(
          (action) => action.actionId === receivable.actionId,
        );
        push({
          kind: 'SETTLEMENT',
          sourceFactIds:
            sourceAction === undefined
              ? symbolFactIds(session, receivable.symbol)
              : companyActionFactIds(session, receivable.symbol, sourceAction.factId),
          symbol: receivable.symbol,
          lotId: null,
          receivableId: receivable.receivableId,
          settlementType: 'PAY_DATE_CASH_CREDIT',
          qty: null,
          amountFen: receivable.netFen,
        });
      }
    }
  }

  // =========================================================================================
  // 3. the T+1 settlement
  // =========================================================================================
  for (const lot of work.lots) {
    if (
      lot.settlesAtSessionIndex !== null &&
      lot.settlesAtSessionIndex <= sessionIndex &&
      lot.settledQty < lot.qty
    ) {
      lot.settledQty = lot.qty;
    }
  }

  // =========================================================================================
  // 4. the attempts of the orders whose earliest session is this one
  // =========================================================================================
  const dueOrders = work.orders.filter(
    (order) => order.earliestSessionIndex === sessionIndex && !isTerminalOrderState(order.state),
  );
  for (const order of dueOrders) {
    const fact = factOf(session.facts, order.symbol);
    const factBlocked = fact === undefined || isFactBlocked(validation, order.symbol, sessionIndex);
    const rawOpenFen = fact?.rawOpenFen ?? null;
    const maxFillQty = fact?.maxFillQty ?? null;
    let evaluation = factBlocked
      ? { outcome: 'BLOCKED' as const, reason: 'UNKNOWN_FACT', filledQty: 0, rawOpenFen }
      : evaluateAttempt({
          symbol: order.symbol,
          sleeve: order.sleeve,
          side: order.side,
          orderType: order.orderType,
          limitPriceFen: order.limitPriceFen,
          remainingQty: order.remainingQty,
          rawOpenFen,
          maxFillQty,
          isSuspended: fact?.isSuspended ?? null,
          upperLimitFen: fact?.upperLimitFen ?? null,
          lowerLimitFen: fact?.lowerLimitFen ?? null,
          grade: fact?.grade ?? 'U',
        });
    if (factBlocked) work.blockedFactCount += 1;
    if (order.side === 'sell' && evaluation.outcome !== 'BLOCKED') {
      const heldQty = totalQty(work.lots, order.symbol, order.sleeve);
      const sellable = sellableQty(work.lots, order.symbol, order.sleeve, sessionIndex);
      if (heldQty <= 0) {
        evaluation = { outcome: 'BLOCKED', reason: 'NO_POSITION', filledQty: 0, rawOpenFen };
      } else if (sellable <= 0) {
        evaluation = { outcome: 'BLOCKED', reason: 'T1_NOT_SETTLED', filledQty: 0, rawOpenFen };
      } else if (evaluation.filledQty > sellable) {
        const filledQty = sellable;
        evaluation = {
          outcome: filledQty < order.remainingQty ? 'PARTIAL' : 'FILLED',
          reason: null,
          filledQty,
          rawOpenFen,
        };
      }
    }

    const attempt = buildAttempt({
      order,
      attemptNo: 1,
      evaluation,
      sessionIndex,
      sessionDate: session.sessionDate,
      sequence: work.sequence + 1,
      fixtureId: bundle.fixtureId,
      cellId: bundle.cellId,
      maxFillQty,
    });
    work.attempts.push(attempt);
    order.attemptNo = 1;
    order.attemptOutcome = evaluation.outcome;
    order.attemptReason = evaluation.reason;
    order.state = 'SUBMITTED';
    // The attempt is the decision boundary for any fill.  Emit it while the order still
    // carries its pre-fill remaining quantity, so an independent replay never has to
    // reverse a later cash/lot/order mutation to validate the attempt.
    push({
      kind: 'ATTEMPT',
      sourceFactIds: symbolFactIds(session, order.symbol),
      attemptId: attempt.attemptId,
      orderId: attempt.orderId,
      attemptNo: attempt.attemptNo,
      outcome: attempt.outcome,
      reason: attempt.reason,
      requestedQty: attempt.requestedQty,
      remainingQty: attempt.remainingQty,
      maxFillQty: attempt.maxFillQty,
      filledQty: attempt.filledQty,
      rawOpenFen: attempt.rawOpenFen,
    });

    if (evaluation.filledQty > 0 && evaluation.rawOpenFen !== null) {
      const chain =
        order.chainId === null
          ? undefined
          : work.chains.find((entry) => entry.chainId === order.chainId);
      const boundLotIds = chain === undefined ? null : chain.boundLotIds;
      const consumed = lotsForFill({
        lots: work.lots,
        symbol: order.symbol,
        sleeve: order.sleeve,
        side: order.side,
        qty: evaluation.filledQty,
        boundLotIds,
        sessionIndex,
      });
      work.lots = consumed.lots;
      // F6: the fill BOUNDS the lots it touched. A buy CREATES its lot, so the created lot
      // id is bound to the fill; a sell binds the lots it consumed. The bound set makes the
      // event self-describing, so an independent verifier can reconstruct the lot ledger
      // from the events alone.
      const plannedSequence = work.sequence + 1;
      const plannedFillId = deterministicId([
        'fill',
        bundle.fixtureId,
        bundle.cellId,
        order.orderId,
        plannedSequence,
      ]);
      const createdLotId =
        order.side === 'buy'
          ? deterministicId([
              'lot',
              bundle.fixtureId,
              bundle.cellId,
              order.symbol,
              order.sleeve,
              order.orderId,
              plannedFillId,
            ])
          : null;
      const fill = buildFill({
        order,
        qty: evaluation.filledQty,
        rawOpenFen: evaluation.rawOpenFen,
        costBps,
        chainId: order.chainId,
        boundLotIds: createdLotId === null ? consumed.consumed : [createdLotId],
        allocatedBasisFen: consumed.allocatedBasisFen,
        sessionIndex,
        sessionDate: session.sessionDate,
        sequence: plannedSequence,
        fixtureId: bundle.fixtureId,
        armId: bundle.armId,
        cellId: bundle.cellId,
      });
      work.sequence = fill.sequence;
      work.fills.push(fill);
      work.availableCashFen += fill.cashDeltaFen;
      const newLotId = createdLotId;
      if (order.side === 'buy' && newLotId !== null) {
        const signalCloseFen = fact?.qfqCloseFen ?? null;
        const existing = work.lots.filter(
          (lot) => lot.symbol === order.symbol && lot.sleeve === order.sleeve && lot.qty > 0,
        );
        const existingQty = existing.reduce((total, lot) => total + lot.qty, 0);
        const basis = existing.reduce(
          (total, lot) => total + lot.signalCostFen * lot.qty,
          0,
        );
        const nextQty = existingQty + evaluation.filledQty;
        const nextSignalCost =
          signalCloseFen === null ? 0 : roundHalfUp(basis + evaluation.filledQty * signalCloseFen, nextQty);
        work.lots.push({
          lotId: newLotId,
          symbol: order.symbol,
          sleeve: order.sleeve,
          chainId: order.chainId,
          qty: evaluation.filledQty,
          settledQty: 0,
          acquiredSessionIndex: sessionIndex,
          settlesAtSessionIndex: nextCanonicalSessionIndex(bundle, sessionIndex),
          rawCostBasisFen: evaluation.rawOpenFen * evaluation.filledQty,
          allocatedBuyCostFen: fill.costFen,
          signalCostFen: nextSignalCost,
          realizedPnlFen: 0,
        });
      } else {
        // F3: the realized P&L of the consumed shares is bound to their lots with an
        // exact proportional allocation, so the sum of the lot realized P&L is exactly the
        // realized P&L of the fill.
        const realizedByLot = allocateRealizedPnlFen(
          fill.realizedPnlFen,
          consumed.allocations,
        );
        for (const allocation of consumed.allocations) {
          const lotIndex = work.lots.findIndex((lot) => lot.lotId === allocation.lotId);
          if (lotIndex < 0) continue;
          const lot = work.lots[lotIndex]!;
          const share = realizedByLot.get(allocation.lotId) ?? 0;
          work.lots[lotIndex] = { ...lot, realizedPnlFen: lot.realizedPnlFen + share };
        }
      }
      if (order.reason === 'PROFIT_TIER_1') work.tier20Filled[order.symbol] = true;
      if (order.reason === 'PROFIT_TIER_2') work.tier35Filled[order.symbol] = true;
      // The chain accumulates its filled quantity, its exact basis and its rational VWAP.
      if (order.chainId !== null) {
        const chainIndex = work.chains.findIndex((entry) => entry.chainId === order.chainId);
        if (chainIndex >= 0) {
          const chain = work.chains[chainIndex]!;
          const isBuy = order.side === 'buy';
          if (isBuy) {
            chain.parentFilledQty += evaluation.filledQty;
            chain.parentNotionalFen += fill.rawNotionalFen;
            chain.parentBasisFen += fill.rawNotionalFen + fill.costFen;
            chain.boundLotIds = [
              ...chain.boundLotIds,
              ...consumed.consumed,
              ...(newLotId === null ? [] : [newLotId]),
            ];
            chain.anchorRawFen = evaluation.rawOpenFen;
            chain.state =
              chain.parentFilledQty >= order.requestedQty ? 'FILLED' : 'PARTIALLY_FILLED';
          } else {
            // F3: the chain realized P&L is the sum of the realized P&L of its fills.
            chain.realizedPnlFen += fill.realizedPnlFen;
            // F3: a PARTIALLY consumed lot STAYS bound to the chain and a fully consumed lot
            // also STAYS bound: the binding is the lineage, and the lot ledger carries the
            // remaining quantity. The chain is FILLED when it sold everything it bound.
            chain.soldQty += evaluation.filledQty;
            if (chain.soldQty >= chain.parentFilledQty) chain.state = 'FILLED';
          }
        }
      }
      push({
        kind: 'FILL',
        sourceFactIds: symbolFactIds(session, order.symbol),
        fillId: fill.fillId,
        orderId: fill.orderId,
        chainId: fill.chainId,
        symbol: fill.symbol,
        sleeve: fill.sleeve,
        side: fill.side,
        qty: fill.qty,
        rawOpenFen: fill.rawOpenFen,
        rawNotionalFen: fill.rawNotionalFen,
        costBps: fill.costBps,
        costFen: fill.costFen,
        cashDeltaFen: fill.cashDeltaFen,
        boundLotIds: fill.boundLotIds,
      });
    }

    const filledQty = order.filledQty + evaluation.filledQty;
    const terminalState: ElgE1Order['state'] =
      evaluation.filledQty >= order.remainingQty ? 'FILLED' : 'EXPIRED';
    order.filledQty = filledQty;
    order.remainingQty = Math.max(0, order.remainingQty - evaluation.filledQty);
    order.state = terminalState;
    order.terminalSessionIndex = sessionIndex;
    const releasedFen = releaseOrderReservation(work, order, sessionIndex);
    work.availableCashFen += releasedFen;
    order.releasedReservationFen = releasedFen;
    // A chain whose parent order expired or was cancelled FREES its level: the level is
    // not occupied by a chain that never filled.
    if (order.chainId !== null) {
      const chainIndex = work.chains.findIndex((chain) => chain.chainId === order.chainId);
      if (chainIndex >= 0) {
        const chain = work.chains[chainIndex]!;
        if (chain.parentFilledQty === 0 && chain.state !== 'FILLED') {
          work.chains[chainIndex] = {
            ...chain,
            state: (terminalState as string) === 'CANCELLED' ? 'CANCELLED' : 'EXPIRED',
          };
        }
      }
    }
    if (releasedFen > 0 && order.reservationId !== null) {
      const reservation = work.reservations.find(
        (entry) => entry.reservationId === order.reservationId,
      );
      if (reservation !== undefined) {
        push({
          kind: 'RESERVATION',
          sourceFactIds: symbolFactIds(session, order.symbol),
          reservationId: reservation.reservationId,
          orderId: order.orderId,
          amountFen: reservation.amountFen,
          state: 'RELEASED',
          releasedFen: reservation.releasedFen,
        });
      }
    }
    push({
      kind: 'ORDER_TERMINAL',
      sourceFactIds: symbolFactIds(session, order.symbol),
      orderId: order.orderId,
      terminalState,
      filledQty,
      expiredOrCancelledQty: Math.max(0, order.requestedQty - filledQty),
      releasedReservationFen: releasedFen,
    });
  }

  // =========================================================================================
  // 5. the pay-date-close receivable transfer
  // =========================================================================================
  {
    let pendingFen = 0;
    const transferred: ElgE1Receivable[] = [];
    for (const receivable of work.receivables) {
      if (receivable.state !== 'OPEN') continue;
      if (receivable.paySessionIndex !== sessionIndex) continue;
      receivable.state = 'PENDING_CASH_CREDIT';
      pendingFen += receivable.netFen;
      transferred.push(receivable);
    }
    if (pendingFen > 0) {
      work.pendingCashCreditFen += pendingFen;
      work.receivablesNetFen -= pendingFen;
      for (const receivable of transferred) {
        const sourceAction = bundle.companyActions.find(
          (action) => action.actionId === receivable.actionId,
        );
        push({
          kind: 'SETTLEMENT',
          sourceFactIds:
            sourceAction === undefined
              ? symbolFactIds(session, receivable.symbol)
              : companyActionFactIds(session, receivable.symbol, sourceAction.factId),
          symbol: receivable.symbol,
          lotId: null,
          receivableId: receivable.receivableId,
          settlementType: 'PAY_DATE_PENDING_CREDIT',
          qty: null,
          amountFen: receivable.netFen,
        });
      }
    }
  }

  // =========================================================================================
  // 6. the raw-close mark and the NAV
  // =========================================================================================
  for (const fact of session.facts) {
    // A fact that was observed or becomes effective AFTER the close is NEVER valued and
    // NEVER decides: the mark keeps the last verified raw close.
    if (!isMarkableFact(fact, session)) continue;
    work.lastVerifiedRawCloseFen[fact.symbol] = fact.rawCloseFen as number;
    if (fact.qfqCloseFen !== null && Number.isFinite(fact.qfqCloseFen)) {
      const previous = work.signalPeakFen[fact.symbol] ?? 0;
      if (fact.qfqCloseFen > previous) work.signalPeakFen[fact.symbol] = fact.qfqCloseFen;
    }
  }
  {
    const nav = computeNav(
      {
        availableCashFen: work.availableCashFen,
        reservedCashFen: reservedCashFen(work.reservations),
        pendingCashCreditFen: work.pendingCashCreditFen,
        receivablesNetFen: work.receivablesNetFen,
        liabilitiesFen: work.liabilitiesFen,
        lots: work.lots,
      },
      work.lastVerifiedRawCloseFen,
    );
    push({
      kind: 'NAV',
      sourceFactIds: markFactIds,
      availableCashFen: nav.availableCashFen,
      reservedCashFen: nav.reservedCashFen,
      pendingCashCreditFen: nav.pendingCashCreditFen,
      receivablesNetFen: nav.receivablesNetFen,
      liabilitiesFen: nav.liabilitiesFen,
      coreMarketValueFen: nav.coreMarketValueFen,
      tacticalMarketValueFen: nav.tacticalMarketValueFen,
      navFen: nav.navFen,
      rawMarks: { ...work.lastVerifiedRawCloseFen },
    });
  }

  // =========================================================================================
  // 6b. the dividend entitlement snapshot at the record-date close
  // =========================================================================================
  for (const action of bundle.companyActions) {
    if (action.recordDate !== session.sessionDate) continue;
    if (action.actionType !== 'CASH_DIVIDEND') continue;
    const settled = work.lots
      .filter((lot) => lot.symbol === action.symbol)
      .reduce((total, lot) => total + lot.settledQty, 0);
    work.entitlements[action.symbol] = settled;
  }

  // =========================================================================================
  // 7. the risk and the strategy decisions for the next canonical session
  // =========================================================================================
  const navFen = computeNav(
    {
      availableCashFen: work.availableCashFen,
      reservedCashFen: reservedCashFen(work.reservations),
      pendingCashCreditFen: work.pendingCashCreditFen,
      receivablesNetFen: work.receivablesNetFen,
      liabilitiesFen: work.liabilitiesFen,
      lots: work.lots,
    },
    work.lastVerifiedRawCloseFen,
  ).navFen;

  const depthProfile = depthProfileOf(bundle);
  const riskDecision = session.isCanonicalSession
    ? applyRiskPolicy({
        armId: bundle.armId,
        sessionIndex,
        priorCloseNavFen: navFen,
        reportingPeakFen: work.risk.reportingPeakFen,
        localPolicyPeakFen: work.risk.localPolicyPeakFen,
        brake: depthProfile.brake,
        exit: depthProfile.exit,
        durationPolicyLimit: durationLimitOf(bundle),
        regime: session.regime,
        breadth60: session.breadth60,
        confirmedRecovery: true,
        defensiveRecovery: true,
        priorRisk: work.risk,
      })
    : {
        risk: { ...work.risk },
        depthExit: false,
        durationExit: false,
        triggerKind: work.risk.triggerKind,
        triggerPriorityRank: work.risk.triggerPriorityRank,
      };
  work.risk = riskDecision.risk;
  push({
    kind: 'RISK_DECISION',
    sourceFactIds: markFactIds,
    priorCloseNavFen: navFen,
    reportingPeakFen: work.risk.reportingPeakFen,
    localPolicyPeakFen: work.risk.localPolicyPeakFen,
    accountDrawdown: work.risk.accountDrawdown,
    globalDrawdown: work.risk.globalDrawdown,
    localRiskScale: work.risk.localRiskScale,
    globalRiskScale: work.risk.globalRiskScale,
    targetExposureRatio: work.risk.targetExposureRatio,
    localState: work.risk.localState,
    globalState: work.risk.globalState,
    durationCounter: work.risk.durationCounter,
    cooldownUntilIndex: work.risk.cooldownUntilSessionIndex,
    triggerKind: work.risk.triggerKind,
    priorityRank: work.risk.triggerPriorityRank,
  });

  const nextSessionIndex = session.isCanonicalSession
    ? nextCanonicalSessionIndex(bundle, sessionIndex)
    : null;
  if (nextSessionIndex !== null) {
    const decision = decideOrders({
      work,
      bundle,
      session,
      sessionIndex,
      nextSessionIndex,
      navFen,
      costBps,
      riskDecision,
    });
    for (const intent of decision.intents) {
      push({
        kind: 'ORDER_INTENT',
        sourceFactIds: symbolFactIds(session, intent.symbol),
        orderId: intent.orderId,
        chainId: intent.chainId,
        generation: intent.generation,
        symbol: intent.symbol,
        sleeve: intent.sleeve,
        side: intent.side,
        orderType: intent.orderType,
        requestedQty: intent.requestedQty,
        limitPriceFen: intent.limitPriceFen,
        reason: intent.reason,
        earliestSessionIndex: intent.earliestSessionIndex,
      });
    }
    for (const reservation of decision.reservations) {
      push({
        kind: 'RESERVATION',
        sourceFactIds: symbolFactIds(session, reservation.symbol),
        reservationId: reservation.reservation.reservationId,
        orderId: reservation.reservation.orderId,
        amountFen: reservation.reservation.amountFen,
        state: 'ACTIVE',
        releasedFen: reservation.reservation.releasedFen,
      });
    }
    for (const blocked of decision.blockedCashAttempts) {
      work.sequence += 1;
      work.attempts.push(blocked.attempt);
      work.events.push({
        schemaVersion: ELG_E1_SCHEMA_VERSION,
        strategyId: ELG_E1_STRATEGY_ID,
        stageId: ELG_E1_STAGE_ID,
        fixtureId: bundle.fixtureId,
        armId: bundle.armId,
        cellId: bundle.cellId,
        eventId: deterministicId([
          'event',
          bundle.fixtureId,
          bundle.cellId,
          sessionIndex,
          work.sequence,
          'ATTEMPT',
        ]),
        sessionIndex,
        sessionDate: session.sessionDate,
        sequence: work.sequence,
        kind: 'ATTEMPT',
        sourceFactIds: symbolFactIds(session, blocked.symbol),
        attemptId: blocked.attempt.attemptId,
        orderId: blocked.attempt.orderId,
        attemptNo: blocked.attempt.attemptNo,
        outcome: blocked.attempt.outcome,
        reason: blocked.attempt.reason,
        requestedQty: blocked.attempt.requestedQty,
        remainingQty: blocked.attempt.remainingQty,
        maxFillQty: blocked.attempt.maxFillQty,
        filledQty: blocked.attempt.filledQty,
        rawOpenFen: blocked.attempt.rawOpenFen,
      } as ElgE1Event);
    }
    work.orders.push(...decision.orders);
    work.chains.push(...decision.chains);
    work.reservations.push(...decision.reservations.map((entry) => entry.reservation));
    work.availableCashFen = decision.availableCashFen;
  }

  return freeze(state, work, sessionIndex);
}

/**
 * Release the ACTIVE reservation of one order and return the amount that was released.
 *
 * F8: the returned amount is the amount that was ACTUALLY released, never an assumption.
 */
function releaseOrderReservation(
  work: Work,
  order: ElgE1Order,
  sessionIndex: number,
): number {
  if (order.reservationId === null) return 0;
  const reservation = work.reservations.find(
    (entry) => entry.reservationId === order.reservationId,
  );
  if (reservation === undefined || reservation.state !== 'ACTIVE') return 0;
  const remaining = reservation.amountFen - reservation.releasedFen;
  const release = reduceReservation(
    work.reservations,
    reservation.reservationId,
    remaining,
    sessionIndex,
    'fill',
  );
  work.reservations = release.reservations;
  return release.releasedCashFen;
}

/** The digest of one company action, for the idempotency and conflict rules. */
function companyActionDigestOf(action: ElgE1FixtureBundle['companyActions'][number]): string {
  return canonicalDigest({
    actionId: action.actionId,
    symbol: action.symbol,
    actionType: action.actionType,
    announcedAt: action.announcedAt,
    recordDate: action.recordDate,
    exDate: action.exDate,
    payDate: action.payDate,
    dividendPerShareFen: action.dividendPerShareFen,
    shareFactorNumerator: action.shareFactorNumerator,
    shareFactorDenominator: action.shareFactorDenominator,
  });
}

/** The outcome of the decision step. */
interface ElgE1DecisionOutcome {
  readonly intents: ElgE1Intent[];
  readonly orders: ElgE1Order[];
  readonly chains: ElgE1Chain[];
  readonly reservations: readonly {
    readonly reservation: ElgE1Reservation;
    readonly symbol: string;
  }[];
  readonly blockedCashAttempts: readonly {
    readonly attempt: ElgE1Attempt;
    readonly symbol: string;
  }[];
  readonly availableCashFen: number;
}

/**
 * Decide the orders of one session.
 *
 * The buy competition sorts by `(decisionPriorityRank, decisionIndex, symbol, sleeve,
 * gridLevel, chainId, orderId)` ascending. The reservation is taken in that order, so a
 * scarce cash is allocated deterministically, and an unaffordable buy is a COUNTED blocked
 * attempt with NO order and NO reservation.
 */
function decideOrders(input: {
  readonly work: Work;
  readonly bundle: ElgE1FixtureBundle;
  readonly session: ElgE1FixtureBundle['sessions'][number];
  readonly sessionIndex: number;
  readonly nextSessionIndex: number;
  readonly navFen: number;
  readonly costBps: number;
  readonly riskDecision: ReturnType<typeof applyRiskPolicy>;
}): ElgE1DecisionOutcome {
  const { work, bundle, session, sessionIndex, nextSessionIndex, navFen, costBps } = input;
  const intents: ElgE1Intent[] = [];
  const orders: ElgE1Order[] = [];
  const chains: ElgE1Chain[] = [];
  const reservations: { reservation: ElgE1Reservation; symbol: string }[] = [];
  const blockedCashAttempts: { attempt: ElgE1Attempt; symbol: string }[] = [];
  let availableCashFen = work.availableCashFen;

  const isGrid = isGridArm(bundle.armId);
  const weightOf = new Map<string, number>();
  for (const weight of session.symbolWeights) weightOf.set(weight.symbol, weight.weightPpm);
  const targetExposurePpm = Math.round(input.riskDecision.risk.targetExposureRatio * 1_000_000);
  const zeroTarget = targetExposurePpm === 0;

  const heldSymbols = [...new Set(work.lots.map((lot) => lot.symbol))].sort();

  // ---- the per-symbol risk state ------------------------------------------------------------
  const riskBySymbol = new Map<string, ElgE1HoldingRisk>();
  for (const symbol of heldSymbols) {
    const fact = factOf(session.facts, symbol);
    // A fact that was observed after the close never decides.
    const usable = fact !== undefined && isFactUsableAt(fact, session);
    const priorQfqCloseFen = usable ? (fact?.qfqCloseFen ?? null) : null;
    const trendValid = usable ? (fact?.trendValid ?? null) : null;
    const peak = work.signalPeakFen[symbol] ?? 0;
    riskBySymbol.set(symbol, holdingRisk(work, symbol, priorQfqCloseFen, peak, trendValid));
  }

  // ---- the liquidation obligation -------------------------------------------------------------
  // The liquidation is a PERSISTENT obligation: it reissues one-attempt marketable
  // raw-open sells until the position is flat, even when the depth exit is no longer
  // active and even when the previous attempt was blocked.
  const liquidationSymbols = new Set<string>();
  if (input.riskDecision.depthExit || input.riskDecision.durationExit) {
    for (const symbol of heldSymbols) liquidationSymbols.add(symbol);
  } else {
    for (const order of work.orders) {
      if (!order.liquidationObligation) continue;
      if (order.state === 'FILLED') continue;
      if (totalQty(work.lots, order.symbol) > 0) liquidationSymbols.add(order.symbol);
    }
  }
  if (liquidationSymbols.size > 0) {
    const reason: ElgE1OrderReason = input.riskDecision.depthExit
      ? 'PORTFOLIO_DEPTH_EXIT'
      : input.riskDecision.durationExit
        ? 'PORTFOLIO_DURATION_EXIT'
        : 'PORTFOLIO_DEPTH_EXIT';
    for (const order of work.orders) {
      if (isTerminalOrderState(order.state)) continue;
      const releasedFen = releaseOrderReservation(work, order, sessionIndex);
      availableCashFen += releasedFen;
      order.state = 'CANCELLED';
      order.terminalSessionIndex = sessionIndex;
      order.attemptReason = 'CANCELLED_BY_PORTFOLIO_EXIT';
      order.releasedReservationFen = releasedFen;
    }
    for (const symbol of [...liquidationSymbols].sort()) {
      const qty = totalQty(work.lots, symbol);
      if (qty <= 0) continue;
      const generation = (work.liquidationGenerations[symbol] ?? 0) + 1;
      work.liquidationGenerations[symbol] = generation;
      intents.push({
        orderId: deterministicId([
          'order',
          bundle.fixtureId,
          bundle.cellId,
          symbol,
          'liquidation',
          generation,
        ]),
        chainId: null,
        generation,
        symbol,
        sleeve: 'core',
        side: 'sell',
        orderType: 'MARKETABLE_RAW_OPEN_SELL',
        requestedQty: qty,
        limitPriceFen: null,
        reason,
        gridLevel: 0,
        earliestSessionIndex: nextSessionIndex,
        liquidationObligation: true,
      });
    }
  }

  // ---- the ordinary rebalance ------------------------------------------------------------------
  // A portfolio exit REPLACES the ordinary rebalance: the liquidation obligation is the
  // only sell that may run, so the same shares are never sold twice.
  const portfolioExit = input.riskDecision.depthExit || input.riskDecision.durationExit;
  if (!zeroTarget && !portfolioExit) {
    for (const symbol of [...new Set([...session.selectedSymbols, ...heldSymbols])].sort()) {
      const fact = factOf(session.facts, symbol);
      const usable = fact !== undefined && isFactUsableAt(fact, session);
      const priorRawCloseFen = usable ? (fact?.rawCloseFen ?? null) : null;
      if (priorRawCloseFen === null || priorRawCloseFen <= 0) continue;
      const weightPpm = weightOf.get(symbol) ?? 0;
      const holding = riskBySymbol.get(symbol) ?? null;
      const forceExit =
        holding?.riskReason === 'HARD_STOP' ||
        holding?.riskReason === 'TRAILING_STOP' ||
        holding?.riskReason === 'INVALIDATION';
      const effectiveWeightPpm = forceExit ? 0 : Math.round(weightPpm * (holding?.profitScale ?? 1));
      const targetNotionalFen = Math.floor(
        (navFen * targetExposurePpm * effectiveWeightPpm) / 1_000_000_000_000,
      );
      let controlTargetQty = floorToBuyLot(
        Math.floor(targetNotionalFen / priorRawCloseFen),
        ELG_E1_BUY_LOT_SIZE,
      );
      const currentQty = totalQty(work.lots, symbol);
      if (
        (holding?.riskReason === 'PROFIT_TIER_1' || holding?.riskReason === 'PROFIT_TIER_2') &&
        controlTargetQty > currentQty
      ) {
        controlTargetQty = currentQty;
      }
      const sleeve: ElgE1Sleeve = 'core';
      const targetForSleeve = isGrid
        ? floorToBuyLot(
            Math.floor((controlTargetQty * ELG_E1_CORE_WEIGHT_PPM) / 1_000_000),
            ELG_E1_BUY_LOT_SIZE,
          )
        : controlTargetQty;
      const currentForSleeve = isGrid
        ? totalQty(work.lots, symbol, 'core')
        : currentQty;
      const bandFen = Math.floor((navFen * ELG_E1_TRADE_BAND_PPM) / 1_000_000);

      if (targetForSleeve < currentForSleeve) {
        const riskSell =
          holding?.riskReason === 'HARD_STOP' ||
          holding?.riskReason === 'TRAILING_STOP' ||
          holding?.riskReason === 'INVALIDATION' ||
          holding?.riskReason === 'PROFIT_TIER_1' ||
          holding?.riskReason === 'PROFIT_TIER_2';
        const deltaFen = (currentForSleeve - targetForSleeve) * priorRawCloseFen;
        if (riskSell || targetForSleeve === 0 || deltaFen >= bandFen) {
          const rawSell = currentForSleeve - targetForSleeve;
          const requestedQty =
            targetForSleeve === 0 ? rawSell : floorToBuyLot(rawSell, ELG_E1_BUY_LOT_SIZE);
          if (requestedQty > 0) {
            const reason: ElgE1OrderReason =
              holding?.riskReason ?? (targetForSleeve === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_SELL');
            intents.push({
              orderId: deterministicId([
                'order',
                bundle.fixtureId,
                bundle.cellId,
                symbol,
                sleeve,
                reason,
                sessionIndex,
              ]),
              chainId: null,
              generation: 0,
              symbol,
              sleeve,
              side: 'sell',
              orderType: 'MARKETABLE_RAW_OPEN_SELL',
              requestedQty,
              limitPriceFen: null,
              reason,
              gridLevel: 0,
              earliestSessionIndex: nextSessionIndex,
              liquidationObligation: false,
            });
          }
        }
      } else if (targetForSleeve > currentForSleeve) {
        const deltaFen = (targetForSleeve - currentForSleeve) * priorRawCloseFen;
        if (deltaFen >= bandFen) {
          const rawBuy = targetForSleeve - currentForSleeve;
          const requestedQty = floorToBuyLot(rawBuy, ELG_E1_BUY_LOT_SIZE);
          if (requestedQty > 0) {
            intents.push({
              orderId: deterministicId([
                'order',
                bundle.fixtureId,
                bundle.cellId,
                symbol,
                sleeve,
                'REBALANCE_BUY',
                sessionIndex,
              ]),
              chainId: null,
              generation: 0,
              symbol,
              sleeve,
              side: 'buy',
              orderType: 'MARKETABLE_RAW_OPEN_BUY',
              requestedQty,
              limitPriceFen: null,
              reason: 'REBALANCE_BUY',
              gridLevel: 0,
              earliestSessionIndex: nextSessionIndex,
              liquidationObligation: false,
            });
          }
        }
      }
    }
  }

  // ---- the grid intents --------------------------------------------------------------------------
  if (isGrid) {
    const grid = gridIntents(input, work);
    intents.push(...grid.intents);
    chains.push(...grid.chains);
  }

  // ---- the buy competition and the reservations -------------------------------------------------------
  const sortedIntents = [...intents].sort((left, right) =>
    compareBuyCompetition(
      {
        priorityRank: decisionRank(left.reason),
        decisionSessionIndex: sessionIndex,
        symbol: left.symbol,
        sleeve: left.sleeve,
        gridLevel: left.gridLevel,
        chainId: left.chainId,
        orderId: left.orderId,
      },
      {
        priorityRank: decisionRank(right.reason),
        decisionSessionIndex: sessionIndex,
        symbol: right.symbol,
        sleeve: right.sleeve,
        gridLevel: right.gridLevel,
        chainId: right.chainId,
        orderId: right.orderId,
      },
    ),
  );

  for (const intent of sortedIntents) {
    if (intent.chainId !== null) {
      const chainIndex = chains.findIndex((chain) => chain.chainId === intent.chainId);
      if (chainIndex >= 0 && chains[chainIndex]!.parentOrderId === null) {
        // The order that CREATES the chain is recorded once and never overwritten.
        chains[chainIndex] = { ...chains[chainIndex]!, parentOrderId: intent.orderId };
      }
    }
    if (intent.side === 'buy') {
      const fact = factOf(session.facts, intent.symbol);
      const reserveFen = reservationAmountFen({
        side: intent.side,
        orderType: intent.orderType,
        limitPriceFen: intent.limitPriceFen,
        upperLimitFen: fact?.upperLimitFen ?? null,
        qty: intent.requestedQty,
        costBps,
      });
      if (reserveFen === null) {
        // The reservation cannot be computed: the order is refused and NO order and NO
        // reservation are created.
        continue;
      }
      if (availableCashFen < reserveFen) {
        // An unaffordable buy is a COUNTED blocked attempt and never an order.
        work.sequence += 1;
        blockedCashAttempts.push({
          symbol: intent.symbol,
          attempt: {
            attemptId: deterministicId([
              'attempt',
              bundle.fixtureId,
              bundle.cellId,
              intent.orderId,
              1,
              sessionIndex,
            ]),
            orderId: intent.orderId,
            attemptNo: 1,
            sessionIndex,
            sessionDate: session.sessionDate,
            side: intent.side,
            requestedQty: intent.requestedQty,
            remainingQty: intent.requestedQty,
            maxFillQty: null,
            filledQty: 0,
            rawOpenFen: null,
            outcome: 'BLOCKED',
            reason: 'INSUFFICIENT_CASH',
            sequence: work.sequence,
          },
        });
        continue;
      }
      availableCashFen -= reserveFen;
      const reservationId = deterministicId(['reservation', intent.orderId]);
      reservations.push({
        symbol: intent.symbol,
        reservation: {
          reservationId,
          orderId: intent.orderId,
          amountFen: reserveFen,
          releasedFen: 0,
          state: 'ACTIVE',
          createdAtSessionIndex: sessionIndex,
          releasedAtSessionIndex: null,
          releaseReason: null,
        },
      });
      orders.push({
        orderId: intent.orderId,
        chainId: intent.chainId,
        generation: intent.generation,
        symbol: intent.symbol,
        sleeve: intent.sleeve,
        side: intent.side,
        orderType: intent.orderType,
        requestedQty: intent.requestedQty,
        filledQty: 0,
        remainingQty: intent.requestedQty,
        limitPriceFen: intent.limitPriceFen,
        state: 'RESERVED',
        reason: intent.reason,
        priorityRank: decisionRank(intent.reason),
        decisionSessionIndex: sessionIndex,
        earliestSessionIndex: intent.earliestSessionIndex,
        attemptNo: 0,
        attemptOutcome: null,
        attemptReason: null,
        reservationId,
        createdSessionIndex: sessionIndex,
        terminalSessionIndex: null,
        liquidationObligation: intent.liquidationObligation,
        releasedReservationFen: 0,
      });
      continue;
    }
    orders.push({
      orderId: intent.orderId,
      chainId: intent.chainId,
      generation: intent.generation,
      symbol: intent.symbol,
      sleeve: intent.sleeve,
      side: intent.side,
      orderType: intent.orderType,
      requestedQty: intent.requestedQty,
      filledQty: 0,
      remainingQty: intent.requestedQty,
      limitPriceFen: intent.limitPriceFen,
      state: 'INTENT',
      reason: intent.reason,
      priorityRank: decisionRank(intent.reason),
      decisionSessionIndex: sessionIndex,
      earliestSessionIndex: intent.earliestSessionIndex,
      attemptNo: 0,
      attemptOutcome: null,
      attemptReason: null,
      reservationId: null,
      createdSessionIndex: sessionIndex,
      terminalSessionIndex: null,
      liquidationObligation: intent.liquidationObligation,
      releasedReservationFen: 0,
    });
  }

  return {
    intents: sortedIntents,
    orders,
    chains,
    reservations,
    blockedCashAttempts,
    availableCashFen,
  };
}

/** The grid intents of one decision session. */
function gridIntents(
  input: {
    readonly work: Work;
    readonly bundle: ElgE1FixtureBundle;
    readonly session: ElgE1FixtureBundle['sessions'][number];
    readonly sessionIndex: number;
    readonly nextSessionIndex: number;
    readonly navFen: number;
    readonly costBps: number;
    readonly riskDecision: ReturnType<typeof applyRiskPolicy>;
  },
  work: Work,
): { readonly intents: ElgE1Intent[]; readonly chains: ElgE1Chain[] } {
  const { bundle, session, sessionIndex, nextSessionIndex, costBps, navFen } = input;
  const multiplier = gridMultiplierOf(bundle.armId);
  const intents: ElgE1Intent[] = [];
  const chains: ElgE1Chain[] = [];
  if (multiplier === null) return { intents, chains };

  const targetExposurePpm = Math.round(input.riskDecision.risk.targetExposureRatio * 1_000_000);
  if (targetExposurePpm === 0) return { intents, chains };

  for (const symbol of session.selectedSymbols) {
    const fact = factOf(session.facts, symbol);
    const usable = fact !== undefined && isFactUsableAt(fact, session);
    const priorRawCloseFen = usable ? (fact?.rawCloseFen ?? null) : null;
    if (priorRawCloseFen === null || priorRawCloseFen <= 0) continue;
    const weightPpm = session.symbolWeights.find((weight) => weight.symbol === symbol)?.weightPpm ?? 0;
    const targetNotionalFen = Math.floor(
      (navFen * targetExposurePpm * weightPpm) / 1_000_000_000_000,
    );
    const controlTargetQty = floorToBuyLot(
      Math.floor(targetNotionalFen / priorRawCloseFen),
      ELG_E1_BUY_LOT_SIZE,
    );
    const tacticalTargetQty = floorToBuyLot(
      Math.floor((controlTargetQty * ELG_E1_TACTICAL_WEIGHT_PPM) / 1_000_000),
      ELG_E1_BUY_LOT_SIZE,
    );
    const levelQuantity = gridLevelQuantity(tacticalTargetQty, ELG_E1_BUY_LOT_SIZE);
    if (levelQuantity <= 0) continue;
    const currentTacticalQty = totalQty(work.lots, symbol, 'tactical');
    const spacingFen = gridSpacingFen({
      qfqAtr20Fen: fact?.qfqAtr20Fen ?? null,
      rawPriorCloseFen: priorRawCloseFen,
      qfqPriorCloseFen: fact?.qfqCloseFen ?? null,
      multiplier,
    });
    if (spacingFen === null) continue;

    const occupiedLevels = new Set<ElgE1GridLevel>();
    const chainByLevel = new Map<ElgE1GridLevel, ElgE1Chain>();
    for (const chain of work.chains) {
      if (chain.symbol !== symbol) continue;
      chainByLevel.set(chain.gridLevel, chain);
      if (chain.state !== 'CANCELLED' && chain.state !== 'EXPIRED') occupiedLevels.add(chain.gridLevel);
    }

    // ---- the mandatory seed: exactly ONE level-1 marketable raw-open buy --------------------
    if (currentTacticalQty === 0 && tacticalTargetQty > 0 && occupiedLevels.size === 0) {
      const chainId = deterministicId([
        'chain',
        bundle.fixtureId,
        bundle.cellId,
        symbol,
        'tactical',
        1,
        1,
        sessionIndex,
      ]);
      chains.push({
        chainId,
        symbol,
        gridLevel: 1,
        generation: 1,
        kind: 'parent_buy',
        state: 'INTENT',
        parentChainId: null,
        parentOrderId: null,
        childOrderId: null,
        rebuyOrderId: null,
        boundLotIds: [],
        anchorRawFen: null,
        realizedPnlFen: 0,
        parentBasisFen: 0,
        parentNotionalFen: 0,
        parentFilledQty: 0,
        soldQty: 0,
        childSellLimitFen: null,
        parentBuyLimitFen: null,
      });
      intents.push({
        orderId: deterministicId(['order', chainId, 1]),
        chainId,
        generation: 1,
        symbol,
        sleeve: 'tactical',
        side: 'buy',
        orderType: 'MARKETABLE_RAW_OPEN_BUY',
        requestedQty: levelQuantity,
        limitPriceFen: null,
        reason: 'GRID_SEED',
        gridLevel: 1,
        earliestSessionIndex: nextSessionIndex,
        liquidationObligation: false,
      });
      continue;
    }

    // ---- the child sell of a filled parent ----------------------------------------------------
    for (const chain of work.chains) {
      if (chain.symbol !== symbol) continue;
      if (chain.kind !== 'parent_buy' && chain.kind !== 'conditional_rebuy') continue;
      if (chain.parentFilledQty <= 0) continue;
      if (chain.childOrderId !== null) continue;
      const parentOrder = work.orders.find((order) => order.orderId === chain.parentOrderId);
      if (parentOrder === undefined) continue;
      if (!isTerminalOrderState(parentOrder.state)) continue;
      const sellLimitFen = gridChildSellLimitFen(
        chain.parentNotionalFen,
        chain.parentFilledQty,
        spacingFen,
      );
      if (sellLimitFen === null) continue;
      const childChainId = deterministicId([
        'chain',
        bundle.fixtureId,
        bundle.cellId,
        symbol,
        'child',
        chain.gridLevel,
        chain.generation,
        sessionIndex,
      ]);
      const childOrderId = deterministicId(['order', childChainId, 1]);
      chain.childOrderId = childOrderId;
      chains.push({
        chainId: childChainId,
        symbol,
        gridLevel: chain.gridLevel,
        generation: chain.generation,
        kind: 'child_sell',
        state: 'INTENT',
        parentChainId: chain.chainId,
        parentOrderId: null,
        childOrderId: null,
        rebuyOrderId: null,
        boundLotIds: [...chain.boundLotIds],
        anchorRawFen: chain.anchorRawFen,
        realizedPnlFen: 0,
        parentBasisFen: chain.parentBasisFen,
        parentNotionalFen: chain.parentNotionalFen,
        parentFilledQty: chain.parentFilledQty,
        soldQty: chain.soldQty,
        childSellLimitFen: sellLimitFen,
        parentBuyLimitFen: chain.parentBuyLimitFen,
      });
      intents.push({
        orderId: childOrderId,
        chainId: childChainId,
        generation: chain.generation,
        symbol,
        sleeve: 'tactical',
        side: 'sell',
        orderType: 'LIMIT_RAW_OPEN_SELL',
        requestedQty: chain.parentFilledQty,
        limitPriceFen: sellLimitFen,
        reason: 'GRID_CHILD',
        gridLevel: chain.gridLevel,
        earliestSessionIndex: nextSessionIndex,
        liquidationObligation: false,
      });
    }

    // ---- the conditional rebuy of a fully sold child -------------------------------------------
    for (const chain of work.chains) {
      if (chain.symbol !== symbol) continue;
      if (chain.kind !== 'child_sell') continue;
      // The child chain's OWN order is its creating order.
      if (chain.parentOrderId === null) continue;
      if (chain.rebuyOrderId !== null) continue;
      const childOrder = work.orders.find((order) => order.orderId === chain.parentOrderId);
      if (childOrder === undefined) continue;
      if (childOrder.state !== 'FILLED') continue;
      if (chain.generation + 1 > ELG_E1_MAX_GRID_LEVELS) continue;
      const parentChain = work.chains.find((entry) => entry.chainId === chain.parentChainId);
      if (parentChain === undefined) continue;
      if (chain.parentFilledQty <= 0) continue;
      const rebuyLimitFen = gridRebuyLimitFen(
        parentChain.parentNotionalFen,
        parentChain.parentFilledQty,
        spacingFen,
      );
      if (rebuyLimitFen === null || rebuyLimitFen <= 0) continue;
      const sellLimitFen =
        chain.childSellLimitFen ??
        gridChildSellLimitFen(parentChain.parentNotionalFen, parentChain.parentFilledQty, spacingFen);
      if (sellLimitFen === null) continue;
      if (
        !gridOrderAffordable({
          rawSpacingFen: spacingFen,
          qty: chain.parentFilledQty,
          buyLimitFen: rebuyLimitFen,
          sellLimitFen,
          costBps,
        })
      ) {
        continue;
      }
      const rebuyChainId = deterministicId([
        'chain',
        bundle.fixtureId,
        bundle.cellId,
        symbol,
        'rebuy',
        chain.gridLevel,
        chain.generation + 1,
        sessionIndex,
      ]);
      const rebuyOrderId = deterministicId(['order', rebuyChainId, 1]);
      chain.rebuyOrderId = rebuyOrderId;
      chains.push({
        chainId: rebuyChainId,
        symbol,
        gridLevel: chain.gridLevel,
        generation: chain.generation + 1,
        kind: 'conditional_rebuy',
        state: 'INTENT',
        parentChainId: chain.chainId,
        parentOrderId: null,
        childOrderId: null,
        rebuyOrderId: null,
        boundLotIds: [],
        anchorRawFen: parentChain.anchorRawFen,
        realizedPnlFen: 0,
        parentBasisFen: parentChain.parentBasisFen,
        parentNotionalFen: parentChain.parentNotionalFen,
        parentFilledQty: 0,
        soldQty: 0,
        childSellLimitFen: sellLimitFen,
        parentBuyLimitFen: rebuyLimitFen,
      });
      intents.push({
        orderId: rebuyOrderId,
        chainId: rebuyChainId,
        generation: chain.generation + 1,
        symbol,
        sleeve: 'tactical',
        side: 'buy',
        orderType: 'LIMIT_RAW_OPEN_BUY',
        requestedQty: chain.parentFilledQty,
        limitPriceFen: rebuyLimitFen,
        reason: 'GRID_REBUY',
        gridLevel: chain.gridLevel,
        earliestSessionIndex: nextSessionIndex,
        liquidationObligation: false,
      });
    }

    // ---- at most ONE new lower parent, for the lowest numbered free level ---------------------
    const anchorFen = chainByLevel.get(1)?.anchorRawFen ?? null;
    if (anchorFen !== null) {
      const freeLevel = lowestFreeLevel([...occupiedLevels]);
      if (freeLevel !== null) {
        const buyLimitFen = gridParentBuyLimitFen(anchorFen, spacingFen);
        const sellLimitFen = gridChildSellLimitFen(anchorFen, 1, spacingFen);
        if (
          sellLimitFen !== null &&
          gridOrderAffordable({
            rawSpacingFen: spacingFen,
            qty: levelQuantity,
            buyLimitFen,
            sellLimitFen,
            costBps,
          })
        ) {
          const chainId = deterministicId([
            'chain',
            bundle.fixtureId,
            bundle.cellId,
            symbol,
            'tactical',
            freeLevel,
            1,
            sessionIndex,
          ]);
          chains.push({
            chainId,
            symbol,
            gridLevel: freeLevel,
            generation: 1,
            kind: 'parent_buy',
            state: 'INTENT',
            parentChainId: null,
            parentOrderId: null,
            childOrderId: null,
            rebuyOrderId: null,
            boundLotIds: [],
            anchorRawFen: null,
            realizedPnlFen: 0,
            parentBasisFen: 0,
            parentNotionalFen: 0,
            parentFilledQty: 0,
            soldQty: 0,
            childSellLimitFen: sellLimitFen,
            parentBuyLimitFen: buyLimitFen,
          });
          intents.push({
            orderId: deterministicId(['order', chainId, 1]),
            chainId,
            generation: 1,
            symbol,
            sleeve: 'tactical',
            side: 'buy',
            orderType: 'LIMIT_RAW_OPEN_BUY',
            requestedQty: levelQuantity,
            limitPriceFen: buyLimitFen,
            reason: 'GRID_PARENT',
            gridLevel: freeLevel,
            earliestSessionIndex: nextSessionIndex,
            liquidationObligation: false,
          });
        }
      }
    }
  }

  void sessionIndex;
  return { intents, chains };
}
