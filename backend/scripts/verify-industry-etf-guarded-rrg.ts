import assert from 'node:assert/strict'
import { createGuardedRrgSimulator, guardedRrgDefaults, mainWaveRrgDefaults, adaptiveDynamicUtilizationV14Defaults, adaptiveFastTrackProbeV15Defaults } from '../src/services/relative-rotation/industryEtfGuardedRrgBacktest.js'
import type { Bar, PreparedTarget } from '../src/services/relative-rotation/industryEtfRotationBacktestService.js'
import type { RelativeRotationSeriesPoint } from '../src/services/relative-rotation/relativeRotationService.js'

const calendar: string[] = []
for (let i = 0; calendar.length < 380; i++) {
  const date = new Date(Date.UTC(2023, 0, 2 + i))
  if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) calendar.push(date.toISOString().slice(0, 10))
}
const bars = (slope: number): Bar[] => calendar.map((date, index) => ({ date, open: 10 + index * slope, close: 10 + index * slope }))
const target = (symbol: string, slope: number, withRrg = true): PreparedTarget => {
  const series = bars(slope)
  const rotation = new Map<string, RelativeRotationSeriesPoint>()
  if (withRrg) for (let index = 80; index < calendar.length; index++) rotation.set(calendar[index], {
    date: calendar[index], relativePrice: 1, relativeTrend: 101 + index / 1000, relativeMomentum: 101,
    quadrant: 'leading', deltaX: .01, deltaY: 0, speed: .01,
  })
  return { symbol, name: symbol, bars: series, barByDate: new Map(series.map(bar => [bar.date, bar])), rrgByDate: rotation }
}

const benchmark = bars(.002), dates = calendar.slice(250)
const technology = target('512480', .015), finance = target('512800', .012)
const run = createGuardedRrgSimulator([technology, finance], benchmark, calendar, 100_000, 10)
const full = run(dates)
assert.ok(full.trades.some(trade => trade.side === 'buy'), 'strong market and positive RRG should permit entry')
assert.ok(full.trades.some(trade => trade.reason.startsWith('winner_pyramid_')), 'profitable qualifying holdings should pyramid')
assert.ok(full.trades.every(trade => trade.signalDate < trade.date), 'all orders execute after their signal')
assert.ok(full.trades.every(trade => trade.quantity % 100 === 0), 'ETF lot size is enforced')
assert.ok(full.dailySlices.every(slice => Math.abs(slice.equity - slice.cash - slice.positions.reduce((sum, position) => sum + position.marketValue, 0)) < .04), 'daily ledger reconciles')

const noRrg = target('512000', .008, false)
assert.equal(createGuardedRrgSimulator([noRrg], benchmark, calendar, 100_000, 10)(dates).trades.length, 0, 'RRG gate blocks missing RRG evidence')
assert.ok(createGuardedRrgSimulator([noRrg], benchmark, calendar, 100_000, 10)(dates, 0, { ...guardedRrgDefaults, useRrgGate: false }).trades.length > 0, 'RRG ablation is independently executable')

const prefix = run(dates.slice(0, 45)).equityCurve
const originalTail = technology.bars.slice(310).map(bar => bar.close)
technology.bars.slice(310).forEach(bar => { bar.close *= 3 })
const perturbed = createGuardedRrgSimulator([technology, finance], benchmark, calendar, 100_000, 10)(dates)
assert.deepEqual(perturbed.equityCurve.slice(0, 45), prefix, 'future observations cannot change prior decisions')
technology.bars.slice(310).forEach((bar, index) => { bar.close = originalTail[index] })

const stoppedTarget = target('512400', .008)
const first = createGuardedRrgSimulator([stoppedTarget], benchmark, calendar, 100_000, 10)(dates)
const entry = first.trades.find(trade => trade.side === 'buy')!
const collapseIndex = calendar.indexOf(entry.date) + 3
stoppedTarget.bars[collapseIndex].close = entry.price * .88
stoppedTarget.bars[collapseIndex + 1].open = entry.price * .85
const stopped = createGuardedRrgSimulator([stoppedTarget], benchmark, calendar, 100_000, 10)(dates)
const stop = stopped.trades.find(trade => trade.reason === 'position_stop_loss')!
assert.ok(stop && stop.price < entry.price * .92, '8% close trigger does not pretend to guarantee an 8% fill')

const brakeTarget = target('512800', .008)
const brakeRun = createGuardedRrgSimulator([brakeTarget], benchmark, calendar, 100_000, 10)(dates, 0, { ...guardedRrgDefaults, portfolioBrakePercent: .01, brakeCooldownDays: 5 })
const brakeExit = brakeRun.trades.find(trade => trade.reason === 'portfolio_drawdown_brake')
assert.ok(brakeExit, 'portfolio brake is executable')
assert.ok(brakeRun.trades.some(trade => trade.side === 'buy' && trade.date > brakeExit!.date), 'brake cooldown can recover instead of extending forever')

const mainWaveTarget = target('515070', .08)
const mainWave = createGuardedRrgSimulator([mainWaveTarget], benchmark, calendar, 100_000, 10)(dates, 0, mainWaveRrgDefaults)
assert.ok(mainWave.trades.some(trade => trade.reason === 'partial_profit_25pct'), 'main-wave version executes the first staged-profit tier')
assert.ok(mainWave.trades.some(trade => trade.reason.startsWith('winner_pyramid_')), 'main-wave version adds only after profit triggers')

const dynamicTargets = Array.from({ length: 8 }, (_, index) => target(`51${String(5000 + index).padStart(4, '0')}`, .025 + index * .001))
const dynamic = createGuardedRrgSimulator(dynamicTargets, bars(.02), calendar, 100_000, 10)(dates, 0, {
  ...adaptiveDynamicUtilizationV14Defaults,
  strongBreadthMinimumPercent: 0,
  extremeBreadthMinimumPercent: 0,
  strongMarketReturn20dPercent: 0,
  extremeMarketReturn20dPercent: 0,
  extremeMarketReturn60dPercent: 0,
})
assert.ok(dynamic.trades.some(trade => trade.reason === 'rrg_trend_risk_on_extreme'), 'dynamic candidate can enter the audited 90% capacity state')
assert.ok(dynamic.dailySlices.every(slice => slice.cash >= 0), 'dynamic high-capacity candidate never borrows cash')

const probe = createGuardedRrgSimulator(dynamicTargets, benchmark, calendar, 100_000, 10)(dates, 0, {
  ...adaptiveFastTrackProbeV15Defaults,
  entryRank: 2,
  fastTrackEntryRank: 8,
  eventDrivenDailyEntry: false,
})
assert.ok(probe.trades.some(trade => trade.reason === 'fast_track_probe'), 'fast-track candidate opens a strictly capped observation position outside the core rank')
assert.ok(probe.dailySlices.every(slice => slice.positions.length <= adaptiveFastTrackProbeV15Defaults.maximumPositions), 'observation positions obey the total position cap')

console.log('PASS: guarded/main-wave/dynamic-cap/fast-track RRG gates, pyramiding, staged profit, next-open causality, stop gap, portfolio-brake recovery and ledger reconciliation')
