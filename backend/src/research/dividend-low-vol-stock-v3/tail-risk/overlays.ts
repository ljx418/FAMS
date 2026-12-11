import type { Stage13Overlay, TargetAllocation, TargetSnapshot } from './contracts.js';

export function capTargets(rows: readonly TargetAllocation[]): TargetAllocation[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
  const total = sorted.reduce((sum, row) => sum + row.weight, 0);
  const t1Scale = total > .8 ? .8 / total : 1;
  const byIndustry = new Map<string, number>();
  return sorted.flatMap((row) => {
    const prior = byIndustry.get(row.industryCode) ?? 0;
    const weight = Math.max(0, Math.min(row.weight * t1Scale, .04, .2 - prior));
    byIndustry.set(row.industryCode, prior + weight);
    return weight > 0 ? [{ ...row, weight }] : [];
  });
}

export function staticOverlayTargets(snapshot: TargetSnapshot, overlay: Stage13Overlay): TargetSnapshot {
  if (overlay === 'T0') return { date: snapshot.date, allocations: snapshot.allocations.map((row) => ({ ...row })) };
  const total = snapshot.allocations.reduce((sum, row) => sum + row.weight, 0);
  const scale = total > .8 ? .8 / total : 1;
  const t1 = snapshot.allocations.map((row) => ({ ...row, weight: row.weight * scale }));
  return { date: snapshot.date, allocations: overlay === 'T1' ? t1 : capTargets(snapshot.allocations) };
}

export function sampleAnnualizedVolatility(returns: readonly number[]): number | null {
  if (returns.length !== 60) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const result = Math.sqrt(variance) * Math.sqrt(252);
  return Number.isFinite(result) && result > 0 ? result : null;
}

export function volatilityMultiplier(priorT2Returns: readonly number[]): number {
  const volatility = sampleAnnualizedVolatility(priorT2Returns);
  return volatility === null ? .5 : Math.min(1, Math.max(.5, .08 / volatility));
}

export function drawdownBrake(priorB1Values: readonly number[], priorRiskOff: boolean): boolean {
  if (priorB1Values.length === 0) return priorRiskOff;
  const latest = priorB1Values.at(-1)!;
  const peak = Math.max(...priorB1Values);
  const drawdown = peak > 0 ? 1 - latest / peak : 1;
  if (drawdown > .1) return true;
  if (drawdown < .05) return false;
  return priorRiskOff;
}
