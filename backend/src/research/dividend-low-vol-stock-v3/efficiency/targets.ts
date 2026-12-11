import type { BreakerEvidence } from '../adaptive/contracts.js';
import type { TargetSnapshot } from '../tail-risk/contracts.js';

export type Stage15Arm = 'V0' | 'V1' | 'V2' | 'V3';

const sorted = (rows: TargetSnapshot['allocations']) => [...rows].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));

export function enforceCaps(target: TargetSnapshot, maximumTotal = .6): TargetSnapshot {
  let total = 0; const industries = new Map<string, number>(); const allocations: TargetSnapshot['allocations'] = [];
  for (const row of sorted(target.allocations)) { const industry = industries.get(row.industryCode) ?? 0; const weight = Math.max(0, Math.min(row.weight, .03, .15 - industry, maximumTotal - total)); if (weight <= 1e-12) continue; allocations.push({ ...row, weight }); total += weight; industries.set(row.industryCode, industry + weight); }
  return { date: target.date, allocations };
}

export function preciseBreakerTargets(base: TargetSnapshot[], evidence: BreakerEvidence[]): TargetSnapshot[] {
  const byIdentity = new Map<string, BreakerEvidence[]>(); for (const row of evidence.filter((item) => item.breakerId <= 3)) { const key = `${row.targetDate}|${row.symbol}`; byIdentity.set(key, [...(byIdentity.get(key) ?? []), row]); }
  return base.map((target) => enforceCaps({ date: target.date, allocations: target.allocations.filter((row) => { const rows = byIdentity.get(`${target.date}|${row.symbol}`) ?? []; const missing = rows.some((item) => item.state === 'missing'); const substantive = rows.some((item) => (item.breakerId === 2 || item.breakerId === 3) && item.state === 'evaluable_triggered'); return !missing && !substantive; }) }));
}

export function applyNoTradeBuffer(targets: TargetSnapshot[], evidence: BreakerEvidence[], threshold = .005, maximumTotal: (target: TargetSnapshot) => number = () => .6): TargetSnapshot[] {
  let previous = new Map<string, TargetSnapshot['allocations'][number]>(); const forced = new Set(evidence.filter((row) => row.breakerId <= 3 && (row.state === 'missing' || row.state === 'evaluable_triggered')).map((row) => `${row.targetDate}|${row.symbol}`)); const output: TargetSnapshot[] = [];
  for (const target of targets) { const desired = new Map(target.allocations.map((row) => [row.symbol, row])); const symbols = new Set([...previous.keys(), ...desired.keys()]); const buffered: TargetSnapshot['allocations'] = [];
    for (const symbol of symbols) { const before = previous.get(symbol); const after = desired.get(symbol); if (!after && forced.has(`${target.date}|${symbol}`)) continue; const beforeWeight = before?.weight ?? 0; const afterWeight = after?.weight ?? 0; if (Math.abs(afterWeight - beforeWeight) < threshold && before) buffered.push(before); else if (after) buffered.push(after); }
    const provisional = { date: target.date, allocations: buffered }; const capped = enforceCaps(provisional, maximumTotal(provisional)); output.push(capped); previous = new Map(capped.allocations.map((row) => [row.symbol, row]));
  } return output;
}

export function shockBudgetMaximum(target: TargetSnapshot): number { const largest = Math.max(0, ...target.allocations.map((row) => Math.min(.03, row.weight))); return Math.max(0, Math.min(.6, (.15 - .75 * largest) / .25)); }

export function buildStage15Targets(input: { u0: TargetSnapshot[]; u2: TargetSnapshot[]; evidence: BreakerEvidence[] }): Record<Stage15Arm, TargetSnapshot[]> {
  const v0 = input.u2; const v1 = applyNoTradeBuffer(v0, input.evidence); const precise = preciseBreakerTargets(input.u0, input.evidence); const v2 = applyNoTradeBuffer(precise, input.evidence); const v3 = applyNoTradeBuffer(precise.map((target) => enforceCaps(target, shockBudgetMaximum(target))), input.evidence, .005, shockBudgetMaximum); return { V0: v0, V1: v1, V2: v2, V3: v3 };
}
