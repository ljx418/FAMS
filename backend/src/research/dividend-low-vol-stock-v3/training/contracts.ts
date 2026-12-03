import { createHash } from 'node:crypto';

import { canonicalJson } from '../studies/contracts.js';

export const STAGE11_CONTRACT_VERSION = 'dlv3.stage11-training-research.v1' as const;
export const STAGE11_WINDOWS = Object.freeze({
  training: Object.freeze({ from: '2021-10-08', to: '2023-09-28' }),
  lockedValidation: Object.freeze({ from: '2023-10-09', to: '2024-09-30' }),
  exposedDiagnostic: Object.freeze({ from: '2025-10-01', to: '2026-09-30' }),
});

export interface Stage11Parameters {
  arm: 'R0' | 'R1' | 'R2';
  ttmDividendYieldPct: number;
  average3yDividendYieldPct: number;
  perNameTargetWeight: number;
  maxSelectedCount: number;
  maxIndustryTargetWeight: number;
  coreWeight: number;
  satelliteBuyThreshold: number;
  satelliteSellThreshold: number;
}

export function stage11ParameterIdentity(parameters: Stage11Parameters): string {
  return createHash('sha256').update(canonicalJson(parameters)).digest('hex');
}

export function assertStage11Parameters(parameters: Stage11Parameters): void {
  const within = (value: number, low: number, high: number): boolean => Number.isFinite(value) && value >= low && value <= high;
  if (!['R0', 'R1', 'R2'].includes(parameters.arm)
    || !within(parameters.ttmDividendYieldPct, 1.5, 6)
    || !within(parameters.average3yDividendYieldPct, 1, 5)
    || !within(parameters.perNameTargetWeight, 0.03, 0.1)
    || !Number.isInteger(parameters.maxSelectedCount) || parameters.maxSelectedCount < 10 || parameters.maxSelectedCount > 30
    || !within(parameters.maxIndustryTargetWeight, 0.15, 0.4)
    || !within(parameters.coreWeight, 0.5, 1)
    || !within(parameters.satelliteBuyThreshold, 0, 0.2)
    || !within(parameters.satelliteSellThreshold, 0.45, 0.75)
    || parameters.satelliteBuyThreshold >= parameters.satelliteSellThreshold
    || parameters.maxSelectedCount * parameters.perNameTargetWeight > 1 + 1e-9) {
    throw new Error(`STAGE11_PARAMETER_OUT_OF_RANGE: ${canonicalJson(parameters)}`);
  }
  if (parameters.arm !== 'R2' && (parameters.coreWeight !== 1 || parameters.satelliteBuyThreshold !== 0.05 || parameters.satelliteSellThreshold !== 0.55)) {
    throw new Error(`STAGE11_PARAMETER_NOT_APPLICABLE: ${parameters.arm}`);
  }
}
