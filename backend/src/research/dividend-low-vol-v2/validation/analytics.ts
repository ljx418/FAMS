import type { BacktestResult, Trade } from '../backtest/engine.js';
import type { PriceRow } from '../data/sources.js';

export interface DateWindow {
  id: string;
  startDate: string;
  endDate: string;
}

export interface ValidationMetrics {
  startDate: string;
  endDate: string;
  observations: number;
  endingEquityCny: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  annualizedVolatilityPct: number;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  positiveDayRatePct: number | null;
  realizedTradeWinRatePct: number | null;
  turnoverPct: number;
  annualizedTurnoverPct: number;
  tradeCount: number;
  completedSellTradeCount: number;
  totalFeesCny: number;
  feeDragPctOfInitial: number;
  slippageCostCny: number;
  realizedTradingPnlNetCny: number;
  netCashDividendsCny: null;
  cashDividendStatus: 'not_observable_qfq_proxy';
  zeroCostTargetStatus: 'not_observable_qfq_proxy';
}

export interface IndexMetrics {
  benchmarkId: string;
  indexSemanticMode: 'officialIndexTotalReturn' | 'officialPriceIndex';
  windowId: string;
  startDate: string;
  endDate: string;
  observations: number;
  startLevel: number;
  endLevel: number;
  periodReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  annualizedVolatilityPct: number;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  executionCosts: 'not_applicable_non_tradable_index_level';
}

export interface EvaluationMetricRow {
  windowId: string;
  scheme: 'H0' | 'H1' | 'H2' | 'H3';
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  annualizedTurnoverPct: number;
}

export interface OverlayDecision {
  scheme: 'H1' | 'H2' | 'H3';
  evaluationWindowCount: number;
  beatH0Count: number;
  beatRatePct: number;
  medianExcessTotalReturnPctPoints: number;
  medianMaxDrawdownImprovementPctPoints: number;
  medianCagrGiveUpPctPoints: number;
  medianAnnualizedTurnoverPct: number;
  earningsEnhanced: {
    beatRatePass: boolean;
    medianExcessPass: boolean;
    pass: boolean;
  };
  riskControlled: {
    drawdownPass: boolean;
    cagrGiveUpPass: boolean;
    turnoverLimitPct: number | null;
    turnoverCapPass: boolean | null;
    pass: boolean;
    failClosedReason: string | null;
  };
  accepted: boolean;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleStd(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

export function elapsedYears(startDate: string, endDate: string): number {
  const milliseconds = new Date(`${endDate}T00:00:00.000Z`).getTime() - new Date(`${startDate}T00:00:00.000Z`).getTime();
  return Math.max(1 / 365.25, milliseconds / (365.25 * 24 * 60 * 60 * 1000));
}

function riskMetrics(nav: number[], startDate: string, endDate: string, initialCapital: number): {
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  annualizedVolatilityPct: number;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  positiveDayRatePct: number | null;
} {
  if (nav.length === 0) throw new Error('riskMetrics requires NAV observations');
  const returns: number[] = [];
  for (let index = 1; index < nav.length; index += 1) {
    const prior = nav[index - 1];
    const current = nav[index];
    if (prior === undefined || current === undefined || prior <= 0) throw new Error('invalid NAV observation');
    returns.push(current / prior - 1);
  }
  let peak = nav[0]!;
  let maxDrawdown = 0;
  for (const value of nav) {
    peak = Math.max(peak, value);
    maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - value) / peak : 0);
  }
  const dailyMean = mean(returns);
  const dailyStd = sampleStd(returns);
  const downsideDeviation = returns.length === 0
    ? 0
    : Math.sqrt(mean(returns.map((value) => Math.min(value, 0) ** 2)));
  const ending = nav.at(-1)!;
  const years = elapsedYears(startDate, endDate);
  const totalReturn = ending / initialCapital - 1;
  const cagr = (ending / initialCapital) ** (1 / years) - 1;
  return {
    totalReturnPct: totalReturn * 100,
    cagrPct: cagr * 100,
    maxDrawdownPct: maxDrawdown * 100,
    annualizedVolatilityPct: dailyStd * Math.sqrt(252) * 100,
    sharpe: dailyStd > 0 ? dailyMean / dailyStd * Math.sqrt(252) : null,
    sortino: downsideDeviation > 0 ? dailyMean / downsideDeviation * Math.sqrt(252) : null,
    calmar: maxDrawdown > 0 ? cagr / maxDrawdown : null,
    positiveDayRatePct: returns.length > 0 ? returns.filter((value) => value > 0).length / returns.length * 100 : null,
  };
}

function slippageCost(trades: Trade[], bars: PriceRow[]): number {
  const openByDate = new Map(bars.map((bar) => [bar.date, bar.open]));
  let total = 0;
  for (const trade of trades) {
    if (trade.quantity <= 0 || trade.executionDate === 'LIQ') continue;
    const referenceOpen = openByDate.get(trade.executionDate);
    if (referenceOpen === undefined) continue;
    total += trade.side === 'BUY'
      ? Math.max(0, trade.price - referenceOpen) * trade.quantity
      : Math.max(0, referenceOpen - trade.price) * trade.quantity;
  }
  return total;
}

export function metricsFromBacktest(result: BacktestResult, bars: PriceRow[]): ValidationMetrics {
  const nav = result.slices.map((slice) => slice.totalEquityCny);
  const risk = riskMetrics(nav, result.metrics.startDate, result.metrics.endDate, result.config.initialCapitalCny);
  const completedSells = result.trades.filter((trade) => trade.side === 'SELL' && trade.quantity > 0 && trade.realizedPnlNet !== null);
  const years = elapsedYears(result.metrics.startDate, result.metrics.endDate);
  return {
    startDate: result.metrics.startDate,
    endDate: result.metrics.endDate,
    observations: result.metrics.observations,
    endingEquityCny: result.metrics.endingEquity,
    ...risk,
    realizedTradeWinRatePct: completedSells.length > 0
      ? completedSells.filter((trade) => (trade.realizedPnlNet ?? 0) > 0).length / completedSells.length * 100
      : null,
    turnoverPct: result.metrics.turnoverPct,
    annualizedTurnoverPct: result.metrics.turnoverPct / years,
    tradeCount: result.metrics.tradeCount,
    completedSellTradeCount: completedSells.length,
    totalFeesCny: result.metrics.totalFees,
    feeDragPctOfInitial: result.metrics.totalFees / result.config.initialCapitalCny * 100,
    slippageCostCny: slippageCost(result.trades, bars),
    realizedTradingPnlNetCny: result.trades.reduce((sum, trade) => sum + (trade.realizedPnlNet ?? 0), 0),
    netCashDividendsCny: null,
    cashDividendStatus: 'not_observable_qfq_proxy',
    zeroCostTargetStatus: 'not_observable_qfq_proxy',
  };
}

export function metricsFromIndex(
  rows: PriceRow[],
  benchmarkId: string,
  indexSemanticMode: IndexMetrics['indexSemanticMode'],
  window: DateWindow,
): IndexMetrics {
  const selected = rows.filter((row) => row.date >= window.startDate && row.date <= window.endDate);
  if (selected.length < 2) throw new Error(`${benchmarkId}/${window.id}: insufficient index observations`);
  const start = selected[0]!;
  const end = selected.at(-1)!;
  const nav = selected.map((row) => 100_000 * row.close / start.close);
  const risk = riskMetrics(nav, start.date, end.date, 100_000);
  return {
    benchmarkId,
    indexSemanticMode,
    windowId: window.id,
    startDate: start.date,
    endDate: end.date,
    observations: selected.length,
    startLevel: start.close,
    endLevel: end.close,
    periodReturnPct: risk.totalReturnPct,
    cagrPct: risk.cagrPct,
    maxDrawdownPct: risk.maxDrawdownPct,
    annualizedVolatilityPct: risk.annualizedVolatilityPct,
    sharpe: risk.sharpe,
    sortino: risk.sortino,
    calmar: risk.calmar,
    executionCosts: 'not_applicable_non_tradable_index_level',
  };
}

function addUtcYears(value: string, years: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

export function monthlyFiveYearWindows(rows: PriceRow[]): DateWindow[] {
  if (rows.length < 2) return [];
  const firstByMonth = new Map<string, string>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    if (!firstByMonth.has(key)) firstByMonth.set(key, row.date);
  }
  const lastDate = rows.at(-1)!.date;
  const windows: DateWindow[] = [];
  for (const [month, startDate] of firstByMonth) {
    const targetEnd = addUtcYears(startDate, 5);
    if (targetEnd > lastDate) continue;
    const endDate = rows.filter((row) => row.date <= targetEnd).at(-1)?.date;
    if (!endDate) continue;
    windows.push({ id: `rolling_5y_${month}`, startDate, endDate });
  }
  return windows;
}

export function yearlyWindows(rows: PriceRow[]): DateWindow[] {
  const years = [...new Set(rows.map((row) => row.date.slice(0, 4)))];
  return years.map((year) => {
    const selected = rows.filter((row) => row.date.startsWith(year));
    return { id: `year_${year}`, startDate: selected[0]!.date, endDate: selected.at(-1)!.date };
  });
}

export function median(values: number[]): number {
  if (values.length === 0) throw new Error('median requires values');
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function decideOverlays(
  rows: EvaluationMetricRow[],
  thresholds: {
    minimumEvaluationBeatRatePct: number;
    minimumMedianExcessTotalReturnPctPoints: number;
    minimumMedianMaxDrawdownImprovementPctPoints: number;
    maximumMedianCagrGiveUpPctPoints: number;
    annualizedTurnoverLimitPct: number | null;
  },
): OverlayDecision[] {
  const h0 = new Map(rows.filter((row) => row.scheme === 'H0').map((row) => [row.windowId, row]));
  return (['H1', 'H2', 'H3'] as const).map((scheme) => {
    const comparisons = rows.filter((row) => row.scheme === scheme).map((row) => {
      const baseline = h0.get(row.windowId);
      if (!baseline) throw new Error(`H0 missing for ${row.windowId}`);
      return {
        excessReturn: row.totalReturnPct - baseline.totalReturnPct,
        drawdownImprovement: baseline.maxDrawdownPct - row.maxDrawdownPct,
        cagrGiveUp: baseline.cagrPct - row.cagrPct,
        annualizedTurnover: row.annualizedTurnoverPct,
      };
    });
    if (comparisons.length === 0) throw new Error(`${scheme}: no evaluation comparisons`);
    const beatH0Count = comparisons.filter((item) => item.excessReturn > 0).length;
    const beatRatePct = beatH0Count / comparisons.length * 100;
    const medianExcess = median(comparisons.map((item) => item.excessReturn));
    const medianDrawdownImprovement = median(comparisons.map((item) => item.drawdownImprovement));
    const medianCagrGiveUp = median(comparisons.map((item) => item.cagrGiveUp));
    const medianTurnover = median(comparisons.map((item) => item.annualizedTurnover));
    const beatRatePass = beatRatePct >= thresholds.minimumEvaluationBeatRatePct;
    const medianExcessPass = medianExcess > thresholds.minimumMedianExcessTotalReturnPctPoints;
    const drawdownPass = medianDrawdownImprovement >= thresholds.minimumMedianMaxDrawdownImprovementPctPoints;
    const cagrGiveUpPass = medianCagrGiveUp <= thresholds.maximumMedianCagrGiveUpPctPoints;
    const turnoverCapPass = thresholds.annualizedTurnoverLimitPct === null
      ? null
      : medianTurnover <= thresholds.annualizedTurnoverLimitPct;
    const earningsPass = beatRatePass && medianExcessPass;
    const riskPass = drawdownPass && cagrGiveUpPass && turnoverCapPass === true;
    return {
      scheme,
      evaluationWindowCount: comparisons.length,
      beatH0Count,
      beatRatePct,
      medianExcessTotalReturnPctPoints: medianExcess,
      medianMaxDrawdownImprovementPctPoints: medianDrawdownImprovement,
      medianCagrGiveUpPctPoints: medianCagrGiveUp,
      medianAnnualizedTurnoverPct: medianTurnover,
      earningsEnhanced: { beatRatePass, medianExcessPass, pass: earningsPass },
      riskControlled: {
        drawdownPass,
        cagrGiveUpPass,
        turnoverLimitPct: thresholds.annualizedTurnoverLimitPct,
        turnoverCapPass,
        pass: riskPass,
        failClosedReason: thresholds.annualizedTurnoverLimitPct === null ? 'pre_registered_numeric_turnover_limit_missing' : null,
      },
      accepted: earningsPass || riskPass,
    };
  });
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return csvCell(JSON.stringify(value));
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function recordsToCsv(records: Array<Record<string, unknown>>): string {
  if (records.length === 0) return '';
  const headers = [...new Set(records.flatMap((record) => Object.keys(record)))];
  const lines = [headers.join(','), ...records.map((record) => headers.map((header) => csvCell(record[header])).join(','))];
  return `${lines.join('\n')}\n`;
}

export function phaseReturnLabel(totalReturnPct: number): 'rising' | 'falling' | 'rangebound' {
  if (totalReturnPct >= 10) return 'rising';
  if (totalReturnPct <= -10) return 'falling';
  return 'rangebound';
}
