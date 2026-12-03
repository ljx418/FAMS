/**
 * Stage 2 signals: Bollinger %B
 * Pure functions; deterministic; no look-ahead (lookback-only).
 */

export interface BollingerPercentBOptions {
  lookback: number;
  standardDeviations: number;
  buyThreshold: number;
  sellThreshold: number;
}

export interface BollingerPercentBPoint {
  date: string;
  percentB: number | null; // null until lookback window is filled
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function sampleStdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let acc = 0;
  for (const x of xs) acc += (x - m) ** 2;
  return Math.sqrt(acc / (xs.length - 1));
}

export function bollingerPercentBSeries(
  bars: Array<{ date: string; close: number }>,
  opts: BollingerPercentBOptions
): BollingerPercentBPoint[] {
  if (opts.lookback < 2) throw new Error('Bollinger lookback must be >= 2');
  const out: BollingerPercentBPoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    if (!bar) continue;
    if (i < opts.lookback - 1) {
      out.push({ date: bar.date, percentB: null });
      continue;
    }
    const window = bars.slice(i - opts.lookback + 1, i + 1).map((b) => b.close);
    const m = mean(window);
    const sd = sampleStdDev(window);
    const lower = m - opts.standardDeviations * sd;
    const upper = m + opts.standardDeviations * sd;
    const range = upper - lower;
    const pb = range > 0 ? (bar.close - lower) / range : 0.5;
    out.push({ date: bar.date, percentB: pb });
  }
  return out;
}

export interface SignalDecision {
  date: string;
  side: 'BUY' | 'SELL' | 'NONE';
  percentB: number | null;
}

export function decideSignals(
  points: BollingerPercentBPoint[],
  opts: BollingerPercentBOptions,
  startIndex: number,
  endIndex: number
): SignalDecision[] {
  const decisions: SignalDecision[] = [];
  for (let i = startIndex; i < endIndex; i++) {
    const p = points[i];
    if (!p) continue;
    const decision: SignalDecision = { date: p.date, side: 'NONE', percentB: p.percentB };
    if (p.percentB !== null) {
      if (p.percentB <= opts.buyThreshold) decision.side = 'BUY';
      else if (p.percentB >= opts.sellThreshold) decision.side = 'SELL';
    }
    decisions.push(decision);
  }
  return decisions;
}