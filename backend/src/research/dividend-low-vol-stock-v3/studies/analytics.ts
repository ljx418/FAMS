import { createHash } from 'node:crypto';

import { canonicalJson, type StudyArm } from './contracts.js';
import {
  movingBlockBootstrap,
  movingBlockBootstrapPaired,
  neweyWestSharpe,
  ordinarySharpe,
  probabilisticSharpeRatio,
  sharpeMoments,
} from './statistics.js';
import type { LedgerRow, WindowStudyResult } from './window-study.js';

export interface DatedValue { date: string; value: number }

export function dailyReturns(points: readonly DatedValue[]): Array<{ date: string; value: number }> {
  const out: Array<{ date: string; value: number }> = [];
  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1]!.value;
    const current = points[i]!.value;
    if (!(previous > 0) || !(current > 0) || !Number.isFinite(previous) || !Number.isFinite(current)) continue;
    out.push({ date: points[i]!.date, value: current / previous - 1 });
  }
  return out;
}

function returnOf(sample: readonly number[]): number | null {
  let wealth = 1;
  for (const value of sample) {
    if (!Number.isFinite(value) || value <= -1) return null;
    wealth *= 1 + value;
  }
  return Number.isFinite(wealth) ? wealth - 1 : null;
}

function maxDrawdownOf(sample: readonly number[]): number | null {
  let wealth = 1;
  let peak = 1;
  let drawdown = 0;
  for (const value of sample) {
    if (!Number.isFinite(value) || value <= -1) return null;
    wealth *= 1 + value;
    peak = Math.max(peak, wealth);
    drawdown = Math.max(drawdown, 1 - wealth / peak);
  }
  return drawdown;
}

export function fullWindowUncertainty(rows: readonly LedgerRow[]): Record<string, unknown> {
  const returns = dailyReturns(rows.map((row) => ({ date: row.date, value: row.totalEquityFen }))).map((row) => row.value);
  const moments = sharpeMoments(returns);
  const calendarDays = rows.length < 2 ? 0 : (Date.parse(`${rows.at(-1)!.date}T00:00:00Z`) - Date.parse(`${rows[0]!.date}T00:00:00Z`)) / 86400000;
  return {
    observations: returns.length,
    ordinarySharpe: ordinarySharpe(returns),
    neweyWestSharpe: neweyWestSharpe(returns),
    probabilisticSharpeRatio: moments ? probabilisticSharpeRatio(moments) : { value: null, reason: 'ZERO_VARIANCE' },
    moments,
    bootstrap: {
      totalReturn: movingBlockBootstrap({ returns, statistic: returnOf }),
      cagr: movingBlockBootstrap({ returns, statistic: (sample) => {
        const total = returnOf(sample); return total === null || calendarDays < 365 ? null : (1 + total) ** (365.2425 / calendarDays) - 1;
      } }),
      sharpe: movingBlockBootstrap({ returns, statistic: (sample) => ordinarySharpe(sample).value }),
      maxDrawdown: movingBlockBootstrap({ returns, statistic: maxDrawdownOf }),
    },
  };
}

export function pairedFullWindowUncertainty(leftRows: readonly LedgerRow[], rightRows: readonly LedgerRow[]): Record<string, unknown> {
  const leftByDate = new Map(dailyReturns(leftRows.map((row) => ({ date: row.date, value: row.totalEquityFen }))).map((row) => [row.date, row.value]));
  const rightByDate = new Map(dailyReturns(rightRows.map((row) => ({ date: row.date, value: row.totalEquityFen }))).map((row) => [row.date, row.value]));
  const dates = [...leftByDate.keys()].filter((date) => rightByDate.has(date)).sort();
  return { observations: dates.length, totalReturnDelta: movingBlockBootstrapPaired({ left: dates.map((date) => leftByDate.get(date)!), right: dates.map((date) => rightByDate.get(date)!), statistic: returnOf }) };
}

export interface RegimeDay {
  date: string;
  direction: 'bull' | 'bear' | 'sideways' | 'insufficient';
  volatility: 'high' | 'low' | 'insufficient';
  return126: number | null;
  annualizedVolatility60: number | null;
  laggedExpandingMedianVolatility: number | null;
}

function sampleStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return variance > 0 ? Math.sqrt(variance) : 0;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Frozen, result-blind regime labels derived only from the B0 history. */
export function classifyRegimes(b0: readonly DatedValue[]): RegimeDay[] {
  const returns = dailyReturns(b0);
  const byDate = new Map(returns.map((row) => [row.date, row.value]));
  const volHistory: number[] = [];
  return b0.map((point, index) => {
    const return126 = index >= 126 ? point.value / b0[index - 126]!.value - 1 : null;
    const direction: RegimeDay['direction'] = return126 === null ? 'insufficient'
      : return126 > 0.10 ? 'bull' : return126 < -0.10 ? 'bear' : 'sideways';
    const trailingDates = b0.slice(Math.max(0, index - 59), index + 1).map((row) => row.date);
    const trailingReturns = trailingDates.map((date) => byDate.get(date)).filter((value): value is number => value !== undefined);
    const std = trailingReturns.length >= 59 ? sampleStd(trailingReturns) : null;
    const annualized = std === null ? null : std * Math.sqrt(252);
    const laggedMedian = volHistory.length >= 252 ? median(volHistory) : null;
    const volatility: RegimeDay['volatility'] = annualized === null || laggedMedian === null
      ? 'insufficient' : annualized >= laggedMedian ? 'high' : 'low';
    if (annualized !== null) volHistory.push(annualized);
    return { date: point.date, direction, volatility, return126, annualizedVolatility60: annualized, laggedExpandingMedianVolatility: laggedMedian };
  });
}

export function regimePerformance(input: {
  arm: StudyArm;
  rows: readonly LedgerRow[];
  regimes: readonly RegimeDay[];
  b0: readonly DatedValue[];
  b1: readonly DatedValue[];
}): Record<string, unknown> {
  const rowByDate = new Map(input.rows.map((row) => [row.date, row]));
  const b0Returns = new Map(dailyReturns(input.b0).map((row) => [row.date, row.value]));
  const b1Returns = new Map(dailyReturns(input.b1).map((row) => [row.date, row.value]));
  const strategyReturns = new Map(dailyReturns(input.rows.map((row) => ({ date: row.date, value: row.totalEquityFen }))).map((row) => [row.date, row.value]));
  const labels = ['bull|high', 'bull|low', 'bear|high', 'bear|low', 'sideways|high', 'sideways|low'] as const;
  const cells = labels.map((label) => {
    const [direction, volatility] = label.split('|');
    const days = input.regimes.filter((item) => item.direction === direction && item.volatility === volatility && rowByDate.has(item.date));
    const strategy = days.map((item) => strategyReturns.get(item.date)).filter((value): value is number => value !== undefined);
    const benchmark0 = days.map((item) => b0Returns.get(item.date)).filter((value): value is number => value !== undefined);
    const benchmark1 = days.map((item) => b1Returns.get(item.date)).filter((value): value is number => value !== undefined);
    const status = strategy.length >= 252 ? 'computed' : 'insufficient';
    return {
      label,
      status,
      days: strategy.length,
      totalReturn: returnOf(strategy),
      sharpe: ordinarySharpe(strategy),
      excessVsB0: returnOf(strategy) !== null && returnOf(benchmark0) !== null ? returnOf(strategy)! - returnOf(benchmark0)! : null,
      excessVsB1: returnOf(strategy) !== null && returnOf(benchmark1) !== null ? returnOf(strategy)! - returnOf(benchmark1)! : null,
      averageCashWeight: days.length ? days.reduce((sum, item) => {
        const row = rowByDate.get(item.date)!;
        return sum + row.cashFen / row.totalEquityFen;
      }, 0) / days.length : null,
    };
  });
  return { arm: input.arm, cells };
}

export function pairedWindowDeltas(left: readonly WindowStudyResult[], right: readonly WindowStudyResult[], label: string): Record<string, unknown> {
  const rightByKey = new Map(right.map((item) => [`${item.family}|${item.startDate}|${item.endDate}`, item]));
  const rows = left.map((item) => {
    const key = `${item.family}|${item.startDate}|${item.endDate}`;
    const peer = rightByKey.get(key);
    const paired = !!peer && item.status === peer.status && item.metrics !== null && peer.metrics !== null;
    return {
      identity: `${label}|${key}`,
      paired,
      reason: !peer ? 'MISSING_PEER' : item.status !== peer.status ? 'STATUS_MISMATCH' : !item.metrics || !peer.metrics ? 'NOT_COMPUTABLE' : null,
      totalReturnDelta: paired ? item.metrics!.totalReturn - peer!.metrics!.totalReturn : null,
      sharpeDelta: paired && item.metrics!.sharpe !== null && peer!.metrics!.sharpe !== null ? item.metrics!.sharpe! - peer!.metrics!.sharpe! : null,
      maxDrawdownDelta: paired ? item.metrics!.maxDrawdown - peer!.metrics!.maxDrawdown : null,
    };
  });
  return {
    label,
    expectedCount: left.length,
    observedCount: rows.length,
    pairedCount: rows.filter((row) => row.paired).length,
    rows,
    sha256: createHash('sha256').update(canonicalJson(rows)).digest('hex'),
  };
}

export function exposureDiagnostics(rows: readonly LedgerRow[], b0: readonly DatedValue[]): Record<string, unknown> {
  const b0Returns = new Map(dailyReturns(b0).map((row) => [row.date, row.value]));
  const strategyReturns = dailyReturns(rows.map((row) => ({ date: row.date, value: row.totalEquityFen })));
  const previousRiskWeight = new Map<string, number>();
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1]!;
    previousRiskWeight.set(rows[i]!.date, previous.marketValueFen / previous.totalEquityFen);
  }
  const matched: number[] = [];
  const scaled: Array<{ date: string; value: number }> = [];
  const weights: number[] = [];
  for (const item of strategyReturns) {
    const weight = previousRiskWeight.get(item.date);
    const benchmark = b0Returns.get(item.date);
    if (weight === undefined || benchmark === undefined) continue;
    weights.push(weight);
    matched.push(weight * benchmark);
    if (weight >= 0.05) scaled.push({ date: item.date, value: item.value / weight });
  }
  return {
    investedDays: weights.filter((value) => value > 0).length,
    observations: weights.length,
    averageLaggedRiskWeight: weights.length ? weights.reduce((sum, value) => sum + value, 0) / weights.length : null,
    medianLaggedRiskWeight: median(weights),
    exposureMatchedB0Return: returnOf(matched),
    scaledRiskReturnDiagnostic: scaled,
    disclosure: 'The scaled series is diagnostic, is not tradable and is excluded from promotion decisions.',
  };
}
