import { createHash } from 'node:crypto'
import { prisma } from '../../db/prisma.js'

type Candle = {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
  amount: number | null
  sourceRef: string
}

type ResearchAsset = {
  symbol: string
  name: string
  assetType: 'stock' | 'etf'
}

type GridParameters = {
  id: string
  name: string
  atrMultiple: number
  minimumSpacingPercent: number
  maximumSpacingPercent: number
  coreWeight: number
  initialSatelliteWeight: number
  maximumExposureWeight: number
  lotWeight: number
  pauseOnFallingMa30: boolean
  exitSatelliteOnFallingMa30: boolean
  dynamicCoreRiskControl: boolean
  riskOffCoreWeight: number
  reanchorThresholdInGridSteps: number
  commissionRate: number
  minimumCommission: number
  stampDutyRate: number
  transferFeeRate: number
  slippageBps: number
}

type PositionLot = {
  acquiredOn: string
  quantity: number
  unitCost: number
  targetPrice: number
}

type Simulation = ReturnType<typeof simulate>

const researchAssets: ResearchAsset[] = [
  { symbol: '159851', name: '金科ETF', assetType: 'etf' },
  { symbol: '513770', name: '港股互联', assetType: 'etf' },
  { symbol: '600276', name: '恒瑞医药', assetType: 'stock' },
  { symbol: '601127', name: '赛力斯', assetType: 'stock' },
]

const baseParameters: GridParameters = {
  id: 'v3_atr_100',
  name: 'V3-B｜ATR 1.00倍动态循环网格',
  atrMultiple: 1,
  minimumSpacingPercent: 1.5,
  maximumSpacingPercent: 5,
  coreWeight: .5,
  initialSatelliteWeight: .2,
  maximumExposureWeight: .9,
  lotWeight: .1,
  pauseOnFallingMa30: true,
  exitSatelliteOnFallingMa30: false,
  dynamicCoreRiskControl: false,
  riskOffCoreWeight: .2,
  reanchorThresholdInGridSteps: 2,
  commissionRate: .0003,
  minimumCommission: 5,
  stampDutyRate: .0005,
  transferFeeRate: .00001,
  slippageBps: 5,
}

const candidates: GridParameters[] = [
  baseParameters,
  { ...baseParameters, id: 'v3_atr_075', name: 'V3-P01｜紧密网格 ATR 0.75倍', atrMultiple: .75 },
  { ...baseParameters, id: 'v3_atr_125', name: 'V3-P02｜宽网格 ATR 1.25倍', atrMultiple: 1.25 },
  { ...baseParameters, id: 'v3_satellite_20', name: 'V3-P03｜卫星容量20%', initialSatelliteWeight: .1, maximumExposureWeight: .8 },
  { ...baseParameters, id: 'v3_no_trend_pause', name: 'V3-A01｜取消MA30下跌暂停', pauseOnFallingMa30: false },
  { ...baseParameters, id: 'v3_trend_exit', name: 'V3-R01｜下行MA30退出卫星仓', exitSatelliteOnFallingMa30: true },
  { ...baseParameters, id: 'v3_defensive', name: 'V3-R02｜宽网格＋小卫星＋趋势退出', atrMultiple: 1.25, initialSatelliteWeight: .1, maximumExposureWeight: .8, exitSatelliteOnFallingMa30: true },
  { ...baseParameters, id: 'v3_defensive_slippage_10', name: 'V3-R02-S01｜防御组合双边10bp', atrMultiple: 1.25, initialSatelliteWeight: .1, maximumExposureWeight: .8, exitSatelliteOnFallingMa30: true, slippageBps: 10 },
  { ...baseParameters, id: 'v3_defensive_slippage_20', name: 'V3-R02-S02｜防御组合双边20bp', atrMultiple: 1.25, initialSatelliteWeight: .1, maximumExposureWeight: .8, exitSatelliteOnFallingMa30: true, slippageBps: 20 },
  { ...baseParameters, id: 'v3_core_risk_gate', name: 'V3-R03｜宽网格＋动态核心仓风险门', atrMultiple: 1.25, initialSatelliteWeight: .1, maximumExposureWeight: .8, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .2 },
  { ...baseParameters, id: 'v3_core_risk_gate_slippage_20', name: 'V3-R03-S02｜动态核心仓风险门双边20bp', atrMultiple: 1.25, initialSatelliteWeight: .1, maximumExposureWeight: .8, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .2, slippageBps: 20 },
  { ...baseParameters, id: 'v3_slippage_10', name: 'V3-S01｜双边10bp滑点', slippageBps: 10 },
  { ...baseParameters, id: 'v3_slippage_20', name: 'V3-S02｜双边20bp滑点', slippageBps: 20 },
  { ...baseParameters, id: 'v5_defensive_30_60', name: 'V5-A｜防守型 30%核心＋30%波动容量', atrMultiple: 1.25, coreWeight: .3, initialSatelliteWeight: .1, maximumExposureWeight: .6, lotWeight: .05, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .1 },
  { ...baseParameters, id: 'v5_balanced_40_70', name: 'V5-B｜均衡型 40%核心＋30%波动容量', atrMultiple: 1.25, coreWeight: .4, initialSatelliteWeight: .1, maximumExposureWeight: .7, lotWeight: .075, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .15 },
  { ...baseParameters, id: 'v5_balanced_tight', name: 'V5-B1｜均衡紧网 ATR 1.00倍', atrMultiple: 1, coreWeight: .4, initialSatelliteWeight: .1, maximumExposureWeight: .7, lotWeight: .075, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .15 },
  { ...baseParameters, id: 'v5_balanced_wide', name: 'V5-B2｜均衡宽网 ATR 1.50倍', atrMultiple: 1.5, minimumSpacingPercent: 2, maximumSpacingPercent: 6, coreWeight: .4, initialSatelliteWeight: .1, maximumExposureWeight: .7, lotWeight: .075, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .15 },
  { ...baseParameters, id: 'v5_capture_50_80', name: 'V5-C｜捕获型 50%核心＋30%波动容量', atrMultiple: 1.25, coreWeight: .5, initialSatelliteWeight: .1, maximumExposureWeight: .8, lotWeight: .1, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .2 },
  { ...baseParameters, id: 'v5_aggressive_60_90', name: 'V5-D｜进取型 60%核心＋30%波动容量', atrMultiple: 1.25, coreWeight: .6, initialSatelliteWeight: .1, maximumExposureWeight: .9, lotWeight: .1, exitSatelliteOnFallingMa30: true, dynamicCoreRiskControl: true, riskOffCoreWeight: .25 },
]

const allocationCandidateIds = ['v5_defensive_30_60', 'v5_balanced_40_70', 'v5_balanced_tight', 'v5_balanced_wide', 'v5_capture_50_80', 'v5_aggressive_60_90'] as const

const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value))
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const median = (values: number[]) => {
  if (!values.length) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const standardDeviation = (values: number[]) => {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}
const stableHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const dateKey = (date: Date) => date.toISOString().slice(0, 10)
const lastIndexWhere = <T>(values: T[], predicate: (value: T) => boolean) => {
  for (let index = values.length - 1; index >= 0; index -= 1) if (predicate(values[index])) return index
  return -1
}
const addYearsUtc = (date: Date, years: number) => {
  const next = new Date(date)
  next.setUTCFullYear(next.getUTCFullYear() + years)
  return next
}

function movingAverage(candles: Candle[], endExclusive: number, length: number) {
  if (endExclusive < length) return null
  return mean(candles.slice(endExclusive - length, endExclusive).map((candle) => candle.close))
}

function atr(candles: Candle[], endExclusive: number, length = 14) {
  if (endExclusive <= length) return null
  const values: number[] = []
  for (let index = endExclusive - length; index < endExclusive; index += 1) {
    const current = candles[index]
    const previousClose = candles[index - 1]?.close ?? current.open
    values.push(Math.max(current.high - current.low, Math.abs(current.high - previousClose), Math.abs(current.low - previousClose)))
  }
  return mean(values)
}

function transactionCost(notional: number, side: 'buy' | 'sell', assetType: 'stock' | 'etf', parameters: GridParameters) {
  const commission = Math.max(parameters.minimumCommission, notional * parameters.commissionRate)
  const stampDuty = side === 'sell' && assetType === 'stock' ? notional * parameters.stampDutyRate : 0
  const transferFee = assetType === 'stock' ? notional * parameters.transferFeeRate : 0
  return commission + stampDuty + transferFee
}

function roundPrice(price: number, assetType: 'stock' | 'etf', direction: 'buy' | 'sell') {
  const tick = assetType === 'etf' ? .001 : .01
  const scaled = direction === 'buy' ? Math.floor(price / tick + 1e-9) : Math.ceil(price / tick - 1e-9)
  return Math.max(tick, scaled * tick)
}

function calculateMetrics(curve: Array<{ date: string; equity: number; exposurePercent: number }>, initialCapital: number) {
  if (!curve.length) return { totalReturnPercent: 0, annualizedReturnPercent: null, maxDrawdownPercent: 0, sharpe: null, averageExposurePercent: 0 }
  let peak = initialCapital
  let maxDrawdown = 0
  const dailyReturns: number[] = []
  let previous = initialCapital
  for (const point of curve) {
    peak = Math.max(peak, point.equity)
    maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - point.equity) / peak * 100 : 0)
    dailyReturns.push(previous > 0 ? point.equity / previous - 1 : 0)
    previous = point.equity
  }
  const totalReturn = (curve.at(-1)!.equity / initialCapital - 1) * 100
  const years = curve.length / 252
  const volatility = standardDeviation(dailyReturns)
  return {
    totalReturnPercent: round(totalReturn),
    annualizedReturnPercent: years >= .5 ? round(((curve.at(-1)!.equity / initialCapital) ** (1 / years) - 1) * 100) : null,
    maxDrawdownPercent: round(maxDrawdown),
    sharpe: volatility > 0 ? round(mean(dailyReturns) / volatility * Math.sqrt(252)) : null,
    averageExposurePercent: round(mean(curve.map((point) => point.exposurePercent))),
  }
}

function simulate(candles: Candle[], startIndex: number, asset: ResearchAsset, parameters: GridParameters, sequence: 'sell_first' | 'buy_first', initialCapital = 100_000) {
  const start = candles[startIndex]
  const lotSize = 100
  const slippage = parameters.slippageBps / 10_000
  const initialExposure = parameters.coreWeight + parameters.initialSatelliteWeight
  const initialFill = start.open * (1 + slippage)
  let totalQuantity = Math.floor((initialCapital * initialExposure / initialFill) / lotSize) * lotSize
  let coreQuantity = Math.floor((initialCapital * parameters.coreWeight / initialFill) / lotSize) * lotSize
  let satelliteQuantity = Math.max(0, totalQuantity - coreQuantity)
  let initialNotional = totalQuantity * initialFill
  let initialFee = transactionCost(initialNotional, 'buy', asset.assetType, parameters)
  while (totalQuantity > 0 && initialNotional + initialFee > initialCapital) {
    totalQuantity -= lotSize
    satelliteQuantity = Math.max(0, totalQuantity - coreQuantity)
    initialNotional = totalQuantity * initialFill
    initialFee = transactionCost(initialNotional, 'buy', asset.assetType, parameters)
  }
  let cash = initialCapital - initialNotional - initialFee
  let anchor = start.open
  let totalFees = initialFee
  let grossTurnover = initialNotional
  let realizedGridPnl = 0
  let wins = 0
  let losses = 0
  let completedCycles = 0
  let reanchorCount = 0
  let pausedDays = 0
  let ambiguousDays = 0
  let riskOffExitCount = 0
  let riskOffActive = false
  let coreRiskOffActive = false
  let coreRiskOffCount = 0
  let coreRiskOnCount = 0
  const events: Array<{ date: string; side: 'buy' | 'sell'; quantity: number; price: number; fee: number; reason: string; realizedPnl: number | null }> = []
  const curve: Array<{ date: string; equity: number; exposurePercent: number; cash: number; quantity: number }> = []
  const lots: PositionLot[] = []
  const initialAtr = atr(candles, startIndex, 14) || start.open * .025
  const initialTotalQuantity = totalQuantity
  const initialSpacing = clamp(initialAtr / start.open * parameters.atrMultiple, parameters.minimumSpacingPercent / 100, parameters.maximumSpacingPercent / 100)
  const initialLotCount = Math.max(1, Math.round(parameters.initialSatelliteWeight / parameters.lotWeight))
  let remainingInitial = satelliteQuantity
  for (let index = 0; index < initialLotCount && remainingInitial > 0; index += 1) {
    const quantity = index === initialLotCount - 1 ? remainingInitial : Math.floor((satelliteQuantity / initialLotCount) / lotSize) * lotSize
    if (quantity <= 0) continue
    lots.push({ acquiredOn: '0000-00-00', quantity, unitCost: (initialNotional + initialFee) / Math.max(1, totalQuantity), targetPrice: roundPrice(initialFill * (1 + initialSpacing * (index + 1)), asset.assetType, 'sell') })
    remainingInitial -= quantity
  }

  const executeSell = (candle: Candle) => {
    const eligible = lots.filter((lot) => lot.acquiredOn < candle.date && candle.high >= lot.targetPrice).sort((left, right) => left.targetPrice - right.targetPrice)
    const lot = eligible[0]
    if (!lot) return false
    const price = roundPrice(lot.targetPrice * (1 - slippage), asset.assetType, 'sell')
    const notional = lot.quantity * price
    const fee = transactionCost(notional, 'sell', asset.assetType, parameters)
    cash += notional - fee
    totalQuantity -= lot.quantity
    totalFees += fee
    grossTurnover += notional
    const pnl = notional - fee - lot.quantity * lot.unitCost
    realizedGridPnl += pnl
    if (pnl >= 0) wins += 1
    else losses += 1
    completedCycles += 1
    events.push({ date: candle.date, side: 'sell', quantity: lot.quantity, price, fee: round(fee, 2), reason: 'satellite_cycle', realizedPnl: round(pnl, 2) })
    lots.splice(lots.indexOf(lot), 1)
    return true
  }

  const executeBuy = (candle: Candle, spacing: number, paused: boolean) => {
    if (paused) return false
    const exposureAtClose = totalQuantity * candle.close
    const maximumPositionValue = initialCapital * parameters.maximumExposureWeight
    const capacityValue = Math.max(0, maximumPositionValue - exposureAtClose)
    const targetValue = Math.min(initialCapital * parameters.lotWeight, capacityValue)
    const level = Math.min(4, lots.length + 1)
    const limit = roundPrice(anchor * (1 - spacing * level), asset.assetType, 'buy')
    if (candle.low > limit || targetValue <= 0) return false
    const price = roundPrice(limit * (1 + slippage), asset.assetType, 'buy')
    let quantity = Math.floor((targetValue / price) / lotSize) * lotSize
    let notional = quantity * price
    let fee = transactionCost(notional, 'buy', asset.assetType, parameters)
    const cashFloor = initialCapital * .1
    while (quantity > 0 && cash - notional - fee < cashFloor) {
      quantity -= lotSize
      notional = quantity * price
      fee = transactionCost(notional, 'buy', asset.assetType, parameters)
    }
    if (quantity <= 0) return false
    cash -= notional + fee
    totalQuantity += quantity
    totalFees += fee
    grossTurnover += notional
    const unitCost = (notional + fee) / quantity
    lots.push({ acquiredOn: candle.date, quantity, unitCost, targetPrice: roundPrice(price * (1 + spacing), asset.assetType, 'sell') })
    events.push({ date: candle.date, side: 'buy', quantity, price, fee: round(fee, 2), reason: 'dynamic_grid_entry', realizedPnl: null })
    return true
  }

  const exitSatelliteAtOpen = (candle: Candle) => {
    const eligible = lots.filter((lot) => lot.acquiredOn < candle.date)
    const quantity = eligible.reduce((sum, lot) => sum + lot.quantity, 0)
    if (quantity <= 0) return false
    const price = roundPrice(candle.open * (1 - slippage), asset.assetType, 'sell')
    const notional = quantity * price
    const fee = transactionCost(notional, 'sell', asset.assetType, parameters)
    const cost = eligible.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0)
    const pnl = notional - fee - cost
    cash += notional - fee
    totalQuantity -= quantity
    totalFees += fee
    grossTurnover += notional
    realizedGridPnl += pnl
    if (pnl >= 0) wins += 1
    else losses += 1
    completedCycles += eligible.length
    riskOffExitCount += 1
    events.push({ date: candle.date, side: 'sell', quantity, price, fee: round(fee, 2), reason: 'falling_ma30_satellite_exit', realizedPnl: round(pnl, 2) })
    for (const lot of eligible) lots.splice(lots.indexOf(lot), 1)
    return true
  }

  const rebalanceCoreAtOpen = (candle: Candle, targetWeight: number, reason: 'core_risk_off' | 'core_risk_on') => {
    const targetQuantity = Math.floor((initialCapital * targetWeight / candle.open) / lotSize) * lotSize
    if (targetQuantity === coreQuantity) return false
    if (targetQuantity < coreQuantity) {
      const quantity = coreQuantity - targetQuantity
      const price = roundPrice(candle.open * (1 - slippage), asset.assetType, 'sell')
      const notional = quantity * price
      const fee = transactionCost(notional, 'sell', asset.assetType, parameters)
      cash += notional - fee
      totalQuantity -= quantity
      coreQuantity -= quantity
      totalFees += fee
      grossTurnover += notional
      events.push({ date: candle.date, side: 'sell', quantity, price, fee: round(fee, 2), reason, realizedPnl: null })
      return true
    }
    const price = roundPrice(candle.open * (1 + slippage), asset.assetType, 'buy')
    let quantity = targetQuantity - coreQuantity
    let notional = quantity * price
    let fee = transactionCost(notional, 'buy', asset.assetType, parameters)
    const cashFloor = initialCapital * .1
    while (quantity > 0 && cash - notional - fee < cashFloor) {
      quantity -= lotSize
      notional = quantity * price
      fee = transactionCost(notional, 'buy', asset.assetType, parameters)
    }
    if (quantity <= 0) return false
    cash -= notional + fee
    totalQuantity += quantity
    coreQuantity += quantity
    totalFees += fee
    grossTurnover += notional
    events.push({ date: candle.date, side: 'buy', quantity, price, fee: round(fee, 2), reason, realizedPnl: null })
    return true
  }

  for (let index = startIndex; index < candles.length; index += 1) {
    const candle = candles[index]
    const previous = candles[index - 1]
    const ma5 = movingAverage(candles, index, 5)
    const priorMa5 = movingAverage(candles, index - 1, 5)
    const ma30 = movingAverage(candles, index, 30)
    const priorMa30 = movingAverage(candles, index - 1, 30)
    const ma20 = movingAverage(candles, index, 20)
    const priorMa20 = movingAverage(candles, index - 1, 20)
    const ma60 = movingAverage(candles, index, 60)
    const priorMa60 = movingAverage(candles, index - 1, 60)
    const ma120 = movingAverage(candles, index, 120)
    const currentAtr = atr(candles, index, 14)
    const reference = previous?.close || candle.open
    const spacing = clamp((currentAtr || reference * .025) / reference * parameters.atrMultiple, parameters.minimumSpacingPercent / 100, parameters.maximumSpacingPercent / 100)
    const paused = Boolean(parameters.pauseOnFallingMa30 && previous && ma30 && priorMa30 && previous.close < ma30 && ma30 < priorMa30)
    if (paused) pausedDays += 1
    const recovered = Boolean(previous && ma5 && priorMa5 && index >= 2 && previous.close > ma5 && candles[index - 2].close > (movingAverage(candles, index - 1, 5) || ma5) && ma5 >= priorMa5)
    const trendRecovered = Boolean(previous && ma30 && priorMa30 && previous.close > ma30 && ma30 >= priorMa30 && recovered)
    const coreRiskOff = Boolean(parameters.dynamicCoreRiskControl && previous && ma120 && ma60 && priorMa60 && previous.close < ma120 && ma60 < priorMa60)
    const coreRecovered = Boolean(parameters.dynamicCoreRiskControl && previous && ma60 && ma20 && priorMa20 && previous.close > ma60 && ma20 >= priorMa20)
    if (coreRiskOff && !coreRiskOffActive) {
      coreRiskOffActive = true
      if (rebalanceCoreAtOpen(candle, parameters.riskOffCoreWeight, 'core_risk_off')) coreRiskOffCount += 1
    } else if (coreRiskOffActive && coreRecovered) {
      coreRiskOffActive = false
      if (rebalanceCoreAtOpen(candle, parameters.coreWeight, 'core_risk_on')) coreRiskOnCount += 1
    }
    if (parameters.exitSatelliteOnFallingMa30 && paused && !riskOffActive) {
      riskOffActive = true
      exitSatelliteAtOpen(candle)
    } else if (riskOffActive && trendRecovered) {
      riskOffActive = false
    }
    const completed = lots.length === 0
    if (index > startIndex && (completed || ((paused || recovered) && Math.abs(reference - anchor) / anchor >= spacing * parameters.reanchorThresholdInGridSteps))) {
      anchor = reference
      reanchorCount += 1
    }
    const sellHit = lots.some((lot) => lot.acquiredOn < candle.date && candle.high >= lot.targetPrice)
    const nextLevel = Math.min(4, lots.length + 1)
    const buyHit = !paused && candle.low <= roundPrice(anchor * (1 - spacing * nextLevel), asset.assetType, 'buy')
    if (sellHit && buyHit) ambiguousDays += 1
    if (sequence === 'sell_first') {
      executeSell(candle)
      executeBuy(candle, spacing, paused || riskOffActive)
    } else {
      executeBuy(candle, spacing, paused || riskOffActive)
      executeSell(candle)
    }
    const equity = cash + totalQuantity * candle.close
    curve.push({ date: candle.date, equity: round(equity, 2), exposurePercent: round(equity > 0 ? totalQuantity * candle.close / equity * 100 : 0), cash: round(cash, 2), quantity: totalQuantity })
  }

  const holdCash = initialCapital - initialNotional - initialFee
  const holdCurve = candles.slice(startIndex).map((candle) => {
    const equity = holdCash + initialTotalQuantity * candle.close
    return { date: candle.date, equity: round(equity, 2), exposurePercent: round(equity > 0 ? initialTotalQuantity * candle.close / equity * 100 : 0) }
  })
  const metrics = calculateMetrics(curve, initialCapital)
  const holdMetrics = calculateMetrics(holdCurve, initialCapital)
  const grossProfits = events.filter((event) => (event.realizedPnl || 0) > 0).reduce((sum, event) => sum + (event.realizedPnl || 0), 0)
  const grossLosses = Math.abs(events.filter((event) => (event.realizedPnl || 0) < 0).reduce((sum, event) => sum + (event.realizedPnl || 0), 0))
  return {
    asset,
    parameters,
    sequence,
    startDate: candles[startIndex].date,
    endDate: candles.at(-1)!.date,
    tradingDays: curve.length,
    metrics: {
      ...metrics,
      holdTotalReturnPercent: holdMetrics.totalReturnPercent,
      holdMaxDrawdownPercent: holdMetrics.maxDrawdownPercent,
      incrementalReturnVsHoldPercent: round(metrics.totalReturnPercent - holdMetrics.totalReturnPercent),
      maxDrawdownDeltaVsHoldPercent: round(metrics.maxDrawdownPercent - holdMetrics.maxDrawdownPercent),
      realizedGridPnl: round(realizedGridPnl, 2),
      totalFees: round(totalFees, 2),
      turnoverPercent: round(grossTurnover / initialCapital * 100),
      completedCycles,
      tradeCount: events.length + 1,
      winRatePercent: completedCycles ? round(wins / completedCycles * 100) : null,
      profitFactor: grossLosses > 0 ? round(grossProfits / grossLosses) : grossProfits > 0 ? null : 0,
      reanchorCount,
      pausedDays,
      ambiguousDays,
      riskOffExitCount,
      coreRiskOffCount,
      coreRiskOnCount,
    },
    curve,
    holdCurve,
    events,
  }
}

function conservativeSimulation(candles: Candle[], startIndex: number, asset: ResearchAsset, parameters: GridParameters) {
  const sellFirst = simulate(candles, startIndex, asset, parameters, 'sell_first')
  const buyFirst = simulate(candles, startIndex, asset, parameters, 'buy_first')
  return sellFirst.metrics.totalReturnPercent <= buyFirst.metrics.totalReturnPercent ? sellFirst : buyFirst
}

function aggregatePortfolio(simulations: Simulation[]) {
  const byDate = new Map<string, number[]>()
  const holdByDate = new Map<string, number[]>()
  for (const simulation of simulations) {
    simulation.curve.forEach((point) => byDate.set(point.date, [...(byDate.get(point.date) || []), point.equity]))
    simulation.holdCurve.forEach((point) => holdByDate.set(point.date, [...(holdByDate.get(point.date) || []), point.equity]))
  }
  const required = simulations.length
  const curve = Array.from(byDate.entries()).filter(([, values]) => values.length === required).sort(([left], [right]) => left.localeCompare(right)).map(([date, values]) => ({ date, equity: round(mean(values), 2), exposurePercent: round(mean(simulations.map((simulation) => simulation.curve.find((point) => point.date === date)?.exposurePercent || 0))) }))
  const holdCurve = Array.from(holdByDate.entries()).filter(([, values]) => values.length === required).sort(([left], [right]) => left.localeCompare(right)).map(([date, values]) => ({ date, equity: round(mean(values), 2), exposurePercent: 0 }))
  const metrics = calculateMetrics(curve, 100_000)
  const holdMetrics = calculateMetrics(holdCurve, 100_000)
  return {
    metrics: {
      ...metrics,
      holdTotalReturnPercent: holdMetrics.totalReturnPercent,
      holdMaxDrawdownPercent: holdMetrics.maxDrawdownPercent,
      incrementalReturnVsHoldPercent: round(metrics.totalReturnPercent - holdMetrics.totalReturnPercent),
      maxDrawdownDeltaVsHoldPercent: round(metrics.maxDrawdownPercent - holdMetrics.maxDrawdownPercent),
      realizedGridPnl: round(simulations.reduce((sum, item) => sum + item.metrics.realizedGridPnl, 0) / required, 2),
      totalFees: round(simulations.reduce((sum, item) => sum + item.metrics.totalFees, 0) / required, 2),
      tradeCount: simulations.reduce((sum, item) => sum + item.metrics.tradeCount, 0),
      completedCycles: simulations.reduce((sum, item) => sum + item.metrics.completedCycles, 0),
    },
    curve,
    holdCurve,
  }
}

class VolatilityGridResearchService {
  private async loadCandles(symbol: string) {
    const rows = await prisma.marketBarCanonical.findMany({
      where: { symbol, market: 'CN', timeframe: '1d', dataVersion: 'canonical.qfq.v1', adjustType: 'qfq' },
      orderBy: [{ tradeDate: 'asc' }, { updatedAt: 'desc' }],
    })
    const byDate = new Map<string, Candle>()
    for (const row of rows) {
      const date = dateKey(row.tradeDate)
      if (byDate.has(date)) continue
      const open = Number(row.openPrice || row.closePrice)
      const high = Number(row.highPrice || row.closePrice)
      const low = Number(row.lowPrice || row.closePrice)
      if (![open, high, low, row.closePrice].every((value) => Number.isFinite(value) && value > 0)) continue
      byDate.set(date, { date, open, high, low, close: row.closePrice, volume: row.volume, amount: row.amount, sourceRef: `market-bar-canonical:${row.id}` })
    }
    return Array.from(byDate.values()).sort((left, right) => left.date.localeCompare(right.date))
  }

  async run() {
    const loaded = await Promise.all(researchAssets.map(async (asset) => ({ asset, candles: await this.loadCandles(asset.symbol) })))
    const commonEnd = loaded.map((item) => item.candles.at(-1)?.date || '').sort().at(0) || ''
    if (!commonEnd) throw new Error('波动网格研究缺少长期前复权行情')
    const startTarget = dateKey(addYearsUtc(new Date(`${commonEnd}T00:00:00.000Z`), -3))
    const prepared = loaded.map((item) => {
      const endIndex = lastIndexWhere(item.candles, (candle) => candle.date <= commonEnd)
      const startIndex = item.candles.findIndex((candle, index) => candle.date >= startTarget && index >= 140)
      if (startIndex < 0 || endIndex - startIndex < 600) throw new Error(`${item.asset.symbol}三年有效样本不足`)
      return { ...item, candles: item.candles.slice(0, endIndex + 1), startIndex }
    })
    const variants = candidates.map((parameters) => {
      const assets = prepared.map((item) => conservativeSimulation(item.candles, item.startIndex, item.asset, parameters))
      return { id: parameters.id, name: parameters.name, parameters, assets, portfolio: aggregatePortfolio(assets) }
    })
    const allocationParameters = candidates.filter((candidate) => allocationCandidateIds.includes(candidate.id as typeof allocationCandidateIds[number]))
    const runSegment = (parameters: GridParameters, startRatio: number, endRatio: number) => {
      const assets = prepared.map((item) => {
        const researchBars = item.candles.length - item.startIndex
        const segmentStart = item.startIndex + Math.floor(researchBars * startRatio)
        const segmentEnd = Math.min(item.candles.length - 1, item.startIndex + Math.floor(researchBars * endRatio) - 1)
        return conservativeSimulation(item.candles.slice(0, segmentEnd + 1), segmentStart, item.asset, parameters)
      })
      return { assets, portfolio: aggregatePortfolio(assets) }
    }
    const allocationCandidates = allocationParameters.map((parameters) => {
      const training = runSegment(parameters, 0, .5)
      const validation = runSegment(parameters, .5, .75)
      const retrospectiveHoldout = runSegment(parameters, .75, 1)
      const validationMetrics = validation.portfolio.metrics
      const score = round((validationMetrics.annualizedReturnPercent || validationMetrics.totalReturnPercent) - validationMetrics.maxDrawdownPercent * .75 + validationMetrics.incrementalReturnVsHoldPercent * .25)
      const selectionEligible = validationMetrics.maxDrawdownPercent <= 25
        && validationMetrics.totalReturnPercent >= -10
        && validation.assets.filter((asset) => asset.metrics.maxDrawdownPercent <= 30).length >= 3
      return {
        id: parameters.id,
        name: parameters.name,
        parameters,
        selectionEligible,
        selectionScore: score,
        training: { metrics: training.portfolio.metrics },
        validation: { metrics: validationMetrics },
        retrospectiveHoldout: { metrics: retrospectiveHoldout.portfolio.metrics },
        assetSegments: researchAssets.map((asset, index) => ({
          asset,
          training: training.assets[index].metrics,
          validation: validation.assets[index].metrics,
          retrospectiveHoldout: retrospectiveHoldout.assets[index].metrics,
          retrospectiveHoldoutTradingDays: retrospectiveHoldout.assets[index].tradingDays,
        })),
      }
    })
    const selectedAllocationCandidate = [...allocationCandidates]
      .filter((candidate) => candidate.selectionEligible)
      .sort((left, right) => right.selectionScore - left.selectionScore)[0] || [...allocationCandidates].sort((left, right) => right.selectionScore - left.selectionScore)[0]
    const selectedParameters = allocationParameters.find((item) => item.id === selectedAllocationCandidate.id)!
    const holdoutCostStress = runSegment({ ...selectedParameters, id: `${selectedParameters.id}_20bp`, name: `${selectedParameters.name}｜20bp压力`, slippageBps: 20 }, .75, 1)
    const selectedFullVariant = variants.find((variant) => variant.id === selectedAllocationCandidate.id)!
    const selectedAssetSegments = selectedAllocationCandidate.assetSegments
    const assetSuitability = prepared.map((item, index) => {
      const researchCandles = item.candles.slice(item.startIndex)
      const returns = researchCandles.slice(1).map((candle, candleIndex) => candle.close / researchCandles[candleIndex].close - 1)
      const annualizedVolatilityPercent = standardDeviation(returns) * Math.sqrt(252) * 100
      const medianAmount = median(researchCandles.map((candle) => candle.amount || 0).filter((value) => value > 0))
      let maximumCalendarGapDays = 0
      for (let candleIndex = 1; candleIndex < researchCandles.length; candleIndex += 1) {
        maximumCalendarGapDays = Math.max(maximumCalendarGapDays, Math.round((new Date(`${researchCandles[candleIndex].date}T00:00:00Z`).getTime() - new Date(`${researchCandles[candleIndex - 1].date}T00:00:00Z`).getTime()) / 86_400_000))
      }
      const segment = selectedAssetSegments[index]
      const holdoutYears = Math.max(segment.retrospectiveHoldoutTradingDays / 252, .25)
      const cyclesPerYear = segment.retrospectiveHoldout.completedCycles / holdoutYears
      const dataGates = {
        atLeast720ResearchBars: researchCandles.length >= 720,
        annualizedVolatilityBetween18And80Percent: annualizedVolatilityPercent >= 18 && annualizedVolatilityPercent <= 80,
        medianDailyAmountAtLeast20Million: medianAmount === null ? null : medianAmount >= 20_000_000,
        noAbnormalCalendarGapAboveFourteenDays: maximumCalendarGapDays <= 14,
      }
      const evidenceGates = {
        validationReturnPositive: segment.validation.totalReturnPercent > 0,
        holdoutReturnPositive: segment.retrospectiveHoldout.totalReturnPercent > 0,
        holdoutDrawdownWithin25Percent: segment.retrospectiveHoldout.maxDrawdownPercent <= 25,
        atLeastFourCompletedGridCyclesPerYear: cyclesPerYear >= 4,
      }
      const dataPassed = Object.values(dataGates).every((value) => value !== false)
      const dataVerified = Object.values(dataGates).every((value) => value === true)
      const evidencePassed = Object.values(evidenceGates).every(Boolean)
      const status = dataPassed && dataVerified && evidencePassed ? 'eligible'
        : dataPassed && segment.retrospectiveHoldout.maxDrawdownPercent <= 30 && segment.retrospectiveHoldout.totalReturnPercent >= -20 ? 'conditional'
          : 'not_suitable'
      return {
        asset: item.asset,
        diagnostics: {
          researchBars: researchCandles.length,
          annualizedVolatilityPercent: round(annualizedVolatilityPercent),
          medianDailyAmount: medianAmount === null ? null : round(medianAmount, 0),
          maximumCalendarGapDays,
          holdoutCyclesPerYear: round(cyclesPerYear),
        },
        dataGates,
        evidenceGates,
        validationMetrics: segment.validation,
        holdoutMetrics: segment.retrospectiveHoldout,
        status,
        role: status === 'eligible' ? '核心仓＋波动网格候选' : status === 'conditional' ? '研究观察仓；成交额核验和前瞻验证前不晋升' : '不适用当前网格',
      }
    })
    const holdoutMetrics = selectedAllocationCandidate.retrospectiveHoldout.metrics
    const holdoutCostMetrics = holdoutCostStress.portfolio.metrics
    const allocationValidation = {
      validationReturnPositive: selectedAllocationCandidate.validation.metrics.totalReturnPercent > 0,
      validationDrawdownWithin25Percent: selectedAllocationCandidate.validation.metrics.maxDrawdownPercent <= 25,
      holdoutReturnPositive: holdoutMetrics.totalReturnPercent > 0,
      holdoutDrawdownWithin30Percent: holdoutMetrics.maxDrawdownPercent <= 30,
      holdoutTerminalLossWithin20Percent: holdoutMetrics.totalReturnPercent >= -20,
      holdoutExcessReturnPositive: holdoutMetrics.incrementalReturnVsHoldPercent > 0,
      twentyBpHoldoutReturnPositive: holdoutCostMetrics.totalReturnPercent > 0,
      atLeastTwoAssetsEligible: assetSuitability.filter((item) => item.status === 'eligible').length >= 2,
    }
    const baseline = variants[0]
    const yearlyWindows = ['2024', '2025', '2026'].map((year) => {
      const assets = prepared.map((item) => {
        const startIndex = item.candles.findIndex((candle, index) => candle.date >= `${year}-01-01` && index >= 60)
        const endIndex = lastIndexWhere(item.candles, (candle) => candle.date <= `${year}-12-31`)
        if (startIndex < 0 || endIndex <= startIndex) return null
        return conservativeSimulation(item.candles.slice(0, endIndex + 1), startIndex, item.asset, baseParameters)
      }).filter((item): item is Simulation => Boolean(item))
      return { year, assets, portfolio: assets.length === researchAssets.length ? aggregatePortfolio(assets) : null }
    })
    const coreRiskYearlyWindows = ['2024', '2025', '2026'].map((year) => {
      const assets = prepared.map((item) => {
        const startIndex = item.candles.findIndex((candle, index) => candle.date >= `${year}-01-01` && index >= 140)
        const endIndex = lastIndexWhere(item.candles, (candle) => candle.date <= `${year}-12-31`)
        if (startIndex < 0 || endIndex <= startIndex) return null
        const parameters = candidates.find((candidate) => candidate.id === 'v3_core_risk_gate')!
        return conservativeSimulation(item.candles.slice(0, endIndex + 1), startIndex, item.asset, parameters)
      }).filter((item): item is Simulation => Boolean(item))
      return { year, assets, portfolio: assets.length === researchAssets.length ? aggregatePortfolio(assets) : null }
    })
    const positiveAssets = baseline.assets.filter((item) => item.metrics.incrementalReturnVsHoldPercent > 0).length
    const cost10 = variants.find((variant) => variant.id === 'v3_slippage_10')!
    const cost20 = variants.find((variant) => variant.id === 'v3_slippage_20')!
    const defensive = variants.find((variant) => variant.id === 'v3_defensive')!
    const defensiveCost10 = variants.find((variant) => variant.id === 'v3_defensive_slippage_10')!
    const defensiveCost20 = variants.find((variant) => variant.id === 'v3_defensive_slippage_20')!
    const coreRiskGate = variants.find((variant) => variant.id === 'v3_core_risk_gate')!
    const coreRiskGateCost20 = variants.find((variant) => variant.id === 'v3_core_risk_gate_slippage_20')!
    const acceptance = {
      atLeast720CommonTradingDays: baseline.portfolio.curve.length >= 720,
      positivePortfolioExcessReturn: baseline.portfolio.metrics.incrementalReturnVsHoldPercent > 0,
      positiveExcessOnAtLeastThreeAssets: positiveAssets >= 3,
      maximumDrawdownNotWorseThanHoldByMoreThan2Points: baseline.portfolio.metrics.maxDrawdownDeltaVsHoldPercent <= 2,
      tenBpSlippagePositiveExcess: cost10.portfolio.metrics.incrementalReturnVsHoldPercent > 0,
      twentyBpSlippagePositiveReturn: cost20.portfolio.metrics.totalReturnPercent > 0,
      atLeastTwoPositiveCalendarWindows: yearlyWindows.filter((window) => (window.portfolio?.metrics.incrementalReturnVsHoldPercent || -Infinity) > 0).length >= 2,
      parameterNeighborsMostlyPositive: variants.filter((variant) => ['v3_atr_075', 'v3_atr_100', 'v3_atr_125'].includes(variant.id) && variant.portfolio.metrics.incrementalReturnVsHoldPercent > 0).length >= 2,
    }
    const defensiveAcceptance = {
      positiveAbsoluteReturn: defensive.portfolio.metrics.totalReturnPercent > 0,
      positiveExcessReturn: defensive.portfolio.metrics.incrementalReturnVsHoldPercent > 0,
      maximumDrawdownBelow25Percent: defensive.portfolio.metrics.maxDrawdownPercent < 25,
      drawdownImprovesHoldByAtLeast5Points: defensive.portfolio.metrics.maxDrawdownDeltaVsHoldPercent <= -5,
      tenBpSlippagePositiveReturn: defensiveCost10.portfolio.metrics.totalReturnPercent > 0,
      twentyBpSlippagePositiveReturn: defensiveCost20.portfolio.metrics.totalReturnPercent > 0,
      positiveOnAtLeastThreeAssets: defensive.assets.filter((asset) => asset.metrics.totalReturnPercent > 0).length >= 3,
      positiveExcessOnAtLeastThreeAssets: defensive.assets.filter((asset) => asset.metrics.incrementalReturnVsHoldPercent > 0).length >= 3,
    }
    const entrySensitivity = Array.from({ length: 9 }, (_, offset) => offset * 63).map((offset) => {
      const assets = prepared.map((item) => {
        const startIndex = Math.min(item.startIndex + offset, item.candles.length - 126)
        return conservativeSimulation(item.candles, startIndex, item.asset, baseParameters)
      })
      const portfolio = aggregatePortfolio(assets)
      return { startDate: portfolio.curve[0]?.date || null, tradingDays: portfolio.curve.length, metrics: portfolio.metrics }
    })
    const entryReturns = entrySensitivity.map((item) => item.metrics.totalReturnPercent)
    const entryExcess = entrySensitivity.map((item) => item.metrics.incrementalReturnVsHoldPercent)
    const entryDrawdowns = entrySensitivity.map((item) => item.metrics.maxDrawdownPercent)
    const entrySensitivitySummary = {
      sampleCount: entrySensitivity.length,
      meanReturnPercent: round(mean(entryReturns)),
      worstReturnPercent: round(Math.min(...entryReturns)),
      meanExcessReturnPercent: round(mean(entryExcess)),
      positiveExcessRatePercent: round(entryExcess.filter((value) => value > 0).length / entryExcess.length * 100),
      worstMaxDrawdownPercent: round(Math.max(...entryDrawdowns)),
    }
    const coreRiskEntrySensitivity = Array.from({ length: 9 }, (_, offset) => offset * 63).map((offset) => {
      const assets = prepared.map((item) => {
        const startIndex = Math.min(item.startIndex + offset, item.candles.length - 126)
        return conservativeSimulation(item.candles, startIndex, item.asset, coreRiskGate.parameters)
      })
      const portfolio = aggregatePortfolio(assets)
      return { startDate: portfolio.curve[0]?.date || null, tradingDays: portfolio.curve.length, metrics: portfolio.metrics }
    })
    const coreRiskEntryReturns = coreRiskEntrySensitivity.map((item) => item.metrics.totalReturnPercent)
    const coreRiskEntryExcess = coreRiskEntrySensitivity.map((item) => item.metrics.incrementalReturnVsHoldPercent)
    const coreRiskEntryDrawdowns = coreRiskEntrySensitivity.map((item) => item.metrics.maxDrawdownPercent)
    const coreRiskEntrySensitivitySummary = {
      sampleCount: coreRiskEntrySensitivity.length,
      meanReturnPercent: round(mean(coreRiskEntryReturns)),
      worstReturnPercent: round(Math.min(...coreRiskEntryReturns)),
      positiveReturnRatePercent: round(coreRiskEntryReturns.filter((value) => value > 0).length / coreRiskEntryReturns.length * 100),
      meanExcessReturnPercent: round(mean(coreRiskEntryExcess)),
      positiveExcessRatePercent: round(coreRiskEntryExcess.filter((value) => value > 0).length / coreRiskEntryExcess.length * 100),
      worstMaxDrawdownPercent: round(Math.max(...coreRiskEntryDrawdowns)),
    }
    const coreRiskGateAcceptance = {
      positiveAbsoluteReturn: coreRiskGate.portfolio.metrics.totalReturnPercent > 0,
      positiveExcessReturn: coreRiskGate.portfolio.metrics.incrementalReturnVsHoldPercent > 0,
      maximumDrawdownBelow30Percent: coreRiskGate.portfolio.metrics.maxDrawdownPercent < 30,
      drawdownImprovesBaselineByAtLeast5Points: coreRiskGate.portfolio.metrics.maxDrawdownPercent <= baseline.portfolio.metrics.maxDrawdownPercent - 5,
      twentyBpSlippagePositiveReturn: coreRiskGateCost20.portfolio.metrics.totalReturnPercent > 0,
      positiveOnAtLeastThreeAssets: coreRiskGate.assets.filter((asset) => asset.metrics.totalReturnPercent > 0).length >= 3,
      positiveExcessOnAtLeastThreeAssets: coreRiskGate.assets.filter((asset) => asset.metrics.incrementalReturnVsHoldPercent > 0).length >= 3,
      multiStartPositiveReturnRateAtLeast60Percent: coreRiskEntrySensitivitySummary.positiveReturnRatePercent >= 60,
      multiStartWorstLossWithin20Percent: coreRiskEntrySensitivitySummary.worstReturnPercent >= -20,
      positiveOnAtLeastTwoCalendarWindows: coreRiskYearlyWindows.filter((window) => (window.portfolio?.metrics.totalReturnPercent || -Infinity) > 0).length >= 2,
    }
    const result = {
      schemaVersion: 'fams.volatility-grid-research.v5',
      generatedAt: new Date().toISOString(),
      researchPeriod: { startDate: baseline.portfolio.curve[0]?.date || startTarget, endDate: commonEnd, tradingDays: baseline.portfolio.curve.length, warmupBars: 140 },
      methodology: {
        signalTiming: '前一交易日及更早的MA5/MA30/ATR14决定当日网格；当日OHLC仅用于判断预先存在的限价是否触发。',
        execution: 'A股100份整数手、T+1卫星卖出、最低佣金5元、股票卖出印花税、股票过户费、方向性滑点；同日双向触发取全局收益较差的固定顺序。',
        accounting: '10万元标准化单标的账户；初始50%核心仓、20%卫星仓、30%现金；买入持有使用完全相同的初始数量和现金。',
        caveat: '使用前复权OHLC进行研究型总回报近似；不是当时真实部署建议，也未模拟盘口排队、停牌、涨跌停封单和ETF折溢价。',
      },
      baselineDefinition: {
        portfolioBacktest: '已验收工作流',
        industryEtfRotation: 'V1.0为收益型基线；不声明具备30%级股灾硬保护',
        volatilityGrid: 'V3-B为研究候选，只有全部研究门通过后才可晋升',
      },
      universe: prepared.map((item) => ({ symbol: item.asset.symbol, name: item.asset.name, assetType: item.asset.assetType, availableFrom: item.candles[0].date, availableThrough: item.candles.at(-1)!.date, totalBars: item.candles.length })),
      variants,
      allocationAndSelectionResearch: {
        status: Object.values(allocationValidation).every(Boolean) ? 'retrospective_candidate_passed' : 'research_gate_failed',
        split: { training: '前50%', validation: '中间25%', retrospectiveHoldout: '最后25%' },
        disclosure: '这是在已查看过完整三年样本后的回溯时序留出，不是完全未见样本；最终晋升仍需冻结参数后的前瞻纸面验证。',
        selectionRule: '只在验证段最大回撤≤25%、总收益≥-10%、至少3个标的回撤≤30%的候选中，按“验证年化收益-0.75×回撤+0.25×相对持有超额”排序；留出段不参与挑选。',
        selectedCandidateId: selectedAllocationCandidate.id,
        selectedCandidateName: selectedAllocationCandidate.name,
        candidates: allocationCandidates,
        selectedFullPeriod: selectedFullVariant.portfolio.metrics,
        holdoutCostStress20Bps: holdoutCostMetrics,
        validationGates: allocationValidation,
        assetSuitability,
        operatingRules: {
          stockAdmission: ['进入当时的注册表，不使用事后赢家名单', '至少720个研究交易日', '年化波动18%—80%', '近三年中位日成交额不少于2000万元；字段缺失只能标记待核验，不能当作零成交', '剔除超过14个自然日的异常行情空档；正常节假日不判为数据断裂', '验证与留出段分别检查收益、回撤和网格循环数'],
          allocation: [`选中版本核心仓${round(selectedParameters.coreWeight * 100)}%，初始波动仓${round(selectedParameters.initialSatelliteWeight * 100)}%，总仓上限${round(selectedParameters.maximumExposureWeight * 100)}%，至少保留10%现金`, `确认风险关闭时核心仓降至${round(selectedParameters.riskOffCoreWeight * 100)}%，MA60/MA20恢复后才回补`, '单一标的不得仅因回测通过就扩大账户权重；账户级资金比例仍需单独风控预算'],
          grid: [`ATR14×${selectedParameters.atrMultiple}作为动态间距，限制在${selectedParameters.minimumSpacingPercent}%—${selectedParameters.maximumSpacingPercent}%`, `每档目标占初始资金${round(selectedParameters.lotWeight * 100)}%，A股按100份整数手`, '前一日信号、当日预挂限价；T+1、佣金最低5元、滑点和卖出税计入', 'MA30下行且价格位于MA30下方时停止补仓并退出卫星仓', `偏离锚点${selectedParameters.reanchorThresholdInGridSteps}个网格或循环完成后才重置锚点`],
          failureExit: ['验证/留出收益为负或回撤超过30%，不准入当前网格', '波动率低于18%时网格机会不足；高于80%时跳空风险超出模型', '成交额不足或长时间停牌时退出候选池', '单边下跌中不得靠加密网格摊薄成本；风险门触发后先减核心仓'],
        },
      },
      yearlyWindows,
      entrySensitivity: { summary: entrySensitivitySummary, samples: entrySensitivity },
      coreRiskYearlyWindows,
      coreRiskEntrySensitivity: { summary: coreRiskEntrySensitivitySummary, samples: coreRiskEntrySensitivity },
      acceptance,
      defensiveAcceptance,
      coreRiskGateAcceptance,
      assessment: {
        passed: Object.values(acceptance).every(Boolean),
        passedCount: Object.values(acceptance).filter(Boolean).length,
        totalCount: Object.keys(acceptance).length,
        defensivePassed: Object.values(defensiveAcceptance).every(Boolean),
        defensivePassedCount: Object.values(defensiveAcceptance).filter(Boolean).length,
        defensiveTotalCount: Object.keys(defensiveAcceptance).length,
        coreRiskGatePassed: Object.values(coreRiskGateAcceptance).every(Boolean),
        coreRiskGatePassedCount: Object.values(coreRiskGateAcceptance).filter(Boolean).length,
        coreRiskGateTotalCount: Object.keys(coreRiskGateAcceptance).length,
        recommendation: Object.values(coreRiskGateAcceptance).every(Boolean) ? 'v3_core_risk_gate' : Object.values(defensiveAcceptance).every(Boolean) ? 'v3_defensive' : null,
        conclusion: Object.values(coreRiskGateAcceptance).every(Boolean)
          ? 'V3-R03通过本轮风险收益研究门，可进入冻结参数的前瞻纸面验证；仍不解锁交易。'
          : 'V3-B、V3-R02与V3-R03没有全部通过研究门，只能作为待修正基线，不得直接指导交易。',
      },
      inputSnapshotHash: stableHash({ commonEnd, startTarget, universe: prepared.map((item) => [item.asset.symbol, item.candles.map((candle) => [candle.date, candle.open, candle.high, candle.low, candle.close])]), candidates }),
      permissionState: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false },
      notTradingAdvice: true,
    }
    return result
  }
}

export const volatilityGridResearchService = new VolatilityGridResearchService()
