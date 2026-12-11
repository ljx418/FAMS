/**
 * PHASE31-DATA-ADAPTER — the VERIFIER's independent parser.
 *
 * The verifier never imports the producer. It reads the sealed envelopes again and it derives
 * the facts with its own code: it addresses the columns through a name map, it validates the
 * values with its own predicates and it keeps its own row model. A coordinated producer and
 * envelope tamper therefore fails the comparison.
 *
 * The rows of a history response must lie inside the requested window, they must be
 * strictly increasing and they must be free of duplicates; the listing response must
 * belong to the requested symbol and its two dates must be ordered; the two share
 * components of an action are kept apart, so that a negative component never cancels a
 * positive one and a missing component is never read as zero.
 */

import { Phase31ContractError, phase31CanonicalDigest } from '../contracts.js';

/** One envelope as the verifier reads it. */
export interface Phase31VerifierEnvelope {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly observationTime: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly status: string;
  readonly errorCode: string;
  readonly columns: ReadonlyMap<string, number>;
  readonly rows: readonly (readonly string[])[];
}

/** One bar fact of the verifier. */
export interface Phase31VerifierBar {
  readonly date: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly tradestatus: string;
  readonly isST: string;
}

/** One action fact of the verifier. */
export interface Phase31VerifierAction {
  readonly reportYear: number;
  readonly rowIndex: number;
  readonly announce: string | null;
  readonly record: string | null;
  readonly ex: string | null;
  readonly pay: string | null;
  readonly cash: number | null;
  readonly stockDividend: number | null;
  readonly reserveToStock: number | null;
  readonly ratio: number | null;
  readonly listing: string | null;
  /** the original provider row, with its original strings */
  readonly raw: readonly string[];
}

/** One listing fact of the verifier. */
export interface Phase31VerifierListing {
  readonly code: string;
  readonly ipo: string | null;
  readonly out: string | null;
}

/**
 * Build the column map of one envelope.
 *
 * A duplicated column is a refusal: a provider row with two columns of the same name never
 * reaches the normalizer.
 */
export function phase31VerifierColumns(
  fields: readonly string[],
): ReadonlyMap<string, number> {
  const columns = new Map<string, number>();
  for (const [index, name] of fields.entries()) {
    if (columns.has(name)) {
      throw new Phase31ContractError(
        'duplicate-column',
        `the envelope carries the column ${name} twice`,
      );
    }
    columns.set(name, index);
  }
  return columns;
}

/** The strict number of the verifier. */
export function phase31VerifierNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (text.length === 0) return null;
  if (!/^-?\d+(\.\d+)?$/u.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The strict date of the verifier. */
export function phase31VerifierDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return null;
  const [yearText, monthText, dayText] = text.split('-') as [string, string, string];
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (month < 1 || month > 12 || day < 1) return null;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) return null;
  return text;
}

/** The identity of one action as the verifier computes it. */
export function phase31VerifierActionId(
  symbol: string,
  reportYear: number,
  record: string | null,
  ex: string | null,
): string {
  return phase31CanonicalDigest({ symbol, reportYear, recordDate: record, exDate: ex });
}

/**
 * The open sessions of one calendar envelope.
 */
export function phase31VerifierCalendar(
  envelope: Phase31VerifierEnvelope,
  window: { readonly start: string; readonly end: string },
): readonly string[] {
  if (envelope.status !== 'SUCCESS') {
    throw new Phase31ContractError('calendar-unavailable', 'only a complete successful calendar can confirm sessions');
  }
  const dateIndex = envelope.columns.get('calendar_date');
  const openIndex = envelope.columns.get('is_trading_day');
  if (dateIndex === undefined || openIndex === undefined) {
    throw new Phase31ContractError('calendar-columns', 'the calendar envelope lacks a column');
  }
  const sessions: string[] = [];
  const seen = new Set<string>();
  let previous = '';
  for (const [index, row] of envelope.rows.entries()) {
    const date = phase31VerifierDate(row[dateIndex]);
    if (date === null) {
      throw new Phase31ContractError(
        'calendar-date',
        `the calendar row ${index} carries no legal date`,
      );
    }
    if (date < window.start || date > window.end) {
      throw new Phase31ContractError(
        'calendar-window',
        `the calendar row ${index} leaves the window`,
      );
    }
    if (seen.has(date)) {
      throw new Phase31ContractError(
        'calendar-duplicate',
        `the calendar carries the date ${date} twice`,
      );
    }
    seen.add(date);
    if (previous !== '' && date < previous) {
      throw new Phase31ContractError('calendar-order', `the calendar row ${index} is not monotonic`);
    }
    const open = row[openIndex] as string;
    if (open !== '0' && open !== '1') {
      throw new Phase31ContractError('calendar-flag', `the calendar row ${index} carries the flag ${open}`);
    }
    if (open === '1') sessions.push(date);
    previous = date;
  }
  if (sessions.length === 0) {
    throw new Phase31ContractError('calendar-empty', 'the calendar envelope carries no open session');
  }
  return sessions;
}

/**
 * The bars of one history envelope.
 */
export function phase31VerifierBars(
  envelope: Phase31VerifierEnvelope,
  expected: {
    readonly code: string;
    readonly adjustflag: string;
    readonly window: { readonly start: string; readonly end: string };
  },
): readonly Phase31VerifierBar[] {
  if (envelope.status !== 'SUCCESS') return [];
  const required = [
    'date',
    'code',
    'adjustflag',
    'open',
    'high',
    'low',
    'close',
    'volume',
    'tradestatus',
    'isST',
  ];
  for (const name of required) {
    if (!envelope.columns.has(name)) {
      throw new Phase31ContractError('bar-columns', `the history envelope lacks the column ${name}`);
    }
  }
  const at = (row: readonly string[], name: string): string => {
    const index = envelope.columns.get(name) as number;
    return row[index] as string;
  };
  const bars: Phase31VerifierBar[] = [];
  const seen = new Set<string>();
  let previous = '';
  for (const [index, row] of envelope.rows.entries()) {
    if (at(row, 'code') !== expected.code) {
      throw new Phase31ContractError('bar-code', `the row ${index} carries a foreign code`);
    }
    if (at(row, 'adjustflag') !== expected.adjustflag) {
      throw new Phase31ContractError('bar-adjust', `the row ${index} carries a foreign adjust flag`);
    }
    const date = phase31VerifierDate(at(row, 'date'));
    if (date === null) {
      throw new Phase31ContractError('bar-date', `the row ${index} carries no legal date`);
    }
    if (date < expected.window.start || date > expected.window.end) {
      throw new Phase31ContractError(
        'bar-window',
        `the row ${index} carries the date ${date} outside the requested window`,
      );
    }
    if (seen.has(date)) {
      throw new Phase31ContractError('bar-duplicate', `the row ${index} carries the date ${date} twice`);
    }
    if (previous !== '' && date <= previous) {
      throw new Phase31ContractError('bar-order', `the row ${index} is not increasing`);
    }
    seen.add(date);
    previous = date;
    const open = phase31VerifierNumber(at(row, 'open'));
    const high = phase31VerifierNumber(at(row, 'high'));
    const low = phase31VerifierNumber(at(row, 'low'));
    const close = phase31VerifierNumber(at(row, 'close'));
    const volume = phase31VerifierNumber(at(row, 'volume'));
    if (open === null || high === null || low === null || close === null || volume === null) {
      throw new Phase31ContractError('bar-values', `the row ${index} of ${date} carries a missing value`);
    }
    if (!(low <= open && open <= high && low <= close && close <= high && low <= high)) {
      throw new Phase31ContractError('bar-bounds', `the row ${index} of ${date} breaks the OHLC bounds`);
    }
    if (volume < 0) {
      throw new Phase31ContractError('bar-volume', `the row ${index} of ${date} carries a negative volume`);
    }
    const tradestatus = at(row, 'tradestatus');
    const isST = at(row, 'isST');
    if (tradestatus !== '0' && tradestatus !== '1') {
      throw new Phase31ContractError('bar-tradestatus', `the row ${index} carries the flag ${tradestatus}`);
    }
    if (isST !== '0' && isST !== '1') {
      throw new Phase31ContractError('bar-isst', `the row ${index} carries the flag ${isST}`);
    }
    bars.push({ date, open, high, low, close, volume, tradestatus, isST });
  }
  return bars;
}

/**
 * The listing row of a stock basic envelope.
 */
export function phase31VerifierListing(
  envelope: Phase31VerifierEnvelope,
  expected: { readonly code: string },
): Phase31VerifierListing {
  if (envelope.status !== 'SUCCESS') return { code: expected.code, ipo: null, out: null };
  const codeIndex = envelope.columns.get('code');
  const ipoIndex = envelope.columns.get('ipoDate');
  const outIndex = envelope.columns.get('outDate');
  if (codeIndex === undefined || ipoIndex === undefined || outIndex === undefined) {
    throw new Phase31ContractError('listing-columns', 'the listing envelope lacks a column');
  }
  const row = envelope.rows[0];
  if (row === undefined) {
    throw new Phase31ContractError('listing-empty', 'the listing envelope carries no row');
  }
  const code = row[codeIndex] as string;
  if (code !== expected.code) {
    throw new Phase31ContractError('listing-code', `the listing envelope carries the code ${code}`);
  }
  const ipo = phase31VerifierDate(row[ipoIndex]);
  const out = phase31VerifierDate(row[outIndex]);
  if (ipo !== null && out !== null && out < ipo) {
    throw new Phase31ContractError('listing-dates', `the listing of ${code} carries unordered dates`);
  }
  return { code, ipo, out };
}

/**
 * The action facts of one dividend envelope.
 */
export function phase31VerifierActions(
  envelope: Phase31VerifierEnvelope,
  reportYear: number,
): readonly Phase31VerifierAction[] {
  if (envelope.status !== 'SUCCESS') return [];
  const at = (row: readonly string[], name: string): string => {
    const index = envelope.columns.get(name) as number;
    return row[index] as string;
  };
  const actions: Phase31VerifierAction[] = [];
  for (const [index, row] of envelope.rows.entries()) {
    const cash = phase31VerifierNumber(at(row, 'dividCashPsBeforeTax'));
    const stocks = phase31VerifierNumber(at(row, 'dividStocksPs'));
    const reserve = phase31VerifierNumber(at(row, 'dividReserveToStockPs'));
    // The two share components are read apart and neither of them is ever completed with a
    // zero: a missing component is missing and a negative component is not usable.
    const cashUsable = cash !== null && cash >= 0;
    const stocksUsable = stocks !== null && stocks >= 0;
    const reserveUsable = reserve !== null && reserve >= 0;
    actions.push({
      reportYear,
      rowIndex: index,
      announce: phase31VerifierDate(at(row, 'dividPlanDate')),
      record: phase31VerifierDate(at(row, 'dividRegDate')),
      ex: phase31VerifierDate(at(row, 'dividOperateDate')),
      pay: phase31VerifierDate(at(row, 'dividPayDate')),
      cash: cashUsable ? cash : null,
      stockDividend: stocksUsable ? stocks : null,
      reserveToStock: reserveUsable ? reserve : null,
      ratio: stocksUsable && reserveUsable ? stocks + reserve : null,
      listing: phase31VerifierDate(at(row, 'dividStockMarketDate')),
      raw: [...envelope.columns.entries()].flatMap(([field, position]) => [field, row[position] as string]),
    });
  }
  return actions;
}
