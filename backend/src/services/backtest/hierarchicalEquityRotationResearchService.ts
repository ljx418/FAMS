import { createHash } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import { equityResearchGroups, explainableEquityUniverse, type EquityResearchAsset } from './explainableEquityUniverse.js'
import { buildRelativeRotationSeries } from '../relative-rotation/relativeRotationService.js'
import { normalizeAshareOrderQuantity } from './ashareOrderQuantity.js'
import { CashActionLedger } from './cashActionLedger.js'
import type { CashActionCandidate } from './verifiedCashActions.js'
import { nextProfitTier, profitTierScale } from './profitTierPolicy.js'
import { trailingScoreMean } from './trailingScoreMean.js'
import { reentryPriceAllowed, type ReentryExit } from './reentryPriceGate.js'
import { confirmedMarketBudget } from './confirmedMarketBudget.js'
import { breadthRatio, type BreadthWeighting } from './breadthWeighting.js'

type Candle = { date: string; open: number; high: number; low: number; close: number; volume: number }
type PreparedAsset = { asset: EquityResearchAsset; candles: Candle[] }
export type ExecutionContext = { prepared: PreparedAsset[]; actions: CashActionCandidate[]; actionCoverage: Set<string>; taxReserveRate: number; verifiedNoDistribution?: (symbol: string, date: string) => boolean; captureEntryBandAudit?: boolean }
export type Params = {
  adaptiveGate?: boolean; relaxedEntry?: boolean; fundedAllocation?: boolean
  groupMode?: 'momentum' | 'rrg' | 'hybrid' | 'broad'
  stockScore?: 'balanced' | 'riskAdjusted' | 'earlyTrend'
  holdTrend?: boolean; profitTiers?: 'original' | 'delayed' | 'none'; tradeBand?: number
  fixedCalendar?: boolean; defensiveRecovery?: boolean
  calendarAnchored?: boolean
  calendarOffsetDays?: number
  scoreSmoothingDays?: number
  reentryPriceWindowDays?: number
  marketOpenConfirmationDays?: number
  breadthWeighting?: BreadthWeighting
  initialEntryBand?: number
  partialFraction?: number
  orderedProfitTiers?: boolean
  probeFraction?: number; probeConfirmDays?: number; probeConfirmGain?: number
  entryConfirmationDays?: number; reentryCooldownDays?: number
  regimeEntryGuard?: boolean
  industryHoldBuffer?: number; entryStretchCap?: number; entryAbove20?: boolean
  affordableSelection?: boolean; drawdownBudget?: boolean; confirmedRecovery?: boolean
  stable?: boolean; volatilityTarget?: number
  id: string; name: string; topGroups: number; stocksPerGroup: number; rebalanceDays: number
  exposure: { strong: number; riskOn: number; recovery: number; riskOff: number }
  stopLoss: number; trailingActivation: number; trailingDrawdown: number
  maxPosition: number; maxGroup: number; portfolioBrake: number; portfolioExit: number
}
type Holding = { qty: number; avgCost: number; peak: number; tier20: boolean; tier35: boolean; groupId: string; signalCost?: number; signalPeak?: number; entryIndex?: number; entrySignalPrice?: number; probeConfirmed?: boolean }
type Point = { date: string; equity: number; exposurePercent: number; drawdownPercent: number }

const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const std = (values: number[]) => {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}
const ma = (values: number[], endExclusive: number, length: number) => endExclusive >= length ? mean(values.slice(endExclusive - length, endExclusive)) : null
const ret = (values: number[], index: number, length: number) => index >= length ? values[index] / values[index - length] - 1 : 0
const dateKey = (value: Date) => value.toISOString().slice(0, 10)
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
// Friday anchor is absolute. A Friday holiday is handled on the next observed session.
export const calendarRebalanceSlot = (date: string, tradingDayInterval: number, offsetDays = 0) => Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse('1970-01-02T00:00:00Z') - offsetDays * 86400000) / (86400000 * 7 * Math.max(1, Math.round(tradingDayInterval / 5))))
const commission = (notional: number, side: 'buy' | 'sell') => Math.max(5, notional * .0003) + notional * .00001 + (side === 'sell' ? notional * .0005 : 0)

export const candidates: Params[] = [
  { id: 'p01', name: '均衡·3行业双龙头·周调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 5, exposure: { strong: .90, riskOn: .72, recovery: .42, riskOff: 0 }, stopLoss: .09, trailingActivation: .18, trailingDrawdown: .12, maxPosition: .18, maxGroup: .36, portfolioBrake: .10, portfolioExit: .16 },
  { id: 'p02', name: '进攻·3行业双龙头·周调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 5, exposure: { strong: .90, riskOn: .82, recovery: .55, riskOff: .10 }, stopLoss: .10, trailingActivation: .22, trailingDrawdown: .15, maxPosition: .20, maxGroup: .40, portfolioBrake: .12, portfolioExit: .20 },
  { id: 'p03', name: '防守·3行业双龙头·周调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 5, exposure: { strong: .78, riskOn: .58, recovery: .30, riskOff: 0 }, stopLoss: .08, trailingActivation: .16, trailingDrawdown: .10, maxPosition: .15, maxGroup: .32, portfolioBrake: .08, portfolioExit: .13 },
  { id: 'p04', name: '均衡·2行业双龙头·周调仓', topGroups: 2, stocksPerGroup: 2, rebalanceDays: 5, exposure: { strong: .90, riskOn: .70, recovery: .40, riskOff: 0 }, stopLoss: .09, trailingActivation: .18, trailingDrawdown: .12, maxPosition: .23, maxGroup: .46, portfolioBrake: .10, portfolioExit: .16 },
  { id: 'p05', name: '均衡·4行业单龙头·周调仓', topGroups: 4, stocksPerGroup: 1, rebalanceDays: 5, exposure: { strong: .88, riskOn: .68, recovery: .40, riskOff: 0 }, stopLoss: .09, trailingActivation: .18, trailingDrawdown: .12, maxPosition: .22, maxGroup: .24, portfolioBrake: .10, portfolioExit: .16 },
  { id: 'p06', name: '均衡·3行业双龙头·双周调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 10, exposure: { strong: .90, riskOn: .72, recovery: .42, riskOff: 0 }, stopLoss: .09, trailingActivation: .18, trailingDrawdown: .12, maxPosition: .18, maxGroup: .36, portfolioBrake: .10, portfolioExit: .16 },
  { id: 'p07', name: '进攻·2行业双龙头·双周调仓', topGroups: 2, stocksPerGroup: 2, rebalanceDays: 10, exposure: { strong: .90, riskOn: .80, recovery: .50, riskOff: .08 }, stopLoss: .11, trailingActivation: .24, trailingDrawdown: .16, maxPosition: .24, maxGroup: .48, portfolioBrake: .12, portfolioExit: .20 },
  { id: 'p08', name: '防守·4行业双龙头·双周调仓', topGroups: 4, stocksPerGroup: 2, rebalanceDays: 10, exposure: { strong: .80, riskOn: .60, recovery: .32, riskOff: 0 }, stopLoss: .08, trailingActivation: .16, trailingDrawdown: .10, maxPosition: .14, maxGroup: .28, portfolioBrake: .08, portfolioExit: .13 },
  { id: 'p09', name: '均衡·3行业单龙头·月调仓', topGroups: 3, stocksPerGroup: 1, rebalanceDays: 20, exposure: { strong: .90, riskOn: .70, recovery: .40, riskOff: 0 }, stopLoss: .10, trailingActivation: .20, trailingDrawdown: .14, maxPosition: .30, maxGroup: .32, portfolioBrake: .10, portfolioExit: .17 },
  { id: 'p10', name: '进攻·3行业双龙头·月调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 20, exposure: { strong: .90, riskOn: .80, recovery: .50, riskOff: .08 }, stopLoss: .11, trailingActivation: .24, trailingDrawdown: .16, maxPosition: .20, maxGroup: .40, portfolioBrake: .12, portfolioExit: .20 },
  { id: 'p11', name: '低换手·4行业双龙头·月调仓', topGroups: 4, stocksPerGroup: 2, rebalanceDays: 20, exposure: { strong: .85, riskOn: .65, recovery: .35, riskOff: 0 }, stopLoss: .10, trailingActivation: .20, trailingDrawdown: .14, maxPosition: .14, maxGroup: .28, portfolioBrake: .10, portfolioExit: .17 },
  { id: 'p12', name: '恢复增强·3行业双龙头·双周调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 10, exposure: { strong: .90, riskOn: .72, recovery: .58, riskOff: 0 }, stopLoss: .09, trailingActivation: .20, trailingDrawdown: .13, maxPosition: .18, maxGroup: .36, portfolioBrake: .10, portfolioExit: .16 },
  { id: 'p13', name: '中期趋势·3行业双龙头·月调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 20, exposure: { strong: .90, riskOn: .78, recovery: .48, riskOff: .08 }, stopLoss: .13, trailingActivation: .30, trailingDrawdown: .20, maxPosition: .18, maxGroup: .36, portfolioBrake: .15, portfolioExit: .24 },
  { id: 'p14', name: '中期趋势·2行业双龙头·月调仓', topGroups: 2, stocksPerGroup: 2, rebalanceDays: 20, exposure: { strong: .90, riskOn: .78, recovery: .48, riskOff: .08 }, stopLoss: .13, trailingActivation: .30, trailingDrawdown: .20, maxPosition: .24, maxGroup: .48, portfolioBrake: .15, portfolioExit: .24 },
  { id: 'p15', name: '主升浪·3行业单龙头·月调仓', topGroups: 3, stocksPerGroup: 1, rebalanceDays: 20, exposure: { strong: .90, riskOn: .80, recovery: .50, riskOff: .10 }, stopLoss: .15, trailingActivation: .35, trailingDrawdown: .22, maxPosition: .30, maxGroup: .32, portfolioBrake: .16, portfolioExit: .26 },
  { id: 'p16', name: '长趋势·3行业双龙头·40日调仓', topGroups: 3, stocksPerGroup: 2, rebalanceDays: 40, exposure: { strong: .90, riskOn: .78, recovery: .48, riskOff: .08 }, stopLoss: .14, trailingActivation: .32, trailingDrawdown: .22, maxPosition: .18, maxGroup: .36, portfolioBrake: .16, portfolioExit: .25 },
  { id: 'p17', name: '长趋势·4行业单龙头·40日调仓', topGroups: 4, stocksPerGroup: 1, rebalanceDays: 40, exposure: { strong: .90, riskOn: .76, recovery: .46, riskOff: .06 }, stopLoss: .14, trailingActivation: .32, trailingDrawdown: .22, maxPosition: .24, maxGroup: .26, portfolioBrake: .16, portfolioExit: .25 },
  { id: 'p18', name: '长趋势·4行业双龙头·40日调仓', topGroups: 4, stocksPerGroup: 2, rebalanceDays: 40, exposure: { strong: .90, riskOn: .76, recovery: .46, riskOff: .06 }, stopLoss: .14, trailingActivation: .32, trailingDrawdown: .22, maxPosition: .14, maxGroup: .28, portfolioBrake: .16, portfolioExit: .25 },
]

const stableCandidates: Params[] = [
  ...candidates,
  ...[5, 10, 20].flatMap((days) => [false, true].map((volatilityControl) => ({
    ...candidates[5], id: `stable-${days}-${volatilityControl ? 'vol' : 'base'}`, name: `稳定性候选·${days}日·${volatilityControl ? '波动预算' : '日度风控'}`,
    stable: true, rebalanceDays: days, topGroups: 3, stocksPerGroup: 2,
    exposure: { strong: .85, riskOn: .65, recovery: .35, riskOff: 0 },
    maxPosition: .18, maxGroup: .36, stopLoss: .10, trailingActivation: .20, trailingDrawdown: .12,
    portfolioBrake: .08, portfolioExit: .14, volatilityTarget: volatilityControl ? .14 : undefined,
  }))),
]

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); const mid = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2 }
export function stabilitySummary(runs: Array<{ metrics: ReturnType<typeof metrics> }>) {
  const annuals = runs.map(run => run.metrics.annualizedReturnPercent || 0)
  return { windows: runs.length, medianAnnualizedPercent: round(median(annuals)), worstAnnualizedPercent: round(Math.min(...annuals)), annualizedDispersion: round(std(annuals)), positiveWindowPercent: round(annuals.filter(value => value > 0).length / annuals.length * 100), worstDrawdownPercent: round(Math.max(...runs.map(run => run.metrics.maxDrawdownPercent))) }
}

export function metrics(curve: Point[], initialCapital = 100_000) {
  let peak = initialCapital; let maxDrawdown = 0; let previous = initialCapital
  const returns: number[] = []
  for (const point of curve) {
    peak = Math.max(peak, point.equity); maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - point.equity) / peak * 100 : 0)
    returns.push(point.equity / previous - 1); previous = point.equity
  }
  const total = curve.length ? (curve.at(-1)!.equity / initialCapital - 1) * 100 : 0
  const years = curve.length > 1 ? (Date.parse(curve.at(-1)!.date) - Date.parse(curve[0].date) + 86400000) / (365.25 * 86400000) : 0; const annualized = years >= .2 ? ((curve.at(-1)!.equity / initialCapital) ** (1 / years) - 1) * 100 : null
  const downside = returns.filter((value) => value < 0)
  return { totalReturnPercent: round(total), annualizedReturnPercent: annualized == null ? null : round(annualized), maxDrawdownPercent: round(maxDrawdown), sharpe: std(returns) ? round(mean(returns) / std(returns) * Math.sqrt(252)) : null, sortino: std(downside) ? round(mean(returns) / std(downside) * Math.sqrt(252)) : null, calmar: annualized != null && maxDrawdown ? round(annualized / maxDrawdown) : null, averageExposurePercent: round(mean(curve.map((point) => point.exposurePercent))) }
}

export function buildGroupSeries(prepared: PreparedAsset[]) {
  const result = new Map<string, number[]>()
  for (const group of equityResearchGroups) {
    const members = prepared.filter((item) => item.asset.groupId === group.id)
    const series = [100]
    for (let index = 1; index < members[0].candles.length; index += 1) series.push(series[index - 1] * (1 + mean(members.map((item) => item.candles[index].close / item.candles[index - 1].close - 1))))
    result.set(group.id, series)
  }
  return result
}

function marketRegime(benchmark: Candle[], prepared: PreparedAsset[], index: number, weighting: BreadthWeighting = 'stock') {
  const close = benchmark.map((item) => item.close); const prior = index - 1
  const m20 = ma(close, index, 20)!; const m60 = ma(close, index, 60)!; const m120 = ma(close, index, 120)!
  const m20p = ma(close, index - 5, 20)!; const m60p = ma(close, index - 5, 60)!
  const breadth60 = breadthRatio(prepared.map((item) => {
    const values = item.candles.map((row) => row.close)
    return { groupId: item.asset.groupId, above: values[prior] > ma(values, index, 60)! }
  }), weighting)
  const breadth20 = breadthRatio(prepared.map((item) => {
    const values = item.candles.map((row) => row.close)
    return { groupId: item.asset.groupId, above: values[prior] > ma(values, index, 20)! }
  }), weighting)
  if (breadth60 >= .62 && breadth20 >= .58 && close[prior] > m20 && m20 >= m20p) return 'strong' as const
  if (breadth60 >= .52 || (close[prior] > m120 && m60 >= m60p && breadth60 >= .45)) return 'riskOn' as const
  if ((breadth60 >= .42 && breadth20 >= .48) || (close[prior] > m60 && m20 >= m20p)) return 'recovery' as const
  return 'riskOff' as const
}

const rrgCaches = new WeakMap<Map<string, number[]>, Map<string, Map<string, { relativeTrend: number; relativeMomentum: number; quadrant: string }>>>()
function ranks(prepared: PreparedAsset[], groupSeries: Map<string, number[]>, benchmark: Candle[], index: number) {
  let rrg = rrgCaches.get(groupSeries)
  if (!rrg) {
    rrg = new Map()
    for (const [id, values] of groupSeries) {
      const result = buildRelativeRotationSeries(values.map((close, i) => ({ date: benchmark[i].date, close })), benchmark, 'daily')
      rrg.set(id, new Map(result.points.map(point => [point.date, point])))
    }
    rrgCaches.set(groupSeries, rrg)
  }
  const b = benchmark.map((item) => item.close); const prior = index - 1
  const groupRanks = equityResearchGroups.map((group) => {
    const s = groupSeries.get(group.id)!; const r20 = ret(s, prior, 20); const r60 = ret(s, prior, 60); const r120 = ret(s, prior, 120)
    const score = (r20 - ret(b, prior, 20)) * .20 + (r60 - ret(b, prior, 60)) * .50 + (r120 - ret(b, prior, 120)) * .30
    const eligible = s[prior] > ma(s, index, 60)! && ma(s, index, 20)! >= ma(s, index - 5, 20)! && r60 > .03 && r120 > -.03
    return { groupId: group.id, groupName: group.name, score, eligible, above60: s[prior] > ma(s, index, 60)!, rrg: rrg.get(group.id)?.get(benchmark[prior].date), return20Percent: round(r20 * 100), return60Percent: round(r60 * 100), relative60Percent: round((r60 - ret(b, prior, 60)) * 100) }
  }).sort((left, right) => right.score - left.score)
  const stocks = prepared.map((item) => {
    const c = item.candles.map((row) => row.close); const v = item.candles.map((row) => row.volume); const r20 = ret(c, prior, 20); const r60 = ret(c, prior, 60); const r120 = ret(c, prior, 120)
    const vol20 = mean(v.slice(index - 20, index)); const vol60 = mean(v.slice(index - 60, index)); const volumeRatio = vol60 ? vol20 / vol60 : 1
    const daily = c.slice(index - 40, index).map((value, offset, arr) => offset ? value / arr[offset - 1] - 1 : 0).slice(1)
    const score = (r20 - ret(b, prior, 20)) * .20 + (r60 - ret(b, prior, 60)) * .50 + (r120 - ret(b, prior, 120)) * .30 + Math.min(.01, Math.max(-.006, (volumeRatio - 1) * .006)) - std(daily) * .10
    const eligible = c[prior] > ma(c, index, 60)! && ma(c, index, 20)! >= ma(c, index - 5, 20)! && r60 > .05 && r120 > -.05
    return { asset: item.asset, score, eligible, above60: c[prior] > ma(c, index, 60)!, above20: c[prior] > ma(c, index, 20)!, return120: r120, volatility: std(daily), stretch20: c[prior] / ma(c, index, 20)! - 1, return20Percent: round(r20 * 100), return60Percent: round(r60 * 100), relative60Percent: round((r60 - ret(b, prior, 60)) * 100), volumeRatio: round(volumeRatio), close: c[prior] }
  })
  return { groupRanks, stocks }
}

const signalCaches = new WeakMap<PreparedAsset[], Map<string, { regime: ReturnType<typeof marketRegime>; ranked: ReturnType<typeof ranks> }>>()
function signalAt(prepared: PreparedAsset[], benchmark: Candle[], groupSeries: Map<string, number[]>, index: number, weighting: BreadthWeighting = 'stock') {
  let cache = signalCaches.get(prepared); if (!cache) { cache = new Map(); signalCaches.set(prepared, cache) }
  const key = `${weighting}:${index}`
  let signal = cache.get(key)
  if (!signal) { signal = { regime: marketRegime(benchmark, prepared, index, weighting), ranked: ranks(prepared, groupSeries, benchmark, index) }; cache.set(key, signal) }
  return signal
}

export function simulate(prepared: PreparedAsset[], benchmark: Candle[], groupSeries: Map<string, number[]>, params: Params, start: number, end: number, slippageBps = 5, execution?: ExecutionContext) {
  const weighting = params.breadthWeighting ?? 'stock'
  if (params.initialEntryBand != null && (!Number.isFinite(params.initialEntryBand) || params.initialEntryBand < 0 || params.initialEntryBand > 1)) throw new Error('Invalid initial entry band')
  if (weighting !== 'stock' && weighting !== 'industry') throw new Error('Invalid breadth weighting')
  const smoothingDays = params.scoreSmoothingDays ?? 1
  const reentryWindow = params.reentryPriceWindowDays ?? 0
  const marketConfirmation = params.marketOpenConfirmationDays ?? 1
  if (!Number.isInteger(marketConfirmation) || marketConfirmation < 1 || (marketConfirmation > 1 && (start - marketConfirmation < 120 || params.adaptiveGate))) throw new Error('Invalid market confirmation history or unsupported adaptive gate')
  if (!Number.isInteger(reentryWindow) || reentryWindow < 0) throw new Error('Invalid reentry price window')
  if (!Number.isInteger(smoothingDays) || smoothingDays < 1 || (smoothingDays > 1 && start - smoothingDays < 120)) throw new Error('Invalid score smoothing window or insufficient warmup')
  if (smoothingDays > 1 && ((params.stockScore && params.stockScore !== 'balanced') || params.groupMode === 'rrg')) throw new Error('Score smoothing requires momentum group and balanced stock scoring')
  const signalPrepared = prepared
  const signalBySymbol = new Map(prepared.map(x => [x.asset.symbol, x]))
  if (execution) {
    if (execution.prepared.length !== prepared.length || execution.prepared.some((x, i) => x.asset.symbol !== prepared[i].asset.symbol || x.candles.length !== benchmark.length || x.candles.some((c, j) => c.date !== benchmark[j].date))) throw new Error('Execution prices must align exactly with signal universe/calendar')
    prepared = execution.prepared
  }
  const executionBySymbol = new Map(prepared.map(x => [x.asset.symbol, x]))
  const ledger = execution ? new CashActionLedger(execution.actions, execution.taxReserveRate) : null
  const covered = (symbol: string, date: string) => !execution || execution.actionCoverage.has(symbol) || execution.verifiedNoDistribution?.(symbol, date)
  const boughtToday = new Map<string, number>()
  const priorPrice = (symbol: string, index: number) => executionBySymbol.get(symbol)!.candles[index - 1].close
  const targetShares = (symbol: string, budget: number, index: number) => execution ? normalizeAshareOrderQuantity(symbol, 'buy', budget / priorPrice(symbol, index)) : Math.floor(budget / priorPrice(symbol, index) / 100) * 100
  const partialFraction = params.partialFraction ?? .25
  const initialCapital = 100_000; let cash = initialCapital; let equityPeak = initialCapital; let portfolioCooldownUntil = -1; let totalFees = 0; let turnover = 0; let realizedProfit = 0; let realizedLoss = 0; let completedSales = 0; let wins = 0
  const holdings = new Map<string, Holding>(); const cooldown = new Map<string, number>(); const curve: Point[] = []; const trades: any[] = []; const dailySelection: any[] = []
  const entryConfirmation = new Map<string, number>()
  const entryBandAudit: Array<{ date: string; symbol: string; name: string; groupId: string; targetQuantity: number; priorClose: number; targetNotional: number; accountEquity: number; threshold: number; cashBefore: number; blockedByBand: boolean; filledQuantity: number }> = []
  const reentryExits = new Map<string, ReentryExit>()
  const canReenter = (symbol: string, index: number) => reentryPriceAllowed(reentryExits.get(symbol), index, signalBySymbol.get(symbol)!.candles[index - 1].close, reentryWindow)
  const groupContribution = new Map<string, number>()
  let reportingPeak = initialCapital
  let recoveryConfirmationDays = 0
  const groupValue = (groupId: string, index: number) => (ledger?.receivable(groupId) || 0) + prepared.filter(item => item.asset.groupId === groupId).reduce((sum, item) => sum + (holdings.get(item.asset.symbol)?.qty || 0) * item.candles[index].close, 0)
  const groupCashFlows = new Map<string, number>()
  const exposureAudit = { days: 0, riskOffDays: 0, portfolioCooldownDays: 0, permanentThrottleDays: 0, localThrottleDays: 0, marketBudgetTotal: 0,
    rebalances: [] as Array<{ date: string; marketBudgetPercent: number; riskBudgetPercent: number; allocatedPercent: number; lotRoundedPercent: number; selectedStocks: number; unaffordableStocks: number }> }
  const valueAt = (index: number, priceKey: 'open' | 'close') => cash + (ledger?.receivable() || 0) + prepared.reduce((sum, item) => sum + (holdings.get(item.asset.symbol)?.qty || 0) * item.candles[index][priceKey], 0)
  const sell = (item: PreparedAsset, index: number, quantity: number, reason: string) => {
    const holding = holdings.get(item.asset.symbol); if (!holding || quantity <= 0) return
    if (item.candles[index].volume <= 0) return
    const available = holding.qty - (execution ? boughtToday.get(item.asset.symbol) || 0 : 0)
    const qty = execution ? normalizeAshareOrderQuantity(item.asset.symbol, 'sell', Math.min(quantity, available), available) : Math.min(holding.qty, Math.floor(quantity / 100) * 100); if (qty <= 0) return
    const price = item.candles[index].open * (1 - slippageBps / 10_000); const notional = qty * price; const fee = commission(notional, 'sell'); const pnl = notional - fee - qty * holding.avgCost
    cash += notional - fee; totalFees += fee; turnover += notional; completedSales += 1
    if (pnl >= 0) { realizedProfit += pnl; wins += 1 } else realizedLoss += Math.abs(pnl)
    groupCashFlows.set(holding.groupId, (groupCashFlows.get(holding.groupId) || 0) + notional - fee)
    holding.qty -= qty; trades.push({ date: item.candles[index].date, symbol: item.asset.symbol, name: item.asset.name, side: 'sell', quantity: qty, price: round(price, 3), reason, realizedPnl: round(pnl, 2) })
    if (holding.qty <= 0) {
      holdings.delete(item.asset.symbol)
      if (reentryWindow) reentryExits.set(item.asset.symbol, { index, signalClose: signalBySymbol.get(item.asset.symbol)!.candles[index - 1].close })
      if (reason === '行业或个股跌出准入' && params.reentryCooldownDays) cooldown.set(item.asset.symbol, index + params.reentryCooldownDays)
    }
  }
  const buyTo = (item: PreparedAsset, index: number, desiredQty: number, reason: string) => {
    if (item.candles[index].volume <= 0) return
    const current = holdings.get(item.asset.symbol)
    if (!current && !canReenter(item.asset.symbol, index)) return
    const normalizeBuy = (quantity: number) => execution ? normalizeAshareOrderQuantity(item.asset.symbol, 'buy', quantity) : Math.max(0, Math.floor(quantity / 100) * 100)
    let qty = normalizeBuy(desiredQty - (current?.qty || 0)); if (!qty) return
    if (!covered(item.asset.symbol, item.candles[index].date)) throw new Error(`Missing corporate action universe coverage: ${item.asset.symbol}; orderDate=${item.candles[index].date}`)
    const price = item.candles[index].open * (1 + slippageBps / 10_000)
    let notional = qty * price; let fee = commission(notional, 'buy')
    while (qty > 0 && cash < notional + fee) { qty = normalizeBuy(qty - (execution && item.asset.symbol.startsWith('688') ? 1 : 100)); notional = qty * price; fee = commission(notional, 'buy') }
    if (!qty) return
    const oldQty = current?.qty || 0; const oldCost = current?.avgCost || 0
    const holding: Holding = current || { qty: 0, avgCost: 0, peak: price, tier20: false, tier35: false, groupId: item.asset.groupId }
    if (!current && params.probeFraction != null) {
      holding.entryIndex = index
      holding.entrySignalPrice = signalBySymbol.get(item.asset.symbol)!.candles[index].open * (1 + slippageBps / 10_000)
      holding.probeConfirmed = false
    }
    if (execution) {
      const signalPrice = signalBySymbol.get(item.asset.symbol)!.candles[index].open * (1 + slippageBps / 10_000)
      holding.signalCost = ((holding.signalCost || 0) * oldQty + qty * signalPrice + fee * signalPrice / price) / (oldQty + qty)
      holding.signalPeak = Math.max(holding.signalPeak || signalPrice, signalPrice)
      boughtToday.set(item.asset.symbol, (boughtToday.get(item.asset.symbol) || 0) + qty)
    }
    holding.avgCost = (oldCost * oldQty + notional + fee) / (oldQty + qty); holding.qty = oldQty + qty; holding.peak = Math.max(holding.peak, price); holdings.set(item.asset.symbol, holding)
    if (!current) reentryExits.delete(item.asset.symbol)
    cash -= notional + fee; totalFees += fee; turnover += notional; trades.push({ date: item.candles[index].date, symbol: item.asset.symbol, name: item.asset.name, side: 'buy', quantity: qty, price: round(price, 3), reason, realizedPnl: null })
    groupCashFlows.set(item.asset.groupId, (groupCashFlows.get(item.asset.groupId) || 0) - notional - fee)
  }

  for (let index = start; index <= end; index += 1) {
    boughtToday.clear()
    for (const [symbol, holding] of holdings) if (holding.qty > 0 && !covered(symbol, benchmark[index].date)) throw new Error(`Expired corporate action evidence: ${symbol}; holdingDate=${benchmark[index].date}`)
    const openingGroupValues = new Map(equityResearchGroups.map(group => [group.id, groupValue(group.id, index - 1)]))
    groupCashFlows.clear()
    for (const [symbol, until] of cooldown) if (until < index) cooldown.delete(symbol)
    const priorEquity = valueAt(index - 1, 'close')
    ledger?.open(benchmark[index].date, holdings)
    if (index === portfolioCooldownUntil + 1) equityPeak = priorEquity
    equityPeak = Math.max(equityPeak, priorEquity); const accountDd = equityPeak ? (equityPeak - priorEquity) / equityPeak : 0
    if (accountDd >= params.portfolioExit && index > portfolioCooldownUntil) portfolioCooldownUntil = index + 20
    for (const item of prepared) {
      const holding = holdings.get(item.asset.symbol); if (!holding) continue
      const priorClose = (execution ? signalBySymbol.get(item.asset.symbol)! : item).candles[index - 1].close
      if (execution) holding.signalPeak = Math.max(holding.signalPeak!, priorClose)
      else holding.peak = Math.max(holding.peak, priorClose)
      const riskCost = execution ? holding.signalCost! : holding.avgCost
      const riskPeak = execution ? holding.signalPeak! : holding.peak
      const gain = priorClose / riskCost - 1; const trailing = priorClose / riskPeak - 1
      const profitTier = nextProfitTier(holding, gain, params.profitTiers, params.orderedProfitTiers)
      if (gain <= -params.stopLoss) { sell(item, index, holding.qty, '个股硬止损'); cooldown.set(item.asset.symbol, index + 10) }
      else if (riskPeak / riskCost - 1 >= params.trailingActivation && trailing <= -params.trailingDrawdown) { sell(item, index, holding.qty, '主升浪移动止盈'); cooldown.set(item.asset.symbol, index + 5) }
      else if (profitTier) { const before = holding.qty; sell(item, index, holding.qty * partialFraction, profitTier === 1 ? '第一档分批止盈' : '第二档分批止盈'); const left = holdings.get(item.asset.symbol); if (left && left.qty < before) { if (profitTier === 1) left.tier20 = true; else left.tier35 = true } }
    }

    const signal = signalAt(signalPrepared, benchmark, groupSeries, index, weighting)
    for (const row of signal.ranked.stocks) entryConfirmation.set(row.asset.symbol, row.eligible ? (entryConfirmation.get(row.asset.symbol) || 0) + 1 : 0)
    const breadth = breadthRatio(signal.ranked.stocks.map(row => ({ groupId: row.asset.groupId, above: row.above60 })), weighting)
    recoveryConfirmationDays = breadth >= .60 && signal.regime !== 'riskOff' ? recoveryConfirmationDays + 1 : 0
    const effectiveRegime = params.adaptiveGate ? (breadth >= .60 ? 'strong' : breadth >= .45 ? 'riskOn' : breadth >= .30 ? 'recovery' : 'riskOff') : signal.regime
    const marketBudget = marketConfirmation > 1 ? confirmedMarketBudget(Array.from({ length: marketConfirmation }, (_, offset) => params.exposure[signalAt(signalPrepared, benchmark, groupSeries, index - offset, weighting).regime])) : params.exposure[effectiveRegime]
    // Protective reductions are daily for V3; additions retain their scheduled rebalance.
    const globalDrawdown = (reportingPeak - priorEquity) / reportingPeak
    const recovering = params.confirmedRecovery && recoveryConfirmationDays >= 5
    const globalRiskScale = params.drawdownBudget ? Math.max(0, Math.min(1, (.20 - globalDrawdown) / .10)) : params.defensiveRecovery && globalDrawdown >= .12 ? (recovering ? .60 : .35) : 1
    const localRiskScale = accountDd >= params.portfolioBrake ? (params.drawdownBudget ? 1 : recovering ? .80 : .5) : 1
    exposureAudit.days += 1; exposureAudit.riskOffDays += effectiveRegime === 'riskOff' ? 1 : 0
    exposureAudit.portfolioCooldownDays += index <= portfolioCooldownUntil ? 1 : 0
    exposureAudit.permanentThrottleDays += globalRiskScale < 1 ? 1 : 0
    exposureAudit.localThrottleDays += accountDd >= params.portfolioBrake ? 1 : 0
    exposureAudit.marketBudgetTotal += marketBudget * 100
    const dailyCap = params.stable ? marketBudget * localRiskScale * globalRiskScale : 1
    if (params.stable && priorEquity > 0 && (priorEquity - cash) / priorEquity > dailyCap + .03) {
      const scale = dailyCap * priorEquity / Math.max(1, priorEquity - cash)
      for (const item of prepared) { const holding = holdings.get(item.asset.symbol); if (holding) sell(item, index, holding.qty * (1 - scale), '每日总仓位风险收缩') }
    }
    const scheduledRebalance = params.calendarAnchored
      ? calendarRebalanceSlot(benchmark[index].date, params.rebalanceDays, params.calendarOffsetDays) > calendarRebalanceSlot(benchmark[index - 1].date, params.rebalanceDays, params.calendarOffsetDays)
      : (params.fixedCalendar ? index : index - start) % params.rebalanceDays === 0
    if (scheduledRebalance || index === start || accountDd >= params.portfolioExit || index === portfolioCooldownUntil + 1) {
      const history = smoothingDays > 1 ? Array.from({ length: smoothingDays }, (_, offset) => signalAt(signalPrepared, benchmark, groupSeries, index - offset, weighting).ranked) : null
      const ranked = history ? {
        groupRanks: trailingScoreMean(history.map(row => row.groupRanks), row => row.groupId),
        stocks: trailingScoreMean(history.map(row => row.stocks), row => row.asset.symbol),
      } : signal.ranked
      const regime = effectiveRegime
      let targetExposure = marketBudget
      if (index <= portfolioCooldownUntil) targetExposure = 0
      else targetExposure *= localRiskScale
      targetExposure *= globalRiskScale
      const sectorEligible = (row: typeof ranked.groupRanks[number]) => {
        if (params.groupMode === 'broad') return true
        const trend = params.relaxedEntry ? row.above60 && row.return60Percent > 0 : row.eligible
        const rotation = row.rrg?.quadrant === 'leading' || row.rrg?.quadrant === 'improving'
        return params.groupMode === 'rrg' ? row.above60 && rotation : params.groupMode === 'hybrid' ? trend && rotation : trend
      }
      const groupOrder = [...ranked.groupRanks].sort((a, b) => params.groupMode === 'rrg' ? ((b.rrg?.relativeTrend || 100) + (b.rrg?.relativeMomentum || 100) * 3) - ((a.rrg?.relativeTrend || 100) + (a.rrg?.relativeMomentum || 100) * 3) : b.score - a.score)
      const eligibleGroups = groupOrder.filter(sectorEligible)
      const heldGroups = new Set([...holdings.values()].map(x => x.groupId))
      const retainedGroups = params.industryHoldBuffer ? eligibleGroups.slice(0, params.topGroups + params.industryHoldBuffer).filter(x => heldGroups.has(x.groupId)).slice(0, params.topGroups) : []
      const selectedGroups = [...retainedGroups, ...eligibleGroups.filter(x => !retainedGroups.includes(x)).slice(0, params.topGroups - retainedGroups.length)]
      if (params.volatilityTarget) {
        const recentReturns = curve.slice(-21).map((point, offset, points) => offset ? point.equity / points[offset - 1].equity - 1 : 0).slice(1)
        const realizedVol = std(recentReturns) * Math.sqrt(252)
        if (realizedVol > params.volatilityTarget) targetExposure *= params.volatilityTarget / realizedVol
      }
      const selections = selectedGroups.flatMap((group) => {
        const stockEligible = (row: typeof ranked.stocks[number]) => {
          if (!holdings.has(row.asset.symbol) && !canReenter(row.asset.symbol, index)) return false
          if (params.holdTrend && holdings.has(row.asset.symbol)) return row.above60
          if (params.entryStretchCap != null && row.stretch20 > params.entryStretchCap) return false
          if (params.entryAbove20 && (!row.above20 || row.return20Percent <= 0)) return false
          if (params.regimeEntryGuard && regime !== 'strong' && (!row.above20 || row.return20Percent <= 0 || row.stretch20 > .12)) return false
          return params.relaxedEntry ? row.above60 && row.return20Percent > 0 && row.return60Percent > 0 : row.eligible
        }
        const score = (row: typeof ranked.stocks[number]) => params.stockScore === 'riskAdjusted' ? (row.return60Percent / 100 * .6 + row.return120 * .4) / Math.max(.01, row.volatility) : params.stockScore === 'earlyTrend' ? row.return20Percent * .006 + row.return60Percent * .003 + row.return120 * .1 - Math.max(0, row.stretch20 - .15) : row.score
        const perStockBudget = priorEquity * Math.min(params.maxPosition, params.maxGroup / params.stocksPerGroup, targetExposure / Math.max(1, selectedGroups.length) / params.stocksPerGroup)
        const ordered = ranked.stocks.filter((row) => row.asset.groupId === group.groupId && stockEligible(row) && (holdings.has(row.asset.symbol) || (entryConfirmation.get(row.asset.symbol) || 0) >= (params.entryConfirmationDays || 0)) && !cooldown.has(row.asset.symbol) && (!params.affordableSelection || holdings.has(row.asset.symbol) || priorPrice(row.asset.symbol, index) * (execution && row.asset.symbol.startsWith('688') ? 200 : 100) <= perStockBudget)).sort((a, b) => score(b) - score(a))
        const retained = ordered.slice(0, params.stocksPerGroup + 2).filter((row) => holdings.has(row.asset.symbol)).slice(0, params.stocksPerGroup)
        return [...retained, ...ordered.filter((row) => !retained.includes(row)).slice(0, params.stocksPerGroup - retained.length)]
      })
      const groupCounts = new Map<string, number>(); for (const row of selections) groupCounts.set(row.asset.groupId, (groupCounts.get(row.asset.groupId) || 0) + 1)
      const selectedSymbols = new Set(selections.map((row) => row.asset.symbol)); const equity = priorEquity
      const weights = new Map<string, number>()
      for (const row of selections) {
        const fundedGroups = params.stable || params.fundedAllocation ? groupCounts.size : selectedGroups.length
        const groupWeight = Math.min(params.maxGroup, fundedGroups ? targetExposure / fundedGroups : 0)
        const weight = Math.min(params.maxPosition, groupWeight / (groupCounts.get(row.asset.groupId) || 1))
        const holding = holdings.get(row.asset.symbol); const profitScale = profitTierScale(holding, partialFraction, params.orderedProfitTiers)
        let probeScale = 1
        if (params.probeFraction != null) {
          if (holding && !holding.probeConfirmed && index - holding.entryIndex! >= (params.probeConfirmDays ?? 5) && row.above20 && signalBySymbol.get(row.asset.symbol)!.candles[index - 1].close >= holding.entrySignalPrice! * (1 + (params.probeConfirmGain ?? .03))) holding.probeConfirmed = true
          probeScale = holding?.probeConfirmed ? 1 : params.probeFraction
        }
        weights.set(row.asset.symbol, weight * profitScale * probeScale)
      }
      const roundLots = selections.map(row => {
        const weight = weights.get(row.asset.symbol) || 0
        const quantity = targetShares(row.asset.symbol, equity * weight, index)
        return { weight, roundedValue: (execution ? normalizeAshareOrderQuantity(row.asset.symbol, 'buy', quantity) : quantity) * priorPrice(row.asset.symbol, index) }
      })
      exposureAudit.rebalances.push({ date: benchmark[index].date, marketBudgetPercent: marketBudget * 100, riskBudgetPercent: targetExposure * 100,
        allocatedPercent: [...weights.values()].reduce((sum, weight) => sum + weight, 0) * 100, lotRoundedPercent: equity > 0 ? roundLots.reduce((sum, row) => sum + row.roundedValue, 0) / equity * 100 : 0,
        selectedStocks: selections.length, unaffordableStocks: roundLots.filter(row => row.weight > 0 && row.roundedValue === 0).length })
      for (const item of prepared) {
        const holding = holdings.get(item.asset.symbol); if (!holding) continue
        const targetQty = selectedSymbols.has(item.asset.symbol) ? targetShares(item.asset.symbol, equity * (weights.get(item.asset.symbol) || 0), index) : 0
        if (targetQty < holding.qty && (targetQty === 0 || (holding.qty - targetQty) * item.candles[index - 1].close >= equity * (params.tradeBand || 0))) sell(item, index, holding.qty - targetQty, targetQty ? '轮动降权' : '行业或个股跌出准入')
      }
      for (const row of selections) {
        const item = prepared.find((entry) => entry.asset.symbol === row.asset.symbol)!; const targetQty = targetShares(item.asset.symbol, equity * (weights.get(row.asset.symbol) || 0), index)
        const currentQty = holdings.get(row.asset.symbol)?.qty || 0
        const notionalDelta = (targetQty - currentQty) * item.candles[index - 1].close
        const bandThreshold = equity * (currentQty === 0 ? (params.initialEntryBand ?? params.tradeBand ?? 0) : (params.tradeBand || 0))
        const audit = execution?.captureEntryBandAudit && currentQty === 0 && targetQty > 0 ? {
          date: benchmark[index].date, symbol: item.asset.symbol, name: item.asset.name, groupId: item.asset.groupId,
          targetQuantity: targetQty, priorClose: item.candles[index - 1].close, targetNotional: notionalDelta,
          accountEquity: equity, threshold: bandThreshold, cashBefore: cash,
          blockedByBand: notionalDelta < bandThreshold, filledQuantity: 0,
        } : null
        if (notionalDelta >= bandThreshold) buyTo(item, index, targetQty, '大盘门开启→强行业→强个股')
        if (audit) { audit.filledQuantity = holdings.get(row.asset.symbol)?.qty || 0; entryBandAudit.push(audit) }
      }
      dailySelection.push({ date: benchmark[index].date, regime, targetExposurePercent: round(targetExposure * 100), accountDrawdownPercent: round(accountDd * 100), groups: selectedGroups, stocks: selections.map((row) => ({ ...row, score: round(row.score * 100) })) })
    }
    ledger?.recordClose(benchmark[index].date, holdings)
    for (const receipt of ledger?.settleClose(benchmark[index].date) || []) {
      cash += receipt.amount
      groupCashFlows.set(receipt.groupId, (groupCashFlows.get(receipt.groupId) || 0) + receipt.amount)
    }
    const equity = valueAt(index, 'close'); equityPeak = Math.max(equityPeak, equity); const exposureValue = prepared.reduce((sum, item) => sum + (holdings.get(item.asset.symbol)?.qty || 0) * item.candles[index].close, 0)
    for (const group of equityResearchGroups) groupContribution.set(group.id, (groupContribution.get(group.id) || 0) + groupValue(group.id, index) - (openingGroupValues.get(group.id) || 0) + (groupCashFlows.get(group.id) || 0))
    reportingPeak = Math.max(reportingPeak, equity)
    curve.push({ date: benchmark[index].date, equity: round(equity, 2), exposurePercent: round(equity ? exposureValue / equity * 100 : 0), drawdownPercent: round((reportingPeak - equity) / reportingPeak * 100) })
  }
  const resultMetrics = { ...metrics(curve), tradeCount: trades.length, completedSales, winRatePercent: completedSales ? round(wins / completedSales * 100) : null, profitFactor: realizedLoss ? round(realizedProfit / realizedLoss) : realizedProfit > 0 ? null : 0, totalFees: round(totalFees, 2), turnoverPercent: round(turnover / initialCapital * 100) }
  return { curve, metrics: resultMetrics, trades, selections: dailySelection, latestSelection: dailySelection.at(-1) || null, exposureAudit, ...(execution?.captureEntryBandAudit ? { entryBandAudit } : {}), ...(execution ? { executionDiagnostics: { status: 'diagnostic_not_execution_validated', taxReserveRate: execution.taxReserveRate, cashActionAudit: ledger!.audit, endingCash: cash, receivable: ledger!.receivable(), limitations: ['未验证涨跌停成交条件、历史风险警示状态及停牌原因', '20%税金预留不是FIFO差别化税款模型', '现金按派息日收盘计入，次日可用', '供应商未复权价格与全池公司行动完整性尚未独立验证'] } } : {}), groupContribution: equityResearchGroups.map((group) => ({ groupId: group.id, groupName: group.name, pnl: round(groupContribution.get(group.id) || 0) })).sort((a, b) => b.pnl - a.pnl) }
}

function passiveCurve(prepared: PreparedAsset[], benchmark: Candle[], start: number, end: number, kind: 'benchmark' | 'universe') {
  const initial = 100_000; const cash = 10_000; const invested = 90_000; const base = kind === 'benchmark' ? benchmark[start].open : 1
  const stockBases = prepared.map((item) => item.candles[start].open)
  const curve: Point[] = []; let peak = initial
  for (let index = start; index <= end; index += 1) {
    const ratio = kind === 'benchmark' ? benchmark[index].close / base : mean(prepared.map((item, i) => item.candles[index].close / stockBases[i]))
    const equity = cash + invested * ratio; peak = Math.max(peak, equity); curve.push({ date: benchmark[index].date, equity: round(equity, 2), exposurePercent: 90, drawdownPercent: round((peak - equity) / peak * 100) })
  }
  return { curve, metrics: metrics(curve) }
}

class HierarchicalEquityRotationResearchService {
  private async load(symbol: string, benchmark = false, asOf?: string) {
    const rows = await prisma.marketBarCanonical.findMany({ where: { symbol, market: 'CN', timeframe: '1d', adjustType: benchmark ? 'none' : 'qfq', dataVersion: benchmark ? 'benchmark.price_index.v1' : 'canonical.qfq.v1', ...(asOf ? { tradeDate: { lt: new Date(Date.parse(`${asOf}T00:00:00Z`) + 86400000) } } : {}) }, orderBy: { tradeDate: 'asc' } })
    return rows.map((row) => ({ date: dateKey(row.tradeDate), open: Number(row.openPrice || row.closePrice), high: Number(row.highPrice || row.closePrice), low: Number(row.lowPrice || row.closePrice), close: Number(row.closePrice), volume: Number(row.volume || 0) })).filter((row) => [row.open, row.high, row.low, row.close].every((value) => Number.isFinite(value) && value > 0))
  }

  async prepareData(asOf?: string) {
    if (asOf && (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(`${asOf}T00:00:00Z`)) || new Date(`${asOf}T00:00:00Z`).toISOString().slice(0, 10) !== asOf)) throw new Error('Invalid research asOf date; expected YYYY-MM-DD')
    const [benchmarkRaw, ...assetsRaw] = await Promise.all([this.load('000300.SH', true, asOf), ...explainableEquityUniverse.map(async (asset) => ({ asset, candles: await this.load(asset.symbol, false, asOf) }))])
    const commonEnd = [benchmarkRaw.at(-1)?.date || '', ...assetsRaw.map((item) => item.candles.at(-1)?.date || '')].sort()[0]
    if (!commonEnd) throw new Error('没有100只股票与沪深300的共同回测区间')
    const target = new Date(`${commonEnd}T00:00:00Z`); target.setUTCFullYear(target.getUTCFullYear() - 3); const startTarget = dateKey(target)
    const benchmarkDates = benchmarkRaw.filter((row) => row.date <= commonEnd).map((row) => row.date)
    const selectedDates = benchmarkDates.filter((date) => date >= startTarget); if (selectedDates.length < 700) throw new Error(`三年基准交易日不足700日：${selectedDates.length}`)
    const warmupStart = benchmarkDates.indexOf(selectedDates[0]); const dates = benchmarkDates.slice(Math.max(0, warmupStart - 160)); const dateIndex = new Map(dates.map((date, index) => [date, index]))
    const align = (rows: Candle[]) => {
      const map = new Map(rows.map((row) => [row.date, row])); let prior = rows.filter((row) => row.date <= dates[0]).at(-1)
      return dates.map((date) => {
        const exact = map.get(date); if (exact) { prior = exact; return exact }
        if (!prior) throw new Error(`行情在${date}之前缺少预热数据`)
        return { date, open: prior.close, high: prior.close, low: prior.close, close: prior.close, volume: 0 }
      })
    }
    const benchmark = align(benchmarkRaw); const prepared = assetsRaw.map((item) => ({ asset: item.asset, candles: align(item.candles) }))
    if (prepared.some((item) => item.candles.length !== benchmark.length)) throw new Error('交易日对齐失败，停止回测')
    const start = dateIndex.get(selectedDates[0])!; const end = benchmark.length - 1; const count = end - start + 1
    const trainEnd = start + Math.floor(count * .5) - 1; const validationEnd = start + Math.floor(count * .75) - 1; const groupSeries = buildGroupSeries(prepared)
    return { prepared, benchmark, start, end, count, trainEnd, validationEnd, groupSeries }
  }

  async run() {
    const { prepared, benchmark, start, end, count, trainEnd, validationEnd, groupSeries } = await this.prepareData()
    const trainingRuns = stableCandidates.map((params) => {
      const run = simulate(prepared, benchmark, groupSeries, params, start, trainEnd)
      const trainingWindows = [0, 42, 84].filter(offset => start + offset + 251 <= trainEnd).map(offset => {
        const sample = simulate(prepared, benchmark, groupSeries, params, start + offset, start + offset + 251)
        return { startDate: benchmark[start + offset].date, endDate: benchmark[start + offset + 251].date, metrics: sample.metrics }
      })
      const stability = stabilitySummary(trainingWindows)
      const score = stability.medianAnnualizedPercent * .5 + stability.worstAnnualizedPercent * .5 - stability.annualizedDispersion * .5 - Math.max(0, stability.worstDrawdownPercent - 20) * 2
      return { params, score: round(score), metrics: run.metrics, stability, trainingWindows }
    }).sort((a, b) => b.score - a.score)
    const selected = trainingRuns[0].params
    const full = simulate(prepared, benchmark, groupSeries, selected, start, end)
    const training = simulate(prepared, benchmark, groupSeries, selected, start, trainEnd)
    const validation = simulate(prepared, benchmark, groupSeries, selected, trainEnd + 1, validationEnd)
    const holdout = simulate(prepared, benchmark, groupSeries, selected, validationEnd + 1, end)
    const stress20 = simulate(prepared, benchmark, groupSeries, selected, start, end, 20)
    const outOfSample = simulate(prepared, benchmark, groupSeries, selected, trainEnd + 1, end)
    const correctedBaseline = simulate(prepared, benchmark, groupSeries, candidates[3], start, end)
    const baselineOutOfSample = simulate(prepared, benchmark, groupSeries, candidates[3], trainEnd + 1, end)
    const entryWindows = Array.from({ length: Math.floor((count - 252) / 21) + 1 }, (_, i) => start + i * 21).map(entry => {
      const sample = simulate(prepared, benchmark, groupSeries, selected, entry, entry + 251)
      return { startDate: benchmark[entry].date, endDate: benchmark[entry + 251].date, metrics: sample.metrics }
    })
    const stability = stabilitySummary(entryWindows)
    const alternativeChecks = stableCandidates.filter(params => params.stable).map(params => {
      const fullCheck = simulate(prepared, benchmark, groupSeries, params, start, end)
      const laterCheck = simulate(prepared, benchmark, groupSeries, params, trainEnd + 1, end)
      return { id: params.id, name: params.name, full: fullCheck.metrics, later: laterCheck.metrics }
    })
    const yearRows = [...new Set(full.curve.map(point => point.date.slice(0, 4)))].map(year => {
      const points = full.curve.filter(point => point.date.startsWith(year)); const first = full.curve.indexOf(points[0]); const base = first ? full.curve[first - 1].equity : 100_000
      return { year, startDate: points[0].date, endDate: points.at(-1)!.date, partialYear: points[0].date > `${year}-01-10` || points.at(-1)!.date < `${year}-12-20`, metrics: metrics(points, base) }
    })
    const benchmarkHold = passiveCurve(prepared, benchmark, start, end, 'benchmark'); const universeHold = passiveCurve(prepared, benchmark, start, end, 'universe')
    const gates = {
      fullReturnPositive: full.metrics.totalReturnPercent > 0,
      annualizedAtLeast20Percent: (full.metrics.annualizedReturnPercent || 0) >= 20,
      maxDrawdownWithin20Percent: full.metrics.maxDrawdownPercent <= 20,
      validationReturnPositive: validation.metrics.totalReturnPercent > 0,
      holdoutReturnPositive: holdout.metrics.totalReturnPercent > 0,
      holdoutDrawdownWithin20Percent: holdout.metrics.maxDrawdownPercent <= 20,
      stress20BpsReturnPositive: stress20.metrics.totalReturnPercent > 0,
      averageExposureAtLeast30Percent: full.metrics.averageExposurePercent >= 30,
      profitFactorAboveOne: (full.metrics.profitFactor || 0) > 1,
      outOfSampleReturnPositive: outOfSample.metrics.totalReturnPercent > 0,
      entryWindowPositiveRateAtLeast75: stability.positiveWindowPercent >= 75,
      medianEntryAnnualizedAtLeast20: stability.medianAnnualizedPercent >= 20,
      worstEntryAnnualizedNonNegative: stability.worstAnnualizedPercent >= 0,
      allEntryDrawdownsWithin20: stability.worstDrawdownPercent <= 20,
    }
    return {
      schemaVersion: 'fams.hierarchical-equity-rotation-research.v3', generatedAt: new Date().toISOString(), status: 'research_only', promotion: Object.values(gates).every(Boolean) ? 'eligible_for_independent_review' : 'not_promoted',
      universe: { requested: explainableEquityUniverse.length, included: prepared.length, groups: equityResearchGroups.length, survivorshipBias: '当前龙头注册表回溯，存在幸存者偏差；不等同于逐日可得股票池。' },
      period: { startDate: benchmark[start].date, endDate: benchmark[end].date, tradingDays: count, training: [benchmark[start].date, benchmark[trainEnd].date], validation: [benchmark[trainEnd + 1].date, benchmark[validationEnd].date], holdout: [benchmark[validationEnd + 1].date, benchmark[end].date] },
      hierarchy: [
        { step: 1, name: '大盘总仓位门', rule: '沪深300 MA20/60/120、斜率和组合回撤决定0%—90%总仓位。' },
        { step: 2, name: '行业轮动', rule: '13个等权行业组以20/60/120日相对动量排序，只保留绝对趋势为正的前2—4组。' },
        { step: 3, name: '行业内择优', rule: '行业内按相对动量、均线趋势、量能确认及波动惩罚排序，选1—2只龙头。' },
        { step: 4, name: '个股执行', rule: '100股整数手、个股止损、移动止盈、20%/35%分批止盈、组合回撤刹车。' },
      ],
      tuning: { objective: '仅训练段三个错开42日的252交易日窗口：0.5×年化中位数 + 0.5×最差年化 - 0.5×年化标准差 - 2×超过20%的回撤；24个冻结候选，验证/后验检验不参与排序。', selectedId: selected.id, candidates: trainingRuns },
      selected, results: { full, training, validation, holdout, stress20Bps: stress20, outOfSample }, baselines: { csi300NinetyPercent: benchmarkHold, currentUniverseEqualWeightNinetyPercent: universeHold, correctedV2: correctedBaseline, correctedV2OutOfSample: baselineOutOfSample }, gates,
      stabilityResearch: { stability, entryWindows, yearRows, alternativeChecks, trainingStability: trainingRuns[0].stability,
        audit: ['修正行业贡献重复记账，按现金流加市值变动归因', '报告回撤永久使用历史净值峰值；风控恢复参考独立计算', '移动止盈以历史最高盈利是否达到启动线判断', '年化按真实日历时间计算', '目标股数在前日收盘确定，下一交易日模拟开盘成交'],
        interpretation: '三年数据此前已被反复查看；所有验证结果都是受污染历史样本的后验检验，不是未知样本外证明。各起点独立10万元模拟，窗口重叠，不是独立统计样本；分段从现金启动与连续组合路径不同。',
      },
      methodology: {
        timing: '信号与目标股数使用t-1及更早数据，t日开盘模拟成交；无成交量日拒绝交易。缺失行情以前收估值且不成交，缺失不自动等同于确认停牌。',
        costs: '佣金万三且单笔最低5元，卖出印花税万五、过户费万0.1；基准滑点5bp，压力20bp。滑点通过成交价计入，不重复计费。',
        validation: '前50%训练段内部多起点选参，后50%连续组合检验；后25%称后验检验。所有历史数据已被查看，不能再称独立留出。',
        limits: ['行业指数由当前注册表成分等权回溯，存在幸存者偏差', '没有复权成交量与涨跌停成交约束建模', '财务基本面尚未形成逐日点时数据，本版个股层只使用价格和成交量指标', '未通过独立现实检查前不得用于自动下单'],
      },
      fingerprint: hash({ dates: [benchmark[start].date, benchmark[end].date], selected, symbols: prepared.map((item) => item.asset.symbol), latest: prepared.map((item) => item.candles.at(-1)?.close) }),
    }
  }
}

export const hierarchicalEquityRotationResearchService = new HierarchicalEquityRotationResearchService()
