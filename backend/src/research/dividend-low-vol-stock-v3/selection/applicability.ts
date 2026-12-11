/**
 * G4-R1-02 — the TYPED applicability of every score input.
 *
 * The production evaluator reports three things per field: the evidence state,
 * the eligibility and the reason code. A field can be VERIFIED and still NOT
 * APPLICABLE: a financial-sector `OCF_TO_NET_INCOME_FINANCIAL_EXEMPT` carries a
 * numeric ratio that the rule deliberately does not apply to. Mapping every
 * verified numeric value into the score therefore leaked a number into a
 * component the contract says must use the financial neutral fallback.
 *
 * This module makes the applicability explicit and typed, and it is the ONLY
 * place that decides whether a numeric value may reach the score.
 */

import type { FieldEvaluation } from '../data/l1-field-evaluation.js';

export type ScoreApplicability = 'applicable' | 'not_applicable' | 'unresolved';

/** The score inputs whose applicability is decided by the field verdicts. */
export const SCORE_INPUT_FIELDS = [
  'leaderScore',
  'lowVolScore',
  'evidenceQualityScore',
  'payoutRatio',
  'operatingCashFlowToNetProfit',
  'totalMarketCap',
  'avgTurnoverAmount60',
  'signalHistory',
  'dividendRecords',
  'industry',
] as const;

export type ScoreInputField = (typeof SCORE_INPUT_FIELDS)[number];

export type ScoreApplicabilityMap = Record<ScoreInputField, ScoreApplicability>;

/** The reason codes that mean "the rule does not apply to this name". */
export const NOT_APPLICABLE_REASON_CODES: ReadonlySet<string> = new Set([
  'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT',
]);

export class ApplicabilityError extends Error {
  readonly code: 'E13_EXEMPT_VALUE_LEAKED' | 'SCORE_INPUT_APPLICABILITY_MISMATCH';
  constructor(code: ApplicabilityError['code'], message: string) {
    super(`${code}: ${message}`);
    this.name = 'ApplicabilityError';
    this.code = code;
  }
}

/**
 * Resolve the applicability of every score input from the field verdicts.
 *
 * `unresolved` means the evidence could not be decided: the caller fails
 * closed (the name is `data_insufficient`), never "assume it passes".
 */
export function resolveApplicability(evaluations: readonly FieldEvaluation[]): ScoreApplicabilityMap {
  const byId = new Map(evaluations.map((e) => [e.identity.fieldId, e]));
  const state = (fieldId: string): 'verified' | 'not_verified' => {
    const e = byId.get(fieldId);
    return e && e.evidenceState === 'verified' ? 'verified' : 'not_verified';
  };
  const exemption = (fieldId: string): boolean => {
    const e = byId.get(fieldId);
    return !!e && NOT_APPLICABLE_REASON_CODES.has(e.reasonCode);
  };
  const notEvaluable = (fieldId: string): boolean => {
    const e = byId.get(fieldId);
    return !!e && e.eligibility === 'not_evaluable';
  };

  const map: ScoreApplicabilityMap = {
    leaderScore: state('E08') === 'verified' ? 'applicable' : 'unresolved',
    lowVolScore: state('E16') === 'verified' ? 'applicable' : 'unresolved',
    evidenceQualityScore: state('E17') === 'verified' ? 'applicable' : 'unresolved',
    payoutRatio: state('E11') === 'verified' ? (exemption('E11') ? 'not_applicable' : 'applicable') : 'unresolved',
    operatingCashFlowToNetProfit: state('E13') === 'verified' ? (exemption('E13') ? 'not_applicable' : 'applicable') : 'unresolved',
    totalMarketCap: state('E10') === 'verified' ? 'applicable' : 'unresolved',
    avgTurnoverAmount60: state('E09') === 'verified' ? 'applicable' : 'unresolved',
    signalHistory: 'applicable',
    dividendRecords: 'applicable',
    industry: state('E08') === 'verified' ? 'applicable' : 'unresolved',
  };
  // A field that is verified but NOT EVALUABLE can only be an exemption.
  for (const fieldId of ['E08', 'E11', 'E13'] as const) {
    if (notEvaluable(fieldId) && !exemption(fieldId)) {
      const key = fieldId === 'E08' ? 'leaderScore' : fieldId === 'E11' ? 'payoutRatio' : 'operatingCashFlowToNetProfit';
      map[key] = 'unresolved';
    }
  }
  return map;
}

/**
 * The PRODUCTION guard, applied to the CONSTRUCTED score input.
 *
 * A value whose applicability is not `applicable` may not carry a number into
 * the score. The check runs on the finished input, so it catches a leak no
 * matter where it was introduced — the mapping, a later merge or a hand-edited
 * record.
 */
export function assertScoreInputApplicability(
  input: Record<string, unknown>,
  applicability: ScoreApplicabilityMap,
): void {
  for (const field of SCORE_INPUT_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number') continue;
    if (applicability[field] === 'applicable') continue;
    if (field === 'operatingCashFlowToNetProfit' && applicability[field] === 'not_applicable') {
      throw new ApplicabilityError('E13_EXEMPT_VALUE_LEAKED',
        `the ${field} input is not applicable (financial-sector exemption) but the numeric value ${value} would reach the score`);
    }
    throw new ApplicabilityError('SCORE_INPUT_APPLICABILITY_MISMATCH',
      `the ${field} input is ${applicability[field]} but carries the numeric value ${value}`);
  }
}
