import { Stage17aError } from './contracts.js';

export interface X2RankedCandidate {
  readonly symbol: string;
  readonly industryCode: string;
  readonly score: number;
}

export interface X2qSelectedName extends X2RankedCandidate {
  readonly weight: 0.03;
}

export interface X2qSelection {
  readonly state: 'INVESTED' | 'DIVERSIFICATION_INSUFFICIENT';
  readonly K: number | null;
  readonly k: number | null;
  readonly selected: readonly X2qSelectedName[];
  readonly equityWeight: number;
  readonly cashWeight: number;
  readonly industryShareOfEquity: number | null;
}

interface PairResult {
  K: number;
  k: number;
  scoreSum: number;
  identityKey: string;
  selected: X2RankedCandidate[];
}

function compareCandidate(left: X2RankedCandidate, right: X2RankedCandidate): number {
  return right.score - left.score || left.symbol.localeCompare(right.symbol);
}

function comparePair(left: PairResult, right: PairResult): number {
  return (right.K * right.k) - (left.K * left.k)
    || right.scoreSum - left.scoreSum
    || right.K - left.K
    || left.identityKey.localeCompare(right.identityKey);
}

function validate(candidates: readonly X2RankedCandidate[]): void {
  const symbols = new Set<string>();
  for (const candidate of candidates) {
    if (!/^[0-9]{6}$/.test(candidate.symbol)
      || candidate.industryCode.trim() === ''
      || !Number.isFinite(candidate.score)) {
      throw new Stage17aError('STAGE17A_INVALID_CANDIDATE', 'candidate identity/industry/score invalid', {
        candidate,
      });
    }
    if (symbols.has(candidate.symbol)) {
      throw new Stage17aError('STAGE17A_DUPLICATE_CANDIDATE', `duplicate symbol ${candidate.symbol}`);
    }
    symbols.add(candidate.symbol);
  }
}

export function selectX2q(candidates: readonly X2RankedCandidate[]): X2qSelection {
  validate(candidates);
  const groups = new Map<string, X2RankedCandidate[]>();
  for (const candidate of candidates) {
    const group = groups.get(candidate.industryCode) ?? [];
    group.push({ ...candidate });
    groups.set(candidate.industryCode, group);
  }
  for (const group of groups.values()) group.sort(compareCandidate);

  const results: PairResult[] = [];
  for (let K = 4; K <= groups.size; K += 1) {
    for (let k = 1; K * k <= 20; k += 1) {
      if (K * k < 12) continue;
      const eligible = [...groups.entries()]
        .filter(([, names]) => names.length >= k)
        .map(([industryCode, names]) => ({
          industryCode,
          names: names.slice(0, k),
          scoreSum: names.slice(0, k).reduce((sum, name) => sum + name.score, 0),
        }))
        .sort((left, right) => right.scoreSum - left.scoreSum
          || left.industryCode.localeCompare(right.industryCode));
      if (eligible.length < K) continue;
      const selectedIndustries = eligible.slice(0, K);
      const selected = selectedIndustries
        .flatMap((industry) => industry.names)
        .sort((left, right) => left.industryCode.localeCompare(right.industryCode)
          || left.symbol.localeCompare(right.symbol));
      results.push({
        K,
        k,
        scoreSum: selected.reduce((sum, name) => sum + name.score, 0),
        identityKey: selected.map((name) => `${name.industryCode}|${name.symbol}`).join(','),
        selected,
      });
    }
  }

  results.sort(comparePair);
  const winner = results[0];
  if (!winner) {
    return Object.freeze({
      state: 'DIVERSIFICATION_INSUFFICIENT',
      K: null,
      k: null,
      selected: Object.freeze([]),
      equityWeight: 0,
      cashWeight: 1,
      industryShareOfEquity: null,
    });
  }

  const selected = Object.freeze(winner.selected.map((name) => Object.freeze({ ...name, weight: 0.03 as const })));
  const equityWeight = selected.length * 0.03;
  return Object.freeze({
    state: 'INVESTED',
    K: winner.K,
    k: winner.k,
    selected,
    equityWeight,
    cashWeight: 1 - equityWeight,
    industryShareOfEquity: 1 / winner.K,
  });
}

