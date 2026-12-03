export const CONTRACT_VERSION = 'fip.p1.sealed-reader.v1.4-engineering-first';
export const STRATEGY_KEYS = ['permanent_portfolio', 'industry_etf_rotation_cn'] as const;
export type StrategyKey = typeof STRATEGY_KEYS[number];
export const CONCLUSIONS = ['insufficient', 'diagnostic', 'negative', 'independently_supported', 'operational_shadow'] as const;
export type Conclusion = typeof CONCLUSIONS[number];
export const LIMITS = { control: 65536, result: 1048576, file: 8388608, total: 67108864, files: 500, depth: 32 } as const;
export type ErrorCode = 'BLOCKED_INPUT_NOT_HANDED_OVER' | 'AUTHORIZATION_INVALID' | 'IDENTITY_MISMATCH'
  | 'CONTRACT_INVALID' | 'PARENT_IDENTITY_MISMATCH' | 'PATH_REJECTED' | 'LINK_REJECTED'
  | 'FILE_SET_INVALID' | 'INTEGRITY_INVALID' | 'INPUT_CHANGED' | 'OUTPUT_EXISTS' | 'IO_FAILURE';

export class ReleaseError extends Error {
  constructor(public readonly code: ErrorCode) { super(code); this.name = 'ReleaseError'; }
}
export function requireCondition(value: unknown, code: ErrorCode = 'CONTRACT_INVALID'): asserts value {
  if (!value) throw new ReleaseError(code);
}
export const permissionBoundary = () => ({
  manualPlanningAllowed: false as const,
  formalTradingUnlocked: false as const,
  autoTradeUnlocked: false as const,
  canCreateOrder: false as const,
  orderCreateAllowed: false as const,
});
export interface Identity {
  programId: string;
  strategyKey: StrategyKey;
  releaseId: string;
  runId: string;
}
export interface FileEntry {
  path: string;
  bytes: number;
  sha256: string;
  role: 'source_manifest' | 'acceptance_receipt' | 'result' | 'evidence';
}
export interface Manifest extends Identity {
  schemaVersion: 'fams.sealed-release.v1';
  sourceManifestSha256: string;
  acceptanceReceiptSha256: string;
  parentManifestSha256: string | null;
  files: FileEntry[];
}
export interface SealedResult extends Identity {
  schemaVersion: 'fams.sealed-result.v1';
  dataAsOf: string;
  researchConclusion: Conclusion;
  qualificationValidUntil: string | null;
  summary: string;
  limitations: string[];
  evidenceRefs: string[];
}
// This anchor is supplied by the trusted caller, never discovered inside a release.
export interface TrustedAnchor extends Identity {
  manifestSha256: string;
  sourceManifestSha256: string;
  acceptanceReceiptSha256: string;
  parentManifestSha256: string | null;
  authorizationSha256: string;
  expectedDtoSha256: string;
  consumerPrincipal: string;
  evaluationAt: string;
}
export interface ReadRequest {
  releaseRoot: string;
  authorizationPath: string;
  expectedDtoPath: string;
  anchor: TrustedAnchor;
}
export interface ReadDTO extends Identity {
  schemaVersion: 'fams.p1.read-result.v1';
  manifestSha256: string;
  sourceManifestSha256: string;
  acceptanceReceiptSha256: string;
  dataAsOf: string;
  researchConclusion: Conclusion;
  qualificationValidUntil: string | null;
  qualificationEvaluatedAt: string;
  summary: string;
  limitations: string[];
  evidenceRefs: string[];
  consumptionMode: 'read_only';
  manualPlanningAllowed: false;
  formalTradingUnlocked: false;
  autoTradeUnlocked: false;
  canCreateOrder: false;
  orderCreateAllowed: false;
  blockers: string[];
}
