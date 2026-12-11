import type { TargetSnapshot } from '../tail-risk/contracts.js';

export const STAGE14_ARMS = ['U0', 'U1', 'U2', 'U3'] as const;
export type Stage14Arm = (typeof STAGE14_ARMS)[number];
export type TechnicalState = 'GREEN' | 'AMBER' | 'RED';
export type BreakerState =
  | 'evaluable_triggered'
  | 'evaluable_clear'
  | 'missing'
  | 'not_applicable_financial'
  | 'not_available_in_historical_corpus';

export type BreakerEvidence = {
  decisionDate: string;
  targetDate: string;
  symbol: string;
  breakerId: 1 | 2 | 3 | 4;
  state: BreakerState;
  values: Record<string, number | string | null>;
  lineage: string[];
  availableAtMax: string | null;
  reason: string;
};

export type BreakerEvaluation = {
  evidence: BreakerEvidence[];
  targets: TargetSnapshot[];
  coverage: { breaker1: number; breaker2: number; breaker3: number; denominator1: number; denominator23: number };
  triggeredCount: number;
  missingFailClosedCount: number;
};

export type TechnicalStateRow = {
  date: string;
  desired: TechnicalState;
  applied: TechnicalState;
  multiplier: number;
  trendOK: boolean | null;
  volOK: boolean | null;
  recoveryCounter: number;
  transition: string | null;
  reason: string;
};

export type AdaptiveTargets = {
  arm: Stage14Arm;
  targets: TargetSnapshot[];
  primaryReasons: Array<{ date: string; symbol: string; primaryReason: string; secondaryReasons: string[] }>;
};

