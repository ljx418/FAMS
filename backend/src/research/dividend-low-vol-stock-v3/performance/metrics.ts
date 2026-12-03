/**
 * DLV3-401 — the unique performance formulas (pure functions).
 *
 * Contract §5.1 verbatim, including the NULL rules and the tie rules:
 *
 *   * every amount is an integer number of FEN; a ratio is a `number`;
 *   * `startingEquity <= 0`, a non-finite amount or `endingEquity < 0` are
 *     ILLEGAL inputs: the call raises `METRIC_NOT_COMPUTABLE` and never
 *     produces a metric object;
 *   * a legal short window keeps its `totalReturn`; only the CAGR is null;
 *   * the daily simple return never fills a missing trading day, and the
 *     series must be strictly increasing, free of duplicates, finite and
 *     positive;
 *   * the volatility is the SAMPLE standard deviation times sqrt(252) and it
 *     needs at least two daily returns;
 *   * the Sortino downside deviation divides by ALL the valid daily returns;
 *   * the maximum drawdown takes the EARLIEST peak and trough on a tie, the
 *     recovery date is the first day after the trough that reaches the
 *     original peak, and the unrecovered distance is counted in CALENDAR
 *     days;
 *   * the benchmark comparison uses the COMMON days only; the coverage
 *     denominator is the expected strategy trading days and it must reach 99 %.
 */

import { assertFen, PerformanceContractError, type Fen } from './contracts.js';
import { assertCalendarSeries, assertRealCalendarDate } from './window-access.js';

export const TRADING_DAYS_PER_YEAR = 252;
export const DAYS_PER_YEAR = 365.2425;
/** The research risk-free rate: a measurement convention, not a parameter. */
export const RISK_FREE_ANNUAL = 0;
/** The minimum common-day coverage of a formal benchmark. */
export const MIN_COMMON_DAY_COVERAGE = 0.99;

export interface DailyPoint {
  date: string;
  /** the value in FEN (an integer) */
  value: Fen;
}

/** The calendar days between two ISO dates (end − start). */
export function calendarDaysBetween(startDate: string, endDate: string): number {
  assertRealCalendarDate(startDate);
  assertRealCalendarDate(endDate);
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const days = Math.round((end - start) / 86400000);
  if (days < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the window ends before it starts: ${startDate}..${endDate}`, { startDate, endDate });
  }
  return days;
}

/** The sample standard deviation (n − 1). Null below two observations. */
export function sampleStd(values: readonly number[]): number | null {
  if (values.some((value) => !Number.isFinite(value))) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', 'the sample contains a non-finite value', { values });
  }
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sumSquares = values.reduce((a, v) => a + (v - mean) ** 2, 0);
  return Math.sqrt(sumSquares / (values.length - 1));
}

/** Assert that a daily series is well formed: real dates, increasing, finite and positive. */
export function assertDailySeries(points: readonly DailyPoint[], label: string): void {
  assertCalendarSeries(points.map((p) => p.date));
  for (const point of points) {
    assertFen(point.value, `${label}.${point.date}`);
    if (point.value <= 0) {
      throw new PerformanceContractError('EQUITY_NOT_POSITIVE', `the ${label} value of ${point.date} is not positive: ${point.value}`, { date: point.date, label, value: point.value });
    }
  }
}

export interface DailySeriesInput {
  points: readonly DailyPoint[];
}

/** The daily simple returns of a series: no value is filled across a missing day. */
export function dailyReturns(series: DailySeriesInput): { returns: number[]; dates: string[] } {
  const returns: number[] = [];
  const dates: string[] = [];
  for (let i = 1; i < series.points.length; i += 1) {
    const previous = series.points[i - 1]!.value;
    const current = series.points[i]!.value;
    returns.push(current / previous - 1);
    dates.push(series.points[i]!.date);
  }
  return { returns, dates };
}

export interface ReturnMetrics {
  totalReturn: number;
  cagr: number | null;
  calendarDays: number;
  validDailyReturnCount: number;
  annualizedVolatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  maxDrawdown: number;
  maxDrawdownPeakDate: string | null;
  maxDrawdownTroughDate: string | null;
  maxDrawdownRecoveryDate: string | null;
  unrecoveredCalendarDaysAtWindowEnd: number | null;
  calmar: number | null;
  riskFreeAnnual: number;
  dailyReturns: number[];
  dailyReturnDates: string[];
}

export interface ReturnMetricsInput {
  startDate: string;
  endDate: string;
  /** the equity at the window start, in FEN */
  startingEquityFen: Fen;
  /** the equity at the window end, in FEN */
  endingEquityFen: Fen;
  /** the daily equity series inside the window, in FEN */
  dailyEquity: readonly DailyPoint[];
  /**
   * The frozen expected trading calendar of the window. It is REQUIRED for the
   * annualised daily metrics: a series that is not a contiguous part of it is
   * refused.
   */
  expectedTradingDates: readonly string[];
}

/**
 * The return and risk metrics of one window.
 *
 * An illegal input raises `METRIC_NOT_COMPUTABLE`; a metric that cannot be
 * computed is `null`, never a default value.
 */
export function computeReturnMetrics(input: ReturnMetricsInput): ReturnMetrics {
  const { startDate, endDate } = input;
  const startingEquity = input.startingEquityFen;
  const endingEquity = input.endingEquityFen;
  assertFen(startingEquity, 'startingEquityFen');
  assertFen(endingEquity, 'endingEquityFen');
  if (startingEquity <= 0) {
    throw new PerformanceContractError('EQUITY_NOT_POSITIVE', `the starting equity ${startingEquity} fen is not positive`, { startingEquity });
  }
  if (endingEquity < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the ending equity ${endingEquity} fen is negative`, { endingEquity });
  }
  assertDailySeries(input.dailyEquity, 'equity');
  assertCalendarSeries(input.expectedTradingDates);
  const observedDates = input.dailyEquity.map((point) => point.date);
  if (observedDates.length !== input.expectedTradingDates.length
    || observedDates.some((date, index) => date !== input.expectedTradingDates[index])) {
    throw new PerformanceContractError('BLOCKED_DATA', 'the daily equity series is not the exact frozen expected trading calendar', {
      observedDates, expectedTradingDates: input.expectedTradingDates,
    });
  }
  if (observedDates.some((date) => date < startDate || date > endDate)) {
    throw new PerformanceContractError('P4_WINDOW_EXCEEDED', 'the daily equity series crosses the metric window', { startDate, endDate, observedDates });
  }

  const calendarDays = calendarDaysBetween(startDate, endDate);
  // the total return is ALWAYS kept for a legal input, even below one year
  const totalReturn = endingEquity / startingEquity - 1;
  const cagr = calendarDays >= 365 && endingEquity > 0
    ? (endingEquity / startingEquity) ** (DAYS_PER_YEAR / calendarDays) - 1
    : null;

  const { returns, dates } = dailyReturns({ points: input.dailyEquity });
  const validDailyReturnCount = returns.length;
  const std = sampleStd(returns);
  const annualizedVolatility = std === null ? null : std * Math.sqrt(TRADING_DAYS_PER_YEAR);

  const dailyRiskFree = (1 + RISK_FREE_ANNUAL) ** (1 / TRADING_DAYS_PER_YEAR) - 1;
  const excess = returns.map((r) => r - dailyRiskFree);
  const excessStd = sampleStd(excess);
  const sharpe = excessStd === null || excessStd === 0 ? null : (excess.reduce((a, b) => a + b, 0) / excess.length) / excessStd * Math.sqrt(TRADING_DAYS_PER_YEAR);
  const downsideDeviation = excess.length >= 2
    ? Math.sqrt(excess.reduce((a, v) => a + Math.min(v, 0) ** 2, 0) / excess.length)
    : null;
  const sortino = downsideDeviation === null || downsideDeviation === 0
    ? null
    : (excess.reduce((a, b) => a + b, 0) / excess.length) / downsideDeviation * Math.sqrt(TRADING_DAYS_PER_YEAR);

  const drawdown = computeMaxDrawdown(input.dailyEquity, endDate);
  const calmar = cagr === null || !(drawdown.maxDrawdown > 0) ? null : cagr / Math.abs(drawdown.maxDrawdown);

  return {
    totalReturn,
    cagr,
    calendarDays,
    validDailyReturnCount,
    annualizedVolatility,
    sharpe,
    sortino,
    maxDrawdown: drawdown.maxDrawdown,
    maxDrawdownPeakDate: drawdown.peakDate,
    maxDrawdownTroughDate: drawdown.troughDate,
    maxDrawdownRecoveryDate: drawdown.recoveryDate,
    unrecoveredCalendarDaysAtWindowEnd: drawdown.unrecoveredCalendarDaysAtWindowEnd,
    calmar,
    riskFreeAnnual: RISK_FREE_ANNUAL,
    dailyReturns: returns,
    dailyReturnDates: dates,
  };
}

export interface DrawdownResult {
  maxDrawdown: number;
  peakDate: string | null;
  troughDate: string | null;
  recoveryDate: string | null;
  /** the CALENDAR days between the trough and the window end */
  unrecoveredCalendarDaysAtWindowEnd: number | null;
}

/**
 * The maximum drawdown of a daily equity series.
 *
 * The peak and the trough take the EARLIEST date on a tie, the recovery date
 * is the first day AFTER the trough that reaches the original peak, and the
 * unrecovered distance is counted in CALENDAR days.
 */
export function computeMaxDrawdown(points: readonly DailyPoint[], windowEndDate?: string): DrawdownResult {
  assertDailySeries(points, 'drawdown');
  if (windowEndDate) assertRealCalendarDate(windowEndDate);
  let peakValue = Number.NEGATIVE_INFINITY;
  let peakDate: string | null = null;
  let bestDepth = 0;
  let bestPeakDate: string | null = null;
  let bestTroughDate: string | null = null;
  for (const point of points) {
    if (point.value > peakValue) {
      peakValue = point.value;
      peakDate = point.date;
    }
    const depth = peakValue > 0 ? (peakValue - point.value) / peakValue : 0;
    if (depth > bestDepth) {
      bestDepth = depth;
      bestPeakDate = peakDate;
      bestTroughDate = point.date;
    }
  }
  if (bestTroughDate === null || bestPeakDate === null) {
    return { maxDrawdown: 0, peakDate: null, troughDate: null, recoveryDate: null, unrecoveredCalendarDaysAtWindowEnd: null };
  }
  const peakValueOfBest = points.find((p) => p.date === bestPeakDate)!.value;
  const troughIndex = points.findIndex((p) => p.date === bestTroughDate);
  let recoveryDate: string | null = null;
  for (let i = troughIndex + 1; i < points.length; i += 1) {
    if (points[i]!.value >= peakValueOfBest) {
      recoveryDate = points[i]!.date;
      break;
    }
  }
  const endDate = windowEndDate ?? points[points.length - 1]?.date ?? bestTroughDate;
  if (endDate < bestTroughDate) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the drawdown window end ${endDate} precedes the trough ${bestTroughDate}`, { endDate, bestTroughDate });
  }
  const unrecovered = recoveryDate === null ? Math.max(0, calendarDaysBetween(bestTroughDate, endDate)) : null;
  return {
    maxDrawdown: bestDepth,
    peakDate: bestPeakDate,
    troughDate: bestTroughDate,
    recoveryDate,
    unrecoveredCalendarDaysAtWindowEnd: unrecovered,
  };
}

export interface AlignmentInput {
  /** the strategy daily series, in FEN */
  strategy: readonly DailyPoint[];
  /** the benchmark daily series */
  benchmark: readonly DailyPoint[];
  /** the number of strategy trading days the window is expected to hold */
  expectedStrategyTradingDays: number;
  /** the label of the benchmark, for the error context */
  benchmarkLabel: string;
}

export interface AlignmentResult {
  commonDays: number;
  commonDayCoverage: number | null;
  benchmarkCommonReturn: number | null;
  strategyCommonReturn: number | null;
  excessReturn: number | null;
  trackingError: number | null;
  activeDailyReturns: number[];
  commonDates: string[];
}

/**
 * Align a strategy and a benchmark on their COMMON days.
 *
 * No value is filled in either direction, the coverage denominator is the
 * EXPECTED strategy trading days, and the two common returns use the SAME
 * common-day series.
 */
export function computeBenchmarkAlignment(input: AlignmentInput): AlignmentResult {
  assertDailySeries(input.strategy, 'strategy');
  assertDailySeries(input.benchmark, 'benchmark');
  if (!Number.isInteger(input.expectedStrategyTradingDays) || input.expectedStrategyTradingDays <= 0) {
    throw new PerformanceContractError('BLOCKED_DATA', `the expected strategy trading-day denominator is invalid: ${input.expectedStrategyTradingDays}`, {
      expectedStrategyTradingDays: input.expectedStrategyTradingDays,
    });
  }
  const strategyByDate = new Map(input.strategy.map((p) => [p.date, p.value]));
  const benchmarkByDate = new Map(input.benchmark.map((p) => [p.date, p.value]));
  const commonDates = [...strategyByDate.keys()].filter((date) => benchmarkByDate.has(date)).sort();
  const commonDays = commonDates.length;
  if (commonDays > input.expectedStrategyTradingDays) {
    throw new PerformanceContractError('BLOCKED_DATA', 'the observed common days exceed the frozen denominator', { commonDays, expected: input.expectedStrategyTradingDays });
  }
  const commonDayCoverage = input.expectedStrategyTradingDays > 0 ? commonDays / input.expectedStrategyTradingDays : null;
  if (commonDayCoverage !== null && commonDayCoverage < MIN_COMMON_DAY_COVERAGE) {
    throw new PerformanceContractError('COVERAGE_BELOW_THRESHOLD', `the common-day coverage of ${input.benchmarkLabel} is ${commonDayCoverage}, the threshold is ${MIN_COMMON_DAY_COVERAGE}`, {
      benchmark: input.benchmarkLabel, commonDays, expected: input.expectedStrategyTradingDays, coverage: commonDayCoverage,
    });
  }
  if (commonDays < 2) {
    throw new PerformanceContractError('BLOCKED_DATA', `the common days of ${input.benchmarkLabel} are ${commonDays}: the comparison is not computable`, {
      benchmark: input.benchmarkLabel, commonDays,
    });
  }
  const firstDate = commonDates[0]!;
  const lastDate = commonDates[commonDates.length - 1]!;
  const strategyCommonReturn = strategyByDate.get(lastDate)! / strategyByDate.get(firstDate)! - 1;
  const benchmarkCommonReturn = benchmarkByDate.get(lastDate)! / benchmarkByDate.get(firstDate)! - 1;
  const activeDailyReturns: number[] = [];
  for (let i = 1; i < commonDates.length; i += 1) {
    const date = commonDates[i]!;
    const previousDate = commonDates[i - 1]!;
    activeDailyReturns.push(
      (strategyByDate.get(date)! / strategyByDate.get(previousDate)! - 1)
      - (benchmarkByDate.get(date)! / benchmarkByDate.get(previousDate)! - 1),
    );
  }
  const activeStd = sampleStd(activeDailyReturns);
  return {
    commonDays,
    commonDayCoverage,
    benchmarkCommonReturn,
    strategyCommonReturn,
    excessReturn: strategyCommonReturn - benchmarkCommonReturn,
    trackingError: activeStd === null ? null : activeStd * Math.sqrt(TRADING_DAYS_PER_YEAR),
    activeDailyReturns,
    commonDates,
  };
}
