import { createHash } from 'node:crypto'
import { prisma } from '../../db/prisma.js'

type Candle = { date: string; open: number; high: number; low: number; close: number }
type Sector = 'AI算力与半导体' | '新能源' | '机器人与智能制造' | '电网设备' | '航空航天'
type Asset = { symbol: string; name: string; sector: Sector }
type Regime = 'strong_up' | 'up' | 'sideways' | 'down'
type Variant = {
  id: string
  name: string
  dynamicCore: boolean
  regimeGrid: boolean
  relativeStrengthGate: boolean
  slippageBps: number
  coreProfile: 'fixed' | 'light_guard' | 'soft_guard' | 'down_guard' | 'conservative' | 'balanced' | 'aggressive'
  protectionCap: number
  protectionDays: number
}
type Lot = { acquiredOn: string; quantity: number; unitCost: number; targetPrice: number }

const universe: Asset[] = [
  { symbol: '688981', name: '中芯国际', sector: 'AI算力与半导体' }, { symbol: '603501', name: '豪威集团', sector: 'AI算力与半导体' },
  { symbol: '688041', name: '海光信息', sector: 'AI算力与半导体' }, { symbol: '688256', name: '寒武纪', sector: 'AI算力与半导体' },
  { symbol: '002371', name: '北方华创', sector: 'AI算力与半导体' }, { symbol: '000977', name: '浪潮信息', sector: 'AI算力与半导体' },
  { symbol: '603019', name: '中科曙光', sector: 'AI算力与半导体' }, { symbol: '000938', name: '紫光股份', sector: 'AI算力与半导体' },
  { symbol: '300308', name: '中际旭创', sector: 'AI算力与半导体' }, { symbol: '002230', name: '科大讯飞', sector: 'AI算力与半导体' },
  { symbol: '688111', name: '金山办公', sector: 'AI算力与半导体' },
  { symbol: '300750', name: '宁德时代', sector: '新能源' }, { symbol: '002594', name: '比亚迪', sector: '新能源' },
  { symbol: '601012', name: '隆基绿能', sector: '新能源' }, { symbol: '300274', name: '阳光电源', sector: '新能源' },
  { symbol: '002129', name: 'TCL中环', sector: '新能源' }, { symbol: '688599', name: '天合光能', sector: '新能源' },
  { symbol: '300014', name: '亿纬锂能', sector: '新能源' }, { symbol: '002812', name: '恩捷股份', sector: '新能源' },
  { symbol: '002709', name: '天赐材料', sector: '新能源' },
  { symbol: '300124', name: '汇川技术', sector: '机器人与智能制造' }, { symbol: '002747', name: '埃斯顿', sector: '机器人与智能制造' },
  { symbol: '688017', name: '绿的谐波', sector: '机器人与智能制造' }, { symbol: '300024', name: '机器人', sector: '机器人与智能制造' },
  { symbol: '002050', name: '三花智控', sector: '机器人与智能制造' },
  { symbol: '600406', name: '国电南瑞', sector: '电网设备' }, { symbol: '601126', name: '四方股份', sector: '电网设备' },
  { symbol: '000400', name: '许继电气', sector: '电网设备' }, { symbol: '600089', name: '特变电工', sector: '电网设备' },
  { symbol: '002028', name: '思源电气', sector: '电网设备' },
  { symbol: '600893', name: '航发动力', sector: '航空航天' }, { symbol: '600760', name: '中航沈飞', sector: '航空航天' },
  { symbol: '002179', name: '中航光电', sector: '航空航天' }, { symbol: '600118', name: '中国卫星', sector: '航空航天' },
]

const variants: Variant[] = [
  { id: 'v3_fixed_core', name: 'V3-B｜固定核心仓＋普通网格', dynamicCore: false, regimeGrid: false, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'fixed', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_dynamic_core', name: 'V4-C｜保守动态核心仓＋普通网格', dynamicCore: true, regimeGrid: false, relativeStrengthGate: true, slippageBps: 5, coreProfile: 'conservative', protectionCap: .15, protectionDays: 10 },
  { id: 'v4_regime_grid', name: 'V4-G｜固定核心仓＋三态网格', dynamicCore: false, regimeGrid: true, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'fixed', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_light_guard', name: 'V4-LG｜确认下行核心仓减至40%＋普通网格', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'light_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_light_guard_10bp', name: 'V4-LG-S01｜轻保护双边10bp', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 10, coreProfile: 'light_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_light_guard_20bp', name: 'V4-LG-S02｜轻保护双边20bp', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 20, coreProfile: 'light_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_soft_guard', name: 'V4-SG｜确认下行核心仓减至30%＋普通网格', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'soft_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_soft_guard_10bp', name: 'V4-SG-S01｜软保护双边10bp', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 10, coreProfile: 'soft_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_soft_guard_20bp', name: 'V4-SG-S02｜软保护双边20bp', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 20, coreProfile: 'soft_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_down_guard', name: 'V4-DG｜仅确认下行削减核心仓＋普通网格', dynamicCore: true, regimeGrid: false, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'down_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_core_down_guard_regime', name: 'V4-DGG｜仅确认下行削减核心仓＋三态网格', dynamicCore: true, regimeGrid: true, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'down_guard', protectionCap: .5, protectionDays: 0 },
  { id: 'v4_combined_conservative', name: 'V4-CG1｜保守动态核心仓＋三态网格', dynamicCore: true, regimeGrid: true, relativeStrengthGate: true, slippageBps: 5, coreProfile: 'conservative', protectionCap: .15, protectionDays: 10 },
  { id: 'v4_combined', name: 'V4-CG2｜均衡动态核心仓＋三态网格', dynamicCore: true, regimeGrid: true, relativeStrengthGate: true, slippageBps: 5, coreProfile: 'balanced', protectionCap: .3, protectionDays: 5 },
  { id: 'v4_combined_aggressive', name: 'V4-CG3｜进取动态核心仓＋三态网格', dynamicCore: true, regimeGrid: true, relativeStrengthGate: true, slippageBps: 5, coreProfile: 'aggressive', protectionCap: .4, protectionDays: 5 },
  { id: 'v4_combined_no_rs', name: 'V4-A01｜均衡组合取消相对强弱门', dynamicCore: true, regimeGrid: true, relativeStrengthGate: false, slippageBps: 5, coreProfile: 'balanced', protectionCap: .3, protectionDays: 5 },
  { id: 'v4_combined_10bp', name: 'V4-S01｜均衡组合双边10bp', dynamicCore: true, regimeGrid: true, relativeStrengthGate: true, slippageBps: 10, coreProfile: 'balanced', protectionCap: .3, protectionDays: 5 },
  { id: 'v4_combined_20bp', name: 'V4-S02｜均衡组合双边20bp', dynamicCore: true, regimeGrid: true, relativeStrengthGate: true, slippageBps: 20, coreProfile: 'balanced', protectionCap: .3, protectionDays: 5 },
]

const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value))
const dateKey = (date: Date) => date.toISOString().slice(0, 10)
const stableHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const addYears = (value: string, years: number) => {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCFullYear(date.getUTCFullYear() + years)
  return dateKey(date)
}
const ma = (candles: Candle[], endExclusive: number, length: number) => endExclusive >= length
  ? mean(candles.slice(endExclusive - length, endExclusive).map((item) => item.close))
  : null
const atr = (candles: Candle[], endExclusive: number, length = 14) => {
  if (endExclusive <= length) return null
  const values: number[] = []
  for (let index = endExclusive - length; index < endExclusive; index += 1) {
    const current = candles[index]
    const previous = candles[index - 1]?.close || current.open
    values.push(Math.max(current.high - current.low, Math.abs(current.high - previous), Math.abs(current.low - previous)))
  }
  return mean(values)
}

function metrics(curve: Array<{ date: string; equity: number; exposurePercent: number }>, initialCapital = 100_000) {
  let peak = initialCapital
  let maximumDrawdown = 0
  let previous = initialCapital
  const returns: number[] = []
  for (const point of curve) {
    peak = Math.max(peak, point.equity)
    maximumDrawdown = Math.max(maximumDrawdown, peak > 0 ? (peak - point.equity) / peak * 100 : 0)
    returns.push(previous > 0 ? point.equity / previous - 1 : 0)
    previous = point.equity
  }
  const totalReturn = curve.length ? (curve.at(-1)!.equity / initialCapital - 1) * 100 : 0
  const years = curve.length / 252
  const average = mean(returns)
  const variance = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (returns.length - 1) : 0
  const annualized = years > .5 ? ((curve.at(-1)!.equity / initialCapital) ** (1 / years) - 1) * 100 : null
  return {
    totalReturnPercent: round(totalReturn), annualizedReturnPercent: annualized === null ? null : round(annualized),
    maxDrawdownPercent: round(maximumDrawdown), sharpe: variance > 0 ? round(average / Math.sqrt(variance) * Math.sqrt(252)) : null,
    calmar: annualized !== null && maximumDrawdown > 0 ? round(annualized / maximumDrawdown) : null,
    averageExposurePercent: round(mean(curve.map((point) => point.exposurePercent))),
  }
}

function cost(notional: number, side: 'buy' | 'sell', slippageBps: number) {
  const commission = Math.max(5, notional * .0003)
  const stamp = side === 'sell' ? notional * .0005 : 0
  const transfer = notional * .00001
  return commission + stamp + transfer + notional * slippageBps / 10_000
}

function detectRegime(candles: Candle[], benchmark: Candle[], index: number, variant: Variant): Regime {
  const previous = candles[index - 1]
  const benchmarkPrevious = benchmark[index - 1]
  const asset20 = ma(candles, index, 20)!
  const asset60 = ma(candles, index, 60)!
  const asset120 = ma(candles, index, 120)!
  const prior60 = ma(candles, index - 5, 60)!
  const benchmark60 = ma(benchmark, index, 60)!
  const benchmark120 = ma(benchmark, index, 120)!
  const priorBenchmark60 = ma(benchmark, index - 5, 60)!
  const assetReturn20 = previous.close / candles[index - 21].close - 1
  const benchmarkReturn20 = benchmarkPrevious.close / benchmark[index - 21].close - 1
  const relativeStrong = assetReturn20 > benchmarkReturn20
  const marketRiskOn = benchmarkPrevious.close > benchmark120 && benchmark60 >= priorBenchmark60
  const strong = marketRiskOn && previous.close > asset20 && asset20 > asset60 && asset60 > asset120 && asset60 > prior60
    && (!variant.relativeStrengthGate || relativeStrong)
  if (strong) return 'strong_up'
  if (marketRiskOn && previous.close > asset60 && asset60 >= prior60 && (!variant.relativeStrengthGate || relativeStrong)) return 'up'
  if (!marketRiskOn && previous.close < asset120 && asset60 < prior60) return 'down'
  return 'sideways'
}

const targetCoreWeight = (regime: Regime, profile: Variant['coreProfile']) => ({
  fixed: { strong_up: .5, up: .5, sideways: .5, down: .5 },
  light_guard: { strong_up: .5, up: .5, sideways: .5, down: .4 },
  soft_guard: { strong_up: .5, up: .5, sideways: .5, down: .3 },
  down_guard: { strong_up: .5, up: .5, sideways: .5, down: .1 },
  conservative: { strong_up: .65, up: .5, sideways: .3, down: .1 },
  balanced: { strong_up: .75, up: .65, sideways: .45, down: .15 },
  aggressive: { strong_up: .8, up: .7, sideways: .55, down: .2 },
} as const)[profile][regime]
const satelliteCap = (regime: Regime, regimeGrid: boolean) => regimeGrid
  ? ({ strong_up: .2, up: .2, sideways: .3, down: 0 } as const)[regime]
  : .4

function simulate(asset: Asset, candles: Candle[], benchmark: Candle[], startIndex: number, variant: Variant, sequence: 'sell_first' | 'buy_first') {
  const initialCapital = 100_000
  let cash = initialCapital
  let coreQuantity = 0
  let coreAverageCost = 0
  let coreRealizedPnl = 0
  let totalFees = 0
  let turnover = 0
  let anchor = candles[startIndex].open
  let peakPriceWhileCore = 0
  let protectionUntil = -1
  let lastCoreTradeIndex = -99
  let previousRegime: Regime | null = null
  let coreTradeCount = 0
  let gridTradeCount = 0
  let completedCycles = 0
  let gridRealizedPnl = 0
  const lots: Lot[] = []
  const curve: Array<{ date: string; equity: number; exposurePercent: number; regime: Regime; coreWeight: number; satelliteWeight: number }> = []
  const stateDays: Record<Regime, number> = { strong_up: 0, up: 0, sideways: 0, down: 0 }

  const satelliteQuantity = () => lots.reduce((sum, lot) => sum + lot.quantity, 0)
  const equityAt = (price: number) => cash + (coreQuantity + satelliteQuantity()) * price
  const tradeCore = (candle: Candle, targetWeight: number) => {
    const equity = equityAt(candle.open)
    const desired = Math.floor((equity * targetWeight / candle.open) / 100) * 100
    let quantity = desired - coreQuantity
    if (Math.abs(quantity * candle.open) < equity * .075) return false
    if (quantity > 0) {
      let notional = quantity * candle.open
      let fee = cost(notional, 'buy', variant.slippageBps)
      while (quantity > 0 && cash - notional - fee < initialCapital * .1) {
        quantity -= 100; notional = quantity * candle.open; fee = cost(notional, 'buy', variant.slippageBps)
      }
      if (quantity <= 0) return false
      coreAverageCost = (coreAverageCost * coreQuantity + notional + fee) / (coreQuantity + quantity)
      coreQuantity += quantity; cash -= notional + fee; totalFees += fee; turnover += notional; coreTradeCount += 1
      return true
    }
    quantity = Math.min(coreQuantity, Math.abs(quantity))
    if (quantity <= 0) return false
    const notional = quantity * candle.open
    const fee = cost(notional, 'sell', variant.slippageBps)
    coreRealizedPnl += notional - fee - quantity * coreAverageCost
    coreQuantity -= quantity; cash += notional - fee; totalFees += fee; turnover += notional; coreTradeCount += 1
    if (coreQuantity === 0) coreAverageCost = 0
    return true
  }
  const exitSatellite = (candle: Candle) => {
    const eligible = lots.filter((lot) => lot.acquiredOn < candle.date)
    const quantity = eligible.reduce((sum, lot) => sum + lot.quantity, 0)
    if (!quantity) return false
    const notional = quantity * candle.open
    const fee = cost(notional, 'sell', variant.slippageBps)
    const basis = eligible.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0)
    cash += notional - fee; totalFees += fee; turnover += notional; gridRealizedPnl += notional - fee - basis; gridTradeCount += 1
    for (const lot of eligible) lots.splice(lots.indexOf(lot), 1)
    return true
  }
  const sellGrid = (candle: Candle) => {
    const eligible = lots.filter((lot) => lot.acquiredOn < candle.date && candle.high >= lot.targetPrice).sort((a, b) => a.targetPrice - b.targetPrice)
    const lot = eligible[0]
    if (!lot) return false
    const notional = lot.quantity * lot.targetPrice
    const fee = cost(notional, 'sell', variant.slippageBps)
    cash += notional - fee; totalFees += fee; turnover += notional; gridRealizedPnl += notional - fee - lot.quantity * lot.unitCost
    gridTradeCount += 1; completedCycles += 1; lots.splice(lots.indexOf(lot), 1)
    return true
  }
  const buyGrid = (candle: Candle, regime: Regime, spacing: number) => {
    if (regime === 'down') return false
    const equity = equityAt(candle.close)
    const capValue = equity * satelliteCap(regime, variant.regimeGrid)
    const currentValue = satelliteQuantity() * candle.close
    const targetValue = Math.min(equity * .1, Math.max(0, capValue - currentValue))
    const level = Math.min(4, lots.length + 1)
    const limit = anchor * (1 - spacing * level)
    if (targetValue <= 0 || candle.low > limit) return false
    let quantity = Math.floor((targetValue / limit) / 100) * 100
    let notional = quantity * limit
    let fee = cost(notional, 'buy', variant.slippageBps)
    while (quantity > 0 && cash - notional - fee < initialCapital * .1) {
      quantity -= 100; notional = quantity * limit; fee = cost(notional, 'buy', variant.slippageBps)
    }
    if (!quantity) return false
    const sellMultiplier = variant.regimeGrid ? (regime === 'strong_up' ? 2 : regime === 'up' ? 1.5 : 1) : 1
    cash -= notional + fee; totalFees += fee; turnover += notional; gridTradeCount += 1
    lots.push({ acquiredOn: candle.date, quantity, unitCost: (notional + fee) / quantity, targetPrice: limit * (1 + spacing * sellMultiplier) })
    return true
  }

  for (let index = startIndex; index < candles.length; index += 1) {
    const candle = candles[index]
    let regime = detectRegime(candles, benchmark, index, variant)
    stateDays[regime] += 1
    const previous = candles[index - 1]
    const currentAtr = atr(candles, index) || previous.close * .025
    const spacing = clamp(currentAtr / previous.close, .015, .05)
    if (coreQuantity > 0) peakPriceWhileCore = Math.max(peakPriceWhileCore || previous.close, previous.close)
    const protectionDistance = Math.max(.08, 3 * currentAtr / previous.close)
    if (variant.dynamicCore && index >= protectionUntil && coreQuantity > 0 && peakPriceWhileCore > 0 && previous.close / peakPriceWhileCore - 1 <= -protectionDistance) {
      protectionUntil = index + variant.protectionDays
      peakPriceWhileCore = previous.close
    }
    let coreTarget: number = targetCoreWeight(regime, variant.coreProfile)
    if (variant.dynamicCore && index < protectionUntil) coreTarget = Math.min(coreTarget, variant.protectionCap)
    const regimeChanged = regime !== previousRegime
    const urgent = regime === 'down' || index < protectionUntil
    if (index === startIndex || (variant.dynamicCore && (urgent || regimeChanged || index - lastCoreTradeIndex >= 5))) {
      if (tradeCore(candle, coreTarget)) lastCoreTradeIndex = index
    }
    if (coreQuantity === 0) peakPriceWhileCore = 0
    if (variant.regimeGrid && regime === 'down') exitSatellite(candle)
    const ma30 = ma(candles, index, 30)!
    const priorMa30 = ma(candles, index - 5, 30)!
    const legacyPaused = !variant.regimeGrid && previous.close < ma30 && ma30 < priorMa30
    if (previous.close > anchor * (1 + spacing * 2) || (regimeChanged && Math.abs(previous.close - anchor) / anchor > spacing * 2)) anchor = previous.close
    const actions = sequence === 'sell_first' ? ['sell', 'buy'] : ['buy', 'sell']
    for (const action of actions) {
      if (action === 'sell') sellGrid(candle)
      else if (!legacyPaused) buyGrid(candle, regime, spacing)
    }
    const satellite = satelliteQuantity()
    const equity = equityAt(candle.close)
    curve.push({
      date: candle.date, equity: round(equity, 2), exposurePercent: round((coreQuantity + satellite) * candle.close / equity * 100), regime,
      coreWeight: round(coreQuantity * candle.close / equity * 100), satelliteWeight: round(satellite * candle.close / equity * 100),
    })
    previousRegime = regime
  }

  const first = candles[startIndex]
  const holdQuantity = Math.floor((initialCapital * .7 / first.open) / 100) * 100
  const holdFee = cost(holdQuantity * first.open, 'buy', variant.slippageBps)
  const holdCash = initialCapital - holdQuantity * first.open - holdFee
  const holdCurve = candles.slice(startIndex).map((candle) => ({ date: candle.date, equity: holdCash + holdQuantity * candle.close, exposurePercent: 70 }))
  const resultMetrics = metrics(curve)
  const holdMetrics = metrics(holdCurve)
  const finalClose = candles.at(-1)!.close
  const satelliteUnrealized = lots.reduce((sum, lot) => sum + lot.quantity * (finalClose - lot.unitCost), 0)
  const coreUnrealized = coreQuantity * (finalClose - coreAverageCost)
  let bestStart = startIndex
  let bestReturn = -Infinity
  for (let index = startIndex; index + 60 < candles.length; index += 1) {
    const value = candles[index + 60].close / candles[index].close - 1
    if (value > bestReturn) { bestReturn = value; bestStart = index }
  }
  const curveOffset = bestStart - startIndex
  const strategyWaveReturn = curve[curveOffset + 60].equity / curve[curveOffset].equity - 1
  const holdWaveReturn = holdCurve[curveOffset + 60].equity / holdCurve[curveOffset].equity - 1
  return {
    asset, sequence, metrics: {
      ...resultMetrics, holdTotalReturnPercent: holdMetrics.totalReturnPercent, holdMaxDrawdownPercent: holdMetrics.maxDrawdownPercent,
      incrementalReturnVsHoldPercent: round(resultMetrics.totalReturnPercent - holdMetrics.totalReturnPercent),
      drawdownImprovementVsHoldPoints: round(holdMetrics.maxDrawdownPercent - resultMetrics.maxDrawdownPercent),
      coreRealizedPnl: round(coreRealizedPnl, 2), coreUnrealizedPnl: round(coreUnrealized, 2), gridRealizedPnl: round(gridRealizedPnl, 2),
      gridUnrealizedPnl: round(satelliteUnrealized, 2), totalFees: round(totalFees, 2), turnoverPercent: round(turnover / initialCapital * 100),
      coreTradeCount, gridTradeCount, completedCycles, mainWaveAssetReturnPercent: round(bestReturn * 100),
      mainWaveStrategyReturnPercent: round(strategyWaveReturn * 100),
      mainWaveCapturePercent: holdWaveReturn > 0 ? round(strategyWaveReturn / holdWaveReturn * 100) : null,
      averageCoreWeightPercent: round(mean(curve.map((point) => point.coreWeight))), averageSatelliteWeightPercent: round(mean(curve.map((point) => point.satelliteWeight))),
    }, stateDays, curve, holdCurve,
  }
}

type Simulation = ReturnType<typeof simulate>
const conservative = (asset: Asset, candles: Candle[], benchmark: Candle[], startIndex: number, variant: Variant) => {
  const sellFirst = simulate(asset, candles, benchmark, startIndex, variant, 'sell_first')
  const buyFirst = simulate(asset, candles, benchmark, startIndex, variant, 'buy_first')
  return sellFirst.metrics.totalReturnPercent <= buyFirst.metrics.totalReturnPercent ? sellFirst : buyFirst
}

function aggregate(simulations: Simulation[]) {
  const commonStart = simulations.map((item) => item.curve[0].date).sort().at(-1)!
  const dates = Array.from(new Set(simulations.flatMap((item) => item.curve.map((point) => point.date))))
    .filter((date) => date >= commonStart)
    .sort()
  const curveMaps = simulations.map((item) => new Map(item.curve.map((point) => [point.date, point])))
  const holdMaps = simulations.map((item) => new Map(item.holdCurve.map((point) => [point.date, point])))
  const lastCurve = simulations.map((item) => item.curve.find((point) => point.date >= commonStart)!)
  const lastHold = simulations.map((item) => item.holdCurve.find((point) => point.date >= commonStart)!)
  const curve = dates.map((date) => {
    curveMaps.forEach((map, index) => { const point = map.get(date); if (point) lastCurve[index] = point })
    return { date, equity: round(mean(lastCurve.map((point) => point.equity)), 2), exposurePercent: round(mean(lastCurve.map((point) => point.exposurePercent))) }
  })
  const holdCurve = dates.map((date) => {
    holdMaps.forEach((map, index) => { const point = map.get(date); if (point) lastHold[index] = point })
    return { date, equity: round(mean(lastHold.map((point) => point.equity)), 2), exposurePercent: 70 }
  })
  const value = metrics(curve)
  const hold = metrics(holdCurve)
  return {
    metrics: {
      ...value, holdTotalReturnPercent: hold.totalReturnPercent, holdMaxDrawdownPercent: hold.maxDrawdownPercent,
      incrementalReturnVsHoldPercent: round(value.totalReturnPercent - hold.totalReturnPercent),
      drawdownImprovementVsHoldPoints: round(hold.maxDrawdownPercent - value.maxDrawdownPercent),
      medianAssetReturnPercent: round([...simulations].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[Math.floor(simulations.length / 2)].metrics.totalReturnPercent),
      positiveAssetCount: simulations.filter((item) => item.metrics.totalReturnPercent > 0).length,
      baselineBeatCount: 0,
      averageMainWaveCapturePercent: round(mean(simulations.map((item) => item.metrics.mainWaveCapturePercent || 0))),
      averageCoreWeightPercent: round(mean(simulations.map((item) => item.metrics.averageCoreWeightPercent))),
      averageSatelliteWeightPercent: round(mean(simulations.map((item) => item.metrics.averageSatelliteWeightPercent))),
      totalFees: round(mean(simulations.map((item) => item.metrics.totalFees)), 2),
    }, curve, holdCurve,
  }
}

class VolatilityGridV4ResearchService {
  private async load(symbol: string, benchmark = false) {
    const rows = await prisma.marketBarCanonical.findMany({
      where: { symbol, market: 'CN', timeframe: '1d', adjustType: benchmark ? 'none' : 'qfq', dataVersion: benchmark ? 'benchmark.price_index.v1' : 'canonical.qfq.v1' },
      orderBy: { tradeDate: 'asc' },
    })
    return rows.map((row) => ({ date: dateKey(row.tradeDate), open: Number(row.openPrice || row.closePrice), high: Number(row.highPrice || row.closePrice), low: Number(row.lowPrice || row.closePrice), close: row.closePrice }))
      .filter((row) => [row.open, row.high, row.low, row.close].every((value) => Number.isFinite(value) && value > 0))
  }

  async run() {
    const [benchmarkRaw, ...loaded] = await Promise.all([
      this.load('000300.SH', true),
      ...universe.map(async (asset) => ({ asset, candles: await this.load(asset.symbol) })),
    ])
    const commonEnd = [benchmarkRaw.at(-1)?.date || '', ...loaded.map((item) => item.candles.at(-1)?.date || '')].sort()[0]
    const startTarget = addYears(commonEnd, -3)
    const benchmarkByDate = new Map(benchmarkRaw.map((item) => [item.date, item]))
    const prepared = loaded.map(({ asset, candles }) => {
      const aligned = candles.filter((item) => item.date <= commonEnd && benchmarkByDate.has(item.date))
      const benchmark = aligned.map((item) => benchmarkByDate.get(item.date)!)
      const startIndex = aligned.findIndex((item, index) => item.date >= startTarget && index >= 140)
      if (startIndex < 0 || aligned.length - startIndex < 700) throw new Error(`${asset.symbol}三年共同样本不足`)
      return { asset, candles: aligned, benchmark, startIndex }
    })
    const results = variants.map((variant) => {
      const assets = prepared.map((item) => conservative(item.asset, item.candles, item.benchmark, item.startIndex, variant))
      return { id: variant.id, name: variant.name, parameters: variant, assets: assets.map((item) => ({ asset: item.asset, sequence: item.sequence, metrics: item.metrics, stateDays: item.stateDays })), portfolio: aggregate(assets) }
    })
    const baseline = results[0]
    for (const result of results) result.portfolio.metrics.baselineBeatCount = result.assets.filter((item, index) => item.metrics.totalReturnPercent > baseline.assets[index].metrics.totalReturnPercent).length
    const combined = results.find((item) => item.id === 'v4_combined')!
    const cost10 = results.find((item) => item.id === 'v4_combined_10bp')!
    const cost20 = results.find((item) => item.id === 'v4_combined_20bp')!
    const tradeoff = results.find((item) => item.id === 'v4_core_soft_guard')!
    const tradeoff10 = results.find((item) => item.id === 'v4_core_soft_guard_10bp')!
    const tradeoff20 = results.find((item) => item.id === 'v4_core_soft_guard_20bp')!
    const sectorResults = Array.from(new Set(universe.map((item) => item.sector))).map((sector) => {
      const indices = universe.map((item, index) => item.sector === sector ? index : -1).filter((index) => index >= 0)
      return {
        sector, count: indices.length,
        variants: results.map((result) => ({ id: result.id, totalReturnPercent: round(mean(indices.map((index) => result.assets[index].metrics.totalReturnPercent))), maxDrawdownPercent: round(mean(indices.map((index) => result.assets[index].metrics.maxDrawdownPercent))), mainWaveCapturePercent: round(mean(indices.map((index) => result.assets[index].metrics.mainWaveCapturePercent || 0))) })),
      }
    })
    const acceptance = {
      atLeastThirtyStocks: prepared.length >= 30,
      atLeastSevenHundredCommonDays: combined.portfolio.curve.length >= 700,
      beatsV3TotalReturn: combined.portfolio.metrics.totalReturnPercent > baseline.portfolio.metrics.totalReturnPercent,
      improvesV3DrawdownByFivePoints: combined.portfolio.metrics.maxDrawdownPercent <= baseline.portfolio.metrics.maxDrawdownPercent - 5,
      beatsV3OnMajorityOfStocks: combined.portfolio.metrics.baselineBeatCount >= Math.ceil(prepared.length / 2),
      positiveAbsoluteReturn: combined.portfolio.metrics.totalReturnPercent > 0,
      twentyBpStillPositive: cost20.portfolio.metrics.totalReturnPercent > 0,
      tenBpStillBeatsV3: cost10.portfolio.metrics.totalReturnPercent > baseline.portfolio.metrics.totalReturnPercent,
      averageMainWaveCaptureAboveSixtyPercent: combined.portfolio.metrics.averageMainWaveCapturePercent >= 60,
      maximumDrawdownBelowTwentyFivePercent: combined.portfolio.metrics.maxDrawdownPercent < 25,
    }
    const tradeoffAcceptance = {
      annualizedReturnAtLeastTenPercent: (tradeoff.portfolio.metrics.annualizedReturnPercent || 0) >= 10,
      maximumDrawdownBelowFifteenPercent: tradeoff.portfolio.metrics.maxDrawdownPercent < 15,
      calmarNotBelowV3: (tradeoff.portfolio.metrics.calmar || 0) >= (baseline.portfolio.metrics.calmar || 0),
      beatsV3OnMajorityOfStocks: tradeoff.portfolio.metrics.baselineBeatCount >= Math.ceil(prepared.length / 2),
      positiveOnAtLeastTwentyFourStocks: tradeoff.portfolio.metrics.positiveAssetCount >= 24,
      retainsAtLeastSixtyPercentOfV3Return: tradeoff.portfolio.metrics.totalReturnPercent >= baseline.portfolio.metrics.totalReturnPercent * .6,
      mainWaveCaptureAboveSeventyPercent: tradeoff.portfolio.metrics.averageMainWaveCapturePercent >= 70,
      tenBpAbsoluteReturnPositive: tradeoff10.portfolio.metrics.totalReturnPercent > 0,
      twentyBpAbsoluteReturnPositive: tradeoff20.portfolio.metrics.totalReturnPercent > 0,
    }
    const passed = Object.values(acceptance).filter(Boolean).length
    const tradeoffPassed = Object.values(tradeoffAcceptance).filter(Boolean).length
    return {
      schemaVersion: 'fams.volatility-grid-core-regime-research.v4', generatedAt: new Date().toISOString(),
      researchPeriod: { startDate: combined.portfolio.curve[0].date, endDate: commonEnd, tradingDays: combined.portfolio.curve.length, warmupBars: 140 },
      universe: prepared.map((item) => ({ ...item.asset, bars: item.candles.length, availableFrom: item.candles[0].date, availableThrough: item.candles.at(-1)!.date })),
      methodology: {
        core: '核心仓独立于普通网格管理。保守/均衡/进取状态机使用前一日沪深300MA60/MA120、标的MA20/MA60/MA120、20日相对强弱及波动保护；V4-LG/V4-SG只在大盘关闭且标的跌破MA120、MA60下行时把核心仓从50%分别降至40%/30%。',
        grid: '三态网格在强升/上涨/震荡分别限制卫星容量20%/20%/30%，上涨时扩大止盈距离；下跌状态退出卫星仓并停止买入。',
        execution: '信号只使用前一交易日及更早数据，次日开盘调整核心仓；网格使用当日OHLC判断预挂限价，100股整数手、T+1、佣金最低5元、印花税、过户费及5/10/20bp方向滑点。',
        comparison: '每只股票独立使用10万元账户，组合为34只股票等权账户的平均净值；买入持有对照为首日70%仓位。',
      },
      variants: results, sectorResults, acceptance, tradeoffAcceptance,
      assessment: {
        passedCount: passed, totalCount: Object.keys(acceptance).length, passed: passed === Object.keys(acceptance).length,
        recommendation: null,
        walkForwardCandidate: tradeoffPassed === Object.keys(tradeoffAcceptance).length ? 'v4_core_soft_guard' : null,
        tradeoffPassedCount: tradeoffPassed,
        tradeoffTotalCount: Object.keys(tradeoffAcceptance).length,
        conclusion: `V4-CG通过${passed}/${Object.keys(acceptance).length}项结构研究门；V4-SG通过${tradeoffPassed}/${Object.keys(tradeoffAcceptance).length}项风险收益折中门。即使V4-SG可进入滚动样本外验证，它仍未超过V3-B总收益，因此不替换基线、不解锁交易。`,
      },
      inputSnapshotHash: stableHash({ commonEnd, universe: prepared.map((item) => [item.asset.symbol, item.candles.map((bar) => [bar.date, bar.open, bar.high, bar.low, bar.close])]), variants }),
      permissionState: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false }, notTradingAdvice: true,
    }
  }
}

export const volatilityGridV4ResearchService = new VolatilityGridV4ResearchService()
