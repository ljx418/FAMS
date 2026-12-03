import type { TechnicalState, TechnicalStateRow } from './contracts.js';

const severity: Record<TechnicalState, number> = { GREEN: 0, AMBER: 1, RED: 2 };
const multiplier: Record<TechnicalState, number> = { GREEN: 1, AMBER: 2 / 3, RED: 1 / 3 };
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
const sampleVol = (values: readonly number[]): number | null => { if (values.length < 2) return null; const m = mean(values); return Math.sqrt(values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1)) * Math.sqrt(252); };

export function buildTechnicalState(input: Array<{ date: string; close: number }>, outputCalendar: string[], resetDate?: string): TechnicalStateRow[] {
  const rows = [...input].sort((a, b) => a.date.localeCompare(b.date)); const index = new Map(rows.map((row, i) => [row.date, i])); let applied: TechnicalState = 'RED'; let recoveryCounter = 0; let pending: TechnicalState | null = null; const output: TechnicalStateRow[] = [];
  for (const date of outputCalendar) {
    if (date === resetDate) { applied = 'RED'; recoveryCounter = 0; pending = null; }
    const i = index.get(date); const prior = i === undefined ? [] : rows.slice(0, i); let trendOK: boolean | null = null; let volOK: boolean | null = null;
    if (prior.length >= 200) { const closes = prior.map((row) => row.close); const last = closes.at(-1)!; trendOK = last >= mean(closes.slice(-200)); const returns = closes.slice(-61).map((close, j, values) => j === 0 ? null : close / values[j - 1]! - 1).filter((value): value is number => value !== null); const v20 = sampleVol(returns.slice(-20)); const v60 = sampleVol(returns.slice(-60)); volOK = v20 !== null && v60 !== null && Number.isFinite(v20) && Number.isFinite(v60) && v20 <= 1.5 * v60; }
    const desired: TechnicalState = trendOK === true && volOK === true ? 'GREEN' : trendOK === true || volOK === true ? 'AMBER' : 'RED'; let transition: string | null = null;
    if (severity[desired] > severity[applied]) { transition = `${applied}->${desired}`; applied = desired; recoveryCounter = 0; pending = null; }
    else if (severity[desired] < severity[applied]) { if (pending === desired) recoveryCounter += 1; else { pending = desired; recoveryCounter = 1; } if (recoveryCounter >= 5) { const next: TechnicalState = applied === 'RED' ? 'AMBER' : 'GREEN'; transition = `${applied}->${next}`; applied = next; recoveryCounter = 0; pending = null; } }
    else { recoveryCounter = 0; pending = null; }
    output.push({ date, desired, applied, multiplier: multiplier[applied], trendOK, volOK, recoveryCounter, transition, reason: trendOK === null || volOK === null ? 'INSUFFICIENT_CAUSAL_WARMUP_RED' : `TREND_${trendOK ? 'OK' : 'FAIL'}_VOL_${volOK ? 'OK' : 'FAIL'}` });
  }
  return output;
}

