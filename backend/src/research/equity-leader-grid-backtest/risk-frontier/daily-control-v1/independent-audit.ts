/**
 * Daily control V1 — the independent audit.
 *
 * This module rebuilds the whole daily control path from the bound facts and compares it
 * with what the producer persisted. It never calls a producer decision function and never
 * calls a producer state-transition function, and it never believes a report boolean:
 * every claim is recomputed from the input prices, the input volumes, the declared rules
 * and the independently rebuilt previous-day intents.
 *
 * The audit runs its own SHADOW ENGINE: it recomputes the signal facts, the held-aware
 * selection, the per-holding risk, the exposure, the complete target, the intent list,
 * the next-open execution (the competition order, the tradability checks, the price-limit
 * rule, the T+1 settlement, the funds and the reservations), the cash, the lots, the
 * dividend lifecycle, the NAV, the final state and the profit closure. Only then does it
 * compare the result with the persisted package.
 *
 * R1 deltas against the C0 file (closed findings of 924):
 *   F01 — the audit now derives the EXPECTED attempt and fill of every order from the
 *          bound facts and from its own rebuilt intents, and compares the exact sets. The
 *          C0 audit compared two self reported fields of the fill and read the report's
 *          reservation balance back.
 *   F02 — the profit tiers are restored from the independently rebuilt intent and the
 *          actual SELL fill, never from the self reported attempt reason.
 *   F03 — the expected arms, sessions, decisions, ranks, groups, targets, positions and
 *          exposures are derived from the frozen configuration and the window, so an
 *          empty arm set, a missing day, a deleted row or a self consistent risk field
 *          cannot pass vacuously.
 *   F07 — the dividend lifecycle is rebuilt with the record-date entitlement as a
 *          snapshot (never an asset) and the receivable, pending and cash transitions at
 *          their own sessions.
 *   F08 — the complete final state, the profit closure and the underwater episodes are
 *          rebuilt and compared with the persisted package.
 */

import {
  Arc1OriginalConfig,
  CorporateAction,
  DailyDataset,
  DailyControlFailure,
  StStatus,
  halfUpDivide,
  dividendTaxFen,
  parseRationalAmount,
  resolveApplicableLimit,
  resolveLimitFor,
} from './contracts.js';

export interface AuditFinding {
  readonly severity: 'MISMATCH' | 'FAIL';
  readonly code: string;
  readonly armId: string;
  readonly sessionIndex: number | null;
  readonly symbol: string | null;
  readonly expected: string;
  readonly actual: string;
  readonly detail: string;
}

export interface AuditResult {
  readonly ok: boolean;
  readonly checks: number;
  readonly findings: readonly AuditFinding[];
  readonly recomputed: {
    readonly arms: readonly {
      readonly armId: string;
      readonly finalEquityFen: number;
      readonly fillCount: number;
      readonly totalFeesFen: number;
      readonly dividendGrossFen: number;
      readonly dividendTaxFen: number;
      readonly dividendNetFen: number;
      readonly maxDrawdownPercent: number;
      readonly openOrderCount: number;
      readonly reservedFenAtEnd: number;
      readonly closureResidualFen: number;
      readonly underwaterEpisodeCount: number;
    }[];
    readonly decisionCount: number;
    readonly sessionCount: number;
  };
}

export interface PersistedRiskRow {
  readonly symbol: string;
  readonly quantity: number;
  readonly signalCost: number;
  readonly signalPeak: number;
  readonly priorQfqClose: number;
  readonly gain: number;
  readonly trailingDrawdown: number;
  readonly riskReason: string | null;
  readonly tier20Filled: boolean;
  readonly tier35Filled: boolean;
  readonly triggeredTierCount: number;
  readonly profitScale: number;
}

export interface PersistedTargetRow {
  readonly symbol: string;
  readonly groupId: string;
  readonly selected: boolean;
  readonly baseWeight: number;
  readonly profitScale: number;
  readonly weight: number;
  readonly currentQty: number;
  readonly targetQty: number;
  readonly deltaQty: number;
  readonly priorQfqClose: number | null;
  readonly priorRawCloseFen: number | null;
  readonly riskReason: string | null;
  readonly bandFen: number;
  readonly bandBreached: boolean;
}

export interface PersistedIntent {
  readonly orderId: string;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQty: number;
  readonly reasonCode: string;
  readonly estimatedCostFen: number;
}

export interface PersistedSignal {
  readonly decisionDate: string;
  readonly observedUniverseCount: number;
  readonly unavailableSymbolCount: number;
  readonly breadth20: number;
  readonly breadth60: number;
  readonly regime: string;
  readonly selectedGroupIds: readonly string[];
  readonly selectedSymbols: readonly string[];
  readonly groupRanks: readonly { groupId: string; score: number; eligible: boolean }[];
  readonly stockRanks: readonly {
    symbol: string; groupId: string; score: number; baseScore: number; overheatAdjustment: number;
    eligible: boolean; above20: boolean; above60: boolean; priorClose: number; ma20: number; ma60: number;
    r20: number; r60: number; r120: number; volumeRatio: number; volatility: number;
  }[];
}

export interface PersistedExposure {
  readonly marketBudget: number;
  readonly globalRiskScale: number;
  readonly localRiskScale: number;
  readonly targetExposure: number;
  readonly recovering: boolean;
  readonly recoveryCounter: number;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly globalDrawdown: number;
  readonly accountDrawdown: number;
  readonly cooldownUntilIndex: number;
  readonly inCooldown: boolean;
  readonly fundedGroupCount: number;
  readonly countsByGroup: Readonly<Record<string, number>>;
}

export interface PersistedDecision {
  readonly armId: string;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly decisionDate: string;
  readonly executionDate: string;
  readonly signalAvailable: boolean;
  readonly signalReason: string | null;
  readonly signal: PersistedSignal | null;
  readonly heldSymbols: readonly string[];
  readonly riskRows: readonly PersistedRiskRow[];
  readonly targets: readonly PersistedTargetRow[];
  readonly intents: readonly PersistedIntent[];
  readonly exposure: PersistedExposure;
}

export interface PersistedAttempt {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQty: number;
  readonly outcome: string;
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
  readonly stStatus: string;
}

export interface PersistedFill {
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
  readonly strategyReasonCode: string;
  readonly date: string;
  readonly sessionIndex: number;
}

export interface PersistedPosition {
  readonly symbol: string;
  readonly quantity: number;
  readonly settledQty: number;
  readonly closeFen: number | null;
  readonly marketValueFen: number;
  readonly stale: boolean;
}

export interface PersistedSession {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly windowIndex: number;
  readonly date: string;
  readonly attempts: readonly PersistedAttempt[];
  readonly fills: readonly PersistedFill[];
  readonly dividendEvents: readonly {
    readonly actionId: string; readonly symbol: string; readonly event: string;
    readonly entitledQty: number; readonly grossFen: number; readonly taxFen: number; readonly netFen: number;
  }[];
  readonly positions: readonly PersistedPosition[];
  readonly marketValueFen: number;
  readonly cashFen: number;
  readonly dividendAssetsFen: number;
  readonly equityFen: number;
  readonly navFen: number;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly reservedFenAtClose: number;
}

export interface PersistedFinalState {
  readonly armId: string;
  readonly cashFen: number;
  readonly holdings: readonly {
    readonly symbol: string; readonly quantity: number; readonly settledQty: number;
    readonly rawAvgCostFen: number; readonly signalCost: number; readonly firstEntryDate: string;
    readonly lastBuyDate: string | null; readonly tier20Filled: boolean; readonly tier35Filled: boolean;
    readonly signalPeak: number;
  }[];
  readonly dividends: readonly {
    readonly actionId: string; readonly symbol: string; readonly entitledQty: number;
    readonly grossFen: number; readonly taxFen: number; readonly netFen: number;
    readonly recordDate: string; readonly exDate: string; readonly payDate: string;
    readonly paySessionDate: string | null; readonly state: string;
  }[];
  readonly reservations: readonly {
    readonly orderId: string; readonly symbol: string; readonly requestedQty: number;
    readonly reservedFen: number; readonly createdAtSessionIndex: number;
  }[];
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly recoveryCounter: number;
  readonly cooldownUntilIndex: number;
  readonly sessionIndex: number;
}

export interface PersistedUnderwaterEpisode {
  readonly startDate: string;
  readonly troughDate: string;
  readonly endDate: string | null;
  readonly depthPercent: number;
  readonly censored: boolean;
}

export interface PersistedArm {
  readonly armId: string;
  readonly sessions: readonly PersistedSession[];
  readonly decisions: readonly PersistedDecision[];
  readonly finalState: PersistedFinalState | null;
  readonly report: {
    readonly armId: string;
    readonly rejectedOrderCount: number;
    readonly partialOrderCount: number;
    readonly pendingDividendCount: number;
    readonly receivableDividendCount: number;
    readonly initialCashFen: number;
    readonly finalEquityFen: number;
    readonly totalReturnPercent: number;
    readonly equityCurve: readonly { readonly date: string; readonly equityFen: number }[];
    readonly maxDrawdownPercent: number;
    readonly underwaterEpisodes: readonly PersistedUnderwaterEpisode[];
    readonly observationWindow: {
      readonly firstDate: string; readonly lastDate: string; readonly sessionCount: number; readonly censored: boolean;
    };
    readonly fillCount: number;
    readonly orderCount: number;
    readonly totalFeesFen: number;
    readonly realizedPnlFen: number;
    readonly dividendGrossFen: number;
    readonly dividendTaxFen: number;
    readonly dividendNetFen: number;
    readonly turnoverFen: number;
    readonly reservedFenAtEnd: number;
    readonly openOrderCount: number;
    readonly profitClosure: {
      readonly initialCashFen: number;
      readonly finalEquityFen: number;
      readonly realizedPnlFen: number;
      readonly unrealizedPnlFen: number;
      readonly totalFeesFen: number;
      readonly dividendGrossFen: number;
      readonly dividendTaxFen: number;
      readonly dividendRecognizedNetFen: number;
      readonly closureResidualFen: number;
    };
  };
}

export interface AuditInput {
  readonly dataset: DailyDataset;
  readonly arms: readonly PersistedArm[];
  /**
   * The frozen arm identities: the audit expects exactly these arms (finding F03).
   * When it is omitted the audit expects the arms of the supplied configurations.
   */
  readonly expectedArmIds?: readonly string[];
}

const TOLERANCE = 1e-9;
const INITIAL_CASH_FEN = 10_000_000;

function closeEnough(left: number, right: number): boolean {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return left === right;
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= TOLERANCE * scale;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function sampleStd(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((acc, value) => acc + (value - m) ** 2, 0) / (values.length - 1));
}

function maOf(values: readonly (number | null)[], end: number, length: number): number | null {
  if (end - length < 0) return null;
  const window: number[] = [];
  for (let index = end - length; index < end; index += 1) {
    const value = values[index];
    if (value === null || value === undefined || !Number.isFinite(value)) return null;
    window.push(value);
  }
  return window.length === length ? mean(window) : null;
}

function retOf(values: readonly (number | null)[], index: number, length: number): number | null {
  const prior = index - length;
  if (prior < 0) return null;
  const a = values[prior];
  const b = values[index];
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return null;
  return b / a - 1;
}

interface TechnicalFact {
  readonly symbol: string;
  readonly groupId: string;
  readonly priorClose: number;
  readonly ma20: number;
  readonly ma60: number;
  readonly ma20Lag5: number;
  readonly r20: number;
  readonly r60: number;
  readonly r120: number;
  readonly volumeRatio: number;
  readonly volatility: number;
  readonly baseScore: number;
  readonly overheatAdjustment: number;
  readonly score: number;
  readonly eligible: boolean;
  readonly above20: boolean;
  readonly above60: boolean;
}

interface BenchmarkFact {
  readonly priorClose: number;
  readonly ma20: number;
  readonly ma60: number;
  readonly ma120: number;
  readonly ma20Lag5: number;
  readonly ma60Lag5: number;
  readonly r20: number;
  readonly r60: number;
  readonly r120: number;
}

/** The independent recomputation of one decision session. */
export function recomputeSignalFacts(
  dataset: DailyDataset,
  config: Arc1OriginalConfig,
  decisionIndex: number,
): { benchmark: BenchmarkFact; facts: TechnicalFact[]; breadth20: number; breadth60: number; regime: string; groupRanks: { groupId: string; score: number; eligible: boolean }[]; stockRanks: TechnicalFact[] } {
  const benchmark = dataset.benchmarkClose;
  const bPriorClose = benchmark[decisionIndex];
  const bMA20 = maOf(benchmark, decisionIndex + 1, 20) as number;
  const bMA60 = maOf(benchmark, decisionIndex + 1, 60) as number;
  const bMA120 = maOf(benchmark, decisionIndex + 1, 120) as number;
  const bMA20Lag5 = maOf(benchmark, decisionIndex - 4, 20) as number;
  const bMA60Lag5 = maOf(benchmark, decisionIndex - 4, 60) as number;
  const bR20 = retOf(benchmark, decisionIndex, 20) as number;
  const bR60 = retOf(benchmark, decisionIndex, 60) as number;
  const bR120 = retOf(benchmark, decisionIndex, 120) as number;
  const benchmarkFact: BenchmarkFact = {
    priorClose: bPriorClose, ma20: bMA20, ma60: bMA60, ma120: bMA120,
    ma20Lag5: bMA20Lag5, ma60Lag5: bMA60Lag5, r20: bR20, r60: bR60, r120: bR120,
  };
  const facts: TechnicalFact[] = [];
  for (const symbol of dataset.symbols) {
    const closes = dataset.qfqClose.get(symbol) ?? [];
    const volumes = dataset.volume.get(symbol) ?? [];
    const priorClose = closes[decisionIndex];
    const ma20 = maOf(closes, decisionIndex + 1, 20);
    const ma60 = maOf(closes, decisionIndex + 1, 60);
    const ma20Lag5 = maOf(closes, decisionIndex - 4, 20);
    const r20 = retOf(closes, decisionIndex, 20);
    const r60 = retOf(closes, decisionIndex, 60);
    const r120 = retOf(closes, decisionIndex, 120);
    const vol20 = maOf(volumes, decisionIndex + 1, 20);
    const vol60 = maOf(volumes, decisionIndex + 1, 60);
    const close40: number[] = [];
    for (let index = decisionIndex - 39; index <= decisionIndex; index += 1) {
      const value = closes[index];
      if (value === null || value === undefined || !Number.isFinite(value)) { close40.length = 0; break; }
      close40.push(value);
    }
    if (priorClose === null || priorClose === undefined || !Number.isFinite(priorClose)) continue;
    if (ma20 === null || ma60 === null || ma20Lag5 === null || r20 === null || r60 === null || r120 === null) continue;
    if (vol20 === null || vol60 === null || close40.length !== 40) continue;
    const dailyReturns = close40.slice(1).map((value, index) => value / close40[index] - 1);
    const volatility = sampleStd(dailyReturns);
    const volumeRatio = vol60 ? vol20 / vol60 : 1;
    const baseScore = (r20 - bR20) * 0.20 + (r60 - bR60) * 0.50 + (r120 - bR120) * 0.30
      + Math.min(0.01, Math.max(-0.006, (volumeRatio - 1) * 0.006))
      - volatility * 0.10;
    const overheatAdjustment = -(config.stockOverheatPenalty ?? 0) * Math.max(0, priorClose / ma20 - 1);
    facts.push({
      symbol,
      groupId: dataset.groupOf.get(symbol) as string,
      priorClose, ma20, ma60, ma20Lag5, r20, r60, r120, volumeRatio, volatility,
      baseScore, overheatAdjustment, score: baseScore + overheatAdjustment,
      eligible: priorClose > ma60 && ma20 >= ma20Lag5 && r60 > 0.05 && r120 > -0.05,
      above20: priorClose > ma20,
      above60: priorClose > ma60,
    });
  }
  const observed = facts.length;
  const breadth20 = facts.filter((fact) => fact.above20).length / observed;
  const breadth60 = facts.filter((fact) => fact.above60).length / observed;
  let regime = 'riskOff';
  if (breadth60 >= 0.62 && breadth20 >= 0.58 && bPriorClose > bMA20 && bMA20 >= bMA20Lag5) regime = 'strong';
  else if (breadth60 >= 0.52 || (bPriorClose > bMA120 && bMA60 >= bMA60Lag5 && breadth60 >= 0.45)) regime = 'riskOn';
  else if ((breadth60 >= 0.42 && breadth20 >= 0.48) || (bPriorClose > bMA60 && bMA20 >= bMA20Lag5)) regime = 'recovery';

  const groupRanks = dataset.groupIds.map((groupId) => {
    const values = dataset.groupSeries.get(groupId) ?? [];
    const r20 = retOf(values, decisionIndex, 20) as number;
    const r60 = retOf(values, decisionIndex, 60) as number;
    const r120 = retOf(values, decisionIndex, 120) as number;
    const ma20 = maOf(values, decisionIndex + 1, 20) as number;
    const ma20Lag5 = maOf(values, decisionIndex - 4, 20) as number;
    const ma60 = maOf(values, decisionIndex + 1, 60) as number;
    return {
      groupId,
      score: (r20 - bR20) * 0.20 + (r60 - bR60) * 0.50 + (r120 - bR120) * 0.30,
      eligible: values[decisionIndex] > ma60 && ma20 >= ma20Lag5 && r60 > 0.03 && r120 > -0.03,
    };
  }).sort((left, right) => right.score - left.score || left.groupId.localeCompare(right.groupId));

  const stockRanks = [...facts].sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
  return { benchmark: benchmarkFact, facts, breadth20, breadth60, regime, groupRanks, stockRanks };
}

/** The independent held-aware selection of one decision session. */
export function recomputeSelection(
  config: Arc1OriginalConfig,
  groupRanks: readonly { groupId: string; score: number; eligible: boolean }[],
  stockRanks: readonly TechnicalFact[],
  heldSymbols: ReadonlySet<string>,
): { selectedGroupIds: string[]; selectedSymbols: string[] } {
  const selectedGroupIds = groupRanks.filter((row) => row.eligible).slice(0, config.topGroups).map((row) => row.groupId);
  const selectedSymbols: string[] = [];
  for (const groupId of selectedGroupIds) {
    const ordered = stockRanks.filter((row) => row.groupId === groupId
      && (config.holdTrend !== false && heldSymbols.has(row.symbol) ? row.above60 : row.eligible));
    const retained = ordered.slice(0, config.stocksPerGroup + 2)
      .filter((row) => heldSymbols.has(row.symbol)).slice(0, config.stocksPerGroup);
    const retainedSymbols = new Set(retained.map((row) => row.symbol));
    const picked = [
      ...retained,
      ...ordered.filter((row) => !retainedSymbols.has(row.symbol)).slice(0, config.stocksPerGroup - retained.length),
    ].map((row) => row.symbol);
    for (const symbol of picked) if (!selectedSymbols.includes(symbol)) selectedSymbols.push(symbol);
  }
  return { selectedGroupIds, selectedSymbols };
}

// ---------------------------------------------------------------------------
// The shadow engine
// ---------------------------------------------------------------------------

interface ShadowHolding {
  quantity: number;
  settledQty: number;
  rawAvgCostFen: number;
  signalCost: number;
  firstEntryDate: string;
  lastBuyDate: string | null;
  tier20Filled: boolean;
  tier35Filled: boolean;
  signalPeak: number;
}

interface ShadowDividend {
  actionId: string;
  symbol: string;
  entitledQty: number;
  grossFen: number;
  taxFen: number;
  netFen: number;
  state: string;
  recordDate: string;
  exDate: string;
  payDate: string;
  paySessionDate: string | null;
}

interface ShadowReservation {
  orderId: string;
  symbol: string;
  requestedQty: number;
  reservedFen: number;
  createdAtSessionIndex: number;
}

interface ShadowIntent {
  orderId: string;
  decisionSessionIndex: number;
  executionSessionIndex: number;
  symbol: string;
  side: 'buy' | 'sell';
  requestedQty: number;
  reasonCode: string;
}

interface ShadowAttempt {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  requestedQty: number;
  outcome: string;
  reasonCode: string;
  strategyReasonCode: string;
  referenceOpenFen: number | null;
  prevCloseFen: number | null;
  fillPriceFen: number | null;
  filledQty: number;
  feeFen: number;
  cashDeltaFen: number;
  reservedFen: number;
  limitRuleId: string | null;
  limitBandBps: number | null;
  stStatus: string;
}

interface ShadowFill {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  referenceOpenFen: number;
  fillPriceFen: number;
  notionalFen: number;
  feeFen: number;
  cashDeltaFen: number;
  realizedPnlFen: number;
  strategyReasonCode: string;
  date: string;
  sessionIndex: number;
}

interface ShadowPosition {
  symbol: string;
  quantity: number;
  settledQty: number;
  closeFen: number | null;
  marketValueFen: number;
  stale: boolean;
}

interface ShadowRiskRow {
  symbol: string; quantity: number; signalCost: number; signalPeak: number; priorQfqClose: number;
  gain: number; trailingDrawdown: number; riskReason: string | null; tier20Filled: boolean;
  tier35Filled: boolean; triggeredTierCount: number; profitScale: number;
}

interface ShadowTargetRow {
  symbol: string; groupId: string; selected: boolean; baseWeight: number; profitScale: number;
  weight: number; currentQty: number; targetQty: number; deltaQty: number; priorQfqClose: number | null;
  priorRawCloseFen: number | null; riskReason: string | null; bandFen: number; bandBreached: boolean;
}

interface ShadowSession {
  sessionIndex: number;
  windowIndex: number;
  date: string;
  attempts: ShadowAttempt[];
  fills: ShadowFill[];
  dividendEvents: { actionId: string; symbol: string; event: string; entitledQty: number; grossFen: number; taxFen: number; netFen: number }[];
  positions: ShadowPosition[];
  marketValueFen: number;
  cashFen: number;
  dividendAssetsFen: number;
  equityFen: number;
  reportingPeakFen: number;
  localPeakFen: number;
  reservedFenAtClose: number;
  decision: {
    decisionSessionIndex: number;
    executionSessionIndex: number;
    breadth20: number;
    breadth60: number;
    regime: string;
    observedUniverseCount: number;
    selectedGroupIds: string[];
    selectedSymbols: string[];
    groupRanks: { groupId: string; score: number; eligible: boolean }[];
    stockRanks: TechnicalFact[];
    heldSymbols: string[];
    riskRows: ShadowRiskRow[];
    targets: ShadowTargetRow[];
    intents: ShadowIntent[];
    exposure: {
      marketBudget: number; globalRiskScale: number; localRiskScale: number; targetExposure: number;
      recovering: boolean; recoveryCounter: number; reportingPeakFen: number; localPeakFen: number;
      globalDrawdown: number; accountDrawdown: number; cooldownUntilIndex: number; inCooldown: boolean;
      fundedGroupCount: number; countsByGroup: Record<string, number>;
    };
  } | null;
}

function feeOf(referenceFen: number, quantity: number): number {
  return Number(halfUpDivide(BigInt(referenceFen) * BigInt(quantity) * 5n, 10000n));
}

function buyCostFen(referenceFen: number, quantity: number): number {
  return referenceFen * quantity + feeOf(referenceFen, quantity);
}

function sellProceedsFen(referenceFen: number, quantity: number): number {
  return referenceFen * quantity - feeOf(referenceFen, quantity);
}

function paySessionOf(dataset: DailyDataset, action: CorporateAction): string | null {
  for (const session of dataset.calendar) {
    if (session >= action.payDate) return session;
  }
  return null;
}

function normalizeBuyQty(quantity: number): number {
  return quantity < 100 ? 0 : Math.floor(quantity / 100) * 100;
}

function normalizeSellQty(quantity: number, held: number): number {
  if (quantity <= 0) return 0;
  if (quantity >= held) return held;
  if (quantity < 100) return 0;
  const whole = Math.floor(quantity / 100) * 100;
  if (whole >= 100) return whole;
  return held <= 100 ? held : 0;
}

/** The exact band gate of the audit: an integer cross multiplication, never a rounding. */
function bandBreached(deltaQty: number, rawCloseFen: number, equityFen: number): boolean {
  const left = BigInt(Math.abs(deltaQty)) * BigInt(rawCloseFen) * 10000n;
  const right = BigInt(equityFen) * 600n;
  return left >= right;
}

function bandFenOf(equityFen: number): number {
  return Number(halfUpDivide(BigInt(equityFen) * 600n, 10000n));
}

interface ShadowOptions {
  readonly dataset: DailyDataset;
  readonly config: Arc1OriginalConfig;
  readonly decisionIndices: readonly number[];
}

interface ShadowResult {
  readonly sessions: ShadowSession[];
  readonly finalCashFen: number;
  readonly finalHoldings: Map<string, ShadowHolding>;
  readonly finalDividends: Map<string, ShadowDividend>;
  readonly finalReservations: Map<string, ShadowReservation>;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly recoveryCounter: number;
  readonly cooldownUntilIndex: number;
  readonly totalFeesFen: number;
  readonly realizedPnlFen: number;
  readonly turnoverFen: number;
  readonly dividendGrossFen: number;
  readonly dividendTaxFen: number;
  readonly dividendRecognizedNetFen: number;
  readonly equityCurve: { date: string; equityFen: number }[];
}

/**
 * The independent shadow run of one arm.
 *
 * It recomputes everything from the bound facts: the signal, the selection, the risk, the
 * exposure, the targets, the intents, the next-open execution, the cash, the lots, the
 * dividend lifecycle and the NAV.
 */
export function shadowRun(options: ShadowOptions): ShadowResult {
  const { dataset, config, decisionIndices } = options;
  const holdings = new Map<string, ShadowHolding>();
  const dividends = new Map<string, ShadowDividend>();
  const reservations = new Map<string, ShadowReservation>();
  const rationalAmounts = new Map<string, ReturnType<typeof parseRationalAmount>>();
  for (const action of dataset.corporateActions) rationalAmounts.set(action.actionId, parseRationalAmount(action.grossPerShareCny));
  const window = [...new Set([...decisionIndices, ...decisionIndices.map((index) => index + 1)])].sort((a, b) => a - b);
  const windowIndexOf = new Map<number, number>();
  window.forEach((sessionIndex, position) => windowIndexOf.set(sessionIndex, position));
  const decisionSet = new Set(decisionIndices);
  const lastObservedClose = new Map<string, number>();
  const sessions: ShadowSession[] = [];
  const equityCurve: { date: string; equityFen: number }[] = [];
  let cash = INITIAL_CASH_FEN;
  let reportingPeak = INITIAL_CASH_FEN;
  let localPeak = INITIAL_CASH_FEN;
  let recoveryCounter = 0;
  let cooldownUntilIndex = -1;
  let totalFeesFen = 0;
  let realizedPnlFen = 0;
  let turnoverFen = 0;
  let dividendGrossFen = 0;
  let dividendTaxTotalFen = 0;
  let dividendRecognizedNetFen = 0;
  const dueIntents = new Map<number, ShadowIntent[]>();

  for (const sessionIndex of window) {
    const date = dataset.calendar[sessionIndex];
    const windowIndex = windowIndexOf.get(sessionIndex) as number;

    // ---- open phase: the T+1 settlement ----
    for (const holding of holdings.values()) {
      if (holding.settledQty < holding.quantity && holding.lastBuyDate !== null && holding.lastBuyDate < date) {
        holding.settledQty = holding.quantity;
      }
    }
    // ---- open phase: the dividend lifecycle ----
    const dividendEvents: ShadowSession['dividendEvents'] = [];
    for (const dividend of [...dividends.values()].sort((a, b) => a.actionId.localeCompare(b.actionId))) {
      if (dividend.state === 'PENDING') {
        dividend.state = 'AVAILABLE';
        cash += dividend.netFen;
        dividendEvents.push({ actionId: dividend.actionId, symbol: dividend.symbol, event: 'AVAILABLE', entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen });
        continue;
      }
      if (dividend.state === 'ENTITLED' && dividend.exDate === date) {
        dividend.state = 'RECEIVABLE';
        dividendRecognizedNetFen += dividend.netFen;
        dividendEvents.push({ actionId: dividend.actionId, symbol: dividend.symbol, event: 'RECEIVABLE', entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen });
      }
    }

    // ---- open phase: the next-open execution ----
    const attempts: ShadowAttempt[] = [];
    const fills: ShadowFill[] = [];
    const intents = dueIntents.get(sessionIndex) ?? [];
    const ordered = [...intents].sort((left, right) => {
      const classOf = (intent: ShadowIntent): number => (intent.side === 'buy' ? 2 : intent.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0);
      const classDelta = classOf(left) - classOf(right);
      if (classDelta !== 0) return classDelta;
      const symbolDelta = left.symbol.localeCompare(right.symbol);
      if (symbolDelta !== 0) return symbolDelta;
      return left.orderId.localeCompare(right.orderId);
    });
    for (const intent of ordered) {
      const reservation = reservations.get(intent.orderId);
      const reservedForOrder = reservation?.reservedFen ?? 0;
      const openFen = dataset.rawOpenFen.get(intent.symbol)?.[sessionIndex] ?? null;
      const rawVolume = dataset.rawVolume.get(intent.symbol)?.[sessionIndex] ?? null;
      const exActions = dataset.corporateActions.filter((action) => action.symbol === intent.symbol && action.exDate === date);
      if (exActions.length > 1 || (exActions.length === 1 && (!Number.isSafeInteger(exActions[0].exReferencePriceFen)
        || Number(exActions[0].exReferencePriceFen) <= 0 || !/^[a-f0-9]{64}$/.test(exActions[0].exReferenceSourceSha256 ?? '')
        || !exActions[0].exReferenceAvailableAt || exActions[0].exReferenceAvailableAt! > dataset.calendar[sessionIndex - 1]))) {
        throw new DailyControlFailure('ADMISSION_BLOCKED', 'EX_REFERENCE_UNPROVEN');
      }
      const prevCloseFen = exActions.length === 1 ? exActions[0].exReferencePriceFen! : (sessionIndex > 0 ? (dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex - 1] ?? null) : null);
      const stStatus: StStatus = dataset.stStatus.get(intent.symbol)?.[sessionIndex] ?? 'UNKNOWN';
      const limit = resolveApplicableLimit(intent.symbol, date, stStatus, dataset.priceLimitRules, dataset.sessionOverrides);
      const ruleId = limit.ok ? limit.ruleId : null;
      const bandBps = limit.ok ? limit.bandBps : null;
      const attemptBase = (side: 'buy' | 'sell', outcome: string, reasonCode: string, fillPriceFen: number | null, filledQty: number, fee: number, cashDelta: number): ShadowAttempt => ({
        orderId: intent.orderId, symbol: intent.symbol, side, requestedQty: intent.requestedQty,
        outcome, reasonCode, strategyReasonCode: intent.reasonCode,
        referenceOpenFen: openFen, prevCloseFen, fillPriceFen, filledQty,
        feeFen: fee, cashDeltaFen: cashDelta,
        reservedFen: side === 'buy' ? reservedForOrder : 0,
        limitRuleId: ruleId, limitBandBps: bandBps, stStatus,
      });
      if (intent.side === 'sell') {
        const holding = holdings.get(intent.symbol);
        if (!holding) { attempts.push(attemptBase('sell', 'REJECTED', 'NO_POSITION', null, 0, 0, 0)); continue; }
        if (holding.settledQty < intent.requestedQty) { attempts.push(attemptBase('sell', 'REJECTED', 'T1_NOT_SETTLED', null, 0, 0, 0)); continue; }
        if (openFen === null || !Number.isFinite(openFen)) { attempts.push(attemptBase('sell', 'REJECTED', 'NO_MARKET', null, 0, 0, 0)); continue; }
        if (rawVolume === null || rawVolume <= 0) { attempts.push(attemptBase('sell', 'REJECTED', 'SUSPENDED', null, 0, 0, 0)); continue; }
        const verdict = resolveLimitFor('sell', openFen, prevCloseFen, bandBps);
        if (verdict.verdict !== 'not_at_limit') { attempts.push(attemptBase('sell', 'REJECTED', verdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0)); continue; }
        const quantity = intent.requestedQty;
        const proceeds = sellProceedsFen(openFen, quantity);
        const fee = feeOf(openFen, quantity);
        const realized = (openFen - holding.rawAvgCostFen) * quantity;
        if (intent.reasonCode === 'PROFIT_TIER_1') holding.tier20Filled = true;
        if (intent.reasonCode === 'PROFIT_TIER_2') holding.tier35Filled = true;
        const remainingQty = holding.quantity - quantity;
        const remainingSettled = holding.settledQty - quantity;
        if (remainingQty <= 0) holdings.delete(intent.symbol);
        else { holding.quantity = remainingQty; holding.settledQty = remainingSettled; }
        cash += proceeds;
        attempts.push(attemptBase('sell', 'FILLED', 'TRADEABLE', openFen, quantity, fee, proceeds));
        fills.push({
          orderId: intent.orderId, symbol: intent.symbol, side: 'sell', quantity,
          referenceOpenFen: openFen, fillPriceFen: openFen, notionalFen: openFen * quantity,
          feeFen: fee, cashDeltaFen: proceeds, realizedPnlFen: realized,
          strategyReasonCode: intent.reasonCode, date, sessionIndex,
        });
        totalFeesFen += fee;
        realizedPnlFen += realized;
        turnoverFen += openFen * quantity;
        continue;
      }
      // ---- buy ----
      if (openFen === null || !Number.isFinite(openFen)) { attempts.push(attemptBase('buy', 'REJECTED', 'NO_MARKET', null, 0, 0, 0)); reservations.delete(intent.orderId); continue; }
      if (rawVolume === null || rawVolume <= 0) { attempts.push(attemptBase('buy', 'REJECTED', 'SUSPENDED', null, 0, 0, 0)); reservations.delete(intent.orderId); continue; }
      const verdict = resolveLimitFor('buy', openFen, prevCloseFen, bandBps);
      if (verdict.verdict !== 'not_at_limit') { attempts.push(attemptBase('buy', 'REJECTED', verdict.reason ?? 'PRICE_LIMIT_UNKNOWN', null, 0, 0, 0)); reservations.delete(intent.orderId); continue; }
      const outstanding = [...reservations.values()].reduce((total, entry) => total + entry.reservedFen, 0);
      const freeNow = Math.max(0, cash - outstanding);
      const available = reservedForOrder + freeNow;
      let lots = Math.floor(available / openFen / 100);
      while (lots > 0 && buyCostFen(openFen, lots * 100) > available) lots -= 1;
      if (lots <= 0) { attempts.push(attemptBase('buy', 'REJECTED', 'INSUFFICIENT_CASH', null, 0, 0, 0)); reservations.delete(intent.orderId); continue; }
      const filledQty = Math.min(intent.requestedQty, lots * 100);
      const cost = buyCostFen(openFen, filledQty);
      const fee = feeOf(openFen, filledQty);
      const qfqClose = dataset.qfqClose.get(intent.symbol)?.[sessionIndex] ?? null;
      const existing = holdings.get(intent.symbol);
      const previousQty = existing?.quantity ?? 0;
      const nextQty = previousQty + filledQty;
      const basis = existing ? existing.quantity * existing.signalCost : 0;
      const signalCost = qfqClose !== null && Number.isFinite(qfqClose) && qfqClose > 0
        ? (basis + filledQty * qfqClose) / nextQty
        : (existing?.signalCost ?? 0);
      const rawBasis = existing ? existing.quantity * existing.rawAvgCostFen : 0;
      holdings.set(intent.symbol, {
        quantity: nextQty,
        settledQty: existing?.settledQty ?? 0,
        rawAvgCostFen: nextQty > 0 ? (rawBasis + filledQty * openFen) / nextQty : 0,
        signalCost,
        firstEntryDate: existing?.firstEntryDate ?? date,
        lastBuyDate: date,
        tier20Filled: existing?.tier20Filled ?? false,
        tier35Filled: existing?.tier35Filled ?? false,
        signalPeak: existing?.signalPeak ?? (qfqClose !== null && qfqClose > 0 ? qfqClose : 0),
      });
      cash -= cost;
      reservations.delete(intent.orderId);
      attempts.push(attemptBase('buy', filledQty < intent.requestedQty ? 'PARTIAL_THEN_EXPIRED' : 'FILLED', 'TRADEABLE', openFen, filledQty, fee, -cost));
      fills.push({
        orderId: intent.orderId, symbol: intent.symbol, side: 'buy', quantity: filledQty,
        referenceOpenFen: openFen, fillPriceFen: openFen, notionalFen: openFen * filledQty,
        feeFen: fee, cashDeltaFen: -cost, realizedPnlFen: 0,
        strategyReasonCode: intent.reasonCode, date, sessionIndex,
      });
      totalFeesFen += fee;
      turnoverFen += openFen * filledQty;
    }

    // ---- close phase: the mark and the NAV ----
    const positions: ShadowPosition[] = [];
    let marketValueFen = 0;
    for (const [symbol, holding] of [...holdings.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const observed = dataset.rawCloseFen.get(symbol)?.[sessionIndex] ?? null;
      const stale = observed === null || observed === undefined || !Number.isFinite(observed);
      const closeFen = stale ? (lastObservedClose.get(symbol) ?? null) : observed;
      const value = (closeFen ?? 0) * holding.quantity;
      marketValueFen += value;
      positions.push({ symbol, quantity: holding.quantity, settledQty: holding.settledQty, closeFen, marketValueFen: value, stale });
      if (!stale && closeFen !== null) lastObservedClose.set(symbol, closeFen);
      const qfq = dataset.qfqClose.get(symbol)?.[sessionIndex] ?? null;
      if (qfq !== null && Number.isFinite(qfq) && qfq > holding.signalPeak) holding.signalPeak = qfq;
    }
    const dividendAssetsFen = [...dividends.values()]
      .filter((dividend) => dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING')
      .reduce((total, dividend) => total + dividend.netFen, 0);
    const equityFen = cash + marketValueFen + dividendAssetsFen;
    reportingPeak = Math.max(reportingPeak, equityFen);
    equityCurve.push({ date, equityFen });

    // ---- close phase: the record-date entitlement and the pending transition ----
    for (const action of dataset.corporateActions) {
      if (action.recordDate !== date) continue;
      const entitledQty = holdings.get(action.symbol)?.quantity ?? 0;
      const amount = rationalAmounts.get(action.actionId);
      if (!amount) continue;
      const grossFen = Number(halfUpDivide(BigInt(amount.numeratorFen) * BigInt(entitledQty), BigInt(amount.denominator)));
      const taxFen = dividendTaxFen(grossFen);
      dividends.set(action.actionId, {
        actionId: action.actionId, symbol: action.symbol, entitledQty,
        grossFen, taxFen, netFen: grossFen - taxFen, state: 'ENTITLED',
        recordDate: action.recordDate, exDate: action.exDate, payDate: action.payDate,
        paySessionDate: paySessionOf(dataset, action),
      });
      dividendGrossFen += grossFen;
      dividendTaxTotalFen += taxFen;
      dividendEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ENTITLED', entitledQty, grossFen, taxFen, netFen: grossFen - taxFen });
    }
    for (const dividend of [...dividends.values()].sort((a, b) => a.actionId.localeCompare(b.actionId))) {
      if (dividend.state === 'RECEIVABLE' && dividend.paySessionDate === date) {
        dividend.state = 'PENDING';
        dividendEvents.push({ actionId: dividend.actionId, symbol: dividend.symbol, event: 'PENDING', entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen });
      }
    }

    // ---- the decision of this session ----
    let decision: ShadowSession['decision'] = null;
    const nextSessionIndex = sessionIndex + 1;
    if (decisionSet.has(sessionIndex) && windowIndexOf.has(nextSessionIndex)) {
      const facts = recomputeSignalFacts(dataset, config, sessionIndex);
      const heldSymbols = [...holdings.keys()].sort();
      const heldSet = new Set(heldSymbols);
      const selection = recomputeSelection(config, facts.groupRanks, facts.stockRanks, heldSet);
      recoveryCounter = facts.breadth60 >= 0.60 && facts.regime !== 'riskOff' ? recoveryCounter + 1 : 0;
      const recovering = config.confirmedRecovery === true && recoveryCounter >= 5;
      const globalDrawdown = reportingPeak > 0 ? (reportingPeak - equityFen) / reportingPeak : 0;
      const globalRiskScale = config.defensiveRecovery && globalDrawdown >= 0.12 ? (recovering ? 0.60 : 0.35) : 1;
      if (windowIndex === cooldownUntilIndex + 1) localPeak = equityFen;
      localPeak = Math.max(localPeak, equityFen);
      const accountDrawdown = localPeak > 0 ? (localPeak - equityFen) / localPeak : 0;
      if (accountDrawdown >= config.portfolioExit && windowIndex > cooldownUntilIndex) cooldownUntilIndex = windowIndex + 20;
      const localRiskScale = accountDrawdown >= config.portfolioBrake ? (recovering ? 0.80 : 0.50) : 1;
      const regimeKey = facts.regime as 'strong' | 'riskOn' | 'recovery' | 'riskOff';
      const marketBudget = Number(config.exposure[regimeKey] ?? 0);
      const inCooldown = cooldownUntilIndex >= 0 && windowIndex <= cooldownUntilIndex;
      const targetExposure = inCooldown ? 0 : marketBudget * localRiskScale * globalRiskScale;

      const riskRows: ShadowRiskRow[] = [];
      const riskBySymbol = new Map<string, (typeof riskRows)[number]>();
      for (const [symbol, holding] of [...holdings.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const priorQfq = dataset.qfqClose.get(symbol)?.[sessionIndex] ?? null;
        if (priorQfq === null || !Number.isFinite(priorQfq)) continue;
        const gain = holding.signalCost > 0 ? priorQfq / holding.signalCost - 1 : 0;
        const entryIndex = dataset.calendar.indexOf(holding.firstEntryDate);
        let peak = 0;
        for (let index = entryIndex >= 0 ? entryIndex : 0; index <= sessionIndex; index += 1) {
          const close = dataset.qfqClose.get(symbol)?.[index] ?? null;
          if (close !== null && Number.isFinite(close) && close > peak) peak = close;
        }
        const trailingDrawdown = peak > 0 ? priorQfq / peak - 1 : 0;
        let riskReason: string | null = null;
        if (gain <= -config.stopLoss) riskReason = 'HARD_STOP';
        else if (peak / holding.signalCost - 1 >= config.trailingActivation && trailingDrawdown <= -config.trailingDrawdown) riskReason = 'TRAILING_STOP';
        else if (!holding.tier35Filled && gain >= 0.35) riskReason = 'PROFIT_TIER_2';
        else if (!holding.tier20Filled && gain >= 0.20) riskReason = 'PROFIT_TIER_1';
        const triggeredTierCount = Number(holding.tier20Filled) + Number(holding.tier35Filled)
          + Number(riskReason === 'PROFIT_TIER_1' || riskReason === 'PROFIT_TIER_2');
        const profitScale = triggeredTierCount === 0 ? 1 : triggeredTierCount === 1 ? 0.75 : 0.5625;
        const row = {
          symbol, quantity: holding.quantity, signalCost: holding.signalCost, signalPeak: peak,
          priorQfqClose: priorQfq, gain, trailingDrawdown, riskReason,
          tier20Filled: holding.tier20Filled, tier35Filled: holding.tier35Filled,
          triggeredTierCount, profitScale,
        };
        riskRows.push(row);
        riskBySymbol.set(symbol, row);
      }

      const selectedSymbols = selection.selectedSymbols;
      const countsByGroup = new Map<string, number>();
      for (const symbol of selectedSymbols) {
        const groupId = dataset.groupOf.get(symbol) as string;
        countsByGroup.set(groupId, (countsByGroup.get(groupId) ?? 0) + 1);
      }
      const fundedGroupCount = countsByGroup.size;
      const symbols = [...new Set([...selectedSymbols, ...heldSymbols])].sort();
      const targets: ShadowTargetRow[] = [];
      const targetBySymbol = new Map<string, number>();
      for (const symbol of symbols) {
        const groupId = dataset.groupOf.get(symbol) as string;
        const selected = selectedSymbols.includes(symbol);
        const baseWeight = selected
          ? Math.min(config.maxPosition, Math.min(config.maxGroup, fundedGroupCount > 0 ? targetExposure / fundedGroupCount : 0) / Math.max(1, countsByGroup.get(groupId) ?? 1))
          : 0;
        const risk = riskBySymbol.get(symbol) ?? null;
        const riskReason = risk?.riskReason ?? null;
        const forceExit = riskReason === 'HARD_STOP' || riskReason === 'TRAILING_STOP';
        const profitScale = risk?.profitScale ?? 1;
        const weight = forceExit ? 0 : baseWeight * profitScale;
        const currentQty = holdings.get(symbol)?.quantity ?? 0;
        const priorQfq = dataset.qfqClose.get(symbol)?.[sessionIndex] ?? null;
        const priorRawFen = dataset.rawCloseFen.get(symbol)?.[sessionIndex] ?? null;
        let targetQty = 0;
        if (priorQfq !== null && Number.isFinite(priorQfq) && priorRawFen !== null && Number.isFinite(priorRawFen) && priorRawFen > 0) {
          const rawQuantity = Math.floor((equityFen * weight) / priorRawFen);
          targetQty = normalizeBuyQty(rawQuantity);
          if (riskReason === 'PROFIT_TIER_1' || riskReason === 'PROFIT_TIER_2') targetQty = Math.min(targetQty, currentQty);
        }
        targetBySymbol.set(symbol, targetQty);
        targets.push({
          symbol, groupId, selected, baseWeight, profitScale, weight, currentQty, targetQty,
          deltaQty: targetQty - currentQty,
          priorQfqClose: priorQfq !== null && Number.isFinite(priorQfq) ? priorQfq : null,
          priorRawCloseFen: priorRawFen !== null && Number.isFinite(priorRawFen) ? priorRawFen : null,
          riskReason,
          bandFen: bandFenOf(equityFen),
          bandBreached: priorRawFen !== null && priorRawFen > 0 && bandBreached(targetQty - currentQty, priorRawFen, equityFen),
        });
      }

      const intents: ShadowIntent[] = [];
      let orderSequence = 0;
      for (const symbol of symbols) {
        const currentQty = holdings.get(symbol)?.quantity ?? 0;
        const targetQty = targetBySymbol.get(symbol) ?? 0;
        const priorQfq = dataset.qfqClose.get(symbol)?.[sessionIndex] ?? null;
        const priorRawFen = dataset.rawCloseFen.get(symbol)?.[sessionIndex] ?? null;
        if (priorQfq === null || !Number.isFinite(priorQfq) || priorRawFen === null || !Number.isFinite(priorRawFen) || priorRawFen <= 0) continue;
        const riskReason = riskBySymbol.get(symbol)?.riskReason ?? null;
        const riskSell = riskReason !== null && ['HARD_STOP', 'TRAILING_STOP', 'PROFIT_TIER_1', 'PROFIT_TIER_2'].includes(riskReason);
        if (targetQty < currentQty && (riskSell || targetQty === 0 || bandBreached(currentQty - targetQty, priorRawFen, equityFen))) {
          const rawSell = currentQty - targetQty;
          const requestedQty = targetQty === 0 ? rawSell : normalizeSellQty(rawSell, currentQty);
          if (requestedQty > 0) {
            orderSequence += 1;
            intents.push({
              orderId: `intent|${config.id}|${sessionIndex}|${orderSequence}`,
              decisionSessionIndex: sessionIndex, executionSessionIndex: nextSessionIndex,
              symbol, side: 'sell', requestedQty,
              reasonCode: (riskReason ?? (targetQty === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_REDUCE')) as string,
            });
          }
        }
        if (!riskSell && targetQty > currentQty && bandBreached(targetQty - currentQty, priorRawFen, equityFen)) {
          const rawBuy = targetQty - currentQty;
          const requestedQty = normalizeBuyQty(rawBuy);
          if (requestedQty > 0) {
            orderSequence += 1;
            intents.push({
              orderId: `intent|${config.id}|${sessionIndex}|${orderSequence}`,
              decisionSessionIndex: sessionIndex, executionSessionIndex: nextSessionIndex,
              symbol, side: 'buy', requestedQty, reasonCode: 'REBALANCE_BUY',
            });
          }
        }
      }

      decision = {
        decisionSessionIndex: sessionIndex,
        executionSessionIndex: nextSessionIndex,
        breadth20: facts.breadth20,
        breadth60: facts.breadth60,
        regime: facts.regime,
        observedUniverseCount: facts.facts.length,
        selectedGroupIds: selection.selectedGroupIds,
        selectedSymbols: selection.selectedSymbols,
        groupRanks: facts.groupRanks,
        stockRanks: facts.stockRanks,
        heldSymbols,
        riskRows,
        targets,
        intents,
        exposure: {
          marketBudget, globalRiskScale, localRiskScale, targetExposure,
          recovering, recoveryCounter, reportingPeakFen: reportingPeak, localPeakFen: localPeak,
          globalDrawdown, accountDrawdown, cooldownUntilIndex, inCooldown,
          fundedGroupCount,
          countsByGroup: Object.fromEntries([...countsByGroup.entries()].sort(([a], [b]) => a.localeCompare(b))),
        },
      };
      dueIntents.set(nextSessionIndex, intents);
      // the buy reservations, from the decision close only
      for (const intent of intents) {
        if (intent.side !== 'buy') continue;
        const closeFen = dataset.rawCloseFen.get(intent.symbol)?.[sessionIndex] ?? null;
        if (closeFen === null || !Number.isFinite(closeFen) || closeFen <= 0) continue;
        const outstanding = [...reservations.values()].reduce((total, entry) => total + entry.reservedFen, 0);
        const free = Math.max(0, cash - outstanding);
        const requestedFen = buyCostFen(closeFen, intent.requestedQty);
        reservations.set(intent.orderId, {
          orderId: intent.orderId, symbol: intent.symbol, requestedQty: intent.requestedQty,
          reservedFen: Math.max(0, Math.min(requestedFen, free)), createdAtSessionIndex: windowIndex,
        });
      }
    }

    const reservedFenAtClose = [...reservations.values()].reduce((total, entry) => total + entry.reservedFen, 0);
    sessions.push({
      sessionIndex, windowIndex, date, attempts, fills, dividendEvents, positions,
      marketValueFen, cashFen: cash, dividendAssetsFen, equityFen,
      reportingPeakFen: reportingPeak, localPeakFen: localPeak, reservedFenAtClose, decision,
    });
  }

  return {
    sessions,
    finalCashFen: cash,
    finalHoldings: holdings,
    finalDividends: dividends,
    finalReservations: reservations,
    reportingPeakFen: reportingPeak,
    localPeakFen: localPeak,
    recoveryCounter,
    cooldownUntilIndex,
    totalFeesFen,
    realizedPnlFen,
    turnoverFen,
    dividendGrossFen,
    dividendTaxFen: dividendTaxTotalFen,
    dividendRecognizedNetFen,
    equityCurve,
  };
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

interface Comparator {
  checks: number;
  readonly findings: AuditFinding[];
}

function createComparator(): Comparator {
  return { checks: 0, findings: [] };
}

function compare(
  comparator: Comparator,
  armId: string,
  code: string,
  expected: unknown,
  actual: unknown,
  detail: string,
  sessionIndex: number | null = null,
  symbol: string | null = null,
): void {
  comparator.checks += 1;
  let same: boolean;
  if (typeof expected === 'number' && typeof actual === 'number') {
    same = Number.isSafeInteger(expected) && Number.isSafeInteger(actual)
      ? expected === actual
      : closeEnough(expected, actual);
  } else {
    same = JSON.stringify(expected) === JSON.stringify(actual);
  }
  if (!same) {
    comparator.findings.push({
      severity: 'MISMATCH', code, armId, sessionIndex, symbol,
      expected: JSON.stringify(expected), actual: JSON.stringify(actual), detail,
    });
  }
}

/** The underwater episodes of one equity curve, rebuilt by the audit. */
export function auditUnderwaterEpisodes(curve: readonly { readonly date: string; readonly equityFen: number }[]): PersistedUnderwaterEpisode[] {
  const episodes: PersistedUnderwaterEpisode[] = [];
  let peak = -Infinity;
  let peakDate: string | null = null;
  let trough = Infinity;
  let troughDate: string | null = null;
  let open = false;
  for (const point of curve) {
    if (point.equityFen >= peak) {
      if (open && peakDate !== null && troughDate !== null && peak > 0) {
        episodes.push({ startDate: peakDate, troughDate, endDate: point.date, depthPercent: ((peak - trough) / peak) * 100, censored: false });
      }
      peak = point.equityFen;
      peakDate = point.date;
      trough = point.equityFen;
      troughDate = point.date;
      open = false;
      continue;
    }
    open = true;
    if (point.equityFen < trough) {
      trough = point.equityFen;
      troughDate = point.date;
    }
  }
  if (open && peakDate !== null && troughDate !== null && peak > 0) {
    episodes.push({ startDate: peakDate, troughDate, endDate: null, depthPercent: ((peak - trough) / peak) * 100, censored: true });
  }
  return episodes;
}

/** The independent audit of one arm. */
export function auditArm(
  dataset: DailyDataset,
  config: Arc1OriginalConfig,
  arm: PersistedArm,
  comparator: Comparator,
): {
  finalEquityFen: number;
  fillCount: number;
  totalFeesFen: number;
  dividendGrossFen: number;
  dividendTaxFen: number;
  dividendNetFen: number;
  maxDrawdownPercent: number;
  openOrderCount: number;
  reservedFenAtEnd: number;
  closureResidualFen: number;
  underwaterEpisodeCount: number;
} {
  const shadow = shadowRun({ dataset, config, decisionIndices: dataset.decisionIndices });

  // ---- the exact session set (finding F03) ----
  const expectedSessionIndices = shadow.sessions.map((session) => session.sessionIndex);
  const actualSessionIndices = arm.sessions.map((session) => session.sessionIndex);
  compare(comparator, arm.armId, 'SESSION_SET', expectedSessionIndices, actualSessionIndices, 'the persisted sessions do not match the window derived from the decision and execution indices');
  const expectedDecisionIndices = shadow.sessions.filter((session) => session.decision !== null).map((session) => session.sessionIndex);
  const actualDecisionIndices = arm.decisions.map((decision) => decision.decisionSessionIndex);
  compare(comparator, arm.armId, 'DECISION_SET', expectedDecisionIndices, actualDecisionIndices, 'the persisted decisions do not match the qualified decision sessions');

  // ---- the per-session comparison ----
  for (const expected of shadow.sessions) {
    const actual = arm.sessions.find((session) => session.sessionIndex === expected.sessionIndex);
    if (!actual) {
      comparator.findings.push({
        severity: 'FAIL', code: 'SESSION_MISSING', armId: arm.armId, sessionIndex: expected.sessionIndex, symbol: null,
        expected: 'present', actual: 'missing', detail: 'the persisted package has no session for this window session',
      });
      comparator.checks += 1;
      continue;
    }
    compare(comparator, arm.armId, 'SESSION_DATE', expected.date, actual.date, 'the persisted session date does not match the canonical calendar', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_WINDOW_INDEX', expected.windowIndex, actual.windowIndex, 'the persisted window index does not match the run window', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_CASH', expected.cashFen, actual.cashFen, 'the cash does not follow the independently rebuilt fills and dividend cash', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_MARKET_VALUE', expected.marketValueFen, actual.marketValueFen, 'the position market value does not follow the raw closes and the rebuilt lots', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_DIVIDEND_ASSETS', expected.dividendAssetsFen, actual.dividendAssetsFen, 'the dividend assets do not follow the rebuilt dividend ledger', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_EQUITY', expected.equityFen, actual.equityFen, 'the account equity does not follow the cash, the positions and the dividend assets', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_NAV', expected.equityFen, actual.navFen, 'the net asset value is not the account equity', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_REPORTING_PEAK', expected.reportingPeakFen, actual.reportingPeakFen, 'the reporting peak does not follow the equity path', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_LOCAL_PEAK', expected.localPeakFen, actual.localPeakFen, 'the local peak does not follow the equity path', expected.sessionIndex);
    compare(comparator, arm.armId, 'SESSION_RESERVED', expected.reservedFenAtClose, actual.reservedFenAtClose, 'the reserved cash does not follow the independently rebuilt reservations', expected.sessionIndex);

    // ---- the positions: the exact set ----
    const expectedPositions = expected.positions.map((position) => ({
      symbol: position.symbol, quantity: position.quantity, settledQty: position.settledQty,
      closeFen: position.closeFen, marketValueFen: position.marketValueFen, stale: position.stale,
    }));
    const actualPositions = actual.positions.map((position) => ({
      symbol: position.symbol, quantity: position.quantity, settledQty: position.settledQty,
      closeFen: position.closeFen, marketValueFen: position.marketValueFen, stale: position.stale,
    }));
    compare(comparator, arm.armId, 'POSITION_SET', expectedPositions, actualPositions, 'the persisted positions do not match the independently rebuilt lots and marks', expected.sessionIndex);

    // ---- the attempts: the exact set derived from the bound facts (finding F01) ----
    const expectedAttempts = expected.attempts.map((attempt) => ({
      orderId: attempt.orderId, symbol: attempt.symbol, side: attempt.side, requestedQty: attempt.requestedQty,
      outcome: attempt.outcome, reasonCode: attempt.reasonCode, strategyReasonCode: attempt.strategyReasonCode,
      referenceOpenFen: attempt.referenceOpenFen, prevCloseFen: attempt.prevCloseFen, fillPriceFen: attempt.fillPriceFen,
      filledQty: attempt.filledQty, feeFen: attempt.feeFen, cashDeltaFen: attempt.cashDeltaFen,
      reservedFen: attempt.reservedFen, limitRuleId: attempt.limitRuleId, limitBandBps: attempt.limitBandBps,
      stStatus: attempt.stStatus,
    }));
    const actualAttempts = actual.attempts.map((attempt) => ({
      orderId: attempt.orderId, symbol: attempt.symbol, side: attempt.side, requestedQty: attempt.requestedQty,
      outcome: attempt.outcome, reasonCode: attempt.reasonCode, strategyReasonCode: attempt.strategyReasonCode,
      referenceOpenFen: attempt.referenceOpenFen, prevCloseFen: attempt.prevCloseFen, fillPriceFen: attempt.fillPriceFen,
      filledQty: attempt.filledQty, feeFen: attempt.feeFen, cashDeltaFen: attempt.cashDeltaFen,
      reservedFen: attempt.reservedFen, limitRuleId: attempt.limitRuleId, limitBandBps: attempt.limitBandBps,
      stStatus: attempt.stStatus,
    }));
    compare(comparator, arm.armId, 'ATTEMPT_SET', expectedAttempts, actualAttempts, 'the persisted attempts do not match the independently derived attempt of every due order', expected.sessionIndex);

    // ---- the fills: the exact set ----
    const expectedFills = expected.fills.map((fill) => ({
      orderId: fill.orderId, symbol: fill.symbol, side: fill.side, quantity: fill.quantity,
      referenceOpenFen: fill.referenceOpenFen, fillPriceFen: fill.fillPriceFen, notionalFen: fill.notionalFen,
      feeFen: fill.feeFen, cashDeltaFen: fill.cashDeltaFen, realizedPnlFen: fill.realizedPnlFen,
      strategyReasonCode: fill.strategyReasonCode, date: fill.date, sessionIndex: fill.sessionIndex,
    }));
    const actualFills = actual.fills.map((fill) => ({
      orderId: fill.orderId, symbol: fill.symbol, side: fill.side, quantity: fill.quantity,
      referenceOpenFen: fill.referenceOpenFen, fillPriceFen: fill.fillPriceFen, notionalFen: fill.notionalFen,
      feeFen: fill.feeFen, cashDeltaFen: fill.cashDeltaFen, realizedPnlFen: fill.realizedPnlFen,
      strategyReasonCode: fill.strategyReasonCode, date: fill.date, sessionIndex: fill.sessionIndex,
    }));
    compare(comparator, arm.armId, 'FILL_SET', expectedFills, actualFills, 'the persisted fills do not match the independently derived fills', expected.sessionIndex);

    // ---- the dividend events: the exact set ----
    const expectedEvents = expected.dividendEvents.map((event) => `${event.actionId}:${event.symbol}:${event.event}:${event.entitledQty}:${event.grossFen}:${event.taxFen}:${event.netFen}`);
    const actualEvents = actual.dividendEvents.map((event) => `${event.actionId}:${event.symbol}:${event.event}:${event.entitledQty}:${event.grossFen}:${event.taxFen}:${event.netFen}`);
    compare(comparator, arm.armId, 'DIVIDEND_EVENT_SET', expectedEvents, actualEvents, 'the persisted dividend events do not match the independently rebuilt lifecycle', expected.sessionIndex);

    // ---- the decision of this session ----
    if (expected.decision !== null) {
      const actualDecision = arm.decisions.find((decision) => decision.decisionSessionIndex === expected.decision?.decisionSessionIndex);
      if (!actualDecision) {
        comparator.findings.push({
          severity: 'FAIL', code: 'DECISION_MISSING', armId: arm.armId, sessionIndex: expected.sessionIndex, symbol: null,
          expected: 'present', actual: 'missing', detail: 'the persisted package has no decision for this qualified decision session',
        });
        comparator.checks += 1;
        continue;
      }
      const expectedDecision = expected.decision;
      compare(comparator, arm.armId, 'DECISION_HELD', expectedDecision.heldSymbols, actualDecision.heldSymbols, 'the held set of the decision is not the independently rebuilt holding set', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_OBSERVED', expectedDecision.observedUniverseCount, actualDecision.signal?.observedUniverseCount, 'the observable universe count does not follow the recomputed facts', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_BREADTH20', expectedDecision.breadth20, actualDecision.signal?.breadth20, 'the breadth20 does not follow the recomputed observable set', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_BREADTH60', expectedDecision.breadth60, actualDecision.signal?.breadth60, 'the breadth60 does not follow the recomputed observable set', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_REGIME', expectedDecision.regime, actualDecision.signal?.regime, 'the regime does not follow the recomputed breadth and benchmark', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_SELECTED', expectedDecision.selectedSymbols, actualDecision.signal?.selectedSymbols, 'the selected set does not follow the independent held-aware selection', expected.sessionIndex);
      compare(comparator, arm.armId, 'SIGNAL_SELECTED_GROUPS', expectedDecision.selectedGroupIds, actualDecision.signal?.selectedGroupIds, 'the selected groups do not follow the independent group ranking', expected.sessionIndex);
      compare(comparator, arm.armId, 'GROUP_RANK_SET', expectedDecision.groupRanks.map((row) => `${row.groupId}:${row.score}:${row.eligible}`), actualDecision.signal?.groupRanks.map((row) => `${row.groupId}:${row.score}:${row.eligible}`), 'the group ranks do not match the independent ranking', expected.sessionIndex);
      const stockKey = (row: PersistedSignal['stockRanks'][number]): unknown => ({
        symbol: row.symbol, groupId: row.groupId, score: row.score, baseScore: row.baseScore,
        overheatAdjustment: row.overheatAdjustment, eligible: row.eligible, above20: row.above20,
        above60: row.above60, priorClose: row.priorClose, ma20: row.ma20, ma60: row.ma60,
        r20: row.r20, r60: row.r60, r120: row.r120, volumeRatio: row.volumeRatio, volatility: row.volatility,
      });
      compare(comparator, arm.armId, 'STOCK_RANK_SET', expectedDecision.stockRanks.map(stockKey), actualDecision.signal?.stockRanks.map(stockKey), 'all persisted rank fields must follow the independent mathematics', expected.sessionIndex);
      compare(comparator, arm.armId, 'DECISION_IDENTITY', {
        armId: arm.armId, decisionSessionIndex: expected.sessionIndex,
        executionSessionIndex: expectedDecision.executionSessionIndex, decisionDate: expected.date,
        executionDate: dataset.calendar[expectedDecision.executionSessionIndex], signalAvailable: true, signalReason: null,
        signalDate: expected.date, unavailable: dataset.symbols.length - expectedDecision.observedUniverseCount,
      }, {
        armId: actualDecision.armId, decisionSessionIndex: actualDecision.decisionSessionIndex,
        executionSessionIndex: actualDecision.executionSessionIndex, decisionDate: actualDecision.decisionDate,
        executionDate: actualDecision.executionDate, signalAvailable: actualDecision.signalAvailable, signalReason: actualDecision.signalReason,
        signalDate: actualDecision.signal?.decisionDate, unavailable: actualDecision.signal?.unavailableSymbolCount,
      }, 'decision dates and complete signal identity differ');
      const riskRowKey = (row: { symbol: string; quantity: number; signalCost: number; signalPeak: number; priorQfqClose: number; gain: number; trailingDrawdown: number; riskReason: string | null; tier20Filled: boolean; tier35Filled: boolean; triggeredTierCount: number; profitScale: number }): string => `${row.symbol}:${row.quantity}:${row.signalCost}:${row.signalPeak}:${row.priorQfqClose}:${row.gain}:${row.trailingDrawdown}:${row.riskReason}:${row.triggeredTierCount}:${row.profitScale}:${row.tier20Filled}:${row.tier35Filled}`;
      compare(comparator, arm.armId, 'RISK_SET', expectedDecision.riskRows.map(riskRowKey), actualDecision.riskRows.map(riskRowKey), 'the risk rows do not match the independent risk rebuild', expected.sessionIndex);
      compare(comparator, arm.armId, 'TARGET_SET', expectedDecision.targets.map((row) => `${row.symbol}:${row.groupId}:${row.priorQfqClose}:${row.priorRawCloseFen}:${row.selected}:${row.baseWeight}:${row.profitScale}:${row.weight}:${row.currentQty}:${row.targetQty}:${row.deltaQty}:${row.riskReason}:${row.bandFen}:${row.bandBreached}`), actualDecision.targets.map((row) => `${row.symbol}:${row.groupId}:${row.priorQfqClose}:${row.priorRawCloseFen}:${row.selected}:${row.baseWeight}:${row.profitScale}:${row.weight}:${row.currentQty}:${row.targetQty}:${row.deltaQty}:${row.riskReason}:${row.bandFen}:${row.bandBreached}`), 'the targets do not match the independent target rebuild', expected.sessionIndex);
      compare(comparator, arm.armId, 'INTENT_SET', expectedDecision.intents.map((intent) => `${intent.orderId}:${intent.decisionSessionIndex}:0:${intent.side}:${intent.symbol}:${intent.requestedQty}:${intent.reasonCode}:${intent.executionSessionIndex}`), actualDecision.intents.map((intent) => `${intent.orderId}:${intent.decisionSessionIndex}:${intent.estimatedCostFen}:${intent.side}:${intent.symbol}:${intent.requestedQty}:${intent.reasonCode}:${intent.executionSessionIndex}`), 'the intents do not match the independent intent rebuild', expected.sessionIndex);
      compare(comparator, arm.armId, 'EXPOSURE', {
        marketBudget: expectedDecision.exposure.marketBudget,
        globalRiskScale: expectedDecision.exposure.globalRiskScale,
        localRiskScale: expectedDecision.exposure.localRiskScale,
        targetExposure: expectedDecision.exposure.targetExposure,
        recovering: expectedDecision.exposure.recovering,
        recoveryCounter: expectedDecision.exposure.recoveryCounter,
        reportingPeakFen: expectedDecision.exposure.reportingPeakFen,
        localPeakFen: expectedDecision.exposure.localPeakFen,
        globalDrawdown: expectedDecision.exposure.globalDrawdown,
        accountDrawdown: expectedDecision.exposure.accountDrawdown,
        cooldownUntilIndex: expectedDecision.exposure.cooldownUntilIndex,
        inCooldown: expectedDecision.exposure.inCooldown,
        fundedGroupCount: expectedDecision.exposure.fundedGroupCount,
        countsByGroup: expectedDecision.exposure.countsByGroup,
      }, actualDecision.exposure, 'the exposure does not match the independent risk rebuild', expected.sessionIndex);
    }
  }

  // ---- the final state (finding F08) ----
  const finalState = arm.finalState;
  if (!finalState) {
    comparator.findings.push({
      severity: 'FAIL', code: 'FINAL_STATE_MISSING', armId: arm.armId, sessionIndex: null, symbol: null,
      expected: 'present', actual: 'missing', detail: 'the package carries no final state snapshot',
    });
    comparator.checks += 1;
  } else {
    compare(comparator, arm.armId, 'FINAL_CASH', shadow.finalCashFen, finalState.cashFen, 'the persisted final cash does not match the rebuilt ledger');
    compare(comparator, arm.armId, 'FINAL_HOLDINGS', [...shadow.finalHoldings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, holding]) => `${symbol}:${holding.quantity}:${holding.settledQty}:${holding.rawAvgCostFen}:${holding.signalCost}:${holding.firstEntryDate}:${holding.lastBuyDate}:${holding.tier20Filled}:${holding.tier35Filled}:${holding.signalPeak}`), finalState.holdings.map((holding) => `${holding.symbol}:${holding.quantity}:${holding.settledQty}:${holding.rawAvgCostFen}:${holding.signalCost}:${holding.firstEntryDate}:${holding.lastBuyDate}:${holding.tier20Filled}:${holding.tier35Filled}:${holding.signalPeak}`), 'the persisted final holdings do not match the rebuilt lots, costs, peaks and tiers');
    const dividendKey = (dividend: ShadowDividend): string => `${dividend.actionId}:${dividend.symbol}:${dividend.state}:${dividend.entitledQty}:${dividend.grossFen}:${dividend.taxFen}:${dividend.netFen}:${dividend.recordDate}:${dividend.exDate}:${dividend.payDate}:${dividend.paySessionDate}`;
    compare(comparator, arm.armId, 'FINAL_DIVIDENDS', [...shadow.finalDividends.values()].sort((a, b) => a.actionId.localeCompare(b.actionId)).map(dividendKey), finalState.dividends.map(dividendKey), 'the persisted final dividends, symbols and lifecycle dates do not match the rebuilt dividend ledger');
    compare(comparator, arm.armId, 'FINAL_SESSION_INDEX', shadow.sessions[shadow.sessions.length - 1]?.windowIndex ?? 0, finalState.sessionIndex, 'the final state must end on the actual last rebuilt session');
    compare(comparator, arm.armId, 'FINAL_RESERVATIONS', [...shadow.finalReservations.values()].sort((a, b) => a.orderId.localeCompare(b.orderId)).map((reservation) => `${reservation.orderId}:${reservation.symbol}:${reservation.requestedQty}:${reservation.reservedFen}`), finalState.reservations.map((reservation) => `${reservation.orderId}:${reservation.symbol}:${reservation.requestedQty}:${reservation.reservedFen}`), 'the persisted final reservations do not match the rebuilt reservations');
    compare(comparator, arm.armId, 'FINAL_PEAKS', {
      reportingPeakFen: shadow.reportingPeakFen, localPeakFen: shadow.localPeakFen,
      recoveryCounter: shadow.recoveryCounter, cooldownUntilIndex: shadow.cooldownUntilIndex,
    }, {
      reportingPeakFen: finalState.reportingPeakFen, localPeakFen: finalState.localPeakFen,
      recoveryCounter: finalState.recoveryCounter, cooldownUntilIndex: finalState.cooldownUntilIndex,
    }, 'the persisted final peaks and counters do not match the rebuilt path');
  }

  // ---- the economic report (finding F08) ----
  compare(comparator, arm.armId, 'REPORT_ARM', arm.armId, arm.report.armId, 'report arm identity');
  compare(comparator, arm.armId, 'REPORT_INITIAL_CASH', INITIAL_CASH_FEN, arm.report.initialCashFen, 'initial cash must be frozen');
  const allExpectedAttempts = shadow.sessions.flatMap((session) => session.attempts);
  compare(comparator, arm.armId, 'REPORT_REJECTED', allExpectedAttempts.filter((attempt) => attempt.outcome === 'REJECTED').length, arm.report.rejectedOrderCount, 'rejected order count');
  compare(comparator, arm.armId, 'REPORT_PARTIAL', allExpectedAttempts.filter((attempt) => attempt.outcome === 'PARTIAL_THEN_EXPIRED').length, arm.report.partialOrderCount, 'partial order count');
  compare(comparator, arm.armId, 'REPORT_DIVIDEND_NET', shadow.dividendGrossFen - shadow.dividendTaxFen, arm.report.dividendNetFen, 'entitled net dividend');
  compare(comparator, arm.armId, 'REPORT_PENDING', [...shadow.finalDividends.values()].filter((entry) => entry.state === 'PENDING').length, arm.report.pendingDividendCount, 'pending dividend count');
  compare(comparator, arm.armId, 'REPORT_RECEIVABLE', [...shadow.finalDividends.values()].filter((entry) => entry.state === 'RECEIVABLE').length, arm.report.receivableDividendCount, 'receivable dividend count');

  const finalEquityFen = shadow.equityCurve.length > 0 ? shadow.equityCurve[shadow.equityCurve.length - 1].equityFen : shadow.finalCashFen;
  compare(comparator, arm.armId, 'REPORT_FINAL_EQUITY', finalEquityFen, arm.report.finalEquityFen, 'the reported final equity does not follow the rebuilt ledger');
  compare(comparator, arm.armId, 'REPORT_RETURN', (finalEquityFen / INITIAL_CASH_FEN - 1) * 100, arm.report.totalReturnPercent, 'the reported return does not follow the rebuilt equity');
  compare(comparator, arm.armId, 'REPORT_EQUITY_CURVE', shadow.equityCurve, arm.report.equityCurve, 'the reported equity curve does not match the rebuilt curve');
  compare(comparator, arm.armId, 'REPORT_FEES', shadow.totalFeesFen, arm.report.totalFeesFen, 'the reported fees do not follow the rebuilt fills');
  compare(comparator, arm.armId, 'REPORT_REALIZED', shadow.realizedPnlFen, arm.report.realizedPnlFen, 'the reported realized profit does not follow the rebuilt fills');
  compare(comparator, arm.armId, 'REPORT_TURNOVER', shadow.turnoverFen, arm.report.turnoverFen, 'the reported turnover does not follow the rebuilt fills');
  compare(comparator, arm.armId, 'REPORT_DIVIDEND_GROSS', shadow.dividendGrossFen, arm.report.dividendGrossFen, 'the reported gross dividend does not follow the rebuilt entitlements');
  compare(comparator, arm.armId, 'REPORT_DIVIDEND_TAX', shadow.dividendTaxFen, arm.report.dividendTaxFen, 'the reported dividend tax does not follow the rebuilt entitlements');
  const reservedAtEnd = [...shadow.finalReservations.values()].reduce((total, entry) => total + entry.reservedFen, 0);
  compare(comparator, arm.armId, 'REPORT_RESERVED', reservedAtEnd, arm.report.reservedFenAtEnd, 'the reported reservation balance does not follow the rebuilt reservations');
  const createdIntents = shadow.sessions.reduce((total, session) => total + (session.decision?.intents.length ?? 0), 0);
  const shadowAttempts = shadow.sessions.reduce((total, session) => total + session.attempts.length, 0);
  compare(comparator, arm.armId, 'REPORT_OPEN_ORDERS', 0, createdIntents - shadowAttempts, 'an order did not reach a terminal state');
  compare(comparator, arm.armId, 'REPORT_OPEN_COUNT_VALUE', createdIntents - shadowAttempts, arm.report.openOrderCount, 'reported open orders must equal the independently derived remainder');
  compare(comparator, arm.armId, 'REPORT_ORDER_COUNT', shadowAttempts, arm.report.orderCount, 'the reported order count does not match the rebuilt attempts');
  const shadowFillCount = shadow.sessions.reduce((total, session) => total + session.fills.length, 0);
  compare(comparator, arm.armId, 'REPORT_FILL_COUNT', shadowFillCount, arm.report.fillCount, 'the reported fill count does not match the rebuilt fills');
  const episodes = auditUnderwaterEpisodes(shadow.equityCurve);
  compare(comparator, arm.armId, 'REPORT_UNDERWATER', episodes, arm.report.underwaterEpisodes, 'the reported underwater episodes do not match the rebuilt equity curve');
  compare(comparator, arm.armId, 'REPORT_OBSERVATION_WINDOW', {
    firstDate: shadow.equityCurve.length > 0 ? shadow.equityCurve[0].date : '',
    lastDate: shadow.equityCurve.length > 0 ? shadow.equityCurve[shadow.equityCurve.length - 1].date : '',
    sessionCount: shadow.equityCurve.length,
    censored: episodes.some((episode) => episode.censored),
  }, arm.report.observationWindow, 'the reported observation window does not match the rebuilt path');

  // ---- the profit closure (finding F08) ----
  const finalMarks = new Map<string, number>();
  for (const [symbol, holding] of shadow.finalHoldings) {
    const lastIndex = shadow.equityCurve.length > 0 ? shadow.sessions[shadow.sessions.length - 1].sessionIndex : 0;
    const close = dataset.rawCloseFen.get(symbol)?.[lastIndex] ?? null;
    finalMarks.set(symbol, close ?? holding.rawAvgCostFen);
  }
  let unrealized = 0;
  for (const [symbol, holding] of shadow.finalHoldings) {
    const mark = finalMarks.get(symbol) ?? holding.rawAvgCostFen;
    unrealized += (mark - holding.rawAvgCostFen) * holding.quantity;
  }
  const closureResidual = finalEquityFen
    - (INITIAL_CASH_FEN + shadow.realizedPnlFen + unrealized - shadow.totalFeesFen + shadow.dividendRecognizedNetFen);
  compare(comparator, arm.armId, 'CLOSURE_RESIDUAL', 0, closureResidual, 'the profit closure does not balance');
  compare(comparator, arm.armId, 'REPORT_CLOSURE', {
    initialCashFen: INITIAL_CASH_FEN,
    finalEquityFen,
    realizedPnlFen: shadow.realizedPnlFen,
    unrealizedPnlFen: unrealized,
    totalFeesFen: shadow.totalFeesFen,
    dividendGrossFen: shadow.dividendGrossFen,
    dividendTaxFen: shadow.dividendTaxFen,
    dividendRecognizedNetFen: shadow.dividendRecognizedNetFen,
    closureResidualFen: closureResidual,
  }, arm.report.profitClosure, 'the reported profit closure does not match the rebuilt closure');

  let peak = -Infinity;
  let worst = 0;
  for (const point of shadow.equityCurve) {
    peak = Math.max(peak, point.equityFen);
    if (peak > 0) worst = Math.max(worst, (peak - point.equityFen) / peak);
  }
  compare(comparator, arm.armId, 'REPORT_DRAWDOWN', worst * 100, arm.report.maxDrawdownPercent, 'the reported drawdown does not follow the rebuilt equity curve');

  return {
    finalEquityFen,
    fillCount: shadowFillCount,
    totalFeesFen: shadow.totalFeesFen,
    dividendGrossFen: shadow.dividendGrossFen,
    dividendTaxFen: shadow.dividendTaxFen,
    dividendNetFen: shadow.dividendGrossFen - shadow.dividendTaxFen,
    maxDrawdownPercent: worst * 100,
    openOrderCount: createdIntents - shadowAttempts,
    reservedFenAtEnd: reservedAtEnd,
    closureResidualFen: closureResidual,
    underwaterEpisodeCount: episodes.length,
  };
}

/** The independent audit of a whole candidate. */
export function auditCandidate(input: AuditInput, configs: readonly Arc1OriginalConfig[]): AuditResult {
  const comparator = createComparator();
  const arms: AuditResult['recomputed']['arms'][number][] = [];

  // ---- the exact arm set (finding F03) ----
  const expectedArmIds = input.expectedArmIds ?? configs.map((config) => config.id);
  const actualArmIds = input.arms.map((arm) => arm.armId).sort();
  compare(comparator, '*', 'ARM_SET', [...expectedArmIds].sort(), actualArmIds, 'the persisted arm set does not match the frozen arms');

  for (const armId of expectedArmIds) {
    const arm = input.arms.find((candidate) => candidate.armId === armId);
    if (!arm) {
      comparator.findings.push({
        severity: 'FAIL', code: 'ARM_MISSING', armId, sessionIndex: null, symbol: null,
        expected: 'present', actual: 'missing', detail: 'the persisted package has no arm for this frozen arm identity',
      });
      comparator.checks += 1;
      continue;
    }
    const config = configs.find((candidate) => candidate.id === armId);
    if (!config) {
      comparator.findings.push({
        severity: 'FAIL', code: 'ARM_CONFIG_MISSING', armId, sessionIndex: null, symbol: null,
        expected: 'a bound original configuration', actual: 'missing', detail: 'the arm has no original configuration',
      });
      comparator.checks += 1;
      continue;
    }
    const result = auditArm(input.dataset, config, arm, comparator);
    arms.push({
      armId: arm.armId,
      finalEquityFen: result.finalEquityFen,
      fillCount: result.fillCount,
      totalFeesFen: result.totalFeesFen,
      dividendGrossFen: result.dividendGrossFen,
      dividendTaxFen: result.dividendTaxFen,
      dividendNetFen: result.dividendNetFen,
      maxDrawdownPercent: result.maxDrawdownPercent,
      openOrderCount: result.openOrderCount,
      reservedFenAtEnd: result.reservedFenAtEnd,
      closureResidualFen: result.closureResidualFen,
      underwaterEpisodeCount: result.underwaterEpisodeCount,
    });
  }

  return {
    ok: comparator.findings.length === 0,
    checks: comparator.checks,
    findings: comparator.findings,
    recomputed: {
      arms,
      decisionCount: input.arms.reduce((total, arm) => total + arm.decisions.length, 0),
      sessionCount: input.arms.reduce((total, arm) => total + arm.sessions.length, 0),
    },
  };
}

/** The failure raised when the shadow engine cannot rebuild the path. */
export function shadowFailure(detail: string): DailyControlFailure {
  return new DailyControlFailure('DATASET_INCOMPLETE', detail);
}
