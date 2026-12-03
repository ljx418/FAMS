/**
 * Share lifecycle V2 — the per-decision-session control layer.
 *
 * This module owns the ORIGINAL ARC-1 controls of contract 916 §3, in the frozen order,
 * over the ECONOMIC holding projection of contract 965 §3.3 and M1.
 *
 * REUSE AND DELTA against daily-control V1 `decision.ts`
 * (sha256 964b0d32b8088eb7ef7eb5c11748410efaf21e9bb072e2128eadedea7f33f2c2):
 *
 *   1. The pure signal function `computeArc1Signal` of the accepted service
 *      `backend/src/services/investment-workflow/arc1C4SignalEngine.ts`
 *      (sha256 025a2d77917e68ee2bcc1e369807bd8be6055c0a330b900180b603258f1fb5ef) is
 *      REUSED unchanged, and it is called with the ACTUAL held set of the arm. The held
 *      set of V2 is the set of symbols with a POSITIVE ECONOMIC quantity, so a position
 *      whose original shares were sold but whose listed entitlement is still pending stays
 *      in the held set (contract 965 M1).
 *   2. The risk row, the target `currentQty` and the buy weighting use the ECONOMIC
 *      quantity `Qeconomic = Qtradable + QbuyT1 + QpendingListing`. The V1 `quantity` and
 *      `settledQty` fields do not exist in V2.
 *   3. The sell intent keeps the "this intent liquidates the whole position" flag of the
 *      decision session, because the share conversion at the ex date needs it to decide
 *      between a partial fill and a full liquidation (contract 965 M3).
 *   4. The risk, exposure, band, lot and fee formulas are UNCHANGED.
 */

import {
  Arc1CandidateConfig,
  Arc1MarketSnapshot,
  Arc1Signal,
  Arc1SignalUnavailable,
  computeArc1Signal,
} from '../../../../services/investment-workflow/arc1C4SignalEngine.js';
import {
  Arc1OriginalConfig,
  LOT_RULE,
  ShareArmState,
  ShareDataset,
  ShareLifecycleFailure,
  accountTradeBandFen,
  breachesAccountBand,
  normalizeBuyQty,
  normalizeSellQty,
  sortedShareHoldings,
} from './contracts.js';
import { economicQtyOf, integerQtyOf } from './state.js';

export type RiskReason = 'HARD_STOP' | 'TRAILING_STOP' | 'PROFIT_TIER_1' | 'PROFIT_TIER_2' | null;
export type OrderSide = 'buy' | 'sell';
export type IntentReason =
  | 'REBALANCE_EXIT'
  | 'REBALANCE_REDUCE'
  | 'HARD_STOP'
  | 'TRAILING_STOP'
  | 'PROFIT_TIER_1'
  | 'PROFIT_TIER_2'
  | 'REBALANCE_BUY';

const TIER_REASONS: readonly string[] = ['PROFIT_TIER_1', 'PROFIT_TIER_2'];
const RISK_REASONS: readonly string[] = ['HARD_STOP', 'TRAILING_STOP', 'PROFIT_TIER_1', 'PROFIT_TIER_2'];

/** The signal configuration view of one original arm. */
export function toShareSignalConfig(config: Arc1OriginalConfig): Arc1CandidateConfig {
  const base: Arc1CandidateConfig = {
    id: config.id,
    topGroups: config.topGroups,
    stocksPerGroup: config.stocksPerGroup,
    exposure: {
      strong: config.exposure.strong,
      riskOn: config.exposure.riskOn,
      recovery: config.exposure.recovery,
      riskOff: config.exposure.riskOff,
    },
    stopLoss: config.stopLoss,
    trailingActivation: config.trailingActivation,
    trailingDrawdown: config.trailingDrawdown,
    maxPosition: config.maxPosition,
    maxGroup: config.maxGroup,
    portfolioBrake: config.portfolioBrake,
    portfolioExit: config.portfolioExit,
    tradeBand: config.tradeBand,
    holdTrend: config.holdTrend,
    defensiveRecovery: config.defensiveRecovery,
    confirmedRecovery: config.confirmedRecovery,
  };
  return config.stockOverheatPenalty === undefined
    ? base
    : { ...base, stockOverheatPenalty: config.stockOverheatPenalty };
}

/** Build the accepted signal snapshot from a V2 dataset. */
export function buildShareSignalSnapshot(dataset: ShareDataset): Arc1MarketSnapshot {
  const qfqClose = new Map<string, number[]>();
  const volume = new Map<string, number[]>();
  const rawClose = new Map<string, number[]>();
  const groupSeries = new Map<string, number[]>();
  const groupMembers = new Map<string, string[]>();
  for (const symbol of dataset.symbols) {
    qfqClose.set(symbol, (dataset.qfqClose.get(symbol) ?? []) as unknown as number[]);
    volume.set(symbol, (dataset.volume.get(symbol) ?? []) as unknown as number[]);
    const raw = dataset.rawCloseFen.get(symbol) ?? [];
    rawClose.set(symbol, raw.map((value) => (value === null ? Number.NaN : value / 100)) as number[]);
  }
  for (const groupId of dataset.groupIds) {
    groupSeries.set(groupId, (dataset.groupSeries.get(groupId) ?? []) as number[]);
    groupMembers.set(groupId, dataset.symbols.filter((symbol) => dataset.groupOf.get(symbol) === groupId).sort());
  }
  return {
    calendar: [...dataset.calendar],
    benchmarkClose: [...dataset.benchmarkClose],
    symbols: [...dataset.symbols],
    groupIds: [...dataset.groupIds],
    groupOf: new Map(dataset.groupOf),
    qfqClose,
    volume,
    rawClose,
    groupSeries,
    groupMembers,
  };
}

export interface ShareRiskRow {
  readonly symbol: string;
  readonly economicQty: number;
  readonly tradableQty: number;
  readonly pendingListingQty: number;
  readonly signalCost: number;
  readonly signalPeak: number;
  readonly priorQfqClose: number;
  readonly gain: number;
  readonly trailingDrawdown: number;
  readonly riskReason: RiskReason;
  readonly tier20Filled: boolean;
  readonly tier35Filled: boolean;
  readonly triggeredTierCount: number;
  readonly profitScale: number;
}

export interface ShareTargetRow {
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
  readonly riskReason: RiskReason;
  readonly bandFen: number;
  readonly bandBreached: boolean;
}

export interface ShareOrderIntent {
  readonly orderId: string;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly symbol: string;
  readonly side: OrderSide;
  /** The quantity the decision asked for, BEFORE any share conversion. */
  readonly requestedQty: number;
  readonly reasonCode: IntentReason;
  readonly estimatedCostFen: number;
  /** True when the decision intended to liquidate the whole economic position. */
  readonly fullLiquidationIntent: boolean;
  /** The economic quantity of the symbol at the decision close. */
  readonly economicQtyAtDecision: number;
}

export interface ShareExposureState {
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

export interface ShareDecisionResult {
  readonly armId: string;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly decisionDate: string;
  readonly executionDate: string;
  readonly signalAvailable: boolean;
  readonly signalReason: string | null;
  readonly signal: Arc1Signal;
  readonly heldSymbols: readonly string[];
  readonly riskRows: readonly ShareRiskRow[];
  readonly targets: readonly ShareTargetRow[];
  readonly intents: readonly ShareOrderIntent[];
  readonly exposure: ShareExposureState;
}

export interface ShareDecisionInput {
  readonly dataset: ShareDataset;
  readonly config: Arc1OriginalConfig;
  readonly state: ShareArmState;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly windowIndex: number;
  readonly equityFen: number;
}

/**
 * The qfq signal peak of one holding: the highest qfq close from the first entry through
 * the decision session. It is derived from the series, never from a carried counter, and
 * it is never divided by a share factor (contract 965 §3.5).
 */
export function signalPeakOfShare(
  dataset: ShareDataset,
  symbol: string,
  firstEntryDate: string,
  decisionSessionIndex: number,
): number {
  const series = dataset.qfqClose.get(symbol);
  if (!series) return 0;
  const entryIndex = dataset.calendar.indexOf(firstEntryDate);
  const from = entryIndex >= 0 ? entryIndex : 0;
  let peak = 0;
  for (let index = from; index <= decisionSessionIndex; index += 1) {
    const close = series[index];
    if (close !== undefined && close !== null && Number.isFinite(close) && close > peak) peak = close;
  }
  return peak;
}

/** The economic quantity of one symbol of an arm, as an exact integer share count. */
export function economicQtyOfSymbol(state: ShareArmState, symbol: string): number {
  const holding = state.holdings.get(symbol);
  if (!holding) return 0;
  return integerQtyOf(economicQtyOf(holding)) ?? 0;
}

/** The decision of one session, computed from the facts visible at the close of D. */
export function computeShareDecision(input: ShareDecisionInput): ShareDecisionResult {
  const { dataset, config, state, decisionSessionIndex, executionSessionIndex, equityFen } = input;
  const windowIndex = input.windowIndex;
  const decisionDate = dataset.calendar[decisionSessionIndex];
  const executionDate = dataset.calendar[executionSessionIndex];
  // The held set of V2 is the ECONOMIC projection: a symbol with a positive economic
  // quantity stays held even when all of its tradable shares were sold (contract 965 M1).
  const heldSymbols = sortedShareHoldings(state)
    .filter((holding) => {
      const qty = integerQtyOf(economicQtyOf(holding));
      return qty !== null && qty > 0;
    })
    .map((holding) => holding.symbol);
  const heldSet = new Set(heldSymbols);

  let signal: Arc1Signal;
  try {
    signal = computeArc1Signal(buildShareSignalSnapshot(dataset), decisionSessionIndex, toShareSignalConfig(config), heldSet);
  } catch (error) {
    if (error instanceof Arc1SignalUnavailable) {
      throw new ShareLifecycleFailure('SIGNAL_UNAVAILABLE', error.reason, {
        armId: state.armId, decisionSessionIndex, decisionDate,
      });
    }
    throw new ShareLifecycleFailure('SIGNAL_ERROR', error instanceof Error ? error.message : String(error), {
      armId: state.armId, decisionSessionIndex, decisionDate,
    });
  }

  // ---- recovery confirmation: advanced exactly once, on this qualified session ----
  const breadth60 = signal.breadth60;
  const regime = signal.regime;
  state.recoveryCounter = breadth60 >= 0.60 && regime !== 'riskOff' ? state.recoveryCounter + 1 : 0;
  const recovering = config.confirmedRecovery === true && state.recoveryCounter >= 5;

  // ---- global risk scale ----
  const globalDrawdown = state.reportingPeakFen > 0
    ? (state.reportingPeakFen - equityFen) / state.reportingPeakFen
    : 0;
  const globalRiskScale = config.defensiveRecovery && globalDrawdown >= 0.12 ? (recovering ? 0.60 : 0.35) : 1;

  // ---- local peak, account drawdown and the exit cooldown ----
  if (windowIndex === state.cooldownUntilIndex + 1) state.localPeakFen = equityFen;
  state.localPeakFen = Math.max(state.localPeakFen, equityFen);
  const localPeakFen = state.localPeakFen;
  const accountDrawdown = localPeakFen > 0 ? (localPeakFen - equityFen) / localPeakFen : 0;
  if (accountDrawdown >= config.portfolioExit && windowIndex > state.cooldownUntilIndex) {
    state.cooldownUntilIndex = windowIndex + 20;
  }
  const localRiskScale = accountDrawdown >= config.portfolioBrake ? (recovering ? 0.80 : 0.50) : 1;

  const marketBudget = Number(config.exposure[regime] ?? 0);
  const inCooldown = state.cooldownUntilIndex >= 0 && windowIndex <= state.cooldownUntilIndex;
  const targetExposure = inCooldown ? 0 : marketBudget * localRiskScale * globalRiskScale;

  // ---- per-holding risk ----
  const riskBySymbol = new Map<string, ShareRiskRow>();
  for (const holding of sortedShareHoldings(state)) {
    const priorQfq = dataset.qfqClose.get(holding.symbol)?.[decisionSessionIndex];
    if (priorQfq === undefined || priorQfq === null || !Number.isFinite(priorQfq)) continue;
    const economicQty = integerQtyOf(economicQtyOf(holding)) ?? 0;
    if (economicQty <= 0) continue;
    const gain = holding.signalCost > 0 ? priorQfq / holding.signalCost - 1 : 0;
    const signalPeak = signalPeakOfShare(dataset, holding.symbol, holding.firstEntryDate, decisionSessionIndex);
    const trailingDrawdown = signalPeak > 0 ? priorQfq / signalPeak - 1 : 0;
    let riskReason: RiskReason = null;
    if (gain <= -config.stopLoss) riskReason = 'HARD_STOP';
    else if (signalPeak / holding.signalCost - 1 >= config.trailingActivation && trailingDrawdown <= -config.trailingDrawdown) riskReason = 'TRAILING_STOP';
    else if (!holding.tier35Filled && gain >= 0.35) riskReason = 'PROFIT_TIER_2';
    else if (!holding.tier20Filled && gain >= 0.20) riskReason = 'PROFIT_TIER_1';
    const triggeredTierCount = Number(holding.tier20Filled === true)
      + Number(holding.tier35Filled === true)
      + Number(riskReason !== null && TIER_REASONS.includes(riskReason));
    const profitScale = triggeredTierCount === 0 ? 1 : triggeredTierCount === 1 ? 0.75 : 0.5625;
    riskBySymbol.set(holding.symbol, {
      symbol: holding.symbol,
      economicQty,
      tradableQty: integerQtyOf(holding.tradableQty) ?? 0,
      pendingListingQty: integerQtyOf(holding.pendingListingQty) ?? 0,
      signalCost: holding.signalCost,
      signalPeak,
      priorQfqClose: priorQfq,
      gain,
      trailingDrawdown,
      riskReason,
      tier20Filled: holding.tier20Filled,
      tier35Filled: holding.tier35Filled,
      triggeredTierCount,
      profitScale,
    });
  }

  // ---- complete target over selected AND held ----
  const selectedSymbols = [...signal.selectedSymbols];
  const countsByGroup = new Map<string, number>();
  for (const symbol of selectedSymbols) {
    const groupId = dataset.groupOf.get(symbol) as string;
    countsByGroup.set(groupId, (countsByGroup.get(groupId) ?? 0) + 1);
  }
  const fundedGroupCount = countsByGroup.size;
  const selectedSet = new Set(selectedSymbols);
  const symbols = [...new Set([...selectedSymbols, ...heldSymbols])].sort();
  const targets: ShareTargetRow[] = [];
  const targetBySymbol = new Map<string, number>();
  for (const symbol of symbols) {
    const groupId = dataset.groupOf.get(symbol) as string;
    const selected = selectedSet.has(symbol);
    const baseWeight = selected
      ? Math.min(
        config.maxPosition,
        Math.min(config.maxGroup, fundedGroupCount > 0 ? targetExposure / fundedGroupCount : 0) / Math.max(1, countsByGroup.get(groupId) ?? 1),
      )
      : 0;
    const risk = riskBySymbol.get(symbol) ?? null;
    const riskReason: RiskReason = risk?.riskReason ?? null;
    const forceExit = riskReason === 'HARD_STOP' || riskReason === 'TRAILING_STOP';
    const profitScale = risk?.profitScale ?? 1;
    const weight = forceExit ? 0 : baseWeight * profitScale;
    const currentQty = economicQtyOfSymbol(state, symbol);
    const priorQfq = dataset.qfqClose.get(symbol)?.[decisionSessionIndex] ?? null;
    const priorRawFen = dataset.rawCloseFen.get(symbol)?.[decisionSessionIndex] ?? null;
    let targetQty = 0;
    if (priorQfq !== null && Number.isFinite(priorQfq) && priorRawFen !== null && Number.isFinite(priorRawFen) && priorRawFen > 0) {
      const rawQuantity = Math.floor((equityFen * weight) / priorRawFen);
      targetQty = normalizeBuyQty(rawQuantity);
      if (riskReason !== null && TIER_REASONS.includes(riskReason)) {
        targetQty = Math.min(targetQty, currentQty);
      }
    }
    targetBySymbol.set(symbol, targetQty);
    const bandBreached = priorRawFen !== null && priorRawFen > 0
      && breachesAccountBand(targetQty - currentQty, priorRawFen, equityFen);
    targets.push({
      symbol,
      groupId,
      selected,
      baseWeight,
      profitScale,
      weight,
      currentQty,
      targetQty,
      deltaQty: targetQty - currentQty,
      priorQfqClose: priorQfq !== null && Number.isFinite(priorQfq) ? priorQfq : null,
      priorRawCloseFen: priorRawFen !== null && Number.isFinite(priorRawFen) ? priorRawFen : null,
      riskReason,
      bandFen: accountTradeBandFen(equityFen),
      bandBreached,
    });
  }

  // ---- intents for the next session ----
  const intents: ShareOrderIntent[] = [];
  let orderSequence = 0;
  for (const symbol of symbols) {
    const holding = state.holdings.get(symbol);
    const currentQty = holding ? integerQtyOf(economicQtyOf(holding)) ?? 0 : 0;
    const targetQty = targetBySymbol.get(symbol) ?? 0;
    const priorQfq = dataset.qfqClose.get(symbol)?.[decisionSessionIndex] ?? null;
    const priorRawFen = dataset.rawCloseFen.get(symbol)?.[decisionSessionIndex] ?? null;
    if (priorQfq === null || !Number.isFinite(priorQfq) || priorRawFen === null || !Number.isFinite(priorRawFen) || priorRawFen <= 0) continue;
    const risk = riskBySymbol.get(symbol) ?? null;
    const riskReason: RiskReason = risk?.riskReason ?? null;
    const riskSell = riskReason !== null && RISK_REASONS.includes(riskReason);
    if (targetQty < currentQty && (riskSell || targetQty === 0 || breachesAccountBand(currentQty - targetQty, priorRawFen, equityFen))) {
      const rawSell = currentQty - targetQty;
      const fullLiquidation = targetQty === 0;
      const requestedQty = fullLiquidation && LOT_RULE.oddLotFullLiquidationAllowed
        ? rawSell
        : normalizeSellQty(rawSell, currentQty);
      if (requestedQty > 0) {
        orderSequence += 1;
        intents.push({
          orderId: `intent|${state.armId}|${decisionSessionIndex}|${orderSequence}`,
          decisionSessionIndex,
          executionSessionIndex,
          symbol,
          side: 'sell',
          requestedQty,
          reasonCode: (riskReason ?? (fullLiquidation ? 'REBALANCE_EXIT' : 'REBALANCE_REDUCE')) as IntentReason,
          estimatedCostFen: 0,
          fullLiquidationIntent: fullLiquidation,
          economicQtyAtDecision: currentQty,
        });
      }
    }
    if (!riskSell && targetQty > currentQty && breachesAccountBand(targetQty - currentQty, priorRawFen, equityFen)) {
      const rawBuy = targetQty - currentQty;
      const requestedQty = normalizeBuyQty(rawBuy);
      if (requestedQty > 0) {
        orderSequence += 1;
        intents.push({
          orderId: `intent|${state.armId}|${decisionSessionIndex}|${orderSequence}`,
          decisionSessionIndex,
          executionSessionIndex,
          symbol,
          side: 'buy',
          requestedQty,
          reasonCode: 'REBALANCE_BUY',
          estimatedCostFen: 0,
          fullLiquidationIntent: false,
          economicQtyAtDecision: currentQty,
        });
      }
    }
  }

  const exposure: ShareExposureState = {
    marketBudget,
    globalRiskScale,
    localRiskScale,
    targetExposure,
    recovering,
    recoveryCounter: state.recoveryCounter,
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen,
    globalDrawdown,
    accountDrawdown,
    cooldownUntilIndex: state.cooldownUntilIndex,
    inCooldown,
    fundedGroupCount,
    countsByGroup: Object.fromEntries([...countsByGroup.entries()].sort(([left], [right]) => left.localeCompare(right))),
  };

  return {
    armId: state.armId,
    decisionSessionIndex,
    executionSessionIndex,
    decisionDate,
    executionDate,
    signalAvailable: true,
    signalReason: null,
    signal,
    heldSymbols,
    riskRows: [...riskBySymbol.values()].sort((left, right) => left.symbol.localeCompare(right.symbol)),
    targets,
    intents,
    exposure,
  };
}
