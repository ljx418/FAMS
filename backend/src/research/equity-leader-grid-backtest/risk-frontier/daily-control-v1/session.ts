/**
 * Daily control V1 — the session loop and the next-open execution policy.
 *
 * The causal order of one session is the frozen order of contract 916 §3.1:
 *
 *   open :  T+1 settlement
 *           dividend availability (a pending amount becomes cash at the next open)
 *           dividend receivable confirmation at the ex date open
 *           the raw-open execution of every order that is due, ONCE
 *   close:  raw-close mark to market, NAV and the reporting peak
 *           the record-date entitlement snapshot
 *           the receivable -> pending transition on the pay session
 *           the decision for the next session (fills -> mark -> signal -> recovery ->
 *           risk/exposure -> target -> intents), with the buy reservations it creates
 *
 * The next-open execution policy is the one frozen in contract 916 §4.2:
 *   - every order is attempted exactly once, at the next canonical open;
 *   - a rejection is terminal; a partial fill expires the remainder of that session and
 *     releases the reservation; nothing is retried on a later session;
 *   - the competition order inside one execution session is: risk / liquidation sells,
 *     then ordinary reduce sells, then buys; inside a class by symbol and then order id;
 *   - a sell may only dispose of settled shares, and the proceeds of a real fill are
 *     available to a later buy of the same session;
 *   - a buy may use its own reservation plus the free cash no other order has reserved;
 *   - the last execution session executes and terminates the existing orders and creates
 *     no new decision; nothing is force-liquidated.
 *
 * R1 deltas against the C0 file (closed findings of 924):
 *   F02 — an attempt now carries the STRATEGY reason of its intent next to the outcome
 *          reason, so a profit tier can be restored from the intent and the fill and
 *          never from the self reported outcome reason.
 *   F06 — the price-limit check selects the ONE applicable dated rule from the declared
 *          rule set and the dated risk-warning status of the symbol; a missing status or
 *          an uncovered date is a typed failure, not a silent dual-band comparison.
 *   F07 — the record-date entitlement is never an asset; the receivable starts at the ex
 *          open and the cash arrives at the open after the pay session close.
 *   F08 — the arm result now carries the complete final state, the profit closure and
 *          the underwater episodes with their censoring.
 *   F12 — a signal that cannot be computed is a typed failure: the arm stops, the partial
 *          artifacts are preserved, the following arms are never started and no success
 *          is published.
 */

import {
  Arc1OriginalConfig,
  ArmState,
  CorporateAction,
  DailyDataset,
  DividendState,
  StStatus,
  createArmState,
  dividendTaxFen,
  grossDividendFen,
  parseRationalAmount,
  resolveApplicableLimit,
  resolveLimitFor,
  sortedDividends,
  sortedHoldings,
  DailyControlFailure,
} from './contracts.js';
import { DecisionResult, OrderIntent, computeDecision } from './decision.js';
import {
  ArmStateSnapshot,
  PositionMark,
  accountEquityFen,
  advanceSignalPeaks,
  buyCashCostFen,
  commitBuyFill,
  commitSellFill,
  createReservation,
  feeFen,
  freeCashFen,
  markToMarket,
  releaseReservation,
  reservedFen,
  sellCashProceedsFen,
  settleT1,
  snapshotArmState,
  unrealizedPnlFen,
} from './state.js';

export type AttemptOutcome = 'FILLED' | 'PARTIAL_THEN_EXPIRED' | 'REJECTED';

export interface OrderAttempt {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQty: number;
  readonly outcome: AttemptOutcome;
  /** The OUTCOME reason of the attempt. */
  readonly reasonCode: string;
  /** The STRATEGY reason of the intent that created the order (finding F02). */
  readonly strategyReasonCode: string;
  readonly referenceOpenFen: number | null;
  readonly prevCloseFen: number | null;
  readonly fillPriceFen: number | null;
  readonly filledQty: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  readonly reservedFen: number;
  /** The dated rule that decided the price-limit question, and its band. */
  readonly limitRuleId: string | null;
  readonly limitBandBps: number | null;
  /** The risk-warning status that selected the applicable rule. */
  readonly stStatus: StStatus;
}

export interface FillRecord {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: number;
  readonly referenceOpenFen: number;
  readonly fillPriceFen: number;
  readonly notionalFen: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  readonly realizedPnlFen: number;
  /** The STRATEGY reason of the intent that produced the fill (finding F02). */
  readonly strategyReasonCode: string;
  readonly date: string;
  readonly sessionIndex: number;
}

export interface DividendEvent {
  readonly actionId: string;
  readonly symbol: string;
  readonly event: 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE';
  readonly entitledQty: number;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
}

export interface SessionRecord {
  readonly sessionIndex: number;
  readonly windowIndex: number;
  readonly date: string;
  readonly attempts: readonly OrderAttempt[];
  readonly fills: readonly FillRecord[];
  readonly dividendEvents: readonly DividendEvent[];
  readonly positions: readonly PositionMark[];
  readonly marketValueFen: number;
  readonly cashFen: number;
  readonly dividendAssetsFen: number;
  readonly equityFen: number;
  readonly navFen: number;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly reservedFenAtClose: number;
  readonly decision: DecisionResult | null;
}

export interface UnderwaterEpisode {
  readonly startDate: string;
  readonly troughDate: string;
  readonly endDate: string | null;
  readonly depthPercent: number;
  /** True when the episode was still open at the end of the observation window. */
  readonly censored: boolean;
}

export interface ProfitClosure {
  readonly initialCashFen: number;
  readonly finalEquityFen: number;
  readonly realizedPnlFen: number;
  readonly unrealizedPnlFen: number;
  readonly totalFeesFen: number;
  readonly dividendGrossFen: number;
  readonly dividendTaxFen: number;
  readonly dividendRecognizedNetFen: number;
  /** finalEquity - (initial + realized + unrealized - fees + recognized dividend net). */
  readonly closureResidualFen: number;
}

export interface ArmReport {
  readonly armId: string;
  readonly initialCashFen: number;
  readonly finalEquityFen: number;
  readonly totalReturnPercent: number;
  readonly equityCurve: readonly { readonly date: string; readonly equityFen: number }[];
  readonly maxDrawdownPercent: number;
  readonly underwaterEpisodes: readonly UnderwaterEpisode[];
  /** The observation window of the arm, in dates and sessions. */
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
  readonly realizedPnlFen: number;
  readonly dividendGrossFen: number;
  readonly dividendTaxFen: number;
  readonly dividendNetFen: number;
  readonly turnoverFen: number;
  readonly reservedFenAtEnd: number;
  readonly openOrderCount: number;
  readonly pendingDividendCount: number;
  readonly receivableDividendCount: number;
  readonly profitClosure: ProfitClosure;
}

export interface ArmRunResult {
  readonly armId: string;
  readonly status: 'COMPLETED' | 'FAILED';
  readonly failure: { readonly code: string; readonly detail: string; readonly context: Readonly<Record<string, unknown>> } | null;
  readonly sessions: readonly SessionRecord[];
  readonly decisions: readonly DecisionResult[];
  readonly finalState: ArmStateSnapshot;
  readonly report: ArmReport;
  readonly partialSession: { readonly sessionIndex: number; readonly date: string; readonly phase: string; readonly attempts: readonly OrderAttempt[]; readonly fills: readonly FillRecord[]; readonly dividendEvents: readonly DividendEvent[]; readonly state: ArmStateSnapshot } | null;
}

export interface ArmsRunResult {
  readonly status: 'COMPLETED' | 'FAILED';
  readonly failure: { readonly armId: string; readonly code: string; readonly detail: string } | null;
  readonly arms: readonly ArmRunResult[];
  /** The arms that were never started because an earlier arm failed (finding F12). */
  readonly notStartedArms: readonly string[];
}

/** The execution class of one intent: 0 risk/liquidation sells, 1 ordinary sells, 2 buys. */
function executionClass(intent: OrderIntent): number {
  if (intent.side === 'buy') return 2;
  if (intent.reasonCode === 'REBALANCE_REDUCE') return 1;
  return 0;
}

/** The first canonical session whose date is not earlier than the given date. */
export function firstSessionOnOrAfter(dataset: DailyDataset, date: string): string | null {
  for (const session of dataset.calendar) {
    if (session >= date) return session;
  }
  return null;
}

/** The pay session of one corporate action, mapped onto the canonical calendar. */
export function paySessionOf(dataset: DailyDataset, action: CorporateAction): string | null {
  return firstSessionOnOrAfter(dataset, action.payDate);
}

export interface ExecutionContext {
  readonly dataset: DailyDataset;
  readonly state: ArmState;
  readonly sessionIndex: number;
  readonly date: string;
  readonly intents: readonly OrderIntent[];
  readonly lastObservedCloseFen: Map<string, number>;
  readonly progress?: { attempts: OrderAttempt[]; fills: FillRecord[] };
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
 * failure: the run stops instead of guessing a band (finding F06).
 */
function limitContextFor(dataset: DailyDataset, symbol: string, date: string): LimitContext {
  const stStatus = dataset.stStatus.get(symbol)?.[dataset.calendar.indexOf(date)] ?? 'UNKNOWN';
  const resolution = resolveApplicableLimit(symbol, date, stStatus, dataset.priceLimitRules, dataset.sessionOverrides);
  if (!resolution.ok) {
    throw new DailyControlFailure('RULE_UNRESOLVED', `${resolution.code}:${resolution.detail}`, { symbol, date });
  }
  return { ruleId: resolution.ruleId, bandBps: resolution.bandBps, stStatus };
}

/** Execute every order that is due at this session's open, exactly once. */
export function executeDueOrders(context: ExecutionContext): { attempts: OrderAttempt[]; fills: FillRecord[] } {
  const { dataset, state, sessionIndex, date, intents } = context;
  const attempts: OrderAttempt[] = context.progress?.attempts ?? [];
  const fills: FillRecord[] = context.progress?.fills ?? [];
  const ordered = [...intents].sort((left, right) => {
    const classDelta = executionClass(left) - executionClass(right);
    if (classDelta !== 0) return classDelta;
    const symbolDelta = left.symbol.localeCompare(right.symbol);
    if (symbolDelta !== 0) return symbolDelta;
    return left.orderId.localeCompare(right.orderId);
  });

  for (const intent of ordered) {
    const reservation = state.reservations.get(intent.orderId);
    const reservedForOrder = reservation?.reservedFen ?? 0;
    const openFen = dataset.rawOpenFen.get(intent.symbol)?.[sessionIndex] ?? null;
    const rawVolume = dataset.rawVolume.get(intent.symbol)?.[sessionIndex] ?? null;
    const exActions = dataset.corporateActions.filter((action) => action.symbol === intent.symbol && action.exDate === date);
    if (exActions.length > 1 || (exActions.length === 1 && (!Number.isSafeInteger(exActions[0].exReferencePriceFen)
      || Number(exActions[0].exReferencePriceFen) <= 0 || !/^[a-f0-9]{64}$/.test(exActions[0].exReferenceSourceSha256 ?? '')
      || !exActions[0].exReferenceAvailableAt || exActions[0].exReferenceAvailableAt! > dataset.calendar[sessionIndex - 1]))) {
      throw new DailyControlFailure('ADMISSION_BLOCKED', 'EX_REFERENCE_UNPROVEN');
    }
    const prevCloseFen = exActions.length === 1 ? exActions[0].exReferencePriceFen!
      : (sessionIndex > 0 ? (dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex - 1] ?? null) : null);
    const limit = limitContextFor(dataset, intent.symbol, date);

    const baseAttempt = (side: 'buy' | 'sell', outcome: AttemptOutcome, reasonCode: string, fillPriceFen: number | null, filledQty: number, fee: number, cashDelta: number): OrderAttempt => ({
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
    });

    if (intent.side === 'sell') {
      const holding = state.holdings.get(intent.symbol);
      if (!holding) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'NO_POSITION', null, 0, 0, 0));
        continue;
      }
      if (holding.settledQty < intent.requestedQty) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'T1_NOT_SETTLED', null, 0, 0, 0));
        continue;
      }
      if (openFen === null || !Number.isFinite(openFen)) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'NO_MARKET', null, 0, 0, 0));
        continue;
      }
      if (rawVolume === null || rawVolume <= 0) {
        attempts.push(baseAttempt('sell', 'REJECTED', 'SUSPENDED', null, 0, 0, 0));
        continue;
      }
      const limitVerdict = resolveLimitFor('sell', openFen, prevCloseFen, limit.bandBps);
      if (limitVerdict.verdict !== 'not_at_limit') {
        attempts.push(baseAttempt('sell', 'REJECTED', limitVerdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0));
        continue;
      }
      const quantity = intent.requestedQty;
      const proceeds = sellCashProceedsFen(openFen, quantity);
      const fee = feeFen(openFen, quantity);
      const realized = (openFen - holding.rawAvgCostFen) * quantity;
      commitSellFill(state, {
        symbol: intent.symbol,
        quantity,
        referenceFen: openFen,
        date,
        reasonCode: intent.reasonCode,
      });
      attempts.push(baseAttempt('sell', 'FILLED', 'TRADEABLE', openFen, quantity, fee, proceeds));
      fills.push({
        orderId: intent.orderId,
        symbol: intent.symbol,
        side: 'sell',
        quantity,
        referenceOpenFen: openFen,
        fillPriceFen: openFen,
        notionalFen: openFen * quantity,
        feeFen: fee,
        cashDeltaFen: proceeds,
        realizedPnlFen: realized,
        strategyReasonCode: intent.reasonCode,
        date,
        sessionIndex,
      });
      continue;
    }

    // ---- buy ----
    if (openFen === null || !Number.isFinite(openFen)) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'NO_MARKET', null, 0, 0, 0));
      releaseReservation(state, intent.orderId);
      continue;
    }
    if (rawVolume === null || rawVolume <= 0) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'SUSPENDED', null, 0, 0, 0));
      releaseReservation(state, intent.orderId);
      continue;
    }
    const limitVerdict = resolveLimitFor('buy', openFen, prevCloseFen, limit.bandBps);
    if (limitVerdict.verdict !== 'not_at_limit') {
      attempts.push(baseAttempt('buy', 'REJECTED', limitVerdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0));
      releaseReservation(state, intent.orderId);
      continue;
    }
    // The available money of this order: its own reservation plus the free cash that no
    // other order of this session has reserved.
    const outstanding = reservedFen(state);
    const freeNow = Math.max(0, state.cashFen - outstanding);
    const available = reservedForOrder + freeNow;
    let lots = Math.floor(available / openFen / 100);
    while (lots > 0 && buyCashCostFen(openFen, lots * 100) > available) lots -= 1;
    if (lots <= 0) {
      attempts.push(baseAttempt('buy', 'REJECTED', 'INSUFFICIENT_CASH', null, 0, 0, 0));
      releaseReservation(state, intent.orderId);
      continue;
    }
    const affordable = lots * 100;
    const filledQty = Math.min(intent.requestedQty, affordable);
    const cost = buyCashCostFen(openFen, filledQty);
    const fee = feeFen(openFen, filledQty);
    const qfqClose = dataset.qfqClose.get(intent.symbol)?.[sessionIndex] ?? null;
    commitBuyFill(state, {
      symbol: intent.symbol,
      quantity: filledQty,
      referenceFen: openFen,
      qfqClose: qfqClose !== null && Number.isFinite(qfqClose) ? qfqClose : null,
      date,
    });
    releaseReservation(state, intent.orderId);
    attempts.push(baseAttempt(
      'buy',
      filledQty < intent.requestedQty ? 'PARTIAL_THEN_EXPIRED' : 'FILLED',
      'TRADEABLE',
      openFen,
      filledQty,
      fee,
      -cost,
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
      realizedPnlFen: 0,
      strategyReasonCode: intent.reasonCode,
      date,
      sessionIndex,
    });
  }
  return { attempts, fills };
}

/** The open phase of the dividend lifecycle of one session. */
function dividendOpenPhase(
  state: ArmState,
  date: string,
): { events: DividendEvent[]; recognizedNetFen: number } {
  const events: DividendEvent[] = [];
  let recognizedNetFen = 0;
  for (const dividend of sortedDividends(state)) {
    if (dividend.state === 'PENDING') {
      dividend.state = 'AVAILABLE';
      state.cashFen += dividend.netFen;
      events.push({
        actionId: dividend.actionId,
        symbol: dividend.symbol,
        event: 'AVAILABLE',
        entitledQty: dividend.entitledQty,
        grossFen: dividend.grossFen,
        taxFen: dividend.taxFen,
        netFen: dividend.netFen,
      });
      continue;
    }
    if (dividend.state === 'ENTITLED' && dividend.exDate === date) {
      dividend.state = 'RECEIVABLE';
      recognizedNetFen += dividend.netFen;
      events.push({
        actionId: dividend.actionId,
        symbol: dividend.symbol,
        event: 'RECEIVABLE',
        entitledQty: dividend.entitledQty,
        grossFen: dividend.grossFen,
        taxFen: dividend.taxFen,
        netFen: dividend.netFen,
      });
    }
  }
  return { events, recognizedNetFen };
}

/** The close phase of the dividend lifecycle of one session. */
function dividendClosePhase(
  state: ArmState,
  dataset: DailyDataset,
  date: string,
  rationalAmounts: ReadonlyMap<string, ReturnType<typeof parseRationalAmount>>,
): DividendEvent[] {
  const events: DividendEvent[] = [];
  for (const action of dataset.corporateActions) {
    if (action.recordDate !== date) continue;
    const holding = state.holdings.get(action.symbol);
    // The entitlement is the quantity held at the record-date CLOSE, including shares that
    // were bought that session and are not settled yet.
    const entitledQty = holding?.quantity ?? 0;
    const amount = rationalAmounts.get(action.actionId);
    if (!amount) throw new DailyControlFailure('ADMISSION_BLOCKED', `no_rational_amount:${action.actionId}`);
    const grossFen = grossDividendFen(amount, entitledQty);
    const taxFen = dividendTaxFen(grossFen);
    const dividend: DividendState = {
      actionId: action.actionId,
      symbol: action.symbol,
      entitledQty,
      grossFen,
      taxFen,
      netFen: grossFen - taxFen,
      recordDate: action.recordDate,
      exDate: action.exDate,
      payDate: action.payDate,
      paySessionDate: paySessionOf(dataset, action),
      state: 'ENTITLED',
    };
    state.dividends.set(action.actionId, dividend);
    events.push({
      actionId: action.actionId,
      symbol: action.symbol,
      event: 'ENTITLED',
      entitledQty,
      grossFen,
      taxFen,
      netFen: grossFen - taxFen,
    });
  }
  for (const dividend of sortedDividends(state)) {
    if (dividend.state === 'RECEIVABLE' && dividend.paySessionDate === date) {
      dividend.state = 'PENDING';
      events.push({
        actionId: dividend.actionId,
        symbol: dividend.symbol,
        event: 'PENDING',
        entitledQty: dividend.entitledQty,
        grossFen: dividend.grossFen,
        taxFen: dividend.taxFen,
        netFen: dividend.netFen,
      });
    }
  }
  return events;
}

/** The underwater episodes of one equity curve, with the censoring of an open episode. */
export function underwaterEpisodes(curve: readonly { readonly date: string; readonly equityFen: number }[]): UnderwaterEpisode[] {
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

/**
 * Run one arm over the given decision sessions.
 *
 * The run window is the union of the decision sessions and their execution sessions; the
 * window index of a session is its position in that window and is the unit in which the
 * exit cooldown is counted.
 */
export function runArm(
  dataset: DailyDataset,
  config: Arc1OriginalConfig,
  decisionIndices: readonly number[],
): ArmRunResult {
  const state = createArmState(config.id);
  const window = [...new Set([...decisionIndices, ...decisionIndices.map((index) => index + 1)])].sort((a, b) => a - b);
  const windowIndexOf = new Map<number, number>();
  window.forEach((sessionIndex, position) => windowIndexOf.set(sessionIndex, position));
  const decisionSet = new Set(decisionIndices);
  const rationalAmounts = new Map<string, ReturnType<typeof parseRationalAmount>>();
  for (const action of dataset.corporateActions) {
    rationalAmounts.set(action.actionId, parseRationalAmount(action.grossPerShareCny));
  }
  const lastObservedCloseFen = new Map<string, number>();
  const sessions: SessionRecord[] = [];
  const decisions: DecisionResult[] = [];
  const dueIntents = new Map<number, readonly OrderIntent[]>();
  let totalFeesFen = 0;
  let realizedPnlFen = 0;
  let turnoverFen = 0;
  let dividendGrossFen = 0;
  let dividendTaxTotalFen = 0;
  let dividendNetTotalFen = 0;
  let dividendRecognizedNetFen = 0;
  let failure: ArmRunResult['failure'] = null;
  let progress: { sessionIndex: number; date: string; phase: string; attempts: OrderAttempt[]; fills: FillRecord[]; dividendEvents: DividendEvent[] } | null = null;
  let partialSession: ArmRunResult['partialSession'] = null;

  try {
    for (const sessionIndex of window) {
      const date = dataset.calendar[sessionIndex];
      const windowIndex = windowIndexOf.get(sessionIndex) as number;

      progress = { sessionIndex, date, phase: 'OPEN_STARTED', attempts: [], fills: [], dividendEvents: [] };
      // ---- open phase ----
      settleT1(state, date);
      const dividendOpen = dividendOpenPhase(state, date);
      progress.dividendEvents.push(...dividendOpen.events);
      dividendRecognizedNetFen += dividendOpen.recognizedNetFen;
      const due = dueIntents.get(sessionIndex) ?? [];
      const execution = executeDueOrders({
        dataset,
        state,
        sessionIndex,
        date,
        intents: due,
        lastObservedCloseFen,
        progress,
      });
      for (const fill of execution.fills) {
        totalFeesFen += fill.feeFen;
        realizedPnlFen += fill.realizedPnlFen;
        turnoverFen += fill.notionalFen;
      }

      progress.phase = 'OPEN_COMMITTED';
      // ---- close phase ----
      const mark = markToMarket(state, dataset.rawCloseFen, sessionIndex, lastObservedCloseFen);
      for (const position of mark.positions) {
        if (!position.stale && position.closeFen !== null) lastObservedCloseFen.set(position.symbol, position.closeFen);
      }
      advanceSignalPeaks(state, dataset.qfqClose, sessionIndex);
      const dividendAssetsFen = sortedDividends(state)
        .filter((dividend) => dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING')
        .reduce((total, dividend) => total + dividend.netFen, 0);
      const equityFen = accountEquityFen(state, mark.marketValueFen);
      state.reportingPeakFen = Math.max(state.reportingPeakFen, equityFen);
      const closeEvents = dividendClosePhase(state, dataset, date, rationalAmounts);
      progress.dividendEvents.push(...closeEvents);
      progress.phase = 'CLOSE_MARKED';
      for (const event of closeEvents) {
        if (event.event === 'ENTITLED') {
          dividendGrossFen += event.grossFen;
          dividendTaxTotalFen += event.taxFen;
          dividendNetTotalFen += event.netFen;
        }
      }

      // ---- decision for the next session ----
      let decision: DecisionResult | null = null;
      const nextSessionIndex = sessionIndex + 1;
      if (decisionSet.has(sessionIndex) && windowIndexOf.has(nextSessionIndex)) {
        decision = computeDecision({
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
        // Buy reservations are created from the facts visible at the close of D only.
        for (const intent of decision.intents) {
          if (intent.side !== 'buy') continue;
          const closeFen = dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex] ?? null;
          if (closeFen === null || !Number.isFinite(closeFen) || closeFen <= 0) continue;
          const estimated = buyCashCostFen(closeFen, intent.requestedQty);
          createReservation(state, intent.orderId, intent.symbol, intent.requestedQty, estimated, windowIndex);
        }
      }

      sessions.push({
        sessionIndex,
        windowIndex,
        date,
        attempts: execution.attempts,
        fills: execution.fills,
        dividendEvents: [...dividendOpen.events, ...closeEvents],
        positions: mark.positions,
        marketValueFen: mark.marketValueFen,
        cashFen: state.cashFen,
        dividendAssetsFen,
        equityFen,
        navFen: equityFen,
        reportingPeakFen: state.reportingPeakFen,
        localPeakFen: state.localPeakFen,
        reservedFenAtClose: reservedFen(state),
        decision,
      });
      state.sessionIndex = windowIndex;
      progress = null;
    }
  } catch (error) {
    // A typed failure stops this arm. The partial artifacts stay in `sessions`, the
    // following arms are never started and no success is published (finding F12).
    const failureError = error instanceof DailyControlFailure
      ? error
      : new DailyControlFailure('ADMISSION_BLOCKED', error instanceof Error ? error.message : String(error));
    failure = { code: failureError.code, detail: failureError.detail, context: failureError.context };
    if (progress !== null) partialSession = { ...progress, attempts: [...progress.attempts], fills: [...progress.fills], dividendEvents: [...progress.dividendEvents], state: snapshotArmState(state) };
  }

  const finalState = snapshotArmState(state);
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
  const finalMarks = new Map<string, number>();
  for (const holding of sortedHoldings(state)) {
    const close = dataset.rawCloseFen.get(holding.symbol)?.[(sessions[sessions.length - 1]?.sessionIndex ?? 0)] ?? null;
    finalMarks.set(holding.symbol, close ?? holding.rawAvgCostFen);
  }
  const unrealized = unrealizedPnlFen(state, finalMarks);
  const closureResidual = finalEquityFen
    - (10000000 + realizedPnlFen + unrealized - totalFeesFen + dividendRecognizedNetFen);
  const episodes = underwaterEpisodes(equityCurve);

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
      initialCashFen: 10000000,
      finalEquityFen,
      totalReturnPercent: (finalEquityFen / 10000000 - 1) * 100,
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
      realizedPnlFen,
      dividendGrossFen,
      dividendTaxFen: dividendTaxTotalFen,
      dividendNetFen: dividendNetTotalFen,
      turnoverFen,
      reservedFenAtEnd: reservedFen(state),
      openOrderCount: openOrders,
      pendingDividendCount: sortedDividends(state).filter((dividend) => dividend.state === 'PENDING').length,
      receivableDividendCount: sortedDividends(state).filter((dividend) => dividend.state === 'RECEIVABLE').length,
      profitClosure: {
        initialCashFen: 10000000,
        finalEquityFen,
        realizedPnlFen,
        unrealizedPnlFen: unrealized,
        totalFeesFen,
        dividendGrossFen,
        dividendTaxFen: dividendTaxTotalFen,
        dividendRecognizedNetFen,
        closureResidualFen: closureResidual,
      },
    },
  };
}

/**
 * Run several arms in sequence.
 *
 * The first arm that fails stops the run: the following arms are never started and the
 * result is FAILED (finding F12).
 */
export function runArms(
  dataset: DailyDataset,
  configs: readonly Arc1OriginalConfig[],
  decisionIndices: readonly number[],
): ArmsRunResult {
  const arms: ArmRunResult[] = [];
  const notStartedArms: string[] = [];
  for (const config of configs) {
    const result = runArm(dataset, config, decisionIndices);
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

/** The free cash of one arm at a moment in time (used by the reservation ledger). */
export function armFreeCashFen(state: ArmState): number {
  return freeCashFen(state);
}

/** The holdings of one arm, sorted by symbol (used by the persistence layer). */
export function armHoldings(state: ArmState): readonly { symbol: string; quantity: number }[] {
  return sortedHoldings(state).map((holding) => ({ symbol: holding.symbol, quantity: holding.quantity }));
}
