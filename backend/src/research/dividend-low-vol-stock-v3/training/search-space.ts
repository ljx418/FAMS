import { assertStage11Parameters, stage11ParameterIdentity, type Stage11Parameters } from './contracts.js';

const PRIMES = [2, 3, 5, 7, 11, 13, 17] as const;

function halton(index: number, base: number): number {
  let result = 0;
  let factor = 1 / base;
  let value = index;
  while (value > 0) {
    result += factor * (value % base);
    value = Math.floor(value / base);
    factor /= base;
  }
  return result;
}

function quantized(unit: number, low: number, high: number, step: number): number {
  const steps = Math.round((high - low) / step);
  return Number((low + Math.min(steps, Math.floor(unit * (steps + 1))) * step).toFixed(6));
}

export interface Stage11TrialIdentity {
  ordinal: number;
  identity: string;
  parameters: Stage11Parameters;
}

/**
 * A deterministic low-discrepancy denominator. The generator reads no result
 * values and keeps advancing until the requested number of unique valid cells
 * has been frozen.
 */
export function buildBroadSearchDenominator(count = 2048): Stage11TrialIdentity[] {
  if (!Number.isInteger(count) || count < 1 || count > 2048) throw new Error(`STAGE11_SEARCH_BUDGET_INVALID: ${count}`);
  const trials: Stage11TrialIdentity[] = [];
  const seen = new Set<string>();
  for (let index = 1; trials.length < count; index += 1) {
    if (index > 1_000_000) throw new Error('STAGE11_SEARCH_DENOMINATOR_EXHAUSTED');
    const unit = PRIMES.map((prime) => halton(index, prime));
    const arm = (['R0', 'R1', 'R2'] as const)[(index - 1) % 3]!;
    const perNameTargetWeight = quantized(unit[2]!, 0.03, 0.1, 0.01);
    const maximumFeasibleNames = Math.min(30, Math.floor((1 + 1e-9) / perNameTargetWeight));
    const maxSelectedCount = Math.min(maximumFeasibleNames, 10 + Math.floor(unit[3]! * (maximumFeasibleNames - 9)));
    const parameters: Stage11Parameters = {
      arm,
      ttmDividendYieldPct: quantized(unit[0]!, 1.5, 6, 0.25),
      average3yDividendYieldPct: quantized(unit[1]!, 1, 5, 0.25),
      perNameTargetWeight,
      maxSelectedCount,
      maxIndustryTargetWeight: Math.max(perNameTargetWeight, quantized(unit[4]!, 0.15, 0.4, 0.01)),
      coreWeight: arm === 'R2' ? quantized(unit[5]!, 0.5, 1, 0.05) : 1,
      satelliteBuyThreshold: arm === 'R2' ? quantized(unit[6]!, 0, 0.2, 0.025) : 0.05,
      satelliteSellThreshold: arm === 'R2' ? quantized(halton(index, 19), 0.45, 0.75, 0.025) : 0.55,
    };
    assertStage11Parameters(parameters);
    const identity = stage11ParameterIdentity(parameters);
    if (seen.has(identity)) continue;
    seen.add(identity);
    trials.push({ ordinal: trials.length + 1, identity, parameters });
  }
  return trials;
}

