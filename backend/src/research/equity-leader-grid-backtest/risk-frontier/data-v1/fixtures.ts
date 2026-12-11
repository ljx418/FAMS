/**
 * PHASE31-DATA-ADAPTER — the synthetic offline fixtures.
 *
 * The fixtures are the FIXTURE source of this stage. They are not provider evidence, they
 * carry no market value and they never reach a socket. They exist so that the parser, the
 * denominator, the pagination, the budget and the streaming can be exercised offline.
 *
 * The fixture generator creates the RAW envelopes only. The producer and the independent
 * verifier never import it: they parse the sealed envelopes.
 *
 * Every SOURCE carries its own completion time: the calendar, the listing, the raw
 * history, the qfq history, every report year of the dividends and the diagnostic
 * benchmark answer at a different moment. The normalized rows therefore never hide a
 * uniform fixture time behind one observation time.
 */

import {
  PHASE31_HISTORY_FIELDS,
  phase31ProviderCode,
} from './plan.js';
import { Phase31Provider } from './transport.js';

/** The column names of the calendar response. */
export const PHASE31_CALENDAR_FIELDS: readonly string[] = Object.freeze([
  'calendar_date',
  'is_trading_day',
]);

/** The column names of the stock basic response. */
export const PHASE31_BASIC_FIELDS: readonly string[] = Object.freeze([
  'code',
  'code_name',
  'ipoDate',
  'outDate',
  'type',
  'status',
]);

/** The column names of the adjustment factor response. */
export const PHASE31_FACTOR_FIELDS: readonly string[] = Object.freeze([
  'code',
  'dividOperateDate',
  'foreAdjustFactor',
  'backAdjustFactor',
  'adjustFactor',
]);

/** The column names of the dividend response. */
export const PHASE31_DIVIDEND_FIELDS: readonly string[] = Object.freeze([
  'code',
  'reportDate',
  'dividAnnounceDate',
  'dividPlanDate',
  'dividRegDate',
  'dividOperateDate',
  'dividPayDate',
  'dividCashPsBeforeTax',
  'dividStocksPs',
  'dividReserveToStockPs',
  'dividStockMarketDate',
]);

/**
 * The semantic branches of the dividend fixture.
 *
 * Every branch of contract 121 §6 has its own branch: the observed cash, stock and mixed
 * events, the missing identity dates, the missing implementation, the missing payment, the
 * broken date order, the missing listing timing, the multi-leg timing, the verified empty
 * year, the zero event, the negative component, the missing component, the known identity
 * with a missing field, the identical duplicate and the provider failure.
 */
export const PHASE31_DIVIDEND_BRANCHES: readonly string[] = Object.freeze([
  'CASH_OBSERVED',
  'STOCK_OBSERVED',
  'MISSING_IMPLEMENTATION',
  'MISSING_PAYMENT',
  'ANNOUNCEMENT_AFTER_EX',
  'STOCK_WITHOUT_LISTING',
  'EMPTY_YEAR',
  'MIXED_OBSERVED',
  'MULTI_LEG_UNRESOLVED',
  'MISSING_IDENTITY_ROWS',
  'ZERO_EVENT',
  'NEGATIVE_COMPONENT',
  'MISSING_COMPONENT',
  'KNOWN_IDENTITY_MISSING_FIELD',
  'IDENTICAL_DUPLICATE',
  'PROVIDER_FAILED',
]);

/** The specification of one synthetic fixture cohort. */
export interface Phase31FixtureSpec {
  /** the open sessions of the synthetic calendar */
  readonly sessions: readonly string[];
  /** the symbols of the cohort */
  readonly symbols: readonly string[];
  /** the day of the first session of the cohort */
  readonly firstSession: string;
}

/**
 * The date of one session, as the fixture computes it.
 *
 * The value is deterministic: it is derived from the symbol and the session date only, so
 * the producer and the verifier observe the same bytes without sharing an implementation.
 */
export function phase31FixturePrice(symbol: string, sessionDate: string, field: string): string {
  const seed =
    (symbol.split('').reduce((total, digit) => total + digit.charCodeAt(0), 0) * 31 +
      sessionDate.split('').reduce((total, digit) => total + digit.charCodeAt(0), 0)) %
    997;
  const base = 1000 + (seed % 9000);
  switch (field) {
    case 'open':
      return String(base);
    case 'high':
      return String(base + 40 + (seed % 30));
    case 'low':
      return String(base - 30 - (seed % 20));
    case 'close':
      return String(base + ((seed % 21) - 10));
    case 'preclose':
      return String(base + ((seed % 17) - 8));
    case 'volume':
      return String(100000 + (seed % 900000));
    case 'amount':
      return String(10000000 + (seed % 90000000));
    case 'turn':
      return ((seed % 500) / 100).toFixed(2);
    case 'pctChg':
      return ((seed % 21) - 10) / 10 === 0 ? '0.00' : (((seed % 21) - 10) / 10).toFixed(2);
    case 'tradestatus':
      return seed % 97 === 0 ? '0' : '1';
    case 'isST':
      return seed % 89 === 0 ? '1' : '0';
    default:
      return String(seed);
  }
}

/** The listing date of one symbol of the fixture. */
export function phase31FixtureListingDate(symbol: string, firstSession: string): string {
  const index = symbol.split('').reduce((total, digit) => total + digit.charCodeAt(0), 0) % 7;
  if (index === 0) return firstSession;
  const date = new Date(`${firstSession}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + index * 30);
  return date.toISOString().slice(0, 10);
}

/**
 * The completion time of one response.
 *
 * Every source answers at its own moment: the calendar, the listing, the raw history, the
 * qfq history, the dividend of every report year, the adjustment factors and the
 * diagnostic benchmark never share a completion time.
 */
export function phase31FixtureObservationTime(
  method: string,
  args: Readonly<Record<string, unknown>>,
): string {
  const base = Date.UTC(2026, 10, 5, 0, 0, 0);
  let minutes = 0;
  if (method === 'query_trade_dates') minutes = 1;
  else if (method === 'query_stock_basic') minutes = 2;
  else if (method === 'query_history_k_data_plus') {
    minutes = String(args['adjustflag'] ?? '3') === '2' ? 4 : 3;
  } else if (method === 'query_dividend_data') {
    minutes = 10 + (Number(args['year'] ?? 2005) - 2005) * 3;
  } else if (method === 'query_adjust_factor') minutes = 8;
  else minutes = 9;
  return new Date(base + minutes * 60_000).toISOString();
}

/** One synthetic dividend row. */
export interface Phase31DividendRow {
  readonly branch: string;
  readonly rows: readonly (readonly string[])[];
}

/**
 * The branch of one symbol-year.
 *
 * The branch is deterministic and the cohort of a hundred symbols covers every branch.
 */
export function phase31FixtureBranch(symbolIndex: number, year: number): string {
  const index =
    (symbolIndex + (year - 2005)) % PHASE31_DIVIDEND_BRANCHES.length;
  return PHASE31_DIVIDEND_BRANCHES[index] as string;
}

/**
 * The dividend rows of one symbol-year.
 *
 * The branch of a symbol-year is deterministic and the branches cover every semantic case
 * of contract 121 §6.
 */
export function phase31FixtureDividend(
  symbol: string,
  symbolIndex: number,
  year: number,
  reportDate: string,
): Phase31DividendRow {
  const branch = phase31FixtureBranch(symbolIndex, year);
  const code = phase31ProviderCode(symbol);
  const announcement = `${String(year)}-04-20`;
  const record = `${String(year)}-06-20`;
  const ex = `${String(year)}-06-25`;
  const pay = `${String(year)}-06-25`;
  const listing = `${String(year)}-07-10`;
  const base: string[] = [code, reportDate];
  const row = (...values: string[]): string[] => values;
  switch (branch) {
    case 'CASH_OBSERVED':
      return {
        branch,
        rows: [row(...base, announcement, announcement, record, ex, pay, '0.35', '0', '0', '')],
      };
    case 'STOCK_OBSERVED':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, '', '0', '0.5', '0.5', listing),
        ],
      };
    case 'MISSING_IMPLEMENTATION':
      return {
        branch,
        rows: [row(...base, announcement, '', record, ex, pay, '0.35', '0', '0', '')],
      };
    case 'MISSING_PAYMENT':
      return {
        branch,
        rows: [row(...base, announcement, announcement, record, ex, '', '0.35', '0', '0', '')],
      };
    case 'ANNOUNCEMENT_AFTER_EX':
      return {
        branch,
        rows: [
          row(...base, announcement, `${String(year)}-07-01`, record, ex, pay, '0.35', '0', '0', ''),
        ],
      };
    case 'STOCK_WITHOUT_LISTING':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, '', '0', '0.5', '0.5', ''),
        ],
      };
    case 'EMPTY_YEAR':
      return { branch, rows: [] };
    case 'MIXED_OBSERVED':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, pay, '0.20', '0.2', '0.1', listing),
        ],
      };
    case 'MULTI_LEG_UNRESOLVED':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, pay, '0.10', '0.1', '0.1', listing),
        ],
      };
    case 'MISSING_IDENTITY_ROWS':
      // Two rows without any identity date: they are two independent unknown placeholders.
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, '', '', '', '0.30', '0', '0', ''),
          row(...base, announcement, announcement, '', '', '', '0.40', '0', '0', ''),
        ],
      };
    case 'ZERO_EVENT':
      return {
        branch,
        rows: [row(...base, announcement, announcement, record, ex, pay, '0', '0', '0', '')],
      };
    case 'NEGATIVE_COMPONENT':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, pay, '0.10', '-0.5', '0.1', listing),
        ],
      };
    case 'MISSING_COMPONENT':
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, pay, '0.10', '0.5', '', listing),
        ],
      };
    case 'KNOWN_IDENTITY_MISSING_FIELD':
      // The identity is known, the cash is missing: the event keeps its identity.
      return {
        branch,
        rows: [row(...base, announcement, announcement, record, ex, pay, '', '0', '0', '')],
      };
    default:
      // IDENTICAL_DUPLICATE: the same row twice is one event and one counted duplicate.
      return {
        branch,
        rows: [
          row(...base, announcement, announcement, record, ex, pay, '0.25', '0', '0', ''),
          row(...base, announcement, announcement, record, ex, pay, '0.25', '0', '0', ''),
        ],
      };
  }
}

/**
 * The supplementary listing timing table of the cohort.
 *
 * The table binds the symbol, the report year and the provider row to the listing timing
 * that the dividend response does not carry. It is a traceable evidence table and it never
 * replaces a raw row.
 */
export function phase31FixtureSupplementaryTiming(
  spec: Phase31FixtureSpec,
): readonly {
  readonly symbol: string;
  readonly reportYear: number;
  readonly providerRowIndex: number;
  readonly stockMarketDate: string;
}[] {
  const rows: {
    readonly symbol: string;
    readonly reportYear: number;
    readonly providerRowIndex: number;
    readonly stockMarketDate: string;
  }[] = [];
  spec.symbols.forEach((symbol, symbolIndex) => {
    for (let year = 2005; year <= 2026; year += 1) {
      const branch = phase31FixtureBranch(symbolIndex, year);
      if (branch !== 'STOCK_WITHOUT_LISTING' && branch !== 'MULTI_LEG_UNRESOLVED') continue;
      rows.push({
        symbol,
        reportYear: year,
        providerRowIndex: 0,
        stockMarketDate: `${String(year)}-07-10`,
      });
    }
  });
  return rows;
}

/**
 * The offline provider of the fixture cohort.
 *
 * The provider returns the synthetic rows of one logical unit and one page. The pagination
 * boundary is the SDK boundary: a full page is followed by another page and an empty final
 * page ends the unit.
 */
export function phase31FixtureProvider(spec: Phase31FixtureSpec): Phase31Provider {
  const rowsPerPage = 64;
  const symbolIndexOf = new Map<string, number>();
  spec.symbols.forEach((symbol, index) => symbolIndexOf.set(symbol, index));
  return {
    page: (_logicalId, method, args, pageNumber) => {
      const observationTime = phase31FixtureObservationTime(method, args);
      if (method === 'query_dividend_data') {
        const symbol = String(args['code'] ?? '').replace(/^(sh|sz)\./u, '');
        const symbolIndex = symbolIndexOf.get(symbol) ?? 0;
        const year = Number(args['year']);
        const branch = phase31FixtureBranch(symbolIndex, year);
        if (branch === 'PROVIDER_FAILED') {
          return {
            fields: phase31FixtureFields(method),
            rows: [],
            outcome: 'PERMANENT',
            errorCode: '10002010',
            errorMessage: 'the provider refused the report year',
            morePages: false,
            observationTime,
          };
        }
      }
      const all: readonly (readonly string[])[] = phase31FixtureRows(spec, method, args);
      const start = (pageNumber - 1) * rowsPerPage;
      const slice = all.slice(start, start + rowsPerPage);
      const more = start + rowsPerPage < all.length;
      return {
        fields: phase31FixtureFields(method),
        rows: slice,
        outcome: all.length === 0 ? 'VERIFIED_EMPTY' : 'SUCCESS',
        errorCode: '0',
        errorMessage: '',
        morePages: more,
        observationTime,
      };
    },
  };
}

/** The column names of one method. */
export function phase31FixtureFields(method: string): readonly string[] {
  if (method === 'query_trade_dates') return PHASE31_CALENDAR_FIELDS;
  if (method === 'query_stock_basic') return PHASE31_BASIC_FIELDS;
  if (method === 'query_adjust_factor') return PHASE31_FACTOR_FIELDS;
  if (method === 'query_dividend_data') return PHASE31_DIVIDEND_FIELDS;
  return PHASE31_HISTORY_FIELDS.split(',');
}

/** The synthetic rows of one logical unit. */
export function phase31FixtureRows(
  spec: Phase31FixtureSpec,
  method: string,
  args: Readonly<Record<string, unknown>>,
): readonly (readonly string[])[] {
  const code = String(args['code'] ?? '');
  const symbol = code.replace(/^(sh|sz)\./u, '');
  const symbolIndex = spec.symbols.indexOf(symbol);
  if (method === 'query_trade_dates') {
    return spec.sessions.map((session) => [session, '1']);
  }
  if (method === 'query_stock_basic') {
    const listing = phase31FixtureListingDate(symbol, spec.firstSession);
    return [[code, `NAME-${symbol}`, listing, '', '1', '1']];
  }
  if (method === 'query_adjust_factor') {
    return spec.sessions.map((session) => [code, session, '1.0', '1.0', '1.0']);
  }
  if (method === 'query_dividend_data') {
    const year = Number(args['year']);
    const reportDate = `${String(year)}-12-31`;
    return phase31FixtureDividend(symbol, symbolIndex, year, reportDate).rows;
  }
  const adjustflag = String(args['adjustflag'] ?? '3');
  const rows: string[][] = [];
  for (const session of spec.sessions) {
    const fields = PHASE31_HISTORY_FIELDS.split(',');
    const row: string[] = [];
    for (const field of fields) {
      switch (field) {
        case 'date':
          row.push(session);
          break;
        case 'code':
          row.push(code);
          break;
        case 'adjustflag':
          row.push(adjustflag);
          break;
        default:
          row.push(phase31FixturePrice(symbol, session, field));
          break;
      }
    }
    rows.push(row);
  }
  return rows;
}
