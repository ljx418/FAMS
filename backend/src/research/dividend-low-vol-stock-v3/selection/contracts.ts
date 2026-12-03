/**
 * DLV3-201 — the Gate 4 selection contracts.
 *
 * These are the machine-readable shapes the whole stage agrees on: the closed
 * terminal classification, the closed reason-code registry, the frozen
 * allocation constants and the versioned protocol identity.
 *
 * Nothing here reads the clock, the database or the network. The classification
 * is a CLOSED SET: every expected identity ends in exactly one terminal state,
 * and every rejection keeps ALL applicable reasons, not just the first one.
 */

export const SELECTION_PROTOCOL_VERSION = 'dividend_low_vol_stock_v3.selection.v1';
export const SELECTION_ADDENDUM_VERSION = 'dividend_low_vol_stock_v3.selection_addendum.v1';

/**
 * The frozen allocation constants.
 *
 * They come from the frozen protocol and the selection contract
 * clarification. They are NOT tunable and they are NOT derived from data.
 */
export const ALLOCATION = Object.freeze({
  /** maximum number of selected names per decision date */
  maxSelectedCount: 20,
  /** target weight of every accepted name */
  perNameTargetWeight: 0.05,
  /** maximum target weight of one historical level-1 industry */
  maxIndustryTargetWeight: 0.25,
  /** the residual weight is cash; it is never redistributed */
  cashWeightTolerence: 1e-9,
});

/** The closed terminal classification. Exactly one state per expected identity. */
export const TERMINAL_STATES = Object.freeze([
  'data_insufficient',
  'rule_failed',
  'eligible_selected',
  'eligible_not_selected_industry_cap',
  'eligible_not_selected_capacity',
] as const);

export type TerminalState = (typeof TERMINAL_STATES)[number];

export function isTerminalState(value: string): value is TerminalState {
  return (TERMINAL_STATES as readonly string[]).includes(value);
}

/**
 * The selection-level reason codes (the allocation and stage reasons).
 *
 * The per-field reasons are the PRODUCTION evaluator's own reason codes; they
 * are carried through verbatim and are validated against the production
 * registry, not re-declared here.
 */
export const SELECTION_REASON_CODES = Object.freeze([
  'ALLOCATED_SELECTED',
  'ALLOCATED_INDUSTRY_CAP',
  'ALLOCATED_CAPACITY_LIMIT',
  'NO_ELIGIBLE_CANDIDATE',
] as const);

export type SelectionReasonCode = (typeof SELECTION_REASON_CODES)[number];

/**
 * A rejection reason: the field that produced it and the production reason
 * code that field emitted. ALL applicable reasons are kept.
 */
export interface RejectionReason {
  /** the frozen field id, e.g. `E08` */
  fieldId: string;
  /** the production evaluator's reason code for that field */
  reasonCode: string;
  /** the field's evidence state at the decision instant */
  evidenceState: string;
  /** the field's eligibility verdict */
  eligibility: string;
}

/** The classification of one expected identity. */
export interface SelectionClassification {
  decisionAt: string;
  symbol: string;
  terminalState: TerminalState;
  /** every applicable rejection reason, in field order */
  reasons: RejectionReason[];
  /** the allocation-level reason (present for the three eligible states) */
  selectionReason: SelectionReasonCode | null;
}

/** The upstream binding. Gate 4 may only run against exactly these bytes. */
export interface UpstreamBinding {
  runId: string;
  datasetHash: string;
  normalizedDatasetHash: string;
  payloadHash: string;
  protocolHash: string;
  canonicalizationVersion: string;
  candidateDirectory: string;
}

export interface UpstreamBindingCheck {
  ok: boolean;
  expected: UpstreamBinding;
  observed: Partial<UpstreamBinding>;
  mismatches: string[];
}

/** One name's scoring inputs, all PIT-visible at the decision instant. */
export interface SelectionScoreInput {
  symbol: string;
  decisionAt: string;
  /** the historical level-1 industry NAME effective at the decision instant */
  industry: string | null;
  /** the historical level-1 industry CODE effective at the decision instant */
  industryCode: string | null;
  /** E08 verified value (authoritative leader score) */
  leaderScore: number | undefined;
  /** E16 verified value (authoritative low-vol score) */
  lowVolScore: number | undefined;
  /** E17 verified value (authoritative evidence-quality score) */
  evidenceQualityScore: number | undefined;
  /** E11 verified payout ratio, in percent */
  payoutRatio: number | undefined;
  /** E13 verified operating cash flow / net profit */
  operatingCashFlowToNetProfit: number | undefined;
  /** E10 verified PIT market capitalisation, in CNY */
  totalMarketCap: number | undefined;
  /** E09 verified average 60-day turnover, in CNY */
  avgTurnoverAmount60: number | undefined;
  /** the raw close at the decision instant */
  price: number | undefined;
  /** trailing twelve-month cash dividend per share, PIT visible */
  ttmDividendPerShare: number | undefined;
  /** every cash dividend record visible at the decision instant, by year */
  dividendRecords: Array<{ year: number; dividendPerShare: number }>;
  /**
   * the canonical scoring history: the Gate 3 signal/total-return path,
   * anchored at the raw close. It is NEVER the raw close series.
   */
  history: Array<{ date: string; close: number | undefined; amount: number | undefined }>;
  /** the basis tag of the scoring history */
  signalHistoryBasis: string | null;
  /** the provenance digest of the signal window */
  signalHistoryDigest: string | null;
  /** where the signal series was read from */
  signalHistorySource: string | null;
  /** the sha256 of the sealed source file of the signal series */
  signalHistorySourceSha256: string | null;
  /** the typed applicability of every score input */
  applicability: Record<string, string>;
  /** daily state at the decision instant */
  isST: boolean;
  isSuspended: boolean;
  isDelisted: boolean;
  /** listing age in days at the decision instant */
  listingAgeDays: number | undefined;
  /** the symbols of the PIT evidence that fed this input */
  evidenceRefs: string[];
  /** the latest availableAt of every fact that fed this input */
  availableAtMax: string | null;
}

export interface SelectionScoreVector {
  evidenceAdjustedScore: number;
  evidenceAdjustedScoreV3Pit: number;
  dividendScore: number;
  leaderScore: number;
  dividendQualityScore: number;
  lowVolScore: number;
  valuationScore: number;
  timingScore: number;
  riskScore: number;
  financialRiskScore: number;
  evidenceQualityScore: number;
  totalResearchScore: number;
  /** the metrics the score was computed from */
  metrics: Record<string, number | undefined>;
  /** every score INPUT, so the verifier compares the inputs and not only the score */
  inputs: {
    industry: string | null;
    industryCode: string | null;
    leaderScore: number | undefined;
    lowVolScore: number | undefined;
    evidenceQualityScore: number | undefined;
    payoutRatio: number | undefined;
    operatingCashFlowToNetProfit: number | undefined;
    totalMarketCap: number | undefined;
    avgTurnoverAmount60: number | undefined;
    price: number | undefined;
    ttmDividendPerShare: number | undefined;
    dividendRecords: Array<{ year: number; dividendPerShare: number }>;
    history: Array<{ date: string; close: number }>;
    signalHistoryBasis: string | null;
    signalHistoryDigest: string | null;
    signalHistorySource: string | null;
    signalHistorySourceSha256: string | null;
    applicability: Record<string, string>;
    isST: boolean;
    isSuspended: boolean;
    isDelisted: boolean;
    listingAgeDays: number | undefined;
    evidenceRefs: string[];
    availableAtMax: string | null;
  };
}

/** One ranked eligible name. */
export interface RankedCandidate {
  rank: number;
  symbol: string;
  decisionAt: string;
  industryCode: string | null;
  industry: string | null;
  score: number;
}

/** One allocation outcome. */
export interface AllocationRow {
  decisionAt: string;
  symbol: string;
  rank: number | null;
  targetWeight: number;
  industryCode: string | null;
  industryTargetWeightAfter: number;
  selected: boolean;
  terminalState: TerminalState;
  selectionReason: SelectionReasonCode | null;
}

/** One monthly (per decision date) snapshot. */
export interface MonthlySnapshot {
  decisionAt: string;
  expectedIdentityCount: number;
  eligibleCount: number;
  selectedCount: number;
  selectedSymbols: string[];
  cashWeight: number;
  selectedTargetWeightSum: number;
  industryWeights: Record<string, number>;
  classificationCounts: Record<TerminalState, number>;
  allocations: AllocationRow[];
  candidates: RankedCandidate[];
  scores: Array<{ symbol: string; score: number; scoreVector: SelectionScoreVector }>;
  actualWeightStatus: 'not_applicable_before_ledger';
}

/** The publication protocol identity: base protocol + selection addendum. */
export interface SelectionProtocolAddendum {
  schemaVersion: string;
  selectionProtocolVersion: string;
  baseProtocolVersion: string;
  baseProtocolHash: string;
  /** every selection input: its source, unit, missing semantics, time bound */
  inputContract: Array<{
    field: string;
    source: string;
    unit: string;
    missingSemantics: 'omitted_and_weight_renormalized' | 'not_applicable';
    timeConstraint: string;
    sourceSha256: string | null;
  }>;
  allocation: typeof ALLOCATION;
  ranking: { order: string[]; tieBreaker: string; scorePrecision: number };
  terminalStates: readonly string[];
  note: string;
}

export interface SelectionProtocolIdentity {
  schemaVersion: string;
  selectionProtocolVersion: string;
  baseProtocolHash: string;
  addendumHash: string;
  /** the COMBINED protocol hash that Gate 4 binds to */
  combinedProtocolHash: string;
  compositionAlgorithm: string;
}
