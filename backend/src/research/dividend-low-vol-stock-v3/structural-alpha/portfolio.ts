import type { Stage12Parameters } from './contracts.js';
import type { ScoredStructuralCandidate } from './scoring.js';

export interface TargetAllocation { readonly symbol: string; readonly industryCode: string; readonly weight: number; readonly score: number }

export function allocateStructuralTargets(ranked: readonly ScoredStructuralCandidate[], parameters: Stage12Parameters): { allocations: TargetAllocation[]; cashWeight: number } {
  const selected = ranked.slice(0, parameters.breadth);
  if (selected.length === 0) return { allocations: [], cashWeight: 1 };
  const equal = new Map(selected.map((candidate) => [candidate.symbol, 1 / selected.length]));
  const inverseTotal = selected.reduce((sum, candidate) => sum + (candidate.inverseVolatility ?? 0), 0);
  const desired = new Map(selected.map((candidate) => {
    const inverse = inverseTotal > 0 && candidate.inverseVolatility !== null ? candidate.inverseVolatility / inverseTotal : equal.get(candidate.symbol)!;
    return [candidate.symbol, parameters.targetEquityExposure * ((1 - parameters.inverseVolatilityBlend) * equal.get(candidate.symbol)! + parameters.inverseVolatilityBlend * inverse)];
  }));
  const weights = new Map(selected.map((candidate) => [candidate.symbol, 0]));
  const industries = new Map<string, number>();
  let remaining = parameters.targetEquityExposure;
  for (let iteration = 0; iteration < 100 && remaining > 1e-12; iteration += 1) {
    const eligible = selected.filter((candidate) => weights.get(candidate.symbol)! < parameters.perNameCap - 1e-12 && (industries.get(candidate.industryCode) ?? 0) < parameters.industryCap - 1e-12);
    if (eligible.length === 0) break;
    const desiredRemaining = eligible.reduce((sum, candidate) => sum + Math.max(0, desired.get(candidate.symbol)! - weights.get(candidate.symbol)!), 0);
    let deployed = 0;
    for (const candidate of eligible) {
      const proportional = desiredRemaining > 1e-12 ? remaining * Math.max(0, desired.get(candidate.symbol)! - weights.get(candidate.symbol)!) / desiredRemaining : remaining / eligible.length;
      const add = Math.max(0, Math.min(proportional, parameters.perNameCap - weights.get(candidate.symbol)!, parameters.industryCap - (industries.get(candidate.industryCode) ?? 0)));
      weights.set(candidate.symbol, weights.get(candidate.symbol)! + add);
      industries.set(candidate.industryCode, (industries.get(candidate.industryCode) ?? 0) + add);
      deployed += add;
    }
    if (deployed <= 1e-12) break;
    remaining -= deployed;
  }
  const allocations = selected.map((candidate) => ({ symbol: candidate.symbol, industryCode: candidate.industryCode, weight: weights.get(candidate.symbol)!, score: candidate.score })).filter((row) => row.weight > 1e-12);
  const invested = allocations.reduce((sum, row) => sum + row.weight, 0);
  if (allocations.some((row) => !Number.isFinite(row.weight) || row.weight < 0 || row.weight > parameters.perNameCap + 1e-9)) throw new Error('STAGE12_PER_NAME_CAP');
  const observedIndustries = new Map<string, number>(); for (const row of allocations) observedIndustries.set(row.industryCode, (observedIndustries.get(row.industryCode) ?? 0) + row.weight);
  if ([...observedIndustries.values()].some((weight) => weight > parameters.industryCap + 1e-9)) throw new Error('STAGE12_INDUSTRY_CAP');
  const cashWeight = 1 - invested;
  if (invested > parameters.targetEquityExposure + 1e-9 || cashWeight < -1e-9 || Math.abs(invested + cashWeight - 1) > 1e-12) throw new Error('STAGE12_WEIGHT_CASH_CONSERVATION');
  return { allocations, cashWeight };
}
