/**
 * PHASE31B-PROVIDER-BOUNDARY — the synthetic fixture of the test suites.
 *
 * The fixture builds provider envelopes, the retained protocol bytes and the transport
 * evidence of every attempt. It is a TEST DOUBLE of the private provider: the real
 * provider is a separate process that speaks the protocol over the private loopback, and
 * the suites of the fixture mode never use this module.
 *
 * The bytes are built with the SAME projection as the real provider: the body carries the
 * segments, a final separator and a final line feed, and the compressed responses are
 * exactly one complete zlib stream of the declared length.
 */

import { deflateSync } from 'node:zlib';

import {
  PHASE31B_MESSAGE_SPLIT,
  PHASE31B_TERMINATOR,
  phase31bBuildRequest,
  phase31bBuildRequestHeader,
} from '../wire.js';
import { phase31bCanonicalDigest } from '../contracts.js';

/** The field list of every method of the fixture. */
export const PHASE31B_FIXTURE_FIELDS = {
  calendar: ['calendar_date', 'is_trading_day'],
  basic: ['code', 'code_name', 'ipoDate', 'outDate', 'type', 'status'],
  history: [
    'date', 'code', 'open', 'high', 'low', 'close', 'preclose', 'volume', 'amount',
    'adjustflag', 'turn', 'tradestatus', 'pctChg', 'isST',
  ],
  dividend: [
    'code', 'reportDate', 'dividAnnounceDate', 'dividPlanDate', 'dividRegDate',
    'dividOperateDate', 'dividPayDate', 'dividCashPsBeforeTax', 'dividStocksPs',
    'dividReserveToStockPs', 'dividStockMarketDate',
  ],
  factor: ['code', 'dividOperateDate', 'foreAdjustFactor', 'backAdjustFactor', 'adjustFactor'],
} as const;

/** The message type of the response of every method of the fixture. */
const RESPONSE_TYPE: Readonly<Record<string, string>> = Object.freeze({
  query_trade_dates: '34',
  query_stock_basic: '46',
  query_history_k_data_plus: '96',
  query_dividend_data: '14',
  query_adjust_factor: '16',
});

/** The request message type of every method of the fixture. */
const REQUEST_TYPE: Readonly<Record<string, string>> = Object.freeze({
  query_trade_dates: '33',
  query_stock_basic: '45',
  query_history_k_data_plus: '95',
  query_dividend_data: '13',
  query_adjust_factor: '15',
});

/** The body of the request of one method of the fixture. */
export function phase31bFixtureRequestBody(method: string, args: Record<string, unknown>): string {
  const parts: string[] = [method, 'anonymous', '1', '10000'];
  if (method === 'query_trade_dates') {
    parts.push(String(args['start_date']), String(args['end_date']));
  } else if (method === 'query_stock_basic') {
    parts.push(String(args['code']), '');
  } else if (method === 'query_history_k_data_plus') {
    parts.push(
      String(args['code']), String(args['fields']), String(args['start_date']),
      String(args['end_date']), String(args['frequency']), String(args['adjustflag']),
    );
  } else if (method === 'query_adjust_factor') {
    parts.push(String(args['code']), String(args['start_date']), String(args['end_date']));
  } else if (method === 'query_dividend_data') {
    parts.push(String(args['code']), String(args['year']), String(args['yearType']));
  }
  return parts.join(PHASE31B_MESSAGE_SPLIT);
}

/** The body of the response of one method of the fixture. */
export function phase31bFixtureResponseBody(
  method: string,
  args: Record<string, unknown>,
  fields: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const document = JSON.stringify({ record: rows });
  const segments: string[] = ['0', 'success', method, 'anonymous', '1', '10000', document];
  if (method === 'query_history_k_data_plus') {
    segments.push(
      String(args['code']), fields.join(','), String(args['start_date']), String(args['end_date']),
      String(args['frequency']), String(args['adjustflag']),
    );
  } else if (method === 'query_stock_basic') {
    segments.push(String(args['code']), 'FIXTURE', fields.join(','));
  } else if (method === 'query_trade_dates') {
    segments.push(String(args['start_date']), String(args['end_date']), fields.join(','));
  } else if (method === 'query_adjust_factor') {
    segments.push(String(args['code']), String(args['start_date']), String(args['end_date']), fields.join(','));
  } else if (method === 'query_dividend_data') {
    segments.push(String(args['code']), String(args['year']), String(args['yearType']), fields.join(','));
  }
  return `${segments.join(PHASE31B_MESSAGE_SPLIT)}${PHASE31B_MESSAGE_SPLIT}\n`;
}

/** The complete frame of one response of the fixture. */
export function phase31bFixtureResponseFrame(
  method: string,
  args: Record<string, unknown>,
  fields: readonly string[],
  rows: readonly (readonly string[])[],
): Buffer {
  const body = phase31bFixtureResponseBody(method, args, fields, rows);
  const type = RESPONSE_TYPE[method] ?? '34';
  if (type === '96') {
    const payload = deflateSync(Buffer.from(body, 'utf8'));
    const header = phase31bBuildRequestHeader('96', payload.length);
    return Buffer.concat([Buffer.from(header, 'utf8'), payload, PHASE31B_TERMINATOR]);
  }
  const header = phase31bBuildRequestHeader(type, [...body].length);
  return Buffer.concat([Buffer.from(header, 'utf8'), Buffer.from(body, 'utf8'), PHASE31B_TERMINATOR]);
}

/** The complete request of one method of the fixture. */
export function phase31bFixtureRequestFrame(method: string, args: Record<string, unknown>): Buffer {
  const body = phase31bFixtureRequestBody(method, args);
  const type = REQUEST_TYPE[method] ?? '33';
  return phase31bBuildRequest(type, body);
}

/** One synthetic attempt of the fixture. */
export interface Phase31BFixtureAttempt {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly request: Buffer;
  readonly response: Buffer;
}

/** The content digest of one synthetic attempt. */
export function phase31bFixtureContentDigest(attempt: {
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
}): string {
  return phase31bCanonicalDigest({
    method: attempt.method,
    args: attempt.args,
    fields: attempt.fields,
    rows: attempt.rows,
    status: attempt.status,
    errorCode: attempt.errorCode,
  });
}
