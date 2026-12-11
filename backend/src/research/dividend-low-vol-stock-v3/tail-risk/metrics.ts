export type DatedReturn = { date: string; value: number };

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
export const quantile = (values: readonly number[], p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b); const index = (sorted.length - 1) * p;
  const low = Math.floor(index); const high = Math.ceil(index);
  return low === high ? sorted[low]! : sorted[low]! + (sorted[high]! - sorted[low]!) * (index - low);
};
const compound = (values: readonly number[]): number => values.reduce((wealth, value) => wealth * (1 + value), 1) - 1;
const sampleVariance = (values: readonly number[]): number | null => {
  if (values.length < 2) return null; const average = mean(values);
  return values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
};

export type TailMetrics = {
  totalReturn: number | null; annualizedReturn: number | null; annualizedVolatility: number | null;
  sharpe: number | null; sortino: number | null; calmar: number | null; omega: number | null;
  maxDrawdown: number | null; maxDrawdownPeak: string | null; maxDrawdownTrough: string | null;
  recoveryDate: string | null; drawdownDurationDays: number | null; unrecovered: boolean;
  ulcerIndex: number | null; var95: number | null; es95: number | null; var99: number | null; es99: number | null;
  skew: number | null; excessKurtosis: number | null; worstDay: number | null; worstWeek: number | null; worstMonth: number | null;
  upsideCapture: number | null; downsideCapture: number | null; rollingBetaMean: number | null; rollingCorrelationMean: number | null;
};

export function computeTailMetrics(strategy: readonly DatedReturn[], benchmark: readonly DatedReturn[]): TailMetrics {
  const returns = strategy.map((row) => row.value); const benchmarkByDate = new Map(benchmark.map((row) => [row.date, row.value]));
  const aligned = strategy.flatMap((row) => benchmarkByDate.has(row.date) ? [{ date: row.date, s: row.value, b: benchmarkByDate.get(row.date)! }] : []);
  const wealth: Array<{ date: string; value: number }> = []; let current = 1;
  for (const row of strategy) { current *= 1 + row.value; wealth.push({ date: row.date, value: current }); }
  const totalReturn = returns.length ? current - 1 : null;
  const annualizedReturn = returns.length && current > 0 ? current ** (252 / returns.length) - 1 : null;
  const variance = sampleVariance(returns); const volatility = variance === null ? null : Math.sqrt(variance) * Math.sqrt(252);
  const average = returns.length ? mean(returns) : null;
  const sharpe = average !== null && volatility !== null && volatility > 0 ? average * 252 / volatility : null;
  const downsideDeviation = returns.length ? Math.sqrt(mean(returns.map((value) => Math.min(value, 0) ** 2))) * Math.sqrt(252) : null;
  const sortino = average !== null && downsideDeviation !== null && downsideDeviation > 0 ? average * 252 / downsideDeviation : null;
  let peak = 1; let peakDate = strategy[0]?.date ?? null; let worst = 0; let worstPeak: string | null = peakDate; let trough: string | null = peakDate;
  const drawdowns: number[] = [];
  for (const row of wealth) { if (row.value > peak) { peak = row.value; peakDate = row.date; } const dd = 1 - row.value / peak; drawdowns.push(dd); if (dd > worst) { worst = dd; worstPeak = peakDate; trough = row.date; } }
  let recovery: string | null = null;
  if (trough && worstPeak) { const peakValue = wealth.find((row) => row.date === worstPeak)?.value ?? 1; recovery = wealth.find((row) => row.date > trough! && row.value >= peakValue)?.date ?? null; }
  const dayMs = 86_400_000; const durationEnd = recovery ?? strategy.at(-1)?.date ?? null;
  const duration = worstPeak && durationEnd ? Math.round((Date.parse(`${durationEnd}T00:00:00Z`) - Date.parse(`${worstPeak}T00:00:00Z`)) / dayMs) : null;
  const ulcer = drawdowns.length ? Math.sqrt(mean(drawdowns.map((value) => value ** 2))) : null;
  const v95 = quantile(returns, .05); const v99 = quantile(returns, .01);
  const es = (threshold: number | null): number | null => threshold === null ? null : mean(returns.filter((value) => value <= threshold));
  const central2 = average === null ? null : mean(returns.map((value) => (value - average) ** 2));
  const skew = returns.length >= 2 && central2 !== null && central2 > 0 ? mean(returns.map((value) => (value - average!) ** 3)) / central2 ** 1.5 : null;
  const kurtosis = returns.length >= 2 && central2 !== null && central2 > 0 ? mean(returns.map((value) => (value - average!) ** 4)) / central2 ** 2 - 3 : null;
  const groupedWorst = (key: (date: string) => string): number | null => { const groups = new Map<string, number[]>(); for (const row of strategy) groups.set(key(row.date), [...(groups.get(key(row.date)) ?? []), row.value]); return groups.size ? Math.min(...[...groups.values()].map(compound)) : null; };
  const isoWeek = (date: string): string => { const d = new Date(`${date}T00:00:00Z`); const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day); const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); const week = Math.ceil((((d.getTime() - start.getTime()) / dayMs) + 1) / 7); return `${d.getUTCFullYear()}-${String(week).padStart(2, '0')}`; };
  const capture = (positive: boolean): number | null => { const rows = aligned.filter((row) => positive ? row.b > 0 : row.b < 0); const denominator = compound(rows.map((row) => row.b)); return rows.length && denominator !== 0 ? compound(rows.map((row) => row.s)) / denominator : null; };
  const rolling: Array<{ beta: number; correlation: number }> = [];
  for (let end = 59; end < aligned.length; end += 1) { const window = aligned.slice(end - 59, end + 1); const s = window.map((row) => row.s); const b = window.map((row) => row.b); const sm = mean(s); const bm = mean(b); const covariance = s.reduce((sum, value, index) => sum + (value - sm) * (b[index]! - bm), 0) / 59; const sv = sampleVariance(s)!; const bv = sampleVariance(b)!; if (bv > 0 && sv > 0) rolling.push({ beta: covariance / bv, correlation: covariance / Math.sqrt(sv * bv) }); }
  const gains = returns.reduce((sum, value) => sum + Math.max(value, 0), 0); const losses = returns.reduce((sum, value) => sum + Math.max(-value, 0), 0);
  return { totalReturn, annualizedReturn, annualizedVolatility: volatility, sharpe, sortino, calmar: annualizedReturn !== null && worst > 0 ? annualizedReturn / worst : null, omega: losses > 0 ? gains / losses : null, maxDrawdown: returns.length ? worst : null, maxDrawdownPeak: worstPeak, maxDrawdownTrough: trough, recoveryDate: recovery, drawdownDurationDays: duration, unrecovered: worst > 0 && recovery === null, ulcerIndex: ulcer, var95: v95, es95: es(v95), var99: v99, es99: es(v99), skew, excessKurtosis: kurtosis, worstDay: returns.length ? Math.min(...returns) : null, worstWeek: groupedWorst(isoWeek), worstMonth: groupedWorst((date) => date.slice(0, 7)), upsideCapture: capture(true), downsideCapture: capture(false), rollingBetaMean: rolling.length ? mean(rolling.map((row) => row.beta)) : null, rollingCorrelationMean: rolling.length ? mean(rolling.map((row) => row.correlation)) : null };
}
