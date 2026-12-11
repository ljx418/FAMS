/**
 * Share lifecycle V2 — the synthetic fixtures with the real action fields of 966.
 *
 * Every fixture is explicitly SYNTHETIC. The ONLY real facts it carries are the four
 * anchored corporate actions of input manifest 966: their dates, their bonus and reserve
 * components, their gross cash and their source hash. Everything else — the calendar of
 * the warm-up, the prices, the volumes, the group and benchmark series, the price-limit
 * rules, the initial position and the share-tax policy — is SYNTHETIC and is regenerated
 * from its own generator specification.
 *
 * A fixture is never a real strategy position and never a real return (contract 965 §4).
 *
 * The generator (this file, not a copied V1 engine) builds, for one event:
 *
 *   - 120 synthetic warm-up sessions, so the ARC-1 signal is observable at the first
 *     decision, followed by the 21 FROZEN real window sessions of 960;
 *   - a rising raw price that reaches the pre-drop level P0 exactly at the first
 *     decision session, so the ARC-1 target of the first decision is exactly 1000
 *     shares at that price, and a flat price from there to the record session;
 *   - a hard price drop at the record session (the ex-rights reference of the next
 *     session is computed from the record close), which triggers the ORDINARY 9% hard
 *     stop of the unchanged ARC-1 controls and therefore the full-liquidation intent
 *     that the ex-date conversion needs;
 *   - the ex-rights adjusted ex reference (prevClose - cash) / F and the ex session
 *     priced at that reference, so the issuance is a pure bucket migration and never
 *     an income;
 *   - a backward-adjusted qfq series that is continuous across the ex date, so the
 *     signal never sees an artificial ex-rights jump.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_R15_CONFIG,
  FIXED_WINDOW_SESSIONS,
  SHARE_LIFECYCLE_POLICY,
  SHARE_LIFECYCLE_ATTEMPT,
  SHARE_LIFECYCLE_SOURCE_FILES,
  SEALED_FACT_ROOT,
  PriceLimitRule,
  SHARE_SOURCE_ANCHORS,
  ShareDataset,
  ShareLifecycleAction,
  ShareSourceAnchor,
  ShareTaxObligation,
  StStatus,
  canonicalJson,
  canonicalSha256,
  rationalFromDecimal,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import {
  ExpectedControllerContext,
  runtimeJobIdentity,
  shareDatasetCanonicalObject,
  shareDatasetIdentitySha256,
  sharePolicyCanonicalText,
  sharePolicyIdentitySha256,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.js';
import type { ShareArmRunResult } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.js';
import type {
  FixtureExpectation,
  PersistedShareArm,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.js';

export { FIXED_WINDOW_SESSIONS, SHARE_SOURCE_ANCHORS };
export type { FixtureExpectation, PersistedShareArm };

// ---------------------------------------------------------------------------
// The generator specification of one fixture
// ---------------------------------------------------------------------------

/** The synthetic share-tax policy of the fixtures (a MODEL_ASSUMPTION, never a fact). */
export const SYNTHETIC_SHARE_TAX_POLICY = 'SYNTHETIC_SHARE_TAX_POLICY_V1';
export const SYNTHETIC_SHARE_TAX_PER_SHARE_FEN = '0.05';
/** The synthetic rights coverage statement of the fixtures. */
export const SYNTHETIC_RIGHTS_COVERAGE = 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT';

/** The number of synthetic warm-up sessions before the frozen window. */
export const WARMUP_SESSIONS = 120;
/** The number of shares the first decision buys, in every fixture. */
export const ENTRY_SHARES = 1000;

export interface ShareFixtureSpec {
  readonly fixtureId: string;
  /** SYNTHETIC_WITH_REAL_ACTION_FIELDS for the anchored events, SYNTHETIC for the
   *  pure synthetic control fixture whose listing falls outside the window. */
  readonly kind: 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS';
  readonly symbol: string;
  readonly anchor: ShareSourceAnchor;
  /** The flat raw price (in fen) from the first decision session to the record session. */
  readonly preDropPriceFen: number;
  /** The raw close (in fen) of the record session, after the hard-stop drop. */
  readonly recordCloseFen: number;
  /** The ex-rights adjusted ex reference price (in fen). */
  readonly exReferenceFen: number;
  /** The synthetic share-tax amount per newly issued share (in fen). */
  readonly shareTaxPerShareFen: string;
  /** The synthetic coverage evidence of the fixture. */
  readonly coverageSourceSha256: string;
}

/** The four fixture specifications, one per anchored event. */
export const SHARE_FIXTURE_SPECS: readonly ShareFixtureSpec[] = Object.freeze([
  Object.freeze({
    fixtureId: 'share-v2-000063-2009',
    kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    symbol: '000063',
    anchor: SHARE_SOURCE_ANCHORS[0],
    preDropPriceFen: 2200,
    recordCloseFen: 1980,
    exReferenceFen: 1500,
    shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
    coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
  }),
  Object.freeze({
    fixtureId: 'share-v2-000651-2009',
    kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    symbol: '000651',
    anchor: SHARE_SOURCE_ANCHORS[1],
    preDropPriceFen: 2250,
    recordCloseFen: 2025,
    exReferenceFen: 1330,
    shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
    coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
  }),
  Object.freeze({
    fixtureId: 'share-v2-002230-2009',
    kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    symbol: '002230',
    anchor: SHARE_SOURCE_ANCHORS[2],
    preDropPriceFen: 2287,
    recordCloseFen: 2059,
    exReferenceFen: 1356,
    shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
    coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
  }),
  Object.freeze({
    fixtureId: 'share-v2-600089-2009',
    kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    symbol: '600089',
    anchor: SHARE_SOURCE_ANCHORS[3],
    preDropPriceFen: 2287,
    recordCloseFen: 2059,
    exReferenceFen: 1366,
    shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
    coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
  }),
]);

/**
 * The pure synthetic control fixture.
 *
 * Its listing date falls AFTER the observation window, so the shares that the listing
 * lock keeps out of the ex open survive to the end of the window as a pending position.
 * It is the fixture that proves that a pending share is valued at the raw close, keeps
 * its exact cost and is never counted twice (contract 965 S04, S05 and S07).
 */
export const SYNTHETIC_PENDING_FIXTURE: ShareFixtureSpec = Object.freeze({
  fixtureId: 'share-v2-synthetic-pending',
  kind: 'SYNTHETIC',
  symbol: '600001',
  anchor: Object.freeze({
    logicalId: 'div-synthetic-600001-2009',
    rowIndex: 0,
    symbol: '600001',
    bonusField: 'SYNTHETIC_bonusRatio',
    reserveField: 'SYNTHETIC_reserveRatio',
    bonusRatio: '0.200000',
    reserveRatio: '0.300000',
    cashBeforeTax: '0.1',
    cashAfterTaxSourceOnly: '0.07',
    recordDate: '2009-06-02',
    exDate: '2009-06-03',
    shareListingDate: '2009-06-25',
    payDate: '2009-06-09',
    sourceSha256: '5a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9',
  }),
  preDropPriceFen: 2287,
  recordCloseFen: 2059,
  exReferenceFen: 1366,
  shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
  coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
});

// ---------------------------------------------------------------------------
// The calendar
// ---------------------------------------------------------------------------

/** The ISO date of a day offset from a date, without any time zone. */
function addDays(isoDate: string, days: number): string {
  const base = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

function isWeekend(isoDate: string): boolean {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/**
 * The synthetic calendar: the warm-up business days before the frozen window, followed
 * by the 21 frozen real window sessions of 960.
 */
export function shareFixtureCalendar(): string[] {
  const warmup: string[] = [];
  let cursor = FIXED_WINDOW_SESSIONS[0];
  while (warmup.length < WARMUP_SESSIONS) {
    cursor = addDays(cursor, -1);
    if (isWeekend(cursor)) continue;
    warmup.push(cursor);
  }
  warmup.reverse();
  return [...warmup, ...FIXED_WINDOW_SESSIONS];
}

// ---------------------------------------------------------------------------
// The action of one fixture
// ---------------------------------------------------------------------------

/** The synthetic share-tax obligation of a fixture action. */
export function syntheticShareTaxOf(spec: ShareFixtureSpec, action: ShareLifecycleAction): ShareTaxObligation {
  return {
    classification: 'MODEL_ASSUMPTION',
    perShareFen: spec.shareTaxPerShareFen,
    totalFen: null,
    source: null,
    policy: SYNTHETIC_SHARE_TAX_POLICY,
    recognitionDate: action.exDate,
    debitDate: action.exDate,
    availableAt: action.exDate,
  };
}

/** The corporate action of one fixture: the anchored real fields and the synthetic tax. */
export function fixtureActionOf(spec: ShareFixtureSpec): ShareLifecycleAction {
  const anchor = spec.anchor;
  const bonus = rationalFromDecimal(anchor.bonusRatio);
  const reserve = rationalFromDecimal(anchor.reserveRatio);
  const kind = bonus.numerator > 0n && reserve.numerator > 0n
    ? 'SHARE_BONUS_AND_TRANSFER'
    : bonus.numerator > 0n ? 'SHARE_BONUS' : reserve.numerator > 0n ? 'SHARE_TRANSFER' : 'CASH_ONLY';
  let announcementDate = anchor.recordDate; // explicitly synthetic for the pure model fixture
  if (spec.kind !== 'SYNTHETIC') {
    const payload = fs.readFileSync(path.join('/repo', SEALED_FACT_ROOT, 'results/all-provider-action-fields.jsonl'), 'utf8');
    if (sha256Text(payload) !== '98618d2f6ac8112ab8adac31f354a49d9a5f23c39e891c3b54d79378a0bab7c2') throw new Error('FROZEN_ACTION_ROWS_HASH_MISMATCH');
    const row = payload.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as {
      logicalId: string; rowIndex: number; sourceSha256: string; providerFields: Record<string, string>;
    }).find((row) => row.logicalId === anchor.logicalId && row.rowIndex === anchor.rowIndex && row.sourceSha256 === anchor.sourceSha256);
    if (!row?.providerFields.dividPlanAnnounceDate) throw new Error(`FROZEN_ANNOUNCEMENT_MISSING:${anchor.logicalId}`);
    announcementDate = row.providerFields.dividPlanAnnounceDate;
  }
  const action: ShareLifecycleAction = {
    actionId: `action|${anchor.logicalId}|${anchor.rowIndex}`,
    logicalId: anchor.logicalId,
    rowIndex: anchor.rowIndex,
    symbol: anchor.symbol,
    kind,
    announcementDate,
    recordDate: anchor.recordDate,
    exDate: anchor.exDate,
    shareListingDate: anchor.shareListingDate,
    payDate: anchor.payDate,
    cashGrossPerShareCny: anchor.cashBeforeTax,
    cashAfterTaxSourceOnly: anchor.cashAfterTaxSourceOnly,
    bonusRatio: anchor.bonusRatio,
    reserveRatio: anchor.reserveRatio,
    sourceSha256: anchor.sourceSha256,
    sourceBonusField: anchor.bonusField,
    sourceReserveField: anchor.reserveField,
    sourceCashField: 'dividCashPsBeforeTax',
    sourceRawText: null,
    classification: spec.kind === 'SYNTHETIC' ? 'MODEL' : 'SOURCE_FACT',
    coverageStatement: 'SYNTHETIC_FIXTURE_COVERAGE: the anchored provider row of 966 with an explicit synthetic interval',
    coverageStartDate: FIXED_WINDOW_SESSIONS[0],
    coverageEndDate: FIXED_WINDOW_SESSIONS.at(-1)!,
    coverageSourceSha256: spec.coverageSourceSha256,
    rightsCoverage: SYNTHETIC_RIGHTS_COVERAGE,
    rightsRatio: '0',
    rightsPaymentDate: null,
    exReferencePriceFen: spec.exReferenceFen,
    exReferenceSourceSha256: spec.coverageSourceSha256,
    exReferenceAvailableAt: anchor.recordDate,
    shareTax: {
      classification: 'MODEL_ASSUMPTION',
      perShareFen: spec.shareTaxPerShareFen,
      totalFen: null,
      source: null,
      policy: SYNTHETIC_SHARE_TAX_POLICY,
      recognitionDate: anchor.exDate,
      debitDate: anchor.exDate,
      availableAt: anchor.exDate,
    },
    fractionalPolicy: 'BLOCK_UNLESS_INTEGER',
    fractionalPolicySource: null,
  };
  return action;
}

// ---------------------------------------------------------------------------
// The price, volume and qfq series
// ---------------------------------------------------------------------------

/** The raw close series of one fixture, in fen. */
export function fixtureRawCloseFen(spec: ShareFixtureSpec, calendar: readonly string[]): number[] {
  const recordIndex = calendar.indexOf(spec.anchor.recordDate);
  const exIndex = calendar.indexOf(spec.anchor.exDate);
  if (recordIndex < 0 || exIndex < 0) throw new Error('FIXTURE_CALENDAR_MISSING_EVENT');
  const closes: number[] = [];
  for (let index = 0; index < calendar.length; index += 1) {
    if (index < WARMUP_SESSIONS) {
      const ramp = 0.9 + 0.1 * ((index / WARMUP_SESSIONS) ** 3);
      closes.push(Math.round(spec.preDropPriceFen * ramp));
      continue;
    }
    if (index === recordIndex) {
      closes.push(spec.recordCloseFen);
      continue;
    }
    if (index >= exIndex) {
      closes.push(spec.exReferenceFen);
      continue;
    }
    closes.push(spec.preDropPriceFen);
  }
  return closes;
}

/** The raw open series of one fixture, in fen. */
export function fixtureRawOpenFen(spec: ShareFixtureSpec, calendar: readonly string[], closes: readonly number[]): number[] {
  const exIndex = calendar.indexOf(spec.anchor.exDate);
  const opens: number[] = [];
  for (let index = 0; index < calendar.length; index += 1) {
    if (index === exIndex) {
      opens.push(spec.exReferenceFen);
      continue;
    }
    opens.push(index === 0 ? closes[0] : closes[index - 1]);
  }
  return opens;
}

/**
 * The backward-adjusted qfq series of one fixture, in CNY.
 *
 * The adjustment factor of one ex event is `exReference / previousClose`, so the series
 * is continuous across the ex date and the signal never sees an artificial jump.
 */
export function fixtureQfqClose(spec: ShareFixtureSpec, calendar: readonly string[], closes: readonly number[]): number[] {
  const exIndex = calendar.indexOf(spec.anchor.exDate);
  const factor = exIndex > 0 ? spec.exReferenceFen / closes[exIndex - 1] : 1;
  return closes.map((close, index) => (index < exIndex ? (close / 100) * factor : close / 100));
}

/** The benchmark series of one fixture: a strictly rising series. */
export function fixtureBenchmarkClose(calendar: readonly string[]): number[] {
  return calendar.map((_date, index) => 100 * (0.9 + 0.1 * ((index / calendar.length) ** 3)));
}

/** The group series of one fixture: the mean member return of the single group. */
export function fixtureGroupSeries(qfq: readonly number[]): number[] {
  const values: number[] = [];
  let previous = 100;
  for (let index = 0; index < qfq.length; index += 1) {
    if (index === 0) {
      values.push(100);
      continue;
    }
    const prior = qfq[index - 1];
    const current = qfq[index];
    if (!Number.isFinite(prior) || !Number.isFinite(current) || prior === 0) {
      values.push(previous);
      continue;
    }
    previous = previous * (1 + (current / prior - 1));
    values.push(previous);
  }
  return values;
}

/** The dated price-limit rules of one fixture. */
export function fixturePriceLimitRules(calendar: readonly string[]): PriceLimitRule[] {
  return [{
    ruleId: 'SYNTHETIC_MAIN_ORDINARY',
    board: 'main',
    stVariant: 'ORDINARY',
    bandBps: 1000,
    effectiveFrom: calendar[0],
    effectiveTo: null,
    availableAt: calendar[0],
  }];
}

// ---------------------------------------------------------------------------
// The dataset builder
// ---------------------------------------------------------------------------

export interface BuiltShareFixture {
  readonly dataset: ShareDataset;
  readonly expectation: FixtureExpectation;
  readonly generator: Readonly<Record<string, unknown>>;
  readonly spec: ShareFixtureSpec;
}

/**
 * Build the fixture of one anchored event.
 *
 * The expected sets (the sessions, the decisions, the intents, the fills and the final
 * holdings) are derived from the GENERATOR SPECIFICATION, never from the output of a
 * run (contract 965 M8).
 */
export function buildShareFixture(spec: ShareFixtureSpec): BuiltShareFixture {
  const calendar = shareFixtureCalendar();
  const action = fixtureActionOf(spec);
  const closes = fixtureRawCloseFen(spec, calendar);
  const opens = fixtureRawOpenFen(spec, calendar, closes);
  const qfq = fixtureQfqClose(spec, calendar, closes);
  const volume = calendar.map(() => 1_000_000);
  const benchmark = fixtureBenchmarkClose(calendar);
  const groupSeries = fixtureGroupSeries(qfq);
  const stStatus = new Map<string, StStatus[]>([[spec.symbol, calendar.map(() => 'CLEAR' as StStatus)]]);
  const decisionIndices = FIXED_WINDOW_SESSIONS.slice(0, 20).map((date) => calendar.indexOf(date));
  const executionIndices = FIXED_WINDOW_SESSIONS.slice(1, 21).map((date) => calendar.indexOf(date));

  const dataset: ShareDataset = {
    kind: spec.kind,
    fixtureId: spec.fixtureId,
    calendar,
    symbols: [spec.symbol],
    groupOf: new Map([[spec.symbol, 'SYNTHETIC_GROUP_1']]),
    groupIds: ['SYNTHETIC_GROUP_1'],
    qfqClose: new Map([[spec.symbol, qfq]]),
    volume: new Map([[spec.symbol, volume]]),
    rawCloseFen: new Map([[spec.symbol, closes]]),
    rawOpenFen: new Map([[spec.symbol, opens]]),
    rawVolume: new Map([[spec.symbol, volume]]),
    rawHighFen: new Map([[spec.symbol, closes.map((close, index) => Math.max(close, opens[index]))]]),
    rawLowFen: new Map([[spec.symbol, closes.map((close, index) => Math.min(close, opens[index]))]]),
    rawPrecloseFen: new Map([[spec.symbol, closes.map((_close, index) => calendar[index] === spec.anchor.exDate
      ? spec.exReferenceFen : index > 0 ? closes[index - 1] : closes[0])]]),
    benchmarkClose: benchmark,
    groupSeries: new Map([['SYNTHETIC_GROUP_1', groupSeries]]),
    shareActions: [action],
    decisionIndices,
    executionIndices,
    generator: null,
    stStatus,
    priceLimitRules: fixturePriceLimitRules(calendar),
    sessionOverrides: new Map(),
  };

  const generator = {
    fixtureId: spec.fixtureId,
    kind: spec.kind,
    symbol: spec.symbol,
    warmupSessions: WARMUP_SESSIONS,
    preDropPriceFen: spec.preDropPriceFen,
    recordCloseFen: spec.recordCloseFen,
    exReferenceFen: spec.exReferenceFen,
    entryShares: ENTRY_SHARES,
    anchor: spec.anchor,
    shareTaxPolicy: SYNTHETIC_SHARE_TAX_POLICY,
    shareTaxPerShareFen: spec.shareTaxPerShareFen,
    rightsCoverage: SYNTHETIC_RIGHTS_COVERAGE,
    coverageSourceSha256: spec.coverageSourceSha256,
    volumePerSession: 1_000_000,
    pricePath: 'CUBIC_RAMP_TO_PRE_DROP_LEVEL_THEN_FLAT_THEN_RECORD_DROP_THEN_EX_REFERENCE',
    qfqAdjustment: 'BACKWARD_ADJUSTED_EX_REFERENCE_OVER_PREVIOUS_CLOSE',
    syntheticParts: ['CALENDAR_WARMUP', 'PRICES', 'VOLUMES', 'BENCHMARK', 'GROUP_SERIES', 'PRICE_LIMIT_RULES', 'SHARE_TAX_POLICY', 'RIGHTS_COVERAGE'],
    realParts: ['ACTION_DATES', 'ACTION_BONUS_RATIO', 'ACTION_RESERVE_RATIO', 'ACTION_CASH_BEFORE_TAX', 'ACTION_SOURCE_SHA256'],
  };
  const withGenerator: ShareDataset = { ...dataset, generator };

  // ---- the expected sets, derived from the specification ----
  const recordIndex = calendar.indexOf(spec.anchor.recordDate);
  const exIndex = calendar.indexOf(spec.anchor.exDate);
  const listingIndex = calendar.indexOf(spec.anchor.shareListingDate);
  const bonusQty = Math.round(ENTRY_SHARES * Number(rationalFromDecimal(spec.anchor.bonusRatio).numerator) / Number(rationalFromDecimal(spec.anchor.bonusRatio).denominator));
  const transferQty = Math.round(ENTRY_SHARES * Number(rationalFromDecimal(spec.anchor.reserveRatio).numerator) / Number(rationalFromDecimal(spec.anchor.reserveRatio).denominator));
  const factor = 1 + bonusQty / ENTRY_SHARES + transferQty / ENTRY_SHARES;
  const convertedSell = Math.round(ENTRY_SHARES * factor);
  // The tradable limit at the ex open: the old shares plus the new shares that are
  // already listed at that session.
  const listedAtEx = listingIndex === exIndex ? bonusQty + transferQty : 0;
  const exFillQty = Math.min(convertedSell, ENTRY_SHARES + listedAtEx);
  const expiredQty = convertedSell - exFillQty;
  const residualAfterEx = ENTRY_SHARES + bonusQty + transferQty - exFillQty;

  const expectedIntents: { armId: string; decisionDate: string; symbol: string; side: string; requestedQty: number }[] = [];
  const expectedFills: { armId: string; date: string; symbol: string; side: string; quantity: number }[] = [];
  const expectedFinalHoldings: { armId: string; symbol: string; economicQty: number; tradableQty: number; pendingListingQty: number }[] = [];
  // The decision sessions at which the residual pending position is offered again: from
  // the ex session close up to (but excluding) the listing session.
  const windowExIndex = FIXED_WINDOW_SESSIONS.indexOf(spec.anchor.exDate);
  const windowListingIndex = FIXED_WINDOW_SESSIONS.indexOf(spec.anchor.shareListingDate);
  const listingInsideWindow = windowListingIndex >= 0;
  const decisionDates = FIXED_WINDOW_SESSIONS.slice(0, 20);
  const residualDecisionDates = residualAfterEx > 0
    ? decisionDates.slice(windowExIndex, listingInsideWindow ? windowListingIndex : decisionDates.length)
    : [];
  for (const armId of ['r15-band6', 'c4-overheat-only-stock-ablation']) {
    expectedIntents.push({ armId, decisionDate: FIXED_WINDOW_SESSIONS[0], symbol: spec.symbol, side: 'buy', requestedQty: ENTRY_SHARES });
    expectedFills.push({ armId, date: FIXED_WINDOW_SESSIONS[1], symbol: spec.symbol, side: 'buy', quantity: ENTRY_SHARES });
    expectedIntents.push({ armId, decisionDate: spec.anchor.recordDate, symbol: spec.symbol, side: 'sell', requestedQty: ENTRY_SHARES });
    expectedFills.push({ armId, date: spec.anchor.exDate, symbol: spec.symbol, side: 'sell', quantity: exFillQty });
    for (const decisionDate of residualDecisionDates) {
      expectedIntents.push({ armId, decisionDate, symbol: spec.symbol, side: 'sell', requestedQty: residualAfterEx });
    }
    if (residualAfterEx > 0 && listingInsideWindow) {
      // The shares that the listing lock kept out of the ex open are sold on the first
      // session on which they are listed.
      expectedFills.push({ armId, date: FIXED_WINDOW_SESSIONS[windowListingIndex], symbol: spec.symbol, side: 'sell', quantity: residualAfterEx });
    }
    if (residualAfterEx > 0 && !listingInsideWindow) {
      // The listing is outside the window: the pending position survives to the end.
      expectedFinalHoldings.push({ armId, symbol: spec.symbol, economicQty: residualAfterEx, tradableQty: 0, pendingListingQty: residualAfterEx });
    }
  }

  const expectation: FixtureExpectation = {
    fixtureId: spec.fixtureId,
    kind: spec.kind,
    symbol: spec.symbol,
    armIds: ['r15-band6', 'c4-overheat-only-stock-ablation'],
    sessionDates: FIXED_WINDOW_SESSIONS,
    decisionDates: FIXED_WINDOW_SESSIONS.slice(0, 20),
    expectedActions: [{
      actionId: action.actionId,
      symbol: spec.symbol,
      recordDate: spec.anchor.recordDate,
      exDate: spec.anchor.exDate,
      shareListingDate: spec.anchor.shareListingDate,
      payDate: spec.anchor.payDate,
      entitledQty: ENTRY_SHARES,
      bonusQty,
      transferQty,
    }],
    expectedIntents,
    expectedFills,
    expectedFinalHoldings,
  };

  return { dataset: withGenerator, expectation, generator, spec };
}

/** All four fixtures, in the frozen order of the anchors. */
export function buildAllShareFixtures(): BuiltShareFixture[] {
  return [...SHARE_FIXTURE_SPECS.map((spec) => buildShareFixture(spec)), buildShareFixture(SYNTHETIC_PENDING_FIXTURE)];
}

// ---------------------------------------------------------------------------
// The serialization of a dataset
// ---------------------------------------------------------------------------

export interface SerializedShareDataset {
  readonly kind: string;
  readonly fixtureId: string;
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
  readonly shareActions: readonly ShareLifecycleAction[];
  readonly decisionIndices: readonly number[];
  readonly executionIndices: readonly number[];
  readonly generator: Readonly<Record<string, unknown>> | null;
  readonly stStatus: Readonly<Record<string, readonly StStatus[]>>;
  readonly priceLimitRules: readonly PriceLimitRule[];
}

export function serializeShareDataset(dataset: ShareDataset): SerializedShareDataset {
  return shareDatasetCanonicalObject(dataset) as unknown as SerializedShareDataset;
}

/** The listing evidence of a fixture: the synthetic listing date of its symbol. */
export function fixtureListingEvidence(dataset: ShareDataset): Map<string, { listingDate: string; sourceSha256: string }> {
  const evidence = new Map<string, { listingDate: string; sourceSha256: string }>();
  for (const symbol of dataset.symbols) {
    evidence.set(symbol, { listingDate: dataset.calendar[0], sourceSha256: canonicalSha256({ symbol, listingDate: dataset.calendar[0] }) });
  }
  return evidence;
}

// ---------------------------------------------------------------------------
// The identity of the eleven allow-listed source files
// ---------------------------------------------------------------------------

/** The eleven allow-listed source files of this stage (activation 974). */
export const SELF_FILES: readonly string[] = SHARE_LIFECYCLE_SOURCE_FILES;

/** The hashes of the eleven source files, as they are on disk in this runtime. */
export function selfHashes(): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const relative of SELF_FILES) {
    const absolute = path.join('/repo', relative);
    hashes[relative] = fs.existsSync(absolute) ? sha256Text(fs.readFileSync(absolute, 'utf8')) : 'missing';
  }
  return hashes;
}

/** The canonical hash of the source set: the sha256 of the canonical source map. */
export function sourceSetSha256(hashes: Readonly<Record<string, string>> = selfHashes()): string {
  return canonicalSha256(Object.fromEntries(Object.entries(hashes).sort(([left], [right]) => left.localeCompare(right))));
}

// ---------------------------------------------------------------------------
// The canonical texts that the controller receipt binds
// ---------------------------------------------------------------------------

/**
 * The frozen economic and lifecycle policy of this profile.
 *
 * The SAME object is written into `policy.json` of the sealed package and into the
 * canonical policy text that the controller receipt binds.
 */
export function fixturePolicyObject(): Record<string, unknown> {
  return { ...SHARE_LIFECYCLE_POLICY };
}

/** The canonical policy text: canonical JSON WITHOUT a trailing newline. */
export function fixturePolicyText(): string {
  return sharePolicyCanonicalText();
}

/**
 * The canonical text of the ONE dataset that enters the authorised runner.
 *
 * The receipt binds THIS dataset, never a catalogue wrapper: the gate recomputes the
 * identity from the dataset object that actually enters the runner and refuses a
 * receipt that was issued for another input.
 */
export function fixtureDatasetText(fixtureId: string): string {
  const fixture = buildAllShareFixtures().find((entry) => entry.spec.fixtureId === fixtureId);
  if (!fixture) throw new Error(`FIXTURE_NOT_FOUND:${fixtureId}`);
  return canonicalJson(shareDatasetCanonicalObject(fixture.dataset));
}

/** The sha256 of the canonical text of the dataset that enters the runner. */
export function fixtureDatasetSha256(fixtureId: string): string {
  return shareDatasetIdentitySha256(buildAllShareFixtures().find((entry) => entry.spec.fixtureId === fixtureId)!.dataset);
}

/**
 * The canonical text of the whole fixture catalogue.
 *
 * It is an INPUT IDENTITY of the candidate (the catalogue of every fixture and its
 * generator); it is NOT the dataset that the authorised runner consumes.
 */
export function fixtureCatalogueText(): string {
  return canonicalJson({
    schemaVersion: 'leader.share-lifecycle.fixture-catalogue.v1',
    stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
    attempt: SHARE_LIFECYCLE_ATTEMPT,
    fixtures: buildAllShareFixtures().map((fixture) => ({
      fixtureId: fixture.spec.fixtureId,
      kind: fixture.spec.kind,
      symbol: fixture.spec.symbol,
      generator: fixture.generator,
      dataset: serializeShareDataset(fixture.dataset),
    })),
  });
}

/** The sha256 of the canonical policy text. */
export function fixturePolicySha256(): string {
  return sharePolicyIdentitySha256();
}

/**
 * The expected controller context of the fixture execution.
 *
 * Every bound value is computed in THIS runtime: the canonical dataset and policy
 * texts, the source-set hash of the eleven allow-listed files and the actual native
 * work-directory identity. The caller never supplies them.
 */
export function expectedFixtureContext(
  fixtureId: string,
  nonce: string,
  maxInvocations: number,
  now: string,
): ExpectedControllerContext {
  return {
    kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    fixtureId,
    jobIdentity: runtimeJobIdentity(),
    arms: [
      { armId: ARC1_R15_CONFIG.id, initialCashFen: 10_000_000 },
      { armId: ARC1_C4_CONFIG.id, initialCashFen: 10_000_000 },
    ],
    feeBpsOneWay: 5,
    firstDecision: FIXED_WINDOW_SESSIONS[0],
    lastDecision: FIXED_WINDOW_SESSIONS[19],
    maxInvocations,
    nonce,
    now,
  };
}

// ---------------------------------------------------------------------------
// The persisted arm
// ---------------------------------------------------------------------------

export function toPersistedShareArm(run: ShareArmRunResult, fixtureId = ''): PersistedShareArm {
  return {
    armId: run.armId,
    fixtureId,
    sessions: run.sessions.map((session) => ({
      fixtureId,
      armId: run.armId,
      stateAtClose: session.stateAtClose,
      sessionIndex: session.sessionIndex,
      windowIndex: session.windowIndex,
      date: session.date,
      attempts: session.attempts.map((attempt) => ({
        ...attempt,
        orderId: attempt.orderId,
        symbol: attempt.symbol,
        side: attempt.side,
        requestedQty: attempt.requestedQty,
        outcome: attempt.outcome,
        reasonCode: attempt.reasonCode,
        strategyReasonCode: attempt.strategyReasonCode,
        referenceOpenFen: attempt.referenceOpenFen,
        fillPriceFen: attempt.fillPriceFen,
        filledQty: attempt.filledQty,
        feeFen: attempt.feeFen,
        cashDeltaFen: attempt.cashDeltaFen,
        conversion: attempt.conversion === null ? null : { ...attempt.conversion },
      })),
      fills: session.fills.map((fill) => ({ ...fill })),
      dividendEvents: session.dividendEvents.map((event) => ({ ...event })),
      actionEvents: session.actionEvents.map((event) => ({ ...event })),
      positions: session.positions.map((position) => ({ ...position })),
      marketValueFen: session.marketValueFen,
      cashFen: session.cashFen,
      dividendAssetsFen: session.dividendAssetsFen,
      shareTaxLiabilityFen: session.shareTaxLiabilityFen,
      equityFen: session.equityFen,
      navFen: session.navFen,
      reportingPeakFen: session.reportingPeakFen,
      localPeakFen: session.localPeakFen,
      reservedFenAtClose: session.reservedFenAtClose,
      decision: session.decision === null ? null : {
        fixtureId,
        sourceDecision: session.decision,
        armId: session.decision.armId,
        decisionSessionIndex: session.decision.decisionSessionIndex,
        executionSessionIndex: session.decision.executionSessionIndex,
        decisionDate: session.decision.decisionDate,
        executionDate: session.decision.executionDate,
        heldSymbols: [...session.decision.heldSymbols],
        selectedSymbols: [...session.decision.signal.selectedSymbols],
        riskRows: session.decision.riskRows.map((row) => ({
          symbol: row.symbol,
          economicQty: row.economicQty,
          tradableQty: row.tradableQty,
          pendingListingQty: row.pendingListingQty,
          gain: row.gain,
          riskReason: row.riskReason,
        })),
        targets: session.decision.targets.map((target) => ({
          symbol: target.symbol,
          currentQty: target.currentQty,
          targetQty: target.targetQty,
          deltaQty: target.deltaQty,
          riskReason: target.riskReason,
        })),
        intents: session.decision.intents.map((intent) => ({
          orderId: intent.orderId,
          symbol: intent.symbol,
          side: intent.side,
          requestedQty: intent.requestedQty,
          reasonCode: intent.reasonCode,
          fullLiquidationIntent: intent.fullLiquidationIntent,
        })),
        regime: session.decision.signal.regime,
      },
    })),
    decisions: run.decisions.map((decision) => ({
      fixtureId,
      sourceDecision: decision,
      armId: decision.armId,
      decisionSessionIndex: decision.decisionSessionIndex,
      executionSessionIndex: decision.executionSessionIndex,
      decisionDate: decision.decisionDate,
      executionDate: decision.executionDate,
      heldSymbols: [...decision.heldSymbols],
      selectedSymbols: [...decision.signal.selectedSymbols],
      riskRows: decision.riskRows.map((row) => ({
        symbol: row.symbol,
        economicQty: row.economicQty,
        tradableQty: row.tradableQty,
        pendingListingQty: row.pendingListingQty,
        gain: row.gain,
        riskReason: row.riskReason,
      })),
      targets: decision.targets.map((target) => ({
        symbol: target.symbol,
        currentQty: target.currentQty,
        targetQty: target.targetQty,
        deltaQty: target.deltaQty,
        riskReason: target.riskReason,
      })),
      intents: decision.intents.map((intent) => ({
        orderId: intent.orderId,
        symbol: intent.symbol,
        side: intent.side,
        requestedQty: intent.requestedQty,
        reasonCode: intent.reasonCode,
        fullLiquidationIntent: intent.fullLiquidationIntent,
      })),
      regime: decision.signal.regime,
    })),
    finalState: {
      ...run.finalState,
      fixtureId,
      armId: run.finalState.armId,
      cashFen: run.finalState.cashFen,
      holdings: run.finalState.holdings.map((holding) => ({
        ...holding,
        symbol: holding.symbol,
        tradableQty: holding.tradableQty,
        buyT1Qty: holding.buyT1Qty,
        pendingListingQty: holding.pendingListingQty,
        economicQty: holding.economicQty,
        basisFen: holding.basisFen,
      })),
      entitlements: run.finalState.entitlements.map((entitlement) => ({ ...entitlement })),
      shareTaxes: run.finalState.shareTaxes.map((tax) => ({ ...tax })),
      reservedFenAtEnd: run.finalState.reservations.reduce((total, reservation) => total + reservation.reservedFen, 0),
    },
    report: {
      ...run.report,
      armId: run.report.armId,
      finalEquityFen: run.report.finalEquityFen,
      totalFeesFen: run.report.totalFeesFen,
      realizedPnlFen: run.report.realizedPnlFen,
      shareTaxRecognizedFen: run.report.shareTaxRecognizedFen,
      fillCount: run.report.fillCount,
      orderCount: run.report.orderCount,
      underwaterEpisodes: run.report.underwaterEpisodes,
      profitClosure: run.report.profitClosure,
    },
  };
}

/** The field-source map: every field of every action and its external source. */
export function fieldSourceMap(): unknown {
  const fixtures = buildAllShareFixtures();
  return {
    schemaVersion: 'leader.share-lifecycle.field-source-map.v1',
    stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
    attempt: SHARE_LIFECYCLE_ATTEMPT,
    entries: fixtures.map((fixture) => ({
      fixtureId: fixture.spec.fixtureId,
      symbol: fixture.spec.symbol,
      logicalId: fixture.spec.anchor.logicalId,
      rowIndex: fixture.spec.anchor.rowIndex,
      fields: {
        bonusRatio: { value: fixture.spec.anchor.bonusRatio, sourceField: fixture.spec.anchor.bonusField, sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        reserveRatio: { value: fixture.spec.anchor.reserveRatio, sourceField: fixture.spec.anchor.reserveField, sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        cashGrossPerShareCny: { value: fixture.spec.anchor.cashBeforeTax, sourceField: 'dividCashPsBeforeTax', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        cashAfterTaxSourceOnly: { value: fixture.spec.anchor.cashAfterTaxSourceOnly, sourceField: 'dividCashPsAfterTax', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        recordDate: { value: fixture.spec.anchor.recordDate, sourceField: 'dividRegistDate', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        exDate: { value: fixture.spec.anchor.exDate, sourceField: 'dividOperateDate', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        shareListingDate: { value: fixture.spec.anchor.shareListingDate, sourceField: 'dividStockMarketDate', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        payDate: { value: fixture.spec.anchor.payDate, sourceField: 'dividPayDate', sourceSha256: fixture.spec.anchor.sourceSha256, classification: fixture.spec.kind === 'SYNTHETIC' ? 'SYNTHETIC' : 'SOURCE_FACT' },
        shareTax: { value: fixture.spec.shareTaxPerShareFen, sourceField: 'synthetic_pre_registered_policy', sourceSha256: fixture.spec.coverageSourceSha256, classification: 'MODEL' },
        rightsCoverage: { value: 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT', sourceField: 'synthetic_pre_registered_policy', sourceSha256: fixture.spec.coverageSourceSha256, classification: 'MODEL' },
        exReferencePriceFen: { value: fixture.spec.exReferenceFen, sourceField: 'synthetic_ex_rights_reference', sourceSha256: fixture.spec.coverageSourceSha256, classification: 'MODEL' },
      },
      syntheticFields: ['CALENDAR_WARMUP', 'PRICES', 'VOLUMES', 'BENCHMARK', 'GROUP_SERIES', 'PRICE_LIMIT_RULES'],
    })),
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

/**
 * The frozen file set of a V2 candidate package.
 *
 * It keeps the V1 layout (contract 965 M8) and adds the three V2 wrapper files and the
 * source snapshot of the eleven allow-listed files.
 */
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
  'field-source-map.json',
  'real-admission.json',
  'fixture-catalogue.json',
  'source/sources.json',
]);

export const PAYLOAD_FILES: readonly string[] = Object.freeze([
  'inputs.json',
  'config.json',
  'policy.json',
  'decisions.jsonl',
  'sessions.jsonl',
  'final-state.json',
  'report.json',
  'independent-report.json',
  'field-source-map.json',
  'real-admission.json',
  'fixture-catalogue.json',
  'source/sources.json',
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
    schemaVersion: 'leader.share-lifecycle.manifest.v1',
    stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
    attempt: SHARE_LIFECYCLE_ATTEMPT,
    profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_SHARE_LIFECYCLE_V2',
    files,
    rootSha256,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const sums = [...files.map((file) => `${file.sha256}  ${file.path}`), `${sha256Text(manifestText)}  manifest.json`].join('\n');
  return { manifest, sums: `${sums}\n` };
}

export interface CandidatePayloadInput {
  readonly dataset: ShareDataset;
  readonly datasets?: readonly ShareDataset[];
  readonly persisted: readonly PersistedShareArm[];
  readonly arms: readonly ShareArmRunResult[];
  readonly admission: unknown;
  readonly audit: unknown;
  readonly realAdmission: unknown;
  readonly catalogue: unknown;
  readonly boundHashes: Record<string, string>;
  readonly selfFiles: readonly string[];
  readonly selfHashes: Readonly<Record<string, string>>;
  readonly status: string;
  readonly failure: unknown;
  readonly sourceSnapshots: Readonly<Record<string, string>>;
}

/** The content of every payload file of a V2 candidate package. */
export function candidatePayloadFiles(input: CandidatePayloadInput): Record<string, string> {
  return {
    'inputs.json': `${JSON.stringify({ ...serializeShareDataset(input.dataset),
      fixtures: (input.datasets ?? [input.dataset]).map(serializeShareDataset) }, null, 2)}\n`,
    'config.json': `${JSON.stringify({
      schemaVersion: 'leader.share-lifecycle.config.v1',
      stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
      attempt: SHARE_LIFECYCLE_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_SHARE_LIFECYCLE_V2',
      contractVersion: 'leader.share-lifecycle.v2.0',
      boundHashes: input.boundHashes,
      arms: input.arms.length > 0 ? undefined : undefined,
      armConfigHashes: {
        'r15-band6': 'b7f65844fdbeb586cdeb6a423fe6db86efa800da1de01590ddec68b9bcec7c89',
        'c4-overheat-only-stock-ablation': '2afdb715d90620ff9a1e66fdc9b21c3d0776114d279956b8652dfa88b2af50eb',
      },
      gradualRebuild: false,
      executionPolicy: 'NEXT_RAW_OPEN_DIAGNOSTIC_WITH_SHARE_CONVERSION',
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
    'policy.json': `${JSON.stringify(fixturePolicyObject(), null, 2)}\n`,
    'decisions.jsonl': `${input.persisted.flatMap((arm) => arm.decisions.map((decision) => JSON.stringify(decision))).join('\n')}\n`,
    'sessions.jsonl': `${input.persisted.flatMap((arm) => arm.sessions.map((session) => JSON.stringify(session))).join('\n')}\n`,
    'final-state.json': `${JSON.stringify({
      schemaVersion: 'leader.share-lifecycle.final-state.v1',
      arms: input.persisted.map((arm) => arm.finalState),
    }, null, 2)}\n`,
    'report.json': `${JSON.stringify({
      schemaVersion: 'leader.share-lifecycle.report.v1',
      stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
      attempt: SHARE_LIFECYCLE_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_SHARE_LIFECYCLE_V2',
      fixtureId: input.dataset.fixtureId,
      fixtureKind: input.dataset.kind,
      status: input.status,
      failure: input.status === 'FAILED' ? { failure: input.failure, partialSessions: input.arms.map((arm) => ({ armId: arm.armId, partialSession: arm.partialSession, finalState: arm.finalState })) } : input.failure,
      admission: input.admission,
      fixtureInvocations: input.arms.length,
      realEconomicProducerInvocations: 0,
      priorEconomicExecutions: 8,
      arms: input.arms.map((arm, index) => ({ ...arm.report, fixtureId: input.persisted[index]?.fixtureId,
        status: arm.status, failure: arm.failure })),
      decisions: input.persisted.map((arm) => arm.decisions.length),
      sessions: input.persisted.map((arm) => arm.sessions.length),
    }, null, 2)}\n`,
    'independent-report.json': `${JSON.stringify(input.audit, null, 2)}\n`,
    'field-source-map.json': `${JSON.stringify(input.catalogue, null, 2)}\n`,
    'real-admission.json': `${JSON.stringify(input.realAdmission, null, 2)}\n`,
    'fixture-catalogue.json': `${JSON.stringify({
      schemaVersion: 'leader.share-lifecycle.fixture-catalogue.v1',
      stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
      attempt: SHARE_LIFECYCLE_ATTEMPT,
      catalogue: input.catalogue,
      sourceSnapshots: input.sourceSnapshots,
    }, null, 2)}\n`,
    'source/sources.json': `${JSON.stringify({
      schemaVersion: 'leader.share-lifecycle.source-snapshot.v1',
      files: input.selfFiles.map((relative) => ({ path: relative, sha256: input.selfHashes[relative] ?? 'missing' })),
      sources: input.sourceSnapshots,
    }, null, 2)}\n`,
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

export { canonicalJson };
