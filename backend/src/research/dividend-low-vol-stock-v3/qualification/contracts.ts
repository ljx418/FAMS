export const STAGE17A_CONTRACT_VERSION = 'dlv3.stage17a-independent-qualification.v1' as const;
export const STAGE17A_WINDOW = Object.freeze({ from: '2010-01-01', to: '2017-12-31' });

export const STAGE17A_INPUT_IDENTITIES = Object.freeze({
  gate16AcceptanceSha256: 'fd5b5e107ffe8c18661bfd7cba0bc0c42afaf5753df55e320eae0ee015dc89cd',
  stage16ContractSha256: '516d0a2602dc01039b101791cc177f1e7f9e0f1d10f3c51ee58a84ff0f3ffd7c',
  stage17aContractSha256: '5dadb6119577df331aedb08c2263d8e5af7f909114ab55b2f60ba64b17e381d6',
  x2TargetSha256: 'f2d7c888c617411d493fe4cd35c19f74f69f9e3317d740c9e6d1ded3fecee989',
  authorizationReceiptSha256: '0e3d98d83684cc14c2f3f33468c994883c052d397e27cdedff84f5c1aeaa3d1c',
});

export const STAGE17A_TERMINALS = Object.freeze([
  'STAGE17A_QUALIFICATION_CANDIDATE_AWAITING_CODEX',
  'STAGE17A_REJECTED_ECONOMIC_AWAITING_HUMAN',
  'STAGE17A_BLOCKED_DATA',
  'STAGE17A_FAILED_CORRECTNESS',
  'STAGE17A_CANCELLED',
] as const);
export type Stage17aTerminal = typeof STAGE17A_TERMINALS[number];

export const STAGE17A_ERROR_CODES = Object.freeze([
  'STAGE17A_INPUT_IDENTITY_MISMATCH',
  'STAGE17A_AUTHORIZATION_MISMATCH',
  'STAGE17A_WINDOW_VIOLATION',
  'STAGE17A_HOLDOUT_READ_FORBIDDEN',
  'STAGE17A_DUPLICATE_CANDIDATE',
  'STAGE17A_INVALID_CANDIDATE',
  'STAGE17A_DENOMINATOR_MISMATCH',
  'STAGE17A_PIT_VIOLATION',
  'STAGE17A_EXACT_SET_MISMATCH',
  'STAGE17A_BLOCKED_DATA',
  'STAGE17A_OWNER_CONFLICT',
] as const);
export type Stage17aErrorCode = typeof STAGE17A_ERROR_CODES[number];

export class Stage17aError extends Error {
  readonly code: Stage17aErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: Stage17aErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage17aError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export function assertStage17aDate(date: string): void {
  if (date >= '2025-10-01' && date <= '2026-09-30') {
    throw new Stage17aError('STAGE17A_HOLDOUT_READ_FORBIDDEN', `forbidden exposed window date ${date}`);
  }
  if (date < STAGE17A_WINDOW.from || date > STAGE17A_WINDOW.to) {
    throw new Stage17aError('STAGE17A_WINDOW_VIOLATION', `date ${date} is outside Stage 17A`);
  }
}

