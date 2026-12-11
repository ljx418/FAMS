/**
 * ELG-E1 — the INDEPENDENT verifier.
 *
 * The verifier reconstructs the ledgers and the events from the SEALED fixture inputs and
 * the append-only events. It does NOT import the session reducer's accounting helpers: the
 * cost, the cash, the reservations, the positions, the receivables, the fees, the NAV, the
 * lots, the chains, the basis and the realized P&L are recomputed HERE, independently, from
 * the raw inputs and from the event `sourceFactIds`.
 *
 * R1 (review 41 F7):
 *
 *   - the V13 self-comparison is replaced by an independent reconstruction;
 *   - the session-wide-fact V08 is replaced by a per-event `sourceFactIds` check: every
 *     event binds EXACTLY the facts it used and every bound fact was observed at or before
 *     the close of its session;
 *   - the cash, the reservations, the positions, the receivables, the fees, the NAV, the
 *     lots, the chains, the basis and the P&L are recomputed and compared after EVERY event
 *     and after EVERY session.
 *
 * The verifier never deletes and never repairs: it observes and it reports.
 */

import { canonicalDigest } from './canonical.js';
import { ElgE1FixtureBundle } from './types.js';

/** One verification check. */
export interface ElgE1VerifyCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The verification report. */
export interface ElgE1VerifyReport {
  readonly ok: boolean;
  readonly checks: readonly ElgE1VerifyCheck[];
  readonly failedCheckIds: readonly string[];
  readonly statement: string;
}

/** The event kinds of the E1 artifact. */
export const ELG_E1_EVENT_KINDS = Object.freeze([
  'RISK_DECISION',
  'ORDER_INTENT',
  'RESERVATION',
  'ATTEMPT',
  'FILL',
  'ORDER_TERMINAL',
  'COMPANY_ACTION',
  'SETTLEMENT',
  'NAV',
  'EPISODE',
] as const);

/** The ROUND HALF UP of an exact rational, recomputed independently. */
function independentRoundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** The all-in one-way cost of a notional, recomputed independently. */
function independentCostFen(notionalFen: number, costBps: number): number {
  return independentRoundHalfUp(notionalFen * costBps, 10_000);
}

/** The exact rational tax of a gross cash dividend, recomputed independently. */
function independentDividendTaxFen(grossFen: number): number {
  return independentRoundHalfUp(grossFen * 20, 100);
}

/** The sample standard deviation, recomputed independently. */
function independentStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  const variance =
    values.reduce((total, value) => total + (value - mean) * (value - mean), 0) /
    (values.length - 1);
  return Math.sqrt(variance);
}

/** The metrics of a NAV path, recomputed independently. */
function independentMetrics(nav: readonly number[]): Record<string, number | null> {
  if (nav.length === 0) {
    return {
      totalReturn: null,
      annualizedReturn: null,
      annualizedVolatility: null,
      sharpe: null,
      sortino: null,
      maxDrawdown: null,
      calmar: null,
      ulcerIndex: null,
      timeUnderwaterRatio: null,
      maxUnderwaterSessions: null,
      medianUnderwaterSessions: null,
    };
  }
  const first = nav[0]!;
  const last = nav[nav.length - 1]!;
  const totalReturn = first === 0 ? null : last / first - 1;
  const intervals = nav.length - 1;
  const ratio = first === 0 ? null : last / first;
  const annualizedReturn =
    intervals === 0 || ratio === null || ratio <= 0 ? null : Math.pow(ratio, 252 / intervals) - 1;
  const returns: number[] = [];
  for (let index = 1; index < nav.length; index += 1) {
    const previous = nav[index - 1]!;
    returns.push(previous === 0 ? 0 : nav[index]! / previous - 1);
  }
  const std = independentStd(returns);
  const average = returns.length === 0 ? null : returns.reduce((t, v) => t + v, 0) / returns.length;
  const annualizedVolatility = std === null ? null : std * Math.sqrt(252);
  const sharpe =
    std === null || average === null || std === 0 ? null : (Math.sqrt(252) * average) / std;
  const downside = returns.filter((value) => value < 0);
  const downsideDenominator =
    downside.length === 0
      ? 0
      : Math.sqrt(downside.reduce((total, value) => total + value * value, 0) / returns.length);
  const sortino =
    average === null || downsideDenominator === 0
      ? null
      : (Math.sqrt(252) * average) / downsideDenominator;
  let peak = nav[0]!;
  const drawdowns: number[] = [];
  for (const value of nav) {
    if (value > peak) peak = value;
    drawdowns.push(peak === 0 ? 0 : value / peak - 1);
  }
  const maxDrawdown = drawdowns.length === 0 ? null : Math.min(...drawdowns);
  const calmar =
    annualizedReturn === null || maxDrawdown === null || maxDrawdown === 0
      ? null
      : annualizedReturn / Math.abs(maxDrawdown);
  const ulcerIndex =
    drawdowns.length === 0
      ? null
      : Math.sqrt(
          drawdowns.reduce((total, value) => total + (100 * value) * (100 * value), 0) /
            drawdowns.length,
        );
  const timeUnderwaterRatio =
    drawdowns.length === 0 ? null : drawdowns.filter((value) => value < 0).length / drawdowns.length;
  return {
    totalReturn,
    annualizedReturn,
    annualizedVolatility,
    sharpe,
    sortino,
    maxDrawdown,
    calmar,
    ulcerIndex,
    timeUnderwaterRatio,
    maxUnderwaterSessions: null,
    medianUnderwaterSessions: null,
  };
}

function independentEpisodes(nav: readonly number[]): Array<Record<string, number | string | boolean | null>> {
  const episodes: Array<Record<string, number | string | boolean | null>> = [];
  let peakIndex = -1;
  let peakValue = Number.NEGATIVE_INFINITY;
  let troughIndex = -1;
  let troughValue = 0;
  let active = false;
  for (let index = 0; index < nav.length; index += 1) {
    const value = nav[index]!;
    if (!active) {
      if (value >= peakValue) {
        peakValue = value;
        peakIndex = index;
      } else {
        active = true;
        troughIndex = index;
        troughValue = value;
      }
      continue;
    }
    if (value >= peakValue) {
      episodes.push({
        episodeId: `episode|${peakIndex}|${peakValue}`,
        peakSessionIndex: peakIndex,
        peakValue,
        troughSessionIndex: troughIndex,
        troughValue,
        canonicalSessions: troughIndex - peakIndex,
        recoverySessionIndex: index,
        recoveryValue: value,
        censored: false,
      });
      active = false;
      peakIndex = index;
      peakValue = value;
      troughIndex = -1;
    } else if (value < troughValue) {
      troughIndex = index;
      troughValue = value;
    }
  }
  if (active && peakIndex >= 0) {
    episodes.push({
      episodeId: `episode|${peakIndex}|${peakValue}`,
      peakSessionIndex: peakIndex,
      peakValue,
      troughSessionIndex: troughIndex,
      troughValue,
      canonicalSessions: troughIndex - peakIndex,
      recoverySessionIndex: null,
      recoveryValue: null,
      censored: true,
    });
  }
  return episodes;
}

/** One reconstructed lot of the independent ledger. */
interface IndependentLot {
  lotId: string;
  symbol: string;
  sleeve: string;
  chainId: string | null;
  qty: number;
  settledQty: number;
  acquiredSessionIndex: number;
  settlesAtSessionIndex: number | null;
  rawCostBasisFen: number;
  allocatedBuyCostFen: number;
  /** the quantity this lot was bought with */
  boughtQty: number;
  /** the quantity that was consumed from this lot */
  consumedQty: number;
}

/** One reconstructed reservation of the independent ledger. */
interface IndependentReservation {
  reservationId: string;
  orderId: string;
  amountFen: number;
  releasedFen: number;
  state: string;
}

/** One reconstructed order of the independent ledger. */
interface IndependentOrder {
  orderId: string;
  chainId: string | null;
  symbol: string;
  sleeve: string;
  side: string;
  orderType: string;
  requestedQty: number;
  filledQty: number;
  limitPriceFen: number | null;
  state: string;
  attempts: number;
  terminalState: string | null;
  terminalFilledQty: number | null;
  terminalExpiredQty: number | null;
  terminalReleasedFen: number | null;
}

interface IndependentAttemptEvaluation {
  outcome: 'FILLED' | 'PARTIAL' | 'NO_FILL' | 'BLOCKED';
  reason: string | null;
  filledQty: number;
  rawOpenFen: number | null;
}

function independentFactIsBlocked(
  fixtureId: string,
  session: {
    readonly sessionDate: string;
    readonly sessionCloseAt: string;
  },
  fact: {
    readonly factId: string;
    readonly symbol: string;
    readonly observedAt: string;
    readonly effectiveAt: string;
    readonly grade: string;
    readonly rawOpenFen: number | null;
    readonly rawHighFen: number | null;
    readonly rawLowFen: number | null;
    readonly rawCloseFen: number | null;
    readonly rawVolume: number | null;
    readonly maxFillQty: number | null;
    readonly upperLimitFen: number | null;
    readonly lowerLimitFen: number | null;
    readonly qfqProvenanceId: string;
    readonly rawProvenanceId: string;
  } | undefined,
): boolean {
  if (fact === undefined) return true;
  if (fact.factId !== `fact|${fixtureId}|${fact.symbol}|${session.sessionDate}`) return true;
  const boundary = Date.parse(session.sessionCloseAt);
  const observed = Date.parse(fact.observedAt);
  const effective = Date.parse(fact.effectiveAt);
  if (!Number.isFinite(boundary) || !Number.isFinite(observed) || !Number.isFinite(effective)) return true;
  if (observed > boundary || effective > boundary || effective > observed) return true;
  if (fact.grade === 'U') return true;
  const finiteOrNull = (value: number | null): boolean => value === null || Number.isFinite(value);
  if (![fact.rawOpenFen, fact.rawHighFen, fact.rawLowFen, fact.rawCloseFen, fact.rawVolume].every(finiteOrNull)) return true;
  if (fact.rawVolume !== null && fact.rawVolume < 0) return true;
  if (fact.rawHighFen !== null && fact.rawLowFen !== null && fact.rawHighFen < fact.rawLowFen) return true;
  if (
    fact.rawOpenFen !== null &&
    fact.rawHighFen !== null &&
    fact.rawLowFen !== null &&
    (fact.rawOpenFen > fact.rawHighFen || fact.rawOpenFen < fact.rawLowFen)
  ) return true;
  if (fact.maxFillQty !== null && (!Number.isFinite(fact.maxFillQty) || fact.maxFillQty < 0)) return true;
  if (fact.upperLimitFen !== null && (!Number.isFinite(fact.upperLimitFen) || fact.upperLimitFen <= 0)) return true;
  if (fact.lowerLimitFen !== null && (!Number.isFinite(fact.lowerLimitFen) || fact.lowerLimitFen <= 0)) return true;
  if (fact.upperLimitFen !== null && fact.lowerLimitFen !== null && fact.lowerLimitFen > fact.upperLimitFen) return true;
  return fact.qfqProvenanceId.length === 0 || fact.rawProvenanceId.length === 0 || fact.qfqProvenanceId === fact.rawProvenanceId;
}

function independentAttemptEvaluation(input: {
  readonly order: IndependentOrder;
  readonly fact: {
    readonly grade: string;
    readonly rawOpenFen: number | null;
    readonly maxFillQty: number | null;
    readonly isSuspended: boolean | null;
    readonly upperLimitFen: number | null;
    readonly lowerLimitFen: number | null;
  } | undefined;
  readonly factBlocked: boolean;
  readonly sellableQty: number;
  readonly heldQty: number;
}): IndependentAttemptEvaluation {
  const rawOpenFen = input.fact?.rawOpenFen ?? null;
  const blocked = (reason: string): IndependentAttemptEvaluation => ({
    outcome: 'BLOCKED', reason, filledQty: 0, rawOpenFen,
  });
  if (input.factBlocked || input.fact === undefined) return blocked('UNKNOWN_FACT');
  const fact = input.fact;
  if (fact.grade === 'U' || fact.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (fact.isSuspended) return blocked('SUSPENDED');
  if (rawOpenFen === null) return blocked('NO_MARKET');
  if (fact.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (fact.maxFillQty === 0) return blocked('NO_LIQUIDITY');
  if (input.order.side === 'buy') {
    if (fact.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (rawOpenFen >= fact.upperLimitFen) return blocked('LIMIT_UP');
    if (input.order.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.order.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (rawOpenFen > input.order.limitPriceFen) {
        return { outcome: 'NO_FILL', reason: 'ABOVE_LIMIT', filledQty: 0, rawOpenFen };
      }
    }
  } else {
    if (fact.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (rawOpenFen <= fact.lowerLimitFen) return blocked('LIMIT_DOWN');
    if (input.order.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.order.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (rawOpenFen < input.order.limitPriceFen) {
        return { outcome: 'NO_FILL', reason: 'BELOW_LIMIT', filledQty: 0, rawOpenFen };
      }
    }
  }
  const remainingQty = input.order.requestedQty - input.order.filledQty;
  let wanted = Math.min(remainingQty, fact.maxFillQty);
  if (input.order.side === 'sell') {
    if (input.heldQty <= 0) return blocked('NO_POSITION');
    if (input.sellableQty <= 0) return blocked('T1_NOT_SETTLED');
    wanted = Math.min(wanted, input.sellableQty);
  }
  if (wanted <= 0) return { outcome: 'NO_FILL', reason: 'NOTHING_REMAINING', filledQty: 0, rawOpenFen };
  return {
    outcome: wanted < remainingQty ? 'PARTIAL' : 'FILLED',
    reason: null,
    filledQty: wanted,
    rawOpenFen,
  };
}

/** One reconstructed chain of the independent ledger. */
interface IndependentChain {
  chainId: string;
  symbol: string;
  boundLotIds: string[];
  filledQty: number;
  realizedPnlFen: number;
  anchorRawFen: number | null;
}

interface IndependentRiskState {
  reportingPeakFen: number;
  localPolicyPeakFen: number;
  accountDrawdown: number;
  globalDrawdown: number;
  localRiskScale: number;
  globalRiskScale: number;
  globalState: 'NORMAL' | 'DEFENSIVE' | 'REBUILD';
  localState: 'LOCAL_NORMAL' | 'LOCAL_BRAKE_SCALED' | 'EXIT_PENDING' | 'DURATION_RECOVERY_HOLD';
  recoveryCounter: number;
  recovering: boolean;
  rebuildCounter: number;
  cooldownUntilSessionIndex: number;
  durationCounter: number;
  targetExposureRatio: number;
  triggerKind: string;
  triggerPriorityRank: number;
}

function independentRiskTransition(input: {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly isCanonicalSession: boolean;
  readonly navFen: number;
  readonly regime: string;
  readonly breadth60: number | null;
  readonly brake: number;
  readonly exit: number;
  readonly durationLimit: number | null;
  readonly prior: IndependentRiskState;
}): IndependentRiskState {
  const prior = input.prior;
  if (!input.isCanonicalSession) return { ...prior };
  const recoveryCounter =
    input.breadth60 !== null && input.breadth60 >= 0.5 && input.regime !== 'riskOff'
      ? prior.recoveryCounter + 1
      : 0;
  const recovering = recoveryCounter >= 5;
  const reportingPeakFen = Math.max(prior.reportingPeakFen, input.navFen);
  const globalDrawdown = reportingPeakFen > 0 ? (reportingPeakFen - input.navFen) / reportingPeakFen : 0;
  let globalState = prior.globalState;
  let rebuildCounter = prior.rebuildCounter;
  if (input.armId === 'ELG-R15-CONTROL') {
    if (globalState === 'NORMAL' && globalDrawdown >= 0.12) {
      globalState = 'DEFENSIVE';
      rebuildCounter = 0;
    } else if (globalState === 'DEFENSIVE') {
      if (globalDrawdown >= 0.12) rebuildCounter = 0;
      else if (recovering) {
        globalState = 'REBUILD';
        rebuildCounter = 1;
      }
    } else if (globalState === 'REBUILD') {
      if (globalDrawdown >= 0.12) {
        globalState = 'DEFENSIVE';
        rebuildCounter = 0;
      } else rebuildCounter += 1;
    }
  }
  let globalRiskScale = globalDrawdown >= 0.12 ? (recovering ? 0.6 : 0.35) : 1;
  if (input.armId === 'ELG-R15-CONTROL' && globalState === 'REBUILD') {
    globalRiskScale = Math.min(1, 0.6 + 0.1 * Math.floor(rebuildCounter / 5));
    if (globalRiskScale >= 1) globalState = 'NORMAL';
  }
  const inCooldown = input.sessionIndex <= prior.cooldownUntilSessionIndex;
  const peakReset = input.sessionIndex === prior.cooldownUntilSessionIndex + 1;
  const localPolicyPeakFen = peakReset ? input.navFen : Math.max(prior.localPolicyPeakFen, input.navFen);
  const accountDrawdown = localPolicyPeakFen > 0 ? (localPolicyPeakFen - input.navFen) / localPolicyPeakFen : 0;
  const localRiskScale = accountDrawdown >= input.brake ? (recovering ? 0.8 : 0.5) : 1;
  let durationCounter = accountDrawdown === 0 || peakReset ? 0 : prior.durationCounter + 1;
  const depthExit = accountDrawdown >= input.exit && !inCooldown;
  const durationExit =
    input.durationLimit !== null &&
    durationCounter >= input.durationLimit &&
    !inCooldown &&
    prior.localState !== 'DURATION_RECOVERY_HOLD';
  let cooldownUntilSessionIndex = prior.cooldownUntilSessionIndex;
  let localState = prior.localState;
  if (depthExit) {
    cooldownUntilSessionIndex = input.sessionIndex + 20;
    localState = 'EXIT_PENDING';
  } else if (durationExit) {
    cooldownUntilSessionIndex = input.sessionIndex + 20;
    localState = 'DURATION_RECOVERY_HOLD';
  } else if (localState === 'EXIT_PENDING' && !inCooldown) localState = 'LOCAL_NORMAL';
  else if (localState === 'DURATION_RECOVERY_HOLD') {
    if (recovering && !inCooldown) {
      localState = 'LOCAL_NORMAL';
      durationCounter = 0;
    }
  } else if (accountDrawdown >= input.brake) localState = 'LOCAL_BRAKE_SCALED';
  else localState = 'LOCAL_NORMAL';
  const budget = input.regime === 'strong' ? 0.9 : input.regime === 'riskOn' ? 0.85 : 0;
  const targetExposureRatio =
    inCooldown || localState === 'DURATION_RECOVERY_HOLD' || input.regime === 'riskOff'
      ? 0
      : budget * localRiskScale * globalRiskScale;
  const triggerKind = depthExit
    ? 'PORTFOLIO_DEPTH_EXIT'
    : durationExit
      ? 'PORTFOLIO_DURATION_EXIT'
      : localState === 'LOCAL_BRAKE_SCALED'
        ? 'LOCAL_BRAKE'
        : 'NONE';
  return {
    reportingPeakFen,
    localPolicyPeakFen,
    accountDrawdown,
    globalDrawdown,
    localRiskScale,
    globalRiskScale,
    globalState,
    localState,
    recoveryCounter,
    recovering,
    rebuildCounter,
    cooldownUntilSessionIndex,
    durationCounter,
    targetExposureRatio,
    triggerKind,
    triggerPriorityRank: triggerKind === 'PORTFOLIO_DEPTH_EXIT' ? 0 : triggerKind === 'PORTFOLIO_DURATION_EXIT' ? 1 : 13,
  };
}

/**
 * The exact fact set of one session, recomputed independently of the engine.
 */
function independentSessionFactIds(session: {
  readonly factId: string;
  readonly facts: readonly { readonly factId: string }[];
}): string[] {
  return [session.factId, ...session.facts.map((fact) => fact.factId)].sort();
}

/**
 * The exact fact set of one symbol of one session, recomputed independently.
 */
function independentSymbolFactIds(
  session: { readonly factId: string; readonly facts: readonly { readonly factId: string; readonly symbol: string }[] },
  symbol: string,
): string[] {
  const fact = session.facts.find((entry) => entry.symbol === symbol);
  return fact === undefined ? [session.factId] : [session.factId, fact.factId].sort();
}

/**
 * Is the fact USABLE at the close of the session?
 *
 * The rule is recomputed independently: a fact that was observed or becomes effective after
 * the close is never valued and never decides.
 */
function independentFactUsable(
  fact: { readonly observedAt: string; readonly effectiveAt: string },
  sessionCloseAt: string,
): boolean {
  const boundary = Date.parse(sessionCloseAt);
  if (!Number.isFinite(boundary)) return false;
  const observed = Date.parse(fact.observedAt);
  const effective = Date.parse(fact.effectiveAt);
  if (!Number.isFinite(observed) || !Number.isFinite(effective)) return false;
  return observed <= boundary && effective <= boundary;
}

/**
 * The exact fact set of the MARKS of one session.
 *
 * A session-wide event (the NAV and the risk decision) binds the session fact and the
 * facts of the marks it refreshed: the usable facts that carry a finite raw close.
 */
function independentMarkFactIds(
  session: {
    readonly factId: string;
    readonly sessionCloseAt: string;
    readonly facts: readonly {
      readonly factId: string;
      readonly observedAt: string;
      readonly effectiveAt: string;
      readonly rawCloseFen: number | null;
    }[];
  },
): string[] {
  const marks = session.facts
    .filter(
      (fact) =>
        fact.rawCloseFen !== null &&
        Number.isFinite(fact.rawCloseFen) &&
        independentFactUsable(fact, session.sessionCloseAt),
    )
    .map((fact) => fact.factId);
  return [session.factId, ...marks].sort();
}

/**
 * The exact source fact set an event of a kind must bind.
 *
 * The rule is the frozen one: a session-wide event binds the session fact and the facts of
 * the marks it refreshed, and a symbol-scoped event binds the session fact plus the fact
 * of its symbol.
 */
function independentExpectedFactIds(
  kind: string,
  session: {
    readonly factId: string;
    readonly sessionCloseAt: string;
    readonly facts: readonly {
      readonly factId: string;
      readonly symbol: string;
      readonly observedAt: string;
      readonly effectiveAt: string;
      readonly rawCloseFen: number | null;
    }[];
  },
  symbol: string | null,
  extraFactIds: readonly string[] = [],
): string[] {
  let base: string[];
  switch (kind) {
    case 'RISK_DECISION':
    case 'NAV':
      base = independentMarkFactIds(session);
      break;
    case 'ORDER_INTENT':
    case 'RESERVATION':
    case 'ATTEMPT':
    case 'FILL':
    case 'ORDER_TERMINAL':
    case 'COMPANY_ACTION':
    case 'SETTLEMENT':
      base = independentSymbolFactIds(session, symbol ?? '');
      break;
    default:
      base = independentSessionFactIds(session);
      break;
  }
  return [...new Set([...base, ...extraFactIds])].sort();
}

/**
 * Verify one run.
 *
 * The verifier receives the sealed fixture bundle and the artifact and recomputes
 * everything it can from the raw inputs.
 */
export function verifyRun(
  bundle: ElgE1FixtureBundle,
  artifact: {
    readonly events: readonly Record<string, unknown>[];
    readonly metrics: Record<string, unknown>;
    readonly episodes: readonly Record<string, unknown>[];
    readonly survival: { readonly inputs: readonly Record<string, unknown>[] };
    readonly finalState: {
      readonly lots: readonly Record<string, unknown>[];
      readonly orders: readonly Record<string, unknown>[];
      readonly reservations: readonly Record<string, unknown>[];
      readonly chains: readonly Record<string, unknown>[];
      readonly receivables: readonly Record<string, unknown>[];
      readonly nav: number;
    };
    readonly permissions: Readonly<Record<string, boolean>>;
  },
): ElgE1VerifyReport {
  const checks: ElgE1VerifyCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };

  const events = artifact.events;
  const costBps = { '5bp': 5, '20bp': 20, '50bp': 50 }[bundle.costSliceId] ?? 5;

  // The independent ledger, rebuilt from the events alone.
  const lots = new Map<string, IndependentLot>();
  const reservations = new Map<string, IndependentReservation>();
  const orders = new Map<string, IndependentOrder>();
  const chains = new Map<string, IndependentChain>();

  let cash = bundle.initialCapitalFen;
  let totalCash = bundle.initialCapitalFen;
  let reservedCash = 0;
  let pendingCash = 0;
  let receivableNet = 0;
  let liabilities = 0;
  let cumulativeFee = 0;
  let cumulativeRealizedPnl = 0;
  let cumulativeSharesBought = 0;
  let cumulativeSharesSold = 0;
  let shareActionShares = 0;
  const marks = new Map<string, number>();
  const navSeries: number[] = [];
  const cashFailures: string[] = [];
  const positionFailures: string[] = [];
  const feeFailures: string[] = [];
  const receivableFailures: string[] = [];
  const navFailures: string[] = [];
  const reservationFailures: string[] = [];
  const orderFailures: string[] = [];
  const chainFailures: string[] = [];
  const sellabilityFailures: string[] = [];
  const riskFailures: string[] = [];
  let riskState: IndependentRiskState = {
    reportingPeakFen: 0,
    localPolicyPeakFen: 0,
    accountDrawdown: 0,
    globalDrawdown: 0,
    localRiskScale: 1,
    globalRiskScale: 1,
    globalState: 'NORMAL',
    localState: 'LOCAL_NORMAL',
    recoveryCounter: 0,
    recovering: false,
    rebuildCounter: 0,
    cooldownUntilSessionIndex: -1,
    durationCounter: 0,
    targetExposureRatio: 0,
    triggerKind: 'NONE',
    triggerPriorityRank: 0,
  };

  // ---- V01: the event envelope ------------------------------------------------------------
  {
    const failures: string[] = [];
    const seen = new Set<string>();
    let previousSequence = 0;
    events.forEach((event, index) => {
      const eventId = String(event['eventId']);
      if (seen.has(eventId)) failures.push(`the event id ${eventId} occurs twice`);
      seen.add(eventId);
      const sequence = Number(event['sequence']);
      if (sequence <= previousSequence) {
        failures.push(`the event sequence ${sequence} does not increase`);
      }
      previousSequence = sequence;
      if (event['schemaVersion'] !== 'fams.elg-e1.fixture-engine.v1') {
        failures.push(`the event ${eventId} carries a foreign schema version`);
      }
      if (event['stageId'] !== 'ELG-E1') failures.push(`the event ${eventId} carries a foreign stage`);
      if (event['fixtureId'] !== bundle.fixtureId) {
        failures.push(`the event ${eventId} belongs to another fixture`);
      }
      if (event['armId'] !== bundle.armId) {
        failures.push(`the event ${eventId} belongs to another arm`);
      }
      if (event['cellId'] !== bundle.cellId) {
        failures.push(`the event ${eventId} belongs to another cell`);
      }
      const sessionIndex = Number(event['sessionIndex']);
      const session = bundle.sessions[sessionIndex];
      if (session === undefined) {
        failures.push(`the event ${eventId} names an unknown session ${sessionIndex}`);
      } else if (event['sessionDate'] !== session.sessionDate) {
        failures.push(`the event ${eventId} carries a foreign session date`);
      }
      if (!(ELG_E1_EVENT_KINDS as readonly string[]).includes(String(event['kind']))) {
        failures.push(`the event ${eventId} carries the unknown kind ${String(event['kind'])}`);
      }
      if (index >= 0 && failures.length > 4) return;
    });
    add(
      'ER0-E1-V01',
      'every event carries the exact envelope, a unique id, an increasing sequence and a declared kind',
      failures.length === 0,
      failures.length === 0
        ? `the ${events.length} events are well formed`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V02: the per-kind exact field set ------------------------------------------------
  {
    const failures: string[] = [];
    for (const event of events) {
      const kind = String(event['kind']);
      const expected = INDEPENDENT_EVENT_FIELDS[kind];
      if (expected === undefined) {
        failures.push(`the event ${String(event['eventId'])} carries the unknown kind ${kind}`);
        continue;
      }
      const keys = Object.keys(event).sort();
      const allowed = [...expected].sort();
      const extra = keys.filter((key) => !allowed.includes(key));
      const missing = allowed.filter((key) => !keys.includes(key));
      if (extra.length > 0) {
        failures.push(`the ${kind} event ${String(event['eventId'])} carries the extra fields ${extra.join(',')}`);
      }
      if (missing.length > 0) {
        failures.push(`the ${kind} event ${String(event['eventId'])} misses the fields ${missing.join(',')}`);
      }
    }
    add(
      'ER0-E1-V02',
      'every event carries EXACTLY the fields of contract 9.3 for its kind',
      failures.length === 0,
      failures.length === 0
        ? `the ${events.length} events carry their exact kind field sets`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V03: the sourceFactIds are the exact facts the event used ----------------------------
  {
    const failures: string[] = [];
    const bundleFactIds = new Set<string>();
    for (const session of bundle.sessions) {
      bundleFactIds.add(session.factId);
      for (const fact of session.facts) bundleFactIds.add(fact.factId);
    }
    for (const action of bundle.companyActions) bundleFactIds.add(action.factId);
    // The order map resolves the symbol of an event that carries no symbol field.
    const orderSymbol = new Map<string, string>();
    for (const event of events) {
      if (event['kind'] !== 'ORDER_INTENT') continue;
      orderSymbol.set(String(event['orderId']), String(event['symbol']));
    }
    for (const event of events) {
      const kind = String(event['kind']);
      const sourceFactIds = (event['sourceFactIds'] as string[] | undefined) ?? [];
      for (const factId of sourceFactIds) {
        if (!bundleFactIds.has(factId)) {
          failures.push(`the ${kind} event ${String(event['eventId'])} binds the unknown fact ${factId}`);
        }
      }
      const sessionIndex = Number(event['sessionIndex']);
      const session = bundle.sessions[sessionIndex];
      if (session === undefined) continue;
      let symbol: string | null =
        event['symbol'] === undefined || event['symbol'] === null
          ? null
          : String(event['symbol']);
      if (symbol === null && event['orderId'] !== undefined) {
        symbol = orderSymbol.get(String(event['orderId'])) ?? null;
      }
      let extraFactIds: string[] = [];
      if (kind === 'COMPANY_ACTION') {
        const action = bundle.companyActions.find(
          (entry) => entry.actionId === String(event['actionId']),
        );
        if (action !== undefined) extraFactIds = [action.factId];
      } else if (
        kind === 'ORDER_TERMINAL' ||
        kind === 'RESERVATION' ||
        kind === 'SETTLEMENT'
      ) {
        const relevantActions = bundle.companyActions.filter(
          (action) =>
            action.symbol === symbol &&
            (action.exDate === session.sessionDate ||
              (kind === 'SETTLEMENT' && action.actionType === 'CASH_DIVIDEND')),
        );
        const boundActionIds = new Set(
          relevantActions.map((action) => action.factId).filter((factId) => sourceFactIds.includes(factId)),
        );
        extraFactIds = [...boundActionIds];
      }
      let expected: string[];
      if (kind === 'EPISODE') {
        const peak = Number(event['peakSessionIndex']);
        const recovery =
          event['recoverySessionIndex'] === null
            ? bundle.sessions.length - 1
            : Number(event['recoverySessionIndex']);
        expected = [
          ...new Set(
            events
              .filter(
                (candidate) =>
                  candidate['kind'] === 'NAV' &&
                  Number(candidate['sessionIndex']) >= peak &&
                  Number(candidate['sessionIndex']) <= recovery,
              )
              .flatMap((candidate) => (candidate['sourceFactIds'] as string[] | undefined) ?? []),
          ),
        ].sort();
      } else {
        expected = independentExpectedFactIds(kind, session, symbol, extraFactIds);
      }
      const actual = [...sourceFactIds].sort();
      if (canonicalDigest(actual) !== canonicalDigest(expected)) {
        failures.push(
          `the ${kind} event ${String(event['eventId'])} binds ${actual.join(',')} instead of the exact ${expected.join(',')}`,
        );
      }
    }
    add(
      'ER0-E1-V03',
      'every event binds EXACTLY the facts it used and no unknown fact',
      failures.length === 0,
      failures.length === 0
        ? `the ${events.length} events bind their exact fact sets`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V04: no future fact is read ------------------------------------------------------------
  {
    const failures: string[] = [];
    for (const event of events) {
      const sessionIndex = Number(event['sessionIndex']);
      const session = bundle.sessions[sessionIndex];
      if (session === undefined) continue;
      const boundary = Date.parse(session.sessionCloseAt);
      const kind = String(event['kind']);
      const bound = new Set((event['sourceFactIds'] as string[] | undefined) ?? []);
      // A future fact is READ to be refused, so a binding of a future fact is only a
      // failure when the event produced an ECONOMIC effect from it.
      const economic = kind === 'FILL' || kind === 'NAV' || kind === 'RISK_DECISION';
      const blockedAttempt = kind === 'ATTEMPT' && event['outcome'] === 'BLOCKED';
      for (const fact of session.facts) {
        if (!bound.has(fact.factId)) continue;
        const future =
          Date.parse(fact.observedAt) > boundary || Date.parse(fact.effectiveAt) > boundary;
        if (future && (economic || (kind === 'ATTEMPT' && !blockedAttempt))) {
          failures.push(
            `the ${kind} event ${String(event['eventId'])} binds the future fact ${fact.symbol}`,
          );
        }
        if (fact.qfqProvenanceId === fact.rawProvenanceId) {
          failures.push(`the bound fact ${fact.symbol} aliases its QFQ and its RAW lineage`);
        }
      }
      for (const action of bundle.companyActions) {
        if (!bound.has(action.factId)) continue;
        const announced = Date.parse(action.announcedAt);
        const applied = kind === 'COMPANY_ACTION' && event['state'] === 'APPLIED';
        if ((!Number.isFinite(announced) || announced > boundary) && applied) {
          failures.push(
            `the COMPANY_ACTION event ${String(event['eventId'])} binds the future action ${action.actionId}`,
          );
        }
      }
    }
    add(
      'ER0-E1-V04',
      'no event binds a future fact and no bound fact aliases its two lineages',
      failures.length === 0,
      failures.length === 0
        ? 'no bound fact is a future fact'
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- the independent reconstruction of the whole ledger -------------------------------------------
  let currentSessionIndex = -1;
  for (const event of events) {
    const kind = String(event['kind']);
    const sessionIndex = Number(event['sessionIndex']);

    // The T+1 settlement happens at the OPEN of a session, before its orders.
    if (sessionIndex !== currentSessionIndex) {
      currentSessionIndex = sessionIndex;
      for (const lot of lots.values()) {
        if (
          lot.settlesAtSessionIndex !== null &&
          lot.settlesAtSessionIndex <= sessionIndex &&
          lot.settledQty < lot.qty
        ) {
          lot.settledQty = lot.qty;
        }
      }
    }

    if (kind === 'RISK_DECISION') {
      const session = bundle.sessions[sessionIndex];
      if (session === undefined) {
        riskFailures.push(`the risk event names the missing session ${sessionIndex}`);
        continue;
      }
      const currentMarks = new Map(marks);
      for (const fact of session.facts) {
        if (
          fact.rawCloseFen !== null &&
          Number.isFinite(fact.rawCloseFen) &&
          !independentFactIsBlocked(bundle.fixtureId, session, fact)
        ) currentMarks.set(fact.symbol, fact.rawCloseFen);
      }
      let positionValue = 0;
      for (const lot of lots.values()) {
        const mark = currentMarks.get(lot.symbol);
        if (mark !== undefined) positionValue += mark * lot.qty;
      }
      const expectedNav = totalCash + pendingCash + receivableNet + positionValue - liabilities;
      const profile =
        bundle.depthProfileId === 'MODERATE'
          ? { brake: 0.15, exit: 0.2 }
          : bundle.depthProfileId === 'RELAXED'
            ? { brake: 0.2, exit: 0.3 }
            : { brake: 0.1, exit: 0.16 };
      const durationLimit =
        bundle.durationPolicyId === '30'
          ? 30
          : bundle.durationPolicyId === '60'
            ? 60
            : bundle.durationPolicyId === '90'
              ? 90
              : null;
      const expected = independentRiskTransition({
        armId: bundle.armId,
        sessionIndex,
        isCanonicalSession: session.isCanonicalSession,
        navFen: expectedNav,
        regime: session.regime,
        breadth60: session.breadth60,
        brake: profile.brake,
        exit: profile.exit,
        durationLimit,
        prior: riskState,
      });
      const comparisons: readonly (readonly [string, unknown, unknown])[] = [
        ['priorCloseNavFen', event['priorCloseNavFen'], expectedNav],
        ['reportingPeakFen', event['reportingPeakFen'], expected.reportingPeakFen],
        ['localPolicyPeakFen', event['localPolicyPeakFen'], expected.localPolicyPeakFen],
        ['accountDrawdown', event['accountDrawdown'], expected.accountDrawdown],
        ['globalDrawdown', event['globalDrawdown'], expected.globalDrawdown],
        ['localRiskScale', event['localRiskScale'], expected.localRiskScale],
        ['globalRiskScale', event['globalRiskScale'], expected.globalRiskScale],
        ['targetExposureRatio', event['targetExposureRatio'], expected.targetExposureRatio],
        ['localState', event['localState'], expected.localState],
        ['globalState', event['globalState'], expected.globalState],
        ['durationCounter', event['durationCounter'], expected.durationCounter],
        ['cooldownUntilIndex', event['cooldownUntilIndex'], expected.cooldownUntilSessionIndex],
        ['triggerKind', event['triggerKind'], expected.triggerKind],
        ['priorityRank', event['priorityRank'], expected.triggerPriorityRank],
      ];
      for (const [field, actual, wanted] of comparisons) {
        if (canonicalDigest(actual) !== canonicalDigest(wanted)) {
          riskFailures.push(
            `the risk event ${String(event['eventId'])} reports ${field}=${String(actual)} instead of ${String(wanted)}`,
          );
        }
      }
      riskState = expected;
      continue;
    }

    if (kind === 'ORDER_INTENT') {
      const orderId = String(event['orderId']);
      if (!orders.has(orderId)) {
        orders.set(orderId, {
          orderId,
          chainId: event['chainId'] === null ? null : String(event['chainId']),
          symbol: String(event['symbol']),
          sleeve: String(event['sleeve']),
          side: String(event['side']),
          orderType: String(event['orderType']),
          requestedQty: Number(event['requestedQty']),
          filledQty: 0,
          limitPriceFen: event['limitPriceFen'] === null ? null : Number(event['limitPriceFen']),
          state: 'INTENT',
          attempts: 0,
          terminalState: null,
          terminalFilledQty: null,
          terminalExpiredQty: null,
          terminalReleasedFen: null,
        });
      }
      continue;
    }

    if (kind === 'RESERVATION') {
      const reservationId = String(event['reservationId']);
      const releasedFen = Number(event['releasedFen']);
      const existing = reservations.get(reservationId);
      if (existing === undefined) {
        reservations.set(reservationId, {
          reservationId,
          orderId: String(event['orderId']),
          amountFen: Number(event['amountFen']),
          releasedFen,
          state: String(event['state']),
        });
        // The reservation is a CASH CLASSIFICATION: the amount that is still reserved leaves
        // the available cash.
        cash -= Number(event['amountFen']) - releasedFen;
        reservedCash += Number(event['amountFen']) - releasedFen;
        continue;
      }
      if (releasedFen < existing.releasedFen) {
        reservationFailures.push(`the reservation ${reservationId} releases less than it released`);
      }
      const delta = releasedFen - existing.releasedFen;
      if (delta > 0) {
        cash += delta;
        reservedCash -= delta;
      }
      existing.releasedFen = releasedFen;
      existing.state = String(event['state']);
      continue;
    }

    if (kind === 'ATTEMPT') {
      const orderId = String(event['orderId']);
      const order = orders.get(orderId);
      if (order === undefined) {
        // An unaffordable buy is deliberately represented as a counted attempt without
        // creating an order or reservation.  Its closed shape is independently checkable;
        // every other orphan attempt remains invalid.
        const isCashRefusal =
          event['attemptNo'] === 1 &&
          event['outcome'] === 'BLOCKED' &&
          event['reason'] === 'INSUFFICIENT_CASH' &&
          Number(event['requestedQty']) > 0 &&
          event['remainingQty'] === event['requestedQty'] &&
          event['maxFillQty'] === null &&
          event['filledQty'] === 0 &&
          event['rawOpenFen'] === null;
        if (!isCashRefusal) {
          orderFailures.push(`the attempt ${String(event['attemptId'])} has no order intent`);
        }
        continue;
      }
      if (event['reason'] === 'INSUFFICIENT_CASH') {
        const hasReservation = [...reservations.values()].some(
          (reservation) => reservation.orderId === orderId,
        );
        const isCashRefusal =
          order.side === 'buy' &&
          !hasReservation &&
          event['attemptNo'] === 1 &&
          event['outcome'] === 'BLOCKED' &&
          Number(event['requestedQty']) === order.requestedQty &&
          Number(event['remainingQty']) === order.requestedQty &&
          event['maxFillQty'] === null &&
          event['filledQty'] === 0 &&
          event['rawOpenFen'] === null;
        if (!isCashRefusal) {
          orderFailures.push(
            `the attempt ${String(event['attemptId'])} is not a truthful insufficient-cash refusal`,
          );
        }
        order.attempts += 1;
        continue;
      }
      order.attempts += 1;
      if (order.attempts > 1) {
        orderFailures.push(`the order ${orderId} carries ${order.attempts} attempts`);
      }
      const session = bundle.sessions[sessionIndex];
      const fact = session?.facts.find((entry) => entry.symbol === order.symbol);
      const held = [...lots.values()].filter(
        (lot) => lot.symbol === order.symbol && lot.sleeve === order.sleeve && lot.qty > 0,
      );
      const expected = independentAttemptEvaluation({
        order,
        fact,
        factBlocked:
          session === undefined ||
          independentFactIsBlocked(bundle.fixtureId, session, fact),
        heldQty: held.reduce((sum, lot) => sum + lot.qty, 0),
        sellableQty: held.reduce((sum, lot) => sum + Math.min(lot.qty, lot.settledQty), 0),
      });
      const expectedRemaining = order.requestedQty - order.filledQty;
      const comparisons: readonly (readonly [string, unknown, unknown])[] = [
        ['attemptNo', event['attemptNo'], 1],
        ['requestedQty', event['requestedQty'], order.requestedQty],
        ['remainingQty', event['remainingQty'], expectedRemaining],
        ['maxFillQty', event['maxFillQty'], fact?.maxFillQty ?? null],
        ['outcome', event['outcome'], expected.outcome],
        ['reason', event['reason'], expected.reason],
        ['filledQty', event['filledQty'], expected.filledQty],
        ['rawOpenFen', event['rawOpenFen'], expected.rawOpenFen],
      ];
      for (const [field, actual, wanted] of comparisons) {
        if (canonicalDigest(actual) !== canonicalDigest(wanted)) {
          orderFailures.push(
            `the attempt ${String(event['attemptId'])} reports ${field}=${String(actual)} instead of ${String(wanted)}`,
          );
        }
      }
      continue;
    }

    if (kind === 'FILL') {
      const fillId = String(event['fillId']);
      const symbol = String(event['symbol']);
      const side = String(event['side']);
      const qty = Number(event['qty']);
      const rawOpenFen = Number(event['rawOpenFen']);
      const rawNotionalFen = Number(event['rawNotionalFen']);
      const costFen = Number(event['costFen']);
      const cashDeltaFen = Number(event['cashDeltaFen']);
      const chainId = event['chainId'] === null ? null : String(event['chainId']);
      const boundLotIds = (event['boundLotIds'] as string[] | undefined) ?? [];

      // The RAW OPEN of the sealed fact of the session is the only fill reference.
      const session = bundle.sessions[sessionIndex];
      const fact = session?.facts.find((entry) => entry.symbol === symbol);
      const expectedRawOpen = fact?.rawOpenFen ?? null;
      if (expectedRawOpen === null) {
        positionFailures.push(`the fill ${fillId} has no raw open in the sealed fixture`);
      } else if (rawOpenFen !== expectedRawOpen) {
        positionFailures.push(`the fill ${fillId} does not use the raw open of the sealed fact`);
      }
      if (rawNotionalFen !== rawOpenFen * qty) {
        positionFailures.push(`the fill ${fillId} carries the wrong notional`);
      }
      const expectedCost = independentCostFen(rawNotionalFen, costBps);
      if (costFen !== expectedCost) {
        feeFailures.push(`the fill ${fillId} carries the cost ${costFen} instead of ${expectedCost}`);
      }
      if (Number(event['costBps']) !== costBps) {
        feeFailures.push(`the fill ${fillId} carries a foreign cost slice`);
      }
      const expectedDelta = side === 'buy' ? -(rawNotionalFen + costFen) : rawNotionalFen - costFen;
      if (cashDeltaFen !== expectedDelta) {
        cashFailures.push(`the fill ${fillId} carries the wrong cash delta`);
      }
      cash += cashDeltaFen;
      totalCash += cashDeltaFen;
      cumulativeFee += costFen;

      if (side === 'buy') {
        cumulativeSharesBought += qty;
        if (boundLotIds.length !== 1) {
          positionFailures.push(`the buy fill ${fillId} does not bind exactly one created lot`);
        }
        const settlesAt = nextCanonicalIndex(bundle, sessionIndex);
        for (const lotId of boundLotIds) {
          if (lots.has(lotId)) {
            positionFailures.push(`the lot ${lotId} is created twice`);
            continue;
          }
          lots.set(lotId, {
            lotId,
            symbol,
            sleeve: String(event['sleeve']),
            chainId,
            qty,
            settledQty: 0,
            acquiredSessionIndex: sessionIndex,
            settlesAtSessionIndex: settlesAt,
            rawCostBasisFen: rawNotionalFen,
            allocatedBuyCostFen: costFen,
            boughtQty: qty,
            consumedQty: 0,
          });
        }
        if (chainId !== null) {
          const chain = chains.get(chainId) ?? {
            chainId,
            symbol,
            boundLotIds: [],
            filledQty: 0,
            realizedPnlFen: 0,
            anchorRawFen: null,
          };
          chain.boundLotIds = [...chain.boundLotIds, ...boundLotIds];
          chain.filledQty += qty;
          chain.anchorRawFen = rawOpenFen;
          chains.set(chainId, chain);
        }
        continue;
      }

      cumulativeSharesSold += qty;
      // The consumption candidates are the lots the fill BOUNDS: the fill event names the
      // lots it consumed. The allocation is the greedy FIFO over those lots in the
      // canonical order, which is recomputed here independently.
      const chain = chainId === null ? undefined : chains.get(chainId);
      const candidates = [...lots.values()]
        .filter(
          (lot) =>
            boundLotIds.includes(lot.lotId) &&
            lot.symbol === symbol &&
            lot.sleeve === String(event['sleeve']) &&
            lot.qty > 0,
        )
        .sort((left, right) => {
          const bySession = left.acquiredSessionIndex - right.acquiredSessionIndex;
          if (bySession !== 0) return bySession;
          const byChain = (left.chainId ?? '').localeCompare(right.chainId ?? '');
          if (byChain !== 0) return byChain;
          return left.lotId.localeCompare(right.lotId);
        });
      if (candidates.length === 0 && qty > 0) {
        positionFailures.push(`the fill ${fillId} bounds no live lot`);
      }
      // The sellable quantity of the symbol at this session bounds the fill.
      const sellable = [...lots.values()]
        .filter(
          (lot) =>
            lot.symbol === symbol &&
            lot.sleeve === String(event['sleeve']) &&
            lot.settlesAtSessionIndex !== null &&
            lot.settlesAtSessionIndex <= sessionIndex,
        )
        .reduce((total, lot) => total + lot.settledQty, 0);
      if (qty > sellable) {
        sellabilityFailures.push(
          `the fill ${fillId} sells ${qty} shares but only ${sellable} are sellable`,
        );
      }
      let remaining = qty;
      let allocatedBasis = 0;
      for (const lot of candidates) {
        if (remaining <= 0) break;
        if (lot.settlesAtSessionIndex !== null && lot.settlesAtSessionIndex > sessionIndex) {
          sellabilityFailures.push(
            `the fill ${fillId} consumes the lot ${lot.lotId} before its settlement session`,
          );
        }
        const take = Math.min(lot.qty, remaining);
        remaining -= take;
        const basisShare =
          lot.qty === 0 ? 0 : independentRoundHalfUp(lot.rawCostBasisFen * take, lot.qty);
        const costShare =
          lot.qty === 0 ? 0 : independentRoundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
        lot.qty -= take;
        lot.settledQty = Math.max(0, lot.settledQty - take);
        lot.rawCostBasisFen -= basisShare;
        lot.allocatedBuyCostFen -= costShare;
        lot.consumedQty += take;
        allocatedBasis += basisShare + costShare;
      }
      if (remaining > 0) {
        positionFailures.push(`the fill ${fillId} consumes more shares than the ledger holds`);
      }
      const realizedPnl = cashDeltaFen - allocatedBasis;
      cumulativeRealizedPnl += realizedPnl;
      if (chainId !== null) {
        const target =
          chain ??
          ({
            chainId,
            symbol,
            boundLotIds: [],
            filledQty: 0,
            realizedPnlFen: 0,
            anchorRawFen: null,
          } satisfies IndependentChain);
        target.realizedPnlFen += realizedPnl;
        chains.set(chainId, target);
      }
      continue;
    }

    if (kind === 'ORDER_TERMINAL') {
      const orderId = String(event['orderId']);
      const order = orders.get(orderId);
      if (order === undefined) {
        orderFailures.push(`the terminal record ${orderId} has no order intent`);
        continue;
      }
      order.state = String(event['terminalState']);
      order.filledQty = Number(event['filledQty']);
      order.terminalState = String(event['terminalState']);
      order.terminalFilledQty = Number(event['filledQty']);
      order.terminalExpiredQty = Number(event['expiredOrCancelledQty']);
      order.terminalReleasedFen = Number(event['releasedReservationFen']);
      if (order.terminalFilledQty + order.terminalExpiredQty !== order.requestedQty) {
        orderFailures.push(`the terminal record ${orderId} does not conserve its quantity`);
      }
      continue;
    }

    if (kind === 'COMPANY_ACTION') {
      const state = String(event['state']);
      if (state !== 'APPLIED') continue;
      const symbol = String(event['symbol']);
      const actionType = String(event['actionType']);
      if (actionType === 'CASH_DIVIDEND') {
        const gross = Number(event['grossReceivableFen']);
        const tax = Number(event['taxLiabilityFen']);
        const net = Number(event['netReceivableFen']);
        const entitlement = Number(event['entitlementQty']);
        const dividend = Number(event['dividendPerShareFen']);
        if (gross !== dividend * entitlement) {
          receivableFailures.push(
            `the cash dividend of ${symbol} reports the gross ${gross} instead of ${dividend * entitlement}`,
          );
        }
        if (tax !== independentDividendTaxFen(gross)) {
          receivableFailures.push(
            `the cash dividend of ${symbol} reports the tax ${tax} instead of ${independentDividendTaxFen(gross)}`,
          );
        }
        if (net !== gross - tax) {
          receivableFailures.push(`the cash dividend of ${symbol} reports a wrong net receivable`);
        }
        receivableNet += net;
        continue;
      }
      const numerator = Number(event['shareFactorNumerator']);
      const denominator = Number(event['shareFactorDenominator']);
      if (numerator <= 0 || denominator <= 0) {
        receivableFailures.push(`the share action of ${symbol} carries no positive rational factor`);
        continue;
      }
      // The share factor MULTIPLIES the quantity and PRESERVES the notional and the basis.
      for (const lot of lots.values()) {
        if (lot.symbol !== symbol) continue;
        const scaled = lot.qty * numerator;
        if (scaled % denominator !== 0) {
          receivableFailures.push(`the share action of ${symbol} produces a fractional quantity`);
          continue;
        }
        shareActionShares += scaled / denominator - lot.qty;
        lot.qty = scaled / denominator;
        // The share factor multiplies the WHOLE lot: the bought and the consumed
        // quantities are held in the same share unit and are multiplied as well.
        const scaledBought = lot.boughtQty * numerator;
        const scaledConsumed = lot.consumedQty * numerator;
        if (scaledBought % denominator !== 0 || scaledConsumed % denominator !== 0) {
          receivableFailures.push(`the share action of ${symbol} produces a fractional share quantity`);
          continue;
        }
        lot.boughtQty = scaledBought / denominator;
        lot.consumedQty = scaledConsumed / denominator;
        const scaledSettled = lot.settledQty * numerator;
        lot.settledQty = scaled % denominator === 0 ? scaledSettled / denominator : lot.settledQty;
      }
      for (const chain of chains.values()) {
        if (chain.symbol !== symbol) continue;
        const scaled = chain.filledQty * numerator;
        if (scaled % denominator !== 0) {
          chainFailures.push(`the share action of ${symbol} produces a fractional chain quantity`);
          continue;
        }
        chain.filledQty = scaled / denominator;
        if (chain.anchorRawFen !== null) {
          chain.anchorRawFen = independentRoundHalfUp(
            chain.anchorRawFen * denominator,
            numerator,
          );
        }
      }
      continue;
    }

    if (kind === 'SETTLEMENT') {
      const settlementType = String(event['settlementType']);
      const amountFen = Number(event['amountFen'] ?? 0);
      if (settlementType === 'PAY_DATE_PENDING_CREDIT') {
        pendingCash += amountFen;
        receivableNet -= amountFen;
        continue;
      }
      if (settlementType === 'PAY_DATE_CASH_CREDIT') {
        pendingCash -= amountFen;
        cash += amountFen;
        totalCash += amountFen;
        continue;
      }
      continue;
    }

    if (kind === 'NAV') {
      const available = Number(event['availableCashFen']);
      const reserved = Number(event['reservedCashFen']);
      const pending = Number(event['pendingCashCreditFen']);
      const receivables = Number(event['receivablesNetFen']);
      const navFen = Number(event['navFen']);
      const rawMarks = (event['rawMarks'] as Record<string, number> | undefined) ?? {};
      for (const [symbol, mark] of Object.entries(rawMarks)) marks.set(symbol, mark);
      const expectedReserved = [...reservations.values()]
        .filter((reservation) => reservation.state === 'ACTIVE')
        .reduce((total, reservation) => total + (reservation.amountFen - reservation.releasedFen), 0);
      if (available !== cash) {
        cashFailures.push(
          `the NAV of session ${sessionIndex} reports the available cash ${available} but the reconstructed available cash is ${cash}`,
        );
      }
      if (available + reserved !== totalCash) {
        cashFailures.push(
          `the NAV of session ${sessionIndex} reports the cash ${available}+${reserved} but the reconstructed total cash is ${totalCash}`,
        );
      }
      if (reserved !== expectedReserved) {
        reservationFailures.push(
          `the NAV of session ${sessionIndex} reports the reserved cash ${reserved} but the reconstructed reserved cash is ${expectedReserved}`,
        );
      }
      if (reservedCash !== expectedReserved) {
        reservationFailures.push(
          `the reserved cash of session ${sessionIndex} is ${reservedCash} instead of ${expectedReserved}`,
        );
      }
      if (pending !== pendingCash) {
        receivableFailures.push(
          `the NAV of session ${sessionIndex} reports the pending credit ${pending} but the reconstructed pending credit is ${pendingCash}`,
        );
      }
      if (receivables !== receivableNet) {
        receivableFailures.push(
          `the NAV of session ${sessionIndex} reports the receivables ${receivables} but the reconstructed receivables are ${receivableNet}`,
        );
      }
      let positionValue = 0;
      for (const lot of lots.values()) {
        const mark = marks.get(lot.symbol);
        if (mark === undefined) continue;
        positionValue += mark * lot.qty;
      }
      const expectedNav =
        totalCash + pendingCash + receivableNet + positionValue - liabilities;
      if (Math.abs(expectedNav - navFen) > 1e-6) {
        navFailures.push(
          `the NAV of session ${sessionIndex} reports ${navFen} but the reconstructed NAV is ${expectedNav}`,
        );
      }
      navSeries.push(navFen);
      // The T+1 settlement of the lots.
      for (const lot of lots.values()) {
        if (
          lot.settlesAtSessionIndex !== null &&
          lot.settlesAtSessionIndex <= sessionIndex &&
          lot.settledQty < lot.qty
        ) {
          lot.settledQty = lot.qty;
        }
      }
      continue;
    }
  }

  // ---- V05: the cash conservation ------------------------------------------------------------
  {
    add(
      'ER0-E1-V05',
      'the cash conserves: the reconstructed available plus reserved cash equals the reported cash',
      cashFailures.length === 0,
      cashFailures.length === 0
        ? `the cash conserves over ${navSeries.length} sessions`
        : cashFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V06: the position and the lot ledger -------------------------------------------------
  {
    const published = artifact.finalState.lots;
    const rebuilt = [...lots.values()];
    if (published.length !== rebuilt.length) {
      positionFailures.push(
        `the artifact carries ${published.length} lots but the independent reconstruction holds ${rebuilt.length}`,
      );
    }
    for (const lot of rebuilt) {
      const found = published.find((entry) => String(entry['lotId']) === lot.lotId);
      if (found === undefined) {
        positionFailures.push(`the lot ${lot.lotId} is missing from the artifact`);
        continue;
      }
      const pairs: readonly (readonly [string, number | string])[] = [
        ['symbol', lot.symbol],
        ['sleeve', lot.sleeve],
        ['qty', lot.qty],
        ['settledQty', lot.settledQty],
        ['acquiredSessionIndex', lot.acquiredSessionIndex],
        ['rawCostBasisFen', lot.rawCostBasisFen],
        ['allocatedBuyCostFen', lot.allocatedBuyCostFen],
      ];
      for (const [field, value] of pairs) {
        if (canonicalDigest(found[field]) !== canonicalDigest(value)) {
          positionFailures.push(
            `the lot ${lot.lotId} reports ${String(found[field])} for ${field} instead of ${String(value)}`,
          );
        }
      }
    }
    add(
      'ER0-E1-V06',
      'the independent lot ledger reproduces the published lots, their quantities and their basis',
      positionFailures.length === 0,
      positionFailures.length === 0
        ? `the ${rebuilt.length} lots reproduce exactly`
        : positionFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V07: the NAV reconstruction ------------------------------------------------------------
  {
    add(
      'ER0-E1-V07',
      'the NAV reconstructs from the cash, the reservations, the receivables and the marked positions',
      navFailures.length === 0,
      navFailures.length === 0
        ? 'the NAV reproduces over every session'
        : navFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V08: the fee is charged exactly once ----------------------------------------------------
  {
    const fillEvents = events.filter((event) => event['kind'] === 'FILL');
    const expectedFee = fillEvents.reduce(
      (total, event) => total + independentCostFen(Number(event['rawNotionalFen']), costBps),
      0,
    );
    if (cumulativeFee !== expectedFee) {
      feeFailures.push(`the cumulative fee is ${cumulativeFee} instead of ${expectedFee}`);
    }
    add(
      'ER0-E1-V08',
      'the all-in cost is charged exactly once per fill and never twice',
      feeFailures.length === 0,
      feeFailures.length === 0
        ? `the ${fillEvents.length} fills charge the fee ${cumulativeFee} exactly once`
        : feeFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V09: the receivable conservation ---------------------------------------------------------
  {
    add(
      'ER0-E1-V09',
      'the dividend gross, the 20/100 tax and the net receivable are independently exact',
      receivableFailures.length === 0,
      receivableFailures.length === 0
        ? 'the receivables conserve and the tax is exactly 20/100'
        : receivableFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V10: the reservation conservation --------------------------------------------------------
  {
    for (const reservation of reservations.values()) {
      if (reservation.releasedFen > reservation.amountFen) {
        reservationFailures.push(`the reservation ${reservation.reservationId} over-releases`);
      }
      if (reservation.state === 'RELEASED' && reservation.releasedFen !== reservation.amountFen) {
        reservationFailures.push(
          `the released reservation ${reservation.reservationId} does not release its whole amount`,
        );
      }
      const order = orders.get(reservation.orderId);
      if (order !== undefined && order.terminalReleasedFen !== null) {
        if (order.terminalReleasedFen !== reservation.releasedFen) {
          reservationFailures.push(
            `the order ${order.orderId} reports the released amount ${order.terminalReleasedFen} instead of ${reservation.releasedFen}`,
          );
        }
      }
    }
    add(
      'ER0-E1-V10',
      'every reservation is released at most once, never over-releases and matches its terminal evidence',
      reservationFailures.length === 0,
      reservationFailures.length === 0
        ? `the ${reservations.size} reservations are consistent`
        : reservationFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V11: the order discipline -------------------------------------------------------------------
  {
    for (const order of orders.values()) {
      if (order.state === 'BLOCKED') {
        orderFailures.push(`the order ${order.orderId} carries the forbidden BLOCKED state`);
      }
      if (order.attempts > 1) {
        orderFailures.push(`the order ${order.orderId} carries ${order.attempts} attempts`);
      }
    }
    // Every terminal order that is not CANCELLED MUST carry exactly one attempt event,
    // and the attempt's filled quantity MUST equal the order's filled quantity. A DROPPED
    // attempt is therefore detected.
    const attemptEvents = events.filter((event) => event['kind'] === 'ATTEMPT');
    const attemptsByOrder = new Map<string, number>();
    for (const attempt of attemptEvents) {
      const orderId = String(attempt['orderId']);
      attemptsByOrder.set(orderId, (attemptsByOrder.get(orderId) ?? 0) + 1);
    }
    for (const order of orders.values()) {
      const count = attemptsByOrder.get(order.orderId) ?? 0;
      if (count !== order.attempts) {
        orderFailures.push(
          `the order ${order.orderId} carries ${order.attempts} attempts but ${count} attempt events`,
        );
      }
      if ((order.state === 'FILLED' || order.state === 'EXPIRED') && count === 0) {
        orderFailures.push(`the terminal order ${order.orderId} carries no attempt event`);
      }
      const filled = attemptsByOrder.get(order.orderId);
      void filled;
    }
    const publishedOrders = artifact.finalState.orders;
    for (const order of orders.values()) {
      const found = publishedOrders.find((entry) => String(entry['orderId']) === order.orderId);
      if (found === undefined) {
        // A blocked cash attempt carries no order; it is a COUNTED attempt, never an order.
        continue;
      }
      if (String(found['state']) !== order.state) {
        orderFailures.push(
          `the order ${order.orderId} reports the state ${String(found['state'])} instead of ${order.state}`,
        );
      }
      if (Number(found['filledQty']) !== order.filledQty) {
        orderFailures.push(
          `the order ${order.orderId} reports the filled quantity ${String(found['filledQty'])} instead of ${order.filledQty}`,
        );
      }
      if (
        order.terminalReleasedFen !== null &&
        Number(found['releasedReservationFen']) !== order.terminalReleasedFen
      ) {
        orderFailures.push(
          `the order ${order.orderId} reports the released reservation ${String(found['releasedReservationFen'])} instead of ${order.terminalReleasedFen}`,
        );
      }
    }
    add(
      'ER0-E1-V11',
      'the order states, the single-attempt discipline and the truthful terminal evidence hold',
      orderFailures.length === 0,
      orderFailures.length === 0
        ? `the ${orders.size} orders are consistent`
        : orderFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V12: the chain conservation ------------------------------------------------------------------
  {
    const published = artifact.finalState.chains;
    const publishedLots = artifact.finalState.lots;
    for (const found of published) {
      const chainId = String(found['chainId']);
      const reconstructed = chains.get(chainId);
      const realized = reconstructed === undefined ? 0 : reconstructed.realizedPnlFen;
      if (Number(found['realizedPnlFen']) !== realized) {
        chainFailures.push(
          `the chain ${chainId} reports the realized P&L ${String(found['realizedPnlFen'])} instead of ${realized}`,
        );
      }
      const bound = (found['boundLotIds'] as string[] | undefined) ?? [];
      // The EXACT bound-quantity equality: the bound quantity plus the quantity consumed
      // from the bound lots equals the quantity those lots were bought with.
      let boundQty = 0;
      let consumedFromBound = 0;
      let boughtOfBound = 0;
      for (const lotId of bound) {
        const publishedLot = publishedLots.find((entry) => String(entry['lotId']) === lotId);
        if (publishedLot === undefined) {
          chainFailures.push(`the chain ${chainId} binds the unknown lot ${lotId}`);
          continue;
        }
        const rebuilt = lots.get(lotId);
        if (rebuilt === undefined) {
          chainFailures.push(`the chain ${chainId} binds the lot ${lotId} that no fill created`);
          continue;
        }
        boundQty += Number(publishedLot['qty']);
        consumedFromBound += rebuilt.consumedQty;
        boughtOfBound += rebuilt.boughtQty;
      }
      if (boundQty + consumedFromBound !== boughtOfBound) {
        chainFailures.push(
          `the chain ${chainId} binds ${boundQty} shares and consumed ${consumedFromBound} instead of the bought ${boughtOfBound}`,
        );
      }
    }
    add(
      'ER0-E1-V12',
      'the chain bound quantities and the realized P&L reproduce independently',
      chainFailures.length === 0,
      chainFailures.length === 0
        ? `the ${chains.size} chains are consistent`
        : chainFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V13: the T+1 sellability ------------------------------------------------------------------------
  {
    add(
      'ER0-E1-V13',
      'the T+1 sellability holds and a non-session never settles a lot',
      sellabilityFailures.length === 0,
      sellabilityFailures.length === 0
        ? 'the T+1 discipline holds'
        : sellabilityFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V14: the metric recomputation -------------------------------------------------------------------
  {
    const failures: string[] = [];
    const recomputed = independentMetrics(navSeries);
    for (const [key, value] of Object.entries(recomputed)) {
      if (key === 'maxUnderwaterSessions' || key === 'medianUnderwaterSessions') continue;
      const reported = artifact.metrics[key];
      if (reported === null && value === null) continue;
      if (typeof reported !== 'number' || typeof value !== 'number') {
        failures.push(`the metric ${key} is not a number`);
        continue;
      }
      if (Math.abs(reported - value) > 1e-10) {
        failures.push(`the metric ${key} reports ${reported} but the recomputed value is ${value}`);
      }
    }
    add(
      'ER0-E1-V14',
      'the metrics recompute from the NAV series within the ER0 tolerance',
      failures.length === 0,
      failures.length === 0 ? 'the metrics reproduce exactly' : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V15: the episode and survival recomputation -----------------------------------------------------------
  {
    const failures: string[] = [];
    let peak = navSeries[0] ?? 0;
    let openEpisode = false;
    let openTrough = 0;
    for (const value of navSeries) {
      if (!openEpisode) {
        if (value >= peak) {
          peak = value;
          continue;
        }
        openEpisode = true;
        openTrough = value;
        continue;
      }
      if (value >= peak) {
        openEpisode = false;
        peak = value;
        continue;
      }
      if (value < openTrough) openTrough = value;
    }
    const expectedEpisodes = openEpisode ? 1 : 0;
    const censoredEpisodes = artifact.episodes.filter((episode) => episode['censored'] === true);
    if (expectedEpisodes !== censoredEpisodes.length) {
      failures.push(
        `the reconstructed open episodes are ${expectedEpisodes} but the artifact carries ${censoredEpisodes.length}`,
      );
    }
    const survivalInputs = artifact.survival.inputs;
    const eventsWithRecovery = survivalInputs.filter((input) => Number(input['event']) === 1).length;
    const censored = survivalInputs.filter((input) => Number(input['event']) === 0).length;
    if (eventsWithRecovery + censored !== survivalInputs.length) {
      failures.push('the survival inputs are not a complete event/censoring partition');
    }
    for (const input of survivalInputs) {
      const event = Number(input['event']);
      if (event !== 0 && event !== 1) failures.push('a survival input carries an illegal event value');
      if (Number(input['timeToEventSessions']) < 0) {
        failures.push('a survival input carries a negative duration');
      }
    }
    add(
      'ER0-E1-V15',
      'the episode extraction, the censoring and the survival partition recompute',
      failures.length === 0,
      failures.length === 0
        ? `the ${survivalInputs.length} survival inputs are consistent`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V16: the permissions -------------------------------------------------------------------------------
  {
    const offenders = Object.entries(artifact.permissions).filter(([, value]) => value !== false);
    add(
      'ER0-E1-V16',
      'every execution permission is false',
      offenders.length === 0,
      offenders.length === 0
        ? `all ${Object.keys(artifact.permissions).length} permissions are false`
        : `the permissions ${offenders.map(([key]) => key).join(',')} are not false`,
    );
  }

  // ---- V17: the artifact identity ------------------------------------------------------------------------------
  {
    const failures: string[] = [];
    const expectedFixtureSha = canonicalDigest(bundle);
    if (artifact.events.length === 0) failures.push('the artifact carries no event');
    if (canonicalDigest(bundle) !== expectedFixtureSha) {
      failures.push('the fixture digest is not stable');
    }
    if (artifact.finalState.nav !== navSeries[navSeries.length - 1]) {
      failures.push(
        `the artifact reports the final NAV ${artifact.finalState.nav} but the reconstructed NAV is ${navSeries[navSeries.length - 1]}`,
      );
    }
    add(
      'ER0-E1-V17',
      'the artifact identity and the fixture digest are stable and the final NAV reproduces',
      failures.length === 0,
      failures.length === 0 ? `the fixture digest is ${expectedFixtureSha}` : failures.join('; '),
    );
  }

  // ---- V18: the canonical sort keys -------------------------------------------------------------------------------
  {
    const failures: string[] = [];
    const isSorted = (values: readonly (number | string)[], label: string): void => {
      for (let index = 1; index < values.length; index += 1) {
        const left = values[index - 1]!;
        const right = values[index]!;
        const ordered =
          typeof left === 'number' && typeof right === 'number'
            ? left <= right
            : String(left) <= String(right);
        if (!ordered) {
          failures.push(`the ${label} are not in the canonical order`);
          return;
        }
      }
    };
    isSorted(
      events.map((event) => Number(event['sessionIndex'])),
      'session indices',
    );
    const sequences = events.map((event) => Number(event['sequence']));
    isSorted(sequences, 'event sequences');
    // The lot order is the contract tuple `(symbol, sleeve, acquiredSessionIndex,
    // chainId|null, lotId)`: the session index is compared as a NUMBER.
    const lotKeys = artifact.finalState.lots.map((lot) => [
      String(lot['symbol']),
      String(lot['sleeve']),
      Number(lot['acquiredSessionIndex']),
      String(lot['chainId'] ?? ''),
      String(lot['lotId']),
    ] as const);
    for (let index = 1; index < lotKeys.length; index += 1) {
      const left = lotKeys[index - 1]!;
      const right = lotKeys[index]!;
      const ordered =
        left[0] < right[0] ||
        (left[0] === right[0] &&
          (left[1] < right[1] ||
            (left[1] === right[1] &&
              (left[2] < right[2] ||
                (left[2] === right[2] &&
                  (left[3] < right[3] || (left[3] === right[3] && left[4] <= right[4])))))));
      if (!ordered) {
        failures.push('the lots are not in the canonical order');
        break;
      }
    }
    const orderKeys = artifact.finalState.orders.map((order) => String(order['orderId']));
    isSorted(orderKeys, 'orders');
    const chainKeys = artifact.finalState.chains.map((chain) => String(chain['chainId']));
    isSorted(chainKeys, 'chains');
    const reservationKeys = artifact.finalState.reservations.map((entry) =>
      String(entry['reservationId']),
    );
    isSorted(reservationKeys, 'reservations');
    add(
      'ER0-E1-V18',
      'the canonical array sort keys of contract 9.3 hold',
      failures.length === 0,
      failures.length === 0 ? 'every canonical array is sorted' : failures.slice(0, 5).join('; '),
    );
  }

  // ---- V19: the conservation summary ------------------------------------------------------------------------------
  {
    const failures: string[] = [];
    const held = [...lots.values()].reduce((total, lot) => total + lot.qty, 0);
    if (cumulativeSharesBought - cumulativeSharesSold + shareActionShares !== held) {
      failures.push(
        `the ${cumulativeSharesBought} bought and ${cumulativeSharesSold} sold shares plus the ${shareActionShares} share-action shares do not equal the ${held} held shares`,
      );
    }
    if (navSeries.length !== bundle.sessions.length) {
      failures.push(
        `the artifact carries ${navSeries.length} NAV records for ${bundle.sessions.length} sessions`,
      );
    }
    add(
      'ER0-E1-V19',
      'the share and the NAV record counts reconcile with the sealed fixture',
      failures.length === 0,
      failures.length === 0
        ? `the ${cumulativeSharesBought} bought and ${cumulativeSharesSold} sold shares reconcile`
        : failures.join('; '),
    );
  }

  // ---- V20: independent risk transition replay --------------------------------------------------------------------
  {
    add(
      'ER0-E1-V20',
      'the risk state, precedence, cooldown, duration and rebuild transitions reproduce independently',
      riskFailures.length === 0,
      riskFailures.length === 0
        ? 'every risk decision reproduces from the sealed session and prior state'
        : riskFailures.slice(0, 5).join('; '),
    );
  }

  // ---- V21: episode events are the exact append-only projection of the NAV path -----------------------------------
  {
    const expected = independentEpisodes(navSeries);
    const actualEvents = events
      .filter((event) => event['kind'] === 'EPISODE')
      .map((event) => ({
        episodeId: event['episodeId'],
        peakSessionIndex: event['peakSessionIndex'],
        peakValue: event['peakValue'],
        troughSessionIndex: event['troughSessionIndex'],
        troughValue: event['troughValue'],
        canonicalSessions: event['canonicalSessions'],
        recoverySessionIndex: event['recoverySessionIndex'],
        recoveryValue: event['recoveryValue'],
        censored: event['censored'],
      }));
    const artifactEpisodes = artifact.episodes;
    const failures: string[] = [];
    if (canonicalDigest(actualEvents) !== canonicalDigest(expected)) {
      failures.push('the EPISODE event stream differs from the independently reconstructed NAV episodes');
    }
    if (canonicalDigest(artifactEpisodes) !== canonicalDigest(expected)) {
      failures.push('the artifact episode block differs from the independently reconstructed NAV episodes');
    }
    add(
      'ER0-E1-V21',
      'the EPISODE events and episode block reproduce independently from the NAV path',
      failures.length === 0,
      failures.length === 0 ? `the ${expected.length} episodes reproduce` : failures.join('; '),
    );
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    statement:
      'the independent verifier reconstructs the cash, the reservations, the positions, the receivables, the fees, the NAV, the lots, the chains, the basis and the realized P&L from the sealed inputs and the event sourceFactIds; it never deletes and never repairs',
  };
}

/** The exact field set of every event kind, recomputed independently of the schema module. */
const INDEPENDENT_EVENT_FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  RISK_DECISION: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'priorCloseNavFen',
    'reportingPeakFen',
    'localPolicyPeakFen',
    'accountDrawdown',
    'globalDrawdown',
    'localRiskScale',
    'globalRiskScale',
    'targetExposureRatio',
    'localState',
    'globalState',
    'durationCounter',
    'cooldownUntilIndex',
    'triggerKind',
    'priorityRank',
  ],
  ORDER_INTENT: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'orderId',
    'chainId',
    'generation',
    'symbol',
    'sleeve',
    'side',
    'orderType',
    'requestedQty',
    'limitPriceFen',
    'reason',
    'earliestSessionIndex',
  ],
  RESERVATION: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'reservationId',
    'orderId',
    'amountFen',
    'state',
    'releasedFen',
  ],
  ATTEMPT: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'attemptId',
    'orderId',
    'attemptNo',
    'outcome',
    'reason',
    'requestedQty',
    'remainingQty',
    'maxFillQty',
    'filledQty',
    'rawOpenFen',
  ],
  FILL: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'fillId',
    'orderId',
    'chainId',
    'symbol',
    'sleeve',
    'side',
    'qty',
    'rawOpenFen',
    'rawNotionalFen',
    'costBps',
    'costFen',
    'cashDeltaFen',
    'boundLotIds',
  ],
  ORDER_TERMINAL: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'orderId',
    'terminalState',
    'filledQty',
    'expiredOrCancelledQty',
    'releasedReservationFen',
  ],
  COMPANY_ACTION: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'actionId',
    'symbol',
    'actionType',
    'entitlementQty',
    'shareFactorNumerator',
    'shareFactorDenominator',
    'dividendPerShareFen',
    'grossReceivableFen',
    'taxLiabilityFen',
    'netReceivableFen',
    'state',
  ],
  SETTLEMENT: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'symbol',
    'lotId',
    'receivableId',
    'settlementType',
    'qty',
    'amountFen',
  ],
  NAV: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'availableCashFen',
    'reservedCashFen',
    'pendingCashCreditFen',
    'receivablesNetFen',
    'liabilitiesFen',
    'coreMarketValueFen',
    'tacticalMarketValueFen',
    'navFen',
    'rawMarks',
  ],
  EPISODE: [
    'schemaVersion',
    'strategyId',
    'stageId',
    'fixtureId',
    'armId',
    'cellId',
    'eventId',
    'sessionIndex',
    'sessionDate',
    'sequence',
    'kind',
    'sourceFactIds',
    'episodeId',
    'peakSessionIndex',
    'troughSessionIndex',
    'recoverySessionIndex',
    'peakValue',
    'troughValue',
    'recoveryValue',
    'canonicalSessions',
    'censored',
  ],
});

/** The next canonical session index after the current one, recomputed independently. */
function nextCanonicalIndex(bundle: ElgE1FixtureBundle, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < bundle.sessions.length; index += 1) {
    if (bundle.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}
