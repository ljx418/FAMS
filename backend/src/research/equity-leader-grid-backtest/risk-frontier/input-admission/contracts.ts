/**
 * ELG-PHASE41-INPUT-ADMISSION — the closed contracts of the 4.1 input admission gate.
 *
 * This module owns the TYPES and the VALIDATION of the gate. It reads no file, derives no
 * verdict, invokes no engine and exposes no economic capability. Every object it describes
 * is CLOSED: an unknown key, a missing key, a wrong type, a non-finite number, an
 * impossible calendar date or a duplicated key is refused.
 *
 * The caller can never supply a readiness flag, a dependency list, a denominator, an
 * evidence bundle identity or an authorisation. Those are derived from the frozen manifest
 * and from the trusted evidence, so a caller can never talk the gate into a pass.
 *
 * The canonical bytes and the canonical digests are the accepted SHARED helpers of the
 * previous accepted stages; nothing here re-implements a serialisation.
 */

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3Sha256OfBytes,
} from '../shared-v3/canonical.js';

/* ------------------------------------------------------------------ identities */

/** The schema version of the admission request. */
export const ADMISSION_REQUEST_SCHEMA_VERSION = 'elg.input-admission.request.v1';

/** The schema version of the admission result. */
export const ADMISSION_RESULT_SCHEMA_VERSION = 'elg.input-admission.result.v1';

/** The stage identity of this slice. */
export const ADMISSION_STAGE_ID = 'PHASE41-INPUT-ADMISSION';

/** The immutable attempt of this slice. */
export const ADMISSION_ATTEMPT = 'CODEX_FIX';

/** The only implementation owner of this slice. */
export const ADMISSION_OWNER = 'Codex';

/** The logical owner lease of this slice. */
export const ADMISSION_OWNER_LEASE = 'PHASE41-CODEX-FIX-20261111';

/** The physical SHA-256 of the frozen input manifest 233. */
export const FROZEN_INPUT_MANIFEST_SHA256 =
  '5837cf04d1dc9dba1dd87d9f118eab39ea13189455a4d77c9a28ae64d3ca9d27';

/** The physical SHA-256 of the frozen contract 232. */
export const FROZEN_CONTRACT_SHA256 =
  '2697d124c11ff6e27d5fa80514e058b587c44078fdba8983a2ecf899b9f2f551';

/** The physical SHA-256 of the accepted prior diagnostic acceptance 225. */
export const FROZEN_PRIOR_ACCEPTANCE_SHA256 =
  'f2d87999939abc916c3fb3906ef8606f278b75eb41af2abcfa7ed2f1452c057e';

/** The physical SHA-256 of the feasibility evidence 230. */
export const FROZEN_FEASIBILITY_EVIDENCE_SHA256 =
  'f96faa0dc555ef29161adc0fe7c2b1b2552ecfef8bfbf3b4ce2b5b774988f864';

/** The physical SHA-256 of the accepted data seal of the diagnostic candidate. */
export const FROZEN_DATA_SEAL_SHA256 =
  '5efa4ffae1654bece85127c766ec6123968d46e3cfc457ce60539da95444d846';

/** The physical SHA-256 of the bounded capture plan export. */
export const FROZEN_CAPTURE_PLAN_SHA256 =
  'a8034ad86407d11ea794ac7ed588fee86286d272b26e1af27169c09972217270';

/** The physical SHA-256 of the bounded count export. */
export const FROZEN_COUNT_SHA256 =
  '42afe6c9554837c319ea2fc7c834f319971823882ff61662100160777925756c';

/** The physical SHA-256 of the bounded sealed witness export. */
export const FROZEN_WITNESS_SHA256 =
  'b07f573d1d372995c18ef771e22a8f86729efe85965ec15464414a9cc30a88ad';

/** The two synthetic fixtures that the frozen manifest pins, by fixture id. */
export const FROZEN_FIXTURE_SHA256: Readonly<Record<string, string>> = Object.freeze({
  'parity-c4-base-off':
    'bfa6fc926a2f68a4d606a398119c9bfca2208bc77ab047095b173bd26761123f',
  'company-actions':
    '9f1426ec493ca78685ce33b9f123c2e1a07345471e34181cfeab3ae708d4fb17',
});

/** The repository-relative path of every pinned synthetic fixture, by fixture id. */
export const FROZEN_FIXTURE_PATH: Readonly<Record<string, string>> = Object.freeze({
  'parity-c4-base-off':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-E3-ATOMIC-FILL-KERNEL/CODEX_FIX/5f2e7e40e04738c2ab5ba2b03bf04aa65e595566f232385b15d6ac1831798ad8/fixtures/parity-c4-base-off.json',
  'company-actions':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-E3-ATOMIC-FILL-KERNEL/CODEX_FIX/5f2e7e40e04738c2ab5ba2b03bf04aa65e595566f232385b15d6ac1831798ad8/fixtures/company-actions.json',
});

/** The maximum number of symbols of one admission request. */
export const MAX_REQUEST_SYMBOLS = 8;

/** The maximum number of declared signal warm-up sessions of one admission request. */
export const MAX_REQUEST_SIGNAL_SESSIONS = 31;

/**
 * The maximum number of dependency keys one request may expand to.
 *
 * The expansion computes the key count with an integer formula BEFORE it allocates any
 * dependency array. A request whose count exceeds this bound is refused as
 * `REQUEST_TOO_LARGE`; the gate never holds a whole pool in memory.
 */
export const MAX_DEPENDENCY_KEYS = 2048;

/** The maximum size of one report, in bytes. */
export const MAX_REPORT_BYTES = 2097152;

/** The maximum size of one pinned input, in bytes. */
export const MAX_INPUT_BYTES = 8388608;

/* -------------------------------------------------------------------- profiles */

/** The three frozen admission profiles. */
export const ADMISSION_PROFILES = [
  'FORMAL_REQUIRED',
  'DIAGNOSTIC_REQUIRED',
  'SYNTHETIC_FIXTURE_ONLY',
] as const;

/** One of the three frozen admission profiles. */
export type AdmissionProfile = (typeof ADMISSION_PROFILES)[number];

/** Every axis of the frozen axis vocabulary. */
export const ADMISSION_AXES = [
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_b0',
  'benchmark_b1',
  'benchmark_p0_diagnostic',
] as const;

/** One of the frozen axes. */
export type AdmissionAxis = (typeof ADMISSION_AXES)[number];

/** The fifteen axes of the FORMAL_REQUIRED profile. */
export const FORMAL_REQUIRED_AXES: readonly AdmissionAxis[] = Object.freeze([
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_b0',
  'benchmark_b1',
]);

/**
 * The twelve axes of the DIAGNOSTIC_REQUIRED profile.
 *
 * The profile keeps the diagnostic price index `benchmark_p0_diagnostic` as a separate
 * axis. It never replaces `benchmark_b0` or `benchmark_b1`, and the diagnostic label is
 * never promoted to a historical membership or an industry fact.
 */
export const DIAGNOSTIC_REQUIRED_AXES: readonly AdmissionAxis[] = Object.freeze([
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_p0_diagnostic',
]);

/** The three dependency usages. */
export const DEPENDENCY_USAGES = ['SIGNAL', 'EXECUTION', 'REFERENCE'] as const;

/** One of the three dependency usages. */
export type DependencyUsage = (typeof DEPENDENCY_USAGES)[number];

/** The axes that the FORMAL_REQUIRED profile reads for the signal usage. */
export const FORMAL_SIGNAL_AXES: readonly AdmissionAxis[] = Object.freeze([
  'qfq_daily_bars',
  'pit_membership',
  'industry_classification',
]);

/** The axes that the DIAGNOSTIC_REQUIRED profile reads for the signal usage. */
export const DIAGNOSTIC_SIGNAL_AXES: readonly AdmissionAxis[] = Object.freeze([
  'qfq_daily_bars',
]);

/** The axes that every historical profile reads for the execution usage. */
export const EXECUTION_AXES: readonly AdmissionAxis[] = Object.freeze([
  'raw_daily_bars',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
]);

/** The axes that a historical profile reads for the reference usage. */
export function referenceAxesOf(profile: AdmissionProfile): readonly AdmissionAxis[] {
  if (profile === 'FORMAL_REQUIRED') return ['benchmark_b0', 'benchmark_b1'];
  if (profile === 'DIAGNOSTIC_REQUIRED') return ['benchmark_p0_diagnostic'];
  return [];
}

/** The signal axes of a historical profile. */
export function signalAxesOf(profile: AdmissionProfile): readonly AdmissionAxis[] {
  if (profile === 'FORMAL_REQUIRED') return FORMAL_SIGNAL_AXES;
  if (profile === 'DIAGNOSTIC_REQUIRED') return DIAGNOSTIC_SIGNAL_AXES;
  return [];
}

/* --------------------------------------------------------------- reason codes */

/** The frozen machine reason codes. Free text never replaces a machine reason. */
export const REASON_CODES = [
  'INPUT_HASH_MISMATCH',
  'WITNESS_SEAL_MISMATCH',
  'INVALID_REQUEST',
  'REQUEST_TOO_LARGE',
  'DEPENDENCY_MISSING',
  'DEPENDENCY_CONFLICT',
  'SOURCE_KNOWN_UNKNOWN',
  'NOT_SUPPLIED_IN_BOUNDED_EXPORT',
  'SOURCE_ROW_ABSENT',
  'N_A_PROOF_MISSING',
  'ACTION_COVERAGE_UNPROVEN',
  'ACTION_FIELDS_UNRESOLVED',
  'AVAILABLE_AT_UNPROVEN',
  'AVAILABLE_AFTER_CUTOFF',
  'EFFECTIVE_INTERVAL_UNPROVEN',
  'FUTURE_EFFECTIVE_DEFERRED',
  'RULE_MODEL_INCOMPATIBLE',
  'BENCHMARK_IDENTITY_UNRESOLVED',
  'PRICE_PROXY_NOT_TOTAL_RETURN',
  'FORMAL_DEFINITION_UNFROZEN',
  'SIGNAL_WARMUP_NOT_PROVEN',
  'CALENDAR_NOT_PROVEN',
  'HISTORICAL_EXECUTION_NOT_AUTHORIZED',
] as const;

/** One of the frozen machine reason codes. */
export type ReasonCode = (typeof REASON_CODES)[number];

/** The four frozen kinds of a blocking reason. */
export const BLOCKING_REASON_KINDS = [
  'CONTRACT_GAP',
  'EXTERNAL_DATA',
  'INPUT_INVALID',
  'NOT_AUTHORIZED',
] as const;

/** One of the four frozen blocking reason kinds. */
export type BlockingReasonKind = (typeof BLOCKING_REASON_KINDS)[number];

/** The four admissible admission states. */
export const ADMISSION_STATES = [
  'INPUT_DRIFT',
  'INVALID_REQUEST',
  'BLOCKED_INPUTS',
  'SYNTHETIC_REQUEST_VALIDATED',
] as const;

/** One of the four admissible admission states. */
export type AdmissionState = (typeof ADMISSION_STATES)[number];

/** The seven frozen dependency statuses. */
export const DEPENDENCY_STATUSES = [
  'SATISFIED',
  'UNKNOWN',
  'NOT_SUPPLIED',
  'SOURCE_ROW_ABSENT',
  'PROVEN_NOT_APPLICABLE',
  'DEFERRED',
  'CONFLICT',
] as const;

/** One of the seven frozen dependency statuses. */
export type DependencyStatus = (typeof DEPENDENCY_STATUSES)[number];

/** The two frozen evidence origins. */
export const EVIDENCE_ORIGINS = ['SEALED_WITNESS', 'SYNTHETIC_TEST'] as const;

/** One of the two frozen evidence origins. */
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

/** The three frozen evidence value kinds. */
export const EVIDENCE_VALUE_KINDS = ['OBSERVED', 'DERIVED', 'UNKNOWN'] as const;

/** One of the three frozen evidence value kinds. */
export type EvidenceValueKind = (typeof EVIDENCE_VALUE_KINDS)[number];

/** The three frozen applicability values. */
export const APPLICABILITY_VALUES = ['REQUIRED', 'PROVEN_NOT_APPLICABLE', 'DEFERRED'] as const;

/** One of the three frozen applicability values. */
export type Applicability = (typeof APPLICABILITY_VALUES)[number];

/* ------------------------------------------------------------------ the types */

/** A closed reference to one trusted input. */
export interface EvidenceRef {
  inputPath: string;
  inputSha256: string;
  sealedPath: string | null;
  sealedFileSha256: string | null;
  excerptSha256: string | null;
}

/** The closed evidence of one dependency key. */
export interface DependencyEvidence {
  dependencyKey: string;
  axis: AdmissionAxis;
  symbol: string | null;
  sessionDate: string | null;
  actionKey: string | null;
  usage: DependencyUsage;
  origin: EvidenceOrigin;
  valueKind: EvidenceValueKind;
  payload: unknown;
  unknownReason: string | null;
  sourceRef: EvidenceRef | null;
  availableAt: string | null;
  effectiveFrom: string | null;
  effectiveToExclusive: string | null;
  applicability: Applicability;
  applicabilityProof: EvidenceRef | null;
}

/** The closed result of one dependency key. */
export interface DependencyResult {
  dependencyKey: string;
  axis: AdmissionAxis;
  symbol: string | null;
  sessionDate: string | null;
  actionKey: string | null;
  usage: DependencyUsage;
  status: DependencyStatus;
  unknownReason: string | null;
  reasonCodes: ReasonCode[];
  evidenceRefs: EvidenceRef[];
}

/** The closed blocking reason of one admission decision. */
export interface BlockingReason {
  code: ReasonCode;
  kind: BlockingReasonKind;
  dependencyKey: string | null;
  evidenceRefs: EvidenceRef[];
}

/** The closed dataset level gap of the accepted diagnostic pool. */
export interface DatasetKnownGap {
  axis: AdmissionAxis | null;
  unknownReason: string;
  unknownCount: number;
  sourceRef: EvidenceRef;
}

/** The closed full dataset denominator. It never shrinks to a bounded sample. */
export interface FullDatasetDenominator {
  dataUnits: number;
  symbols: number;
  sessions: number;
  canonicalRows: number;
}

/** The closed historical request. */
export interface HistoricalAdmissionRequest {
  schemaVersion: typeof ADMISSION_REQUEST_SCHEMA_VERSION;
  profile: 'FORMAL_REQUIRED' | 'DIAGNOSTIC_REQUIRED';
  requestId: string;
  evidenceBundleSha256: string;
  symbols: string[];
  signalSessions: string[];
  executionSession: string;
  signalCutoff: string;
  asOf: string;
}

/** The closed synthetic request. */
export interface SyntheticAdmissionRequest {
  schemaVersion: typeof ADMISSION_REQUEST_SCHEMA_VERSION;
  profile: 'SYNTHETIC_FIXTURE_ONLY';
  requestId: string;
  evidenceBundleSha256: string;
  fixtureId: string;
}

/** One closed admission request. */
export type AdmissionRequest = HistoricalAdmissionRequest | SyntheticAdmissionRequest;

/** The closed unexecuted synthetic request. */
export interface UnexecutedSyntheticRequest {
  fixtureId: string;
  fixtureSha256: string;
  fixtureInputRef: EvidenceRef;
}

/** The closed admission result. */
export interface AdmissionResult {
  schemaVersion: typeof ADMISSION_RESULT_SCHEMA_VERSION;
  stageId: string;
  attempt: string;
  state: AdmissionState;
  profile: AdmissionProfile;
  sourceManifestSha256: string;
  sourceAcceptanceSha256: string;
  dataSnapshotSealSha256: string;
  requestIdentitySha256: string;
  requestedWindow: { startSession: string; endSession: string } | null;
  asOf: string | null;
  fullDatasetDenominator: FullDatasetDenominator;
  boundedEvidenceScope: {
    kind: 'BOUNDED_WITNESS';
    completeDatasetReverified: boolean;
    priorAcceptanceRef: EvidenceRef;
  };
  dependencies: DependencyResult[];
  datasetKnownGaps: DatasetKnownGap[];
  blockingReasons: BlockingReason[];
  factsComplete: boolean | null;
  requestConstructed: boolean;
  unexecutedRequest: UnexecutedSyntheticRequest | null;
  engineInvocationCount: number;
  economicOutputRows: number;
  formalResearchEligible: boolean;
  historicalPerformanceAuthorized: boolean;
}

/** The outcome of a closed parse or a closed validation. */
export type ParseOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] };

/* ----------------------------------------------------------------- primitives */

/** The result of one canonicalisation attempt. */
export function canonicalize(value: unknown): ParseOutcome<Buffer> {
  try {
    return { ok: true, value: e3CanonicalBytes(value) };
  } catch (error) {
    return { ok: false, errors: [`the value is not canonicalizable: ${String(error)}`] };
  }
}

/** The SHA-256 of one byte buffer. */
export function digestOfBytes(bytes: Buffer): string {
  return e3Sha256OfBytes(bytes);
}

/** True when the value is a 64 digit lowercase hexadecimal digest. */
export function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** True when the value is a real calendar date in the YYYY-MM-DD form. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  if (year < 1000 || year > 9999) return false;
  const daysInMonth = new Date(Date.UTC(year, month - 1, day)).getUTCDate();
  return daysInMonth === day;
}

/** The canonical UTC instant form. */
export const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** True when the value is a canonical UTC instant. */
export function isCanonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !INSTANT_PATTERN.test(value)) return false;
  if (!isCalendarDate(value.slice(0, 10))) return false;
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  const second = Number(value.slice(17, 19));
  return hour <= 23 && minute <= 59 && second <= 59;
}

/**
 * The Shanghai calendar day of one canonical UTC instant.
 *
 * The conversion is a fixed offset of the frozen market time zone. It never reads a clock.
 */
export function shanghaiDateOfInstant(instant: string): string {
  const epochMillis = Date.parse(instant);
  if (!Number.isFinite(epochMillis)) throw new Error('the instant is not parseable');
  return new Date(epochMillis + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** The dependency key of one dependency tuple. */
export function dependencyKeyOf(
  axis: AdmissionAxis,
  symbol: string | null,
  sessionDate: string | null,
  actionKey: string | null,
  usage: DependencyUsage,
): string {
  return e3CanonicalDigest([axis, symbol, sessionDate, actionKey, usage]);
}

/* ------------------------------------------------------------ closed validation */

/**
 * Check that one value is an object whose keys are exactly the allowed ones.
 *
 * A missing key and an unknown key are both failures, and `null` is not a missing key:
 * a present `null` is a value that the caller must have chosen.
 */
export function closedObject(
  value: unknown,
  allowed: readonly string[],
  at: string,
  errors: string[],
): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${at} must be a closed object`);
    return null;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) errors.push(`${at}.${key} is not allowed`);
  }
  for (const key of allowed) {
    if (!(key in record)) errors.push(`${at}.${key} is missing`);
  }
  return record;
}

/** Check that one value is an array of strings. */
export function stringArray(
  value: unknown,
  minimum: number,
  maximum: number,
  at: string,
  errors: string[],
): string[] | null {
  if (!Array.isArray(value)) {
    errors.push(`${at} must be an array`);
    return null;
  }
  if (value.length < minimum || value.length > maximum) {
    errors.push(`${at} must hold ${minimum}..${maximum} entries`);
    return null;
  }
  for (const entry of value) {
    if (typeof entry !== 'string') {
      errors.push(`${at} must hold only strings`);
      return null;
    }
  }
  return value as string[];
}

/** Check that one array is strictly ascending and free of duplicates. */
export function isStrictlyAscending(values: readonly string[]): boolean {
  for (let index = 1; index < values.length; index += 1) {
    if (!(values[index - 1] < values[index])) return false;
  }
  return true;
}

/** True when the value is a well formed request id. */
export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(value);
}

/** True when the value is a six digit stock code. */
export function isSymbolCode(value: unknown): value is string {
  return typeof value === 'string' && /^\d{6}$/.test(value);
}

/* ------------------------------------------------- the request and result checks */

/**
 * Validate one admission request.
 *
 * The request is a closed union. The historical branch and the synthetic branch share
 * only the four common fields; every other field of the other branch is refused, so a
 * caller can never smuggle a readiness flag, an axis list or an execution switch.
 */
export function parseAdmissionRequest(value: unknown): ParseOutcome<AdmissionRequest> {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, errors: ['the request must be a closed object'] };
  }
  const record = value as Record<string, unknown>;
  const profile = record['profile'];
  if (typeof profile !== 'string' || !ADMISSION_PROFILES.includes(profile as AdmissionProfile)) {
    errors.push('$.profile must be one of the frozen profiles');
    return { ok: false, errors };
  }
  if (profile === 'SYNTHETIC_FIXTURE_ONLY') {
    return parseSyntheticRequest(record, errors);
  }
  return parseHistoricalRequest(record, errors);
}

/** Validate the historical branch of one admission request. */
function parseHistoricalRequest(
  record: Record<string, unknown>,
  errors: string[],
): ParseOutcome<AdmissionRequest> {
  const allowed = [
    'schemaVersion',
    'profile',
    'requestId',
    'evidenceBundleSha256',
    'symbols',
    'signalSessions',
    'executionSession',
    'signalCutoff',
    'asOf',
  ];
  const closed = closedObject(record, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (closed['schemaVersion'] !== ADMISSION_REQUEST_SCHEMA_VERSION) {
    errors.push('$.schemaVersion must be the frozen request schema version');
  }
  if (!isRequestId(closed['requestId'])) {
    errors.push('$.requestId must hold 1..80 ASCII letters, digits, dots, underscores or dashes');
  }
  if (!isDigest(closed['evidenceBundleSha256'])) {
    errors.push('$.evidenceBundleSha256 must be a 64 digit lowercase digest');
  }
  const symbols = stringArray(
    closed['symbols'],
    1,
    MAX_REQUEST_SYMBOLS,
    '$.symbols',
    errors,
  );
  if (symbols !== null) {
    for (const symbol of symbols) {
      if (!isSymbolCode(symbol)) errors.push('$.symbols must hold six digit stock codes');
    }
    if (!isStrictlyAscending(symbols)) {
      errors.push('$.symbols must be ascending and free of duplicates');
    }
  }
  const signalSessions = stringArray(
    closed['signalSessions'],
    0,
    MAX_REQUEST_SIGNAL_SESSIONS,
    '$.signalSessions',
    errors,
  );
  if (signalSessions !== null) {
    for (const session of signalSessions) {
      if (!isCalendarDate(session)) errors.push('$.signalSessions must hold real calendar dates');
    }
    if (!isStrictlyAscending(signalSessions)) {
      errors.push('$.signalSessions must be ascending and free of duplicates');
    }
  }
  if (!isCalendarDate(closed['executionSession'])) {
    errors.push('$.executionSession must be a real calendar date');
  }
  if (!isCanonicalInstant(closed['signalCutoff'])) {
    errors.push('$.signalCutoff must be a canonical UTC instant');
  }
  if (!isCanonicalInstant(closed['asOf'])) {
    errors.push('$.asOf must be a canonical UTC instant');
  }
  if (errors.length > 0) return { ok: false, errors };
  const request = closed as unknown as HistoricalAdmissionRequest;
  return { ok: true, value: request };
}

/** Validate the synthetic branch of one admission request. */
function parseSyntheticRequest(
  record: Record<string, unknown>,
  errors: string[],
): ParseOutcome<AdmissionRequest> {
  const allowed = ['schemaVersion', 'profile', 'requestId', 'evidenceBundleSha256', 'fixtureId'];
  const closed = closedObject(record, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (closed['schemaVersion'] !== ADMISSION_REQUEST_SCHEMA_VERSION) {
    errors.push('$.schemaVersion must be the frozen request schema version');
  }
  if (!isRequestId(closed['requestId'])) {
    errors.push('$.requestId must hold 1..80 ASCII letters, digits, dots, underscores or dashes');
  }
  if (!isDigest(closed['evidenceBundleSha256'])) {
    errors.push('$.evidenceBundleSha256 must be a 64 digit lowercase digest');
  }
  const fixtureId = closed['fixtureId'];
  if (typeof fixtureId !== 'string' || !Object.prototype.hasOwnProperty.call(FROZEN_FIXTURE_SHA256, fixtureId)) {
    errors.push('$.fixtureId must be one of the two frozen fixtures');
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as SyntheticAdmissionRequest };
}

/** The closed keys of one admission result. */
export const ADMISSION_RESULT_KEYS: readonly string[] = Object.freeze([
  'schemaVersion',
  'stageId',
  'attempt',
  'state',
  'profile',
  'sourceManifestSha256',
  'sourceAcceptanceSha256',
  'dataSnapshotSealSha256',
  'requestIdentitySha256',
  'requestedWindow',
  'asOf',
  'fullDatasetDenominator',
  'boundedEvidenceScope',
  'dependencies',
  'datasetKnownGaps',
  'blockingReasons',
  'factsComplete',
  'requestConstructed',
  'unexecutedRequest',
  'engineInvocationCount',
  'economicOutputRows',
  'formalResearchEligible',
  'historicalPerformanceAuthorized',
]);

/**
 * The reason codes that bear on the market facts of a request.
 *
 * The execution authorisation and the frozen definition gaps are NOT in this set: a
 * request is never authorised by this stage, and an undefined definition never turns a
 * proven fact into an unproven one.
 */
export const FACT_AFFECTING_REASON_CODES: readonly ReasonCode[] = Object.freeze([
  'SOURCE_KNOWN_UNKNOWN',
  'NOT_SUPPLIED_IN_BOUNDED_EXPORT',
  'SOURCE_ROW_ABSENT',
  'DEPENDENCY_MISSING',
  'DEPENDENCY_CONFLICT',
  'N_A_PROOF_MISSING',
  'ACTION_COVERAGE_UNPROVEN',
  'ACTION_FIELDS_UNRESOLVED',
  'AVAILABLE_AT_UNPROVEN',
  'AVAILABLE_AFTER_CUTOFF',
  'EFFECTIVE_INTERVAL_UNPROVEN',
  'FUTURE_EFFECTIVE_DEFERRED',
  'RULE_MODEL_INCOMPATIBLE',
  'BENCHMARK_IDENTITY_UNRESOLVED',
  'PRICE_PROXY_NOT_TOTAL_RETURN',
  'SIGNAL_WARMUP_NOT_PROVEN',
  'CALENDAR_NOT_PROVEN',
]);

/**
 * True when one JSON value holds no non finite number and no undefined entry.
 *
 * The accepted payloads are JSON: a NaN, an Infinity or an undefined member is not a
 * payload of any accepted unit.
 */
export function isFiniteJsonValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (Array.isArray(value)) return value.every((entry) => isFiniteJsonValue(entry));
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).every((entry) => isFiniteJsonValue(entry));
  }
  return false;
}

/**
 * Validate one closed evidence reference.
 *
 * A reference names a pinned input. An empty reference, a reference without a digest and
 * a reference whose sealed path is not a plain relative path are all refused.
 */
export function validateEvidenceRef(value: unknown): ParseOutcome<EvidenceRef> {
  const errors: string[] = [];
  const allowed = ['inputPath', 'inputSha256', 'sealedPath', 'sealedFileSha256', 'excerptSha256'];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  const inputPath = closed['inputPath'];
  if (typeof inputPath !== 'string' || inputPath.length === 0) {
    errors.push('$.inputPath must be a non empty relative path');
  } else if (inputPath.startsWith('/') || inputPath.split('/').includes('..')) {
    errors.push('$.inputPath must be a relative path without a parent segment');
  }
  if (!isDigest(closed['inputSha256'])) errors.push('$.inputSha256 must be a 64 digit lowercase digest');
  const sealedPath = closed['sealedPath'];
  if (sealedPath !== null) {
    if (typeof sealedPath !== 'string' || sealedPath.length === 0) {
      errors.push('$.sealedPath must be a non empty relative path');
    } else if (sealedPath.startsWith('/') || sealedPath.split('/').includes('..')) {
      errors.push('$.sealedPath must be a relative path without a parent segment');
    }
  }
  const sealedFileSha256 = closed['sealedFileSha256'];
  if (sealedFileSha256 !== null && !isDigest(sealedFileSha256)) {
    errors.push('$.sealedFileSha256 must be a 64 digit lowercase digest');
  }
  const excerptSha256 = closed['excerptSha256'];
  if (excerptSha256 !== null && !isDigest(excerptSha256)) {
    errors.push('$.excerptSha256 must be a 64 digit lowercase digest');
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as EvidenceRef };
}

/**
 * Validate one dependency result.
 *
 * The result is closed: the tuple, the status, the frozen reason codes and the evidence
 * references are all checked, and a result may not carry a reason code that does not exist.
 */
export function validateDependencyResult(value: unknown): ParseOutcome<DependencyResult> {
  const errors: string[] = [];
  const allowed = [
    'dependencyKey',
    'axis',
    'symbol',
    'sessionDate',
    'actionKey',
    'usage',
    'status',
    'unknownReason',
    'reasonCodes',
    'evidenceRefs',
  ];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (!isDigest(closed['dependencyKey'])) errors.push('$.dependencyKey must be a digest');
  if (typeof closed['axis'] !== 'string' || !ADMISSION_AXES.includes(closed['axis'] as AdmissionAxis)) {
    errors.push('$.axis must be one of the frozen axes');
  }
  if (typeof closed['usage'] !== 'string' || !DEPENDENCY_USAGES.includes(closed['usage'] as DependencyUsage)) {
    errors.push('$.usage must be one of the three frozen usages');
  }
  if (typeof closed['status'] !== 'string' || !DEPENDENCY_STATUSES.includes(closed['status'] as DependencyStatus)) {
    errors.push('$.status must be one of the seven frozen statuses');
  }
  if (closed['symbol'] !== null && !isSymbolCode(closed['symbol'])) {
    errors.push('$.symbol must be null or a six digit stock code');
  }
  if (closed['sessionDate'] !== null && !isCalendarDate(closed['sessionDate'])) {
    errors.push('$.sessionDate must be null or a real calendar date');
  }
  if (closed['actionKey'] !== null && (typeof closed['actionKey'] !== 'string' || closed['actionKey'].length === 0)) {
    errors.push('$.actionKey must be null or a non empty string');
  }
  if (closed['unknownReason'] !== null && (typeof closed['unknownReason'] !== 'string' || closed['unknownReason'].length === 0)) {
    errors.push('$.unknownReason must be null or a non empty reason');
  }
  const reasonCodes = closed['reasonCodes'];
  if (!Array.isArray(reasonCodes)) {
    errors.push('$.reasonCodes must be an array');
  } else {
    for (const code of reasonCodes) {
      if (typeof code !== 'string' || !REASON_CODES.includes(code as ReasonCode)) {
        errors.push(`$.reasonCodes holds the unknown reason code ${String(code)}`);
      }
    }
    if (!isStrictlyAscending(reasonCodes as string[])) {
      errors.push('$.reasonCodes must be ascending and free of duplicates');
    }
  }
  const evidenceRefs = closed['evidenceRefs'];
  if (!Array.isArray(evidenceRefs)) {
    errors.push('$.evidenceRefs must be an array');
  } else {
    evidenceRefs.forEach((ref, index) => {
      const validation = validateEvidenceRef(ref);
      for (const error of validation.ok ? [] : validation.errors) {
        errors.push(`$.evidenceRefs[${index}]: ${error}`);
      }
    });
  }
  if (errors.length === 0 && closed['dependencyKey'] !== dependencyKeyOf(closed['axis'] as AdmissionAxis, closed['symbol'] as string | null, closed['sessionDate'] as string | null, closed['actionKey'] as string | null, closed['usage'] as DependencyUsage)) errors.push('dependency result tuple digest mismatch');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as DependencyResult };
}

/** Validate one dataset level gap. */
export function validateDatasetKnownGap(value: unknown): ParseOutcome<DatasetKnownGap> {
  const errors: string[] = [];
  const allowed = ['axis', 'unknownReason', 'unknownCount', 'sourceRef'];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (closed['axis'] !== null && (typeof closed['axis'] !== 'string' || !ADMISSION_AXES.includes(closed['axis'] as AdmissionAxis))) {
    errors.push('$.axis must be null or one of the frozen axes');
  }
  if (typeof closed['unknownReason'] !== 'string' || closed['unknownReason'].length === 0) {
    errors.push('$.unknownReason must be a non empty reason');
  }
  const unknownCount = closed['unknownCount'];
  if (typeof unknownCount !== 'number' || !Number.isSafeInteger(unknownCount) || unknownCount < 0) {
    errors.push('$.unknownCount must be a non negative safe integer');
  }
  const sourceRef = validateEvidenceRef(closed['sourceRef']);
  for (const error of sourceRef.ok ? [] : sourceRef.errors) errors.push(`$.sourceRef: ${error}`);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as DatasetKnownGap };
}

/** Validate one blocking reason. */
export function validateBlockingReason(value: unknown): ParseOutcome<BlockingReason> {
  const errors: string[] = [];
  const allowed = ['code', 'kind', 'dependencyKey', 'evidenceRefs'];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (typeof closed['code'] !== 'string' || !REASON_CODES.includes(closed['code'] as ReasonCode)) {
    errors.push('$.code must be one of the frozen reason codes');
  }
  if (typeof closed['kind'] !== 'string' || !BLOCKING_REASON_KINDS.includes(closed['kind'] as BlockingReasonKind)) {
    errors.push('$.kind must be one of the four frozen kinds');
  }
  if (closed['dependencyKey'] !== null && !isDigest(closed['dependencyKey'])) {
    errors.push('$.dependencyKey must be null or a digest');
  }
  const evidenceRefs = closed['evidenceRefs'];
  if (!Array.isArray(evidenceRefs)) {
    errors.push('$.evidenceRefs must be an array');
  } else {
    evidenceRefs.forEach((ref, index) => {
      const validation = validateEvidenceRef(ref);
      for (const error of validation.ok ? [] : validation.errors) {
        errors.push(`$.evidenceRefs[${index}]: ${error}`);
      }
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as BlockingReason };
}

/** Validate the full dataset denominator. */
export function validateFullDatasetDenominator(value: unknown): ParseOutcome<FullDatasetDenominator> {
  const errors: string[] = [];
  const allowed = ['dataUnits', 'symbols', 'sessions', 'canonicalRows'];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  for (const key of allowed) {
    const entry = closed[key];
    if (typeof entry !== 'number' || !Number.isSafeInteger(entry) || entry < 0) {
      errors.push(`$.${key} must be a non negative safe integer`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as FullDatasetDenominator };
}

/**
 * Validate one admission result.
 *
 * The result is closed and RECURSIVELY closed: every nested dependency, gap, blocker and
 * reference is validated, the four economic constants are constants, and the derived
 * fields are checked against each other instead of being believed.
 */
export function validateAdmissionResult(value: unknown): ParseOutcome<AdmissionResult> {
  const errors: string[] = [];
  const closed = closedObject(value, ADMISSION_RESULT_KEYS, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (closed['schemaVersion'] !== ADMISSION_RESULT_SCHEMA_VERSION) {
    errors.push('$.schemaVersion must be the frozen result schema version');
  }
  if (closed['stageId'] !== ADMISSION_STAGE_ID) errors.push('$.stageId must be the frozen stage');
  if (closed['attempt'] !== ADMISSION_ATTEMPT) errors.push('$.attempt must be the frozen attempt');
  if (typeof closed['state'] !== 'string' || !ADMISSION_STATES.includes(closed['state'] as AdmissionState)) {
    errors.push('$.state must be one of the four frozen states');
  }
  if (typeof closed['profile'] !== 'string' || !ADMISSION_PROFILES.includes(closed['profile'] as AdmissionProfile)) {
    errors.push('$.profile must be one of the three frozen profiles');
  }
  for (const key of [
    'sourceManifestSha256',
    'sourceAcceptanceSha256',
    'dataSnapshotSealSha256',
    'requestIdentitySha256',
  ]) {
    if (!isDigest(closed[key])) errors.push(`$.${key} must be a 64 digit lowercase digest`);
  }
  if (closed['engineInvocationCount'] !== 0) errors.push('$.engineInvocationCount must be the constant 0');
  if (closed['economicOutputRows'] !== 0) errors.push('$.economicOutputRows must be the constant 0');
  if (closed['formalResearchEligible'] !== false) errors.push('$.formalResearchEligible must be the constant false');
  if (closed['historicalPerformanceAuthorized'] !== false) {
    errors.push('$.historicalPerformanceAuthorized must be the constant false');
  }
  const denominator = validateFullDatasetDenominator(closed['fullDatasetDenominator']);
  for (const error of denominator.ok ? [] : denominator.errors) {
    errors.push(`$.fullDatasetDenominator: ${error}`);
  }
  const window = closed['requestedWindow'];
  if (window !== null) {
    const windowClosed = closedObject(window, ['startSession', 'endSession'], '$.requestedWindow', errors);
    if (windowClosed !== null) {
      if (!isCalendarDate(windowClosed['startSession'])) {
        errors.push('$.requestedWindow.startSession must be a real calendar date');
      }
      if (!isCalendarDate(windowClosed['endSession'])) {
        errors.push('$.requestedWindow.endSession must be a real calendar date');
      }
      if (
        isCalendarDate(windowClosed['startSession']) &&
        isCalendarDate(windowClosed['endSession']) &&
        !(windowClosed['startSession'] as string <= (windowClosed['endSession'] as string))
      ) {
        errors.push('$.requestedWindow must not end before it starts');
      }
    }
  }
  if (closed['asOf'] !== null && !isCanonicalInstant(closed['asOf'])) {
    errors.push('$.asOf must be null or a canonical UTC instant');
  }
  const scope = closedObject(
    closed['boundedEvidenceScope'],
    ['kind', 'completeDatasetReverified', 'priorAcceptanceRef'],
    '$.boundedEvidenceScope',
    errors,
  );
  if (scope !== null) {
    if (scope['kind'] !== 'BOUNDED_WITNESS') errors.push('$.boundedEvidenceScope.kind must be BOUNDED_WITNESS');
    if (typeof scope['completeDatasetReverified'] !== 'boolean') {
      errors.push('$.boundedEvidenceScope.completeDatasetReverified must be a boolean');
    }
    const prior = validateEvidenceRef(scope['priorAcceptanceRef']);
    for (const error of prior.ok ? [] : prior.errors) {
      errors.push(`$.boundedEvidenceScope.priorAcceptanceRef: ${error}`);
    }
  }
  const dependencies = closed['dependencies'];
  if (!Array.isArray(dependencies)) {
    errors.push('$.dependencies must be an array');
  } else {
    dependencies.forEach((dependency, index) => {
      const validation = validateDependencyResult(dependency);
      for (const error of validation.ok ? [] : validation.errors) {
        errors.push(`$.dependencies[${index}]: ${error}`);
      }
    });
  }
  const gaps = closed['datasetKnownGaps'];
  if (!Array.isArray(gaps)) {
    errors.push('$.datasetKnownGaps must be an array');
  } else {
    gaps.forEach((gap, index) => {
      const validation = validateDatasetKnownGap(gap);
      for (const error of validation.ok ? [] : validation.errors) {
        errors.push(`$.datasetKnownGaps[${index}]: ${error}`);
      }
    });
  }
  const reasons = closed['blockingReasons'];
  if (!Array.isArray(reasons)) {
    errors.push('$.blockingReasons must be an array');
  } else {
    reasons.forEach((reason, index) => {
      const validation = validateBlockingReason(reason);
      for (const error of validation.ok ? [] : validation.errors) {
        errors.push(`$.blockingReasons[${index}]: ${error}`);
      }
    });
  }
  if (closed['factsComplete'] !== null && typeof closed['factsComplete'] !== 'boolean') {
    errors.push('$.factsComplete must be a boolean or null');
  }
  if (typeof closed['requestConstructed'] !== 'boolean') {
    errors.push('$.requestConstructed must be a boolean');
  }
  const unexecuted = closed['unexecutedRequest'];
  if (unexecuted !== null) {
    const unexecutedClosed = closedObject(
      unexecuted,
      ['fixtureId', 'fixtureSha256', 'fixtureInputRef'],
      '$.unexecutedRequest',
      errors,
    );
    if (unexecutedClosed !== null) {
      if (typeof unexecutedClosed['fixtureId'] !== 'string' || unexecutedClosed['fixtureId'].length === 0) {
        errors.push('$.unexecutedRequest.fixtureId must be a non empty string');
      }
      if (!isDigest(unexecutedClosed['fixtureSha256'])) {
        errors.push('$.unexecutedRequest.fixtureSha256 must be a 64 digit lowercase digest');
      }
      const ref = validateEvidenceRef(unexecutedClosed['fixtureInputRef']);
      for (const error of ref.ok ? [] : ref.errors) {
        errors.push(`$.unexecutedRequest.fixtureInputRef: ${error}`);
      }
    }
  }
  /* the derived fields are checked against each other, never believed */
  if (closed['requestConstructed'] === true && unexecuted === null) {
    errors.push('$.requestConstructed may only be true with an unexecuted request');
  }
  if (closed['requestConstructed'] === false && unexecuted !== null) {
    errors.push('$.requestConstructed may not be false with an unexecuted request');
  }
  if (closed['state'] === 'SYNTHETIC_REQUEST_VALIDATED' && closed['requestConstructed'] !== true) {
    errors.push('$.state SYNTHETIC_REQUEST_VALIDATED requires a constructed unexecuted request');
  }
  if (closed['state'] !== 'SYNTHETIC_REQUEST_VALIDATED' && unexecuted !== null) {
    errors.push('$.unexecutedRequest is only allowed in the synthetic state');
  }
  if (closed['factsComplete'] === true && Array.isArray(reasons)) {
    const factReasons = reasons.filter(
      (reason) =>
        typeof reason === 'object' &&
        reason !== null &&
        FACT_AFFECTING_REASON_CODES.includes((reason as Record<string, unknown>)['code'] as ReasonCode),
    );
    if (factReasons.length > 0) {
      errors.push('$.factsComplete may not be true while a fact affecting reason is recorded');
    }
  }
  for (const [key, expected] of [['sourceManifestSha256', FROZEN_INPUT_MANIFEST_SHA256], ['sourceAcceptanceSha256', FROZEN_PRIOR_ACCEPTANCE_SHA256], ['dataSnapshotSealSha256', FROZEN_DATA_SEAL_SHA256]]) {
    if (closed[key] !== expected) errors.push(`${key} does not bind frozen source`);
  }
  const fullDenominatorRecord = closed['fullDatasetDenominator'] as Record<string, unknown> | null;
  if (fullDenominatorRecord?.['dataUnits'] !== 2602 || fullDenominatorRecord?.['symbols'] !== 100 || fullDenominatorRecord?.['sessions'] !== 5099 || fullDenominatorRecord?.['canonicalRows'] !== 5631739) errors.push('full dataset fullDenominatorRecord cannot shrink');
  if (typeof unexecuted === 'object' && unexecuted !== null) {
    const u = unexecuted as Record<string, unknown>;
    const id = u['fixtureId'] as string;
    const ref = u['fixtureInputRef'] as Record<string, unknown> | null;
    if (!Object.prototype.hasOwnProperty.call(FROZEN_FIXTURE_SHA256, id) || u['fixtureSha256'] !== FROZEN_FIXTURE_SHA256[id] || ref?.['inputPath'] !== FROZEN_FIXTURE_PATH[id] || ref?.['inputSha256'] !== FROZEN_FIXTURE_SHA256[id]) errors.push('unexecuted fixture identity is not frozen');
  }
  const bounded = closed['boundedEvidenceScope'] as Record<string, unknown> | null;
  if (bounded?.['completeDatasetReverified'] !== false) errors.push('bounded evidence cannot claim full dataset reverified');
  if (closed['state'] === 'SYNTHETIC_REQUEST_VALIDATED' && (closed['profile'] !== 'SYNTHETIC_FIXTURE_ONLY' || closed['factsComplete'] !== null)) errors.push('synthetic state/profile/factsComplete mismatch');
  if (closed['profile'] !== 'SYNTHETIC_FIXTURE_ONLY' && closed['requestConstructed'] !== false) errors.push('historical request cannot be constructed');
  if (errors.length === 0 && Array.isArray(closed['dependencies'])) {
    const seen = new Set<string>();
    for (const raw of closed['dependencies'] as unknown[]) {
      if (typeof raw !== 'object' || raw === null) continue;
      const d = raw as DependencyResult;
      if (d.dependencyKey !== dependencyKeyOf(d.axis, d.symbol, d.sessionDate, d.actionKey, d.usage) || seen.has(d.dependencyKey)) errors.push('dependency tuple/key/uniqueness mismatch');
      seen.add(d.dependencyKey);
      if (closed['factsComplete'] === true && !['SATISFIED', 'PROVEN_NOT_APPLICABLE', 'DEFERRED'].includes(d.status)) errors.push('factsComplete contradicts dependency');
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as AdmissionResult };
}

/**
 * Check that one dependency evidence is closed and self consistent.
 *
 * The rules are the frozen ones: the tuple is a tuple, an UNKNOWN carries a reason and no
 * payload, an OBSERVED or a DERIVED value carries a closed reference, a PROVEN_NOT_APPLICABLE
 * carries a closed proof, a DEFERRED carries a verifiable effective date, and a payload is a
 * finite JSON value that is not an empty object.
 */
/** Closed payload fields from the accepted ER0 data-unit vocabulary; no new economic fields. */
const PAYLOAD_FIELDS: Readonly<Record<AdmissionAxis, readonly string[]>> = {
  pit_membership: ['isMember', 'universeId', 'constituentWeight'],
  industry_classification: ['groupId', 'groupName', 'classificationStandard'],
  qfq_daily_bars: ['date', 'open', 'high', 'low', 'close', 'volume'],
  raw_daily_bars: ['date', 'open', 'high', 'low', 'close', 'volume'],
  trading_calendar: ['date', 'isOpen', 'sessionIndex'],
  listing_status: ['status', 'listingDate', 'delistingDate'],
  st_risk_warning: ['isSt', 'label'],
  suspension_resume: ['status', 'allowedActions'],
  price_limit_status: ['upperLimit', 'lowerLimit', 'status', 'allowedActions'],
  dated_order_lot_rule: ['board', 'buyLotSize', 'sellLotSize', 'oddLotSellAllowed', 'effectiveFrom', 'effectiveTo'],
  dated_price_limit_rule: ['tickSize', 'upperRate', 'lowerRate', 'effectiveFrom', 'effectiveTo'],
  dated_regulatory_fee_schedule: ['commissionRate', 'minCommissionCny', 'transferFeeRate', 'stampDutySellRate', 'effectiveFrom', 'effectiveTo', 'currency'],
  company_actions: ['actionId', 'actionType', 'announcementDate', 'recordDate', 'exDate', 'payDate', 'cashPerShare', 'shareRatio'],
  benchmark_b0: ['date', 'open', 'high', 'low', 'close'],
  benchmark_b1: ['date', 'open', 'high', 'low', 'close'],
  benchmark_p0_diagnostic: ['date', 'open', 'high', 'low', 'close'],
};

function checkEconomicPayload(axis: AdmissionAxis, value: unknown, errors: string[]): void {
  const fields = PAYLOAD_FIELDS[axis];
  if (fields === undefined) return;
  const payload = closedObject(value, fields, '$.payload', errors);
  if (payload === null) return;
  const strings = new Set(['status', 'label', 'board', 'currency', 'universeId', 'groupId', 'groupName', 'classificationStandard', 'actionId', 'actionType']);
  const dates = new Set(['date', 'listingDate', 'delistingDate', 'effectiveFrom', 'effectiveTo', 'announcementDate', 'recordDate', 'exDate', 'payDate']);
  const nullable = new Set(['constituentWeight', 'sessionIndex', 'listingDate', 'delistingDate', 'isSt', 'label', 'upperLimit', 'lowerLimit', 'upperRate', 'lowerRate', 'effectiveTo', 'announcementDate', 'recordDate', 'exDate', 'payDate']);
  for (const field of fields) {
    const v = payload[field];
    if (v === null && nullable.has(field)) continue;
    if (dates.has(field)) {
      if (!isCalendarDate(v)) errors.push(`$.payload.${field} must be a supported date`);
    } else if (strings.has(field)) {
      if (typeof v !== 'string' || (field !== 'label' && v.length === 0)) errors.push(`$.payload.${field} must be a supported string`);
    } else if (['isMember', 'isOpen', 'isSt', 'oddLotSellAllowed'].includes(field)) {
      if (typeof v !== 'boolean') errors.push(`$.payload.${field} must be boolean`);
    } else if (field === 'allowedActions') {
      if (!Array.isArray(v) || new Set(v).size !== v.length || v.some((x) => !['buy', 'hold', 'sell'].includes(x as string))) errors.push('$.payload.allowedActions must be unique supported actions');
    } else if (typeof v !== 'number' || !Number.isFinite(v) || (!['open', 'high', 'low', 'close'].includes(field) && v < 0)) {
      errors.push(`$.payload.${field} must be a supported finite number`);
    }
    if (['buyLotSize', 'sellLotSize'].includes(field) && (!Number.isSafeInteger(v) || Number(v) <= 0)) errors.push('lot sizes must be positive safe integers');
    if (field === 'sessionIndex' && (!Number.isSafeInteger(v) || Number(v) < 0)) errors.push('sessionIndex must be nonnegative safe integer');
    if (['upperLimit', 'lowerLimit', 'tickSize'].includes(field) && (typeof v !== 'number' || v <= 0)) errors.push('price limits and tick size must be positive');
  }
  const statuses: Partial<Record<AdmissionAxis, readonly string[]>> = {
    listing_status: ['NOT_YET_LISTED', 'LISTED', 'DELISTED', 'UNKNOWN'],
    suspension_resume: ['TRADABLE', 'SUSPENDED', 'RESUMED', 'UNKNOWN'],
    price_limit_status: ['LIMIT_UP', 'LIMIT_DOWN', 'WITHIN_LIMITS', 'UNKNOWN'],
  };
  if (statuses[axis] && !statuses[axis]?.includes(payload['status'] as string)) errors.push('unsupported payload status');
  if (axis === 'dated_regulatory_fee_schedule' && payload['currency'] !== 'CNY') errors.push('fee currency must be CNY');
}

export function validateDependencyEvidence(value: unknown): ParseOutcome<DependencyEvidence> {
  const errors: string[] = [];
  const allowed = [
    'dependencyKey',
    'axis',
    'symbol',
    'sessionDate',
    'actionKey',
    'usage',
    'origin',
    'valueKind',
    'payload',
    'unknownReason',
    'sourceRef',
    'availableAt',
    'effectiveFrom',
    'effectiveToExclusive',
    'applicability',
    'applicabilityProof',
  ];
  const closed = closedObject(value, allowed, '$', errors);
  if (closed === null) return { ok: false, errors };
  if (!isDigest(closed['dependencyKey'])) errors.push('$.dependencyKey must be a digest');
  if (typeof closed['axis'] !== 'string' || !ADMISSION_AXES.includes(closed['axis'] as AdmissionAxis)) {
    errors.push('$.axis must be one of the frozen axes');
  }
  if (typeof closed['usage'] !== 'string' || !DEPENDENCY_USAGES.includes(closed['usage'] as DependencyUsage)) {
    errors.push('$.usage must be one of the three frozen usages');
  }
  if (typeof closed['origin'] !== 'string' || !EVIDENCE_ORIGINS.includes(closed['origin'] as EvidenceOrigin)) {
    errors.push('$.origin must be one of the two frozen origins');
  }
  if (typeof closed['valueKind'] !== 'string' || !EVIDENCE_VALUE_KINDS.includes(closed['valueKind'] as EvidenceValueKind)) {
    errors.push('$.valueKind must be one of the three frozen value kinds');
  }
  if (typeof closed['applicability'] !== 'string' || !APPLICABILITY_VALUES.includes(closed['applicability'] as Applicability)) {
    errors.push('$.applicability must be one of the three frozen applicability values');
  }
  if (closed['symbol'] !== null && !isSymbolCode(closed['symbol'])) {
    errors.push('$.symbol must be null or a six digit stock code');
  }
  if (closed['sessionDate'] !== null && !isCalendarDate(closed['sessionDate'])) {
    errors.push('$.sessionDate must be null or a real calendar date');
  }
  if (closed['actionKey'] !== null && (typeof closed['actionKey'] !== 'string' || closed['actionKey'].length === 0)) {
    errors.push('$.actionKey must be null or a non empty string');
  }
  if (closed['valueKind'] === 'UNKNOWN') {
    if (typeof closed['unknownReason'] !== 'string' || closed['unknownReason'].length === 0) {
      errors.push('$.unknownReason must be a non empty reason');
    }
    if (closed['payload'] !== null) errors.push('$.payload must be null for an UNKNOWN value');
  }
  if (closed['valueKind'] === 'OBSERVED' || closed['valueKind'] === 'DERIVED') {
    if (closed['sourceRef'] === null) {
      errors.push('$.sourceRef must be a reference for an OBSERVED or a DERIVED value');
    } else {
      const ref = validateEvidenceRef(closed['sourceRef']);
      for (const error of ref.ok ? [] : ref.errors) errors.push(`$.sourceRef: ${error}`);
    }
  }
  if (closed['applicability'] === 'PROVEN_NOT_APPLICABLE') {
    if (closed['applicabilityProof'] === null) {
      errors.push('$.applicabilityProof must be present for a PROVEN_NOT_APPLICABLE value');
    } else {
      const proof = validateEvidenceRef(closed['applicabilityProof']);
      for (const error of proof.ok ? [] : proof.errors) errors.push(`$.applicabilityProof: ${error}`);
    }
  }
  if (closed['applicability'] === 'DEFERRED') {
    if (!isCalendarDate(closed['effectiveFrom'])) {
      errors.push('$.effectiveFrom must be a real date for a DEFERRED value');
    }
  }
  if (closed['availableAt'] !== null && !isCanonicalInstant(closed['availableAt'])) {
    errors.push('$.availableAt must be a canonical UTC instant');
  }
  if (closed['effectiveFrom'] !== null && !isCalendarDate(closed['effectiveFrom'])) {
    errors.push('$.effectiveFrom must be a real calendar date');
  }
  if (closed['effectiveToExclusive'] !== null && !isCalendarDate(closed['effectiveToExclusive'])) {
    errors.push('$.effectiveToExclusive must be a real calendar date');
  }
  if (
    closed['effectiveFrom'] !== null &&
    closed['effectiveToExclusive'] !== null &&
    isCalendarDate(closed['effectiveFrom']) &&
    isCalendarDate(closed['effectiveToExclusive']) &&
    !(closed['effectiveFrom'] as string < (closed['effectiveToExclusive'] as string))
  ) {
    errors.push('$.effectiveToExclusive must be later than $.effectiveFrom');
  }
  const payload = closed['payload'];
  if (payload !== null) {
    if (!isFiniteJsonValue(payload)) {
      errors.push('$.payload must not hold a non finite number');
    } else if (
      typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 0
    ) {
      errors.push('$.payload must not be an empty object');
    }
  }
  if (closed['valueKind'] !== 'UNKNOWN') {
    if (closed['unknownReason'] !== null) errors.push('observed/derived reason must be null');
    checkEconomicPayload(closed['axis'] as AdmissionAxis, closed['payload'], errors);
  }
  for (const field of ['sourceRef', 'applicabilityProof']) {
    if (closed[field] !== null) {
      const ref = validateEvidenceRef(closed[field]);
      if (!ref.ok) errors.push(...ref.errors.map((x) => `${field}: ${x}`));
    }
  }
  if (errors.length === 0 && ADMISSION_AXES.includes(closed['axis'] as AdmissionAxis) && DEPENDENCY_USAGES.includes(closed['usage'] as DependencyUsage) && closed['dependencyKey'] !== dependencyKeyOf(closed['axis'] as AdmissionAxis, closed['symbol'] as string | null, closed['sessionDate'] as string | null, closed['actionKey'] as string | null, closed['usage'] as DependencyUsage)) errors.push('dependency key does not bind tuple');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: closed as unknown as DependencyEvidence };
}
