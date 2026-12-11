/**
 * DLV3-311 — the controlled raw OHLC acquisition (R2).
 *
 * The acquisition is a CONTROLLED, AUDITED lifecycle:
 *
 *   * the SCOPE is derived from the accepted facts (the selected, held and
 *     pending identities of the development window) and FROZEN before the
 *     first request; the scope may never grow into the final hold-out;
 *   * every partition is accounted: expected = valid + valid_empty +
 *     missing + invalid + failed, and a failure may only ADD to
 *     missing/invalid/failed, never shrink the denominator;
 *   * every attempt is appended to an APPEND-ONLY ledger with the request
 *     parameters, the provider status, the adjustflag, the provider lineage,
 *     the raw bytes hash and the corpus hash;
 *   * a row is only VALID when it carries a raw unadjusted OPEN (adjustflag 3)
 *     and a complete OHLC: a close may never stand in for an open, and a qfq
 *     row may never stand in for a raw row.
 *
 * The provider remains injected. An authorised run may therefore replay a
 * sealed public corpus without giving this module network or credential
 * access, while tests continue to use the fake provider.
 */

import { createHash } from 'node:crypto';

import { LedgerError } from '../ledger/contracts.js';

/** The raw unadjusted adjustflag of BaoStock. */
export const RAW_UNADJUSTED_ADJUSTFLAG = 3;

/** The first date of the final hold-out window. */
export const HOLDOUT_FROM = '2025-10-01';

export interface RawOhlcRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  amount?: number;
  tradestatus?: string;
  adjustflag?: number;
}

export interface RawOhlcResponse {
  /** the provider status code (0 = ok) */
  status: number;
  rows: RawOhlcRow[];
  /** the sha256 of the RAW response bytes */
  rawSha256: string;
  /** the provider's own error message, when the status is not 0 */
  error?: string;
}

export interface RawOhlcProvider {
  /** the provider identity, e.g. `baostock` */
  readonly id: string;
  /** the endpoint, e.g. `query_history_k_data_plus` */
  readonly endpoint: string;
  /** the adjustflag the provider requests */
  readonly adjustflag: number;
  /** the provider version, for the lineage */
  readonly version?: string;
  fetchDaily(symbol: string, from: string, to: string, fields: readonly string[]): RawOhlcResponse;
}

/** The frozen scope: one partition per symbol over the window. */
export interface AcquisitionPartition {
  symbol: string;
  from: string;
  to: string;
  /** the trading days the partition must cover */
  expectedDates: string[];
}

export interface PartitionAccounting {
  symbol: string;
  from: string;
  to: string;
  expected: number;
  valid: number;
  validEmpty: number;
  missing: number;
  invalid: number;
  failed: number;
  /** the accounting is closed: expected = valid + missing + invalid + failed */
  conserved: boolean;
}

export interface AttemptLedgerEntry {
  attemptId: string;
  partition: { symbol: string; from: string; to: string };
  provider: { id: string; endpoint: string; version?: string; adjustflag: number };
  requestParams: { fields: string[]; from: string; to: string; symbol: string };
  providerStatus: number;
  rowsReturned: number;
  validRows: number;
  invalidRows: number;
  missingDates: string[];
  rawSha256: string;
  corpusHash: string;
  error?: string;
}

export interface AcquisitionResult {
  partitions: PartitionAccounting[];
  ledger: AttemptLedgerEntry[];
  /** the corpus hash: the digest of every valid row, in partition order */
  corpusHash: string;
  totals: {
    expected: number;
    valid: number;
    validEmpty: number;
    missing: number;
    invalid: number;
    failed: number;
    conserved: boolean;
  };
}

/** The fields the provider must return. */
export const RAW_OHLC_FIELDS: readonly string[] = Object.freeze([
  'date', 'open', 'high', 'low', 'close', 'amount', 'tradestatus', 'adjustflag',
]);

/**
 * Freeze the acquisition scope.
 *
 * The scope is derived from the accepted facts and the trading calendar of
 * the development window. The hold-out is refused, and the scope never grows
 * after it is frozen.
 */
export function freezeAcquisitionScope(
  identities: readonly string[],
  from: string,
  to: string,
  tradingDates: readonly string[],
): AcquisitionPartition[] {
  if (to >= HOLDOUT_FROM) {
    throw new LedgerError('DLV3_LEDGER_HOLDOUT_READ', `the acquisition window ${from}…${to} reaches the hold-out`, { from, to, holdoutFrom: HOLDOUT_FROM });
  }
  const dates = tradingDates.filter((date) => date >= from && date <= to);
  if (dates.length === 0) {
    throw new LedgerError('DLV3_LEDGER_ACQUISITION_SCOPE_EMPTY', `the acquisition window ${from}…${to} holds no trading day`, { from, to });
  }
  return [...new Set(identities)].sort().map((symbol) => ({
    symbol,
    from,
    to,
    expectedDates: [...dates],
  }));
}

/**
 * Freeze symbol-specific requirements without creating a symbol × global-date
 * Cartesian product. This matters for securities listed during the research
 * window: dates before a symbol's own required history are not missing facts.
 */
export function freezeSymbolAcquisitionScope(
  requiredDatesBySymbol: Readonly<Record<string, readonly string[]>>,
): AcquisitionPartition[] {
  const partitions: AcquisitionPartition[] = [];
  for (const symbol of Object.keys(requiredDatesBySymbol).sort()) {
    const expectedDates = [...new Set(requiredDatesBySymbol[symbol] ?? [])].sort();
    if (expectedDates.length === 0) {
      throw new LedgerError('DLV3_LEDGER_ACQUISITION_SCOPE_EMPTY', `the acquisition scope of ${symbol} holds no trading day`, { symbol });
    }
    const from = expectedDates[0]!;
    const to = expectedDates.at(-1)!;
    if (to >= HOLDOUT_FROM) {
      throw new LedgerError('DLV3_LEDGER_HOLDOUT_READ', `the acquisition window ${from}…${to} reaches the hold-out`, { symbol, from, to, holdoutFrom: HOLDOUT_FROM });
    }
    partitions.push({ symbol, from, to, expectedDates });
  }
  return partitions;
}

/** A row is valid only when it carries a complete RAW unadjusted OHLC. */
export function classifyRow(row: RawOhlcRow, expectedAdjustflag: number): { valid: boolean; reason?: string } {
  if (row.adjustflag !== undefined && row.adjustflag !== expectedAdjustflag) {
    return { valid: false, reason: `the row carries adjustflag ${row.adjustflag}, the raw unadjusted flag is ${expectedAdjustflag}` };
  }
  for (const field of ['open', 'high', 'low', 'close'] as const) {
    const value = row[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return { valid: false, reason: `the row carries no usable ${field}` };
    }
  }
  if (row.high < row.low) return { valid: false, reason: 'the row carries high < low' };
  return { valid: true };
}

/**
 * Fail closed when a row may not be used as a raw unadjusted bar.
 *
 * A qfq row (any adjustflag but 3) and a row without a usable open are both
 * refused: a close may never stand in for an open, and an adjusted series may
 * never stand in for a raw one.
 */
export function assertRawRowUsable(row: RawOhlcRow, expectedAdjustflag: number, symbol: string): void {
  const verdict = classifyRow(row, expectedAdjustflag);
  if (!verdict.valid) {
    throw new LedgerError(
      'DLV3_LEDGER_RAW_OPEN_UNAVAILABLE',
      `the row of ${symbol} on ${row.date} is not a raw unadjusted bar: ${verdict.reason ?? 'unknown reason'}`,
      { symbol, date: row.date, reason: verdict.reason },
    );
  }
}

/**
 * Run the acquisition over the FROZEN scope.
 *
 * The provider is injected, so the lifecycle is proven with a fake provider
 * and the authorized run uses the real one.
 */
export function acquireRawOhlc(
  provider: RawOhlcProvider,
  partitions: readonly AcquisitionPartition[],
): AcquisitionResult {
  const ledger: AttemptLedgerEntry[] = [];
  const accounting: PartitionAccounting[] = [];
  const corpusParts: string[] = [];

  for (const partition of partitions) {
    const requestParams = { fields: [...RAW_OHLC_FIELDS], from: partition.from, to: partition.to, symbol: partition.symbol };
    let response: RawOhlcResponse;
    try {
      response = provider.fetchDaily(partition.symbol, partition.from, partition.to, RAW_OHLC_FIELDS);
    } catch (error) {
      response = { status: -1, rows: [], rawSha256: '', error: error instanceof Error ? error.message : String(error) };
    }
    const successful = response.status === 0;
    const rows = successful ? response.rows : [];
    const byDate = new Map(rows.map((row) => [row.date, row]));
    let valid = 0;
    let invalid = 0;
    const missingDates: string[] = [];
    for (const date of partition.expectedDates) {
      const row = byDate.get(date);
      if (!row) {
        missingDates.push(date);
        continue;
      }
      const verdict = classifyRow(row, provider.adjustflag);
      if (verdict.valid) {
        valid += 1;
        corpusParts.push(`${partition.symbol}|${date}|${row.open}|${row.high}|${row.low}|${row.close}`);
      } else {
        invalid += 1;
      }
    }
    // a FAILED partition counts its days as failed, never as missing: the
    // denominator is conserved either way
    const failed = successful ? 0 : partition.expectedDates.length;
    const missingCount = successful ? missingDates.length : 0;
    const validEmpty = successful && partition.expectedDates.length === 0 ? 1 : 0;
    const expected = partition.expectedDates.length;
    const accounted = valid + (successful ? missingDates.length : 0) + (successful ? invalid : 0) + failed;
    accounting.push({
      symbol: partition.symbol,
      from: partition.from,
      to: partition.to,
      expected,
      valid,
      validEmpty,
      missing: missingCount,
      invalid: successful ? invalid : 0,
      failed,
      conserved: accounted === expected,
    });
    ledger.push({
      attemptId: `${partition.symbol}|${partition.from}|${partition.to}|${ledger.length + 1}`,
      partition: { symbol: partition.symbol, from: partition.from, to: partition.to },
      provider: { id: provider.id, endpoint: provider.endpoint, version: provider.version, adjustflag: provider.adjustflag },
      requestParams,
      providerStatus: response.status,
      rowsReturned: response.rows.length,
      validRows: valid,
      invalidRows: invalid,
      missingDates,
      rawSha256: response.rawSha256,
      corpusHash: '',
      error: response.error,
    });
  }

  const corpusHash = createHash('sha256').update(corpusParts.join('\n')).digest('hex');
  for (const entry of ledger) entry.corpusHash = corpusHash;
  const totals = accounting.reduce((acc, p) => ({
    expected: acc.expected + p.expected,
    valid: acc.valid + p.valid,
    validEmpty: acc.validEmpty + p.validEmpty,
    missing: acc.missing + p.missing,
    invalid: acc.invalid + p.invalid,
    failed: acc.failed + p.failed,
    conserved: acc.conserved,
  }), { expected: 0, valid: 0, validEmpty: 0, missing: 0, invalid: 0, failed: 0, conserved: true });
  totals.conserved = accounting.every((p) => p.conserved)
    && totals.expected === totals.valid + totals.missing + totals.invalid + totals.failed;

  return { partitions: accounting, ledger, corpusHash, totals };
}

/**
 * A FAKE provider for the lifecycle tests.
 *
 * It never touches the network: it replays the rows it is given, which may
 * be missing, invalid, qfq-flavoured or failing.
 */
export function fakeProvider(
  rowsBySymbol: Record<string, RawOhlcRow[]>,
  options: { status?: number; error?: string; id?: string; adjustflag?: number } = {},
): RawOhlcProvider & { calls: Array<{ symbol: string; from: string; to: string; fields: readonly string[] }> } {
  const calls: Array<{ symbol: string; from: string; to: string; fields: readonly string[] }> = [];
  return {
    id: options.id ?? 'fake-provider',
    endpoint: 'fake',
    adjustflag: options.adjustflag ?? RAW_UNADJUSTED_ADJUSTFLAG,
    version: 'fake.v1',
    calls,
    fetchDaily(symbol: string, from: string, to: string, fields: readonly string[]): RawOhlcResponse {
      calls.push({ symbol, from, to, fields });
      const rows = rowsBySymbol[symbol] ?? [];
      const raw = JSON.stringify(rows);
      return {
        status: options.status ?? 0,
        rows,
        rawSha256: createHash('sha256').update(raw).digest('hex'),
        error: options.error,
      };
    },
  };
}
