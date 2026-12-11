import assert from 'node:assert/strict'
import { createTrendSimulator, trendDefaults, analyzeTrendFailures } from '../src/services/relative-rotation/industryEtfTrendBacktest.js'
import type { Bar, PreparedTarget } from '../src/services/relative-rotation/industryEtfRotationBacktestService.js'

const calendar: string[] = []
for (let i = 0; calendar.length < 280; i++) {
  const d = new Date(Date.UTC(2023, 0, 2 + i))
  if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) calendar.push(d.toISOString().slice(0, 10))
}
const makeBars = (slope = .2): Bar[] => calendar.map((date, i) => ({ date, open: 100 + i * slope, close: 100 + i * slope }))
const target = (symbol: string, slope = .2): PreparedTarget => {
  const bars = makeBars(slope)
  return { symbol, name: symbol, bars, barByDate: new Map(bars.map(b => [b.date, b])), rrgByDate: new Map() }
}
const a = target('512480', .4), b = target('515070', .3), c = target('512800', .2)
const benchmark = makeBars(), dates = calendar.slice(200)
const run = createTrendSimulator([a, b, c], benchmark, calendar, 100000, 10)
const full = run(dates)
assert.ok(full.trades.length > 0)
assert.equal(full.trades.filter(t => t.side === 'buy').length, 2, 'one per theme and no topping up existing positions')
assert.ok(!full.trades.some(t => t.symbol === b.symbol), 'second technology ETF excluded')
for (const t of full.trades) {
  assert.ok(t.signalDate < t.date)
  assert.equal(t.quantity % 100, 0)
  if (t.side === 'buy') assert.equal(new Date(t.signalDate).getUTCDay(), 5, 'normal calendar weekly signal Friday')
}
assert.equal(full.metrics.totalFees, 20)
assert.ok(full.metrics.totalSlippage > 0)
assert.equal(run(dates, 0, { ...trendDefaults, minimumTrade: 50000 }).trades.length, 0, 'minimum order amount enforced')
const holiday = calendar[199], holidayCalendar = calendar.filter(d => d !== holiday)
const holidayTarget = target('512480')
holidayTarget.bars = holidayTarget.bars.filter(b => b.date !== holiday)
holidayTarget.barByDate.delete(holiday)
const holidayRun = createTrendSimulator([holidayTarget], benchmark.filter(b => b.date !== holiday), holidayCalendar, 100000, 10)(dates)
assert.equal(holidayRun.trades[0].signalDate, calendar[198], 'Thursday is final trading day when Friday is a holiday')
assert.equal(holidayRun.trades[0].date, calendar[200])
assert.deepEqual(run(dates.slice(0, 30)).equityCurve, full.equityCurve.slice(0, 30), 'causal prefix invariant')
const originalTail = a.bars.slice(250).map(b => b.close)
a.bars.slice(250).forEach(b => { b.close *= 4 })
const rerun = createTrendSimulator([a, b, c], benchmark, calendar, 100000, 10)(dates)
assert.deepEqual(rerun.equityCurve.slice(0, 50), full.equityCurve.slice(0, 50), 'future prices cannot alter earlier signals')
a.bars.slice(250).forEach((b, i) => { b.close = originalTail[i] })

const fallingMarket = makeBars(-.1)
assert.equal(createTrendSimulator([a], fallingMarket, calendar, 100000, 10)(dates).trades.length, 0, 'market filter must apply even though industry rises')
assert.ok(createTrendSimulator([a], fallingMarket, calendar, 100000, 10)(dates, 0, { ...trendDefaults, marketFilter: false }).trades.length > 0)

const riskTarget = target('512480')
const initial = createTrendSimulator([riskTarget], benchmark, calendar, 100000, 10)(dates)
const entry = initial.trades[0], entryIndex = calendar.indexOf(entry.date), collapse = entryIndex + 4
riskTarget.bars[collapse].close = entry.price * .9
riskTarget.bars[collapse + 1].open = 0
riskTarget.bars[collapse + 2].open = entry.price * .86
const stopped = createTrendSimulator([riskTarget], benchmark, calendar, 100000, 10)(dates)
const exit = stopped.trades.find(t => t.side === 'sell')!
assert.equal(exit.reason, 'position_stop_loss')
assert.equal(exit.date, calendar[collapse + 2], 'risk order waits for valid opening price')
assert.equal(exit.signalDate, calendar[collapse], 'retain original risk signal date on delayed execution')
assert.ok(exit.price < entry.price * .92, '8% signal is not a guaranteed 8% loss limit')
assert.ok(!stopped.trades.some(t => t.date === exit.date && t.side === 'buy' && t.symbol === exit.symbol))
const failures = analyzeTrendFailures(stopped, benchmark)
assert.ok(failures.stopLossExits.length > 0)
assert.ok(failures.stopLossExits[0].returnPercent < -8)
assert.ok(failures.episodes.length > 0)
const worst = failures.episodes[0]
const startEquity = worst.peakIndex >= 0 ? stopped.equityCurve[worst.peakIndex].equity : 100000
const drop = stopped.equityCurve[worst.troughIndex].equity - startEquity
assert.ok(Math.abs(failures.attribution.reduce((s, x) => s + x.pnl, 0) - drop) < .1, 'drawdown attribution reconciles to NAV')
let cash = 100000
for (const slice of stopped.dailySlices) {
  for (const t of stopped.trades.filter(t => t.date === slice.date)) cash += (t.side === 'buy' ? -t.grossAmount : t.grossAmount) - t.fee
  assert.ok(Math.abs(slice.cash - cash) < .1)
  assert.ok(slice.cash >= 0)
  assert.ok(Math.abs(slice.cash + slice.positions.reduce((s, x) => s + x.marketValue, 0) - slice.equity) < .03)
}
assert.equal(run(dates, 20).metrics.initialCapital, 100000, 'independent start has a fresh capital base')
console.log('PASS: weekly/next-open execution, same-theme exclusion, market gate, no pyramiding, causal prefix/future perturbation, delayed stop audit, gap loss, ledger and drawdown attribution')
