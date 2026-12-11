/**
 * Retrospective B — the session loop, the next-open execution policy and the share
 * conversion of a pending order.
 *
 * PRIVATE PORT of the accepted daily-control V2 `session.ts`
 * (sha256 666d652567bdef9e1cf5851a5ee769a4e5291498bf94a1732fe3f799e2233f24).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * The causal order of one session is the frozen order:
 *
 *   open :  T+1 settlement (purchase lots only)
 *           dividend availability (a pending amount becomes cash at the next open)
 *           the ex-date share confirmation (before the trades of that session)
 *           the listing migration (before the trades of that session)
 *           the raw-open execution of every order that is due, ONCE
 *   close:  raw-close mark of the whole economic position, NAV and the reporting peak
 *           the record-date entitlement snapshots (entitlement only, never an asset)
 *           the receivable -> pending transition on the pay session
 *           the decision for the next session (fills -> mark -> signal -> recovery ->
 *           risk/exposure -> target -> intents), with the buy reservations it creates
 *
 * DELTA against daily-control V2 `session.ts`:
 *   - the arm state carries the scenario mode and the share tax is NEVER deducted in
 *     the retrospective mode (contract 1077 §2.3);
 *   - the arm report publishes the mode, the ACTUAL share-tax metric (always null with
 *     an explicit excluded reason) and the fixed short-window screen (contract 1077 §6);
 *   - the next-open execution policy, the attempt outcomes, the competition order, the
 *     reservation model, the price-limit check and the underwater episodes are UNCHANGED;
 *   - the ex-date order conversion is unchanged: the exact factor
 *     F = 1 + rBonus + rTransfer converts the original requested quantity, a
 *     non-integral conversion refuses the whole session, the cash reservation is never
 *     scaled by F, and a sell whose shortfall is caused by the listing lock becomes a
 *     partial fill that expires, while the ORDINARY (no share action) T+1 refusal is
 *     preserved unchanged.
 */

import {
  Arc1OriginalConfig,
  Rational,
  RETROSPECTIVE_B_MODE,
  ScreenEvaluation,
  ShareArmState,
  ShareDataset,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  cloneShareArmState,
  normalizeShareActions,
  ZERO_RATIONAL,
  rational,
  rationalFromDecimal,
  rationalMul,
  rationalToDecimalString,
  resolveApplicableLimit,
  resolveLimitFor,
  shareFactorOf,
  sortedShareDividends,
  sortedShareHoldings,
  StStatus,
} from './contracts.js';
import {
  ShareDecisionResult,
  ShareOrderIntent,
  computeShareDecision,
  evaluateArmScreen,
} from './decision.js';
import {
  CashDividendEvent,
  actionKindOf,
  applyListingUnlocks,
  cashDividendClosePhaseShare,
  cashDividendOpenPhaseShare,
  confirmExIssuanceShare,
  hasShareComponent,
  listingUnlocksForSession,
  payShareTaxesShare,
  recordEntitlementShare,
  ShareIssuanceResult,
} from './actions.js';
import {
  SharePositionMark,
  advanceSignalPeaksShare,
  accountEquityFenShare,
  buyCashCostFen,
  commitBuyFillShare,
  commitSellFillShare,
  createReservationShare,
  economicQtyOf,
  feeFen,
  freeCashFenShare,
  integerQtyOf,
  markToMarketShare,
  releaseReservationShare,
  reservedFenShare,
  sellCashProceedsFen,
  settleT1Share,
  shareTaxActualMetric,
  shareTaxLiabilityFen,
  snapshotShareArmState,
} from './state.js';

export type AttemptOutcome = 'FILLED' | 'PARTIAL_THEN_EXPIRED' | 'REJECTED';

export interface ShareOrderConversion {
  readonly orderId: string;
  readonly symbol: string;
  readonly actionId: string | null;
  /** The exact share factor F of the ex action. */
  readonly factor: string;
  /** The quantity the decision asked for. */
  readonly originalRequestedQty: number;
  /** The exact converted quantity, before the lot quantisation. */
  readonly exactConvertedQty: string;
  /** The quantised quantity that the order may ask for. */
  readonly quantizedQty: number;
  /** The tradable upper bound at the execution open. */
  readonly tradableLimitQty: number;
  readonly filledQty: number;
  readonly expiredQty: number;
  readonly reservationBeforeFen: number;
  readonly reservationAfterFen: number;
}

export interface ShareOrderAttempt {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQty: number;
  readonly outcome: AttemptOutcome;
  readonly reasonCode: string;
  readonly strategyReasonCode: string;
  readonly referenceOpenFen: number | null;
  readonly prevCloseFen: number | null;
  readonly fillPriceFen: number | null;
  readonly filledQty: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  readonly reservedFen: number;
  readonly limitRuleId: string | null;
  readonly limitBandBps: number | null;
  readonly stStatus: StStatus;
  /** The share conversion of this attempt, when a share action applies. */
  readonly conversion: ShareOrderConversion | null;
}

export interface ShareFillRecord {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: number;
  readonly referenceOpenFen: number;
  readonly fillPriceFen: number;
  readonly notionalFen: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  /** The exact realised result of the sale (the fee is an independent expense). */
  readonly realizedPnlFen: string;
  /** The exact basis released by the sale, in fen. */
  readonly releasedBasisFen: string;
  readonly strategyReasonCode: string;
  readonly date: string;
  readonly sessionIndex: number;
}

export interface ShareActionEvent {
  readonly actionId: string;
  readonly symbol: string;
  readonly event: 'ENTITLED' | 'ISSUED' | 'LISTED' | 'SHARE_TAX_RECOGNISED' | 'SHARE_TAX_PAID' | 'SHARE_TAX_EXCLUDED' | 'DIVIDEND_EVENT';
  readonly date: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface ShareSessionRecord {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly windowIndex: number;
  readonly date: string;
  readonly attempts: readonly ShareOrderAttempt[];
  readonly fills: readonly ShareFillRecord[];
  readonly dividendEvents: readonly CashDividendEvent[];
  readonly actionEvents: readonly ShareActionEvent[];
  readonly positions: readonly SharePositionMark[];
  readonly marketValueFen: number;
  readonly cashFen: number;
  readonly dividendAssetsFen: number;
  readonly shareTaxLiabilityFen: number;
  readonly equityFen: number;
  readonly navFen: number;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly reservedFenAtClose: number;
  readonly stateAtClose: ReturnType<typeof snapshotShareArmState>;
  readonly decision: ShareDecisionResult | null;
}

export interface UnderwaterEpisode {
  readonly startDate: string;
  readonly troughDate: string;
  readonly endDate: string | null;
  readonly depthPercent: number;
  readonly censored: boolean;
}

export interface ShareProfitClosure {
  readonly initialCashFen: number;
  readonly finalEquityFen: number;
  readonly realizedPnlFen: string;
  readonly unrealizedPnlFen: string;
  readonly totalFeesFen: number;
  readonly dividendGrossFen: number;
  readonly dividendTaxFen: number;
  readonly dividendRecognizedNetFen: number;
  readonly shareTaxRecognizedFen: number;
  readonly closureResidualFen: number;
}

export interface ShareArmReport {
  readonly armId: string;
  /** The scenario mode of this arm; it is part of the reported identity. */
  readonly mode: string;
  readonly initialCashFen: number;
  readonly finalEquityFen: number;
  readonly totalReturnPercent: number;
  readonly equityCurve: readonly { readonly date: string; readonly equityFen: number }[];
  readonly maxDrawdownPercent: number;
  readonly underwaterEpisodes: readonly UnderwaterEpisode[];
  readonly observationWindow: {
    readonly firstDate: string;
    readonly lastDate: string;
    readonly sessionCount: number;
    readonly censored: boolean;
  };
  readonly fillCount: number;
  readonly orderCount: number;
  readonly rejectedOrderCount: number;
  readonly partialOrderCount: number;
  readonly totalFeesFen: number;
  readonly realizedPnlFen: string;
  readonly dividendGrossFen: number;
  readonly dividendTaxFen: number;
  readonly dividendNetFen: number;
  readonly shareTaxRecognizedFen: number;
  /**
   * The ACTUAL share-tax metric. It is ALWAYS null in the retrospective mode: a
   * scenario never establishes the actual share tax of an observed action, and the
   * internal zero is never presented as a real zero tax (contract 1077 §2.3).
   */
  readonly shareTaxActualFen: number | null;
  /** The explicit reason of the exclusion of the share tax; null when it was deducted. */
  readonly shareTaxExcludedReason: string | null;
  /** The known obligation that the scenario did NOT deduct; null when it is UNKNOWN. */
  readonly shareTaxScenarioNotDeductedFen: number | null;
  /** The fixed short-window screen of this arm. */
  readonly screen: ScreenEvaluation;
  readonly turnoverFen: number;
  readonly reservedFenAtEnd: number;
  readonly openOrderCount: number;
  readonly pendingDividendCount: number;
  readonly receivableDividendCount: number;
  readonly pendingShareCount: number;
  readonly profitClosure: ShareProfitClosure;
}

export interface ShareArmRunResult {
  readonly armId: string;
  readonly status: 'COMPLETED' | 'FAILED';
  readonly failure: { readonly code: string; readonly detail: string; readonly context: Readonly<Record<string, unknown>> } | null;
  readonly sessions: readonly ShareSessionRecord[];
  readonly decisions: readonly ShareDecisionResult[];
  readonly finalState: ReturnType<typeof snapshotShareArmState>;
  readonly report: ShareArmReport;
  readonly partialSession: {
    readonly sessionIndex: number;
    readonly date: string;
    readonly phase: string;
    readonly attempts: readonly ShareOrderAttempt[];
    readonly fills: readonly ShareFillRecord[];
    readonly actionEvents: readonly ShareActionEvent[];
    readonly state: ReturnType<typeof snapshotShareArmState>;
  } | null;
}

export interface ShareArmsRunResult {
  readonly status: 'COMPLETED' | 'FAILED';
  readonly failure: { readonly armId: string; readonly code: string; readonly detail: string } | null;
  readonly arms: readonly ShareArmRunResult[];
  readonly notStartedArms: readonly string[];
}

/** The execution class of one intent: 0 risk/liquidation sells, 1 ordinary sells, 2 buys. */
function executionClass(intent: ShareOrderIntent): number {
  if (intent.side === 'buy') return 2;
  if (intent.reasonCode === 'REBALANCE_REDUCE') return 1;
  return 0;
}

interface LimitContext {
  readonly ruleId: string | null;
  readonly bandBps: number | null;
  readonly stStatus: StStatus;
}

/**
 * The dated price-limit context of one order.
 *
 * A missing risk-warning status or a date that no declared rule covers is a typed
 * failure: the run stops instead of guessing a band (contract 965 §3.9).
 */
function limitContextFor(dataset: ShareDataset, symbol: string, date: string): LimitContext {
  const stStatus = dataset.stStatus.get(symbol)?.[dataset.calendar.indexOf(date)] ?? 'UNKNOWN';
  const resolution = resolveApplicableLimit(symbol, date, stStatus, dataset.priceLimitRules, dataset.sessionOverrides);
  if (!resolution.ok) {
    throw new ShareLifecycleFailure('RULE_UNRESOLVED', `${resolution.code}:${resolution.detail}`, { symbol, date });
  }
  return { ruleId: resolution.ruleId, bandBps: resolution.bandBps, stStatus };
}

/** The share action of one symbol on one ex date, or null. */
function shareActionOf(dataset: ShareDataset, symbol: string, date: string): ShareLifecycleAction | null {
  const actions = dataset.shareActions.filter((action) => action.symbol === symbol && action.exDate === date && hasShareComponent(action));
  if (actions.length > 1) {
    throw new ShareLifecycleFailure('ACTION_CONFLICT', `multiple_share_actions:${symbol}@${date}`, {
      symbol, date, actionIds: actions.map((action) => action.actionId),
    });
  }
  return actions.length === 1 ? actions[0] : null;
}

/**
 * The exact conversion of one pending order at an ex date.
 *
 * `F = 1 + rBonus + rTransfer`; the exact converted quantity MUST be an integer, and a
 * non-integral conversion refuses the whole session before any economic commit
 * (contract 965 M3). The cash reservation is never scaled by F.
 */
export function convertOrderAtEx(
  intent: ShareOrderIntent,
  action: ShareLifecycleAction,
): { factor: Rational; exactConverted: Rational; quantized: number } {
  const factor = shareFactorOf(action);
  const exactConverted = rationalMul(rational(BigInt(intent.requestedQty)), factor);
  if (exactConverted.denominator !== 1n) {
    throw new ShareLifecycleFailure('FRACTIONAL_ORDER_CONVERSION', `non_integral_conversion:${intent.orderId}`, {
      orderId: intent.orderId,
      factor: rationalToDecimalString(factor),
      requested: intent.requestedQty,
      exactConverted: rationalToDecimalString(exactConverted),
    });
  }
  const converted = Number(exactConverted.numerator);
  if (intent.side === 'buy') {
    const quantized = Math.floor(converted / 100) * 100;
    return { factor, exactConverted, quantized };
  }
  // A sell keeps the "liquidate everything" semantics of the decision session; any other
  // sell is quantised down to whole lots.
  const quantized = intent.fullLiquidationIntent ? converted : Math.floor(converted / 100) * 100;
  return { factor, exactConverted, quantized };
}

export interface ShareExecutionContext {
  readonly dataset: ShareDataset;
  readonly state: ShareArmState;
  readonly sessionIndex: number;
  readonly date: string;
  readonly intents: readonly ShareOrderIntent[];
  readonly progress?: { attempts: ShareOrderAttempt[]; fills: ShareFillRecord[] };
}

/** Execute every order that is due at this session's open, exactly once. */
export function executeDueOrdersShare(context: ShareExecutionContext): {
  attempts: ShareOrderAttempt[];
  fills: ShareFillRecord[];
} {
  const { dataset, state, sessionIndex, date, intents } = context;
  const attempts: ShareOrderAttempt[] = context.progress?.attempts ?? [];
  const fills: ShareFillRecord[] = context.progress?.fills ?? [];
  const ordered = [...intents].sort((left, right) => {
    const classDelta = executionClass(left) - executionClass(right);
    if (classDelta !== 0) return classDelta;
    const symbolDelta = left.symbol.localeCompare(right.symbol);
    if (symbolDelta !== 0) return symbolDelta;
    return left.orderId.localeCompare(right.orderId);
  });

  // All quantity conversions are preflighted before any earlier peer order can fill.
  // The enclosing session clone additionally protects T+1, dividends, issuance and tax.
  for (const intent of ordered) {
    const action = shareActionOf(dataset, intent.symbol, date);
    if (action !== null) convertOrderAtEx(intent, action);
  }
  for (const intent of ordered) {
    const reservation = state.reservations.get(intent.orderId);
    const reservedForOrder = reservation?.reservedFen ?? 0;
    const reservationBeforeFen = reservedFenShare(state);
    const openFen = dataset.rawOpenFen.get(intent.symbol)?.[sessionIndex] ?? null;
    const rawVolume = dataset.rawVolume.get(intent.symbol)?.[sessionIndex] ?? null;
    const exActions = dataset.shareActions.filter((action) => action.symbol === intent.symbol && action.exDate === date);
    if (exActions.length > 1) {
      throw new ShareLifecycleFailure('ACTION_CONFLICT', `multiple_ex_actions:${intent.symbol}@${date}`, {
        symbol: intent.symbol, date, actionIds: exActions.map((action) => action.actionId),
      });
    }
    if (exActions.length === 1 && (!Number.isSafeInteger(exActions[0].exReferencePriceFen)
      || Number(exActions[0].exReferencePriceFen) <= 0 || !/^[a-f0-9]{64}$/.test(exActions[0].exReferenceSourceSha256 ?? '')
      || !exActions[0].exReferenceAvailableAt || exActions[0].exReferenceAvailableAt > dataset.calendar[sessionIndex - 1])) {
      throw new ShareLifecycleFailure('ADMISSION_BLOCKED', 'EX_REFERENCE_UNPROVEN', { symbol: intent.symbol, date });
    }
    const prevCloseFen = exActions.length === 1 ? exActions[0].exReferencePriceFen!
      : (sessionIndex > 0 ? (dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex - 1] ?? null) : null);
    const limit = limitContextFor(dataset, intent.symbol, date);
    const shareAction = shareActionOf(dataset, intent.symbol, date);

    const baseAttempt = (
      side: 'buy' | 'sell',
      outcome: AttemptOutcome,
      reasonCode: string,
      fillPriceFen: number | null,
      filledQty: number,
      fee: number,
      cashDelta: number,
      conversion: ShareOrderConversion | null,
    ): ShareOrderAttempt => ({
      orderId: intent.orderId,
      symbol: intent.symbol,
      side,
      requestedQty: intent.requestedQty,
      outcome,
      reasonCode,
      strategyReasonCode: intent.reasonCode,
      referenceOpenFen: openFen,
      prevCloseFen,
      fillPriceFen,
      filledQty,
      feeFen: fee,
      cashDeltaFen: cashDelta,
      reservedFen: side === 'buy' ? reservedForOrder : 0,
      limitRuleId: limit.ruleId,
      limitBandBps: limit.bandBps,
      stStatus: limit.stStatus,
      conversion: conversion === null || outcome !== 'REJECTED' ? conversion : { ...conversion,
        expiredQty: conversion.quantizedQty, reservationAfterFen: side === 'buy'
          ? reservedFenShare(state) - reservedForOrder : reservedFenShare(state) },
    });

    if (intent.side === 'sell') {
      const holding = state.holdings.get(intent.symbol);
      if (!holding) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'NO_POSITION', null, 0, 0, 0, null));
        continue;
      }
      const tradableQty = integerQtyOf(holding.tradableQty) ?? 0;
      const economicQty = integerQtyOf(economicQtyOf(holding)) ?? 0;
      let conversion: ShareOrderConversion | null = null;
      let requestedQty = intent.requestedQty;
      if (shareAction !== null) {
        const converted = convertOrderAtEx(intent, shareAction);
        requestedQty = converted.quantized;
        conversion = {
          orderId: intent.orderId,
          symbol: intent.symbol,
          actionId: shareAction.actionId,
          factor: rationalToDecimalString(converted.factor),
          originalRequestedQty: intent.requestedQty,
          exactConvertedQty: rationalToDecimalString(converted.exactConverted),
          quantizedQty: converted.quantized,
          tradableLimitQty: tradableQty,
          filledQty: 0,
          expiredQty: 0,
          reservationBeforeFen,
          reservationAfterFen: reservationBeforeFen,
        };
      }
      if (requestedQty <= 0) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'MIN_LOT_NOT_SATISFIED', null, 0, 0, 0, conversion));
        continue;
      }
      if (tradableQty <= 0) {
        // No sellable share at all: the ordinary whole-order refusal of V1 is preserved.
        attempts.push(baseAttempt('sell', 'REJECTED', 'T1_NOT_SETTLED', null, 0, 0, 0, conversion));
        continue;
      }
      if (tradableQty < requestedQty && shareAction === null) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'T1_NOT_SETTLED', null, 0, 0, 0, conversion));
        continue;
      }
      let fillQty = Math.min(requestedQty, tradableQty);
      if (fillQty % 100 !== 0 && fillQty !== economicQty) fillQty = Math.floor(fillQty / 100) * 100;
      if (fillQty <= 0) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'MIN_LOT_NOT_SATISFIED', null, 0, 0, 0, conversion));
        continue;
      }
      const expiredQty = Math.max(0, requestedQty - fillQty);
      if (expiredQty > 0 && holding.pendingListingQty.numerator <= 0n) {
        // The shortfall is NOT caused by the listing lock: the ordinary whole-order
        // refusal of V1 applies and the order is never partially filled.
        attempts.push(baseAttempt('sell', 'REJECTED', 'T1_NOT_SETTLED', null, 0, 0, 0, conversion));
        continue;
      }
      if (openFen === null || !Number.isFinite(openFen)) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'NO_MARKET', null, 0, 0, 0, conversion));
        continue;
      }
      if (rawVolume === null || rawVolume <= 0) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'SUSPENDED', null, 0, 0, 0, conversion));
        continue;
      }
      const limitVerdict = resolveLimitFor('sell', openFen, prevCloseFen, limit.bandBps);
      if (limitVerdict.verdict !== 'not_at_limit') {
        attempts.push(baseAttempt('sell', 'REJECTED', limitVerdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0, conversion));
        continue;
      }
      const fee = feeFen(openFen, fillQty);
      const proceeds = sellCashProceedsFen(openFen, fillQty);
      const committed = commitSellFillShare(state, {
        symbol: intent.symbol,
        quantity: fillQty,
        referenceFen: openFen,
        date,
        reasonCode: intent.reasonCode,
        orderId: intent.orderId,
      });
      const finalConversion: ShareOrderConversion | null = conversion === null ? null : {
        ...conversion,
        filledQty: fillQty,
        expiredQty,
        reservationAfterFen: reservedFenShare(state),
      };
      attempts.push(baseAttempt(
        'sell',
        expiredQty > 0 ? 'PARTIAL_THEN_EXPIRED' : 'FILLED',
        'TRADEABLE',
        openFen,
        fillQty,
        fee,
        proceeds,
        finalConversion,
      ));
      fills.push({
        orderId: intent.orderId,
        symbol: intent.symbol,
        side: 'sell',
        quantity: fillQty,
        referenceOpenFen: openFen,
        fillPriceFen: openFen,
        notionalFen: openFen * fillQty,
        feeFen: fee,
        cashDeltaFen: proceeds,
        realizedPnlFen: rationalToDecimalString(committed.realizedPnlFen),
        releasedBasisFen: rationalToDecimalString(committed.releasedBasisFen),
        strategyReasonCode: intent.reasonCode,
        date,
        sessionIndex,
      });
      continue;
    }

    // ---- buy ----
    let conversion: ShareOrderConversion | null = null;
    let requestedQty = intent.requestedQty;
    if (shareAction !== null) {
      const converted = convertOrderAtEx(intent, shareAction);
      requestedQty = converted.quantized;
      conversion = {
        orderId: intent.orderId,
        symbol: intent.symbol,
        actionId: shareAction.actionId,
        factor: rationalToDecimalString(converted.factor),
        originalRequestedQty: intent.requestedQty,
        exactConvertedQty: rationalToDecimalString(converted.exactConverted),
        quantizedQty: converted.quantized,
        tradableLimitQty: 0,
        filledQty: 0,
        expiredQty: 0,
        reservationBeforeFen,
        reservationAfterFen: reservationBeforeFen,
      };
    }
    if (requestedQty <= 0) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'MIN_LOT_NOT_SATISFIED', null, 0, 0, 0, conversion));
      releaseReservationShare(state, intent.orderId);
      continue;
    }
    if (openFen === null || !Number.isFinite(openFen)) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'NO_MARKET', null, 0, 0, 0, conversion));
      releaseReservationShare(state, intent.orderId);
      continue;
    }
    if (rawVolume === null || rawVolume <= 0) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'SUSPENDED', null, 0, 0, 0, conversion));
      releaseReservationShare(state, intent.orderId);
      continue;
    }
    const limitVerdict = resolveLimitFor('buy', openFen, prevCloseFen, limit.bandBps);
    if (limitVerdict.verdict !== 'not_at_limit') {
      attempts.push(baseAttempt('buy', 'REJECTED', limitVerdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0, conversion));
      releaseReservationShare(state, intent.orderId);
      continue;
    }
    // The available money of this order: its own reservation plus the free cash that no
    // other order of this session has reserved. The reservation is NEVER scaled by F.
    const outstanding = reservedFenShare(state);
    const freeNow = Math.max(0, state.cashFen - outstanding);
    const available = reservedForOrder + freeNow;
    let lots = Math.floor(available / openFen / 100);
    while (lots > 0 && buyCashCostFen(openFen, lots * 100) > available) lots -= 1;
    if (lots <= 0) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'INSUFFICIENT_CASH', null, 0, 0, 0, conversion));
      releaseReservationShare(state, intent.orderId);
      continue;
    }
    const affordable = lots * 100;
    const filledQty = Math.min(requestedQty, affordable);
    const cost = buyCashCostFen(openFen, filledQty);
    const fee = feeFen(openFen, filledQty);
    const qfqClose = dataset.qfqClose.get(intent.symbol)?.[sessionIndex] ?? null;
    commitBuyFillShare(state, {
      symbol: intent.symbol,
      quantity: filledQty,
      referenceFen: openFen,
      qfqClose: qfqClose !== null && Number.isFinite(qfqClose) ? qfqClose : null,
      date,
      orderId: intent.orderId,
    });
    releaseReservationShare(state, intent.orderId);
    const finalConversion: ShareOrderConversion | null = conversion === null ? null : {
      ...conversion,
      filledQty,
      expiredQty: Math.max(0, requestedQty - filledQty),
      reservationAfterFen: reservedFenShare(state),
    };
    attempts.push(baseAttempt(
      'buy',
      filledQty < requestedQty ? 'PARTIAL_THEN_EXPIRED' : 'FILLED',
      'TRADEABLE',
      openFen,
      filledQty,
      fee,
      -cost,
      finalConversion,
    ));
    fills.push({
      orderId: intent.orderId,
      symbol: intent.symbol,
      side: 'buy',
      quantity: filledQty,
      referenceOpenFen: openFen,
      fillPriceFen: openFen,
      notionalFen: openFen * filledQty,
      feeFen: fee,
      cashDeltaFen: -cost,
      realizedPnlFen: '0',
      releasedBasisFen: '0',
      strategyReasonCode: intent.reasonCode,
      date,
      sessionIndex,
    });
  }
  return { attempts, fills };
}

/** The underwater episodes of one equity curve, with the censoring of an open episode. */
export function underwaterEpisodesShare(curve: readonly { readonly date: string; readonly equityFen: number }[]): UnderwaterEpisode[] {
  const episodes: UnderwaterEpisode[] = [];
  let peak = -Infinity;
  let peakDate: string | null = null;
  let troughFen = Infinity;
  let troughDate: string | null = null;
  let open = false;
  for (const point of curve) {
    if (point.equityFen >= peak) {
      if (open && peakDate !== null && troughDate !== null && peak > 0) {
        episodes.push({
          startDate: peakDate,
          troughDate,
          endDate: point.date,
          depthPercent: ((peak - troughFen) / peak) * 100,
          censored: false,
        });
      }
      peak = point.equityFen;
      peakDate = point.date;
      troughFen = point.equityFen;
      troughDate = point.date;
      open = false;
      continue;
    }
    open = true;
    if (point.equityFen < troughFen) {
      troughFen = point.equityFen;
      troughDate = point.date;
    }
  }
  if (open && peakDate !== null && troughDate !== null && peak > 0) {
    episodes.push({
      startDate: peakDate,
      troughDate,
      endDate: null,
      depthPercent: ((peak - troughFen) / peak) * 100,
      censored: true,
    });
  }
  return episodes;
}

/** The unrealised result of the open positions at one mark, as an exact rational. */
export function unrealizedPnlShare(state: ShareArmState, marketValueFen: number): Rational {
  let remainingBasis = ZERO_RATIONAL;
  for (const holding of sortedShareHoldings(state)) remainingBasis = rationalAddExact(remainingBasis, holding.basisFen);
  return subtractRational(rational(BigInt(marketValueFen)), remainingBasis);
}

function rationalAddExact(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

function subtractRational(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator - right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

/**
 * Run one arm over the given decision sessions.
 *
 * The run window is the union of the decision sessions and their execution sessions.
 */
export function runShareArm(
  dataset: ShareDataset,
  config: Arc1OriginalConfig,
  decisionIndices: readonly number[],
): ShareArmRunResult {
  const mode = dataset.mode ?? RETROSPECTIVE_B_MODE;
  dataset = { ...dataset, mode, shareActions: normalizeShareActions(dataset.shareActions) };
  let state: ShareArmState = {
    armId: config.id,
    mode,
    cashFen: 10_000_000,
    holdings: new Map(),
    dividends: new Map(),
    entitlements: new Map(),
    shareTaxes: new Map(),
    reservations: new Map(),
    reportingPeakFen: 10_000_000,
    localPeakFen: 10_000_000,
    recoveryCounter: 0,
    cooldownUntilIndex: -1,
    sessionIndex: 0,
  };
  const window = [...new Set([...decisionIndices, ...decisionIndices.map((index) => index + 1)])].sort((a, b) => a - b);
  // Every arm starts in cash. A record before inception therefore has an explicit
  // zero entitlement, not a guessed holding at ex and not a missing snapshot.
  const initialActionEvents: ShareActionEvent[] = [];
  const initialDividendEvents: CashDividendEvent[] = [];
  const firstDate = dataset.calendar[window[0]];
  const lastDate = dataset.calendar[window.at(-1)!];
  const priorRecords = dataset.shareActions.filter((action) => action.recordDate < firstDate
    && action.exDate >= firstDate && action.exDate <= lastDate);
  for (const action of priorRecords) {
    recordEntitlementShare(state, action);
    initialActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ENTITLED', date: action.recordDate,
      detail: { entitledQty: '0', entitledBasisFen: '0', preInceptionZeroExemption: true } });
    initialDividendEvents.push(...cashDividendClosePhaseShare(state, { ...dataset, shareActions: [action] }, action.recordDate));
  }
  const windowIndexOf = new Map<number, number>();
  window.forEach((sessionIndex, position) => windowIndexOf.set(sessionIndex, position));
  const decisionSet = new Set(decisionIndices);
  const lastObservedCloseFen = new Map<string, number>();
  const sessions: ShareSessionRecord[] = [];
  const decisions: ShareDecisionResult[] = [];
  const dueIntents = new Map<number, readonly ShareOrderIntent[]>();
  let totalFeesFen = 0;
  let realizedPnl = ZERO_RATIONAL;
  let turnoverFen = 0;
  let dividendGrossFen = 0;
  let dividendTaxTotalFen = 0;
  let dividendNetTotalFen = 0;
  let dividendRecognizedNetFen = 0;
  let shareTaxRecognized = ZERO_RATIONAL;
  let failure: ShareArmRunResult['failure'] = null;
  let progress: {
    sessionIndex: number;
    date: string;
    phase: string;
    attempts: ShareOrderAttempt[];
    fills: ShareFillRecord[];
    actionEvents: ShareActionEvent[];
  } | null = null;
  let partialSession: ShareArmRunResult['partialSession'] = null;
  let beforeSession: ShareArmState | null = null;
  let beforeTotals: { fees: number; realized: Rational; turnover: number; gross: number; tax: number; net: number; recognized: number; shareTax: Rational } | null = null;

  try {
    for (const sessionIndex of window) {
      beforeSession = cloneShareArmState(state);
      beforeTotals = { fees: totalFeesFen, realized: realizedPnl, turnover: turnoverFen,
        gross: dividendGrossFen, tax: dividendTaxTotalFen, net: dividendNetTotalFen,
        recognized: dividendRecognizedNetFen, shareTax: shareTaxRecognized };
      const date = dataset.calendar[sessionIndex];
      const windowIndex = windowIndexOf.get(sessionIndex) as number;
      progress = { sessionIndex, date, phase: 'OPEN_STARTED', attempts: [], fills: [],
        actionEvents: windowIndex === 0 ? [...initialActionEvents] : [] };

      // ---- open phase ----
      settleT1Share(state, date);
      const dividendOpen = cashDividendOpenPhaseShare(state, date);
      progress.actionEvents.push(...dividendOpen.events.map((event) => ({
        actionId: event.actionId, symbol: event.symbol, event: 'DIVIDEND_EVENT' as const, date,
        detail: { dividendEvent: event.event, netFen: event.netFen },
      })));
      dividendRecognizedNetFen += dividendOpen.recognizedNetFen;

      // The ex-date share confirmation happens BEFORE the trades of that session.
      for (const action of dataset.shareActions) {
        if (action.exDate !== date) continue;
        if (!hasShareComponent(action)) continue;
        const issuance: ShareIssuanceResult = confirmExIssuanceShare(state, action, dataset, date);
        progress.actionEvents.push({
          actionId: action.actionId,
          symbol: action.symbol,
          event: 'ISSUED',
          date,
          detail: {
            bonusQty: rationalToDecimalString(issuance.bonusQty),
            transferQty: rationalToDecimalString(issuance.transferQty),
            newQty: rationalToDecimalString(issuance.newQty),
            unallocatedResidualQty: rationalToDecimalString(issuance.unallocatedResidualQty),
            basisBeforeFen: rationalToDecimalString(issuance.basisBeforeFen),
            basisAfterFen: rationalToDecimalString(issuance.basisAfterFen),
            shareTaxFen: issuance.shareTaxFen === null ? null : rationalToDecimalString(issuance.shareTaxFen),
          },
        });
        if (issuance.shareTaxTreatment === 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC') {
          // The retrospective scenario NEVER recognises a share-tax liability. The event
          // records the exclusion explicitly so that a reader can never mistake the
          // internal zero for a real zero tax (contract 1077 §2.3).
          progress.actionEvents.push({
            actionId: action.actionId, symbol: action.symbol, event: 'SHARE_TAX_EXCLUDED', date,
            detail: {
              treatment: issuance.shareTaxTreatment,
              excludedReason: issuance.shareTaxExcludedReason,
              classification: issuance.shareTaxClassification,
              knownFen: issuance.shareTaxNotDeductedFen === null ? null : rationalToDecimalString(issuance.shareTaxNotDeductedFen),
            },
          });
        } else if (issuance.shareTaxFen !== null) {
          shareTaxRecognized = rationalAddExact(shareTaxRecognized, issuance.shareTaxFen);
          progress.actionEvents.push({
            actionId: action.actionId, symbol: action.symbol, event: 'SHARE_TAX_RECOGNISED', date,
            detail: { amountFen: rationalToDecimalString(issuance.shareTaxFen), classification: issuance.shareTaxClassification },
          });
        }
      }

      // The listing migration happens BEFORE the trades of that session.
      const unlocks = listingUnlocksForSession(state, dataset, date);
      if (unlocks.length > 0) {
        applyListingUnlocks(state, unlocks);
        for (const unlock of unlocks) {
          progress.actionEvents.push({
            actionId: `listing|${unlock.lotId}`, symbol: unlock.symbol, event: 'LISTED', date,
            detail: { qty: unlock.qty, listDate: unlock.listDate },
          });
        }
      }

      // The share-tax payment uses the free cash; the reservations are protected.
      const taxPayments = payShareTaxesShare(state, dataset, date, freeCashFenShare(state));
      for (const payment of taxPayments) {
        progress.actionEvents.push({
          actionId: payment.actionId, symbol: payment.symbol, event: 'SHARE_TAX_PAID', date,
          detail: { amountFen: rationalToDecimalString(payment.amountFen) },
        });
      }

      const due = dueIntents.get(sessionIndex) ?? [];
      const execution = executeDueOrdersShare({
        dataset, state, sessionIndex, date, intents: due, progress,
      });
      for (const fill of execution.fills) {
        totalFeesFen += fill.feeFen;
        if (fill.side === 'sell') realizedPnl = rationalAddExact(realizedPnl, parseRationalText(fill.realizedPnlFen));
        turnoverFen += fill.notionalFen;
      }

      progress.phase = 'OPEN_COMMITTED';
      // ---- close phase ----
      const mark = markToMarketShare(state, dataset.rawCloseFen, sessionIndex, lastObservedCloseFen);
      for (const position of mark.positions) {
        if (!position.stale && position.closeFen !== null) lastObservedCloseFen.set(position.symbol, position.closeFen);
      }
      advanceSignalPeaksShare(state, dataset.qfqClose, sessionIndex);
      const dividendAssetsFen = sortedShareDividends(state)
        .filter((dividend) => dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING')
        .reduce((total, dividend) => total + dividend.netFen, 0);
      const equityFen = accountEquityFenShare(state, mark.marketValueFen);
      state.reportingPeakFen = Math.max(state.reportingPeakFen, equityFen);

      // The record-date entitlement snapshots: entitlement only, never an asset.
      for (const action of dataset.shareActions) {
        if (action.recordDate !== date) continue;
        const entitlement = recordEntitlementShare(state, action);
        progress.actionEvents.push({
          actionId: action.actionId, symbol: action.symbol, event: 'ENTITLED', date,
          detail: {
            entitledQty: rationalToDecimalString(entitlement.entitledQty),
            entitledBasisFen: rationalToDecimalString(entitlement.entitledBasisFen),
          },
        });
      }
      const closeEvents = cashDividendClosePhaseShare(state, dataset, date);
      for (const event of closeEvents) {
        if (event.event === 'ENTITLED') {
          dividendGrossFen += event.grossFen;
          dividendTaxTotalFen += event.taxFen;
          dividendNetTotalFen += event.netFen;
        }
      }
      progress.phase = 'CLOSE_MARKED';

      // ---- decision for the next session ----
      let decision: ShareDecisionResult | null = null;
      const nextSessionIndex = sessionIndex + 1;
      if (decisionSet.has(sessionIndex) && windowIndexOf.has(nextSessionIndex)) {
        decision = computeShareDecision({
          dataset,
          config,
          state,
          decisionSessionIndex: sessionIndex,
          executionSessionIndex: nextSessionIndex,
          windowIndex,
          equityFen,
        });
        decisions.push(decision);
        dueIntents.set(nextSessionIndex, decision.intents);
        for (const intent of decision.intents) {
          if (intent.side !== 'buy') continue;
          const closeFen = dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex] ?? null;
          if (closeFen === null || !Number.isFinite(closeFen) || closeFen <= 0) continue;
          const estimated = buyCashCostFen(closeFen, intent.requestedQty);
          createReservationShare(state, intent.orderId, intent.symbol, intent.requestedQty, estimated, windowIndex);
        }
      }

      state.sessionIndex = windowIndex;
      sessions.push({
        armId: config.id,
        sessionIndex,
        windowIndex,
        date,
        attempts: execution.attempts,
        fills: execution.fills,
        dividendEvents: [...(windowIndex === 0 ? initialDividendEvents : []), ...dividendOpen.events, ...closeEvents],
        actionEvents: progress.actionEvents,
        positions: mark.positions,
        marketValueFen: mark.marketValueFen,
        cashFen: state.cashFen,
        dividendAssetsFen,
        shareTaxLiabilityFen: shareTaxLiabilityFen(state),
        equityFen,
        navFen: equityFen,
        reportingPeakFen: state.reportingPeakFen,
        localPeakFen: state.localPeakFen,
        reservedFenAtClose: reservedFenShare(state),
        stateAtClose: snapshotShareArmState(state),
        decision,
      });
      progress = null;
    }
  } catch (error) {
    const failureError = error instanceof ShareLifecycleFailure
      ? error
      : new ShareLifecycleFailure('ADMISSION_BLOCKED', error instanceof Error ? error.message : String(error));
    failure = { code: failureError.code, detail: failureError.detail, context: failureError.context };
    // Fractional allocation/conversion is a whole-session refusal. Neither earlier
    // actions nor T+1/cash migrations from that session may leak into the final state.
    if ((failureError.code === 'FRACTIONAL_ALLOCATION_UNPROVEN'
      || failureError.code === 'FRACTIONAL_ORDER_CONVERSION' || failureError.code === 'ACTION_CONFLICT')
      && beforeSession !== null && beforeTotals !== null) {
      state = beforeSession;
      totalFeesFen = beforeTotals.fees; realizedPnl = beforeTotals.realized; turnoverFen = beforeTotals.turnover;
      dividendGrossFen = beforeTotals.gross; dividendTaxTotalFen = beforeTotals.tax;
      dividendNetTotalFen = beforeTotals.net; dividendRecognizedNetFen = beforeTotals.recognized;
      shareTaxRecognized = beforeTotals.shareTax;
      if (progress !== null) progress = { ...progress, phase: 'SESSION_REFUSED_ZERO_COMMIT', attempts: [], fills: [], actionEvents: [] };
    }
    if (progress !== null) {
      partialSession = {
        ...progress,
        attempts: [...progress.attempts],
        fills: [...progress.fills],
        actionEvents: [...progress.actionEvents],
        state: snapshotShareArmState(state),
      };
    }
  }

  const finalState = snapshotShareArmState(state);
  const equityCurve = sessions.map((session) => ({ date: session.date, equityFen: session.equityFen }));
  let peak = -Infinity;
  let worst = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equityFen);
    if (peak > 0) worst = Math.max(worst, (peak - point.equityFen) / peak);
  }
  const finalEquityFen = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equityFen : state.cashFen;
  const allAttempts = sessions.flatMap((session) => session.attempts);
  const allFills = sessions.flatMap((session) => session.fills);
  const createdIntents = decisions.reduce((total, decision) => total + decision.intents.length, 0);
  const openOrders = createdIntents - allAttempts.length;
  const finalMarketValue = failure === null ? (sessions[sessions.length - 1]?.marketValueFen ?? 0) : 0;
  const unrealized = unrealizedPnlShare(state, finalMarketValue);
  const shareTaxRecognizedFen = Number(halfUp(shareTaxRecognized));
  const closureResidualFen = finalEquityFen - (
    10_000_000
    + Number(realizedPnl.numerator) / Number(realizedPnl.denominator)
    + Number(unrealized.numerator) / Number(unrealized.denominator)
    - totalFeesFen
    + dividendRecognizedNetFen
    - shareTaxRecognizedFen
  );
  const episodes = underwaterEpisodesShare(equityCurve);
  const pendingShareCount = sortedShareHoldings(state)
    .reduce((total, holding) => total + (integerQtyOf(holding.pendingListingQty) ?? 0), 0);

  const shareTaxMetric = shareTaxActualMetric(state);
  const screen = evaluateArmScreen({
    armId: config.id,
    mode,
    equityCurve,
    finalEquityFen,
  });

  return {
    armId: config.id,
    status: failure === null ? 'COMPLETED' : 'FAILED',
    failure,
    sessions,
    decisions,
    finalState,
    partialSession,
    report: {
      armId: config.id,
      mode,
      initialCashFen: 10_000_000,
      finalEquityFen,
      totalReturnPercent: (finalEquityFen / 10_000_000 - 1) * 100,
      equityCurve,
      maxDrawdownPercent: worst * 100,
      underwaterEpisodes: episodes,
      observationWindow: {
        firstDate: sessions.length > 0 ? sessions[0].date : '',
        lastDate: sessions.length > 0 ? sessions[sessions.length - 1].date : '',
        sessionCount: sessions.length,
        censored: episodes.some((episode) => episode.censored),
      },
      fillCount: allFills.length,
      orderCount: allAttempts.length,
      rejectedOrderCount: allAttempts.filter((attempt) => attempt.outcome === 'REJECTED').length,
      partialOrderCount: allAttempts.filter((attempt) => attempt.outcome === 'PARTIAL_THEN_EXPIRED').length,
      totalFeesFen,
      realizedPnlFen: rationalToDecimalString(realizedPnl),
      dividendGrossFen,
      dividendTaxFen: dividendTaxTotalFen,
      dividendNetFen: dividendNetTotalFen,
      shareTaxRecognizedFen,
      shareTaxActualFen: shareTaxMetric.actualFen,
      shareTaxExcludedReason: shareTaxMetric.excludedReason,
      shareTaxScenarioNotDeductedFen: shareTaxMetric.scenarioNotDeductedFen,
      screen,
      turnoverFen,
      reservedFenAtEnd: reservedFenShare(state),
      openOrderCount: openOrders,
      pendingDividendCount: sortedShareDividends(state).filter((dividend) => dividend.state === 'PENDING').length,
      receivableDividendCount: sortedShareDividends(state).filter((dividend) => dividend.state === 'RECEIVABLE').length,
      pendingShareCount,
      profitClosure: {
        initialCashFen: 10_000_000,
        finalEquityFen,
        realizedPnlFen: rationalToDecimalString(realizedPnl),
        unrealizedPnlFen: rationalToDecimalString(unrealized),
        totalFeesFen,
        dividendGrossFen,
        dividendTaxFen: dividendTaxTotalFen,
        dividendRecognizedNetFen,
        shareTaxRecognizedFen,
        closureResidualFen,
      },
    },
  };
}

/** Half-up rounding of an exact rational to an integer, for display and the closure. */
export function halfUp(value: Rational): bigint {
  const numerator = value.numerator;
  const denominator = value.denominator;
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

function parseRationalText(text: string): Rational {
  if (/^-?\d+\/\d+$/.test(text)) {
    const [numerator, denominator] = text.split('/');
    return rational(BigInt(numerator), BigInt(denominator));
  }
  return rationalFromDecimal(text);
}

/**
 * Run several arms in sequence.
 *
 * The first arm that fails stops the run: the following arms are never started.
 */
export function runShareArms(
  dataset: ShareDataset,
  configs: readonly Arc1OriginalConfig[],
  decisionIndices: readonly number[],
): ShareArmsRunResult {
  const arms: ShareArmRunResult[] = [];
  const notStartedArms: string[] = [];
  for (const config of configs) {
    const result = runShareArm(dataset, config, decisionIndices);
    arms.push(result);
    if (result.status === 'FAILED') {
      for (const following of configs.slice(configs.indexOf(config) + 1)) notStartedArms.push(following.id);
      return {
        status: 'FAILED',
        failure: { armId: result.armId, code: result.failure?.code ?? 'UNKNOWN', detail: result.failure?.detail ?? '' },
        arms,
        notStartedArms,
      };
    }
  }
  return { status: 'COMPLETED', failure: null, arms, notStartedArms };
}
