/**
 * DLV3-DATA-102/103/104 shared normalization contracts.
 *
 * Rules enforced here (they are the same rules the falsification tests
 * later attack):
 *
 *  1. Schema is derived from the payload's own `fields` array, never from
 *     memory. A chunk whose declared fields do not satisfy the required
 *     contract is `invalid_schema` — never `valid`.
 *  2. Availability is per row. For fundamentals, availableAt comes from
 *     the publication date column and NEVER from the report/stat date.
 *  3. Every row of a multi-row payload is normalized. First/last row
 *     shortcuts are prohibited.
 *  4. A successful provider response with zero rows is `valid_empty`.
 *     An absent payload is `missing`. These never collapse.
 *  5. Unknown states stay `unknown`; they never become `false`.
 */

import { createHash } from 'node:crypto';

import { fieldSemantic } from './field-semantics.js';

export const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

/** Closed partition-state vocabulary (data-recovery-handoff/04 §4). */
export const PARTITION_STATES = [
  'planned',
  'running',
  'valid',
  'valid_empty',
  'invalid_schema',
  'invalid_content',
  'missing',
  'rate_limited',
  'permission_blocked',
  'failed_transient',
  'failed_terminal',
] as const;
export type PartitionState = (typeof PARTITION_STATES)[number];

/** Closed tri-state vocabulary. */
export const TRI_STATES = ['true', 'false', 'unknown'] as const;
export type TriState = (typeof TRI_STATES)[number];

export function sha256(v: string | Buffer): string {
  return createHash('sha256').update(v).digest('hex');
}

/** Deterministic canonical JSON: object keys sorted recursively, arrays ordered. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`non-finite number in canonical JSON: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported canonical JSON type: ${typeof value}`);
}

export function isRealIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/** BaoStock leaves empty strings for "not disclosed"; treat as unknown, never 0. */
export function optionalNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Optional date column. Empty string means "not disclosed" -> null (unknown). */
export function optionalDate(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const t = raw.trim();
  if (t === '') return null;
  return isRealIsoDate(t) ? t : null;
}

// ---------------------------------------------------------------------------
// Fundamentals field contract (DLV3-105 source: baostock query_profit_data)
// ---------------------------------------------------------------------------

/**
 * Fields BaoStock's `query_profit_data` actually returns. The column
 * presence is read from `payload.fields`; this list defines which of them
 * the strategy requires and, critically, which one carries availability.
 */
export const FUNDAMENTALS_REQUIRED_FIELDS = ['code', 'pubDate', 'statDate'] as const;

/** The column that defines availability. Never statDate/reportPeriod. */
export const FUNDAMENTALS_AVAILABLE_AT_FIELD = 'pubDate';

/** The column that defines the report period. Never availability. */
export const FUNDAMENTALS_REPORT_PERIOD_FIELD = 'statDate';

/**
 * Value columns carried into normalized facts.
 *
 * DLV3-DATA-112 §4.4: this list deliberately carries NO unit. It used to
 * hard-code `liqaShare: { unit: 'CNY' }`, which was wrong — `liqaShare` is
 * 流通股本, a FLOATING SHARE COUNT — and a second hard-coded unit table is
 * exactly the kind of drift the versioned registry exists to remove. Units
 * now come only from `field-semantics.ts` via `fieldSemantic()`.
 *
 * `kind` stays here because it describes the VALUE's shape (is it a ratio, a
 * currency amount, a count?) and is needed by the parser before the registry
 * is consulted; it never asserts a unit.
 */
export const FUNDAMENTALS_VALUE_FIELDS: ReadonlyArray<{
  name: string;
  kind: 'ratio_pct' | 'cny_per_share' | 'cny' | 'count';
}> = [
  { name: 'roeAvg', kind: 'ratio_pct' },
  { name: 'npMargin', kind: 'ratio_pct' },
  { name: 'gpMargin', kind: 'ratio_pct' },
  { name: 'netProfit', kind: 'cny' },
  { name: 'epsTTM', kind: 'cny_per_share' },
  { name: 'MBRevenue', kind: 'cny' },
  { name: 'totalShare', kind: 'count' },
  { name: 'liqaShare', kind: 'count' },
];

/**
 * Canonical unit for a fundamental value column, straight from the single
 * versioned registry. Returns 'unknown' for a column the registry does not
 * describe; it never falls back to a local table.
 */
export function canonicalUnitOf(fieldName: string): string {
  return fieldSemantic(fieldName)?.canonicalUnit ?? 'unknown';
}

export interface ChunkSchemaCheck {
  ok: boolean;
  missingRequired: string[];
  availableAtFieldPresent: boolean;
  reportPeriodFieldPresent: boolean;
  declaredFields: string[];
}

export function checkFundamentalsSchema(declaredFields: string[]): ChunkSchemaCheck {
  const present = new Set(declaredFields);
  const missingRequired = FUNDAMENTALS_REQUIRED_FIELDS.filter((f) => !present.has(f));
  return {
    ok: missingRequired.length === 0 && declaredFields.length > 0,
    missingRequired,
    availableAtFieldPresent: present.has(FUNDAMENTALS_AVAILABLE_AT_FIELD),
    reportPeriodFieldPresent: present.has(FUNDAMENTALS_REPORT_PERIOD_FIELD),
    declaredFields: [...declaredFields],
  };
}

// ---------------------------------------------------------------------------
// Corporate action field contract (DLV3-106 source: baostock query_dividend_data)
// ---------------------------------------------------------------------------

export const CORP_ACTION_REQUIRED_FIELDS = ['code', 'dividPlanAnnounceDate'] as const;

/**
 * Signal visibility comes from the plan announcement date only.
 * Record / ex / pay dates are post-announcement and must never be used
 * to decide whether a decision-maker could already see the event.
 */
export const CORP_ACTION_ANNOUNCEMENT_FIELD = 'dividPlanAnnounceDate';
export const CORP_ACTION_RECORD_FIELD = 'dividRegistDate';
export const CORP_ACTION_EX_FIELD = 'dividOperateDate';
export const CORP_ACTION_PAY_FIELD = 'dividPayDate';
export const CORP_ACTION_AGM_FIELD = 'dividAgmPumDate';
export const CORP_ACTION_CASH_BEFORE_TAX_FIELD = 'dividCashPsBeforeTax';
export const CORP_ACTION_CASH_AFTER_TAX_FIELD = 'dividCashPsAfterTax';
export const CORP_ACTION_STOCK_FIELD = 'dividStocksPs';
/** 转增: reserve converted to share capital. Also credits shares. */
export const CORP_ACTION_RESERVE_TO_STOCK_FIELD = 'dividReserveToStockPs';
/** First day the credited shares are tradable. */
export const CORP_ACTION_STOCK_MARKET_FIELD = 'dividStockMarketDate';

/**
 * Deterministic identity for one corporate action.
 *
 * Must incorporate every element that distinguishes two distinct events
 * for the same symbol, and must NOT incorporate the payload hash (a
 * re-captured identical event keeps its identity) — but the unique
 * constraint is (symbol, actionIdentity, provider, payloadHash) so the
 * hash remains part of the storage key while identity stays stable.
 */
/**
 * Event key: the DATE identity of a distribution.
 *
 * Providers may split one economic event across several rows, populating
 * the structured cash/bonus columns on only one of them (e.g. 000651 in
 * 2020 and 300476 in 2021 each appear twice with identical event dates,
 * with `dividCashPsBeforeTax` set on only one row). Amounts are
 * therefore ATTRIBUTES of an event, never part of its identity.
 */
export function corporateActionEventKey(input: {
  symbol: string;
  announcementDate: string | null;
  agmDate?: string | null;
  planDate?: string | null;
  recordDate: string | null;
  exDate: string | null;
  payoutDate: string | null;
  stockMarketDate?: string | null;
}): string {
  return [
    input.symbol,
    input.announcementDate ?? 'unknown',
    input.agmDate ?? 'unknown',
    input.planDate ?? 'unknown',
    input.recordDate ?? 'unknown',
    input.exDate ?? 'unknown',
    input.payoutDate ?? 'unknown',
    input.stockMarketDate ?? 'unknown',
  ].join('|');
}

export function corporateActionIdentity(input: {
  symbol: string;
  announcementDate: string | null;
  recordDate: string | null;
  exDate: string | null;
  payoutDate: string | null;
  grossCashPerShare: number | null;
  bonusSharesPerShare: number | null;
}): string {
  const parts = [
    input.symbol,
    input.announcementDate ?? 'unknown',
    input.recordDate ?? 'unknown',
    input.exDate ?? 'unknown',
    input.payoutDate ?? 'unknown',
    input.grossCashPerShare === null ? 'unknown' : input.grossCashPerShare.toFixed(6),
    input.bonusSharesPerShare === null ? 'unknown' : input.bonusSharesPerShare.toFixed(6),
  ];
  return sha256(parts.join('|'));
}

// ---------------------------------------------------------------------------
// Price / daily-state field contract (DLV3-104)
// ---------------------------------------------------------------------------

export const DAILY_BAR_REQUIRED_FIELDS = [
  'date', 'open', 'high', 'low', 'close', 'preclose',
  'volume', 'amount', 'adjustflag', 'turn', 'tradestatus', 'pctChg', 'isST',
] as const;

export const CNY_TICK = 0.01;

export type BoardRule =
  | 'main_10'
  | 'chinext_10'
  | 'chinext_20'
  | 'star_20'
  | 'st_5'
  | 'unknown';

export const CHINEXT_20_SWITCH_DATE = '2020-08-24';

/**
 * Resolve the board rule from symbol and trade date.
 *  - ST always uses 5%.
 *  - 688xxx STAR is always 20%.
 *  - 300xxx/301xxx ChiNext is 10% before 2020-08-24 and 20% after.
 *  - everything else is the 10% main board.
 *  - a symbol that is not 6 digits is unknown.
 */
export function resolveBoardRule(symbol: string, tradeDate: string, isSt: boolean): BoardRule {
  if (!/^\d{6}$/.test(symbol)) return 'unknown';
  if (isSt) return 'st_5';
  if (symbol.startsWith('688')) return 'star_20';
  if (symbol.startsWith('300') || symbol.startsWith('301')) {
    return tradeDate >= CHINEXT_20_SWITCH_DATE ? 'chinext_20' : 'chinext_10';
  }
  return 'main_10';
}

export function boardLimitRatio(board: BoardRule): number | null {
  switch (board) {
    case 'st_5':
      return 0.05;
    case 'main_10':
    case 'chinext_10':
      return 0.10;
    case 'chinext_20':
    case 'star_20':
      return 0.20;
    case 'unknown':
    default:
      return null;
  }
}

/**
 * Round to the CNY tick with explicit half-up semantics.
 *
 * The exchange rounds the theoretical limit price to the nearest tick.
 * JavaScript's Math.round is half-up for positive numbers, which matches
 * that rule; the epsilon guards against binary floating point producing
 * e.g. 10.809999999999999 for a value that must round to 10.81.
 */
export function roundToTick(price: number): number {
  if (!Number.isFinite(price)) return Number.NaN;
  const scaled = price * 100;
  // Nudge by a relative epsilon so exact .005 boundaries in binary
  // representation still round up.
  const nudged = scaled + Number.EPSILON * Math.abs(scaled) * 4;
  return Math.round(nudged) / 100;
}

export interface DailyLimitStates {
  boardRule: BoardRule;
  theoreticalLimitUp: number | null;
  theoreticalLimitDown: number | null;
  touchedLimitUpState: TriState;
  touchedLimitDownState: TriState;
  closedLimitUpState: TriState;
  closedLimitDownState: TriState;
  atOpenLimitUpState: TriState;
  atOpenLimitDownState: TriState;
  tradableAtOpenState: TriState;
}

/**
 * Derive the full limit-state set for one bar.
 *
 * `tradableAtOpen` is deliberately NOT inferred from high/low: a stock
 * whose high merely grazed the limit during the session is still
 * tradable at the open. At-open states come from the open price, and
 * tradability combines at-open limit, suspension and ST status.
 */
export function deriveDailyLimitStates(input: {
  symbol: string;
  tradeDate: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  preclose: number | null;
  tradestatus: number | null;
  isST: number | null;
}): DailyLimitStates {
  const isSt = input.isST === 1;
  const board = resolveBoardRule(input.symbol, input.tradeDate, isSt);
  const ratio = boardLimitRatio(board);

  const noPreclose = input.preclose === null || input.preclose === null || !Number.isFinite(input.preclose) || input.preclose <= 0;
  let up: number | null = null;
  let down: number | null = null;
  if (ratio !== null && !noPreclose && input.preclose !== null) {
    up = roundToTick(input.preclose * (1 + ratio));
    down = roundToTick(input.preclose * (1 - ratio));
  }

  const unknown: TriState = 'unknown';
  const b: TriState = 'false';
  const t: TriState = 'true';

  if (up === null || down === null) {
    return {
      boardRule: board,
      theoreticalLimitUp: up,
      theoreticalLimitDown: down,
      touchedLimitUpState: unknown,
      touchedLimitDownState: unknown,
      closedLimitUpState: unknown,
      closedLimitDownState: unknown,
      atOpenLimitUpState: unknown,
      atOpenLimitDownState: unknown,
      tradableAtOpenState: unknown,
    };
  }

  const eq = (a: number | null, target: number): TriState => {
    if (a === null) return unknown;
    return Math.abs(a - target) < 1e-9 ? t : b;
  };

  return {
    boardRule: board,
    theoreticalLimitUp: up,
    theoreticalLimitDown: down,
    // high/low: intraday touch
    touchedLimitUpState: eq(input.high, up),
    touchedLimitDownState: eq(input.low, down),
    // close: closed at the limit
    closedLimitUpState: eq(input.close, up),
    closedLimitDownState: eq(input.close, down),
    // open: at-open
    atOpenLimitUpState: eq(input.open, up),
    atOpenLimitDownState: eq(input.open, down),
    tradableAtOpenState: tradableAtOpen(input, up, down),
  };
}

function tradableAtOpen(
  input: {
    tradestatus: number | null;
    isST: number | null;
    open: number | null;
    preclose: number | null;
  },
  up: number,
  down: number,
): TriState {
  // A suspended day is never tradable, but the source states must be
  // present; otherwise unknown (never a silent false).
  if (input.tradestatus === null || input.open === null) return 'unknown';
  if (input.tradestatus === 0) return 'false';
  const atLimit =
    Math.abs(input.open - up) < 1e-9 || Math.abs(input.open - down) < 1e-9;
  return atLimit ? 'false' : 'true';
}
