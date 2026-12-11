/**
 * DLV3-800 / Stage 7A — the FROZEN Stage 7A data contract, expressed as code.
 *
 * Authority:
 *   docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/
 *     06_STAGE7_FROZEN_IMPLEMENTATION_CONTRACT.md
 *     08_STAGE7A_FROZEN_DATA_CONTRACT.md
 *
 * This module carries ONLY the frozen constants, the closed vocabularies and
 * the source-identity table. It deliberately contains no data, no I/O and no
 * normalisation logic: the production semantics in `data/*.ts` remain the
 * single implementation of every field mapping (08 §1).
 */

import { createHash } from 'node:crypto';

/** The access gate of every Stage 7A domain (08 §5). Nothing may exceed it. */
export const STAGE7A_CUTOFF = '2024-09-30';

/** The frozen research return window (06 §2 / 08 header). */
export const STAGE7A_RESEARCH_WINDOW = Object.freeze({
  from: '2021-10-01',
  to: STAGE7A_CUTOFF,
});

/** Price / benchmark / trade-state preheat start (08 §5). */
export const STAGE7A_PREHEAT_FROM = '2020-10-01';

/** Financial / dividend report periods start (08 §5). */
export const STAGE7A_REPORT_PERIOD_FROM = '2018-01-01';

/** The final hold-out is never readable in Stage 7A (08 §5, 06 §1). */
export const STAGE7A_HOLDOUT_FROM = '2025-10-01';

/** The first date of the final hold-out, used by the adapter's refusal. */
export const HOLDOUT_FROM = STAGE7A_HOLDOUT_FROM;

/** The only date basis a domain may declare (08 §5). */
export type Stage7aDateBasis =
  | 'snapshotDate'
  | 'tradeDate'
  | 'availableAt'
  | 'publishedAt'
  | 'announcementDate';

export type Stage7aDomain =
  | 'membership'
  | 'security_master'
  | 'raw_ohlc'
  | 'daily_state'
  | 'fundamentals_profit'
  | 'fundamentals_cashflow'
  | 'industry'
  | 'corporate_actions'
  | 'benchmark'
  | 'proxy_series';

export interface Stage7aDomainSpec {
  readonly domain: Stage7aDomain;
  /** the physical partition key of the domain */
  readonly partitionKey: string;
  /** the fact identity of the domain (08 §3) */
  readonly factIdentity: string;
  /** the date basis that gates the access of this domain */
  readonly dateBasis: Stage7aDateBasis;
  /** the frozen access gate of the domain; it is never derived from the data */
  readonly maxDate: string;
  /** the authority of the domain (08 §3) */
  readonly authority: string;
  /** the semantics the domain carries */
  readonly semantics: string;
  /** the units the domain carries (08 §2) */
  readonly units: readonly string[];
}

export const STAGE7A_DOMAINS: readonly Stage7aDomainSpec[] = Object.freeze([
  {
    domain: 'membership',
    partitionKey: 'snapshotDate',
    factIdentity: 'indexCode|symbol|effectiveFrom',
    dateBasis: 'snapshotDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_hs300_stocks',
    semantics: 'historical CSI300 membership snapshot; effectiveFrom/effectiveTo intervals; no backfill from a later snapshot',
    units: ['count'],
  },
  {
    domain: 'security_master',
    partitionKey: 'symbol',
    factIdentity: 'symbol',
    dateBasis: 'availableAt',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_stock_basic',
    semantics: 'listing identity: ipoDate, delistDate, security type, listing status',
    units: ['date', 'enum'],
  },
  {
    domain: 'raw_ohlc',
    partitionKey: 'symbol-year',
    factIdentity: 'symbol|tradeDate|raw_unadjusted',
    dateBasis: 'tradeDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_history_k_data_plus adjustflag=3 (raw, unadjusted)',
    semantics: 'raw unadjusted OHLC, preclose, volume, amount, tradestatus, isST; adjustflag must be 3',
    units: ['cny_per_share', 'shares', 'cny'],
  },
  {
    domain: 'daily_state',
    partitionKey: 'symbol-year',
    factIdentity: 'symbol|tradeDate',
    dateBasis: 'tradeDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'raw OHLC bar + production data/daily-state.ts',
    semantics: 'tri-state ST/suspended/limit/tradable; two projections: open_execution and eod_market',
    units: ['tri_state', 'cny_per_share'],
  },
  {
    domain: 'fundamentals_profit',
    partitionKey: 'symbol-reportYear',
    factIdentity: 'symbol|reportPeriod|availableAt',
    dateBasis: 'availableAt',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_profit_data',
    semantics: 'availableAt=pubDate, reportPeriod=statDate; roeAvg, npMargin, netProfit, epsTTM, totalShare, liqaShare',
    units: ['ratio_fraction', 'cny', 'shares', 'cny_per_share'],
  },
  {
    domain: 'fundamentals_cashflow',
    partitionKey: 'symbol-reportYear',
    factIdentity: 'symbol|reportPeriod|availableAt',
    dateBasis: 'availableAt',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_cash_flow_data',
    semantics: 'availableAt=pubDate, reportPeriod=statDate; CFOToNP, CFOToGr and the cash-flow ratios of the frozen registry',
    units: ['ratio_fraction'],
  },
  {
    domain: 'industry',
    partitionKey: 'symbol',
    factIdentity: 'symbol|industryCode|effectiveFrom',
    dateBasis: 'publishedAt',
    maxDate: STAGE7A_CUTOFF,
    authority: 'CNINFO p_stock2110 historical industry classification',
    semantics: 'effectiveFrom/effectiveTo/publishedAt/sourceHash; a current label may never backfill history',
    units: ['enum', 'date'],
  },
  {
    domain: 'corporate_actions',
    partitionKey: 'symbol-announcementYear',
    factIdentity: 'corporateActionEventKey(...)',
    dateBasis: 'announcementDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'BaoStock query_dividend_data',
    semantics: 'announcement/record/ex/pay/stockMarket dates, cash before tax, stock and reserve shares',
    units: ['cny_per_share', 'date'],
  },
  {
    domain: 'benchmark',
    partitionKey: 'code',
    factIdentity: 'code|tradeDate',
    dateBasis: 'tradeDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'CSI official index performance endpoint (csindex.com.cn)',
    semantics: 'total return proven by the source authoritative name; level > 0',
    units: ['index_level'],
  },
  {
    domain: 'proxy_series',
    partitionKey: 'code',
    factIdentity: 'code|tradeDate',
    dateBasis: 'tradeDate',
    maxDate: STAGE7A_CUTOFF,
    authority: 'public price series of 512890',
    semantics: 'kind=price_proxy, promotionEligible=false; never enters a formal benchmark gate',
    units: ['cny_per_share'],
  },
]);

export function stage7aDomain(domain: Stage7aDomain): Stage7aDomainSpec {
  const found = STAGE7A_DOMAINS.find((d) => d.domain === domain);
  if (!found) throw new Error(`STAGE7A_UNKNOWN_DOMAIN: ${domain}`);
  return found;
}

/**
 * The closed partition-state vocabulary (08 §2).
 *
 * A successful partition with zero rows is `valid_empty`; a partition without a
 * file is `missing`; `unknown` never becomes `false` or `0`.
 */
export const STAGE7A_PARTITION_STATES = Object.freeze([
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
] as const);

export type Stage7aPartitionState = (typeof STAGE7A_PARTITION_STATES)[number];

export const STAGE7A_FACT_STATES = Object.freeze([
  'loaded',
  'duplicate_exact',
  'conflict',
  'missing',
] as const);

export type Stage7aFactState = (typeof STAGE7A_FACT_STATES)[number];

/** The closed purpose vocabulary of a value open (06 §1, 08 §3.1). */
export type Stage7aPurpose =
  | 'partition_metadata'
  | 'membership_interval'
  | 'security_master'
  | 'ohlc_open_execution'
  | 'ohlc_eod_market'
  | 'fundamentals_pit'
  | 'industry_interval'
  | 'corporate_action_planned'
  | 'benchmark_total_return'
  | 'proxy_price_series'
  | 'independent_recomputation';

/** The two non-mixable projections of a raw bar (08 §3.1). */
export type Stage7aProjection = 'open_execution' | 'eod_market';

/** The purpose → projection binding. A mismatch is refused. */
export const STAGE7A_PURPOSE_PROJECTION: Readonly<Record<Stage7aPurpose, Stage7aProjection | null>> =
  Object.freeze({
    partition_metadata: null,
    membership_interval: null,
    security_master: null,
    ohlc_open_execution: 'open_execution',
    ohlc_eod_market: 'eod_market',
    fundamentals_pit: null,
    industry_interval: null,
    corporate_action_planned: null,
    benchmark_total_return: null,
    proxy_price_series: null,
    independent_recomputation: null,
  });

/** The fields an `open_execution` projection may expose (08 §3.1). */
export const STAGE7A_OPEN_PROJECTION_FIELDS: readonly string[] = Object.freeze([
  'date',
  'open',
  'preclose',
  'suspendedState',
  'atOpenLimitUpState',
  'atOpenLimitDownState',
  'tradableAtOpenState',
  'theoreticalLimitUp',
  'theoreticalLimitDown',
  'boardRule',
  'observedAt',
]);

/** The fields an `eod_market` projection may expose (08 §3.1). */
export const STAGE7A_EOD_PROJECTION_FIELDS: readonly string[] = Object.freeze([
  'date',
  'open',
  'high',
  'low',
  'close',
  'preclose',
  'volume',
  'amount',
  'isStState',
  'suspendedState',
  'touchedLimitUpState',
  'touchedLimitDownState',
  'closedLimitUpState',
  'closedLimitDownState',
  'availableAt',
  'observedAt',
]);

/** The error codes Stage 7A may raise. The set is closed. */
export const STAGE7A_ERROR_CODES = Object.freeze([
  'DATA_SEMANTICS_SOURCE_DRIFT',
  'VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT',
  'VALUE_ACCESS_SYMLINK_ESCAPE',
  'VALUE_ACCESS_DIRECTORY_FORBIDDEN',
  'VALUE_ACCESS_DATE_BOUND_EXCEEDED',
  'VALUE_ACCESS_DATE_BASIS_MISMATCH',
  'VALUE_VISIBILITY_PURPOSE_MISMATCH',
  'VALUE_OPEN_TRACE_REQUIRED',
  'DIRECT_FS_READ_FORBIDDEN',
  'SUBPROCESS_READ_FORBIDDEN',
  'RECURSIVE_CHECKSUM_FORBIDDEN',
  'MIXED_DATE_FILE_FORBIDDEN',
  'HOLDOUT_READ_FORBIDDEN',
  'PARTITION_CONSERVATION_VIOLATION',
  'FACT_CONSERVATION_VIOLATION',
  'BENCHMARK_SEMANTICS_NOT_PROVEN',
  'PROMOTION_NOT_ELIGIBLE',
  'DUPLICATE_EXACT_MERGE_FORBIDDEN',
  'CONFLICT_RESOLUTION_FORBIDDEN',
  'STAGE7A_OWNER_LOCK_HELD',
  'STAGE7A_WRITER_ACTIVE',
  'STAGE7A_FROZEN_INPUT_DRIFT',
  'STAGE7A_SEALED_TREE_WRITE_FORBIDDEN',
  'STAGE7A_UNSAFE_OUTPUT_ROOT',
] as const);

export type Stage7aErrorCode = (typeof STAGE7A_ERROR_CODES)[number];

export class Stage7aError extends Error {
  readonly code: Stage7aErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: Stage7aErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7aError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The frozen production-semantics identities of 08 §1.
 *
 * Stage 7A may not re-implement any field mapping, unit conversion, identity
 * builder or guard. Before any value I/O, each file must still hash to the
 * frozen value; a drift is `DATA_SEMANTICS_SOURCE_DRIFT` and never silently
 * adopts the new semantics.
 */
export const STAGE7A_SEMANTICS_SOURCE_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'data/contracts.ts': 'cbd476fa6f092325c12c447144569f7ecc0763789ba9aba0faa3522f624cd9fe',
  'data/baostock-semantics.ts': 'ebcf837025a95f232925806a6caa37f7563acc17620fb48fd61f81e7ee7a23cd',
  'data/corporate-action-semantics.ts': '83720d6f7df2359fced0b22321a7a02972bccc27cdc934be3ef3dcc21bb2504b',
  'data/daily-state.ts': '0265d44961b7b6fe71ca54747e83574ce65635dd7ee80682c3b9d9b148c0124d',
  'data/field-semantics.ts': '1ee178c64cd2757e24284f6c7caf75593b06d06343abea168e10b05cdc15858d',
  'data/industry-accessor.ts': '8a176a4734ba7a1b051cf2fa49885a4961c0a1b1052f3f0608d4b32a03b2a3c8',
  'data/l1-field-evaluation.ts': '8633a8621769811292f658a9adb4e7cbddea30bc457e85e086e2339be373d844',
  'data/l1-field-registry.ts': 'f41e08d0b5fe625192ab25356249e7ee2476651b5b7e703bd17623e25ca0b7eb',
  'data/l1-identities.ts': '7051cdc9574fe896e5cc6c676654320dcc082506989882dea4ca326dc440f06a',
  'data/l1-integrity-guards.ts': '32e247e47996bee459502657cbe56fed5cb3cc64eaaf90b6f93996b286be5217',
  'data/membership.ts': 'd1dd26b9d2bd21dfb20df062a0f14e2d3f7f64525a606f58fd0100674ff6ce65',
  'data/pit-accessors.ts': 'e0277b86a7d3ea4158d74bbfd34c81e65bf7debf98bf6f624fdc118dfc1d5f2f',
  'data/raw-ohlc-acquisition.ts': '360aa58382f006086832f8c6436a30c1985bf693184fd628727b346c577be67f',
  'data/l2-access-policy.ts': '369e72c3dcd2923348109b4524b0ca395d1166f90494d8be7535b6d02a775153',
  'data/l2-gates.ts': 'a51f6e4d8ace14a6cd6aa34b85d7c6d1cb1a410deaa1b7bde7e90d77b64d5c6a',
});

/** The sha256 of a byte buffer, in the canonical lower-case hex form. */
export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** The canonical JSON form used by every Stage 7A hash. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

/** The sha256 of the canonical JSON form of a value. */
export function canonicalSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}
