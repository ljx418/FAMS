/**
 * Daily control V1 — the synthetic fixtures.
 *
 * Every fixture is explicitly SYNTHETIC, carries its complete generator specification and
 * is regenerated from that specification by the verifier. No real twenty-day series is
 * ever presented as synthetic, and no synthetic series is ever presented as real.
 *
 * The prices are engineered, not sampled: every symbol has its own drift, so the ranking
 * inside a group is deterministic and the held-aware retention of a third or fourth rank
 * can be tested exactly.
 *
 * R1 deltas against the C0 file (closed findings of 924):
 *   F05 — the fixture now carries the listing evidence (the IPO warm-up exemption), the
 *          dated risk-warning status, the dated price-limit rule set and the explicit
 *          special-session overrides, so the shared field validation has real facts to
 *          check.
 *   F06 — the price-limit rules and the ST status are part of the generator, so the
 *          ordinary +5% open, the ST limit and the missing-status cases are real
 *          synthetic paths.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  Arc1OriginalConfig,
  CorporateAction,
  DailyDataset,
  DAILY_CONTROL_ATTEMPT,
  PriceLimitRule,
  SessionOverride,
  StStatus,
  canonicalSha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.js';
import type { ArmRunResult } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.js';
import type {
  PersistedArm,
  PersistedDecision,
  PersistedFinalState,
  PersistedSession,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.js';

export interface SyntheticSymbolSpec {
  readonly symbol: string;
  readonly groupId: string;
  /** The price of the first session, in fen. */
  readonly baseFen: number;
  /** The daily drift of the qfq close, in basis points. */
  readonly driftBps: number;
  /** The constant raw basis over the qfq close, in fen. */
  readonly basisFen: number;
  /** The constant gap between the raw close and the raw open, in fen. */
  readonly openGapFen: number;
  readonly volumeBase: number;
}

export interface SyntheticShock {
  readonly symbol: string;
  /** The session offset from the first decision session. */
  readonly sessionOffset: number;
  /** The multiplicative price shock applied at that session. */
  readonly multiplier: number;
  /**
   * SESSION (the default) shocks the whole session; CLOSE shocks only the close, so the
   * open of that session is the unshocked one and a holding marked at the close shows a
   * real loss.
   */
  readonly scope?: 'SESSION' | 'CLOSE';
}

export interface SyntheticActionSpec {
  readonly actionId: string;
  readonly symbol: string;
  readonly type: 'CASH_DIVIDEND';
  readonly grossPerShareCny: string;
  readonly sourceSha256: string;
  readonly announcementOffset: number;
  readonly recordOffset: number;
  readonly exOffset: number;
  /** The pay date is the first Saturday after the ex session, so it is not a session. */
  readonly payOnSaturdayAfterEx: boolean;
  readonly coverageStatement: string;
}

export interface SyntheticSpec {
  readonly fixtureId: string;
  readonly kind: 'SYNTHETIC';
  /** The first calendar date, as an ISO date; the sessions are the business days. */
  readonly calendarStart: string;
  readonly sessionCount: number;
  readonly firstDecisionIndex: number;
  readonly decisionCount: number;
  readonly symbols: readonly SyntheticSymbolSpec[];
  readonly benchmark: { readonly baseFen: number; readonly driftBps: number };
  readonly shocks: readonly SyntheticShock[];
  readonly corporateActions: readonly SyntheticActionSpec[];
  /** The listing session of every symbol, as an offset from the calendar start. */
  readonly listingOffsets: Readonly<Record<string, number>>;
  /** The risk-warning status overrides, as offsets from the first decision session. */
  readonly stOverrides: readonly { readonly symbol: string; readonly fromOffset: number; readonly toOffset: number; readonly status: StStatus }[];
  /** The dated price-limit rule set. */
  readonly limitRules: readonly PriceLimitRule[];
  /** The explicit special-session overrides. */
  readonly sessionOverrides: readonly { readonly symbol: string; readonly offset: number; readonly kind: 'NO_LIMIT' | 'NO_PREV_CLOSE'; readonly reason: string }[];
}

const SYNTHETIC_DATE_PREFIX = 'SYN-';

/** The business-day calendar of a synthetic fixture. */
export function syntheticCalendar(spec: SyntheticSpec): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${spec.calendarStart}T00:00:00Z`);
  while (dates.length < spec.sessionCount) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(SYNTHETIC_DATE_PREFIX + cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/** The first Saturday strictly after an ISO date, as an ISO date. */
export function nextSaturdayIso(isoDate: string): string {
  const cursor = new Date(`${isoDate}T00:00:00Z`);
  do {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  } while (cursor.getUTCDay() !== 6);
  return cursor.toISOString().slice(0, 10);
}

/** The deterministic wobble of one symbol at one session, in basis points. */
function wobbleBps(symbol: string, sessionIndex: number): number {
  let hash = 2166136261;
  const text = `${symbol}#${sessionIndex}`;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % 41) - 20;
}

/** Build the qfq close series of one symbol. */
function qfqSeries(spec: SyntheticSpec, symbol: SyntheticSymbolSpec, shocks: readonly SyntheticShock[]): number[] {
  const values: number[] = [];
  let price = symbol.baseFen / 100;
  for (let index = 0; index < spec.sessionCount; index += 1) {
    price = price * (1 + symbol.driftBps / 10000) * (1 + wobbleBps(symbol.symbol, index) / 10000);
    const shock = shocks.find((entry) => entry.symbol === symbol.symbol && entry.sessionOffset + spec.firstDecisionIndex === index);
    values.push(shock ? price * shock.multiplier : price);
  }
  return values;
}

/** Build the group series of the fixture from the member qfq closes. */
export function buildGroupSeriesOf(dataset: DailyDataset): Map<string, number[]> {
  const series = new Map<string, number[]>();
  for (const groupId of dataset.groupIds) {
    const members = dataset.symbols.filter((symbol) => dataset.groupOf.get(symbol) === groupId).sort();
    const values: number[] = [];
    let previous = 100;
    for (let index = 0; index < dataset.calendar.length; index += 1) {
      if (index === 0) {
        values.push(100);
        previous = 100;
        continue;
      }
      const returns: number[] = [];
      for (const symbol of members) {
        const seriesForSymbol = dataset.qfqClose.get(symbol);
        const before = seriesForSymbol?.[index - 1];
        const after = seriesForSymbol?.[index];
        if (before === undefined || after === undefined || before === null || after === null) continue;
        if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) continue;
        returns.push(after / before - 1);
      }
      if (returns.length === 0) {
        values.push(previous);
        continue;
      }
      previous = previous * (1 + returns.reduce((a, b) => a + b, 0) / returns.length);
      values.push(previous);
    }
    series.set(groupId, values);
  }
  return series;
}

/** The listing evidence of one synthetic symbol. */
export function syntheticListingEvidence(spec: SyntheticSpec, calendar: readonly string[]): Map<string, { listingDate: string; sourceSha256: string }> {
  const evidence = new Map<string, { listingDate: string; sourceSha256: string }>();
  for (const symbol of spec.symbols) {
    const offset = spec.listingOffsets[symbol.symbol] ?? 0;
    const listingDate = calendar[Math.min(offset, calendar.length - 1)];
    evidence.set(symbol.symbol, {
      listingDate,
      sourceSha256: sha256Text(`SYNTHETIC_LISTING|${symbol.symbol}|${listingDate}`),
    });
  }
  return evidence;
}

/** Build the whole dataset of a synthetic fixture from its specification. */
export function buildSyntheticDataset(spec: SyntheticSpec): DailyDataset {
  const calendar = syntheticCalendar(spec);
  const decisionIndices: number[] = [];
  for (let offset = 0; offset < spec.decisionCount; offset += 1) decisionIndices.push(spec.firstDecisionIndex + offset);
  const executionIndices = decisionIndices.map((index) => index + 1);
  const symbols = spec.symbols.map((entry) => entry.symbol);
  const groupOf = new Map<string, string>();
  for (const entry of spec.symbols) groupOf.set(entry.symbol, entry.groupId);
  const groupIds = [...new Set(spec.symbols.map((entry) => entry.groupId))].sort();
  const qfqClose = new Map<string, (number | null)[]>();
  const volume = new Map<string, (number | null)[]>();
  const rawCloseFen = new Map<string, (number | null)[]>();
  const rawOpenFen = new Map<string, (number | null)[]>();
  const rawVolume = new Map<string, (number | null)[]>();
  const stStatus = new Map<string, StStatus[]>();
  const listingEvidence = syntheticListingEvidence(spec, calendar);
  for (const entry of spec.symbols) {
    const listingOffset = spec.listingOffsets[entry.symbol] ?? 0;
    const closes = qfqSeries(spec, entry, spec.shocks);
    const closesRounded = closes.map((value) => Math.round(value * 1e6) / 1e6);
    const unshocked = qfqSeries(spec, entry, []);
    // A symbol that is not listed yet has no observation at all.
    const listed = closesRounded.map((value, index) => (index < listingOffset ? null : value));
    qfqClose.set(entry.symbol, listed);
    const volumes = listed.map((value, index) => (value === null ? null : Math.round(entry.volumeBase * (1 + wobbleBps(`${entry.symbol}:v`, index) / 1000))));
    volume.set(entry.symbol, volumes);
    const rawCloses = listed.map((value) => (value === null ? null : Math.round(value * 100) + entry.basisFen));
    rawCloseFen.set(entry.symbol, rawCloses);
    // The open of a CLOSE-scoped shock is the unshocked open of that session.
    rawOpenFen.set(entry.symbol, rawCloses.map((value, index) => {
      if (value === null) return null;
      const shock = spec.shocks.find((candidate) => candidate.symbol === entry.symbol
        && candidate.scope === 'CLOSE'
        && candidate.sessionOffset + spec.firstDecisionIndex === index);
      const base = shock ? Math.round(unshocked[index] * 100) + entry.basisFen : value;
      return Math.max(1, base - entry.openGapFen);
    }));
    rawVolume.set(entry.symbol, volumes);
    const statuses: StStatus[] = [];
    for (let index = 0; index < spec.sessionCount; index += 1) {
      let status: StStatus = 'CLEAR';
      for (const override of spec.stOverrides) {
        if (override.symbol !== entry.symbol) continue;
        const absolute = spec.firstDecisionIndex + override.fromOffset;
        const until = spec.firstDecisionIndex + override.toOffset;
        if (index >= absolute && index <= until) status = override.status;
      }
      statuses.push(status);
    }
    stStatus.set(entry.symbol, statuses);
  }
  const benchmarkClose: number[] = [];
  let benchmarkPrice = spec.benchmark.baseFen / 100;
  for (let index = 0; index < spec.sessionCount; index += 1) {
    benchmarkPrice = benchmarkPrice * (1 + spec.benchmark.driftBps / 10000) * (1 + wobbleBps('benchmark', index) / 10000);
    benchmarkClose.push(Math.round(benchmarkPrice * 1e6) / 1e6);
  }
  const corporateActions: CorporateAction[] = spec.corporateActions.map((action) => {
    const announcementDate = calendar[spec.firstDecisionIndex + action.announcementOffset];
    const recordDate = calendar[spec.firstDecisionIndex + action.recordOffset];
    const exDate = calendar[spec.firstDecisionIndex + action.exOffset];
    const exIso = exDate.slice(SYNTHETIC_DATE_PREFIX.length);
    const payDate = action.payOnSaturdayAfterEx
      ? SYNTHETIC_DATE_PREFIX + nextSaturdayIso(exIso)
      : calendar[spec.firstDecisionIndex + action.exOffset + 1];
    return {
      actionId: action.actionId,
      symbol: action.symbol,
      type: action.type,
      announcementDate,
      recordDate,
      exDate,
      payDate,
      grossPerShareCny: action.grossPerShareCny,
      sourceSha256: action.sourceSha256,
      zeroShareComponent: true, zeroRightsComponent: true, shareRatio: 0, rightsRatio: 0, shareListingDate: null, rightsPaymentDate: null,
      exReferencePriceFen: Math.max(1, (rawCloseFen.get(action.symbol)?.[spec.firstDecisionIndex + action.exOffset - 1] ?? 0) - Math.round(Number(action.grossPerShareCny) * 100)),
      exReferenceSourceSha256: action.sourceSha256, exReferenceAvailableAt: announcementDate,
      coverageStatement: action.coverageStatement,
      coverageStartDate: calendar[0], coverageEndDate: calendar[calendar.length - 1], coverageSourceSha256: action.sourceSha256,
    };
  });
  const sessionOverrides = new Map<string, Map<string, SessionOverride>>();
  for (const override of spec.sessionOverrides) {
    const symbol = override.symbol;
    const date = calendar[spec.firstDecisionIndex + override.offset];
    const entries = sessionOverrides.get(symbol) ?? new Map<string, SessionOverride>();
    entries.set(date, { kind: override.kind, reason: override.reason, sourceSha256: sha256Text(JSON.stringify(override)), availableAt: calendar[0] });
    sessionOverrides.set(symbol, entries);
  }
  const partial: DailyDataset = {
    kind: 'SYNTHETIC',
    fixtureId: spec.fixtureId,
    calendar,
    symbols,
    groupOf,
    groupIds,
    qfqClose,
    volume,
    rawCloseFen,
    rawOpenFen,
    rawVolume,
    benchmarkClose,
    groupSeries: new Map<string, number[]>(),
    corporateActions,
    decisionIndices,
    executionIndices,
    generator: spec as unknown as Readonly<Record<string, unknown>>,
    stStatus,
    priceLimitRules: spec.limitRules,
    sessionOverrides,
  };
  return { ...partial, groupSeries: buildGroupSeriesOf(partial) };
}

// ---------------------------------------------------------------------------
// The specifications
// ---------------------------------------------------------------------------

const SYMBOLS: readonly SyntheticSymbolSpec[] = [
  // grp_a: five members with decreasing drift, so the ranks are 1..5 and the fifth is
  // still above its MA60. It is the negative control of the "rank five is not retained".
  { symbol: '000S01', groupId: 'grp_a', baseFen: 1000, driftBps: 30, basisFen: 3, openGapFen: 2, volumeBase: 1_000_000 },
  { symbol: '000S02', groupId: 'grp_a', baseFen: 1000, driftBps: 25, basisFen: 3, openGapFen: 2, volumeBase: 1_000_000 },
  { symbol: '000S03', groupId: 'grp_a', baseFen: 1000, driftBps: 22, basisFen: 3, openGapFen: 2, volumeBase: 1_000_000 },
  { symbol: '000S04', groupId: 'grp_a', baseFen: 1000, driftBps: 18, basisFen: 3, openGapFen: 2, volumeBase: 1_000_000 },
  { symbol: '000S05', groupId: 'grp_a', baseFen: 1000, driftBps: 16, basisFen: 3, openGapFen: 2, volumeBase: 1_000_000 },
  // grp_b: four rising members and one declining member. The declining member is below
  // its MA60 and is the negative control of the "a held symbol below the MA60 is not
  // retained".
  { symbol: '000S06', groupId: 'grp_b', baseFen: 1000, driftBps: 28, basisFen: 3, openGapFen: 2, volumeBase: 1_200_000 },
  { symbol: '000S07', groupId: 'grp_b', baseFen: 1000, driftBps: 24, basisFen: 3, openGapFen: 2, volumeBase: 1_200_000 },
  { symbol: '000S08', groupId: 'grp_b', baseFen: 1000, driftBps: 20, basisFen: 3, openGapFen: 2, volumeBase: 1_200_000 },
  { symbol: '000S09', groupId: 'grp_b', baseFen: 1000, driftBps: 12, basisFen: 3, openGapFen: 2, volumeBase: 1_200_000 },
  { symbol: '000S10', groupId: 'grp_b', baseFen: 1000, driftBps: -6, basisFen: 3, openGapFen: 2, volumeBase: 1_200_000 },
  // grp_c: eligible, but the third group is never selected.
  { symbol: '000S11', groupId: 'grp_c', baseFen: 1000, driftBps: 26, basisFen: 3, openGapFen: 2, volumeBase: 900_000 },
  { symbol: '000S12', groupId: 'grp_c', baseFen: 1000, driftBps: 15, basisFen: 3, openGapFen: 2, volumeBase: 900_000 },
  { symbol: '000S13', groupId: 'grp_c', baseFen: 1000, driftBps: 8, basisFen: 3, openGapFen: 2, volumeBase: 900_000 },
];

/** The frozen modelled price-limit rule set of the synthetic profile. */
export function syntheticLimitRules(): PriceLimitRule[] {
  return [
    {
      ruleId: 'synthetic-main-ordinary-v1',
      board: 'main',
      stVariant: 'ORDINARY',
      bandBps: 1000,
      effectiveFrom: 'SYN-2000-01-03',
      effectiveTo: null,
      availableAt: 'SYN-2000-01-03',
    },
    {
      ruleId: 'synthetic-main-risk-warning-v1',
      board: 'main',
      stVariant: 'RISK_WARNING',
      bandBps: 500,
      effectiveFrom: 'SYN-2000-01-03',
      effectiveTo: null,
      availableAt: 'SYN-2000-01-03',
    },
  ];
}

/** The three-decision vertical slice: D0 decides, D1 buys at the open, D2 rebalances. */
export function sliceSpec(): SyntheticSpec {
  return {
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-SLICE-3D-V1',
    kind: 'SYNTHETIC',
    calendarStart: '2009-05-18',
    sessionCount: 140,
    firstDecisionIndex: 130,
    decisionCount: 3,
    symbols: SYMBOLS,
    benchmark: { baseFen: 1000, driftBps: 18 },
    shocks: [
      // At the second decision session the second member of the selected group grp_c
      // falls below its MA60, so the arm sells it and buys the third member of grp_c.
      { symbol: '000S12', sessionOffset: 1, multiplier: 0.86 },
    ],
    corporateActions: [],
    listingOffsets: {},
    stOverrides: [],
    limitRules: syntheticLimitRules(),
    sessionOverrides: [],
  };
}

/** The dividend fixture: a cash dividend whose record date is a fill session. */
export function dividendSpec(): SyntheticSpec {
  return {
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-DIVIDEND-V1',
    kind: 'SYNTHETIC',
    calendarStart: '2009-05-18',
    sessionCount: 140,
    firstDecisionIndex: 130,
    decisionCount: 7,
    symbols: SYMBOLS,
    benchmark: { baseFen: 1000, driftBps: 18 },
    shocks: [],
    corporateActions: [
      {
        actionId: 'synthetic-action-cash-001',
        symbol: '000S01',
        type: 'CASH_DIVIDEND',
        grossPerShareCny: '0.025',
        sourceSha256: 'a'.repeat(64),
        announcementOffset: 0,
        recordOffset: 1,
        exOffset: 2,
        payOnSaturdayAfterEx: true,
        coverageStatement: 'SYNTHETIC_COMPLETE_ACTION_SET_FOR_THIS_FIXTURE',
      },
    ],
    listingOffsets: {},
    stOverrides: [],
    limitRules: syntheticLimitRules(),
    sessionOverrides: [],
  };
}

/**
 * The dividend fixture with a real gap between the record date and the ex date.
 *
 * The entitlement is snapshotted at the record close, the position is sold after the
 * record date, and the receivable only appears at the ex open (finding F07).
 */
export function dividendGapSpec(): SyntheticSpec {
  const base = dividendSpec();
  return {
    ...base,
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-DIVIDEND-GAP-V1',
    corporateActions: base.corporateActions.map((action) => ({ ...action, exOffset: 4 })),
  };
}

/** The rational rounding fixture: an amount that only rounds at the total level. */
export function rationalSpec(): SyntheticSpec {
  return {
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-RATIONAL-V1',
    kind: 'SYNTHETIC',
    calendarStart: '2009-05-18',
    sessionCount: 140,
    firstDecisionIndex: 130,
    decisionCount: 2,
    symbols: SYMBOLS,
    benchmark: { baseFen: 1000, driftBps: 18 },
    shocks: [],
    corporateActions: [
      {
        actionId: 'synthetic-action-cash-002',
        symbol: '000S01',
        type: 'CASH_DIVIDEND',
        // 0.005 CNY per share: two shares are one fen in total, never half a fen per share.
        grossPerShareCny: '0.005',
        sourceSha256: 'b'.repeat(64),
        announcementOffset: 0,
        recordOffset: 1,
        exOffset: 2,
        payOnSaturdayAfterEx: true,
        coverageStatement: 'SYNTHETIC_COMPLETE_ACTION_SET_FOR_THIS_FIXTURE',
      },
    ],
    listingOffsets: {},
    stOverrides: [],
    limitRules: syntheticLimitRules(),
    sessionOverrides: [],
  };
}

/**
 * The profit-tier fixture: a real gain that triggers tier 2 and a real SELL fill.
 *
 * The shock lifts one holding by more than 40% so that the risk reason is PROFIT_TIER_2
 * and the tier is realised by an actual fill (findings F02 and F10).
 */
export function profitTierSpec(): SyntheticSpec {
  const base = sliceSpec();
  return {
    ...base,
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-PROFIT-TIER-V1',
    decisionCount: 5,
    // Keep the gain through the execution open. A one-session spike followed by
    // an immediate 33% gap down only exercises a rejected sell, never a tier fill.
    shocks: [2, 3, 4, 5].map((sessionOffset) => ({ symbol: '000S01', sessionOffset, multiplier: 1.5 })),
  };
}

/**
 * The drawdown fixture: a real loss that opens an underwater episode.
 *
 * It gives the audit a non-empty underwater episode to compare against the persisted
 * report (finding F08).
 */
export function drawdownSpec(): SyntheticSpec {
  const base = sliceSpec();
  return {
    ...base,
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-DRAWDOWN-V1',
    decisionCount: 4,
    shocks: [{ symbol: '000S01', sessionOffset: 1, multiplier: 0.78, scope: 'CLOSE' }],
  };
}

/** The limit-rule fixture: one ordinary session, one risk-warning session. */
export function limitSpec(): SyntheticSpec {
  const base = sliceSpec();
  return {
    ...base,
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-LIMIT-V1',
    stOverrides: [
      { symbol: '000S01', fromOffset: 1, toOffset: 1, status: 'ST' },
      { symbol: '000S02', fromOffset: 1, toOffset: 1, status: 'UNKNOWN' },
    ],
  };
}

/** The warm-up fixture: one symbol is listed only shortly before the first decision. */
export function lateListingSpec(): SyntheticSpec {
  const base = sliceSpec();
  return {
    ...base,
    fixtureId: 'SYNTHETIC-DAILY-CONTROL-LATE-LISTING-V1',
    listingOffsets: { '000S13': 126 },
  };
}

/** The generator digest of a specification, used to bind a persisted fixture. */
export function specDigest(spec: SyntheticSpec): string {
  return canonicalSha256(spec);
}

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

export interface SerializedDataset {
  readonly kind: string;
  readonly fixtureId: string;
  readonly profile: string;
  readonly generator: Readonly<Record<string, unknown>> | null;
  readonly calendar: readonly string[];
  readonly symbols: readonly string[];
  readonly groupOf: Readonly<Record<string, string>>;
  readonly groupIds: readonly string[];
  readonly qfqClose: Readonly<Record<string, readonly (number | null)[]>>;
  readonly volume: Readonly<Record<string, readonly (number | null)[]>>;
  readonly rawCloseFen: Readonly<Record<string, readonly (number | null)[]>>;
  readonly rawOpenFen: Readonly<Record<string, readonly (number | null)[]>>;
  readonly rawVolume: Readonly<Record<string, readonly (number | null)[]>>;
  readonly benchmarkClose: readonly number[];
  readonly groupSeries: Readonly<Record<string, readonly number[]>>;
  readonly corporateActions: readonly CorporateAction[];
  readonly decisionIndices: readonly number[];
  readonly executionIndices: readonly number[];
  readonly stStatus: Readonly<Record<string, readonly StStatus[]>>;
  readonly priceLimitRules: readonly PriceLimitRule[];
  readonly sessionOverrides: Readonly<Record<string, Readonly<Record<string, SessionOverride>>>>;
  readonly listingEvidence: Readonly<Record<string, { readonly listingDate: string; readonly sourceSha256: string }>>;
}

/** Serialize a dataset for the persisted package. */
export function serializeDataset(dataset: DailyDataset): SerializedDataset {
  const toRecord = <T>(map: ReadonlyMap<string, T>): Record<string, T> => Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const listingEvidence: Record<string, { listingDate: string; sourceSha256: string }> = {};
  for (const symbol of dataset.symbols) {
    const firstFinite = (dataset.qfqClose.get(symbol) ?? []).findIndex((value) => value !== null && value !== undefined);
    const listingDate = firstFinite >= 0 ? dataset.calendar[firstFinite] : dataset.calendar[0];
    listingEvidence[symbol] = { listingDate, sourceSha256: sha256Text(`SYNTHETIC_LISTING|${symbol}|${listingDate}`) };
  }
  return {
    kind: dataset.kind,
    fixtureId: dataset.fixtureId,
    profile: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1',
    generator: dataset.generator,
    calendar: dataset.calendar,
    symbols: dataset.symbols,
    groupOf: Object.fromEntries([...dataset.groupOf.entries()].sort(([a], [b]) => a.localeCompare(b))),
    groupIds: dataset.groupIds,
    qfqClose: toRecord(dataset.qfqClose),
    volume: toRecord(dataset.volume),
    rawCloseFen: toRecord(dataset.rawCloseFen),
    rawOpenFen: toRecord(dataset.rawOpenFen),
    rawVolume: toRecord(dataset.rawVolume),
    benchmarkClose: dataset.benchmarkClose,
    groupSeries: toRecord(dataset.groupSeries),
    corporateActions: dataset.corporateActions,
    decisionIndices: dataset.decisionIndices,
    executionIndices: dataset.executionIndices,
    stStatus: toRecord(dataset.stStatus),
    priceLimitRules: dataset.priceLimitRules,
    sessionOverrides: Object.fromEntries([...dataset.sessionOverrides.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([symbol, entries]) => [symbol, Object.fromEntries([...entries.entries()].sort(([a], [b]) => a.localeCompare(b)))])),
    listingEvidence,
  };
}

/** Restore a dataset from its persisted form. */
export function deserializeDataset(serialized: SerializedDataset): DailyDataset {
  return {
    kind: serialized.kind as 'SYNTHETIC' | 'REAL_PROJECTION',
    fixtureId: serialized.fixtureId,
    calendar: serialized.calendar,
    symbols: serialized.symbols,
    groupOf: new Map(Object.entries(serialized.groupOf)),
    groupIds: serialized.groupIds,
    qfqClose: new Map(Object.entries(serialized.qfqClose)),
    volume: new Map(Object.entries(serialized.volume)),
    rawCloseFen: new Map(Object.entries(serialized.rawCloseFen)),
    rawOpenFen: new Map(Object.entries(serialized.rawOpenFen)),
    rawVolume: new Map(Object.entries(serialized.rawVolume)),
    benchmarkClose: serialized.benchmarkClose,
    groupSeries: new Map(Object.entries(serialized.groupSeries)),
    corporateActions: serialized.corporateActions,
    decisionIndices: serialized.decisionIndices,
    executionIndices: serialized.executionIndices,
    generator: serialized.generator,
    stStatus: new Map(Object.entries(serialized.stStatus)),
    priceLimitRules: serialized.priceLimitRules,
    sessionOverrides: new Map(Object.entries(serialized.sessionOverrides).map(([symbol, entries]) => [symbol, new Map(Object.entries(entries))])),
  };
}

/** The listing evidence of a persisted dataset. */
export function listingEvidenceOf(serialized: SerializedDataset): Map<string, { listingDate: string; sourceSha256: string }> {
  return new Map(Object.entries(serialized.listingEvidence));
}

// ---------------------------------------------------------------------------
// The persisted projection of one arm run
// ---------------------------------------------------------------------------

/** The persisted projection of one decision. */
export function toPersistedDecision(decision: DecisionResultLike): PersistedDecision {
  const signal = decision.signal;
  return {
    armId: decision.armId,
    decisionSessionIndex: decision.decisionSessionIndex,
    executionSessionIndex: decision.executionSessionIndex,
    decisionDate: decision.decisionDate,
    executionDate: decision.executionDate,
    signalAvailable: decision.signalAvailable,
    signalReason: decision.signalReason,
    signal: signal === null ? null : {
      decisionDate: signal.decisionDate,
      observedUniverseCount: signal.observedUniverseCount,
      unavailableSymbolCount: signal.unavailableSymbolCount,
      breadth20: signal.breadth20,
      breadth60: signal.breadth60,
      regime: signal.regime,
      selectedGroupIds: signal.selectedGroupIds,
      selectedSymbols: signal.selectedSymbols,
      groupRanks: signal.groupRanks.map((row) => ({ groupId: row.groupId, score: row.score, eligible: row.eligible })),
      stockRanks: signal.stockRanks.map((row) => ({
        symbol: row.symbol,
        groupId: row.groupId,
        score: row.score,
        baseScore: row.baseScore,
        overheatAdjustment: row.overheatAdjustment,
        eligible: row.eligible,
        above20: row.above20,
        above60: row.above60,
        priorClose: row.priorClose,
        ma20: row.ma20,
        ma60: row.ma60,
        r20: row.r20,
        r60: row.r60,
        r120: row.r120,
        volumeRatio: row.volumeRatio,
        volatility: row.volatility,
      })),
    },
    heldSymbols: decision.heldSymbols,
    riskRows: decision.riskRows,
    targets: decision.targets,
    intents: decision.intents,
    exposure: decision.exposure,
  };
}

interface DecisionResultLike {
  armId: string;
  decisionSessionIndex: number;
  executionSessionIndex: number;
  decisionDate: string;
  executionDate: string;
  signalAvailable: boolean;
  signalReason: string | null;
  signal: {
    decisionDate: string;
    observedUniverseCount: number;
    unavailableSymbolCount: number;
    breadth20: number;
    breadth60: number;
    regime: string;
    selectedGroupIds: readonly string[];
    selectedSymbols: readonly string[];
    groupRanks: readonly { groupId: string; score: number; eligible: boolean }[];
    stockRanks: readonly {
      symbol: string; groupId: string; score: number; baseScore: number; overheatAdjustment: number;
      eligible: boolean; above20: boolean; above60: boolean; priorClose: number; ma20: number; ma60: number;
      r20: number; r60: number; r120: number; volumeRatio: number; volatility: number;
    }[];
  } | null;
  heldSymbols: readonly string[];
  riskRows: PersistedDecision['riskRows'];
  targets: PersistedDecision['targets'];
  intents: PersistedDecision['intents'];
  exposure: PersistedDecision['exposure'];
}

/** The persisted projection of one session. */
export function toPersistedSession(session: SessionLike): PersistedSession {
  return {
    armId: session.armId,
    sessionIndex: session.sessionIndex,
    windowIndex: session.windowIndex,
    date: session.date,
    attempts: session.attempts,
    fills: session.fills,
    dividendEvents: session.dividendEvents,
    positions: session.positions,
    marketValueFen: session.marketValueFen,
    cashFen: session.cashFen,
    dividendAssetsFen: session.dividendAssetsFen,
    equityFen: session.equityFen,
    navFen: session.navFen,
    reportingPeakFen: session.reportingPeakFen,
    localPeakFen: session.localPeakFen,
    reservedFenAtClose: session.reservedFenAtClose,
  };
}

interface SessionLike {
  armId: string;
  sessionIndex: number;
  windowIndex: number;
  date: string;
  attempts: PersistedSession['attempts'];
  fills: PersistedSession['fills'];
  dividendEvents: PersistedSession['dividendEvents'];
  positions: PersistedSession['positions'];
  marketValueFen: number;
  cashFen: number;
  dividendAssetsFen: number;
  equityFen: number;
  navFen: number;
  reportingPeakFen: number;
  localPeakFen: number;
  reservedFenAtClose: number;
}

/** The persisted projection of the final state of one arm. */
export function toPersistedFinalState(state: ArmRunResult['finalState']): PersistedFinalState {
  return {
    armId: state.armId,
    cashFen: state.cashFen,
    holdings: state.holdings.map((holding) => ({ ...holding })),
    dividends: state.dividends.map((dividend) => ({ ...dividend })),
    reservations: state.reservations.map((reservation) => ({ ...reservation })),
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen: state.localPeakFen,
    recoveryCounter: state.recoveryCounter,
    cooldownUntilIndex: state.cooldownUntilIndex,
    sessionIndex: state.sessionIndex,
  };
}

/** The persisted projection of one whole arm run. */
export function toPersistedArm(run: ArmRunResult): PersistedArm {
  return {
    armId: run.armId,
    sessions: run.sessions.map((session) => toPersistedSession({ ...session, armId: run.armId })),
    decisions: run.decisions.map((decision) => toPersistedDecision(decision as unknown as DecisionResultLike)),
    finalState: toPersistedFinalState(run.finalState),
    report: {
      armId: run.report.armId,
      rejectedOrderCount: run.report.rejectedOrderCount,
      partialOrderCount: run.report.partialOrderCount,
      pendingDividendCount: run.report.pendingDividendCount,
      receivableDividendCount: run.report.receivableDividendCount,
      initialCashFen: run.report.initialCashFen,
      finalEquityFen: run.report.finalEquityFen,
      totalReturnPercent: run.report.totalReturnPercent,
      equityCurve: run.report.equityCurve,
      maxDrawdownPercent: run.report.maxDrawdownPercent,
      underwaterEpisodes: run.report.underwaterEpisodes,
      observationWindow: run.report.observationWindow,
      fillCount: run.report.fillCount,
      orderCount: run.report.orderCount,
      totalFeesFen: run.report.totalFeesFen,
      realizedPnlFen: run.report.realizedPnlFen,
      dividendGrossFen: run.report.dividendGrossFen,
      dividendTaxFen: run.report.dividendTaxFen,
      dividendNetFen: run.report.dividendNetFen,
      turnoverFen: run.report.turnoverFen,
      reservedFenAtEnd: run.report.reservedFenAtEnd,
      openOrderCount: run.report.openOrderCount,
      profitClosure: run.report.profitClosure,
    },
  };
}

// ---------------------------------------------------------------------------
// The candidate package writer
// ---------------------------------------------------------------------------

export interface PackageManifestFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface PackageManifest {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly profileId: string;
  readonly files: readonly PackageManifestFile[];
  readonly rootSha256: string;
}

export interface CandidatePackage {
  readonly packageRoot: string;
  readonly manifest: PackageManifest;
  readonly manifestSha256: string;
  readonly payloadFiles: readonly string[];
}

/** The frozen REQUIRED file set of a candidate package (finding F04). */
export const REQUIRED_PACKAGE_FILES: readonly string[] = Object.freeze([
  'config.json',
  'decisions.jsonl',
  'final-state.json',
  'independent-report.json',
  'inputs.json',
  'manifest.json',
  'policy.json',
  'report.json',
  'sessions.jsonl',
  'SHA256SUMS',
]);

/** The payload files of a candidate package, in the frozen order. */
export const PAYLOAD_FILES: readonly string[] = Object.freeze([
  'inputs.json',
  'config.json',
  'policy.json',
  'decisions.jsonl',
  'sessions.jsonl',
  'final-state.json',
  'report.json',
  'independent-report.json',
]);

/** Write one file, create only. */
export function writeCreateOnly(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, { flag: 'wx' });
}

/** The manifest of a package directory. */
export function buildPackageManifest(packageRoot: string, payloadFiles: readonly string[]): { manifest: PackageManifest; sums: string } {
  const files: PackageManifestFile[] = payloadFiles.map((relative) => {
    const absolute = path.join(packageRoot, relative);
    return { path: relative, bytes: fs.statSync(absolute).size, sha256: sha256Text(fs.readFileSync(absolute, 'utf8')) };
  }).sort((left, right) => left.path.localeCompare(right.path));
  const rootSha256 = canonicalSha256(files.map((file) => ({ path: file.path, sha256: file.sha256 })));
  const manifest: PackageManifest = {
    schemaVersion: 'leader.daily-control.manifest.v1',
    stageId: 'LEADER-DAILY-CONTROL-20261114',
    attempt: DAILY_CONTROL_ATTEMPT,
    profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1',
    files,
    rootSha256,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const sums = [...files.map((file) => `${file.sha256}  ${file.path}`), `${sha256Text(manifestText)}  manifest.json`].join('\n');
  return { manifest, sums: `${sums}\n` };
}

/** The content of every payload file of a candidate package. */
export function candidatePayloadFiles(input: {
  readonly dataset: DailyDataset;
  readonly configs: readonly Arc1OriginalConfig[];
  readonly persisted: readonly PersistedArm[];
  readonly arms: readonly ArmRunResult[];
  readonly admission: unknown;
  readonly audit: unknown;
  readonly boundHashes: Record<string, string>;
  readonly selfFiles: readonly string[];
  readonly selfHashes: Readonly<Record<string, string>>;
  readonly status: string;
  readonly failure: unknown;
}): Record<string, string> {
  return {
    'inputs.json': `${JSON.stringify(serializeDataset(input.dataset), null, 2)}\n`,
    'config.json': `${JSON.stringify({
      schemaVersion: 'leader.daily-control.config.v1',
      stageId: 'LEADER-DAILY-CONTROL-20261114',
      attempt: DAILY_CONTROL_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1',
      boundHashes: input.boundHashes,
      arms: input.configs,
      armConfigHashes: Object.fromEntries(input.configs.map((config) => [config.id, canonicalSha256(config)])),
      gradualRebuild: false,
      executionPolicy: 'NEXT_RAW_OPEN_DIAGNOSTIC',
      referenceExecutionPolicy: 'ORIGINAL_ENGINE_EXECUTED_AT_THE_NEXT_RAW_CLOSE',
      selfFiles: input.selfFiles,
      selfHashes: input.selfHashes,
      qualification: {
        formalReady: false,
        economicReady: false,
        historicalPIT: false,
        alphaQualified: false,
        productionReady: false,
        syntheticOnly: true,
      },
      budget: {
        realEconomicProducerInvocations: 0,
        priorEconomicExecutions: 8,
        conditionalFutureMaximum: 2,
        networkBudget: 0,
      },
    }, null, 2)}\n`,
    'policy.json': `${JSON.stringify({
      schemaVersion: 'leader.daily-control.policy.v1',
      feeBpsOneWayAllIn: 5,
      dividendWithholdingBps: 2000,
      accountTradeBandBps: 600,
      initialCashFenPerArm: 10000000,
      lotRule: { buyMinimum: 100, buyIncrement: 100, sellMinimum: 100, sellIncrement: 100, oddLotFullLiquidationAllowed: true },
      tickFen: 1,
      limitBands: { main: 0.10, mainRiskWarning: 0.05, star: 0.20, chinext: 0.20 },
      settlement: 'T+1',
      executionAttempt: 'ONE_ATTEMPT_AT_THE_NEXT_CANONICAL_OPEN',
      competitionOrder: ['RISK_OR_LIQUIDATION_SELL', 'ORDINARY_REDUCE_SELL', 'BUY'],
      dividendLifecycle: ['RECORD_CLOSE_ENTITLEMENT', 'EX_OPEN_RECEIVABLE', 'PAY_SESSION_CLOSE_PENDING', 'NEXT_OPEN_CASH'],
      accountBandComparison: 'EXACT_INTEGER_CROSS_MULTIPLICATION_NO_PRE_ROUNDING',
      priceLimitResolution: 'ONE_APPLICABLE_DATED_RULE_BY_ST_STATUS_OR_SESSION_OVERRIDE',
      modelAssumptions: [
        'MODEL_ASSUMPTION_ORDINARY_A_SHARE_LOT_RULES',
        'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS',
        'MODEL_ASSUMPTION_TICK_0_01_CNY',
        'MODEL_ASSUMPTION_T_PLUS_1_SETTLEMENT',
        'MODEL_ASSUMPTION_FIVE_BP_ALL_IN_NO_EXTRA_TAX_STACK',
        'MODEL_ASSUMPTION_FIXED_20_PERCENT_DIVIDEND_WITHHOLDING',
      ],
      forbidden: ['GRADUAL_REBUILD', 'SEVENTY_PERCENT_CORE_CONTROL', 'GRID', 'PRICE_BAND', 'QFQ_AS_RAW', 'FORCED_LIQUIDATION'],
    }, null, 2)}\n`,
    'decisions.jsonl': `${input.persisted.flatMap((arm) => arm.decisions.map((decision) => JSON.stringify(decision))).join('\n')}\n`,
    'sessions.jsonl': `${input.persisted.flatMap((arm) => arm.sessions.map((session) => JSON.stringify(session))).join('\n')}\n`,
    'final-state.json': `${JSON.stringify({
      schemaVersion: 'leader.daily-control.final-state.v1',
      arms: input.persisted.map((arm) => arm.finalState),
    }, null, 2)}\n`,
    'report.json': `${JSON.stringify({
      schemaVersion: 'leader.daily-control.report.v1',
      stageId: 'LEADER-DAILY-CONTROL-20261114',
      attempt: DAILY_CONTROL_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1',
      fixtureId: input.dataset.fixtureId,
      fixtureKind: input.dataset.kind,
      status: input.status,
      failure: input.status === 'FAILED' ? { failure: input.failure, partialSessions: input.arms.map((arm) => ({ armId: arm.armId, partialSession: arm.partialSession, finalState: arm.finalState })) } : input.failure,
      admission: input.admission,
      fixtureInvocations: 1,
      realEconomicProducerInvocations: 0,
      priorEconomicExecutions: 8,
      arms: input.arms.map((arm) => arm.report),
      decisions: input.persisted.map((arm) => arm.decisions.length),
      sessions: input.persisted.map((arm) => arm.sessions.length),
    }, null, 2)}\n`,
    'independent-report.json': `${JSON.stringify(input.audit, null, 2)}\n`,
  };
}

/** Write a whole candidate package, create only. */
export function writeCandidatePackage(packageRoot: string, payload: Record<string, string>): CandidatePackage {
  for (const relative of PAYLOAD_FILES) {
    writeCreateOnly(path.join(packageRoot, relative), payload[relative]);
  }
  const { manifest, sums } = buildPackageManifest(packageRoot, [...PAYLOAD_FILES]);
  writeCreateOnly(path.join(packageRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeCreateOnly(path.join(packageRoot, 'SHA256SUMS'), sums);
  const manifestSha256 = sha256Text(fs.readFileSync(path.join(packageRoot, 'manifest.json'), 'utf8'));
  return { packageRoot, manifest, manifestSha256, payloadFiles: [...PAYLOAD_FILES] };
}
