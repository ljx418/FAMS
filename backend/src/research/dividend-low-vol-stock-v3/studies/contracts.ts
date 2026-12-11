export const STAGE7B_CONTRACT_VERSION = 'dlv3.stage7b-study.v1' as const;
export const STAGE7B_WINDOW = Object.freeze({ from: '2021-10-01', to: '2024-09-30' });
export const STAGE7B_RISK_FREE_POLICY = 'zero_risk_free_research_convention.v1' as const;
export const STAGE7B_BOOTSTRAP = Object.freeze({
  algorithm: 'xoshiro256**' as const,
  seed: 20261026,
  blockLength: 20,
  replicates: 5000,
  minimumValidReplicates: 4950,
  lowerPercentile: 0.025,
  upperPercentile: 0.975,
});

export const STUDY_ARMS = Object.freeze(['R0', 'R1', 'R2'] as const);
export type StudyArm = typeof STUDY_ARMS[number];

export const STUDY_TERMINALS = Object.freeze([
  'DLV3_STAGE7_GATE7_CANDIDATE_AWAITING_CODEX',
  'DLV3_STAGE7_PARTIAL_CANDIDATE_AWAITING_CODEX',
  'DLV3_STAGE7_BLOCKED_DATA',
  'DLV3_STAGE7_BLOCKED_RESOURCES',
  'DLV3_STAGE7_BLOCKED_CONTRACT',
  'DLV3_STAGE7_FAILED_CORRECTNESS',
  'DLV3_STAGE7_CANCELLED',
  'DLV3_STAGE7_HOLDOUT_READ_FORBIDDEN',
] as const);
export type StudyTerminal = typeof STUDY_TERMINALS[number];

export const STUDY_ERROR_CODES = Object.freeze([
  'STAGE7B_INPUT_IDENTITY_MISMATCH',
  'STAGE7B_VALUE_OPEN_FORBIDDEN',
  'STAGE7B_HOLDOUT_READ_FORBIDDEN',
  'STAGE7B_OPEN_TRACE_VIOLATION',
  'STAGE7B_DENOMINATOR_MISMATCH',
  'STAGE7B_APPLICABILITY_MISMATCH',
  'STAGE7B_PAIRING_MISMATCH',
  'STAGE7B_RELEASE_IMMUTABLE',
  'STAGE7B_TRANSITION_CONFLICT',
  'STAGE7B_IDEMPOTENCY_CONFLICT',
  'STAGE7B_ARTIFACT_PATH_FORBIDDEN',
  'STAGE7B_MANIFEST_MISMATCH',
  'STAGE7B_BLOCKED_DATA',
  'STAGE7B_BLOCKED_RESOURCES',
  'STAGE7B_BLOCKED_CONTRACT',
  'STAGE7B_USER_SCOPE_REQUIRED',
  'STAGE7B_STUDY_NOT_FOUND',
  'STAGE7B_STATISTIC_NOT_COMPUTABLE',
] as const);
export type StudyErrorCode = typeof STUDY_ERROR_CODES[number];

export class Stage7bError extends Error {
  readonly code: StudyErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: StudyErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7bError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export interface StudyOpenTraceEntry {
  path: string;
  sha256: string;
  minDate: string;
  maxDate: string;
  purpose: string;
}

export interface NullableStatistic {
  value: number | null;
  reason: string | null;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

