/**
 * G1 unified read-only research workspace — read-model contracts.
 *
 * Contract: fams.g1.readonly-workspace.v1.1 (stageId FIP-G1-READONLY-WORKSPACE).
 * This module is pure type/constant surface: no I/O, no database, no research engine.
 * It must stay loadable in an isolated process without Prisma or the main application.
 */

export const RESEARCH_HISTORY_CONTRACT_VERSION = 'fams.g1.readonly-workspace.v1.1';
export const RESEARCH_HISTORY_SCHEMA_VERSION = 'fams.g1.research-history.v1';
/**
 * Bumped whenever the projection changes in a way that makes a previously cached response
 * wrong. It is part of every cache key so an older cached payload can never be served
 * under the new projection.
 */
export const RESEARCH_HISTORY_PARSE_VERSION = 'fams.g1.research-history.parse.v2';
export const RESEARCH_HISTORY_STAGE_ID = 'FIP-G1-READONLY-WORKSPACE';

/** The single scope a principal must hold to read historical research material. */
export const RESEARCH_HISTORY_READ_SCOPE = 'research-history:read';

/** The five canonical strategy keys defined by the FAMS platform PRD (section 3). */
export const RESEARCH_HISTORY_STRATEGY_KEYS = [
  'permanent_portfolio',
  'qqq_us_index_research',
  'industry_etf_rotation_cn',
  'equity_leader_policy_cycle_cn',
  'dividend_low_vol_cn',
] as const;

export type ResearchHistoryStrategyKey = typeof RESEARCH_HISTORY_STRATEGY_KEYS[number];

/** Account workbench attribution is a product positioning statement, never a live holding claim. */
export type ResearchHistoryAccountWorkbench = 'alipay' | 'tonghuashun' | 'hk_us';

export type ResearchHistoryResearchStatus =
  | 'accepted_historical_read_only'
  | 'accepted_report_only'
  | 'handoff_not_started'
  | 'not_admitted';

export type ResearchHistoryAvailability = 'available' | 'not_available';

/**
 * Why a strategy entry is not fully available. A damaged display input is `invalid_integrity`
 * and is distinct from a missing one (`not_available`) and from a partial report.
 */
export type ResearchHistoryAvailabilityStatus = 'available' | 'not_available' | 'invalid_integrity' | 'partial';

export type ResearchHistoryEvidenceRole =
  | 'accepted_history_dto'
  | 'accepted_acceptance_receipt'
  | 'accepted_report'
  | 'handoff_report'
  | 'admission_decision';

export type ResearchHistoryErrorCode =
  | 'SCOPE_REQUIRED'
  | 'PRINCIPAL_REQUIRED'
  | 'UNKNOWN_STRATEGY'
  | 'UNKNOWN_VERSION'
  | 'UNKNOWN_SCENARIO'
  | 'UNKNOWN_EVIDENCE'
  | 'EVIDENCE_NOT_ADMITTED'
  | 'INVALID_DATE_RANGE'
  | 'INVALID_QUERY_PARAMETER'
  | 'INPUT_MANIFEST_MISMATCH'
  | 'INPUT_INTEGRITY_INVALID'
  | 'INPUT_NOT_AVAILABLE'
  | 'INPUT_TOO_LARGE'
  | 'PATH_REJECTED'
  | 'METHOD_NOT_ALLOWED'
  | 'NOT_FOUND'
  | 'REQUEST_ABORTED'
  | 'HISTORY_UNAVAILABLE';

export class ResearchHistoryError extends Error {
  constructor(
    public readonly code: ResearchHistoryErrorCode,
    public readonly status: number,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'ResearchHistoryError';
  }
}

/** Authenticated caller identity. Produced by the host application, never from user input. */
export type ResearchHistoryPrincipal = {
  principalId: string;
  subjectKey: string;
  scopes: readonly string[];
};

export type ResearchHistoryContext = {
  principal: ResearchHistoryPrincipal;
  requestId?: string;
};

export type ResearchHistoryExecutionBoundary = {
  manualPlanningAllowed: false;
  executionEligible: false;
  formalTradingUnlocked: false;
  autoTradeUnlocked: false;
  canCreateOrder: false;
  orderCreateAllowed: false;
};

export const RESEARCH_HISTORY_EXECUTION_BOUNDARY: ResearchHistoryExecutionBoundary = Object.freeze({
  manualPlanningAllowed: false,
  executionEligible: false,
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
});

/** One numeric metric lifted verbatim from the accepted source DTO. */
export type ResearchHistoryMetric = {
  key: string;
  /** Display label; the original source field name is preserved in `sourceKey`. */
  label: string;
  /** Unit as defined by the original field name / accepted report. Never rescaled. */
  unit: string;
  value: number | string | null;
  /** Raw source key, so a reviewer can trace the number back to the accepted DTO. */
  sourceKey: string;
  /** True when the original source field explicitly carries this unit. */
  unitSource: 'field_name' | 'none_declared';
};

export type ResearchHistoryCurvePoint = {
  date: string;
  /** Field name of the primary plotted series as stored by the accepted source. */
  valueKey: string;
  value: number;
  drawdown: number | null;
  /** Extra original fields kept verbatim for traceability. */
  extra: Record<string, number>;
};

export type ResearchHistoryScenario = {
  scenarioId: string;
  scenarioLabel: string;
  sourceStatus: string;
  metrics: ResearchHistoryMetric[];
  validationMetrics: ResearchHistoryMetric[];
  curvePointCount: number;
  /** Points inside the requested observation window. Equals curvePointCount for the full range. */
  curvePointCountInWindow: number;
  curveFirstDate: string | null;
  curveLastDate: string | null;
  curveValueKey: string;
  curveExtraKeys: string[];
  blockedReasons: string[];
  warnings: string[];
  /** Full, unfiltered curve; the observation window is applied by the caller. */
  storedCurve: ResearchHistoryCurvePoint[];
};

export type ResearchHistoryVersion = {
  versionId: string;
  strategyKey: ResearchHistoryStrategyKey;
  displayName: string;
  /** Original accepted source identity; null when the accepted run identity was never verified. */
  runId: string | null;
  releaseId: string | null;
  /** sha256 of the admitted display input that backs this version. */
  sourceDigest: string;
  /** sha256 of the original accepted source artifact, when the accepted DTO records one. */
  upstreamSourceSha256: string | null;
  /**
   * Digest of the admitted display inputs this version depends on. It is part of every cache
   * key, so a cached payload can never be served for a different dependency set.
   */
  dependencyDigest: string;
  evidenceRole: ResearchHistoryEvidenceRole;
  acceptanceState: string | null;
  /** Always false in this stage: historical reading never confers execution rights. */
  executionEligible: false;
  asOf: string | null;
  period: { start: string; end: string } | null;
  sourcePeriod: { start: string; end: string } | null;
  requestedPeriod: { start: string; end: string } | null;
  limitations: string[];
  blockers: string[];
  scenarios: ResearchHistoryScenario[];
  availability: ResearchHistoryAvailability;
  availabilityReason: string | null;
  metrics: ResearchHistoryMetric[];
  provenance: Record<string, unknown>;
  /** Extra facts that the accepted source states as facts (audit status, caveats, components...). */
  facts: Record<string, unknown>;
};

export type ResearchHistoryEvidenceRef = {
  evidenceId: string;
  title: string;
  kind: 'markdown' | 'json' | 'text';
  /** Byte length of the admitted file; null when the file is not admitted in this package. */
  bytes: number | null;
  /** sha256 of the admitted file; null when the file is not admitted in this package. */
  sha256: string | null;
  /** Path inside the admitted input root; never exposed as an absolute filesystem path. */
  sourceName: string;
  admitted: boolean;
  admissionNote: string | null;
};

export type ResearchHistoryObservation = {
  requestedStart: string | null;
  requestedEnd: string | null;
  sourceStart: string | null;
  sourceEnd: string | null;
  status: 'full_range' | 'in_range' | 'empty_interval' | 'out_of_range' | 'not_applicable';
  pointCount: number;
  firstDate: string | null;
  lastDate: string | null;
  notice: string;
};

export type ResearchHistoryCatalogEntry = {
  strategyKey: ResearchHistoryStrategyKey;
  productName: string;
  accountWorkbench: ResearchHistoryAccountWorkbench;
  accountAttribution: string;
  researchStatus: ResearchHistoryResearchStatus;
  /** Whether the strategy has approved material at all (report, admission decision or series). */
  availability: ResearchHistoryAvailability;
  availabilityStatus: ResearchHistoryAvailabilityStatus;
  availabilityReason: string | null;
  /** Whether an approved point series exists for this strategy. */
  seriesAvailability: ResearchHistoryAvailability;
  /** Always false: this workspace never confers execution rights. */
  executionEligible: false;
  latestVersionId: string | null;
  versionCount: number;
  limitationCount: number;
  limitations: string[];
  evidenceCount: number;
  /** Strategy-level blockers, e.g. no admitted daily series. */
  blockers: string[];
  /** Path the user can open directly in the workspace. */
  workspacePath: string;
};

export type ResearchHistoryCatalog = {
  schemaVersion: string;
  contractVersion: string;
  stageId: string;
  generatedAt: string;
  consumptionMode: 'read_only';
  strategies: ResearchHistoryCatalogEntry[];
  inputs: {
    root: string;
    manifestCrossCheck: 'matched' | 'mismatch' | 'unavailable';
    manifestNote: string;
    files: { name: string; bytes: number; sha256: string }[];
  };
  boundary: ResearchHistoryExecutionBoundary;
  notices: string[];
};

export type ResearchHistoryDetail = {
  schemaVersion: string;
  contractVersion: string;
  stageId: string;
  generatedAt: string;
  consumptionMode: 'read_only';
  strategyKey: ResearchHistoryStrategyKey;
  productName: string;
  accountWorkbench: ResearchHistoryAccountWorkbench;
  accountAttribution: string;
  researchStatus: ResearchHistoryResearchStatus;
  availability: ResearchHistoryAvailability;
  availabilityStatus: ResearchHistoryAvailabilityStatus;
  availabilityReason: string | null;
  seriesAvailability: ResearchHistoryAvailability;
  executionEligible: false;
  versions: ResearchHistoryVersion[];
  selectedVersionId: string | null;
  scenarios: ResearchHistoryScenario[];
  selectedScenarioId: string | null;
  observation: ResearchHistoryObservation;
  evidence: ResearchHistoryEvidenceRef[];
  limitations: string[];
  blockers: string[];
  boundary: ResearchHistoryExecutionBoundary;
  notices: string[];
};

export type ResearchHistorySanitizationCounters = {
  scriptBlocks: number;
  styleBlocks: number;
  frames: number;
  eventHandlers: number;
  externalReferences: number;
  javascriptUrls: number;
};

export type ResearchHistoryEvidencePayload = {
  schemaVersion: string;
  contractVersion: string;
  strategyKey: ResearchHistoryStrategyKey;
  evidenceId: string;
  title: string;
  kind: 'markdown' | 'json' | 'text';
  mediaType: string;
  sha256: string;
  bytes: number;
  /** Controlled, script-free rendering model for markdown evidence. */
  document: ResearchHistoryDocument | null;
  /** Raw text payload for json/text evidence. */
  text: string | null;
  sanitized: boolean;
  sanitizationNote: string | null;
  /** What the inert-text conversion removed from a legacy HTML artifact. */
  sanitizationRemoved: ResearchHistorySanitizationCounters | null;
  downloadedAs: 'inline' | 'attachment';
};

/** A deliberately small, script-free markdown model. The UI renders it with React elements only. */
export type ResearchHistoryDocument = {
  kind: 'doc';
  blocks: ResearchHistoryDocumentBlock[];
};

export type ResearchHistoryDocumentBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; language: string | null; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'rule' };

export function isResearchHistoryStrategyKey(value: unknown): value is ResearchHistoryStrategyKey {
  return typeof value === 'string'
    && (RESEARCH_HISTORY_STRATEGY_KEYS as readonly string[]).includes(value);
}
