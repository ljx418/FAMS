/**
 * PHASE31B-PROVIDER-BOUNDARY — the PRODUCER's request plan.
 *
 * The plan is the request denominator of the boundary: 2,601 logical provider units, the
 * calendar unit of M0 and the protocol probe of the pagination case. It is PURE: it reads
 * no data, it issues no request and it does not depend on the transport.
 *
 * The producer owns this construction. The independent verifier rebuilds the same units in
 * its OWN closure (verifier/plan.ts) and the third read-back rebuilds them again from the
 * sealed plan and from the protocol evidence. The three constructions never share an
 * implementation.
 */

import { phase31bCanonicalDigest } from './contracts.js';
import { Phase31BError } from './contracts.js';

/** The number of the logical provider units of the denominator. */
export const PHASE31B_LOGICAL_UNIT_COUNT = 2601;

/** The number of the symbols of the diagnostic universe. */
export const PHASE31B_SYMBOL_COUNT = 100;

/** The number of the groups of the diagnostic universe. */
export const PHASE31B_GROUP_COUNT = 13;

/** The fixed target window of the boundary. */
export const PHASE31B_TARGET_START = '2005-11-01';

/** The fixed target window of the boundary. */
export const PHASE31B_TARGET_END = '2026-10-28';

/** The exact field list of a history request. */
export const PHASE31B_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/** The frequency of a history request. */
export const PHASE31B_HISTORY_FREQUENCY = 'd';

/** The raw adjust flag of a history request. */
export const PHASE31B_ADJUSTFLAG_RAW = '3';

/** The qfq adjust flag of a history request. */
export const PHASE31B_ADJUSTFLAG_QFQ = '2';

/** The diagnostic benchmark of the P0 request. */
export const PHASE31B_P0_PROVIDER_CODE = 'sh.000300';

/** The first year of a dividend request. */
export const PHASE31B_DIVIDEND_FIRST_YEAR = 2005;

/** The last year of a dividend request. */
export const PHASE31B_DIVIDEND_LAST_YEAR = 2026;

/** The classes of one planned unit. */
export type Phase31BUnitClass = 'DENOMINATOR' | 'CALENDAR' | 'PROTOCOL_PROBE';

/** One logical unit of the plan. */
export interface Phase31BPlanUnit {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly orderKey: string;
  readonly unitClass: Phase31BUnitClass;
}

/**
 * The provider code of one six-digit symbol.
 *
 * The prefix is never guessed: a symbol whose first digit is neither 6 nor 0 nor 3 is
 * refused.
 */
export function phase31bProviderCode(symbol: string): string {
  if (!/^[0-9]{6}$/u.test(symbol)) {
    throw new Phase31BError('plan', `the symbol ${symbol} is not a six digit code`);
  }
  const prefix = symbol.slice(0, 1);
  if (prefix === '6') return `sh.${symbol}`;
  if (prefix === '0' || prefix === '3') return `sz.${symbol}`;
  throw new Phase31BError(
    'plan',
    `the symbol ${symbol} carries the unknown prefix ${prefix}; the prefix is never guessed`,
  );
}

/** The order key of one request unit. */
export function phase31bOrderKey(method: string, args: Readonly<Record<string, unknown>>): string {
  const code = typeof args['code'] === 'string' ? (args['code'] as string) : '';
  const year = args['year'] === undefined ? '' : String(args['year']);
  const adjustflag = typeof args['adjustflag'] === 'string' ? (args['adjustflag'] as string) : '';
  return `${method} ${code} ${year} ${adjustflag}`;
}

/** The logical identity of one request unit. */
export function phase31bLogicalId(method: string, args: Readonly<Record<string, unknown>>): string {
  return phase31bCanonicalDigest({ method, args });
}

/** Build one request unit. */
export function phase31bRequestUnit(
  method: string,
  args: Record<string, unknown>,
  unitClass: Phase31BUnitClass = 'DENOMINATOR',
): Phase31BPlanUnit {
  return Object.freeze({
    logicalId: phase31bLogicalId(method, args),
    method,
    args: Object.freeze({ ...args }),
    orderKey: phase31bOrderKey(method, args),
    unitClass,
  });
}

/** The calendar unit of M0. */
export function phase31bCalendarUnit(): Phase31BPlanUnit {
  return phase31bRequestUnit(
    'query_trade_dates',
    { start_date: PHASE31B_TARGET_START, end_date: PHASE31B_TARGET_END },
    'CALENDAR',
  );
}

/**
 * The codes of the malformed responses of the negative controls.
 *
 * Every one of them is a fixture code of the private provider: it never belongs to the
 * universe and it never belongs to the denominator.
 */
export const PHASE31B_SCENARIO_CODES: readonly string[] = Object.freeze([
  'sh.900001',
  'sh.900002',
  'sh.900003',
  'sh.900004',
  'sh.900005',
  'sh.900006',
  'sh.900007',
  'sh.900008',
]);

/**
 * The protocol probes of the boundary.
 *
 * The probes are NOT members of the 2,601 denominator: they carry their own codes, they
 * exist only to drive the two-page-plus-empty-terminal-page behaviour of the real SDK and
 * to drive the malformed responses of the negative controls, and they are retained as
 * evidence. The producer and the verifier both exclude them from the denominator, and the
 * third read-back knows them as probes.
 */
export function phase31bProbeUnits(): readonly Phase31BPlanUnit[] {
  const units: Phase31BPlanUnit[] = [];
  const history = (code: string, adjustflag: string): Phase31BPlanUnit =>
    phase31bRequestUnit(
      'query_history_k_data_plus',
      {
        code,
        fields: PHASE31B_HISTORY_FIELDS,
        start_date: PHASE31B_TARGET_START,
        end_date: PHASE31B_TARGET_END,
        frequency: PHASE31B_HISTORY_FREQUENCY,
        adjustflag,
      },
      'PROTOCOL_PROBE',
    );
  units.push(history('sh.600000', '1'));
  for (const code of PHASE31B_SCENARIO_CODES) {
    units.push(history(code, '3'));
  }
  return units;
}

/**
 * The complete request denominator of the seal P.
 *
 * The denominator is exactly 2,601 logical units and the listing date never shrinks it.
 */
export function phase31bPlanUnits(symbols: readonly string[]): readonly Phase31BPlanUnit[] {
  if (symbols.length !== PHASE31B_SYMBOL_COUNT) {
    throw new Phase31BError(
      'plan',
      `the plan carries ${symbols.length} symbols instead of ${PHASE31B_SYMBOL_COUNT}`,
    );
  }
  const units: Phase31BPlanUnit[] = [];
  for (const symbol of symbols) {
    units.push(phase31bRequestUnit('query_stock_basic', { code: phase31bProviderCode(symbol) }));
  }
  for (const symbol of symbols) {
    units.push(
      phase31bRequestUnit('query_history_k_data_plus', {
        code: phase31bProviderCode(symbol),
        fields: PHASE31B_HISTORY_FIELDS,
        start_date: PHASE31B_TARGET_START,
        end_date: PHASE31B_TARGET_END,
        frequency: PHASE31B_HISTORY_FREQUENCY,
        adjustflag: PHASE31B_ADJUSTFLAG_RAW,
      }),
    );
  }
  for (const symbol of symbols) {
    units.push(
      phase31bRequestUnit('query_history_k_data_plus', {
        code: phase31bProviderCode(symbol),
        fields: PHASE31B_HISTORY_FIELDS,
        start_date: PHASE31B_TARGET_START,
        end_date: PHASE31B_TARGET_END,
        frequency: PHASE31B_HISTORY_FREQUENCY,
        adjustflag: PHASE31B_ADJUSTFLAG_QFQ,
      }),
    );
  }
  for (const symbol of symbols) {
    units.push(
      phase31bRequestUnit('query_adjust_factor', {
        code: phase31bProviderCode(symbol),
        start_date: PHASE31B_TARGET_START,
        end_date: PHASE31B_TARGET_END,
      }),
    );
  }
  for (const symbol of symbols) {
    for (let year = PHASE31B_DIVIDEND_FIRST_YEAR; year <= PHASE31B_DIVIDEND_LAST_YEAR; year += 1) {
      units.push(
        phase31bRequestUnit('query_dividend_data', {
          code: phase31bProviderCode(symbol),
          year: String(year),
          yearType: 'report',
        }),
      );
    }
  }
  units.push(
    phase31bRequestUnit('query_history_k_data_plus', {
      code: PHASE31B_P0_PROVIDER_CODE,
      fields: PHASE31B_HISTORY_FIELDS,
      start_date: PHASE31B_TARGET_START,
      end_date: PHASE31B_TARGET_END,
      frequency: PHASE31B_HISTORY_FREQUENCY,
      adjustflag: PHASE31B_ADJUSTFLAG_RAW,
    }),
  );
  if (units.length !== PHASE31B_LOGICAL_UNIT_COUNT) {
    throw new Phase31BError(
      'plan',
      `the plan carries ${units.length} logical units instead of ${PHASE31B_LOGICAL_UNIT_COUNT}`,
    );
  }
  const identities = new Set(units.map((unit) => unit.logicalId));
  if (identities.size !== units.length) {
    throw new Phase31BError('plan', 'the plan carries a duplicate logical identity');
  }
  return units.slice().sort((left, right) =>
    left.orderKey < right.orderKey ? -1 : left.orderKey > right.orderKey ? 1 : 0,
  );
}

/** The whole plan of one run: the denominator, the calendar unit and the probe. */
export interface Phase31BPlan {
  readonly schemaVersion: 'fams.phase31b.plan.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly targetStart: string;
  readonly targetEnd: string;
  readonly symbolCount: number;
  readonly groupCount: number;
  readonly denominatorCount: number;
  readonly units: readonly Phase31BPlanUnit[];
  readonly calendar: Phase31BPlanUnit;
  readonly probes: readonly Phase31BPlanUnit[];
  readonly planSha256: string;
}

/** The sealed plan of one run. */
export function phase31bBuildPlan(symbols: readonly string[]): Phase31BPlan {
  const units = phase31bPlanUnits(symbols);
  const calendar = phase31bCalendarUnit();
  const probes = phase31bProbeUnits();
  const body = {
    schemaVersion: 'fams.phase31b.plan.v1' as const,
    stageId: 'PHASE31B-PROVIDER-BOUNDARY' as const,
    attempt: 'C0' as const,
    targetStart: PHASE31B_TARGET_START,
    targetEnd: PHASE31B_TARGET_END,
    symbolCount: symbols.length,
    groupCount: PHASE31B_GROUP_COUNT,
    denominatorCount: units.length,
    units,
    calendar,
    probes,
  };
  return Object.freeze({ ...body, planSha256: phase31bCanonicalDigest(body) });
}

/**
 * The digest of the denominator of the plan, without the calendar and the probe.
 *
 * The third read-back compares this digest with the one that it recomputes from the
 * protocol evidence: a removed, an added or a reordered unit changes it.
 */
export function phase31bDenominatorDigest(plan: Phase31BPlan): string {
  return phase31bCanonicalDigest({
    denominatorCount: plan.denominatorCount,
    logicalIds: plan.units.map((unit) => unit.logicalId).sort(),
  });
}
