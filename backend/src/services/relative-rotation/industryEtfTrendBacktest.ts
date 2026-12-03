import type { Bar, PreparedTarget, SimulationOutput } from './industryEtfRotationBacktestService.js'

export const trendDefaults = {
  family: 'trend', marketMa: 120, assetMa: 60, slopeDays: 20,
  shortMomentum: 60, longMomentum: 120, entryRank: 3, retainRank: 5,
  stopLossPercent: 8, positionWeight: 0.2, portfolioWeight: 0.6,
  minimumTrade: 5000, slippageBps: 5, marketFilter: true,
}
export type TrendParameters = typeof trendDefaults
export const trendStandards = [
  '历史范围和标的：与原策略共用同一行情快照、15只行业ETF及共同起止日期，不扩展或拼接指数历史；每个投入起点独立从10万元现金开始。',
  '市场准入：沪深300当日收盘价严格高于MA120，且MA120严格高于20个交易日前，才允许买入。首次入场和卖出后再配置完全同标准，没有永久放宽的再配置通道。',
  '行业准入：收盘价>MA60、MA60>20个交易日前MA60、最近60交易日收益>0，三项同时满足。均线为含当日的简单平均，收益为P(t)/P(t-n)-1。',
  '排序：合格标的得分=近60日价格收益×50%+近120日价格收益×50%，降序排列；同分按代码升序。新买仅取前3名，已有持仓仍合格且排名前5则保留；没有空位不强行挤出第4/5名。',
  '频率：每周最后一个实际交易日收盘产生周度信号，下一个实际交易日开盘成交。交易日历仅用于确定周末/节假日，不读取下一日价格生成信号。任意投入日期均等待下一个可执行周度信号。',
  '仓位：单只新建仓计划为信号日账户净资产20%，最多3只、每主题最多1只，新增买入还受开盘时总仓位60%上限及现金约束。整数100份；不足3只不补足。持仓涨价后可以超限，但不因微小偏离机械减仓。',
  '不再分位加仓或分位止盈；每周期一次建仓，不补齐已持标的小额差额。允许盈利持仓在趋势和排名合格期间持续持有；RRG仅供观察，不作为本版买卖条件。',
  '日度风险退出：沪深300连续2日收盘<各自MA120，或ETF连续2日收盘<各自MA60，或ETF收盘<=本周期买入成交价×92%，则次交易日开盘全卖。优先级：大盘退出→个体8%止损→个体均线退出→周度资格/排名退出→新买。',
  '周度退出：持仓不再符合行业准入或跌出前5名则卖出；普通周度交易不足5000元暂不执行，日度风险退出不受此限制。不存在8%亏损保证：收盘触发、隔日成交可能遭遇跳空。',
  '风险卖单遇缺失开盘价保留待执行；当天卖出的同一ETF不再买回。之后只允许在新的周度信号、且全部准入条件满足时重新买入。资金不借贷、不做空。',
  '成本：每笔固定手续费10元，买入开盘价上浮5bp、卖出下浮5bp。现金利息为0；前复权价格研究口径，未模拟分红现金、涨跌停、真实盘口、冲击容量。',
  '主题分组采用事先固定的宽口径：科技(半导体/AI/金融科技/传媒)、金融(银行/券商)、消费(消费/酒)、资源(有色/煤炭)、能源转型(电力/新能源)，其他标的各自独立；不是统计意义上的低相关保证。',
]
const round = (x: number, digits = 2) => Number(x.toFixed(digits))
const themes: Record<string, string[]> = { technology: ['512480', '515070', '159851', '512980'], finance: ['512800', '512000'], consumption: ['512690', '159928'], resources: ['512400', '515220'], power: ['159611', '516160'] }
const theme = (symbol: string) => Object.keys(themes).find(k => themes[k].includes(symbol)) || symbol
const week = (date: string) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10) }
type Indicator = { close: number; ma: number | null; rising: boolean; positive: boolean; score: number | null }

export function createTrendSimulator(prepared: PreparedTarget[], benchmark: Bar[], calendar: string[], initialCapital: number, fee: number) {
  const targetBySymbol = new Map(prepared.map(t => [t.symbol, t]))
  const calendarIndex = new Map(calendar.map((d, i) => [d, i]))
  const indicatorCache = new Map<string, Map<string, Indicator>>()
  const getIndicators = (key: string, bars: Bar[], period: number, p: TrendParameters) => {
    const cacheKey = `${key}:${period}:${p.slopeDays}:${p.shortMomentum}:${p.longMomentum}`
    if (indicatorCache.has(cacheKey)) return indicatorCache.get(cacheKey)!
    const cumulative = [0]
    for (const bar of bars) cumulative.push(cumulative.at(-1)! + bar.close)
    const maAt = (i: number) => i >= period - 1 ? (cumulative[i + 1] - cumulative[i + 1 - period]) / period : null
    const map = new Map(bars.map((b, i) => {
      const ma = maAt(i), previousMa = maAt(i - p.slopeDays)
      const short = i >= p.shortMomentum ? b.close / bars[i - p.shortMomentum].close - 1 : null
      const long = i >= p.longMomentum ? b.close / bars[i - p.longMomentum].close - 1 : null
      return [b.date, { close: b.close, ma, rising: ma !== null && previousMa !== null && ma > previousMa, positive: short !== null && short > 0, score: short !== null && long !== null ? (short + long) * 50 : null }] as const
    }))
    indicatorCache.set(cacheKey, map)
    return map
  }
  return function simulate(dates: string[], startIndex = 0, p: TrendParameters = trendDefaults, collectDetails = true): SimulationOutput {
    const market = getIndicators('benchmark', benchmark, p.marketMa, p)
    const indicators = new Map(prepared.map(t => [t.symbol, getIndicators(t.symbol, t.bars, p.assetMa, p)]))
    const positions = new Map<string, { shares: number; entryPrice: number }>()
    const pendingExit = new Map<string, { reason: string; signalDate: string }>()
    const trades: SimulationOutput['trades'] = [], curve: SimulationOutput['equityCurve'] = [], slices: SimulationOutput['dailySlices'] = [], diagnostics: SimulationOutput['diagnostics'] = []
    let cash = initialCapital, fees = 0, slippage = 0, peak = initialCapital, maximumDrawdown = 0, exitCount = 0
    let emptyDays = 0, emptyStreak = 0, longestEmptyStreak = 0, exposureSum = 0, skipped = 0
    const mark = (symbol: string, date: string, opening = false) => {
      const target = targetBySymbol.get(symbol)!, bar = target.barByDate.get(date)
      return bar && (!opening || bar.open > 0) ? opening ? bar.open : bar.close : target.bars.slice().reverse().find(b => b.date < date)?.close || 0
    }
    const eligible = (s?: Indicator) => Boolean(s && s.ma !== null && s.close > s.ma && s.rising && s.positive && s.score !== null)
    const below = (s?: Indicator) => Boolean(s && s.ma !== null && s.close < s.ma)
    for (let i = startIndex; i < dates.length; i++) {
      const date = dates[i], ci = calendarIndex.get(date)!, signalDate = calendar[ci - 1], previousDate = calendar[ci - 2]
      const reasons: Record<string, number> = {}
      const block = (key: string) => { reasons[key] = (reasons[key] || 0) + 1 }
      const soldToday = new Set<string>()
      const openingEquity = () => cash + [...positions].reduce((sum, [s, pos]) => sum + pos.shares * mark(s, date, true), 0)
      const signalEquity = signalDate ? cash + [...positions].reduce((sum, [s, pos]) => sum + pos.shares * mark(s, signalDate), 0) : initialCapital
      const sell = (symbol: string, reason: string, risk: boolean) => {
        const pos = positions.get(symbol)!, target = targetBySymbol.get(symbol)!, bar = target.barByDate.get(date)
        if (!bar || bar.open <= 0) { block('missing_open'); if (risk && !pendingExit.has(symbol)) pendingExit.set(symbol, { reason, signalDate }); return }
        const price = bar.open * (1 - p.slippageBps / 10000), gross = pos.shares * price
        if (!risk && gross < p.minimumTrade) { block('minimum_trade'); return }
        cash += gross - fee; fees += fee; slippage += pos.shares * (bar.open - price)
        trades.push({ date, signalDate: pendingExit.get(symbol)?.signalDate || signalDate, side: 'sell', symbol, name: target.name, quantity: pos.shares, price: round(price, 6), grossAmount: round(gross), fee, reason })
        positions.delete(symbol); pendingExit.delete(symbol); soldToday.add(symbol); exitCount++
      }
      if (signalDate) {
        const m = market.get(signalDate), oldM = market.get(previousDate)
        const gate = !p.marketFilter || Boolean(m && m.ma !== null && m.close > m.ma && m.rising)
        const marketExit = p.marketFilter && below(m) && below(oldM)
        const weekly = week(signalDate) !== week(date)
        const ranked = prepared.filter(t => eligible(indicators.get(t.symbol)!.get(signalDate)))
          .sort((a, b) => indicators.get(b.symbol)!.get(signalDate)!.score! - indicators.get(a.symbol)!.get(signalDate)!.score! || a.symbol.localeCompare(b.symbol))
        const ranks = new Map(ranked.map((t, n) => [t.symbol, n + 1]))
        const tradeStart = trades.length
        for (const [symbol, pos] of [...positions]) {
          const current = indicators.get(symbol)!.get(signalDate), previous = indicators.get(symbol)!.get(previousDate)
          const reason = pendingExit.get(symbol)?.reason || (marketExit ? 'market_below_ma_2days' : current && current.close <= pos.entryPrice * (1 - p.stopLossPercent / 100) ? 'position_stop_loss' : below(current) && below(previous) ? 'asset_below_ma_2days' : null)
          if (reason) sell(symbol, reason, true)
          else if (weekly && !eligible(current)) sell(symbol, 'weekly_ineligible', false)
          else if (weekly && (ranks.get(symbol) || Infinity) > p.retainRank) sell(symbol, 'weekly_rank_exit', false)
        }
        if (!weekly) block('not_weekly_signal')
        if (!gate) block('market_filter')
        if (weekly && gate) for (const target of ranked.slice(0, p.entryRank)) {
          if (positions.has(target.symbol)) continue
          if (soldToday.has(target.symbol)) { block('sold_today'); continue }
          if (positions.size >= 3) { block('max_positions'); continue }
          if ([...positions.keys()].some(s => theme(s) === theme(target.symbol))) { block('same_theme'); continue }
          const bar = target.barByDate.get(date)
          if (!bar || bar.open <= 0) { block('missing_open'); continue }
          const nav = openingEquity(), invested = nav - cash
          const budget = Math.min(signalEquity * p.positionWeight, Math.max(0, p.portfolioWeight * (nav - fee) - invested), cash - fee)
          const price = bar.open * (1 + p.slippageBps / 10000), quantity = Math.floor(budget / price / 100) * 100, gross = quantity * price
          if (quantity < 100 || gross < p.minimumTrade) { block('minimum_trade_or_cap'); skipped++; continue }
          cash -= gross + fee; fees += fee; slippage += quantity * (price - bar.open)
          positions.set(target.symbol, { shares: quantity, entryPrice: price })
          trades.push({ date, signalDate, side: 'buy', symbol: target.symbol, name: target.name, quantity, price: round(price, 6), grossAmount: round(gross), fee, reason: 'weekly_absolute_trend_top3' })
        }
        if (collectDetails) diagnostics.push({ date, valid: prepared.filter(t => indicators.get(t.symbol)!.get(signalDate)?.score !== null && indicators.get(t.symbol)!.has(signalDate)).length, positiveRrg: gate ? 1 : 0, maConfirmed: ranked.length, priceEligible: weekly ? 1 : 0, entryEligible: weekly && gate ? Math.min(p.entryRank, ranked.length) : 0, buys: trades.slice(tradeStart).filter(t => t.side === 'buy').length, blockingReasons: reasons })
      }
      const holdings = [...positions].map(([symbol, pos]) => ({ symbol, name: targetBySymbol.get(symbol)!.name, shares: pos.shares, marketValue: pos.shares * mark(symbol, date) }))
      const investedValue = holdings.reduce((sum, pos) => sum + pos.marketValue, 0), equity = cash + investedValue
      peak = Math.max(peak, equity)
      const dd = (peak - equity) / peak * 100
      maximumDrawdown = Math.max(maximumDrawdown, dd)
      if (!investedValue) { emptyDays++; emptyStreak++ } else emptyStreak = 0
      longestEmptyStreak = Math.max(longestEmptyStreak, emptyStreak); exposureSum += investedValue / equity * 100
      curve.push({ date, equity: round(equity), cash: round(cash), investedValue: round(investedValue), drawdownPercent: round(dd, 4) })
      if (collectDetails || i === dates.length - 1) slices.push({ date, equity: round(equity), cash: round(cash), cashWeightPercent: round(cash / equity * 100), positions: holdings.map(pos => ({ ...pos, marketValue: round(pos.marketValue), weightPercent: round(pos.marketValue / equity * 100) })).sort((a, b) => b.marketValue - a.marketValue) })
    }
    const first = curve[0], last = curve.at(-1)!, ratio = last.equity / initialCapital
    const maxProfit = curve.reduce((a, b) => a.equity > b.equity ? a : b, first)
    const elapsed = (Date.parse(last.date) - Date.parse(first.date)) / 86400000
    return {
      metrics: { startDate: first.date, endDate: last.date, tradingDays: curve.length, initialCapital, finalCapital: last.equity, totalReturnPercent: round((ratio - 1) * 100, 4), annualizedReturnPercent: curve.length >= 252 ? round((ratio ** (365.25 / Math.max(1, elapsed)) - 1) * 100, 4) : null, maxDrawdownPercent: round(maximumDrawdown, 4), maxProfitPercent: round((maxProfit.equity / initialCapital - 1) * 100, 4), maxProfitDate: maxProfit.date, totalFees: round(fees), totalSlippage: round(slippage), tradeCount: trades.length, buyCount: trades.filter(t => t.side === 'buy').length, sellCount: trades.filter(t => t.side === 'sell').length, rotationExitCount: exitCount, skippedInsufficientCashCount: skipped, averageExposurePercent: round(exposureSum / curve.length), emptyDays, longestEmptyStreak },
      equityCurve: collectDetails ? curve : [], trades: collectDetails ? trades : [], diagnostics,
      dailySlices: collectDetails ? slices : [], finalPositions: slices.at(-1)!.positions,
      quarterlySlices: collectDetails ? slices.filter((s, i) => i === slices.length - 1 || (['03', '06', '09', '12'].includes(s.date.slice(5, 7)) && s.date.slice(0, 7) !== slices[i + 1].date.slice(0, 7))) : [],
    }
  }
}

export function analyzeTrendFailures(path: SimulationOutput, benchmark: Bar[]) {
  const curve = path.equityCurve, initial = path.metrics.initialCapital
  const bm = new Map(benchmark.map(b => [b.date, b.close]))
  let peak = initial, peakIndex = -1, troughIndex = -1, worstDd = 0
  const episodes: Array<{ peakDate: string; troughDate: string; recoveryDate: string | null; drawdownPercent: number; underwaterDays: number; peakIndex: number; troughIndex: number }> = []
  for (let i = 0; i < curve.length; i++) {
    if (curve[i].equity >= peak) {
      if (troughIndex >= 0) episodes.push({ peakDate: peakIndex >= 0 ? curve[peakIndex].date : curve[0].date, troughDate: curve[troughIndex].date, recoveryDate: curve[i].date, drawdownPercent: round(worstDd, 4), underwaterDays: i - peakIndex - 1, peakIndex, troughIndex })
      peak = curve[i].equity; peakIndex = i; troughIndex = -1; worstDd = 0
    } else {
      const dd = (peak - curve[i].equity) / peak * 100
      if (dd > worstDd) { worstDd = dd; troughIndex = i }
    }
  }
  if (troughIndex >= 0) episodes.push({ peakDate: peakIndex >= 0 ? curve[peakIndex].date : curve[0].date, troughDate: curve[troughIndex].date, recoveryDate: null, drawdownPercent: round(worstDd, 4), underwaterDays: curve.length - peakIndex - 1, peakIndex, troughIndex })
  const deepest = [...episodes].sort((a, b) => b.drawdownPercent - a.drawdownPercent)[0]
  const attribution = deepest ? (() => {
    const start = deepest.peakIndex >= 0 ? path.dailySlices[deepest.peakIndex].positions : [], end = path.dailySlices[deepest.troughIndex].positions
    const ts = path.trades.filter(t => (deepest.peakIndex < 0 || t.date > deepest.peakDate) && t.date <= deepest.troughDate)
    return [...new Set([...start, ...end, ...ts].map(t => t.symbol))].map(symbol => {
      const a = start.find(t => t.symbol === symbol), b = end.find(t => t.symbol === symbol), trades = ts.filter(t => t.symbol === symbol)
      return { symbol, name: (a || b || trades[0]).name, pnl: round((b?.marketValue || 0) - (a?.marketValue || 0) + trades.reduce((sum, t) => sum + (t.side === 'sell' ? t.grossAmount : -t.grossAmount) - t.fee, 0)), trades: trades.length }
    }).sort((a, b) => a.pnl - b.pnl)
  })() : []
  const entries = new Map<string, { entry: SimulationOutput['trades'][number]; shares: number; invested: number; cashFlow: number }>()
  const dateIndex = new Map(curve.map((p, i) => [p.date, i]))
  const cycles: Array<{ symbol: string; name: string; entryDate: string; exitDate: string; heldDays: number; pnl: number; returnPercent: number; reason: string }> = []
  for (const trade of path.trades) {
    if (trade.side === 'buy') {
      const state = entries.get(trade.symbol)
      if (state) {
        state.shares += trade.quantity
        state.invested += trade.grossAmount + trade.fee
        state.cashFlow -= trade.grossAmount + trade.fee
      } else entries.set(trade.symbol, { entry: trade, shares: trade.quantity, invested: trade.grossAmount + trade.fee, cashFlow: -(trade.grossAmount + trade.fee) })
    }
    else {
      const state = entries.get(trade.symbol)
      if (!state) continue
      state.shares -= trade.quantity
      state.cashFlow += trade.grossAmount - trade.fee
      if (state.shares <= 0) {
        cycles.push({ symbol: trade.symbol, name: trade.name, entryDate: state.entry.date, exitDate: trade.date, heldDays: dateIndex.get(trade.date)! - dateIndex.get(state.entry.date)!, pnl: round(state.cashFlow), returnPercent: round(state.cashFlow / state.invested * 100), reason: trade.reason })
        entries.delete(trade.symbol)
      }
    }
  }
  let losingStreak = 0, maxLosingStreak = 0
  for (const c of cycles) { losingStreak = c.pnl < 0 ? losingStreak + 1 : 0; maxLosingStreak = Math.max(maxLosingStreak, losingStreak) }
  const winners = cycles.filter(c => c.pnl > 0), losers = cycles.filter(c => c.pnl < 0)
  const grossWin = winners.reduce((s, c) => s + c.pnl, 0), grossLoss = -losers.reduce((s, c) => s + c.pnl, 0)
  const months = [...new Set(curve.map(p => p.date.slice(0, 7)))].map(month => {
    const rows = curve.filter(p => p.date.startsWith(month)), firstIndex = dateIndex.get(rows[0].date)!, before = firstIndex > 0 ? curve[firstIndex - 1].equity : initial
    const benchmarkBefore = firstIndex > 0 ? bm.get(curve[firstIndex - 1].date)! : bm.get(rows[0].date)!
    return { month, pnl: round(rows.at(-1)!.equity - before), returnPercent: round((rows.at(-1)!.equity / before - 1) * 100), benchmarkReturnPercent: round((bm.get(rows.at(-1)!.date)! / benchmarkBefore - 1) * 100), averageExposurePercent: round(rows.reduce((s, p) => s + p.investedValue / p.equity * 100, 0) / rows.length), trades: path.trades.filter(t => t.date.startsWith(month)).length }
  })
  const rallies = []
  for (let i = 0; i + 20 < curve.length; i++) {
    const a = curve[i], b = curve[i + 20], benchmarkReturn = (bm.get(b.date)! / bm.get(a.date)! - 1) * 100, strategyReturn = (b.equity / a.equity - 1) * 100
    if (benchmarkReturn >= 5 && strategyReturn < benchmarkReturn) rallies.push({ startDate: a.date, endDate: b.date, benchmarkReturnPercent: round(benchmarkReturn), strategyReturnPercent: round(strategyReturn), gapPercent: round(benchmarkReturn - strategyReturn), averageExposurePercent: round(curve.slice(i, i + 21).reduce((s, p) => s + p.investedValue / p.equity * 100, 0) / 21), index: i })
  }
  const missedRallies: typeof rallies = []
  for (const r of rallies.sort((a, b) => b.gapPercent - a.gapPercent)) if (missedRallies.every(x => Math.abs(x.index - r.index) > 20) && missedRallies.length < 3) missedRallies.push(r)
  return {
    startDate: path.metrics.startDate, endDate: path.metrics.endDate,
    episodes: episodes.sort((a, b) => b.drawdownPercent - a.drawdownPercent).slice(0, 5),
    longestUnderwaterDays: Math.max(0, ...episodes.map(e => e.underwaterDays)), attribution,
    closedCycles: cycles.length, winRatePercent: cycles.length ? round(winners.length / cycles.length * 100) : null,
    profitFactor: grossLoss ? round(grossWin / grossLoss) : null, maxLosingStreak,
    quickLosses: cycles.filter(c => c.pnl < 0 && c.heldDays <= 20), stopLossExits: cycles.filter(c => c.reason === 'position_stop_loss'),
    bestCycles: [...cycles].sort((a, b) => b.pnl - a.pnl).slice(0, 10),
    worstCycles: [...cycles].sort((a, b) => a.pnl - b.pnl).slice(0, 10),
    worstMonths: [...months].sort((a, b) => a.returnPercent - b.returnPercent).slice(0, 5), months, missedRallies,
    caveats: '损益归因包含持仓市值变化和成交费用；完整持仓周期统计不含未平仓，连续亏损按成交顺序（同日先后非独立事件）；踏空为相对100%沪深300价格指数的描述，不证明过滤规则单独造成差额。分段标签事后统计，不参与交易。',
  }
}
