/**
 * LEADER-RESULTS-READMODEL-API-20261114 — the frozen shared protocol of the sealed read model.
 *
 * This module is a strict TypeScript mirror of
 * `docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1018_RESULTS_PRODUCT_SHARED_SCHEMA.json`
 * (48 definitions, draft-07) and of the wire rules in 1017 section 9.
 *
 * It has NO runtime import: the UI owner consumes it with `import type` only, so no runtime
 * module chain, no database, no engine and no provider is pulled into the browser bundle.
 * The backend owns the runtime behaviour; this file owns the protocol.
 *
 * Every numeric field is either a safe integer, an exact canonical rational string or null.
 * A null value means "no evidence" and must never be replaced by zero.
 */

/** The schema identity of every disk and wire artifact of this program. */
export const RESULTS_PRODUCT_SCHEMA_VERSION = 'leader.results-product.v1' as const;

/** The packet manifest identity. The manifest never hashes itself. */
export const RESULTS_PRODUCT_PACKET_SCHEMA_VERSION = 'leader.results-product.packet.v1' as const;

/** The program identity of this bounded context. */
export const RESULTS_PRODUCT_PROGRAM = 'equity-leader-grid' as const;

/** The relative route prefix of the read-only API. */
export const RESULTS_PRODUCT_API_PREFIX = '/api/v1/research/equity-leader' as const;

/** The maximum number of payload files of one packet. */
export const RESULTS_PRODUCT_MAX_PACKET_FILES = 64;

/** The maximum total payload bytes of one packet. */
export const RESULTS_PRODUCT_MAX_PACKET_BYTES = 64 * 1024 * 1024;

/** The maximum bytes of one packet payload file. */
export const RESULTS_PRODUCT_MAX_PAYLOAD_FILE_BYTES = 16 * 1024 * 1024;

/** The maximum bytes of one JSON response. */
export const RESULTS_PRODUCT_MAX_RESPONSE_BYTES = 1024 * 1024;

/** The explicit research entry route of the standalone research page. */
export const RESULTS_PRODUCT_RESEARCH_ENTRY_ROUTE = '/strategy-research/equity-grid';

/** The maximum bytes of one static build asset. */
export const RESULTS_PRODUCT_MAX_BUILD_ASSET_BYTES = 8 * 1024 * 1024;

/** The maximum number of files of one static build. */
export const RESULTS_PRODUCT_MAX_BUILD_FILES = 256;

/**
 * The registered derivation field registry of 1017 section 9 (M02).
 *
 * A derivation may only be declared for the fields of its own row, one derivation per field,
 * and never for a field that points at the derivation list itself.
 */
export const RESULTS_PRODUCT_DERIVATION_FIELDS: Readonly<Record<ResultsDerivationId, readonly string[]>> = Object.freeze({
  'accepted-nav-drawdown.v1': Object.freeze(['/drawdownPct']),
  'accepted-lot-mark-minus-basis.v1': Object.freeze(['/unrealizedGrossPnlFen']),
  'accepted-field-sum.v1': Object.freeze([
    '/sessionIndex',
    '/availableCashFen',
    '/ownedQty',
    '/ownedMarketValueFen',
    '/availableBuyReservationFen',
    '/economicQty',
    '/tradableQty',
    '/pendingListingQty',
    '/marketValueFen',
    '/basisFen',
    '/underwaterSessions',
    '/recoveryLagSessions',
  ]),
  'accepted-index-calendar.v1': Object.freeze([
    '/date',
    '/peakDate',
    '/firstUnderwaterDate',
    '/troughDate',
    '/recoveryDate',
    '/peakIsAnchor',
  ]),
});

/** The default page size of every collection endpoint. */
export const RESULTS_PRODUCT_DEFAULT_LIMIT = 50;

/** The maximum page size of every collection endpoint. */
export const RESULTS_PRODUCT_MAX_LIMIT = 200;

/** The unit of a metric, a point or an audit field. */
export type ResultsUnit =
  | 'FEN'
  | 'CNY'
  | 'COUNT'
  | 'PERCENT'
  | 'RATIO'
  | 'SHARES'
  | 'TEXT';

/** How a fact was classified. */
export type ResultsClassification = 'SOURCE_FACT' | 'DERIVED' | 'MODEL_ASSUMPTION' | 'UNKNOWN';

/** The read-model mode of one profile. */
export type ResultsMode =
  | 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC'
  | 'FIXED_UNIVERSE_STATELESS_SIGNAL'
  | 'FACT_RECOVERY_ONLY'
  | 'ENGINEERING_FIXTURE'
  | 'BLOCKED_REAL_REPLAY'
  | 'FIXED_UNIVERSE_REAL_DIAGNOSTIC';

/** The evidence status of one metric, curve point, holding or gap. */
export type ResultsStatus =
  | 'SEALED'
  | 'DERIVED_VISUALISATION'
  | 'UNKNOWN'
  | 'NOT_APPLICABLE'
  | 'BLOCKED';

/** The registered offline display derivations. No other id may appear. */
export type ResultsDerivationId =
  | 'accepted-nav-drawdown.v1'
  | 'accepted-lot-mark-minus-basis.v1'
  | 'accepted-field-sum.v1'
  | 'accepted-index-calendar.v1';

/** The registered derivation ids, in canonical order. */
export const RESULTS_PRODUCT_DERIVATION_IDS: readonly ResultsDerivationId[] = Object.freeze([
  'accepted-nav-drawdown.v1',
  'accepted-lot-mark-minus-basis.v1',
  'accepted-field-sum.v1',
  'accepted-index-calendar.v1',
] as const);

/** The kind of an audit row. */
export type ResultsRowKind =
  | 'orders'
  | 'attempts'
  | 'fills'
  | 'chains'
  | 'reservations'
  | 'actions'
  | 'events';

/** The sealed symbol spelling of one profile. Six digits, optionally with its sealed prefix. */
export type ResultsSymbol = string;

/** One exact value or an explicit absence of evidence. */
export type ResultsExact = number | string | null;

/** One metric with its unit, its status and its lineage. */
export interface ResultsMetric {
  key: string;
  label: string;
  value: ResultsExact;
  unit: ResultsUnit;
  status: ResultsStatus;
  classification: ResultsClassification;
  sourceRefs: string[];
  derivationId: ResultsDerivationId | null;
  note: string;
}

/** One explicit gap. */
export interface ResultsGap {
  id: string;
  axis: string;
  message: string;
  status: 'UNKNOWN' | 'BLOCKED' | 'NOT_APPLICABLE';
  count: number | null;
  denominator: number | null;
  sourceRefs: string[];
}

/** One resolvable evidence pointer into a pinned source file. */
export interface ResultsEvidence {
  id: string;
  sourceId: string;
  path: string;
  fileSha256: string;
  pointer: string;
  classification: ResultsClassification;
  observedAt: string | null;
  availableAt: string | null;
  role: string;
  note: string;
  format: 'JSON' | 'JSONL';
  recordIndex: number | null;
}

/** One pinned accepted source. */
export interface ResultsSource {
  sourceId: string;
  receiptPath: string;
  receiptSha256: string;
  sealedRoot: string;
  manifestSha256: string;
  sumsSha256: string;
  qualification: string;
}

/** The observation window of one case. */
export interface ResultsWindow {
  startDate: string;
  endDate: string;
  expectedSessionCount: number;
  observedSessionCount: number;
  basis: string;
}

/** One arm of a case. */
export interface ResultsArm {
  armId: string;
  label: string;
  sourceArmId: string;
}

/** One case of a profile. */
export interface ResultsCase {
  caseId: string;
  label: string;
  window: ResultsWindow;
  armIds: string[];
}

/** One profile descriptor. Every qualification is false. */
export interface ResultsProfile {
  profileId: string;
  label: string;
  description: string;
  mode: ResultsMode;
  state: 'AVAILABLE' | 'BLOCKED';
  universeId: string;
  parentCount: number;
  observableCount: number | null;
  costBps: number | null;
  strategyVersion: string;
  cashTaxPolicy: string;
  cases: ResultsCase[];
  arms: ResultsArm[];
  sourceIds: string[];
  gaps: ResultsGap[];
  formalDataReady: false;
  pitQualified: false;
  alphaQualified: false;
  forwardEvidence: false;
  productionEligible: false;
}

/** One field-level lineage entry of one object. */
export interface ResultsDerivation {
  field: string;
  derivationId: ResultsDerivationId;
  sourceRefs: string[];
}

/** One point of an accepted capital curve. */
export interface ResultsCurvePoint {
  date: string;
  sessionIndex: number;
  navFen: number | null;
  availableCashFen: number | null;
  reservedCashFen: number | null;
  pendingCashFen: number | null;
  receivablesFen: number | null;
  heldValueFen: number | null;
  coreValueFen: number | null;
  tacticalValueFen: number | null;
  drawdownPct: number | null;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One underwater episode of an accepted curve. */
export interface ResultsEpisode {
  peakDate: string | null;
  peakIsAnchor: boolean;
  firstUnderwaterDate: string;
  troughDate: string;
  recoveryDate: string | null;
  depthPct: number | null;
  underwaterSessions: number;
  recoveryLagSessions: number | null;
  rightCensored: boolean;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One passive drawdown/underwater label. It is never an active risk policy. */
export interface ResultsRiskLabel {
  drawdownLimitPpm: number;
  underwaterLimitSessions: number;
  label: string;
  reason: string;
  interpretation: 'PASSIVE_LABEL_NOT_ACTIVE_POLICY';
  sourceRefs: string[];
}

/** One accepted price point of one instrument. */
export interface ResultsPricePoint {
  date: string;
  rawCloseFen: number | null;
  qfqClose: number | null;
  stale: boolean | null;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One instrument of one arm. */
export interface ResultsInstrument {
  symbol: ResultsSymbol;
  name: string | null;
  groupId: string | null;
  nameObservedAt: string | null;
  nameQualification: 'CURRENT_PROVIDER_LABEL' | 'NOT_IN_INPUT';
  prices: ResultsPricePoint[];
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One holding of one session. */
export interface ResultsHolding {
  symbol: ResultsSymbol;
  economicQty: ResultsExact;
  tradableQty: ResultsExact;
  pendingListingQty: ResultsExact;
  marketValueFen: ResultsExact;
  basisFen: ResultsExact;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One accepted ranking row. */
export interface ResultsRank {
  id: string;
  groupId: string | null;
  score: number | null;
  baseScore: number | null;
  overheatAdjustment: number | null;
  eligible: boolean | null;
  sourceRefs: string[];
}

/** One accepted signal of one session. */
export interface ResultsSignal {
  regime: string;
  breadth20: number | null;
  breadth60: number | null;
  targetExposure: number | null;
  heldSymbols: ResultsSymbol[];
  selectedSymbols: ResultsSymbol[];
  groupRanks: ResultsRank[];
  stockRanks: ResultsRank[];
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One accepted target of one session. */
export interface ResultsTarget {
  symbol: ResultsSymbol;
  weight: number | null;
  currentQty: ResultsExact;
  targetQty: ResultsExact;
  deltaQty: ResultsExact;
  reason: string | null;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One session of one arm. */
export interface ResultsSession {
  date: string;
  sessionIndex: number;
  holdings: ResultsHolding[];
  signal: ResultsSignal | null;
  targets: ResultsTarget[];
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One audit row of one arm. */
export interface ResultsAuditRow {
  rowId: string;
  kind: ResultsRowKind;
  sequence: number | null;
  date: string | null;
  symbol: ResultsSymbol | null;
  state: string | null;
  chainId: string | null;
  parentIds: string[];
  fields: Record<string, string | number | boolean | null>;
  units: Record<string, ResultsUnit>;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** One accepted grid layer occupancy point. */
export interface ResultsGridPoint {
  date: string;
  symbol: ResultsSymbol;
  level: number;
  chainId: string;
  parentChainId: string | null;
  anchorPriceFen: number | null;
  ownedQty: ResultsExact;
  ownedMarketValueFen: number | null;
  availableBuyReservationFen: number | null;
  realizedGrossPnlFen: ResultsExact;
  unrealizedGrossPnlFen: ResultsExact;
  state: string;
  sourceRefs: string[];
  derivations: ResultsDerivation[];
}

/** The sealed read model of one arm. */
export interface ResultsArmData {
  armId: string;
  summary: ResultsMetric[];
  curve: ResultsCurvePoint[];
  episodes: ResultsEpisode[];
  riskLabels: ResultsRiskLabel[];
  instruments: ResultsInstrument[];
  sessions: ResultsSession[];
  rows: ResultsAuditRow[];
  grid: ResultsGridPoint[];
  gaps: ResultsGap[];
}

/** The sealed read model of one case. */
export interface ResultsCaseData {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  profileId: string;
  caseId: string;
  sourceIds: string[];
  evidence: ResultsEvidence[];
  arms: ResultsArmData[];
}

/** The permissions of this program. Every one of them is false. */
export interface ResultsPermissions {
  productionDatabase: false;
  productionService: false;
  scheduler: false;
  mcp: false;
  orders: false;
  capital: false;
  deployment: false;
}

/** The catalog of the whole sealed read model. */
export interface ResultsCatalog {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  program: typeof RESULTS_PRODUCT_PROGRAM;
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
  preparedAt: string;
  sources: ResultsSource[];
  profiles: ResultsProfile[];
  permissions: ResultsPermissions;
}

/** One file of a packet payload. */
export interface ResultsPacketFile {
  path: string;
  bytes: number;
  sha256: string;
}

/** The manifest of a packet. It never contains its own digest. */
export interface ResultsPacketManifest {
  schemaVersion: typeof RESULTS_PRODUCT_PACKET_SCHEMA_VERSION;
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
  files: ResultsPacketFile[];
  payloadCount: number;
  payloadBytes: number;
}

/** The identity every wire response carries. */
export interface ResultsIdentity {
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
  packetManifestSha256: string;
}

/** The exact scope of one request. */
export interface ResultsScope {
  profileId: string;
  caseId: string;
  armId: string;
}

/** The overview of one arm inside a profile response. */
export interface ResultsArmOverview {
  armId: string;
  summary: ResultsMetric[];
  curve: ResultsCurvePoint[];
  episodes: ResultsEpisode[];
  riskLabels: ResultsRiskLabel[];
  dates: string[];
  symbols: ResultsSymbol[];
  gaps: ResultsGap[];
}

/** The health response. */
export interface ResultsHealthResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'health';
  identity: ResultsIdentity;
  onlyReadonly: true;
  permissions: ResultsPermissions;
  buildSha256: string | null;
}

/** The catalog response. */
export interface ResultsCatalogResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'catalog';
  identity: ResultsIdentity;
  catalog: ResultsCatalog;
}

/** The profile response. */
export interface ResultsProfileResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'profile';
  identity: ResultsIdentity;
  profile: ResultsProfile;
  case: ResultsCase;
  arms: ResultsArmOverview[];
}

/** The row counts of one session scope. */
export interface ResultsRowCounts {
  orders: number;
  attempts: number;
  fills: number;
  chains: number;
  reservations: number;
  actions: number;
  events: number;
}

/** The session response. */
export interface ResultsSessionResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'session';
  identity: ResultsIdentity;
  scope: ResultsScope;
  session: ResultsSession;
  relatedRowCounts: ResultsRowCounts;
}

/** The instrument response. */
export interface ResultsInstrumentResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'instrument';
  identity: ResultsIdentity;
  scope: ResultsScope;
  instrument: ResultsInstrument;
  chainCount: number;
  gridPointCount: number;
}

/** The filters of a rows request. */
export interface ResultsRowFilters {
  kind: ResultsRowKind;
  date: string | null;
  symbol: ResultsSymbol | null;
  chainId: string | null;
}

/** The filters of a grid request. */
export interface ResultsGridFilters {
  date: string | null;
  symbol: ResultsSymbol | null;
  chainId: string | null;
}

/** The rows response. */
export interface ResultsRowsResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'rows';
  identity: ResultsIdentity;
  scope: ResultsScope;
  filters: ResultsRowFilters;
  offset: number;
  limit: number;
  total: number;
  nextOffset: number | null;
  rows: ResultsAuditRow[];
}

/** The grid response. */
export interface ResultsGridResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'grid';
  identity: ResultsIdentity;
  scope: ResultsScope;
  filters: ResultsGridFilters;
  offset: number;
  limit: number;
  total: number;
  nextOffset: number | null;
  points: ResultsGridPoint[];
}

/** The evidence response. */
export interface ResultsEvidenceResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'evidence';
  identity: ResultsIdentity;
  profileId: string;
  caseId: string;
  evidenceId: string | null;
  offset: number;
  limit: number;
  total: number;
  nextOffset: number | null;
  evidence: ResultsEvidence[];
}

/** The structured error response. */
export interface ResultsErrorResponse {
  schemaVersion: typeof RESULTS_PRODUCT_SCHEMA_VERSION;
  kind: 'error';
  identity: ResultsIdentity | null;
  error: { code: string; message: string };
}

/** The closed error codes of this API. */
export const RESULTS_PRODUCT_ERROR_CODES = Object.freeze({
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  INVALID_QUERY: 'INVALID_QUERY',
  UNKNOWN_PROFILE: 'UNKNOWN_PROFILE',
  UNKNOWN_CASE: 'UNKNOWN_CASE',
  UNKNOWN_ARM: 'UNKNOWN_ARM',
  UNKNOWN_DATE: 'UNKNOWN_DATE',
  UNKNOWN_SYMBOL: 'UNKNOWN_SYMBOL',
  UNKNOWN_EVIDENCE: 'UNKNOWN_EVIDENCE',
  PACKET_INVALID: 'PACKET_INVALID',
  SEALED_BUNDLE_CHANGED: 'SEALED_BUNDLE_CHANGED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTERNAL: 'INTERNAL',
} as const);
