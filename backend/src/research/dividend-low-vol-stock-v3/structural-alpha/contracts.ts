import { createHash } from 'node:crypto';

export const STAGE12_SCORE_FAMILIES = ['income_quality_rank', 'defensive_income_rank', 'balanced_rank_ensemble'] as const;
export type Stage12ScoreFamily = typeof STAGE12_SCORE_FAMILIES[number];

export interface Stage12Parameters {
  readonly scoreFamily: Stage12ScoreFamily;
  readonly breadth: 15 | 20 | 25 | 30;
  readonly perNameCap: 0.04 | 0.05 | 0.06 | 0.08;
  readonly industryCap: 0.20 | 0.25 | 0.30 | 0.35;
  readonly targetEquityExposure: 0.80 | 0.90 | 0.95 | 1.00;
  readonly rebalanceBand: 0 | 0.01 | 0.02 | 0.03;
  readonly minimumEvidenceQuality: 0.70 | 0.80 | 0.90;
  readonly inverseVolatilityBlend: 0 | 0.5;
}

const allowed = {
  scoreFamily: new Set<string>(STAGE12_SCORE_FAMILIES),
  breadth: new Set([15, 20, 25, 30]), perNameCap: new Set([0.04, 0.05, 0.06, 0.08]),
  industryCap: new Set([0.20, 0.25, 0.30, 0.35]), targetEquityExposure: new Set([0.80, 0.90, 0.95, 1.00]),
  rebalanceBand: new Set([0, 0.01, 0.02, 0.03]), minimumEvidenceQuality: new Set([0.70, 0.80, 0.90]),
  inverseVolatilityBlend: new Set([0, 0.5]),
};

export function assertStage12Parameters(value: Stage12Parameters): void {
  const record = value as unknown as Record<string, unknown>;
  if (!allowed.scoreFamily.has(String(record['scoreFamily']))) throw new Error('STAGE12_PARAMETER_OUT_OF_RANGE:scoreFamily');
  for (const key of ['breadth', 'perNameCap', 'industryCap', 'targetEquityExposure', 'rebalanceBand', 'minimumEvidenceQuality', 'inverseVolatilityBlend'] as const) {
    if (!(allowed[key] as ReadonlySet<number>).has(Number(record[key]))) throw new Error(`STAGE12_PARAMETER_OUT_OF_RANGE:${key}`);
  }
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
}

export function stage12ParameterIdentity(value: Stage12Parameters): string {
  assertStage12Parameters(value);
  return createHash('sha256').update(canonical(value)).digest('hex');
}
