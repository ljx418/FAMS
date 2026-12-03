import type { Stage12ScoreFamily } from './contracts.js';

export interface StructuralCandidate {
  readonly symbol: string;
  readonly industryCode: string;
  readonly values: Readonly<Record<string, number | null>>;
  readonly inverseVolatility: number | null;
  readonly neutralFields?: readonly string[];
}

export interface ScoredStructuralCandidate extends StructuralCandidate {
  readonly score: number;
  readonly familyScores: Readonly<Record<'income_quality_rank' | 'defensive_income_rank', number>>;
}

const incomeWeights: Readonly<Record<string, number>> = { E06: 0.25, E07: 0.20, E08: 0.05, E11: 0.10, E12: 0.10, E13: 0.10, E14: 0.05, E15: 0.05, E16: 0.05, E17: 0.05 };
const defensiveWeights: Readonly<Record<string, number>> = { E06: 0.15, E07: 0.15, E08: 0.10, E11: 0.05, E12: 0.05, E13: 0.05, E14: 0.15, E15: 0.10, E16: 0.15, E17: 0.05 };

function percentileRanks(candidates: readonly StructuralCandidate[], fieldId: string): Map<string, number> {
  const rows = candidates.flatMap((candidate) => {
    const raw = candidate.values[fieldId];
    if (raw === null || !Number.isFinite(raw)) return [];
    const transformed = fieldId === 'E11' ? Math.max(0, 1 - Math.abs(raw - 0.5) / 0.5)
      : fieldId === 'E14' || fieldId === 'E15' ? -Math.abs(raw) : raw;
    return [{ symbol: candidate.symbol, value: transformed }];
  }).sort((left, right) => left.value - right.value || left.symbol.localeCompare(right.symbol));
  const result = new Map<string, number>();
  for (let index = 0; index < rows.length;) {
    let end = index + 1; while (end < rows.length && rows[end]!.value === rows[index]!.value) end += 1;
    const rank = rows.length === 1 ? 1 : ((index + end - 1) / 2) / (rows.length - 1);
    for (let cursor = index; cursor < end; cursor += 1) result.set(rows[cursor]!.symbol, rank);
    index = end;
  }
  for (const candidate of candidates) if (candidate.neutralFields?.includes(fieldId)) result.set(candidate.symbol, 0.5);
  return result;
}

function weightedScore(symbol: string, ranks: ReadonlyMap<string, ReadonlyMap<string, number>>, weights: Readonly<Record<string, number>>): number {
  let weighted = 0; let total = 0;
  for (const [fieldId, weight] of Object.entries(weights)) {
    const rank = ranks.get(fieldId)?.get(symbol);
    if (rank === undefined) continue;
    weighted += rank * weight; total += weight;
  }
  return total === 0 ? 0 : weighted / total;
}

export function scoreStructuralCandidates(candidates: readonly StructuralCandidate[], family: Stage12ScoreFamily): ScoredStructuralCandidate[] {
  const fields = [...new Set([...Object.keys(incomeWeights), ...Object.keys(defensiveWeights)])];
  const ranks = new Map(fields.map((fieldId) => [fieldId, percentileRanks(candidates, fieldId)]));
  return candidates.map((candidate) => {
    const income = weightedScore(candidate.symbol, ranks, incomeWeights);
    const defensive = weightedScore(candidate.symbol, ranks, defensiveWeights);
    return { ...candidate, score: family === 'income_quality_rank' ? income : family === 'defensive_income_rank' ? defensive : (income + defensive) / 2, familyScores: { income_quality_rank: income, defensive_income_rank: defensive } };
  }).sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
}
