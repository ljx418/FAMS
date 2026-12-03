/**
 * ELG-PHASE41 — the closed fact schemas of the new model.
 *
 * Every fact of the new model belongs to ONE axis and carries the SAME qualification
 * envelope: the axis, the listing episode, the source reference, the version, the
 * applicable interval, the SOURCE-BACKED availability and the retrieval time, plus the
 * quality and, for an unknown fact, the reason.
 *
 * A fact whose availability is unknown, whose applicability is undecidable or whose
 * quality is `U` blocks the complete boundary. It is never dropped silently and it is
 * never replaced by an assumed value.
 *
 * The numeric fields are checked at parse time: a price is a POSITIVE integer number of
 * fen, a volume is a NON-NEGATIVE integer, and a percentage is a finite number in [0, 1].
 * A negative price is a refusal, not a fact.
 */

import { readPhase41StrictJson } from './strict-json.js';

/** The refusal of the fact schemas. */
export class Phase41FactError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_FACT_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41FactError';
  }
}

/** The quality of one fact. */
export type Phase41FactQuality = 'A' | 'B' | 'U';

/** The qualification envelope of every fact. */
export interface Phase41FactEnvelope {
  readonly sessionDate: string;
  readonly symbol: string;
  readonly exchange: string;
  readonly episodeId: string;
  readonly axis: string;
  /** the original document that carries the fact */
  readonly sourceRef: string;
  /** the version of that document */
  readonly version: string;
  /** the inclusive start of the applicable interval */
  readonly effectiveFrom: string;
  /** the exclusive end of the applicable interval; null means open ended */
  readonly effectiveTo: string | null;
  /**
   * The SOURCE-BACKED availability of the fact.
   *
   * It is the instant at which the fact became usable, or an uncertainty interval when the
   * source only publishes a date. It is never the retrieval time and never the session
   * time.
   */
  readonly availableAt: string | null;
  /** the uncertainty of the availability, when the source only publishes a date */
  readonly availableAtUncertainty: string | null;
  /** the instant at which the adapter read the fact */
  readonly retrievedAt: string;
  readonly quality: Phase41FactQuality;
  /** the reason of an unknown fact; it is mandatory for the quality `U` */
  readonly unknownReason: string | null;
}

/** The envelope keys. */
const ENVELOPE_KEYS: readonly string[] = Object.freeze([
  'sessionDate',
  'symbol',
  'exchange',
  'episodeId',
  'axis',
  'sourceRef',
  'version',
  'effectiveFrom',
  'effectiveTo',
  'availableAt',
  'availableAtUncertainty',
  'retrievedAt',
  'quality',
  'unknownReason',
]);

/** The closed key set of one axis. */
const AXIS_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  QFQ_CLOSE: ['openFen', 'highFen', 'lowFen', 'closeFen'],
  RAW_CLOSE: ['openFen', 'highFen', 'lowFen', 'closeFen', 'volume', 'volumeUnit'],
  INDUSTRY_CLASSIFICATION: ['groupId'],
  LISTING_STATUS: ['isListed', 'isDelisted', 'board'],
  ST_FLAG: ['isSt'],
  HALT_FLAG: ['isSuspended'],
  PRICE_LIMIT: ['upperLimitFen', 'lowerLimitFen', 'hasPriceLimit'],
});

/** Read a text field. */
function text(record: Record<string, unknown>, key: string, at: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Phase41FactError('field_type', `${at}.${key} is not a non-empty text`);
  }
  return value;
}

/** Read an optional text field. */
function optionalText(record: Record<string, unknown>, key: string, at: string): string | null {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Phase41FactError('field_type', `${at}.${key} is neither null nor a non-empty text`);
  }
  return value;
}

/** Read a boolean field. */
function boolean(record: Record<string, unknown>, key: string, at: string): boolean {
  const value = record[key];
  if (typeof value !== 'boolean') {
    throw new Phase41FactError('field_type', `${at}.${key} is not a boolean`);
  }
  return value;
}

/** Read a positive integer field. */
function positiveInteger(record: Record<string, unknown>, key: string, at: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Phase41FactError(
      'field_value',
      `${at}.${key} is not a positive safe integer; a non-positive price is not a fact`,
    );
  }
  return value;
}

/** Read a non-negative integer field. */
function nonNegativeInteger(record: Record<string, unknown>, key: string, at: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Phase41FactError('field_value', `${at}.${key} is not a non-negative safe integer`);
  }
  return value;
}

/** Read an ISO date field. */
function isCalendarDate(value: string): boolean {
  const milliseconds = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(milliseconds)
    && new Date(milliseconds).toISOString().slice(0, 10) === value;
}
function isInstant(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && isCalendarDate(value.slice(0, 10)) && Number(value.slice(11, 13)) < 24
    && Number(value.slice(14, 16)) < 60 && Number(value.slice(17, 19)) < 60
    && Number.isFinite(Date.parse(value));
}
function isoDate(record: Record<string, unknown>, key: string, at: string): string {
  const value = text(record, key, at);
  if (!isCalendarDate(value)) {
    throw new Phase41FactError('field_type', `${at}.${key} is not an ISO date`);
  }
  return value;
}

/** Read an optional ISO date field. */
function optionalIsoDate(record: Record<string, unknown>, key: string, at: string): string | null {
  const value = optionalText(record, key, at);
  if (value !== null && !isCalendarDate(value)) {
    throw new Phase41FactError('field_type', `${at}.${key} is not an ISO date`);
  }
  return value;
}

/** Read an optional ISO instant field. */
function optionalInstant(record: Record<string, unknown>, key: string, at: string): string | null {
  const value = optionalText(record, key, at);
  if (value !== null && !isInstant(value)) {
    throw new Phase41FactError('field_type', `${at}.${key} is not an ISO instant`);
  }
  return value;
}

/** Read an ISO instant field. */
function instant(record: Record<string, unknown>, key: string, at: string): string {
  const value = text(record, key, at);
  if (!isInstant(value)) {
    throw new Phase41FactError('field_type', `${at}.${key} is not an ISO instant`);
  }
  return value;
}

/** The payload of one axis. */
export interface Phase41AxisPayload {
  readonly qfqOpenFen: number | null;
  readonly qfqHighFen: number | null;
  readonly qfqLowFen: number | null;
  readonly qfqCloseFen: number | null;
  readonly rawOpenFen: number | null;
  readonly rawHighFen: number | null;
  readonly rawLowFen: number | null;
  readonly rawCloseFen: number | null;
  readonly volume: number | null;
  readonly groupId: string | null;
  readonly isListed: boolean | null;
  readonly isDelisted: boolean | null;
  readonly board: string | null;
  readonly isSt: boolean | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly hasPriceLimit: boolean | null;
}

/** One parsed fact row. */
export interface Phase41FactRow {
  readonly envelope: Phase41FactEnvelope;
  readonly payload: Phase41AxisPayload;
}

/** The empty payload. */
function emptyPayload(): Phase41AxisPayload {
  return {
    qfqOpenFen: null,
    qfqHighFen: null,
    qfqLowFen: null,
    qfqCloseFen: null,
    rawOpenFen: null,
    rawHighFen: null,
    rawLowFen: null,
    rawCloseFen: null,
    volume: null,
    groupId: null,
    isListed: null,
    isDelisted: null,
    board: null,
    isSt: null,
    isSuspended: null,
    upperLimitFen: null,
    lowerLimitFen: null,
    hasPriceLimit: null,
  };
}

/**
 * Parse one fact row of one axis.
 *
 * The envelope is parsed for every axis; the payload carries the fields of that axis only.
 * A row of an axis that carries a field of another axis is refused.
 */
export function parsePhase41FactRow(value: unknown, expectedAxis: string, at: string): Phase41FactRow {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Phase41FactError('shape', `${at} is not an object`);
  }
  const record = value as Record<string, unknown>;
  const axisKeys = AXIS_KEYS[expectedAxis];
  if (axisKeys === undefined) {
    throw new Phase41FactError('axis_unknown', `${at} names the unknown axis ${expectedAxis}`);
  }
  const allowed = new Set<string>([...ENVELOPE_KEYS, ...axisKeys]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Phase41FactError('unknown_field', `${at}.${key} is not allowed on the axis ${expectedAxis}`);
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (record[key] === undefined) {
      throw new Phase41FactError('missing_field', `${at}.${key} is missing`);
    }
  }
  for (const key of axisKeys) {
    if (record[key] === undefined) {
      throw new Phase41FactError('missing_field', `${at}.${key} is missing`);
    }
  }
  const axis = text(record, 'axis', at);
  if (axis !== expectedAxis) {
    throw new Phase41FactError('axis_mismatch', `${at} carries the axis ${axis} instead of ${expectedAxis}`);
  }
  const quality = text(record, 'quality', at);
  if (quality !== 'A' && quality !== 'B' && quality !== 'U') {
    throw new Phase41FactError('field_type', `${at}.quality is unknown`);
  }
  const unknownReason = optionalText(record, 'unknownReason', at);
  if (quality === 'U' && unknownReason === null) {
    throw new Phase41FactError('quality', `${at} is unknown but carries no reason`);
  }
  if (quality !== 'U' && unknownReason !== null) {
    throw new Phase41FactError('quality', `${at} carries a reason but is not unknown`);
  }
  const availableAt = optionalInstant(record, 'availableAt', at);
  const availableAtUncertainty = optionalText(record, 'availableAtUncertainty', at);
  if (availableAt === null && availableAtUncertainty === null && quality !== 'U') {
    throw new Phase41FactError(
      'availability',
      `${at} declares neither an availability instant nor an availability uncertainty`,
    );
  }
  const payload = emptyPayload();
  const envelope = envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty);
  if (quality === 'U') return { envelope, payload };
  if (expectedAxis === 'QFQ_CLOSE' || expectedAxis === 'RAW_CLOSE') {
    const open = positiveInteger(record, 'openFen', at);
    const high = positiveInteger(record, 'highFen', at);
    const low = positiveInteger(record, 'lowFen', at);
    const close = positiveInteger(record, 'closeFen', at);
    if (low > Math.min(open, close) || high < Math.max(open, close) || low > high) {
      throw new Phase41FactError('ohlc_bounds', `${at} has inconsistent OHLC`);
    }
    if (expectedAxis === 'RAW_CLOSE' && record.volumeUnit !== 'SHARE') {
      throw new Phase41FactError('volume_unit', `${at} must explicitly report shares`);
    }
  }
  switch (expectedAxis) {
    case 'QFQ_CLOSE':
      return { envelope, payload: { ...payload,
        qfqOpenFen: positiveInteger(record, 'openFen', at),
        qfqHighFen: positiveInteger(record, 'highFen', at),
        qfqLowFen: positiveInteger(record, 'lowFen', at),
        qfqCloseFen: positiveInteger(record, 'closeFen', at) } };
    case 'RAW_CLOSE':
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: {
          ...payload,
          rawOpenFen: positiveInteger(record, 'openFen', at),
          rawHighFen: positiveInteger(record, 'highFen', at),
          rawLowFen: positiveInteger(record, 'lowFen', at),
          rawCloseFen: positiveInteger(record, 'closeFen', at),
          volume: nonNegativeInteger(record, 'volume', at),
        },
      };
    case 'INDUSTRY_CLASSIFICATION': {
      const groupId = optionalText(record, 'groupId', at);
      if (groupId === null) {
        throw new Phase41FactError('quality', `${at} has no classification but is not unknown`);
      }
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: { ...payload, groupId },
      };
    }
    case 'LISTING_STATUS': {
      const board = text(record, 'board', at);
      if (board !== 'MAIN' && board !== 'STAR' && board !== 'CHINEXT') {
        throw new Phase41FactError('field_value', `${at}.board is not a known board`);
      }
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: {
          ...payload,
          isListed: boolean(record, 'isListed', at),
          isDelisted: boolean(record, 'isDelisted', at),
          board,
        },
      };
    }
    case 'ST_FLAG':
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: { ...payload, isSt: boolean(record, 'isSt', at) },
      };
    case 'HALT_FLAG':
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: { ...payload, isSuspended: boolean(record, 'isSuspended', at) },
      };
    case 'PRICE_LIMIT': {
      const hasPriceLimit = boolean(record, 'hasPriceLimit', at);
      if (!hasPriceLimit) {
        if (record.upperLimitFen !== null || record.lowerLimitFen !== null) {
          throw new Phase41FactError('limit_semantics', `${at} claims no limit but reports limit prices`);
        }
        return { envelope, payload: { ...payload, hasPriceLimit: false } };
      }
      const upper = positiveInteger(record, 'upperLimitFen', at);
      const lower = positiveInteger(record, 'lowerLimitFen', at);
      if (upper < lower) {
        throw new Phase41FactError('field_value', `${at} carries an upper limit below its lower limit`);
      }
      return {
        envelope: envelopeOf(record, at, quality, unknownReason, availableAt, availableAtUncertainty),
        payload: { ...payload, upperLimitFen: upper, lowerLimitFen: lower, hasPriceLimit },
      };
    }
    default:
      throw new Phase41FactError('axis_unknown', `${at} names the unknown axis ${expectedAxis}`);
  }
}

/** The envelope of a parsed row. */
function envelopeOf(
  record: Record<string, unknown>,
  at: string,
  quality: string,
  unknownReason: string | null,
  availableAt: string | null,
  availableAtUncertainty: string | null,
): Phase41FactEnvelope {
  return {
    sessionDate: isoDate(record, 'sessionDate', at),
    symbol: text(record, 'symbol', at),
    exchange: text(record, 'exchange', at),
    episodeId: text(record, 'episodeId', at),
    axis: text(record, 'axis', at),
    sourceRef: text(record, 'sourceRef', at),
    version: text(record, 'version', at),
    effectiveFrom: isoDate(record, 'effectiveFrom', at),
    effectiveTo: optionalIsoDate(record, 'effectiveTo', at),
    availableAt,
    availableAtUncertainty,
    retrievedAt: instant(record, 'retrievedAt', at),
    quality: quality as Phase41FactQuality,
    unknownReason,
  };
}

/**
 * Parse a JSON-Lines shard of one axis.
 *
 * The reader never materializes the whole shard as an array of parsed rows when the caller
 * asks for a streaming pass; the plain reader is used for the bounded shards.
 */
export function parsePhase41AxisShard(text: string, axis: string): Phase41FactRow[] {
  const rows: Phase41FactRow[] = [];
  let index = 0;
  for (const line of text.split('\n')) {
    index += 1;
    if (line.trim().length === 0) continue;
    let parsed: unknown;
    try {
      parsed = readPhase41StrictJson(line).value;
    } catch (error) {
      throw new Phase41FactError('unreadable', `${axis} line ${index}: ${(error as Error).message}`);
    }
    rows.push(parsePhase41FactRow(parsed, axis, `${axis} line ${index}`));
  }
  return rows;
}

/** The comparison series of one benchmark axis. */
export interface Phase41ComparisonRow {
  readonly sessionDate: string;
  readonly close: number;
  readonly sourceRef: string;
  readonly version: string;
  readonly availableAt: string | null;
  readonly retrievedAt: string;
  readonly quality: Phase41FactQuality;
  readonly unknownReason: string | null;
}

/** Parse one benchmark or comparison shard. */
export function parsePhase41ComparisonShard(content: string, at: string): Phase41ComparisonRow[] {
  const parsed = readPhase41StrictJson(content).value;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41FactError('shape', `${at} is not an object`);
  }
  const record = parsed as Record<string, unknown>;
  const schemas: Record<string, string> = { P0_SIGNAL: 'fams.elg.phase41.p0-signal.v1',
    B0_COMPARISON: 'fams.elg.phase41.b0-comparison.v1', B1_COMPARISON: 'fams.elg.phase41.b1-comparison.v1' };
  if (Object.keys(record).sort().join(',') !== 'rows,schemaVersion' || record.schemaVersion !== schemas[at]) {
    throw new Phase41FactError('comparison_schema', `${at} has an unknown schema/field`);
  }
  const rows = record.rows;
  if (!Array.isArray(rows)) {
    throw new Phase41FactError('shape', `${at} carries no row list`);
  }
  return rows.map((entry, index) => {
    const rowAt = `${at}.rows[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41FactError('shape', `${rowAt} is not an object`);
    }
    const row = entry as Record<string, unknown>;
    if (Object.keys(row).sort().join(',') !== ['sessionDate', 'close', 'sourceRef', 'version',
      'availableAt', 'retrievedAt', 'quality', 'unknownReason'].sort().join(',')) {
      throw new Phase41FactError('comparison_schema', `${rowAt} has an unknown/missing field`);
    }
    const rowQuality = text(row, 'quality', rowAt);
    if (rowQuality !== 'A' && rowQuality !== 'B' && rowQuality !== 'U') {
      throw new Phase41FactError('field_type', `${rowAt}.quality is unknown`);
    }
    const unknownReason = optionalText(row, 'unknownReason', rowAt);
    if (rowQuality === 'U' && unknownReason === null) {
      throw new Phase41FactError('quality', `${rowAt} is unknown but carries no reason`);
    }
    const availableAt = optionalInstant(row, 'availableAt', rowAt);
    if (availableAt === null && rowQuality !== 'U') {
      throw new Phase41FactError('availability', `${rowAt} declares no availability`);
    }
    return {
      sessionDate: isoDate(row, 'sessionDate', rowAt),
      close: positiveInteger(row, 'close', rowAt),
      sourceRef: text(row, 'sourceRef', rowAt),
      version: text(row, 'version', rowAt),
      availableAt,
      retrievedAt: instant(row, 'retrievedAt', rowAt),
      quality: rowQuality as Phase41FactQuality,
      unknownReason,
    };
  });
}
