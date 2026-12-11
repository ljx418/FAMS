/**
 * Stage 3 read-only source adapters.
 *
 * Capture and parsing are deliberately separate. A refresh captures one byte
 * stream per HTTP request; replay hashes and parses those exact bytes without
 * network access. Every normalized series is therefore traceable to frozen input.
 */

import { createHash } from 'node:crypto';
import type { Bar, BarSeries, SourceAttribution } from '../contracts/pit-data.schema.js';

export interface CapturedResponse {
  sourceId: string;
  url: string;
  file: string;
  fetchedAt: string;
  httpStatus: number;
  contentType: string;
  byteLength: number;
  sha256: string;
}

export interface CaptureFailure {
  sourceId: string;
  url: string;
  fetchedAt: string;
  error: string;
}

export interface PriceRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OfficialIndexRow extends PriceRow {
  indexCode: string;
  indexName: string;
}

export interface DifferenceStats {
  meanAbsRelativeErrorPct: number;
  maxAbsRelativeErrorPct: number;
  samplesOverTolerance: number;
}

export interface SeriesComparison {
  primaryRows: number;
  secondaryRows: number;
  overlappingDates: number;
  primaryOnlyDates: number;
  secondaryOnlyDates: number;
  overlapRatePct: number;
  close: DifferenceStats;
  open: DifferenceStats;
  high: DifferenceStats;
  low: DifferenceStats;
  thresholds: {
    dateOverlapMinimumPct: number;
    closeRelativeErrorMaximumPct: number;
  };
  status: 'pass' | 'conflict';
}

const USER_AGENT = 'FAMS/1.0 stage3-readonly-evidence';

export function sha256Bytes(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export async function captureUrlOnce(params: {
  sourceId: string;
  url: string;
  file: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
}): Promise<{ metadata: CapturedResponse; body: Buffer }> {
  const fetchedAt = new Date().toISOString();
  const response = await fetch(params.url, {
    headers: { 'user-agent': USER_AGENT, ...params.headers },
    signal: AbortSignal.timeout(params.timeoutMs ?? 30_000),
  });
  const body = Buffer.from(await response.arrayBuffer());
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (body.length === 0) throw new Error('empty response body');
  return {
    metadata: {
      sourceId: params.sourceId,
      url: params.url,
      file: params.file,
      fetchedAt,
      httpStatus: response.status,
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      byteLength: body.length,
      sha256: sha256Bytes(body),
    },
    body,
  };
}

function finiteNonNegative(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${label} must be finite and non-negative`);
  return parsed;
}

function assertPriceRow(row: PriceRow, label: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error(`${label}: invalid date ${row.date}`);
  if (!(row.open > 0 && row.high > 0 && row.low > 0 && row.close > 0)) throw new Error(`${label}: non-positive OHLC`);
  if (row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close) || row.high < row.low) {
    throw new Error(`${label}: invalid OHLC ordering`);
  }
}

function sortAndDedupe(rows: PriceRow[]): PriceRow[] {
  const byDate = new Map<string, PriceRow>();
  for (const row of rows) {
    assertPriceRow(row, row.date);
    byDate.set(row.date, row);
  }
  return [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
}

export function parseSinaRaw(body: string): PriceRow[] {
  const payload: unknown = JSON.parse(body);
  if (!Array.isArray(payload)) throw new Error('Sina payload is not an array');
  return sortAndDedupe(payload.map((item, index) => {
    const row = item as Record<string, unknown>;
    return {
      date: String(row.day ?? ''),
      open: finiteNonNegative(row.open, `Sina[${index}].open`),
      high: finiteNonNegative(row.high, `Sina[${index}].high`),
      low: finiteNonNegative(row.low, `Sina[${index}].low`),
      close: finiteNonNegative(row.close, `Sina[${index}].close`),
      volume: finiteNonNegative(row.volume ?? 0, `Sina[${index}].volume`),
    };
  }));
}

export function parseTencentPage(body: string, marketSymbol: string, adjustment: 'qfq' | 'bfq'): PriceRow[] {
  const payload = JSON.parse(body) as {
    code?: unknown;
    msg?: unknown;
    data?: Record<string, { qfqday?: unknown[][]; day?: unknown[][] }>;
  };
  if (payload.code !== undefined && Number(payload.code) !== 0) {
    throw new Error(`Tencent response code ${String(payload.code)}: ${String(payload.msg ?? '')}`);
  }
  const data = payload.data?.[marketSymbol];
  const rawRows = adjustment === 'qfq' ? (data?.qfqday ?? data?.day) : data?.day;
  if (!Array.isArray(rawRows)) throw new Error(`Tencent ${adjustment}: missing ${marketSymbol} rows`);
  return sortAndDedupe(rawRows.map((raw, index) => {
    if (!Array.isArray(raw) || raw.length < 6) throw new Error(`Tencent ${adjustment}[${index}]: malformed row`);
    return {
      date: String(raw[0] ?? ''),
      open: finiteNonNegative(raw[1], `Tencent ${adjustment}[${index}].open`),
      close: finiteNonNegative(raw[2], `Tencent ${adjustment}[${index}].close`),
      high: finiteNonNegative(raw[3], `Tencent ${adjustment}[${index}].high`),
      low: finiteNonNegative(raw[4], `Tencent ${adjustment}[${index}].low`),
      volume: finiteNonNegative(raw[5] ?? 0, `Tencent ${adjustment}[${index}].volume`),
    };
  }));
}

export function parseEastmoneyQfq(body: string): PriceRow[] {
  const payload = JSON.parse(body) as { data?: { klines?: unknown[] } };
  if (!Array.isArray(payload.data?.klines)) throw new Error('Eastmoney qfq: missing klines');
  return sortAndDedupe(payload.data.klines.map((item, index) => {
    const parts = String(item).split(',');
    if (parts.length < 6) throw new Error(`Eastmoney qfq[${index}]: malformed row`);
    return {
      date: parts[0] ?? '',
      open: finiteNonNegative(parts[1], `Eastmoney qfq[${index}].open`),
      close: finiteNonNegative(parts[2], `Eastmoney qfq[${index}].close`),
      high: finiteNonNegative(parts[3], `Eastmoney qfq[${index}].high`),
      low: finiteNonNegative(parts[4], `Eastmoney qfq[${index}].low`),
      volume: finiteNonNegative(parts[5] ?? 0, `Eastmoney qfq[${index}].volume`),
    };
  }));
}

export function parseCsindexPerformance(body: string, expected: { code: string; name: string }): OfficialIndexRow[] {
  const payload = JSON.parse(body) as { code?: unknown; data?: Array<Record<string, unknown>> };
  if (String(payload.code) !== '200' || !Array.isArray(payload.data)) throw new Error('CSIndex response contract invalid');
  const byDate = new Map<string, OfficialIndexRow>();
  for (const [index, item] of payload.data.entries()) {
    const code = String(item.indexCode ?? '');
    const name = String(item.indexNameCnAll ?? item.indexNameCn ?? '');
    if (code !== expected.code) throw new Error(`CSIndex[${index}] code mismatch: ${code}`);
    if (name !== expected.name) throw new Error(`CSIndex[${index}] name mismatch: ${name}`);
    const compactDate = String(item.tradeDate ?? '');
    if (!/^\d{8}$/.test(compactDate)) throw new Error(`CSIndex[${index}] invalid tradeDate`);
    const close = finiteNonNegative(item.close, `CSIndex[${index}].close`);
    if (close <= 0) throw new Error(`CSIndex[${index}].close must be positive`);
    const openCandidate = Number(item.open);
    const highCandidate = Number(item.high);
    const lowCandidate = Number(item.low);
    const open = Number.isFinite(openCandidate) && openCandidate > 0 ? openCandidate : close;
    const high = Math.max(open, close, Number.isFinite(highCandidate) && highCandidate > 0 ? highCandidate : close);
    const low = Math.min(open, close, Number.isFinite(lowCandidate) && lowCandidate > 0 ? lowCandidate : close);
    const volumeCandidate = Number(item.tradingVol);
    const row: OfficialIndexRow = {
      date: `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`,
      indexCode: code,
      indexName: name,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volumeCandidate) && volumeCandidate >= 0 ? volumeCandidate : 0,
    };
    assertPriceRow(row, `CSIndex[${index}]`);
    byDate.set(row.date, row);
  }
  const rows = [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
  if (rows.length < 2) throw new Error(`CSIndex ${expected.code}: insufficient rows`);
  return rows;
}

export function mergePages(pages: PriceRow[][]): PriceRow[] {
  return sortAndDedupe(pages.flat());
}

export interface ConvertOptions {
  symbol: string;
  assetClass: BarSeries['assetClass'];
  mode: BarSeries['mode'];
  cashDividendInPricePath: boolean;
  forbidExternalDividendEvents: boolean;
  forbidExternalCorpActions: boolean;
}

export function rowsToBarSeries(rows: PriceRow[], source: SourceAttribution, options: ConvertOptions): BarSeries {
  const bars: Bar[] = rows.map((row) => ({ ...row }));
  return {
    symbol: options.symbol,
    assetClass: options.assetClass,
    mode: options.mode,
    bars,
    source,
    cashDividendInPricePath: options.cashDividendInPricePath,
    forbidExternalDividendEvents: options.forbidExternalDividendEvents,
    forbidExternalCorpActions: options.forbidExternalCorpActions,
  };
}

function differenceStats(pairs: Array<[number, number]>, tolerancePct: number): DifferenceStats {
  const errors = pairs.map(([primary, secondary]) => Math.abs(primary - secondary) / Math.max(Math.abs(primary), 1e-12) * 100);
  return {
    meanAbsRelativeErrorPct: errors.length === 0 ? 0 : errors.reduce((sum, value) => sum + value, 0) / errors.length,
    maxAbsRelativeErrorPct: errors.length === 0 ? 0 : Math.max(...errors),
    samplesOverTolerance: errors.filter((value) => value > tolerancePct).length,
  };
}

export function compareSameModeSeries(
  primary: PriceRow[],
  secondary: PriceRow[],
  thresholds = { dateOverlapMinimumPct: 95, closeRelativeErrorMaximumPct: 0.5 },
): SeriesComparison {
  const secondaryByDate = new Map(secondary.map((row) => [row.date, row]));
  const primaryDates = new Set(primary.map((row) => row.date));
  const pairs = primary.flatMap((row) => {
    const match = secondaryByDate.get(row.date);
    return match ? [{ primary: row, secondary: match }] : [];
  });
  const dateDenominator = Math.min(primary.length, secondary.length);
  const overlapRatePct = dateDenominator === 0 ? 0 : pairs.length / dateDenominator * 100;
  const close = differenceStats(pairs.map(({ primary: p, secondary: s }) => [p.close, s.close]), thresholds.closeRelativeErrorMaximumPct);
  return {
    primaryRows: primary.length,
    secondaryRows: secondary.length,
    overlappingDates: pairs.length,
    primaryOnlyDates: primary.filter((row) => !secondaryByDate.has(row.date)).length,
    secondaryOnlyDates: secondary.filter((row) => !primaryDates.has(row.date)).length,
    overlapRatePct,
    close,
    open: differenceStats(pairs.map(({ primary: p, secondary: s }) => [p.open, s.open]), thresholds.closeRelativeErrorMaximumPct),
    high: differenceStats(pairs.map(({ primary: p, secondary: s }) => [p.high, s.high]), thresholds.closeRelativeErrorMaximumPct),
    low: differenceStats(pairs.map(({ primary: p, secondary: s }) => [p.low, s.low]), thresholds.closeRelativeErrorMaximumPct),
    thresholds,
    status: overlapRatePct >= thresholds.dateOverlapMinimumPct && close.maxAbsRelativeErrorPct <= thresholds.closeRelativeErrorMaximumPct
      ? 'pass'
      : 'conflict',
  };
}

export function coverageAgainstCalendar(rows: PriceRow[], referenceDates: string[]): {
  expectedTradingDays: number;
  observedTradingDays: number;
  missingTradingDays: number;
  missingRatePct: number;
  missingDates: string[];
} {
  if (rows.length === 0) return { expectedTradingDays: 0, observedTradingDays: 0, missingTradingDays: 0, missingRatePct: 0, missingDates: [] };
  const first = rows[0]!.date;
  const last = rows.at(-1)!.date;
  const expected = referenceDates.filter((date) => date >= first && date <= last);
  const observed = new Set(rows.map((row) => row.date));
  const missingDates = expected.filter((date) => !observed.has(date));
  return {
    expectedTradingDays: expected.length,
    observedTradingDays: expected.length - missingDates.length,
    missingTradingDays: missingDates.length,
    missingRatePct: expected.length === 0 ? 0 : missingDates.length / expected.length * 100,
    missingDates,
  };
}
