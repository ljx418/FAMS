/**
 * ARC-1 C4 signal engine — a faithful port of the frozen research engine.
 *
 * Source of truth (read-only, never modified):
 *   .equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned/
 *     changed-files/engine/dataset-adapter.mjs   -> signalAt(), group series construction
 *     changed-files/engine/execution-engine.mjs  -> target weight construction
 *     REPLAY_LOCK.json                           -> materialized candidate configs
 *
 * This module is PURE. It takes a market snapshot whose arrays are already truncated at
 * the decision date and returns the same signal and the same target weights the research
 * engine produced for the same inputs. There is no database access, no clock, no default
 * and no fallback: when a required window is unavailable the engine refuses with a named
 * reason instead of degrading to a different number.
 *
 * The simplified "daily return + overheat penalty -> clamp weight" computation that an
 * earlier revision used is gone. It was never ARC-1 and must not reappear.
 */

import { createHash } from 'node:crypto'

export type Arc1Regime = 'strong' | 'riskOn' | 'recovery' | 'riskOff'

export interface Arc1CandidateConfig {
  id: string
  topGroups: number
  stocksPerGroup: number
  exposure: Record<Arc1Regime, number>
  stopLoss: number
  trailingActivation: number
  trailingDrawdown: number
  maxPosition: number
  maxGroup: number
  portfolioBrake: number
  portfolioExit: number
  tradeBand: number
  holdTrend: boolean
  defensiveRecovery: boolean
  confirmedRecovery: boolean
  stockOverheatPenalty?: number
}

/** The two materialized ARC-1 configs this stage binds, copied verbatim from REPLAY_LOCK. */
export const ARC1_C4_CONFIG: Arc1CandidateConfig = {
  id: 'c4-overheat-only-stock-ablation',
  topGroups: 2,
  stocksPerGroup: 2,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stopLoss: 0.09,
  trailingActivation: 0.18,
  trailingDrawdown: 0.12,
  maxPosition: 0.23,
  maxGroup: 0.46,
  portfolioBrake: 0.1,
  portfolioExit: 0.16,
  tradeBand: 0.06,
  holdTrend: true,
  defensiveRecovery: true,
  confirmedRecovery: true,
  stockOverheatPenalty: 0.15,
}

export const ARC1_BASELINE_CONFIG: Arc1CandidateConfig = {
  id: 'r15-band6',
  topGroups: 2,
  stocksPerGroup: 2,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stopLoss: 0.09,
  trailingActivation: 0.18,
  trailingDrawdown: 0.12,
  maxPosition: 0.23,
  maxGroup: 0.46,
  portfolioBrake: 0.1,
  portfolioExit: 0.16,
  tradeBand: 0.06,
  holdTrend: true,
  defensiveRecovery: true,
  confirmedRecovery: true,
}

/** Config hashes as recorded in REPLAY_LOCK, asserted by the parity test. */
export const ARC1_C4_CONFIG_SHA256 = '2afdb715d90620ff9a1e66fdc9b21c3d0776114d279956b8652dfa88b2af50eb'
export const ARC1_BASELINE_CONFIG_SHA256 = 'b7f65844fdbeb586cdeb6a423fe6db86efa800da1de01590ddec68b9bcec7c89'

/** 120 sessions is the longest window the signal needs (120-session relative return). */
export const ARC1_MINIMUM_SESSION_WINDOW = 120

export class Arc1SignalUnavailable extends Error {
  constructor(public readonly reason: string, message: string) {
    super(message)
    this.name = 'Arc1SignalUnavailable'
  }
}

/**
 * Market data for one decision. Every array is aligned to `calendar` and MUST end at the
 * decision date: the builder truncates, so nothing after the decision can be read.
 */
export interface Arc1MarketSnapshot {
  calendar: string[]
  benchmarkClose: number[]
  symbols: string[]
  groupIds: string[]
  groupOf: Map<string, string>
  qfqClose: Map<string, number[]>
  volume: Map<string, number[]>
  rawClose: Map<string, number[]>
  groupSeries: Map<string, number[]>
  groupMembers: Map<string, string[]>
}

export interface Arc1HeldPosition {
  symbol: string
  quantity: number
  signalCost: number
  signalPeak: number
  tier20Filled: boolean
  tier35Filled: boolean
}

export interface Arc1StockRankRow {
  symbol: string
  groupId: string
  score: number
  baseScore: number
  overheatAdjustment: number
  eligible: boolean
  above20: boolean
  above60: boolean
  priorClose: number
  ma20: number
  ma60: number
  r20: number
  r60: number
  r120: number
  volumeRatio: number
  volatility: number
}

export interface Arc1GroupRankRow {
  groupId: string
  score: number
  eligible: boolean
}

export interface Arc1Signal {
  decisionDate: string
  executionDate: string | null
  observedUniverseCount: number
  unavailableSymbolCount: number
  breadth20: number
  breadth60: number
  regime: Arc1Regime
  benchmark: {
    priorClose: number
    ma20: number
    ma60: number
    ma120: number
    ma20Lag5: number
    ma60Lag5: number
    r20: number
    r60: number
    r120: number
  }
  groupRanks: Arc1GroupRankRow[]
  stockRanks: Arc1StockRankRow[]
  selectedGroupIds: string[]
  selectedSymbols: string[]
}

export interface Arc1TargetRow {
  symbol: string
  groupId: string
  selected: boolean
  baseWeight: number
  profitScale: number
  weight: number
  heldWeight: number
  weightDelta: number
  tradeBand: number
  tradeBandBreached: boolean
  priorQfqClose: number | null
  priorRawClose: number | null
  riskReason: string | null
}

export interface Arc1TargetPlan {
  targetExposure: number
  marketBudget: number
  globalRiskScale: number
  localRiskScale: number
  fundedGroupCount: number
  countsByGroup: Record<string, number>
  rows: Arc1TargetRow[]
  totalTargetWeight: number
}

/** Portfolio state carried forward from the model portfolio. */
export interface Arc1PortfolioState {
  equity: number
  reportingPeak: number
  localPeak: number
  recoveryCounter: number
  riskState: string
  rebuildCounter: number
  cooldownUntilDate: string | null
  holdings: Arc1HeldPosition[]
}

// ---------------------------------------------------------------------------
// Numeric primitives — identical to dataset-adapter.mjs
// ---------------------------------------------------------------------------

export const mean = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length

export const sampleStd = (values: number[]): number => {
  if (values.length < 2) return 0
  const m = values.reduce((a, b) => a + b, 0) / values.length
  return Math.sqrt(values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1))
}

/** mean of [endExclusive-length, endExclusive) */
export const ma = (values: number[], end: number, length: number): number | null =>
  (end - length < 0 ? null : mean(values.slice(end - length, end)))

/** value[index]/value[index-length]-1, or null when the window does not exist. */
export const ret = (values: number[], index: number, length: number): number | null => {
  const prior = index - length
  if (prior < 0) return null
  const a = values[prior]
  const b = values[index]
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return null
  return b / a - 1
}

/**
 * Group series: start at 100 on the first session, then multiply by 1 + the mean member
 * return. Members are sorted, exactly as the research engine builds them, because the
 * mean is order independent but the participation record is not.
 */
export function buildGroupSeries(
  symbols: string[],
  groupOf: Map<string, string>,
  qfqClose: Map<string, number[]>,
  sessionCount: number,
): { groupSeries: Map<string, number[]>; groupMembers: Map<string, string[]>; groupIds: string[] } {
  const groupIds = [...new Set(symbols.map((symbol) => groupOf.get(symbol)).filter(Boolean) as string[])].sort()
  const groupSeries = new Map<string, number[]>()
  const groupMembers = new Map<string, string[]>()
  for (const groupId of groupIds) {
    const members = symbols.filter((symbol) => groupOf.get(symbol) === groupId).sort()
    const values = new Array<number | null>(sessionCount).fill(null)
    groupMembers.set(groupId, members)
    if (members.length > 0) values[0] = 100
    for (let i = 1; i < sessionCount; i += 1) {
      const prior = i - 1
      const returns: number[] = []
      for (const symbol of members) {
        const series = qfqClose.get(symbol)
        if (!series) continue
        const a = series[prior]
        const b = series[i]
        if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) continue
        returns.push(b / a - 1)
      }
      const previous = values[prior]
      if (previous === null || returns.length === 0) continue
      values[i] = previous * (1 + returns.reduce((a, b) => a + b, 0) / returns.length)
    }
    groupSeries.set(groupId, values.map((value) => (value === null ? Number.NaN : value)))
  }
  return { groupSeries, groupMembers, groupIds }
}

// ---------------------------------------------------------------------------
// signalAt — dataset-adapter.mjs
// ---------------------------------------------------------------------------

/**
 * The signed signal for a decision session.
 *
 * A decision on session D uses information visible at the CLOSE of D, so every moving
 * average ends at executionIndex = D + 1 and includes D, and every return ends at D.
 * A stock is observable only when its whole 120-session signal, 60-session volume window
 * and 40-session volatility window are computable; breadth is taken over exactly that
 * observable set. A held symbol stays in the selection while it is above its MA60, and
 * held symbols inside the top (stocksPerGroup + 2) ranks are retained first.
 */
export function computeArc1Signal(
  snapshot: Arc1MarketSnapshot,
  decisionIndex: number,
  config: Arc1CandidateConfig,
  heldSymbols: Set<string> = new Set(),
): Arc1Signal {
  const executionIndex = decisionIndex + 1
  const benchmarkClose = snapshot.benchmarkClose

  const retAt = (values: number[], length: number): number => {
    const a = values[decisionIndex]
    const b = values[decisionIndex - length]
    if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) throw new Arc1SignalUnavailable('return_window_unavailable', 'return window unavailable')
    return a / b - 1
  }
  const maAt = (values: number[], end: number, length: number): number => {
    if (end - length < 0) throw new Arc1SignalUnavailable('average_window_unavailable', 'average window unavailable')
    const window = values.slice(end - length, end).filter((value) => Number.isFinite(value))
    if (window.length !== length) throw new Arc1SignalUnavailable('average_window_has_missing_observation', 'average window has a missing observation')
    return mean(window) as number
  }

  const benchmarkR20 = retAt(benchmarkClose, 20)
  const benchmarkR60 = retAt(benchmarkClose, 60)
  const benchmarkR120 = retAt(benchmarkClose, 120)
  const benchmarkMA20 = maAt(benchmarkClose, executionIndex, 20)
  const benchmarkMA60 = maAt(benchmarkClose, executionIndex, 60)
  const benchmarkMA120 = maAt(benchmarkClose, executionIndex, 120)
  const benchmarkMA20Lag5 = maAt(benchmarkClose, executionIndex - 5, 20)
  const benchmarkMA60Lag5 = maAt(benchmarkClose, executionIndex - 5, 60)

  const stockTechnical: Arc1StockRankRow[] = []
  for (const symbol of snapshot.symbols) {
    const closes = snapshot.qfqClose.get(symbol)
    const volumes = snapshot.volume.get(symbol)
    try {
      const priorClose = Number(closes?.[decisionIndex])
      if (!Number.isFinite(priorClose)) throw new Arc1SignalUnavailable('no_prior_close', 'no prior close')
      const ma20 = maAt(closes as number[], executionIndex, 20)
      const ma60 = maAt(closes as number[], executionIndex, 60)
      const ma20Lag5 = maAt(closes as number[], executionIndex - 5, 20)
      const r20 = retAt(closes as number[], 20)
      const r60 = retAt(closes as number[], 60)
      const r120 = retAt(closes as number[], 120)
      const vol20 = maAt(volumes as number[], executionIndex, 20)
      const vol60 = maAt(volumes as number[], executionIndex, 60)
      const close40 = (closes as number[]).slice(executionIndex - 40, executionIndex)
      if (close40.length !== 40 || close40.some((value) => !Number.isFinite(value))) throw new Arc1SignalUnavailable('no_40_session_window', 'no 40-session window')
      const dailyReturns = close40.slice(1).map((value, index) => value / close40[index] - 1)
      const volumeRatio = vol60 ? vol20 / vol60 : 1
      const baseScore = (r20 - benchmarkR20) * 0.20 + (r60 - benchmarkR60) * 0.50 + (r120 - benchmarkR120) * 0.30
        + Math.min(0.01, Math.max(-0.006, (volumeRatio - 1) * 0.006))
        - sampleStd(dailyReturns) * 0.10
      const overheatAdjustment = -(config.stockOverheatPenalty ?? 0) * Math.max(0, priorClose / ma20 - 1)
      stockTechnical.push({
        symbol,
        groupId: snapshot.groupOf.get(symbol) as string,
        score: baseScore + overheatAdjustment,
        baseScore,
        overheatAdjustment,
        eligible: priorClose > ma60 && ma20 >= ma20Lag5 && r60 > 0.05 && r120 > -0.05,
        above20: priorClose > ma20,
        above60: priorClose > ma60,
        priorClose,
        ma20,
        ma60,
        r20,
        r60,
        r120,
        volumeRatio,
        volatility: sampleStd(dailyReturns),
      })
    } catch {
      // Not observable on this session: excluded from the signal and counted, exactly
      // as the research engine does.
    }
  }

  const observedUniverseCount = stockTechnical.length
  if (observedUniverseCount === 0) throw new Arc1SignalUnavailable('no_observable_symbol', 'no symbol is observable on this session')
  const breadth20 = stockTechnical.filter((row) => row.above20).length / observedUniverseCount
  const breadth60 = stockTechnical.filter((row) => row.above60).length / observedUniverseCount
  const benchmarkPriorClose = Number(benchmarkClose[decisionIndex])
  let regime: Arc1Regime = 'riskOff'
  if (breadth60 >= 0.62 && breadth20 >= 0.58 && benchmarkPriorClose > benchmarkMA20 && benchmarkMA20 >= benchmarkMA20Lag5) regime = 'strong'
  else if (breadth60 >= 0.52 || (benchmarkPriorClose > benchmarkMA120 && benchmarkMA60 >= benchmarkMA60Lag5 && breadth60 >= 0.45)) regime = 'riskOn'
  else if ((breadth60 >= 0.42 && breadth20 >= 0.48) || (benchmarkPriorClose > benchmarkMA60 && benchmarkMA20 >= benchmarkMA20Lag5)) regime = 'recovery'

  const groupRanks = snapshot.groupIds.map((groupId) => {
    const values = snapshot.groupSeries.get(groupId) as number[]
    const r20 = retAt(values, 20)
    const r60 = retAt(values, 60)
    const r120 = retAt(values, 120)
    const ma20 = maAt(values, executionIndex, 20)
    const ma20Lag5 = maAt(values, executionIndex - 5, 20)
    const ma60 = maAt(values, executionIndex, 60)
    return {
      groupId,
      score: (r20 - benchmarkR20) * 0.20 + (r60 - benchmarkR60) * 0.50 + (r120 - benchmarkR120) * 0.30,
      eligible: Number(values[decisionIndex]) > ma60 && ma20 >= ma20Lag5 && r60 > 0.03 && r120 > -0.03,
    }
  }).sort((a, b) => b.score - a.score || a.groupId.localeCompare(b.groupId))

  const stockRanks = stockTechnical.slice().sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))
  const selectedGroupIds = groupRanks.filter((row) => row.eligible).slice(0, config.topGroups).map((row) => row.groupId)
  const selectedSymbols = selectedGroupIds.flatMap((groupId) => {
    const ordered = stockRanks.filter((row) => row.groupId === groupId
      && (config.holdTrend !== false && heldSymbols.has(row.symbol) ? row.above60 : row.eligible))
    const retained = ordered.slice(0, config.stocksPerGroup + 2)
      .filter((row) => heldSymbols.has(row.symbol)).slice(0, config.stocksPerGroup)
    const retainedSymbols = new Set(retained.map((row) => row.symbol))
    return [
      ...retained,
      ...ordered.filter((row) => !retainedSymbols.has(row.symbol)).slice(0, config.stocksPerGroup - retained.length),
    ].map((row) => row.symbol)
  })

  return {
    decisionDate: snapshot.calendar[decisionIndex],
    executionDate: snapshot.calendar[executionIndex] ?? null,
    observedUniverseCount,
    unavailableSymbolCount: snapshot.symbols.length - observedUniverseCount,
    breadth20,
    breadth60,
    regime,
    benchmark: {
      priorClose: benchmarkPriorClose,
      ma20: benchmarkMA20,
      ma60: benchmarkMA60,
      ma120: benchmarkMA120,
      ma20Lag5: benchmarkMA20Lag5,
      ma60Lag5: benchmarkMA60Lag5,
      r20: benchmarkR20,
      r60: benchmarkR60,
      r120: benchmarkR120,
    },
    groupRanks,
    stockRanks,
    selectedGroupIds,
    selectedSymbols,
  }
}

// ---------------------------------------------------------------------------
// Target weights — execution-engine.mjs
// ---------------------------------------------------------------------------

/**
 * Exposure and target weights for one decision session.
 *
 * `targetExposure` is the regime budget scaled by the portfolio risk scales, exactly as
 * the research engine computes it; `weights` distribute it over the selected symbols with
 * the maxPosition / maxGroup / per-group-count caps.
 *
 * The shadow places no order, so the quantity-level tradeBand gate of the research engine
 * is reported rather than applied: every row carries the held weight, the target weight,
 * the weight delta and whether that delta breaches the band, and nothing is executed.
 */
export function computeArc1TargetPlan(
  signal: Arc1Signal,
  config: Arc1CandidateConfig,
  state: Arc1PortfolioState,
  snapshot: Arc1MarketSnapshot,
  decisionIndex: number,
): Arc1TargetPlan {
  const recovering = config.confirmedRecovery === true && state.recoveryCounter >= 5
  const globalDrawdown = state.reportingPeak > 0 ? (state.reportingPeak - state.equity) / state.reportingPeak : 0
  let globalRiskScale = (config.defensiveRecovery && globalDrawdown >= 0.12) ? (recovering ? 0.60 : 0.35) : 1
  const accountDrawdown = state.localPeak > 0 ? (state.localPeak - state.equity) / state.localPeak : 0
  const localRiskScale = accountDrawdown >= config.portfolioBrake ? (recovering ? 0.80 : 0.50) : 1
  const marketBudget = Number(config.exposure[signal.regime] ?? 0)
  const inCooldown = state.cooldownUntilDate !== null && signal.decisionDate <= state.cooldownUntilDate
  const targetExposure = inCooldown ? 0 : marketBudget * localRiskScale * globalRiskScale

  const countsByGroup = new Map<string, number>()
  for (const symbol of signal.selectedSymbols) {
    const groupId = snapshot.groupOf.get(symbol) as string
    countsByGroup.set(groupId, (countsByGroup.get(groupId) ?? 0) + 1)
  }
  const fundedGroupCount = countsByGroup.size

  const heldBySymbol = new Map(state.holdings.map((row) => [row.symbol, row]))
  const selectedSet = new Set(signal.selectedSymbols)
  const symbols = [...new Set([...signal.selectedSymbols, ...state.holdings.map((row) => row.symbol)])].sort()

  const rows: Arc1TargetRow[] = symbols.map((symbol) => {
    const groupId = snapshot.groupOf.get(symbol) as string
    const selected = selectedSet.has(symbol)
    const baseWeight = selected
      ? Math.min(
        config.maxPosition,
        Math.min(config.maxGroup, fundedGroupCount > 0 ? targetExposure / fundedGroupCount : 0) / Math.max(1, countsByGroup.get(groupId) ?? 1),
      )
      : 0

    const holding = heldBySymbol.get(symbol)
    const priorQfq: number | undefined = snapshot.qfqClose.get(symbol)?.[decisionIndex]
    let riskReason: string | null = null
    let profitScale = 1
    let heldWeight = 0
    if (holding && priorQfq !== undefined && Number.isFinite(priorQfq)) {
      const gain = holding.signalCost > 0 ? priorQfq / holding.signalCost - 1 : 0
      const trailingDrawdown = holding.signalPeak > 0 ? priorQfq / holding.signalPeak - 1 : 0
      if (gain <= -config.stopLoss) riskReason = 'HARD_STOP'
      else if (holding.signalPeak / holding.signalCost - 1 >= config.trailingActivation && trailingDrawdown <= -config.trailingDrawdown) riskReason = 'TRAILING_STOP'
      else if (!holding.tier35Filled && gain >= 0.35) riskReason = 'PROFIT_TIER_2'
      else if (!holding.tier20Filled && gain >= 0.20) riskReason = 'PROFIT_TIER_1'
      const triggeredTierCount = Number(holding.tier20Filled === true)
        + Number(holding.tier35Filled === true)
        + Number(['PROFIT_TIER_1', 'PROFIT_TIER_2'].includes(riskReason ?? ''))
      profitScale = triggeredTierCount === 0 ? 1 : triggeredTierCount === 1 ? 0.75 : 0.5625
      const heldValue = holding.quantity * (snapshot.rawClose.get(symbol)?.[decisionIndex] ?? priorQfq)
      heldWeight = state.equity > 0 ? heldValue / state.equity : 0
    }
    const forceExit = ['HARD_STOP', 'TRAILING_STOP'].includes(riskReason ?? '')
    const weight = forceExit ? 0 : baseWeight * profitScale
    const priorRaw = snapshot.rawClose.get(symbol)?.[decisionIndex]
    return {
      symbol,
      groupId,
      selected,
      baseWeight,
      profitScale,
      weight,
      heldWeight,
      weightDelta: weight - heldWeight,
      tradeBand: config.tradeBand,
      tradeBandBreached: Math.abs(weight - heldWeight) >= config.tradeBand,
      priorQfqClose: priorQfq !== undefined && Number.isFinite(priorQfq) ? priorQfq : null,
      priorRawClose: priorRaw !== undefined && Number.isFinite(priorRaw) ? priorRaw : null,
      riskReason,
    }
  })

  return {
    targetExposure,
    marketBudget,
    globalRiskScale,
    localRiskScale,
    fundedGroupCount,
    countsByGroup: Object.fromEntries([...countsByGroup.entries()].sort(([left], [right]) => left.localeCompare(right))),
    rows,
    totalTargetWeight: rows.reduce((total, row) => total + row.weight, 0),
  }
}

/** Config hash exactly as REPLAY_LOCK records it, so drift is detectable. */
export function arc1ConfigHash(config: Arc1CandidateConfig): string {
  const payload = config as unknown as Record<string, unknown>
  const ordered: Record<string, unknown> = {}
  for (const key of Object.keys(payload).sort()) ordered[key] = payload[key]
  const exposure = ordered.exposure as Record<string, number>
  const orderedExposure: Record<string, number> = {}
  for (const key of Object.keys(exposure).sort()) orderedExposure[key] = exposure[key]
  ordered.exposure = orderedExposure
  return stableHash(ordered)
}

function stableHash(value: unknown): string {
  const canonical = (input: unknown): unknown => (Array.isArray(input)
    ? input.map(canonical)
    : input && typeof input === 'object'
      ? Object.fromEntries(Object.entries(input as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]))
      : input)
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}
