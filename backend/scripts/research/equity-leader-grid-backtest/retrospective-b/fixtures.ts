/**
 * Retrospective B — the synthetic fixtures, the read-only prepare and the package writer.
 *
 * PRIVATE PORT of the accepted daily-control V2 `fixtures.ts`
 * (sha256 369ba358b48e2626db23f8d2e533dd51166af1b05e12c90c6ef1c9dbc91f6e96).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * DELTA against daily-control V2 `fixtures.ts`:
 *   1. Every fixture carries the retrospective mode and the model overlays; the tax of
 *      a synthetic fixture is the registered MODEL_ASSUMPTION and the retrospective mode
 *      never deducts it (contract 1077 §2.3).
 *   2. The MINIMAL THREE-SESSION vertical slice: prepare -> admission -> receipt gate ->
 *      engine -> re-decision with the ACTUAL held set -> persistence -> independent
 *      readback. Its expected sets are derived from the generator specification and
 *      never from a run.
 *   3. The controller context is PER ARM: one arm, one nonce, `maxInvocations = 1`.
 *   4. The candidate package publishes the retrospective mode, the ACTUAL share-tax
 *      metric (null with its excluded reason) and the fixed screen.
 *
 * Every fixture is explicitly SYNTHETIC. A fixture is never a real strategy position,
 * never a real return and never the real window of the retrospective scenario.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_R15_CONFIG,
  ExpectedArmContext,
  FIXED_WINDOW_SESSIONS,
  ModelOverlay,
  RETROSPECTIVE_B_ATTEMPT,
  RETROSPECTIVE_B_BOUND_HASHES,
  RETROSPECTIVE_B_CATALOGUE_PACKAGE_FILES,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_PACKAGE_FILES,
  RETROSPECTIVE_B_POLICY,
  RETROSPECTIVE_B_SOURCE_FILES,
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
  normalizeBuyQty,
  normalizeSellQty,
  rationalFromDecimal,
  retrospectivePolicyCanonicalText,
  retrospectivePolicyIdentitySha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.js';
import {
  runtimeJobIdentity,
  shareDatasetCanonicalObject,
  shareDatasetIdentitySha256,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.js';
import { buyCashCostFen, feeFen } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/state.js';
import type { ShareArmRunResult } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/session.js';
import type {
  FixtureExpectation,
  PersistedShareArm,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js';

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
/** The number of shares the first decision buys, in every full-window fixture. */
export const ENTRY_SHARES = 1000;

/** The three sessions of the minimal vertical slice. */
export const MINIMAL_WINDOW_SESSIONS: readonly string[] = Object.freeze([
  FIXED_WINDOW_SESSIONS[0], FIXED_WINDOW_SESSIONS[1], FIXED_WINDOW_SESSIONS[2],
]);
/** The symbol of the minimal vertical slice. */
export const MINIMAL_SYMBOL = '600001';
/** The flat raw price (in fen) of the minimal vertical slice. */
export const MINIMAL_PRICE_FEN = 2287;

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
 * The synthetic calendar: the warm-up business days before the window, followed by the
 * window sessions.
 */
export function shareFixtureCalendar(windowSessions: readonly string[] = FIXED_WINDOW_SESSIONS): string[] {
  const warmup: string[] = [];
  let cursor = windowSessions[0];
  while (warmup.length < WARMUP_SESSIONS) {
    cursor = addDays(cursor, -1);
    if (isWeekend(cursor)) continue;
    warmup.push(cursor);
  }
  warmup.reverse();
  return [...warmup, ...windowSessions];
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

/** The synthetic model overlays of a fixture: assumptions, never source facts. */
export function fixtureModelOverlays(fixtureId: string): ModelOverlay[] {
  return [
    { overlayId: `${fixtureId}|CALENDAR_WARMUP`, axis: 'calendar', assumption: 'MODEL_ASSUMPTION_SYNTHETIC_FIXTURE_PRICES_CALENDAR_AND_UNIVERSE', value: { warmupSessions: WARMUP_SESSIONS }, source: 'retrospective-b synthetic generator', classification: 'MODEL_ASSUMPTION' },
    { overlayId: `${fixtureId}|PRICE_LIMIT`, axis: 'price_limit', assumption: 'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS', value: 1000, source: 'retrospective-b synthetic generator', classification: 'MODEL_ASSUMPTION' },
    { overlayId: `${fixtureId}|SHARE_TAX`, axis: 'share_tax', assumption: 'PRE_SHARE_TAX_DIAGNOSTIC', value: 'NOT_DEDUCTED', source: '1077_RETROSPECTIVE_B_IMPLEMENTATION_AND_RESEARCH_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
  ];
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
 * run.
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
    mode: RETROSPECTIVE_B_MODE,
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
    modelOverlays: fixtureModelOverlays(spec.fixtureId),
    unknownLedger: [],
  };

  const generator = {
    fixtureId: spec.fixtureId,
    kind: spec.kind,
    symbol: spec.symbol,
    mode: RETROSPECTIVE_B_MODE,
    warmupSessions: WARMUP_SESSIONS,
    preDropPriceFen: spec.preDropPriceFen,
    recordCloseFen: spec.recordCloseFen,
    exReferenceFen: spec.exReferenceFen,
    entryShares: ENTRY_SHARES,
    anchor: spec.anchor,
    shareTaxPolicy: SYNTHETIC_SHARE_TAX_POLICY,
    shareTaxPerShareFen: spec.shareTaxPerShareFen,
    shareTaxTreatment: 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC',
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
  const listedAtEx = listingIndex === exIndex ? bonusQty + transferQty : 0;
  const exFillQty = Math.min(convertedSell, ENTRY_SHARES + listedAtEx);
  const expiredQty = convertedSell - exFillQty;
  const residualAfterEx = ENTRY_SHARES + bonusQty + transferQty - exFillQty;

  const expectedIntents: { armId: string; decisionDate: string; symbol: string; side: string; requestedQty: number }[] = [];
  const expectedFills: { armId: string; date: string; symbol: string; side: string; quantity: number }[] = [];
  const expectedFinalHoldings: { armId: string; symbol: string; economicQty: number; tradableQty: number; pendingListingQty: number }[] = [];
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
      expectedFills.push({ armId, date: FIXED_WINDOW_SESSIONS[windowListingIndex], symbol: spec.symbol, side: 'sell', quantity: residualAfterEx });
    }
    if (residualAfterEx > 0 && !listingInsideWindow) {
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

// ---------------------------------------------------------------------------
// The minimal three-session vertical slice
// ---------------------------------------------------------------------------

/**
 * The MINIMAL THREE-SESSION vertical slice.
 *
 * It is the smallest complete engineering path of this stage:
 *   prepare -> admission -> receipt gate -> engine -> the re-decision with the ACTUAL
 *   held set -> persistence -> the independent readback.
 *
 * Its expected sets are derived from the generator specification:
 *   - the first decision buys exactly ENTRY_MINIMAL_SHARES shares, because the price is
 *     chosen so that `floor(10,000,000 * 0.23 / price)` falls in the lot band;
 *   - the re-decision at the close of the second session holds exactly the same
 *     quantity, so it produces no further intent;
 *   - the position is settled by the open of the third session and is tradable at its
 *     close.
 */
export const ENTRY_MINIMAL_SHARES = 1000;

export function buildMinimalSliceFixture(): BuiltShareFixture {
  const calendar = shareFixtureCalendar(MINIMAL_WINDOW_SESSIONS);
  const closes = calendar.map((_date, index) => (index < WARMUP_SESSIONS
    ? Math.round(MINIMAL_PRICE_FEN * (0.9 + 0.1 * ((index / WARMUP_SESSIONS) ** 3)))
    : MINIMAL_PRICE_FEN));
  const opens = closes.map((_close, index) => (index === 0 ? closes[0] : closes[index - 1]));
  const qfq = closes.map((close) => close / 100);
  const volume = calendar.map(() => 1_000_000);
  const benchmark = fixtureBenchmarkClose(calendar);
  const groupSeries = fixtureGroupSeries(qfq);
  const stStatus = new Map<string, StStatus[]>([[MINIMAL_SYMBOL, calendar.map(() => 'CLEAR' as StStatus)]]);
  const decisionIndices = [calendar.indexOf(MINIMAL_WINDOW_SESSIONS[0]), calendar.indexOf(MINIMAL_WINDOW_SESSIONS[1])];
  const executionIndices = [calendar.indexOf(MINIMAL_WINDOW_SESSIONS[1]), calendar.indexOf(MINIMAL_WINDOW_SESSIONS[2])];

  const generator = {
    fixtureId: 'retrospective-b-minimal-3session',
    kind: 'SYNTHETIC',
    symbol: MINIMAL_SYMBOL,
    mode: RETROSPECTIVE_B_MODE,
    warmupSessions: WARMUP_SESSIONS,
    windowSessions: MINIMAL_WINDOW_SESSIONS,
    priceFen: MINIMAL_PRICE_FEN,
    entryShares: ENTRY_MINIMAL_SHARES,
    pricePath: 'CUBIC_RAMP_TO_FLAT_LEVEL',
    qfqAdjustment: 'NONE',
    shareTaxTreatment: 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC',
    syntheticParts: ['CALENDAR_WARMUP', 'PRICES', 'VOLUMES', 'BENCHMARK', 'GROUP_SERIES', 'PRICE_LIMIT_RULES'],
    realParts: [],
  };

  const dataset: ShareDataset = {
    kind: 'SYNTHETIC',
    mode: RETROSPECTIVE_B_MODE,
    fixtureId: 'retrospective-b-minimal-3session',
    calendar,
    symbols: [MINIMAL_SYMBOL],
    groupOf: new Map([[MINIMAL_SYMBOL, 'SYNTHETIC_GROUP_1']]),
    groupIds: ['SYNTHETIC_GROUP_1'],
    qfqClose: new Map([[MINIMAL_SYMBOL, qfq]]),
    volume: new Map([[MINIMAL_SYMBOL, volume]]),
    rawCloseFen: new Map([[MINIMAL_SYMBOL, closes]]),
    rawOpenFen: new Map([[MINIMAL_SYMBOL, opens]]),
    rawVolume: new Map([[MINIMAL_SYMBOL, volume]]),
    rawHighFen: new Map([[MINIMAL_SYMBOL, closes.map((close, index) => Math.max(close, opens[index]))]]),
    rawLowFen: new Map([[MINIMAL_SYMBOL, closes.map((close, index) => Math.min(close, opens[index]))]]),
    rawPrecloseFen: new Map([[MINIMAL_SYMBOL, closes.map((_close, index) => (index === 0 ? closes[0] : closes[index - 1]))]]),
    benchmarkClose: benchmark,
    groupSeries: new Map([['SYNTHETIC_GROUP_1', groupSeries]]),
    shareActions: [],
    decisionIndices,
    executionIndices,
    generator,
    stStatus,
    priceLimitRules: fixturePriceLimitRules(calendar),
    sessionOverrides: new Map(),
    modelOverlays: fixtureModelOverlays('retrospective-b-minimal-3session'),
    unknownLedger: [],
  };

  // The specification arithmetic of the expected sets.
  const entryPrice = MINIMAL_PRICE_FEN;
  const entryTarget = normalizeBuyQty(Math.floor((10_000_000 * 0.23) / entryPrice));
  const cost = buyCashCostFen(entryPrice, entryTarget);
  const cashAfterBuy = 10_000_000 - cost;
  const equityAfterBuy = cashAfterBuy + entryTarget * entryPrice;
  const reTarget = normalizeBuyQty(Math.floor((equityAfterBuy * 0.23) / entryPrice));

  const expectedIntents: { armId: string; decisionDate: string; symbol: string; side: string; requestedQty: number }[] = [];
  const expectedFills: { armId: string; date: string; symbol: string; side: string; quantity: number }[] = [];
  const expectedFinalHoldings: { armId: string; symbol: string; economicQty: number; tradableQty: number; pendingListingQty: number }[] = [];
  for (const armId of ['r15-band6', 'c4-overheat-only-stock-ablation']) {
    expectedIntents.push({ armId, decisionDate: MINIMAL_WINDOW_SESSIONS[0], symbol: MINIMAL_SYMBOL, side: 'buy', requestedQty: entryTarget });
    expectedFills.push({ armId, date: MINIMAL_WINDOW_SESSIONS[1], symbol: MINIMAL_SYMBOL, side: 'buy', quantity: entryTarget });
    if (reTarget !== entryTarget) {
      // The specification arithmetic says the position is rebalanced; the exact intent is
      // derived from the same lot rule, never from a run.
      const delta = entryTarget - reTarget;
      expectedIntents.push({ armId, decisionDate: MINIMAL_WINDOW_SESSIONS[1], symbol: MINIMAL_SYMBOL, side: 'sell', requestedQty: normalizeSellQty(delta, entryTarget) });
    }
    expectedFinalHoldings.push({ armId, symbol: MINIMAL_SYMBOL, economicQty: reTarget, tradableQty: reTarget, pendingListingQty: 0 });
  }

  const expectation: FixtureExpectation = {
    fixtureId: dataset.fixtureId,
    kind: 'SYNTHETIC',
    symbol: MINIMAL_SYMBOL,
    armIds: ['r15-band6', 'c4-overheat-only-stock-ablation'],
    sessionDates: MINIMAL_WINDOW_SESSIONS,
    decisionDates: [MINIMAL_WINDOW_SESSIONS[0], MINIMAL_WINDOW_SESSIONS[1]],
    expectedActions: [],
    expectedIntents,
    expectedFills,
    expectedFinalHoldings,
  };

  return { dataset, expectation, generator, spec: {
    fixtureId: dataset.fixtureId, kind: 'SYNTHETIC', symbol: MINIMAL_SYMBOL,
    anchor: SHARE_SOURCE_ANCHORS[0], preDropPriceFen: MINIMAL_PRICE_FEN, recordCloseFen: MINIMAL_PRICE_FEN,
    exReferenceFen: MINIMAL_PRICE_FEN, shareTaxPerShareFen: SYNTHETIC_SHARE_TAX_PER_SHARE_FEN,
    coverageSourceSha256: 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff',
  } };
}

/** All the full-window fixtures, in the frozen order of the anchors. */
export function buildAllShareFixtures(): BuiltShareFixture[] {
  return [...SHARE_FIXTURE_SPECS.map((spec) => buildShareFixture(spec)), buildShareFixture(SYNTHETIC_PENDING_FIXTURE)];
}

/** Every fixture of this stage: the minimal slice first, then the full windows. */
export function buildEveryFixture(): BuiltShareFixture[] {
  return [buildMinimalSliceFixture(), ...buildAllShareFixtures()];
}

// ---------------------------------------------------------------------------
// The serialization of a dataset
// ---------------------------------------------------------------------------

export interface SerializedShareDataset {
  readonly kind: string;
  readonly mode: string;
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

/** The eleven allow-listed source files of this stage (activation 1083). */
export const SELF_FILES: readonly string[] = RETROSPECTIVE_B_SOURCE_FILES;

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
// The canonical texts that the per-arm receipt binds
// ---------------------------------------------------------------------------

/** The frozen economic, lifecycle and screening policy of this profile. */
export function fixturePolicyObject(): Record<string, unknown> {
  return { ...RETROSPECTIVE_B_POLICY };
}

/** The canonical policy text: canonical JSON WITHOUT a trailing newline. */
export function fixturePolicyText(): string {
  return retrospectivePolicyCanonicalText();
}

/** The canonical text of the ONE dataset that enters the authorised runner. */
export function fixtureDatasetText(fixtureId: string): string {
  const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === fixtureId);
  if (!fixture) throw new Error(`FIXTURE_NOT_FOUND:${fixtureId}`);
  return canonicalJson(shareDatasetCanonicalObject(fixture.dataset));
}

/** The sha256 of the canonical text of the dataset that enters the runner. */
export function fixtureDatasetSha256(fixtureId: string): string {
  const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === fixtureId);
  if (!fixture) throw new Error(`FIXTURE_NOT_FOUND:${fixtureId}`);
  return shareDatasetIdentitySha256(fixture.dataset);
}

/** The canonical text of the whole fixture catalogue. */
export function fixtureCatalogueText(): string {
  return canonicalJson({
    schemaVersion: 'leader.retrospective-b.fixture-catalogue.v1',
    stageId: 'LEADER-RETROSPECTIVE-B-20261115',
    attempt: RETROSPECTIVE_B_ATTEMPT,
    fixtures: buildEveryFixture().map((fixture) => ({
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
  return retrospectivePolicyIdentitySha256();
}

/**
 * The expected PER-ARM context of the fixture execution.
 *
 * Every bound value is computed in THIS runtime: the canonical dataset and policy
 * texts, the source-set hash of the eleven allow-listed files and the actual native
 * work-directory identity. The caller never supplies them.
 */
export function expectedArmContext(
  armId: string,
  fixtureId: string,
  nonce: string,
  maxInvocations: number,
  now: string,
): ExpectedArmContext {
  // The window and the kind are read from the FIXTURE, never from a caller: the context
  // must describe the dataset that actually enters the runner.
  const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === fixtureId);
  if (!fixture) throw new Error(`FIXTURE_NOT_FOUND:${fixtureId}`);
  const decisionDates = fixture.dataset.decisionIndices.map((index) => fixture.dataset.calendar[index]);
  return {
    armId,
    kind: fixture.dataset.kind,
    fixtureId,
    jobIdentity: runtimeJobIdentity(),
    initialCashFen: 10_000_000,
    feeBpsOneWay: 5,
    firstDecision: decisionDates[0],
    lastDecision: decisionDates[decisionDates.length - 1],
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
      mode: run.finalState.mode,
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
      mode: run.report.mode,
      finalEquityFen: run.report.finalEquityFen,
      totalFeesFen: run.report.totalFeesFen,
      realizedPnlFen: run.report.realizedPnlFen,
      shareTaxRecognizedFen: run.report.shareTaxRecognizedFen,
      shareTaxActualFen: run.report.shareTaxActualFen,
      shareTaxExcludedReason: run.report.shareTaxExcludedReason,
      shareTaxScenarioNotDeductedFen: run.report.shareTaxScenarioNotDeductedFen,
      screen: run.report.screen,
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
    schemaVersion: 'leader.retrospective-b.field-source-map.v1',
    stageId: 'LEADER-RETROSPECTIVE-B-20261115',
    attempt: RETROSPECTIVE_B_ATTEMPT,
    mode: RETROSPECTIVE_B_MODE,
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
  readonly mode: string;
  readonly files: readonly PackageManifestFile[];
  readonly rootSha256: string;
}

export interface CandidatePackage {
  readonly packageRoot: string;
  readonly manifest: PackageManifest;
  readonly manifestSha256: string;
  readonly payloadFiles: readonly string[];
}

/** The frozen file set of the synthetic catalogue package (the engine owns it). */
export const REQUIRED_PACKAGE_FILES: readonly string[] = RETROSPECTIVE_B_CATALOGUE_PACKAGE_FILES;

/** The payload files of a sealed ONE_ARM or DUAL_ARM package (the engine owns the set). */
export const SEALED_ARM_PAYLOAD_FILES: readonly string[] = RETROSPECTIVE_B_PACKAGE_FILES
  .filter((file) => file !== 'manifest.json' && file !== 'SHA256SUMS');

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
  'screen.json',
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
    schemaVersion: 'leader.retrospective-b.manifest.v1',
    stageId: 'LEADER-RETROSPECTIVE-B-20261115',
    attempt: RETROSPECTIVE_B_ATTEMPT,
    profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX',
    mode: RETROSPECTIVE_B_MODE,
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
  readonly screen: unknown;
  readonly boundHashes: Record<string, string>;
  readonly selfFiles: readonly string[];
  readonly selfHashes: Readonly<Record<string, string>>;
  readonly status: string;
  readonly failure: unknown;
  readonly sourceSnapshots: Readonly<Record<string, string>>;
}

/** The content of every payload file of a retrospective-B candidate package. */
export function candidatePayloadFiles(input: CandidatePayloadInput): Record<string, string> {
  return {
    'inputs.json': `${JSON.stringify({ ...serializeShareDataset(input.dataset),
      fixtures: (input.datasets ?? [input.dataset]).map(serializeShareDataset) }, null, 2)}\n`,
    'config.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.config.v1',
      stageId: 'LEADER-RETROSPECTIVE-B-20261115',
      attempt: RETROSPECTIVE_B_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX',
      mode: RETROSPECTIVE_B_MODE,
      contractVersion: 'leader.retrospective-b.v1.1',
      boundHashes: input.boundHashes,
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
        retrospectiveScenarioOnly: true,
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
      schemaVersion: 'leader.retrospective-b.final-state.v1',
      arms: input.persisted.map((arm) => arm.finalState),
    }, null, 2)}\n`,
    'report.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.report.v1',
      stageId: 'LEADER-RETROSPECTIVE-B-20261115',
      attempt: RETROSPECTIVE_B_ATTEMPT,
      profileId: 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX',
      mode: RETROSPECTIVE_B_MODE,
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
    'screen.json': `${JSON.stringify(input.screen, null, 2)}\n`,
    'fixture-catalogue.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.fixture-catalogue.v1',
      stageId: 'LEADER-RETROSPECTIVE-B-20261115',
      attempt: RETROSPECTIVE_B_ATTEMPT,
      mode: RETROSPECTIVE_B_MODE,
      catalogue: input.catalogue,
      sourceSnapshots: input.sourceSnapshots,
    }, null, 2)}\n`,
    'source/sources.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.source-snapshot.v1',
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

export { canonicalJson, ARC1_R15_CONFIG, ARC1_C4_CONFIG, feeFen };

// ---------------------------------------------------------------------------
// The sealed arm package writer (R1 IR01 / IR03 / IR06)
// ---------------------------------------------------------------------------

/**
 * The FIXED protocol path of the sealed package of one arm inside the owned job.
 *
 * The C4 arm verifies the R15 package at exactly this path; a caller can therefore
 * never point the gate at two detached files of its own choosing.
 */
export function armPackageRoot(armId: string): string {
  return `/work/arms/${armId}`;
}

/** The FIXED protocol path of the dual-arm comparison package. */
export function comparisonPackageRoot(): string {
  return '/work/arms/comparison';
}

export interface SealedArmPackageInput {
  readonly packageRoot: string;
  readonly packageKind: 'ONE_ARM' | 'DUAL_ARM';
  readonly dataset: ShareDataset;
  /** The persisted arms of the package (one for ONE_ARM, two for DUAL_ARM). */
  readonly persisted: readonly PersistedShareArm[];
  readonly jobIdentity: string;
  readonly receiptSha256: string | null;
  readonly expectations?: readonly FixtureExpectation[];
  readonly producerInvocations: number;
  /** The fixed comparison of the two arms; it is written only after the C4 arm ends. */
  readonly comparison?: unknown;
}

/**
 * Write one sealed arm package, create only.
 *
 * The package carries the complete input/config/policy/decisions/sessions/actions/
 * final-state/report/screen/source lineage, the manifest and the checksums. Nothing is
 * kept only in memory and nothing is printed as a success.
 */
export function writeSealedArmPackage(input: SealedArmPackageInput): { manifestSha256: string; rootSha256: string; packageRoot: string } {
  const packageRoot = input.packageRoot;
  if (fs.existsSync(packageRoot)) throw new Error(`PACKAGE_EXISTS:${packageRoot}`);
  const datasetSha256 = shareDatasetIdentitySha256(input.dataset);
  const sourceSet = selfHashes();
  const sourceSetIdentity: string = sourceSetSha256(sourceSet);
  const policySha256 = fixturePolicySha256();
  const armIds = input.persisted.map((arm) => arm.armId);
  // Reports/screens come from the same retained events in either package kind.
  // A comparison reconstructs evidence; it never needs to rerun a producer.
  const scenarioInvocations = input.dataset.kind === 'RETROSPECTIVE_OBSERVED_ACTIONS'
    ? input.producerInvocations : 0;

  const config = {
    schemaVersion: 'leader.retrospective-b.package-config.v1',
    stageId: 'LEADER-RETROSPECTIVE-B-20261115',
    attempt: 'R1',
    mode: RETROSPECTIVE_B_MODE,
    packageKind: input.packageKind,
    armIds,
    jobIdentity: input.jobIdentity,
    datasetSha256,
    sourceSetSha256: sourceSetIdentity,
    policySha256,
    contractSha256: RETROSPECTIVE_B_BOUND_HASHES.contract,
    inputManifestSha256: RETROSPECTIVE_B_BOUND_HASHES.inputs,
    datasetKind: input.dataset.kind,
    receiptSha256: input.receiptSha256,
    expectations: input.expectations ?? [],
    priorEconomicExecutions: 8,
    actualEconomicExecutions: scenarioInvocations,
  };
  const screen = input.packageKind === 'ONE_ARM'
    ? { kind: 'ONE_ARM', armId: armIds[0] ?? '', screen: input.persisted[0]?.report.screen ?? null }
    : {
      kind: 'DUAL_ARM',
      r15: input.persisted.find((run) => run.armId === 'r15-band6')?.report.screen ?? null,
      c4: input.persisted.find((run) => run.armId === 'c4-overheat-only-stock-ablation')?.report.screen ?? null,
      comparison: input.comparison ?? null,
    };
  const payload: Record<string, string> = {
    'inputs.json': `${canonicalJson(shareDatasetCanonicalObject(input.dataset))}\n`,
    'config.json': `${JSON.stringify(config, null, 2)}\n`,
    'policy.json': `${fixturePolicyText()}`,
    'decisions.jsonl': `${input.persisted.flatMap((arm) => arm.decisions.map((decision) => JSON.stringify(decision))).join('\n')}\n`,
    'sessions.jsonl': `${input.persisted.flatMap((arm) => arm.sessions.map((session) => JSON.stringify(session))).join('\n')}\n`,
    'actions.jsonl': `${input.persisted.flatMap((arm) => arm.sessions.flatMap((session) => session.actionEvents.map((event) => JSON.stringify(event)))).join('\n')}\n`,
    'final-state.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.final-state.v1',
      arms: input.persisted.map((arm) => arm.finalState),
    }, null, 2)}\n`,
    'report.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.report.v1',
      stageId: 'LEADER-RETROSPECTIVE-B-20261115',
      attempt: 'R1',
      mode: RETROSPECTIVE_B_MODE,
      packageKind: input.packageKind,
      armIds,
      status: 'COMPLETED',
      failure: null,
      economicMetrics: null,
      producerInvocations: input.producerInvocations,
      realEconomicProducerInvocations: scenarioInvocations,
      priorEconomicExecutions: 8,
      arms: input.persisted.map((arm) => ({ ...arm.report, fixtureId: arm.fixtureId ?? '',
        status: 'COMPLETED', failure: null })),
    }, null, 2)}\n`,
    'screen.json': `${JSON.stringify(screen, null, 2)}\n`,
    'source/sources.json': `${JSON.stringify({
      schemaVersion: 'leader.retrospective-b.source-snapshot.v1',
      files: SELF_FILES.map((relative) => ({ path: relative, sha256: sourceSet[relative] ?? 'missing' })),
      sources: Object.fromEntries(SELF_FILES.map((relative) => [relative, fs.readFileSync(path.join('/repo', relative), 'utf8')])),
    }, null, 2)}\n`,
  };
  for (const relative of SEALED_ARM_PAYLOAD_FILES) {
    writeCreateOnly(path.join(packageRoot, relative), payload[relative]);
  }
  const { manifest, sums } = buildPackageManifest(packageRoot, [...SEALED_ARM_PAYLOAD_FILES]);
  writeCreateOnly(path.join(packageRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeCreateOnly(path.join(packageRoot, 'SHA256SUMS'), sums);
  const manifestSha256 = sha256Text(fs.readFileSync(path.join(packageRoot, 'manifest.json'), 'utf8'));
  return { manifestSha256, rootSha256: manifest.rootSha256, packageRoot };
}

/**
 * Read the persisted arms back out of a sealed package.
 *
 * It is used to rebuild the dual-arm comparison from the RETAINED events of the R15
 * package and of the C4 package. No economic producer is invoked again: the second root
 * is reconstructed from the events that were already produced and sealed.
 */
export function readPersistedArmsFromSealedPackage(
  packageRoot: string,
  armIds: readonly string[],
): { persisted: PersistedShareArm[]; report: unknown[]; screen: unknown } {
  const readJson = <T>(name: string): T => JSON.parse(fs.readFileSync(path.join(packageRoot, name), 'utf8')) as T;
  const readLines = <T>(name: string): T[] => fs.readFileSync(path.join(packageRoot, name), 'utf8')
    .split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as T);
  const sessions = readLines<import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js').PersistedShareSession>('sessions.jsonl');
  const decisions = readLines<import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js').PersistedShareDecision>('decisions.jsonl');
  const finalStates = readJson<{ arms: import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js').PersistedShareArm['finalState'][] }>('final-state.json').arms;
  const report = readJson<{ arms: (import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js').PersistedShareArm['report'] & { fixtureId?: string; status?: string; failure?: unknown })[] }>('report.json');
  const screen = readJson<{ screen?: unknown; r15?: unknown; c4?: unknown; comparison?: unknown }>('screen.json');
  const persisted: PersistedShareArm[] = [];
  for (const armId of armIds) {
    const record = report.arms.find((row) => row.armId === armId);
    if (!record) throw new Error(`SEALED_ARM_ABSENT:${armId}`);
    const { fixtureId: _fixtureId, status: _status, failure: _failure, ...economics } = record;
    const finalState = finalStates.find((row) => row.armId === armId);
    if (!finalState) throw new Error(`SEALED_FINAL_STATE_ABSENT:${armId}`);
    persisted.push({
      armId,
      fixtureId: record.fixtureId ?? '',
      sessions: sessions.filter((row) => row.armId === armId),
      decisions: decisions.filter((row) => row.armId === armId),
      finalState,
      report: economics,
    });
  }
  return { persisted, report: report.arms, screen };
}
