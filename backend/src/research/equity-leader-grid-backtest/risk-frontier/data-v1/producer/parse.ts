/**
 * PHASE31-DATA-ADAPTER — the PRODUCER's raw parser.
 *
 * The parser turns one sealed SDK envelope into the producer's own view of the provider
 * rows. It never shares an implementation with the independent verifier: the verifier has
 * its own parser in its own closure.
 *
 * The parser never invents a value. A missing or an empty field stays missing, and a value
 * that does not satisfy the frozen rules is reported as a rejection instead of a zero. The
 * rows of a history response must lie inside the requested window, they must be strictly
 * increasing and they must be free of duplicates, and the listing response must belong to
 * the requested symbol.
 */

import { Phase31ContractError, phase31CanonicalDigest } from '../contracts.js';

/** One parsed envelope. */
export interface Phase31ParsedEnvelope {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly observationTime: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
}

/** One parsed bar row. */
export interface Phase31BarRow {
  readonly date: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly tradestatus: string;
  readonly isST: string;
}

/** One parsed company-action candidate. */
export interface Phase31ActionCandidate {
  readonly reportYear: number;
  readonly providerRowIndex: number;
  readonly announcementDate: string | null;
  readonly recordDate: string | null;
  readonly exDate: string | null;
  readonly payDate: string | null;
  readonly cashPerShare: number | null;
  /** the stock dividend component, as it was reported */
  readonly stockDividendPerShare: number | null;
  /** the reserve to stock component, as it was reported */
  readonly reserveToStockPerShare: number | null;
  /** the sum of the two components, only when both of them are usable */
  readonly shareRatio: number | null;
  readonly stockMarketDate: string | null;
  /** the original provider row, with its original strings */
  readonly raw: readonly string[];
}

/** One parsed listing row. */
export interface Phase31ListingRow {
  readonly code: string;
  readonly ipoDate: string | null;
  readonly outDate: string | null;
}

/** The index of one column, or -1. */
export function phase31ColumnIndex(fields: readonly string[], name: string): number {
  return fields.indexOf(name);
}

/**
 * Parse one finite number.
 *
 * An empty value, a non-numeric value and a non-finite value are all missing. They are
 * never converted to zero.
 */
export function phase31ParseNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

/**
 * Parse one calendar date.
 *
 * A missing value, a malformed value and a date that does not exist are all missing.
 */
export function phase31ParseDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== trimmed) return null;
  return trimmed;
}

/**
 * The canonical identity of one company action.
 *
 * The identity is the symbol, the report year, the record date and the ex date. The economic
 * values never enter the identity, so a changed amount does not create a second event.
 */
export function phase31ActionIdentity(input: {
  readonly symbol: string;
  readonly reportYear: number;
  readonly recordDate: string | null;
  readonly exDate: string | null;
}): string {
  return phase31CanonicalDigest({
    symbol: input.symbol,
    reportYear: input.reportYear,
    recordDate: input.recordDate,
    exDate: input.exDate,
  });
}

/**
 * Parse the bars of one history envelope.
 *
 * The code, the date and the adjust flag of every row must match the request, the OHLC
 * values must be finite, the high must dominate the open and the close and the low must not,
 * and the volume may never be negative. The rows must lie inside the requested window, they
 * must be strictly increasing and they must be free of duplicates. A row that violates a
 * rule is a rejection.
 */
export function phase31ParseBars(
  envelope: Phase31ParsedEnvelope,
  expected: {
    readonly code: string;
    readonly adjustflag: string;
    readonly window: { readonly start: string; readonly end: string };
  },
): readonly Phase31BarRow[] {
  if (envelope.status !== 'SUCCESS') return [];
  const dateIndex = phase31ColumnIndex(envelope.fields, 'date');
  const codeIndex = phase31ColumnIndex(envelope.fields, 'code');
  const adjustIndex = phase31ColumnIndex(envelope.fields, 'adjustflag');
  const openIndex = phase31ColumnIndex(envelope.fields, 'open');
  const highIndex = phase31ColumnIndex(envelope.fields, 'high');
  const lowIndex = phase31ColumnIndex(envelope.fields, 'low');
  const closeIndex = phase31ColumnIndex(envelope.fields, 'close');
  const volumeIndex = phase31ColumnIndex(envelope.fields, 'volume');
  const statusIndex = phase31ColumnIndex(envelope.fields, 'tradestatus');
  const stIndex = phase31ColumnIndex(envelope.fields, 'isST');
  for (const [index, name] of [
    [dateIndex, 'date'],
    [codeIndex, 'code'],
    [adjustIndex, 'adjustflag'],
    [openIndex, 'open'],
    [highIndex, 'high'],
    [lowIndex, 'low'],
    [closeIndex, 'close'],
    [volumeIndex, 'volume'],
    [statusIndex, 'tradestatus'],
    [stIndex, 'isST'],
  ] as const) {
    if (index < 0) {
      throw new Phase31ContractError(
        'bar-columns',
        `the history envelope lacks the column ${String(name)}`,
      );
    }
  }
  const rows: Phase31BarRow[] = [];
  let previousDate = '';
  const seen = new Set<string>();
  for (const [rowIndex, row] of envelope.rows.entries()) {
    const code = row[codeIndex] as string;
    if (code !== expected.code) {
      throw new Phase31ContractError(
        'bar-code',
        `the row ${String(rowIndex)} carries the code ${code} instead of ${expected.code}`,
      );
    }
    const adjustflag = row[adjustIndex] as string;
    if (adjustflag !== expected.adjustflag) {
      throw new Phase31ContractError(
        'bar-adjust',
        `the row ${String(rowIndex)} carries the adjust flag ${adjustflag} instead of ${expected.adjustflag}`,
      );
    }
    const date = phase31ParseDate(row[dateIndex]);
    if (date === null) {
      throw new Phase31ContractError('bar-date', `the row ${String(rowIndex)} carries no valid date`);
    }
    if (date < expected.window.start || date > expected.window.end) {
      throw new Phase31ContractError(
        'bar-window',
        `the row ${String(rowIndex)} carries the date ${date} outside the requested window`,
      );
    }
    if (seen.has(date)) {
      throw new Phase31ContractError(
        'bar-duplicate',
        `the row ${String(rowIndex)} carries the date ${date} twice`,
      );
    }
    if (previousDate !== '' && date <= previousDate) {
      throw new Phase31ContractError(
        'bar-order',
        `the row ${String(rowIndex)} carries the date ${date} after ${previousDate}`,
      );
    }
    seen.add(date);
    previousDate = date;
    const open = phase31ParseNumber(row[openIndex]);
    const high = phase31ParseNumber(row[highIndex]);
    const low = phase31ParseNumber(row[lowIndex]);
    const close = phase31ParseNumber(row[closeIndex]);
    const volume = phase31ParseNumber(row[volumeIndex]);
    if (
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      volume === null
    ) {
      throw new Phase31ContractError(
        'bar-values',
        `the row ${String(rowIndex)} of ${date} carries a missing or a non-finite price`,
      );
    }
    if (high < open || high < close || low > open || low > close || low > high) {
      throw new Phase31ContractError(
        'bar-bounds',
        `the row ${String(rowIndex)} of ${date} violates the OHLC bounds`,
      );
    }
    if (volume < 0) {
      throw new Phase31ContractError(
        'bar-volume',
        `the row ${String(rowIndex)} of ${date} carries a negative volume`,
      );
    }
    const tradestatus = row[statusIndex] as string;
    const isST = row[stIndex] as string;
    if (tradestatus !== '0' && tradestatus !== '1') {
      throw new Phase31ContractError(
        'bar-tradestatus',
        `the row ${String(rowIndex)} of ${date} carries the invalid trade status ${tradestatus}`,
      );
    }
    if (isST !== '0' && isST !== '1') {
      throw new Phase31ContractError(
        'bar-isst',
        `the row ${String(rowIndex)} of ${date} carries the invalid ST flag ${isST}`,
      );
    }
    rows.push({ date, open, high, low, close, volume, tradestatus, isST });
  }
  return rows;
}

/**
 * Parse the calendar rows of one envelope.
 *
 * The dates must be legal, inside the target window, strictly increasing and free of
 * duplicates, and the open flag must be zero or one.
 */
export function phase31ParseCalendar(
  envelope: Phase31ParsedEnvelope,
  window: { readonly start: string; readonly end: string },
): readonly string[] {
  if (envelope.status !== 'SUCCESS') {
    throw new Phase31ContractError('calendar-unavailable', 'only a complete successful calendar can confirm sessions');
  }
  const dateIndex = phase31ColumnIndex(envelope.fields, 'calendar_date');
  const openIndex = phase31ColumnIndex(envelope.fields, 'is_trading_day');
  if (dateIndex < 0 || openIndex < 0) {
    throw new Phase31ContractError('calendar-columns', 'the calendar envelope lacks a column');
  }
  const sessions: string[] = [];
  let previous = '';
  const seen = new Set<string>();
  for (const [rowIndex, row] of envelope.rows.entries()) {
    const date = phase31ParseDate(row[dateIndex]);
    if (date === null) {
      throw new Phase31ContractError(
        'calendar-date',
        `the calendar row ${String(rowIndex)} carries no valid date`,
      );
    }
    if (date < window.start || date > window.end) {
      throw new Phase31ContractError(
        'calendar-window',
        `the calendar row ${String(rowIndex)} carries the date ${date} outside the target window`,
      );
    }
    if (seen.has(date)) {
      throw new Phase31ContractError(
        'calendar-duplicate',
        `the calendar row ${String(rowIndex)} carries the date ${date} twice`,
      );
    }
    seen.add(date);
    if (previous !== '' && date <= previous) {
      throw new Phase31ContractError(
        'calendar-order',
        `the calendar row ${String(rowIndex)} carries the date ${date} after ${previous}`,
      );
    }
    const open = row[openIndex] as string;
    if (open !== '0' && open !== '1') {
      throw new Phase31ContractError(
        'calendar-flag',
        `the calendar row ${String(rowIndex)} carries the invalid open flag ${open}`,
      );
    }
    if (open === '1') sessions.push(date);
    previous = date;
  }
  if (sessions.length === 0) {
    throw new Phase31ContractError(
      'calendar-empty',
      'the calendar envelope carries no open session',
    );
  }
  return sessions;
}

/**
 * Parse the listing row of a stock basic envelope.
 *
 * The response must belong to the requested symbol and the delisting date may never be
 * before the listing date.
 */
export function phase31ParseListing(
  envelope: Phase31ParsedEnvelope,
  expected: { readonly code: string },
): Phase31ListingRow {
  if (envelope.status !== 'SUCCESS') return { code: expected.code, ipoDate: null, outDate: null };
  const codeIndex = phase31ColumnIndex(envelope.fields, 'code');
  const ipoIndex = phase31ColumnIndex(envelope.fields, 'ipoDate');
  const outIndex = phase31ColumnIndex(envelope.fields, 'outDate');
  if (codeIndex < 0 || ipoIndex < 0 || outIndex < 0) {
    throw new Phase31ContractError('listing-columns', 'the listing envelope lacks a column');
  }
  const row = envelope.rows[0];
  if (row === undefined) {
    throw new Phase31ContractError('listing-empty', 'the listing envelope carries no row');
  }
  const code = row[codeIndex] as string;
  if (code !== expected.code) {
    throw new Phase31ContractError(
      'listing-code',
      `the listing envelope carries the code ${code} instead of ${expected.code}`,
    );
  }
  const ipoDate = phase31ParseDate(row[ipoIndex]);
  const outDate = phase31ParseDate(row[outIndex]);
  if (ipoDate !== null && outDate !== null && outDate < ipoDate) {
    throw new Phase31ContractError(
      'listing-dates',
      `the listing of ${code} carries the delisting date ${outDate} before the listing date ${ipoDate}`,
    );
  }
  return { code, ipoDate, outDate };
}

/**
 * Parse the company-action candidates of a dividend envelope.
 *
 * The parser keeps the provider row index and the original row, so a row that misses an
 * identity date keeps its own independent unknown placeholder and two rows of one event
 * can be compared by their original content.
 */
export function phase31ParseActions(
  envelope: Phase31ParsedEnvelope,
  reportYear: number,
): readonly Phase31ActionCandidate[] {
  if (envelope.status !== 'SUCCESS') return [];
  const announceIndex = phase31ColumnIndex(envelope.fields, 'dividPlanDate');
  const regIndex = phase31ColumnIndex(envelope.fields, 'dividRegDate');
  const operateIndex = phase31ColumnIndex(envelope.fields, 'dividOperateDate');
  const payIndex = phase31ColumnIndex(envelope.fields, 'dividPayDate');
  const cashIndex = phase31ColumnIndex(envelope.fields, 'dividCashPsBeforeTax');
  const stocksIndex = phase31ColumnIndex(envelope.fields, 'dividStocksPs');
  const reserveIndex = phase31ColumnIndex(envelope.fields, 'dividReserveToStockPs');
  const listingIndex = phase31ColumnIndex(envelope.fields, 'dividStockMarketDate');
  // Missing action columns are unknown facts, not a reason to lose this year's rows.
  const candidates: Phase31ActionCandidate[] = [];
  for (const [rowIndex, row] of envelope.rows.entries()) {
    const cash = phase31ParseNumber(row[cashIndex]);
    const stocks = phase31ParseNumber(row[stocksIndex]);
    const reserve = phase31ParseNumber(row[reserveIndex]);
    // The two share components are kept apart: a negative component never cancels a
    // positive one and a missing component is never read as zero.
    const cashUsable = cash !== null && cash >= 0;
    const stocksUsable = stocks !== null && stocks >= 0;
    const reserveUsable = reserve !== null && reserve >= 0;
    const shareRatio = stocksUsable && reserveUsable ? stocks + reserve : null;
    candidates.push({
      reportYear,
      providerRowIndex: rowIndex,
      announcementDate: phase31ParseDate(row[announceIndex]),
      recordDate: phase31ParseDate(row[regIndex]),
      exDate: phase31ParseDate(row[operateIndex]),
      payDate: phase31ParseDate(row[payIndex]),
      cashPerShare: cashUsable ? cash : null,
      stockDividendPerShare: stocksUsable ? stocks : null,
      reserveToStockPerShare: reserveUsable ? reserve : null,
      shareRatio,
      stockMarketDate: phase31ParseDate(row[listingIndex]),
      raw: envelope.fields.flatMap((name, index) => [name, row[index] as string]),
    });
  }
  return candidates;
}
