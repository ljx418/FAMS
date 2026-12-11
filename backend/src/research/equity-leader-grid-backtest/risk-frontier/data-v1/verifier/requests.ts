/**
 * PHASE31-DATA-ADAPTER — the VERIFIER's independent request reconstruction.
 *
 * The verifier rebuilds the 2,601 logical request identities from its own constants and
 * from M1. It never imports the request construction of the plan and it never imports the
 * producer. A request set that lost a logical unit, that changed an argument or that was
 * reordered is refused.
 */

import {
  PHASE31_LOGICAL_UNIT_COUNT,
  PHASE31_SYMBOL_COUNT,
  Phase31ContractError,
  phase31CanonicalJson,
  phase31LogicalId,
} from '../contracts.js';

/** The frozen request constants of the verifier. */
export const PHASE31_VERIFIER_CONSTANTS = Object.freeze({
  startDate: '2005-11-01',
  endDate: '2026-10-28',
  frequency: 'd',
  rawFlag: '3',
  qfqFlag: '2',
  dividendYearType: 'report',
  dividendFirstYear: 2005,
  dividendLastYear: 2026,
  p0Code: 'sh.000300',
  historyFields:
    'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
});

/** The provider code of one symbol, as the verifier computes it. */
export function phase31VerifierProviderCode(symbol: string): string {
  if (!/^[0-9]{6}$/u.test(symbol)) {
    throw new Phase31ContractError('symbol', `the symbol ${symbol} is not a six digit code`);
  }
  const head = symbol.charAt(0);
  if (head === '6') return `sh.${symbol}`;
  if (head === '0' || head === '3') return `sz.${symbol}`;
  throw new Phase31ContractError(
    'provider-code',
    `the symbol ${symbol} carries the unknown prefix ${head}`,
  );
}

/** One rebuilt logical request. */
export interface Phase31VerifierRequest {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/**
 * Rebuild the complete logical request denominator.
 *
 * The rebuild is exact: 100 basic, 100 raw, 100 qfq, 100 factor, 2,200 dividend and one
 * diagnostic P0 request. The listing date never shrinks the set.
 */
export function phase31VerifierRequests(symbols: readonly string[]): readonly Phase31VerifierRequest[] {
  if (symbols.length !== PHASE31_SYMBOL_COUNT) {
    throw new Phase31ContractError(
      'requests',
      `the verifier sees ${symbols.length} symbols instead of ${PHASE31_SYMBOL_COUNT}`,
    );
  }
  const constants = PHASE31_VERIFIER_CONSTANTS;
  const requests: Phase31VerifierRequest[] = [];
  const add = (method: string, args: Record<string, unknown>): void => {
    requests.push({
      logicalId: phase31LogicalId(method, args),
      method,
      args: Object.freeze({ ...args }),
    });
  };
  for (const symbol of symbols) {
    add('query_stock_basic', { code: phase31VerifierProviderCode(symbol) });
  }
  for (const symbol of symbols) {
    add('query_history_k_data_plus', {
      code: phase31VerifierProviderCode(symbol),
      fields: constants.historyFields,
      start_date: constants.startDate,
      end_date: constants.endDate,
      frequency: constants.frequency,
      adjustflag: constants.rawFlag,
    });
  }
  for (const symbol of symbols) {
    add('query_history_k_data_plus', {
      code: phase31VerifierProviderCode(symbol),
      fields: constants.historyFields,
      start_date: constants.startDate,
      end_date: constants.endDate,
      frequency: constants.frequency,
      adjustflag: constants.qfqFlag,
    });
  }
  for (const symbol of symbols) {
    add('query_adjust_factor', {
      code: phase31VerifierProviderCode(symbol),
      start_date: constants.startDate,
      end_date: constants.endDate,
    });
  }
  for (const symbol of symbols) {
    for (
      let year = constants.dividendFirstYear;
      year <= constants.dividendLastYear;
      year += 1
    ) {
      add('query_dividend_data', {
        code: phase31VerifierProviderCode(symbol),
        year: String(year),
        yearType: constants.dividendYearType,
      });
    }
  }
  add('query_history_k_data_plus', {
    code: constants.p0Code,
    fields: constants.historyFields,
    start_date: constants.startDate,
    end_date: constants.endDate,
    frequency: constants.frequency,
    adjustflag: constants.rawFlag,
  });
  if (requests.length !== PHASE31_LOGICAL_UNIT_COUNT) {
    throw new Phase31ContractError(
      'requests',
      `the verifier rebuilt ${requests.length} logical units instead of ${PHASE31_LOGICAL_UNIT_COUNT}`,
    );
  }
  const identities = new Set(requests.map((request) => request.logicalId));
  if (identities.size !== requests.length) {
    throw new Phase31ContractError('requests', 'the verifier rebuilt a duplicate logical identity');
  }
  return requests.sort((a, b) => {
    const key = (request: Phase31VerifierRequest) => [request.method, request.args['code'] ?? '', request.args['year'] ?? '', request.args['adjustflag'] ?? ''].join(' ');
    const x = key(a), y = key(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/**
 * Compare two logical request sets.
 *
 * The comparison is exact in both directions: a missing identity, an extra identity and a
 * changed argument are all refusals.
 */
export function phase31VerifierCompareRequests(
  left: readonly { readonly logicalId: string; readonly method: string; readonly args: Readonly<Record<string, unknown>> }[],
  right: readonly { readonly logicalId: string; readonly method: string; readonly args: Readonly<Record<string, unknown>> }[],
): readonly string[] {
  const failures: string[] = [];
  if (left.length !== right.length) failures.push('request set length differs');
  if (new Set(left.map((request) => request.logicalId)).size !== left.length ||
      new Set(right.map((request) => request.logicalId)).size !== right.length) failures.push('duplicate logical request');
  const count = Math.max(left.length, right.length);
  for (let index = 0; index < count; index += 1) {
    const a = left[index], b = right[index];
    if (a === undefined || b === undefined || a.logicalId !== b.logicalId || a.method !== b.method ||
        phase31CanonicalJson(a.args) !== phase31CanonicalJson(b.args) ||
        a.logicalId !== phase31LogicalId(a.method, a.args) || b.logicalId !== phase31LogicalId(b.method, b.args)) {
      failures.push(`request tuple or order differs at position ${index}`);
    }
  }
  return failures;
}
