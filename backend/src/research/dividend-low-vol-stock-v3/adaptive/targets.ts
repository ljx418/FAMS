import type { TargetSnapshot } from '../tail-risk/contracts.js';

export function applyRiskBudgets(targets: readonly TargetSnapshot[]): TargetSnapshot[] {
  return targets.map((target) => { let total = 0; const industries = new Map<string, number>(); const allocations = [];
    for (const row of [...target.allocations].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) { const industryUsed = industries.get(row.industryCode) ?? 0; const weight = Math.max(0, Math.min(row.weight, .03, .15 - industryUsed, .6 - total)); if (weight > 1e-12) { allocations.push({ ...row, weight }); total += weight; industries.set(row.industryCode, industryUsed + weight); } }
    return { date: target.date, allocations };
  });
}

