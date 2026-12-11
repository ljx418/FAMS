#!/usr/bin/env node
import { capTargets, drawdownBrake, staticOverlayTargets, volatilityMultiplier } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/overlays.js';
import { computeTailMetrics, quantile } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/metrics.js';
import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';
import { writeFileSync } from 'node:fs';

let passed = 0; const check = (condition: boolean, name: string): void => { if (!condition) throw new Error(`UNIT:${name}`); passed += 1; };
const rows = [
  { symbol: 'B', industryCode: 'I1', weight: .5, score: 2 }, { symbol: 'A', industryCode: 'I1', weight: .3, score: 2 }, { symbol: 'C', industryCode: 'I2', weight: .2, score: 1 }
];
const capped = capTargets(rows); check(capped[0]!.symbol === 'A' && capped[1]!.symbol === 'B', 'symbol_tie_break'); check(capped.every((row) => row.weight <= .04 + 1e-12), 'name_cap'); check(capped.filter((row) => row.industryCode === 'I1').reduce((sum, row) => sum + row.weight, 0) <= .2, 'industry_cap');
const t1 = staticOverlayTargets({ date: '2024-01-01', allocations: rows }, 'T1'); check(Math.abs(t1.allocations.reduce((sum, row) => sum + row.weight, 0) - .8) < 1e-12, 'cash_buffer');
check(volatilityMultiplier([]) === .5, 'vol_fail_closed'); check(volatilityMultiplier(Array.from({ length: 60 }, (_, index) => index % 2 ? .01 : -.01)) >= .5, 'vol_bounded');
check(drawdownBrake([100, 89], false), 'brake_enter'); check(drawdownBrake([100, 89, 96], true) === false, 'brake_release'); check(drawdownBrake([100, 94], true), 'brake_hysteresis');
const strategy = [{ date: '2024-01-01', value: 0 }, { date: '2024-01-02', value: .1 }, { date: '2024-01-03', value: -.2 }, { date: '2024-01-04', value: .15 }]; const benchmark = strategy.map((row) => ({ ...row, value: row.value / 2 })); const metrics = computeTailMetrics(strategy, benchmark);
check(Math.abs(metrics.totalReturn! - ((1.1 * .8 * 1.15) - 1)) < 1e-12, 'compound_return'); check(Math.abs(metrics.maxDrawdown! - .2) < 1e-12, 'drawdown'); check(metrics.var95 !== null && metrics.es95 !== null && metrics.es95 <= metrics.var95, 'expected_shortfall'); check(metrics.worstWeek !== null && metrics.worstMonth !== null, 'period_loss'); check(metrics.skew !== null && metrics.excessKurtosis !== null, 'moments');
check(quantile([0, 10], .25) === 2.5, 'linear_quantile'); check(canonicalJson({ b: 1, a: 2 }) === '{"a":2,"b":1}', 'canonical_order');
let rejected = false; try { computeTailMetrics([], []); } catch { rejected = true; } check(!rejected, 'empty_metrics_null_not_throw');
const report = { status: 'PASS', passed, failed: 0 }; const outputIndex = process.argv.indexOf('--output'); if (outputIndex >= 0 && process.argv[outputIndex + 1]) writeFileSync(process.argv[outputIndex + 1]!, `${JSON.stringify(report, null, 2)}\n`); process.stdout.write(`${JSON.stringify(report)}\n`);
