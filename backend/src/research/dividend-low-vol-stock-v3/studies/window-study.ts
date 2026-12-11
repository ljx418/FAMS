import { createHash } from 'node:crypto';

import { computeReturnMetrics, type DailyPoint } from '../performance/metrics.js';
import { canonicalJson, type StudyArm } from './contracts.js';
import { neweyWestSharpe, ordinarySharpe, probabilisticSharpeRatio, sharpeMoments } from './statistics.js';
import type { StudyIdentity } from './denominators.js';

export interface LedgerRow {
  date: string;
  totalEquityFen: number;
  cashFen: number;
  marketValueFen: number;
  feesFen: number;
}

export interface WindowStudyResult {
  identity: string;
  family: string;
  arm: StudyArm;
  status: 'computed' | 'short_window' | 'incomplete' | 'out_of_range' | 'blocked_data';
  startDate: string;
  endDate: string;
  observations: number;
  metrics: null | {
    totalReturn: number;
    cagr: number | null;
    annualizedVolatility: number | null;
    sharpe: number | null;
    sortino: number | null;
    calmar: number | null;
    maxDrawdown: number;
    maxDrawdownPeakDate: string | null;
    maxDrawdownTroughDate: string | null;
    maxDrawdownRecoveryDate: string | null;
    neweyWestSharpe: number | null;
    neweyWestReason: string | null;
    probabilisticSharpeRatio: number | null;
    probabilisticSharpeReason: string | null;
    averageCashWeight: number;
  };
  resultHash: string;
}

export function computeWindowStudy(identity: StudyIdentity, rows: readonly LedgerRow[]): WindowStudyResult {
  const startDate = identity.startDate ?? '';
  const endDate = identity.endDate ?? '';
  const selected = rows.filter((row) => row.date >= startDate && row.date <= endDate);
  let status: WindowStudyResult['status'];
  if (identity.applicability === 'out_of_range') status = 'out_of_range';
  else if (selected.length === 0) status = 'blocked_data';
  else if (identity.applicability === 'short_window') status = 'short_window';
  else if (identity.applicability === 'incomplete') status = 'incomplete';
  else status = 'computed';
  let metrics: WindowStudyResult['metrics'] = null;
  if (selected.length > 0 && status !== 'out_of_range') {
    const dailyEquity: DailyPoint[] = selected.map((row) => ({ date: row.date, value: row.totalEquityFen }));
    const result = computeReturnMetrics({
      startDate: selected[0]!.date,
      endDate: selected.at(-1)!.date,
      startingEquityFen: selected[0]!.totalEquityFen,
      endingEquityFen: selected.at(-1)!.totalEquityFen,
      dailyEquity,
      expectedTradingDates: selected.map((row) => row.date),
    });
    const ordinary = ordinarySharpe(result.dailyReturns);
    const nw = neweyWestSharpe(result.dailyReturns);
    const moments = sharpeMoments(result.dailyReturns);
    const psr = moments === null ? { value: null, reason: 'ZERO_VARIANCE' } : probabilisticSharpeRatio(moments);
    metrics = {
      totalReturn: result.totalReturn,
      cagr: result.cagr,
      annualizedVolatility: result.annualizedVolatility,
      sharpe: ordinary.value,
      sortino: result.validDailyReturnCount >= 252 ? result.sortino : null,
      calmar: result.validDailyReturnCount >= 252 ? result.calmar : null,
      maxDrawdown: result.maxDrawdown,
      maxDrawdownPeakDate: result.maxDrawdownPeakDate,
      maxDrawdownTroughDate: result.maxDrawdownTroughDate,
      maxDrawdownRecoveryDate: result.maxDrawdownRecoveryDate,
      neweyWestSharpe: nw.value,
      neweyWestReason: nw.reason,
      probabilisticSharpeRatio: psr.value,
      probabilisticSharpeReason: psr.reason,
      averageCashWeight: selected.reduce((sum, row) => sum + row.cashFen / row.totalEquityFen, 0) / selected.length,
    };
  }
  const body = { identity: identity.identity, family: identity.family, arm: identity.arm, status, startDate, endDate, observations: selected.length, metrics };
  return { ...body, resultHash: createHash('sha256').update(canonicalJson(body)).digest('hex') };
}

export interface DistributionSummary {
  count: number;
  min: number | null;
  p10: number | null;
  median: number | null;
  p90: number | null;
  max: number | null;
  positiveRatio: number | null;
  worstIdentity: string | null;
}

function quantile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return sorted[lo]! + (h - lo) * (sorted[hi]! - sorted[lo]!);
}

export function summarizeWindowMetric(results: readonly WindowStudyResult[], selector: (result: WindowStudyResult) => number | null): DistributionSummary {
  const observed = results.map((result) => ({ result, value: selector(result) })).filter((item): item is { result: WindowStudyResult; value: number } => item.value !== null && Number.isFinite(item.value));
  const values = observed.map((item) => item.value);
  const worst = [...observed].sort((a, b) => a.value - b.value || a.result.identity.localeCompare(b.result.identity))[0];
  return {
    count: values.length,
    min: values.length ? Math.min(...values) : null,
    p10: quantile(values, 0.1),
    median: quantile(values, 0.5),
    p90: quantile(values, 0.9),
    max: values.length ? Math.max(...values) : null,
    positiveRatio: values.length ? values.filter((value) => value > 0).length / values.length : null,
    worstIdentity: worst?.result.identity ?? null,
  };
}

