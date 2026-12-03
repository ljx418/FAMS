import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prisma } from '../../db/prisma.js'
import { equityResearchGroups, explainableEquityUniverse, type EquityResearchAsset } from './explainableEquityUniverse.js'

type Candle = { date: string; open: number; high: number; low: number; close: number; volume: number }
type StrategyId = 'trend_core' | 'pullback_swing' | 'core_satellite'
type StrategyDefinition = {
  id: StrategyId; name: string; purpose: string; entry: string[]; exit: string[]; sizing: string[]; falsifiers: string[]
}
type Simulation = ReturnType<typeof simulate>

const here = dirname(fileURLToPath(import.meta.url))
const quoteCachePath = resolve(here, '../../../data/a-share-quote-list-cache.json')
const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const std = (values: number[]) => {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}
const percentile = (values: number[], ratio: number) => {
  if (!values.length) return null
  const sorted = [...values].sort((left, right) => left - right)
  const position = (sorted.length - 1) * ratio; const lower = Math.floor(position); const upper = Math.ceil(position)
  return round(sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower))
}
const outcomeDistribution = (simulations: Simulation[]) => {
  const values = simulations.map((item) => item.metrics.totalReturnPercent)
  return { sampleSize: values.length, p10ReturnPercent: percentile(values, .1), medianReturnPercent: percentile(values, .5), p90ReturnPercent: percentile(values, .9), positiveRatePercent: round(values.filter((value) => value > 0).length / Math.max(1, values.length) * 100), lossAtLeast10PercentRate: round(values.filter((value) => value <= -10).length / Math.max(1, values.length) * 100), gainAtLeast20PercentRate: round(values.filter((value) => value >= 20).length / Math.max(1, values.length) * 100) }
}
const dateKey = (value: Date) => value.toISOString().slice(0, 10)
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ma = (candles: Candle[], endExclusive: number, length: number) => endExclusive >= length ? mean(candles.slice(endExclusive - length, endExclusive).map((item) => item.close)) : null
const atr = (candles: Candle[], endExclusive: number, length = 14) => {
  if (endExclusive <= length) return null
  const values: number[] = []
  for (let index = endExclusive - length; index < endExclusive; index += 1) {
    const current = candles[index]
    const prior = candles[index - 1]?.close || current.open
    values.push(Math.max(current.high - current.low, Math.abs(current.high - prior), Math.abs(current.low - prior)))
  }
  return mean(values)
}
const rsi = (candles: Candle[], endExclusive: number, length = 14) => {
  if (endExclusive <= length) return null
  let gains = 0; let losses = 0
  for (let index = endExclusive - length; index < endExclusive; index += 1) {
    const delta = candles[index].close - candles[index - 1].close
    if (delta >= 0) gains += delta
    else losses += Math.abs(delta)
  }
  if (losses === 0) return gains === 0 ? 50 : 100
  return 100 - 100 / (1 + gains / losses)
}

const strategies: StrategyDefinition[] = [
  {
    id: 'trend_core', name: 'S1 趋势核心仓', purpose: '只在大盘与个股中期趋势共同向上时持有核心仓，目标是捕捉主升段并回避长期下行。',
    entry: ['沪深300站上MA120且MA60不下行', '个股站上MA120且MA20上行时目标35%', 'MA20>MA60>MA120且60日相对沪深300为正时目标70%'],
    exit: ['风险关闭或跌破MA120时降至0%', '成本止损-10%', '盈利达到15%后从峰值回撤15%退出'],
    sizing: ['单标的独立10万元账户', '目标仓位0%/35%/70%', '调仓差低于账户10%时不交易，保留至少10%现金'],
    falsifiers: ['留出段收益不为正', '回撤超过30%', '20bp滑点后收益不为正', '多数行业组无正收益'],
  },
  {
    id: 'pullback_swing', name: 'S2 趋势内回撤波段', purpose: '只在上升结构内等待回踩，不追高；用明确止损、止盈和最长持有期控制单次风险。',
    entry: ['大盘处于风险开启', '个股站上MA120且MA60上行', '价格回到MA20附近、RSI14位于35—55时次日开盘建45%仓'],
    exit: ['成本止损-8%', '盈利20%止盈', '盈利12%后从峰值回撤10%止盈', '跌破MA60或持有40个交易日退出'],
    sizing: ['每个信号45%仓位', '不向亏损仓加码', '退出后必须重新满足完整准入条件'],
    falsifiers: ['交易数不足30', '利润因子低于1', '留出段尾部损失超过12%', '震荡市场重复止损'],
  },
  {
    id: 'core_satellite', name: 'S3 动态核心＋波动仓', purpose: '把趋势核心仓与回踩波动仓合并，趋势弱化先降核心仓，波动仓只在上升结构回踩时增加。',
    entry: ['基础上升结构目标25%核心仓', '强趋势目标50%核心仓', '强/基础趋势中回踩MA20且RSI≤55时增加20%波动仓，总仓不超过70%'],
    exit: ['RSI>72时撤掉波动仓', '风险关闭或跌破MA120时清仓', '成本止损-10%', '盈利15%后峰值回撤15%退出'],
    sizing: ['目标仓位0%/25%/50%/70%', '至少保留30%现金', '调仓差低于账户10%时不交易'],
    falsifiers: ['完整期收益只来自少数行业', '留出段绝对收益为负', '20bp压力失败', '平均仓位过低导致无法捕捉主升浪'],
  },
]

function cost(notional: number, side: 'buy' | 'sell', slippageBps: number) {
  return Math.max(5, notional * .0003) + (side === 'sell' ? notional * .0005 : 0) + notional * .00001 + notional * slippageBps / 10_000
}

function metrics(curve: Array<{ date: string; equity: number; exposurePercent: number }>, initialCapital = 100_000) {
  let peak = initialCapital; let maxDrawdown = 0; let previous = initialCapital
  const returns: number[] = []
  for (const point of curve) {
    peak = Math.max(peak, point.equity)
    maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - point.equity) / peak * 100 : 0)
    returns.push(point.equity / previous - 1); previous = point.equity
  }
  const total = curve.length ? (curve.at(-1)!.equity / initialCapital - 1) * 100 : 0
  const years = curve.length / 252
  const annualized = years >= .5 ? ((curve.at(-1)!.equity / initialCapital) ** (1 / years) - 1) * 100 : null
  const downside = returns.filter((value) => value < 0)
  return {
    totalReturnPercent: round(total), annualizedReturnPercent: annualized === null ? null : round(annualized), maxDrawdownPercent: round(maxDrawdown),
    sharpe: std(returns) > 0 ? round(mean(returns) / std(returns) * Math.sqrt(252)) : null,
    sortino: std(downside) > 0 ? round(mean(returns) / std(downside) * Math.sqrt(252)) : null,
    calmar: annualized !== null && maxDrawdown > 0 ? round(annualized / maxDrawdown) : null,
    averageExposurePercent: round(mean(curve.map((point) => point.exposurePercent))),
  }
}

function simulate(asset: EquityResearchAsset, candles: Candle[], benchmark: Candle[], startIndex: number, strategyId: StrategyId, slippageBps = 5) {
  const initialCapital = 100_000; let cash = initialCapital; let quantity = 0; let averageCost = 0; let peakPrice = 0
  let entryIndex = -1; let totalFees = 0; let turnover = 0; let wins = 0; let losses = 0; let grossProfit = 0; let grossLoss = 0
  const trades: Array<{ date: string; side: 'buy' | 'sell'; quantity: number; price: number; reason: string; realizedPnl: number | null }> = []
  const curve: Array<{ date: string; equity: number; exposurePercent: number }> = []
  const tradeToTarget = (candle: Candle, targetWeight: number, reason: string) => {
    const equity = cash + quantity * candle.open
    const desired = Math.floor((equity * targetWeight / candle.open) / 100) * 100
    let delta = desired - quantity
    if (Math.abs(delta * candle.open) < equity * .1) return
    if (delta > 0) {
      const price = candle.open * (1 + slippageBps / 10_000)
      let notional = delta * price; let fee = cost(notional, 'buy', slippageBps)
      while (delta > 0 && cash - notional - fee < equity * .1) { delta -= 100; notional = delta * price; fee = cost(notional, 'buy', slippageBps) }
      if (delta <= 0) return
      averageCost = (averageCost * quantity + notional + fee) / (quantity + delta)
      quantity += delta; cash -= notional + fee; totalFees += fee; turnover += notional
      if (entryIndex < 0) entryIndex = curve.length
      trades.push({ date: candle.date, side: 'buy', quantity: delta, price: round(price, 3), reason, realizedPnl: null })
      return
    }
    delta = Math.min(quantity, Math.abs(delta)); if (delta <= 0) return
    const price = candle.open * (1 - slippageBps / 10_000); const notional = delta * price; const fee = cost(notional, 'sell', slippageBps)
    const pnl = notional - fee - delta * averageCost
    cash += notional - fee; quantity -= delta; totalFees += fee; turnover += notional
    if (pnl >= 0) { wins += 1; grossProfit += pnl } else { losses += 1; grossLoss += Math.abs(pnl) }
    trades.push({ date: candle.date, side: 'sell', quantity: delta, price: round(price, 3), reason, realizedPnl: round(pnl, 2) })
    if (quantity === 0) { averageCost = 0; peakPrice = 0; entryIndex = -1 }
  }

  for (let index = startIndex; index < candles.length; index += 1) {
    const candle = candles[index]; const previous = candles[index - 1]
    const a20 = ma(candles, index, 20)!; const a60 = ma(candles, index, 60)!; const a120 = ma(candles, index, 120)!
    const prior20 = ma(candles, index - 5, 20)!; const prior60 = ma(candles, index - 5, 60)!
    const b60 = ma(benchmark, index, 60)!; const b120 = ma(benchmark, index, 120)!; const priorB60 = ma(benchmark, index - 5, 60)!
    const currentAtr = atr(candles, index) || previous.close * .025; const currentRsi = rsi(candles, index) || 50
    const marketRiskOn = benchmark[index - 1].close > b120 && b60 >= priorB60
    const relative60 = previous.close / candles[index - 61].close - benchmark[index - 1].close / benchmark[index - 61].close
    const baseTrend = marketRiskOn && previous.close > a120 && a20 >= prior20
    const strongTrend = baseTrend && previous.close > a20 && a20 > a60 && a60 > a120 && a60 >= prior60 && relative60 > 0
    const pullback = baseTrend && a60 >= prior60 && previous.close <= a20 + currentAtr * .25 && previous.close >= a60 && currentRsi >= 35 && currentRsi <= 55
    if (quantity > 0) peakPrice = Math.max(peakPrice || previous.close, previous.close)
    const lossPercent = quantity > 0 && averageCost > 0 ? previous.close / averageCost - 1 : 0
    const peakGain = quantity > 0 && averageCost > 0 ? peakPrice / averageCost - 1 : 0
    const trailing = quantity > 0 && peakPrice > 0 ? previous.close / peakPrice - 1 : 0
    let target = quantity > 0 ? quantity * previous.close / (cash + quantity * previous.close) : 0
    let reason = 'hold'
    if (strategyId === 'trend_core') {
      target = strongTrend ? .7 : baseTrend ? .35 : 0; reason = strongTrend ? 'strong_trend' : baseTrend ? 'base_trend' : 'trend_off'
      if (lossPercent <= -.1) { target = 0; reason = 'hard_stop_10pct' }
      else if (peakGain >= .15 && trailing <= -.15) { target = 0; reason = 'trailing_stop_15pct' }
    } else if (strategyId === 'pullback_swing') {
      if (quantity === 0) { target = pullback ? .45 : 0; reason = pullback ? 'trend_pullback_entry' : 'wait' }
      else {
        const held = entryIndex < 0 ? 0 : curve.length - entryIndex
        if (lossPercent <= -.08) { target = 0; reason = 'hard_stop_8pct' }
        else if (lossPercent >= .2) { target = 0; reason = 'take_profit_20pct' }
        else if (peakGain >= .12 && trailing <= -.1) { target = 0; reason = 'trailing_profit_10pct' }
        else if (previous.close < a60 || held >= 40 || !marketRiskOn) { target = 0; reason = held >= 40 ? 'maximum_holding_40d' : 'trend_exit' }
        else target = Math.min(.45, target)
      }
    } else {
      target = strongTrend ? .5 : baseTrend ? .25 : 0; reason = strongTrend ? 'strong_core' : baseTrend ? 'base_core' : 'risk_off'
      if (pullback) { target = Math.min(.7, target + .2); reason = 'core_plus_pullback_satellite' }
      if (currentRsi > 72) { target = Math.min(target, strongTrend ? .5 : .25); reason = 'satellite_profit_take_rsi72' }
      if (lossPercent <= -.1) { target = 0; reason = 'hard_stop_10pct' }
      else if (peakGain >= .15 && trailing <= -.15) { target = 0; reason = 'trailing_stop_15pct' }
    }
    tradeToTarget(candle, target, reason)
    const equity = cash + quantity * candle.close
    curve.push({ date: candle.date, equity: round(equity, 2), exposurePercent: round(equity > 0 ? quantity * candle.close / equity * 100 : 0) })
  }
  const first = candles[startIndex]; const holdQty = Math.floor((initialCapital * .7 / first.open) / 100) * 100
  const holdFee = cost(holdQty * first.open, 'buy', slippageBps); const holdCash = initialCapital - holdQty * first.open - holdFee
  const holdCurve = candles.slice(startIndex).map((candle) => ({ date: candle.date, equity: round(holdCash + holdQty * candle.close, 2), exposurePercent: 70 }))
  const strategyMetrics = metrics(curve); const holdMetrics = metrics(holdCurve)
  return { asset, strategyId, startDate: curve[0]?.date, endDate: curve.at(-1)?.date, tradingDays: curve.length, curve, holdCurve, trades, metrics: { ...strategyMetrics, holdTotalReturnPercent: holdMetrics.totalReturnPercent, holdMaxDrawdownPercent: holdMetrics.maxDrawdownPercent, excessReturnPercent: round(strategyMetrics.totalReturnPercent - holdMetrics.totalReturnPercent), tradeCount: trades.length, completedSales: wins + losses, winRatePercent: wins + losses ? round(wins / (wins + losses) * 100) : null, grossProfit: round(grossProfit, 2), grossLoss: round(grossLoss, 2), profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : grossProfit > 0 ? null : 0, totalFees: round(totalFees, 2), turnoverPercent: round(turnover / initialCapital * 100) } }
}

function aggregate(simulations: Simulation[]) {
  const dates = simulations[0]?.curve.map((item) => item.date) || []
  const curve = dates.map((date, index) => ({ date, equity: round(mean(simulations.map((item) => item.curve[index]?.equity || 100_000)), 2), exposurePercent: round(mean(simulations.map((item) => item.curve[index]?.exposurePercent || 0))) }))
  const holdCurve = dates.map((date, index) => ({ date, equity: round(mean(simulations.map((item) => item.holdCurve[index]?.equity || 100_000)), 2), exposurePercent: 70 }))
  const m = metrics(curve); const h = metrics(holdCurve)
  const grossProfit = simulations.reduce((sum, item) => sum + item.metrics.grossProfit, 0); const grossLoss = simulations.reduce((sum, item) => sum + item.metrics.grossLoss, 0)
  return { curve, holdCurve, metrics: { ...m, holdTotalReturnPercent: h.totalReturnPercent, holdMaxDrawdownPercent: h.maxDrawdownPercent, excessReturnPercent: round(m.totalReturnPercent - h.totalReturnPercent), tradeCount: simulations.reduce((sum, item) => sum + item.metrics.tradeCount, 0), profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : grossProfit > 0 ? null : 0, positiveAssetCount: simulations.filter((item) => item.metrics.totalReturnPercent > 0).length, totalAssets: simulations.length, averageFees: round(mean(simulations.map((item) => item.metrics.totalFees)), 2) } }
}

class ExplainableEquityStrategyResearchService {
  private async load(symbol: string, benchmark = false) {
    const rows = await prisma.marketBarCanonical.findMany({ where: { symbol, market: 'CN', timeframe: '1d', adjustType: benchmark ? 'none' : 'qfq', dataVersion: benchmark ? 'benchmark.price_index.v1' : 'canonical.qfq.v1' }, orderBy: { tradeDate: 'asc' } })
    return rows.map((row) => ({ date: dateKey(row.tradeDate), open: Number(row.openPrice || row.closePrice), high: Number(row.highPrice || row.closePrice), low: Number(row.lowPrice || row.closePrice), close: row.closePrice, volume: Number(row.volume || 0) })).filter((row) => [row.open, row.high, row.low, row.close].every((value) => Number.isFinite(value) && value > 0))
  }

  private async quoteMap() {
    try {
      const parsed = JSON.parse(await readFile(quoteCachePath, 'utf8')) as { fetchedAt?: string; items?: Array<Record<string, unknown>> }
      return { fetchedAt: parsed.fetchedAt || null, values: new Map((parsed.items || []).map((item) => [String(item.code), item])) }
    } catch { return { fetchedAt: null, values: new Map<string, Record<string, unknown>>() } }
  }

  async run() {
    const [benchmarkRaw, quoteData, ...loaded] = await Promise.all([this.load('000300.SH', true), this.quoteMap(), ...explainableEquityUniverse.map(async (asset) => ({ asset, candles: await this.load(asset.symbol) }))])
    const commonEnd = [benchmarkRaw.at(-1)?.date || '', ...loaded.map((item) => item.candles.at(-1)?.date || '')].sort()[0]
    const target = new Date(`${commonEnd}T00:00:00Z`); target.setUTCFullYear(target.getUTCFullYear() - 3); const startTarget = dateKey(target)
    const benchmarkByDate = new Map(benchmarkRaw.map((item) => [item.date, item]))
    const excluded: Array<{ asset: EquityResearchAsset; reason: string; bars: number }> = []
    const prepared = loaded.flatMap(({ asset, candles }) => {
      const aligned = candles.filter((item) => item.date <= commonEnd && benchmarkByDate.has(item.date)); const benchmark = aligned.map((item) => benchmarkByDate.get(item.date)!)
      const startIndex = aligned.findIndex((item, index) => item.date >= startTarget && index >= 140)
      if (startIndex < 0 || aligned.length - startIndex < 700) { excluded.push({ asset, reason: '三年共同交易日少于700', bars: Math.max(0, aligned.length - Math.max(0, startIndex)) }); return [] }
      return [{ asset, candles: aligned, benchmark, startIndex }]
    })
    if (prepared.length < 30) throw new Error('可用龙头股样本少于30只，停止研究')
    const factRows = await prisma.stockFactSetCache.findMany({ where: { symbol: { in: prepared.map((item) => item.asset.symbol) }, market: 'A股', factsetType: 'stock_full_analysis', status: 'fresh' }, orderBy: { generatedAt: 'desc' }, select: { symbol: true, generatedAt: true, analysisJson: true } })
    const currentFactBySymbol = new Map<string, { generatedAt: Date; analysisJson: string }>()
    for (const row of factRows) if (!currentFactBySymbol.has(row.symbol)) currentFactBySymbol.set(row.symbol, row)
    const segment = (strategyId: StrategyId, startRatio: number, endRatio: number, slippageBps = 5) => {
      const simulations = prepared.map((item) => {
        const count = item.candles.length - item.startIndex; const start = item.startIndex + Math.floor(count * startRatio); const end = Math.min(item.candles.length - 1, item.startIndex + Math.floor(count * endRatio) - 1)
        return simulate(item.asset, item.candles.slice(0, end + 1), item.benchmark.slice(0, end + 1), start, strategyId, slippageBps)
      })
      return { simulations, portfolio: aggregate(simulations) }
    }
    const results = strategies.map((definition) => {
      const full = segment(definition.id, 0, 1); const training = segment(definition.id, 0, .5); const validation = segment(definition.id, .5, .75); const holdout = segment(definition.id, .75, 1); const stress = segment(definition.id, 0, 1, 20)
      const groupResults = equityResearchGroups.map((group) => {
        const members = full.simulations.filter((item) => item.asset.groupId === group.id)
        const valMembers = validation.simulations.filter((item) => item.asset.groupId === group.id)
        const holdMembers = holdout.simulations.filter((item) => item.asset.groupId === group.id)
        return { groupId: group.id, groupName: group.name, count: members.length, full: aggregate(members).metrics, validation: aggregate(valMembers).metrics, holdout: aggregate(holdMembers).metrics }
      })
      const holdoutMetrics = holdout.portfolio.metrics
      const gates = { atLeast700Days: full.portfolio.curve.length >= 700, atLeast30Stocks: prepared.length >= 30, fullReturnPositive: full.portfolio.metrics.totalReturnPercent > 0, fullDrawdownWithin30Percent: full.portfolio.metrics.maxDrawdownPercent <= 30, validationReturnPositive: validation.portfolio.metrics.totalReturnPercent > 0, holdoutReturnPositive: holdoutMetrics.totalReturnPercent > 0, holdoutDrawdownWithin30Percent: holdoutMetrics.maxDrawdownPercent <= 30, twentyBpReturnPositive: stress.portfolio.metrics.totalReturnPercent > 0, majorityGroupsPositiveFullPeriod: groupResults.filter((item) => item.full.totalReturnPercent > 0).length >= Math.ceil(groupResults.length / 2), majorityGroupsPositiveHoldout: groupResults.filter((item) => item.holdout.totalReturnPercent > 0).length >= Math.ceil(groupResults.length / 2) }
      return { id: definition.id, definition, full: full.portfolio, training: { metrics: training.portfolio.metrics }, validation: { metrics: validation.portfolio.metrics }, holdout: { metrics: holdoutMetrics }, costStress20Bps: { metrics: stress.portfolio.metrics }, outcomeRange: { full: outcomeDistribution(full.simulations), holdout: outcomeDistribution(holdout.simulations) }, groups: groupResults, assets: full.simulations.map((item) => ({ asset: item.asset, metrics: item.metrics })), gates, passed: Object.values(gates).every(Boolean) }
    })
    const currentDiagnostics = prepared.map((item) => {
      const index = item.candles.length; const last = item.candles.at(-1)!; const a20 = ma(item.candles, index, 20); const a60 = ma(item.candles, index, 60); const a120 = ma(item.candles, index, 120); const currentRsi = rsi(item.candles, index); const currentAtr = atr(item.candles, index); const volume20 = mean(item.candles.slice(-20).map((bar) => bar.volume)); const return20 = last.close / item.candles[index - 21].close - 1; const volumeRatio = volume20 > 0 ? last.volume / volume20 : null
      const capitalProxy = volumeRatio !== null && volumeRatio >= 1.2 && return20 > .03 ? '放量上涨：资金关注代理增强' : volumeRatio !== null && volumeRatio >= 1.2 && return20 < -.03 ? '放量下跌：资金撤离代理增强' : '量价中性：没有明确资金方向代理'
      const quote = quoteData.values.get(item.asset.symbol) || {}
      const cachedFact = currentFactBySymbol.get(item.asset.symbol); let operating: Record<string, unknown> | null = null
      if (cachedFact) {
        try {
          const analysis = JSON.parse(cachedFact.analysisJson); const snapshot = analysis.fundamentalSnapshot; const report = snapshot?.financialReports?.[0]
          operating = { quality: snapshot?.quality || 'missing_data', asOf: report?.reportDate || snapshot?.asOf || cachedFact.generatedAt.toISOString(), revenueYoYPercent: report?.operatingRevenueYoY ?? null, parentNetProfitYoYPercent: report?.parentNetProfitYoY ?? null, roeWeightedPercent: report?.roeWeighted ?? null, grossMarginPercent: report?.grossMargin ?? null, debtAssetRatioPercent: report?.debtAssetRatio ?? null, operatingCashFlowToRevenuePercent: report?.operatingCashFlowToRevenue ?? null }
        } catch { operating = null }
      }
      return { asset: item.asset, asOf: last.date, price: round(last.close, 3), technicalState: last.close > (a120 || Infinity) && (a20 || 0) > (a60 || Infinity) ? '强趋势' : last.close > (a120 || Infinity) ? '基础趋势' : '风险关闭', rsi14: currentRsi === null ? null : round(currentRsi), atrPercent: currentAtr ? round(currentAtr / last.close * 100) : null, return20Percent: round(return20 * 100), volumeRatio20: volumeRatio === null ? null : round(volumeRatio), capitalProxy, valuation: { peDynamic: Number.isFinite(Number(quote.peDynamic)) ? round(Number(quote.peDynamic), 2) : null, pb: Number.isFinite(Number(quote.pb)) ? round(Number(quote.pb), 2) : null, marketCap: Number.isFinite(Number(quote.totalMarketCap)) ? round(Number(quote.totalMarketCap), 0) : null, industry: quote.industryName || null, asOf: quoteData.fetchedAt, limitation: '当前快照，仅用于解释和监控；不得回填三年历史信号。' }, operating: operating || { quality: 'missing_data', limitation: '当前没有已审核财报事实集；不得推断运营好坏。' } }
    })
    return {
      schemaVersion: 'fams.explainable-equity-strategy-research.v1', generatedAt: new Date().toISOString(),
      researchPeriod: { startDate: results[0].full.curve[0]?.date, endDate: commonEnd, tradingDays: results[0].full.curve.length, requestedYears: 3 },
      policyScope: { sourceDate: '2026-03-16', officialThemes: equityResearchGroups.map((item) => ({ id: item.id, name: item.name, policyBasis: item.policyBasis })), note: '政策方向只用于建立可解释观察池，不作为买入信号。' },
      methodology: { timing: '所有信号仅使用前一交易日及更早数据，下一交易日开盘成交。', costs: '100股整数手、最低佣金5元、双边滑点、股票卖出印花税和过户费；20bp为成本压力。', validation: '策略参数预先固定，分别展示完整三年、前50%训练、中间25%验证、最后25%回溯留出；未把当前估值和财报回填到历史。', bias: '股票池按2026年行业认知建立，存在幸存者偏差，结果只能验证交易规则在该结构化压力池上的表现，不能证明历史选股能力。' },
      groups: equityResearchGroups, universe: { requested: explainableEquityUniverse.length, included: prepared.length, excluded }, strategies: results, currentDiagnostics,
      acceptance: { promotedStrategyIds: results.filter((item) => item.passed).map((item) => item.id), status: results.some((item) => item.passed) ? 'candidate_passed_retrospective_gates' : 'no_strategy_passed_all_gates', formalTradingUnlocked: false, reason: '即使回溯门通过，仍需历史点时成分股/基本面数据和冻结参数后的前瞻纸面验证。' },
      inputSnapshotHash: hash({ commonEnd, universe: prepared.map((item) => [item.asset.symbol, item.candles.map((bar) => [bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume])]), strategies }), permissionState: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false }, notTradingAdvice: true,
    }
  }
}

export const explainableEquityStrategyResearchService = new ExplainableEquityStrategyResearchService()
