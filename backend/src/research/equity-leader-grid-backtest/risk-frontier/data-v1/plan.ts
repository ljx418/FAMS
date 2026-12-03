/**
 * PHASE31-DATA-ADAPTER — the request plan.
 *
 * The plan fixes the three seals of contract 121 §4: the calendar unit of M0, the local
 * universe of M1 and the exact 2,601 logical request units of P. The plan is pure: it reads
 * no data, it issues no request and it never depends on the transport.
 *
 * The module owns the request CONSTRUCTION. The producer and the independent verifier must
 * not share it, so the verifier rebuilds the same units from its own constants.
 */

import {
  PHASE31_GROUP_COUNT,
  PHASE31_LOGICAL_UNIT_COUNT,
  PHASE31_PROVIDER_PREFIX_SH,
  PHASE31_PROVIDER_PREFIXES_SZ,
  PHASE31_SYMBOL_COUNT,
  PHASE31_TARGET_END,
  PHASE31_TARGET_START,
  Phase31ContractError,
  phase31LogicalId,
} from './contracts.js';

/** The exact field list of a history request. */
export const PHASE31_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/** The frequency of a history request. */
export const PHASE31_HISTORY_FREQUENCY = 'd';

/** The raw adjust flag of a history request. */
export const PHASE31_ADJUSTFLAG_RAW = '3';

/** The qfq adjust flag of a history request. */
export const PHASE31_ADJUSTFLAG_QFQ = '2';

/** The diagnostic benchmark of the P0 request. */
export const PHASE31_P0_PROVIDER_CODE = 'sh.000300';

/** The first year of a dividend request. */
export const PHASE31_DIVIDEND_FIRST_YEAR = 2005;

/** The last year of a dividend request. */
export const PHASE31_DIVIDEND_LAST_YEAR = 2026;

/** One logical request unit of the plan. */
export interface Phase31RequestUnit {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly orderKey: string;
}

/**
 * The provider code of one six-digit symbol.
 *
 * A symbol whose first digit is neither 6 nor 0 nor 3 is refused: the provider prefix is
 * never guessed.
 */
export function phase31ProviderCode(symbol: string): string {
  if (!/^[0-9]{6}$/u.test(symbol)) {
    throw new Phase31ContractError('symbol', `the symbol ${symbol} is not a six digit code`);
  }
  const prefix = symbol.slice(0, 1);
  if (prefix === '6') return `${PHASE31_PROVIDER_PREFIX_SH}${symbol}`;
  if (PHASE31_PROVIDER_PREFIXES_SZ.some((candidate) => candidate.endsWith(prefix))) {
    return `sz.${symbol}`;
  }
  throw new Phase31ContractError(
    'provider-code',
    `the symbol ${symbol} carries the unknown prefix ${prefix}; the prefix is never guessed`,
  );
}

/**
 * The order key of one request unit.
 *
 * The key is the method, the code, the year and the adjust flag, in that order, and a
 * missing member is the empty string. The order is a UTF-8 ascending order of the keys.
 */
export function phase31OrderKey(
  method: string,
  args: Readonly<Record<string, unknown>>,
): string {
  const code = typeof args['code'] === 'string' ? (args['code'] as string) : '';
  const year = args['year'] === undefined ? '' : String(args['year']);
  const adjustflag = typeof args['adjustflag'] === 'string' ? (args['adjustflag'] as string) : '';
  return `${method} ${code} ${year} ${adjustflag}`;
}

/**
 * Build one request unit.
 */
export function phase31RequestUnit(
  method: string,
  args: Record<string, unknown>,
): Phase31RequestUnit {
  const logicalId = phase31LogicalId(method, args);
  return Object.freeze({
    logicalId,
    method,
    args: Object.freeze({ ...args }),
    orderKey: phase31OrderKey(method, args),
  });
}

/**
 * The calendar unit of M0.
 *
 * The unit is reserved exactly once, before any other request, and it carries the fixed
 * target window.
 */
export function phase31CalendarUnit(): Phase31RequestUnit {
  return phase31RequestUnit('query_trade_dates', {
    start_date: PHASE31_TARGET_START,
    end_date: PHASE31_TARGET_END,
  });
}

/**
 * The complete request denominator of seal P.
 *
 * The denominator is exactly 2,601 logical units and the listing date never shrinks it.
 */
export function phase31PlanUnits(symbols: readonly string[]): readonly Phase31RequestUnit[] {
  if (symbols.length !== PHASE31_SYMBOL_COUNT) {
    throw new Phase31ContractError(
      'plan',
      `the plan carries ${symbols.length} symbols instead of ${PHASE31_SYMBOL_COUNT}`,
    );
  }
  const units: Phase31RequestUnit[] = [];
  for (const symbol of symbols) {
    units.push(phase31RequestUnit('query_stock_basic', { code: phase31ProviderCode(symbol) }));
  }
  for (const symbol of symbols) {
    units.push(
      phase31RequestUnit('query_history_k_data_plus', {
        code: phase31ProviderCode(symbol),
        fields: PHASE31_HISTORY_FIELDS,
        start_date: PHASE31_TARGET_START,
        end_date: PHASE31_TARGET_END,
        frequency: PHASE31_HISTORY_FREQUENCY,
        adjustflag: PHASE31_ADJUSTFLAG_RAW,
      }),
    );
  }
  for (const symbol of symbols) {
    units.push(
      phase31RequestUnit('query_history_k_data_plus', {
        code: phase31ProviderCode(symbol),
        fields: PHASE31_HISTORY_FIELDS,
        start_date: PHASE31_TARGET_START,
        end_date: PHASE31_TARGET_END,
        frequency: PHASE31_HISTORY_FREQUENCY,
        adjustflag: PHASE31_ADJUSTFLAG_QFQ,
      }),
    );
  }
  for (const symbol of symbols) {
    units.push(
      phase31RequestUnit('query_adjust_factor', {
        code: phase31ProviderCode(symbol),
        start_date: PHASE31_TARGET_START,
        end_date: PHASE31_TARGET_END,
      }),
    );
  }
  for (const symbol of symbols) {
    for (let year = PHASE31_DIVIDEND_FIRST_YEAR; year <= PHASE31_DIVIDEND_LAST_YEAR; year += 1) {
      units.push(
        phase31RequestUnit('query_dividend_data', {
          code: phase31ProviderCode(symbol),
          year: String(year),
          yearType: 'report',
        }),
      );
    }
  }
  units.push(
    phase31RequestUnit('query_history_k_data_plus', {
      code: PHASE31_P0_PROVIDER_CODE,
      fields: PHASE31_HISTORY_FIELDS,
      start_date: PHASE31_TARGET_START,
      end_date: PHASE31_TARGET_END,
      frequency: PHASE31_HISTORY_FREQUENCY,
      adjustflag: PHASE31_ADJUSTFLAG_RAW,
    }),
  );
  if (units.length !== PHASE31_LOGICAL_UNIT_COUNT) {
    throw new Phase31ContractError(
      'plan',
      `the plan carries ${units.length} logical units instead of ${PHASE31_LOGICAL_UNIT_COUNT}`,
    );
  }
  const identities = new Set(units.map((unit) => unit.logicalId));
  if (identities.size !== units.length) {
    throw new Phase31ContractError('plan', 'the plan carries a duplicate logical identity');
  }
  return units.sort((left, right) =>
    left.orderKey < right.orderKey ? -1 : left.orderKey > right.orderKey ? 1 : 0,
  );
}

/** One symbol of the diagnostic universe. */
export interface Phase31UniverseSymbol {
  readonly symbol: string;
  readonly name: string;
  readonly groupId: string;
  readonly groupName: string;
}

/** The verified diagnostic universe of M1. */
export interface Phase31Universe {
  readonly schemaVersion: string;
  readonly sourceSha256: string;
  readonly sourceEffectiveAsOf: string;
  readonly historicalPitMembership: false;
  readonly symbols: readonly Phase31UniverseSymbol[];
  readonly groups: readonly { readonly groupId: string; readonly groupName: string }[];
}

/**
 * Parse the minimal universe projection of M1.
 *
 * The projection carries only the symbol, the name, the group id and the group name plus the
 * source identity metadata. Any additional field is a refusal, because a projection that
 * carries a quote, a technical or a fundamental value would be a second data source.
 */
export function phase31ParseUniverseProjection(raw: unknown): Phase31Universe {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Phase31ContractError('m1', 'the universe projection is not an object');
  }
  const record = raw as Record<string, unknown>;
  const allowed = new Set([
    'schemaVersion',
    'sourceSha256',
    'sourceUniverseVersion',
    'sourceEffectiveAsOf',
    'historicalPitMembership',
    'symbols',
  ]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Phase31ContractError('m1', `the universe projection carries the unknown field ${key}`);
    }
  }
  if (record['historicalPitMembership'] !== false) {
    throw new Phase31ContractError(
      'm1',
      'the universe projection does not state historicalPitMembership=false',
    );
  }
  const rows = record['symbols'];
  if (!Array.isArray(rows) || rows.length !== PHASE31_SYMBOL_COUNT) {
    throw new Phase31ContractError(
      'm1',
      `the universe projection carries ${Array.isArray(rows) ? rows.length : 0} symbols`,
    );
  }
  const symbols: Phase31UniverseSymbol[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new Phase31ContractError('m1', 'a universe row is not an object');
    }
    const symbol = row as Record<string, unknown>;
    const keys = Object.keys(symbol).sort().join(',');
    if (keys !== 'groupId,groupName,name,symbol') {
      throw new Phase31ContractError(
        'm1',
        `a universe row carries the fields ${keys} instead of the minimal projection`,
      );
    }
    for (const key of ['symbol', 'name', 'groupId', 'groupName']) {
      if (typeof symbol[key] !== 'string' || (symbol[key] as string).length === 0) {
        throw new Phase31ContractError('m1', `a universe row carries no ${key}`);
      }
    }
    symbols.push({
      symbol: symbol['symbol'] as string,
      name: symbol['name'] as string,
      groupId: symbol['groupId'] as string,
      groupName: symbol['groupName'] as string,
    });
  }
  const identities = new Set(symbols.map((row) => row.symbol));
  if (identities.size !== symbols.length) {
    throw new Phase31ContractError('m1', 'the universe projection carries a duplicate symbol');
  }
  const groups = new Map<string, string>();
  for (const row of symbols) {
    const known = groups.get(row.groupId);
    if (known !== undefined && known !== row.groupName) {
      throw new Phase31ContractError('m1', `the group ${row.groupId} carries two names`);
    }
    groups.set(row.groupId, row.groupName);
  }
  if (groups.size !== PHASE31_GROUP_COUNT) {
    throw new Phase31ContractError(
      'm1',
      `the universe projection carries ${groups.size} groups instead of ${PHASE31_GROUP_COUNT}`,
    );
  }
  return Object.freeze({
    schemaVersion: String(record['schemaVersion']),
    sourceSha256: String(record['sourceSha256']),
    sourceEffectiveAsOf: String(record['sourceEffectiveAsOf']),
    historicalPitMembership: false,
    symbols: Object.freeze([...symbols].sort((left, right) =>
      left.symbol < right.symbol ? -1 : left.symbol > right.symbol ? 1 : 0,
    )),
    groups: Object.freeze(
      [...groups.entries()]
        .map(([groupId, groupName]) => ({ groupId, groupName }))
        .sort((left, right) => (left.groupId < right.groupId ? -1 : 1)),
    ),
  });
}

/**
 * Verify that the three visible group authorities agree with the universe projection.
 *
 * A drift of one symbol or one group is an INPUT_DRIFT refusal. The worker verifies the
 * visible inputs only; it never claims that it re-verified a hidden original.
 */
export function phase31VerifyGroupAuthorities(
  universe: Phase31Universe,
  authorities: readonly { readonly name: string; readonly groupOf: Readonly<Record<string, string>> }[],
): readonly string[] {
  const failures: string[] = [];
  const expected = new Map(universe.symbols.map((row) => [row.symbol, row.groupId]));
  for (const authority of authorities) {
    const keys = Object.keys(authority.groupOf);
    if (keys.length !== expected.size) {
      failures.push(
        `the authority ${authority.name} carries ${keys.length} symbols instead of ${expected.size}`,
      );
      continue;
    }
    for (const [symbol, groupId] of Object.entries(authority.groupOf)) {
      const known = expected.get(symbol);
      if (known === undefined) {
        failures.push(`the authority ${authority.name} carries the unknown symbol ${symbol}`);
        continue;
      }
      if (known !== groupId) {
        failures.push(
          `the authority ${authority.name} carries the group ${groupId} for ${symbol} instead of ${known}`,
        );
      }
    }
  }
  return failures;
}
