/**
 * PHASE31-DATA-ADAPTER — the closed contracts of the offline data adapter.
 *
 * Every shape of this stage is CLOSED: an unknown key, a missing key and a wrong type are
 * refusals. The module owns the schemas and the validators only; it owns no data semantics,
 * no parsing and no coverage, so the producer and the independent verifier may both import
 * it without sharing an implementation.
 */

import { createHash } from 'node:crypto';

import {
  canonicalDigest,
  canonicalJson,
} from '../contract/canonical.js';
import {
  ELG_ER0_DATA_AXES,
  ELG_ER0_DATA_ADJUST_TYPES,
  ELG_ER0_DATA_EVIDENCE_PROFILES,
  ELG_ER0_DATA_EXPOSURE_STATUSES,
  ELG_ER0_DATA_GRADES,
  ELG_ER0_DATA_VALUE_KINDS,
  buildDataUnitSchema,
} from '../contract/data-units.js';
import { buildFrozenSchemas } from '../contract/schemas.js';
import { validateAgainstSchema } from '../contract/json-schema.js';
import { validateDataUnitRelations } from '../contract/validation.js';

/** The stage identifier of this stage. */
export const PHASE31_STAGE_ID = 'PHASE31-DATA-ADAPTER';

/** The attempt identifier of this stage. */
export const PHASE31_ATTEMPT = 'C0';

/** The parser version of the producer and of the verifier. */
export const PHASE31_PARSER_VERSION = 'phase31.data.v1';

/** The canonical order of the sixteen ER0 data axes. */
export const PHASE31_AXIS_ORDER: readonly string[] = Object.freeze([...ELG_ER0_DATA_AXES]);

/** The schema identifier of the SDK envelope. */
export const PHASE31_ENVELOPE_SCHEMA = 'phase31.sdk-envelope.v1';

/** The pinned SDK package version. */
export const PHASE31_SDK_PACKAGE_VERSION = '0.9.1';

/** The pinned SDK module version. */
export const PHASE31_SDK_MODULE_VERSION = '00.9.10';

/** The source kind of every envelope of this stage: the data is a fixture. */
export const PHASE31_SOURCE_KIND = 'FIXTURE';

/** The ER0 data-unit schema version that every unit carries. */
export const PHASE31_ER0_SCHEMA_VERSION = 'fams.elg-risk-frontier.er0.v1';

/** The ER0 strategy identity that every unit carries. */
export const PHASE31_STRATEGY_ID = 'equity_leader_grid_backtest_v1';

/** The first day of the fixed target window. */
export const PHASE31_TARGET_START = '2005-11-01';

/** The last day of the fixed target window. */
export const PHASE31_TARGET_END = '2026-10-28';

/** The first report month. */
export const PHASE31_REPORT_FROM = '2006-11';

/** The last report month. */
export const PHASE31_REPORT_TO = '2026-10';

/** The number of report months of the fixed window. */
export const PHASE31_REPORT_MONTH_COUNT = 240;

/** The number of symbols of the diagnostic universe. */
export const PHASE31_SYMBOL_COUNT = 100;

/** The number of groups of the diagnostic universe. */
export const PHASE31_GROUP_COUNT = 13;

/** The number of logical units of the request denominator. */
export const PHASE31_LOGICAL_UNIT_COUNT = 2601;

/** The wire exchange budget of one attempt. */
export const PHASE31_WIRE_BUDGET = 10000;

/** The maximum number of retry attempts of one exchange. */
export const PHASE31_MAX_RETRIES = 2;

/** The backoff of the retry attempts, in milliseconds, for the injected clock. */
export const PHASE31_RETRY_BACKOFF_MS: readonly number[] = Object.freeze([5_000, 20_000]);

/** The exchange timeout in milliseconds. */
export const PHASE31_EXCHANGE_TIMEOUT_MS = 40_000;

/** The maximum byte length of one JSONL row. */
export const PHASE31_MAX_ROW_BYTES = 1024 * 1024;

/** The maximum byte length of one shard. */
export const PHASE31_MAX_SHARD_BYTES = 64 * 1024 * 1024;

/** The maximum byte length of the read buffer of a stream. */
export const PHASE31_MAX_READ_BUFFER_BYTES = 16 * 1024 * 1024;

/** The maximum byte length of the bounded per-symbol raw cache. */
export const PHASE31_MAX_SYMBOL_CACHE_BYTES = 32 * 1024 * 1024;

/** The internal work disk budget of one job. */
export const PHASE31_DISK_BUDGET_BYTES = 24 * 1024 * 1024 * 1024;

/** The fixed provider prefix of a Shanghai code. */
export const PHASE31_PROVIDER_PREFIX_SH = 'sh.';

/** The fixed leading digits of a Shenzhen code. */
export const PHASE31_PROVIDER_PREFIXES_SZ: readonly string[] = Object.freeze(['0', '3']);

/** The frozen observation time of the synthetic fixtures. */
export const PHASE31_FIXTURE_OBSERVATION_TIME = '2026-11-05T00:00:00.000Z';

/** The refusal of an input that is not trusted. */
export class Phase31ContractError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`CONTRACT_REJECTED ${rule}: ${detail}`);
    this.name = 'Phase31ContractError';
  }
}

/** One closed-field validator. */
export interface Phase31FieldSpec {
  readonly type: 'string' | 'integer' | 'boolean' | 'array' | 'object' | 'number' | 'any';
  readonly required: boolean;
  readonly nullable?: boolean;
  readonly enum?: readonly string[];
}

/**
 * Validate one object against a closed field set.
 *
 * The function is the mechanical enforcement of the closed schemas: an unknown key, a
 * missing required key and a wrong type are all refusals.
 */
export function phase31ValidateClosed(
  value: unknown,
  fields: Readonly<Record<string, Phase31FieldSpec>>,
  where: string,
): readonly string[] {
  const failures: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [`${where} is not an object`];
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    if (fields[key] === undefined) {
      failures.push(`${where} carries the unknown field ${key}`);
    }
  }
  for (const [key, field] of Object.entries(fields)) {
    const observed = record[key];
    if (observed === undefined) {
      if (field.required) failures.push(`${where} misses the field ${key}`);
      continue;
    }
    if (observed === null) {
      if (field.nullable !== true) failures.push(`${where}.${key} may not be null`);
      continue;
    }
    const actual = Array.isArray(observed)
      ? 'array'
      : typeof observed === 'number'
        ? Number.isInteger(observed)
          ? 'integer'
          : 'number'
        : typeof observed === 'object'
          ? 'object'
          : typeof observed;
    if (field.type === 'any') continue;
    if (actual !== field.type) {
      failures.push(`${where}.${key} is a ${actual} instead of a ${field.type}`);
      continue;
    }
    if (field.enum !== undefined && !field.enum.includes(observed as string)) {
      failures.push(`${where}.${key} is not one of the frozen values`);
    }
  }
  return failures;
}

/** The closed fields of one SDK envelope. */
export const PHASE31_ENVELOPE_FIELDS: Readonly<Record<string, Phase31FieldSpec>> = Object.freeze({
  logicalId: { type: 'string', required: true },
  method: { type: 'string', required: true },
  args: { type: 'object', required: true },
  packageVersion: { type: 'string', required: true },
  moduleVersion: { type: 'string', required: true },
  attemptId: { type: 'string', required: true },
  observationTime: { type: 'string', required: true },
  fields: { type: 'array', required: true },
  rows: { type: 'array', required: true },
  pages: { type: 'array', required: true },
  status: { type: 'string', required: true },
  errorCode: { type: 'string', required: true },
  errorMessage: { type: 'string', required: true },
  sourceKind: { type: 'string', required: true },
});

/** The closed fields of one envelope page. */
export const PHASE31_PAGE_FIELDS: Readonly<Record<string, Phase31FieldSpec>> = Object.freeze({
  pageNumber: { type: 'integer', required: true },
  rowCount: { type: 'integer', required: true },
  wireReservationId: { type: 'string', required: true },
  complete: { type: 'boolean', required: true },
  errorCode: { type: 'string', required: true },
});

/** The closed statuses of an envelope. */
export const PHASE31_ENVELOPE_STATUSES: readonly string[] = Object.freeze([
  'SUCCESS',
  'VERIFIED_EMPTY',
  'INCOMPLETE',
  'FAILED',
]);

/** Validate one SDK envelope. */
export function phase31ValidateEnvelope(value: unknown): readonly string[] {
  const failures: string[] = [...phase31ValidateClosed(value, PHASE31_ENVELOPE_FIELDS, 'the envelope')];
  if (failures.length > 0) return failures;
  const record = value as Record<string, unknown>;
  if (!PHASE31_ENVELOPE_STATUSES.includes(record['status'] as string)) {
    failures.push(`the envelope carries the unknown status ${String(record['status'])}`);
  }
  if (record['sourceKind'] !== PHASE31_SOURCE_KIND) {
    failures.push(`the envelope carries the source kind ${String(record['sourceKind'])}`);
  }
  if (record['packageVersion'] !== PHASE31_SDK_PACKAGE_VERSION) {
    failures.push(`the envelope carries the package version ${String(record['packageVersion'])}`);
  }
  if (record['moduleVersion'] !== PHASE31_SDK_MODULE_VERSION) {
    failures.push(`the envelope carries the module version ${String(record['moduleVersion'])}`);
  }
  const pages = record['pages'] as readonly unknown[];
  for (const [index, page] of pages.entries()) {
    failures.push(...phase31ValidateClosed(page, PHASE31_PAGE_FIELDS, `the page ${index}`));
  }
  if (failures.length > 0) return failures;
  // The identity of the envelope is the digest of its method and its arguments: an envelope
  // whose identity does not match its request is a refusal.
  const method = record['method'] as string;
  const args = record['args'] as Record<string, unknown>;
  failures.push(...phase31ValidateRequest(method, args));
  if (record['logicalId'] !== phase31LogicalId(method, args)) {
    failures.push('the envelope carries a logical id that is not the digest of its method and args');
  }
  // The pages are closed against each other: the numbering starts at one and it is
  // consecutive, every page carries a reservation, the row counts add up to the rows of the
  // envelope and only the last page may be complete.
  let pageRows = 0;
  for (const [index, page] of pages.entries()) {
    const fields = page as Record<string, unknown>;
    if (fields['pageNumber'] !== index + 1) {
      failures.push(`the page ${String(index)} carries the number ${String(fields['pageNumber'])}`);
    }
    if (
      typeof fields['wireReservationId'] !== 'string' ||
      (fields['wireReservationId'] as string).length === 0
    ) {
      failures.push(`the page ${String(index)} carries no wire reservation`);
    }
    if (
      typeof fields['rowCount'] !== 'number' ||
      !Number.isSafeInteger(fields['rowCount']) ||
      fields['rowCount'] < 0
    ) {
      failures.push(`the page ${String(index)} carries a non-integer row count`);
    } else {
      pageRows += fields['rowCount'] as number;
    }
    const successful = record['status'] === 'SUCCESS' || record['status'] === 'VERIFIED_EMPTY';
    const shouldComplete = successful && index === pages.length - 1;
    if (fields['complete'] !== shouldComplete) {
      failures.push(`the page ${String(index)} carries a wrong completion flag`);
    }
    if (successful && fields['errorCode'] !== '0') {
      failures.push(`the successful page ${String(index)} carries a non-zero error code`);
    }
  }
  const envelopeRows = record['rows'] as readonly unknown[];
  if (pageRows !== envelopeRows.length) {
    failures.push(
      `the pages carry ${String(pageRows)} rows instead of ${String(envelopeRows.length)}`,
    );
  }
  // The status is closed against the pages, the rows and the error code.
  const status = record['status'] as string;
  const errorCode = record['errorCode'] as string;
  if (status === 'SUCCESS') {
    if (pages.length === 0) failures.push('a successful envelope carries no page');
    if (errorCode !== '0') failures.push('a successful envelope carries a non-zero error code');
    if (envelopeRows.length === 0) failures.push('a successful envelope carries no row');
  } else if (status === 'VERIFIED_EMPTY') {
    if (envelopeRows.length !== 0) failures.push('a verified empty envelope carries rows');
    if (errorCode !== '0') failures.push('a verified empty envelope carries a non-zero error code');
    if (pages.length === 0) failures.push('a verified empty envelope carries no page');
  } else if (status === 'INCOMPLETE') {
    if (pages.length === 0) failures.push('an incomplete envelope carries no page');
    if (pages.length > 0) {
      const last = pages[pages.length - 1] as Record<string, unknown>;
      if (last['complete'] === true) {
        failures.push('an incomplete envelope carries a complete last page');
      }
    }
  } else if (status === 'FAILED') {
    if (errorCode === '0') failures.push('a failed envelope carries the zero error code');
    if (pages.length > 0) {
      const last = pages[pages.length - 1] as Record<string, unknown>;
      if (last['complete'] === true) {
        failures.push('a failed envelope carries a complete last page');
      }
    }
  }
  const fields = record['fields'] as readonly unknown[];
  if (
    fields.some((field) => typeof field !== 'string' || field.length === 0) ||
    new Set(fields).size !== fields.length
  ) {
    failures.push('the envelope carries invalid or duplicate field names');
  }
  for (const [rowIndex, row] of (record['rows'] as readonly unknown[]).entries()) {
    if (!Array.isArray(row)) {
      failures.push(`the row ${rowIndex} is not an array`);
      continue;
    }
    if (row.length !== fields.length) {
      failures.push(`the row ${rowIndex} carries ${row.length} values instead of ${fields.length}`);
    }
    for (const cell of row) {
      if (typeof cell !== 'string') {
        failures.push(`the row ${rowIndex} carries a non-string cell`);
        break;
      }
    }
  }
  return failures;
}

/**
 * The closed argument set of every method of the stage.
 *
 * The arguments of a request are a closed set: an unknown argument, a missing argument and
 * a wrong value are refusals before the exchange happens.
 */
export const PHASE31_REQUEST_ARGUMENTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  query_trade_dates: Object.freeze(['start_date', 'end_date']),
  query_stock_basic: Object.freeze(['code']),
  query_history_k_data_plus: Object.freeze([
    'code',
    'fields',
    'start_date',
    'end_date',
    'frequency',
    'adjustflag',
  ]),
  query_adjust_factor: Object.freeze(['code', 'start_date', 'end_date']),
  query_dividend_data: Object.freeze(['code', 'year', 'yearType']),
});

/** The frozen methods of the stage. */
export const PHASE31_METHODS: readonly string[] = Object.freeze([
  'query_trade_dates',
  'query_stock_basic',
  'query_history_k_data_plus',
  'query_adjust_factor',
  'query_dividend_data',
]);

/** The frozen history fields of the stage. */
export const PHASE31_REQUEST_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/**
 * Validate the arguments of one request.
 *
 * The validation is closed: the method must be one of the frozen methods, the arguments
 * must be exactly the frozen set of the method and their values must be the frozen values.
 */
export function phase31ValidateRequest(
  method: string,
  args: Readonly<Record<string, unknown>>,
): readonly string[] {
  const failures: string[] = [];
  const allowed = Object.hasOwn(PHASE31_REQUEST_ARGUMENTS, method)
    ? PHASE31_REQUEST_ARGUMENTS[method] : undefined;
  if (allowed === undefined) {
    failures.push(`the request carries the unknown method ${method}`);
    return failures;
  }
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return ['the request arguments must be an object'];
  }
  for (const key of Object.keys(args).sort()) {
    if (!allowed.includes(key)) {
      failures.push(`the request ${method} carries the unknown argument ${key}`);
    }
  }
  for (const key of allowed) {
    if (args[key] === undefined) {
      failures.push(`the request ${method} misses the argument ${key}`);
    } else if (typeof args[key] !== 'string') {
      failures.push(`the request ${method} carries a non-string argument ${key}`);
    }
  }
  const code = args['code'];
  if (code !== undefined && typeof code === 'string' && !/^(sh|sz)\.[0-9]{6}$/u.test(code)) {
    failures.push(`the request ${method} carries the provider code ${code}`);
  }
  const dates = ['start_date', 'end_date'];
  for (const key of dates) {
    const value = args[key];
    if (value !== undefined && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value))) {
      failures.push(`the request ${method} carries the invalid date ${key}`);
    }
    const expected = key === 'start_date' ? PHASE31_TARGET_START : PHASE31_TARGET_END;
    if (allowed.includes(key) && value !== expected) {
      failures.push(`the request ${method} carries another frozen window ${key}`);
    }
  }
  if (method === 'query_history_k_data_plus') {
    if (args['fields'] !== PHASE31_REQUEST_HISTORY_FIELDS) {
      failures.push('the history request carries another field list');
    }
    if (args['frequency'] !== 'd') {
      failures.push('the history request carries another frequency');
    }
    if (args['adjustflag'] !== '2' && args['adjustflag'] !== '3') {
      failures.push('the history request carries another adjust flag');
    }
  }
  if (method === 'query_dividend_data') {
    const year = args['year'];
    if (typeof year !== 'string' || !/^\d{4}$/u.test(year)) {
      failures.push('the dividend request carries an invalid year');
    } else if (Number(year) < 2005 || Number(year) > 2026) {
      failures.push(`the dividend request carries the year ${year}`);
    }
    if (args['yearType'] !== 'report') {
      failures.push('the dividend request carries another year type');
    }
  }
  return failures;
}

/**
 * The content hash of one successful envelope.
 *
 * The hash covers the fact and it excludes the attempt, the observation time and the
 * reservation and the page metadata, so the same logical fact hashes identically in two
 * different attempts.
 */
export function phase31ResponseContentSha256(envelope: {
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
}): string {
  return canonicalDigest({
    method: envelope.method,
    args: envelope.args,
    fields: envelope.fields,
    rows: envelope.rows,
    status: envelope.status,
    errorCode: envelope.errorCode,
  });
}

/** The logical identity of one request unit. */
export function phase31LogicalId(method: string, args: Record<string, unknown>): string {
  return canonicalDigest({ method, args });
}

/** The canonical bytes of one value: the canonical JSON and the final line feed. */
export function phase31CanonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
}

/** The canonical digest of one value. */
export function phase31CanonicalDigest(value: unknown): string {
  return canonicalDigest(value);
}

/**
 * The physical digest of the canonical file bytes of one value.
 *
 * The digest covers the canonical JSON and the final line feed, so it is the digest of the
 * file that the stage writes.
 */
export function phase31CanonicalFileDigest(value: unknown): string {
  return createHash('sha256').update(phase31CanonicalBytes(value)).digest('hex');
}

/** The canonical JSON of one value. */
export function phase31CanonicalJson(value: unknown): string {
  return canonicalJson(value);
}

/** The closed fields of one data unit. */
export const PHASE31_DATA_UNIT_FIELDS: Readonly<Record<string, Phase31FieldSpec>> = Object.freeze({
  schemaVersion: { type: 'string', required: true },
  strategyId: { type: 'string', required: true },
  unitId: { type: 'string', required: true },
  axis: { type: 'string', required: true },
  symbol: { type: 'string', required: false, nullable: true },
  sessionDate: { type: 'string', required: false, nullable: true },
  adjustType: { type: 'string', required: true },
  observationTime: { type: 'string', required: true },
  effectiveTime: { type: 'string', required: true },
  valueKind: { type: 'string', required: true },
  grade: { type: 'string', required: true },
  evidenceProfile: { type: 'string', required: true },
  exposureStatus: { type: 'string', required: true },
  sourcePath: { type: 'string', required: true },
  sourceSha256: { type: 'string', required: true },
  parserVersion: { type: 'string', required: true },
  unknownReason: { type: 'string', required: false, nullable: true },
  payload: { type: 'object', required: false, nullable: true },
});

/** The frozen ER0 data-unit JSON schema of this stage. */
export const PHASE31_DATA_UNIT_JSON_SCHEMA: unknown = (() => {
  const frozen = buildFrozenSchemas(PHASE31_ER0_SCHEMA_VERSION).find(
    (entry) => entry.schemaName === 'data-unit',
  );
  if (frozen === undefined) {
    throw new Phase31ContractError('schema', 'the frozen ER0 schema has no data-unit member');
  }
  return frozen.schema;
})();

/** The frozen ER0 data-unit schema manifest of this stage. */
export const PHASE31_DATA_UNIT_SCHEMA_MANIFEST = buildDataUnitSchema({
  schemaVersion: PHASE31_ER0_SCHEMA_VERSION,
  strategyId: PHASE31_STRATEGY_ID,
  campaignId: 'elg-risk-frontier',
  stageId: PHASE31_STAGE_ID,
  attempt: PHASE31_ATTEMPT,
  permissions: Object.freeze({
    canCreateOrder: false,
    networkAcquisitionAllowed: false,
    performanceCalculationAllowed: false,
    productionAccessAllowed: false,
  }),
});

/** One data unit of this stage. */
export interface Phase31DataUnit {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly unitId: string;
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  readonly observationTime: string;
  readonly effectiveTime: string;
  readonly valueKind: string;
  readonly grade: string;
  readonly evidenceProfile: string;
  readonly exposureStatus: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly parserVersion: string;
  readonly unknownReason: string | null;
  readonly payload: Record<string, unknown> | null;
}

/**
 * Build one data unit.
 *
 * The unit carries the two ER0 envelope fields, the closed ER0 field set and the identity
 * that the contract fixes. No private diagnostic field is ever added.
 */
export function phase31BuildDataUnit(input: {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  readonly observationTime: string;
  readonly effectiveTime: string;
  readonly valueKind: string;
  readonly grade: string;
  readonly evidenceProfile: string;
  readonly exposureStatus: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly unknownReason: string | null;
  readonly payload: Record<string, unknown> | null;
  readonly actionKey?: string | null;
}): Phase31DataUnit {
  if (!ELG_ER0_DATA_AXES.includes(input.axis as never)) {
    throw new Phase31ContractError('axis', `the axis ${input.axis} is not an ER0 axis`);
  }
  if (!ELG_ER0_DATA_ADJUST_TYPES.includes(input.adjustType as never)) {
    throw new Phase31ContractError('adjust', `the adjust type ${input.adjustType} is not an ER0 adjust type`);
  }
  if (!ELG_ER0_DATA_VALUE_KINDS.includes(input.valueKind as never)) {
    throw new Phase31ContractError('value-kind', `the value kind ${input.valueKind} is not an ER0 value kind`);
  }
  if (!ELG_ER0_DATA_GRADES.includes(input.grade as never)) {
    throw new Phase31ContractError('grade', `the grade ${input.grade} is not an ER0 grade`);
  }
  if (!ELG_ER0_DATA_EVIDENCE_PROFILES.includes(input.evidenceProfile as never)) {
    throw new Phase31ContractError(
      'evidence-profile',
      `the evidence profile ${input.evidenceProfile} is not an ER0 evidence profile`,
    );
  }
  if (!ELG_ER0_DATA_EXPOSURE_STATUSES.includes(input.exposureStatus as never)) {
    throw new Phase31ContractError(
      'exposure-status',
      `the exposure status ${input.exposureStatus} is not an ER0 exposure status`,
    );
  }
  const unitId = phase31UnitId({
    axis: input.axis,
    symbol: input.symbol,
    sessionDate: input.sessionDate,
    adjustType: input.adjustType,
    actionKey: input.actionKey ?? null,
  });
  return Object.freeze({
    schemaVersion: PHASE31_ER0_SCHEMA_VERSION,
    strategyId: PHASE31_STRATEGY_ID,
    unitId,
    axis: input.axis,
    symbol: input.symbol,
    sessionDate: input.sessionDate,
    adjustType: input.adjustType,
    observationTime: input.observationTime,
    effectiveTime: input.effectiveTime,
    valueKind: input.valueKind,
    grade: input.grade,
    evidenceProfile: input.evidenceProfile,
    exposureStatus: input.exposureStatus,
    sourcePath: input.sourcePath,
    sourceSha256: input.sourceSha256,
    parserVersion: PHASE31_PARSER_VERSION,
    unknownReason: input.unknownReason,
    payload: input.payload,
  });
}

/**
 * The identity of one normalized unit.
 *
 * The identity is the axis, the symbol, the session date, the adjust type and the action key.
 * It is an identity and never a full ordering key.
 */
export function phase31UnitId(input: {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  readonly actionKey: string | null;
}): string {
  return canonicalDigest({
    axis: input.axis,
    symbol: input.symbol,
    sessionDate: input.sessionDate,
    adjustType: input.adjustType,
    actionKey: input.actionKey,
  });
}

/**
 * Validate one data unit against the frozen ER0 schema and its semantic relations.
 */
export function phase31ValidateDataUnit(value: unknown): readonly string[] {
  const failures: string[] = [...phase31ValidateClosed(value, PHASE31_DATA_UNIT_FIELDS, 'the data unit')];
  if (failures.length > 0) return failures;
  const schema = validateAgainstSchema(PHASE31_DATA_UNIT_JSON_SCHEMA, value);
  if (!schema.valid) {
    for (const error of schema.errors.slice(0, 4)) {
      failures.push(`${error.path} ${error.keyword}: ${error.message}`);
    }
  }
  // These are the frozen phase31 diagnostic schema invariants, not a shared normalizer.
  const unit = value as Record<string, unknown>;
  const unavailableAxes = ['pit_membership', 'industry_classification', 'price_limit_status',
    'dated_order_lot_rule', 'dated_price_limit_rule', 'dated_regulatory_fee_schedule', 'benchmark_b0', 'benchmark_b1'];
  if (unavailableAxes.includes(String(unit['axis'])) && (unit['valueKind'] !== 'UNKNOWN' || unit['payload'] !== null)) {
    failures.push('stage-policy: unavailable historical/formal axis must remain UNKNOWN');
  }
  if (unit['evidenceProfile'] !== 'DEVELOPMENT_REPLAY' || unit['exposureStatus'] !== 'EXPOSED') failures.push('stage-policy: fixture evidence cannot be promoted beyond DEVELOPMENT_REPLAY/EXPOSED');
  if (unit['grade'] !== (unit['valueKind'] === 'UNKNOWN' ? 'U' : 'C')) failures.push('stage-policy: diagnostic grade must be U for UNKNOWN and C otherwise');
  if (unit['valueKind'] === 'DERIVED' && unit['axis'] !== 'listing_status') failures.push('stage-policy: only listing status may be DERIVED');
  const relations = validateDataUnitRelations(value);
  if (!relations.ok) {
    failures.push(...relations.failures.slice(0, 4));
  }
  return failures;
}

/** The closed fields of one ledger record. */
export const PHASE31_LEDGER_FIELDS: Readonly<Record<string, Phase31FieldSpec>> = Object.freeze({
  seq: { type: 'integer', required: true },
  type: { type: 'string', required: true },
  logicalId: { type: 'string', required: true },
  attemptNo: { type: 'integer', required: true },
  requestHash: { type: 'string', required: true },
  wireReservationId: { type: 'string', required: false, nullable: true },
  envelopeSha256: { type: 'string', required: false, nullable: true },
  envelopePath: { type: 'string', required: false, nullable: true },
  responseContentSha256: { type: 'string', required: false, nullable: true },
  budgetBefore: { type: 'integer', required: true },
  budgetAfter: { type: 'integer', required: true },
  detail: { type: 'string', required: true },
  prevHash: { type: 'string', required: true },
  recordHash: { type: 'string', required: true },
});

/** The closed types of a ledger record. */
export const PHASE31_LEDGER_TYPES: readonly string[] = Object.freeze([
  'RESERVATION',
  'COMPLETION',
  'DUPLICATE',
  'CONFLICT',
  'FAILURE',
]);

/** Validate one ledger record. */
export function phase31ValidateLedgerRecord(value: unknown): readonly string[] {
  const failures: string[] = [...phase31ValidateClosed(value, PHASE31_LEDGER_FIELDS, 'the ledger record')];
  if (failures.length > 0) return failures;
  const record = value as Record<string, unknown>;
  if (!PHASE31_LEDGER_TYPES.includes(record['type'] as string)) {
    failures.push(`the ledger record carries the unknown type ${String(record['type'])}`);
  }
  return failures;
}

/** The closed fields of one request unit. */
export const PHASE31_REQUEST_FIELDS: Readonly<Record<string, Phase31FieldSpec>> = Object.freeze({
  logicalId: { type: 'string', required: true },
  method: { type: 'string', required: true },
  args: { type: 'object', required: true },
  orderKey: { type: 'string', required: true },
});

/** Validate one request unit. */
export function phase31ValidateRequestUnit(value: unknown): readonly string[] {
  const failures: string[] = [...phase31ValidateClosed(value, PHASE31_REQUEST_FIELDS, 'the request unit')];
  if (failures.length > 0) return failures;
  const record = value as Record<string, unknown>;
  const expected = phase31LogicalId(record['method'] as string, record['args'] as Record<string, unknown>);
  if (record['logicalId'] !== expected) {
    failures.push('the request unit carries a logical id that is not the digest of its method and args');
  }
  return failures;
}
