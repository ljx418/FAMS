#!/usr/bin/env node
/**
 * DLV3-401 — the G6-01..22 catalogue.
 *
 * Every case carries a REAL valid control and a REAL invalid fault:
 *
 *   control — a valid input the production accepts;
 *   fault   — an invalid input the production MUST refuse with a unique
 *             guard. The fault never mutates a returned object, never weakens
 *             the production locally, never throws the expected error itself
 *             and never replaces a production entry point with a local copy.
 *
 * The guards are the PRODUCTION guards: the accepted P4-PREP modules, the
 * accepted Gate 4 and Gate 5 modules, the P4-RUN policy layer and the P4-RUN
 * guards. A fault that is refused by a self-thrown error is a false green and
 * is not accepted here.
 *
 * The falsification suite runs the triad (control → fault → recovery) and the
 * unit suite runs the controls.
 */

import {
  BENCHMARKS, PerformanceContractError, type ErrorCode,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/contracts.js';
import { bindRunInputs, P4_RUN_INPUT_IDENTITIES } from '../../../src/research/dividend-low-vol-stock-v3/performance/identity.js';
import {
  assertNoForbiddenImports, assertNoProductionAggregationImport, assertSafeOutputPath,
  computeSourceClosure, pathIndependentHash, assertManifestDigest, type OutputPathFacts, type SourceEntry,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/manifest.js';
import {
  computeCashDrag, computeConcentration, computeCostRecovery, computeTurnover, computeWinRate,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/attribution.js';
import { computeReturnMetrics } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';
import {
  attributeDividend, dividendTaxOnDisposal, stampDutyFen, type AcquisitionLot,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/policy.js';
import { addFen } from '../../../src/research/dividend-low-vol-stock-v3/performance/fen.js';
import {
  ARM_CONFIGS, assertSharedDimensions, runMatrix, type SharedDimensionSnapshot,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/run-config.js';
import { createFactAdapter, P4_RUN_GRANT } from '../../../src/research/dividend-low-vol-stock-v3/performance/fact-adapter.js';
import {
  assertArmConfig, assertCapitalIsolation, assertContributionConservation, assertDividendTaxSettlement,
  assertLifecycleDecision, assertReportIntegrity, assertStampDutyConsistent, assertStressOnlySlippage,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/p4-guards.js';
import { assertFormalBenchmark, assertProxyNotPromotionEligible, bindBenchmark, negativeControlDescriptor } from '../../../src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.js';
import { assertLifecycleDenominator, assertNoRebuyDuringExit, exitOrderQuantities } from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import { p4FillCost, replayP4Ledger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.js';
import { eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import type { JournalEvent } from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';

export interface G6Case {
  id: string;
  title: string;
  /** the unique guard the production must raise for the fault */
  expectedGuard: ErrorCode | string;
  /** the valid control: the production accepts it */
  control: () => unknown;
  /** the invalid fault: the production must refuse it */
  fault: () => unknown;
}

const DAILY_EQUITY = [
  { date: '2021-10-01', value: 30000000 },
  { date: '2021-10-02', value: 30150000 },
  { date: '2021-10-03', value: 29850000 },
  { date: '2021-10-04', value: 30500000 },
];

/** A small, valid journal: a contribution, a buy and a mark. */
function goldenJournal(): JournalEvent[] {
  const events: Array<Omit<JournalEvent, 'seq'>> = [
    {
      eventId: eventIdOf('capital_contributed', '2022-01-04', undefined, { amountFen: 30000000 }),
      date: '2022-01-04',
      type: 'capital_contributed',
      payload: { amountFen: 30000000 },
    },
    {
      eventId: eventIdOf('order_submitted', '2022-01-04', '600000', { orderId: 'o1', side: 'buy', bucket: 'core', quantity: 10000 }),
      date: '2022-01-04',
      type: 'order_submitted',
      symbol: '600000',
      payload: {
        orderId: 'o1', symbol: '600000', side: 'buy', quantity: 10000, bucket: 'core', decisionDate: '2022-01-04', intent: 'core_build',
      },
    },
    {
      eventId: eventIdOf('fill_executed', '2022-01-05', '600000', {
        orderId: 'o1', quantity: 10000, referencePriceFen: 1000, grossFen: 10000000, commissionFen: 5000, stampDutyFen: 0, slippageFen: 0, bucket: 'core',
      }),
      date: '2022-01-05',
      type: 'fill_executed',
      symbol: '600000',
      payload: {
        orderId: 'o1', symbol: '600000', side: 'buy', quantity: 10000, bucket: 'core', referencePriceFen: 1000, executionPriceFen: 1000,
        slippageBps: 0, grossFen: 10000000, commissionFen: 5000, stampDutyFen: 0, slippageFen: 0, lotId: 'lot-1',
      },
    },
    {
      eventId: eventIdOf('mark_to_market', '2022-01-05', undefined, { closesFen: { '600000': 1050 } }),
      date: '2022-01-05',
      type: 'mark_to_market',
      payload: { closesFen: { '600000': 1050 } },
    },
  ];
  return events.map((event, index) => ({ ...event, seq: index + 1 }));
}

export const G6_CASES: G6Case[] = [
  {
    id: 'G6-01',
    title: 'the four frozen inputs are bound exactly before any fact is read',
    expectedGuard: 'UPSTREAM_SET_MISMATCH',
    control: () => bindRunInputs(P4_RUN_INPUT_IDENTITIES.map((identity) => ({
      runId: identity.runId,
      payloadHash: identity.payloadHash === '' ? undefined : identity.payloadHash,
      treeDigest: identity.treeDigest,
      payloadTreeDigest: identity.payloadTreeDigest,
    }))),
    fault: () => bindRunInputs(P4_RUN_INPUT_IDENTITIES.map((identity) => (
      identity.layer === 'gate4'
        ? { runId: identity.runId, payloadHash: '0'.repeat(64) }
        : { runId: identity.runId, payloadHash: identity.payloadHash === '' ? undefined : identity.payloadHash }
    ))),
  },
  {
    id: 'G6-02',
    title: 'the warm-up, the performance window and the hold-out are separated',
    expectedGuard: 'HOLDOUT_READ_FORBIDDEN',
    control: () => {
      // the fact adapter materialises a row inside the granted window
      const adapter = createFactAdapter({
        open: () => ({ bytes: Buffer.from(JSON.stringify([{ date: '2022-06-01', close: 10 }]), 'utf8'), sha256: 'a'.repeat(64) }),
      }, P4_RUN_GRANT);
      return adapter.readRows<{ date: string; close: number }>(
        { sourceRunId: 'synthetic', relativePath: 'synthetic', logicalDataset: 'equity_raw_price_facts', dateField: 'date', sourceDateMin: '2022-06-01', sourceDateMax: '2022-06-01' },
        (raw) => raw as Array<{ date: string; close: number }>,
      ).rows;
    },
    fault: () => {
      // even a grant that claims the hold-out may never read it: the guard is
      // not a property of the grant
      const adapter = createFactAdapter({
        open: () => ({ bytes: Buffer.from(JSON.stringify([{ date: '2025-10-01', close: 10 }]), 'utf8'), sha256: 'a'.repeat(64) }),
      }, { readableDateMin: '2018-01-01', readableDateMax: '2026-09-30', holdoutReadAllowed: true });
      return adapter.readRows<{ date: string; close: number }>(
        { sourceRunId: 'synthetic', relativePath: 'synthetic', logicalDataset: 'equity_raw_price_facts', dateField: 'date', sourceDateMin: '2025-10-01', sourceDateMax: '2025-10-01' },
        (raw) => raw as Array<{ date: string; close: number }>,
      );
    },
  },
  {
    id: 'G6-02b',
    title: 'a hold-out dataset is refused before a single row is materialised',
    expectedGuard: 'HOLDOUT_READ_FORBIDDEN',
    control: () => {
      const adapter = createFactAdapter({
        open: () => ({ bytes: Buffer.from(JSON.stringify([{ date: '2024-09-30', close: 10 }]), 'utf8'), sha256: 'a'.repeat(64) }),
      }, P4_RUN_GRANT);
      return adapter.readRows<{ date: string; close: number }>(
        { sourceRunId: 'synthetic', relativePath: 'synthetic', logicalDataset: 'equity_raw_price_facts', dateField: 'date', sourceDateMin: '2024-09-30', sourceDateMax: '2024-09-30' },
        (raw) => raw as Array<{ date: string; close: number }>,
      ).rows;
    },
    fault: () => {
      const adapter = createFactAdapter({
        open: () => ({ bytes: Buffer.from('[]', 'utf8'), sha256: 'a'.repeat(64) }),
      }, P4_RUN_GRANT);
      return adapter.readRows(
        { sourceRunId: 'synthetic', relativePath: 'synthetic', logicalDataset: 'final_holdout', dateField: 'date', sourceDateMin: '2025-10-01', sourceDateMax: '2025-10-01' },
        (raw) => raw as Array<Record<string, unknown>>,
      );
    },
  },
  {
    id: 'G6-02c',
    title: 'a mixed-date physical file is refused before it is opened',
    expectedGuard: 'P4_WINDOW_EXCEEDED',
    control: () => {
      const adapter = createFactAdapter({
        open: () => ({ bytes: Buffer.from(JSON.stringify([{ date: '2024-09-30', close: 10 }]), 'utf8'), sha256: 'a'.repeat(64) }),
      }, P4_RUN_GRANT);
      return adapter.readRows<{ date: string; close: number }>(
        { sourceRunId: 'synthetic', relativePath: 'safe', logicalDataset: 'equity_raw_price_facts', dateField: 'date', sourceDateMin: '2024-09-30', sourceDateMax: '2024-09-30' },
        (raw) => raw as Array<{ date: string; close: number }>,
      ).rows;
    },
    fault: () => {
      const adapter = createFactAdapter({
        open: () => { throw new Error('OPENED_TOO_EARLY'); },
      }, P4_RUN_GRANT);
      return adapter.readRows(
        { sourceRunId: 'synthetic', relativePath: 'mixed', logicalDataset: 'equity_raw_price_facts', dateField: 'date', sourceDateMin: '2024-01-01', sourceDateMax: '2024-12-31' },
        (raw) => raw as Array<Record<string, unknown>>,
      );
    },
  },
  {
    id: 'G6-03',
    title: 'the three arms share the selection, the facts, the costs and the execution model',
    expectedGuard: 'ARM_CONFIGURATION_MISMATCH',
    control: () => {
      const snapshot: SharedDimensionSnapshot = {
        selectionFactsDigest: 'a', decisionDatesDigest: 'b', executionModelId: 'c', corporateActionsDigest: 'd',
        costModelId: 'e', taxPolicyId: 'f', holdingLifecyclePolicyId: 'g',
      };
      assertSharedDimensions(snapshot, { ...snapshot }, 'R1-R0');
      return snapshot.costModelId;
    },
    fault: () => {
      const snapshot: SharedDimensionSnapshot = {
        selectionFactsDigest: 'a', decisionDatesDigest: 'b', executionModelId: 'c', corporateActionsDigest: 'd',
        costModelId: 'e', taxPolicyId: 'f', holdingLifecyclePolicyId: 'g',
      };
      assertSharedDimensions(snapshot, { ...snapshot, costModelId: 'different' }, 'R1-R0');
    },
  },
  {
    id: 'G6-04',
    title: 'R0 builds the core directly, R1 in 40/30/30, R2 adds the 70/30 satellite',
    expectedGuard: 'ARM_CONFIGURATION_MISMATCH',
    control: () => {
      for (const arm of ['R0', 'R1', 'R2'] as const) assertArmConfig(arm, ARM_CONFIGS[arm]);
      return ARM_CONFIGS.R2.coreWeight;
    },
    fault: () => assertArmConfig('R2', { ...ARM_CONFIGS.R2, coreWeight: 0.5, satelliteWeight: 0.5 }),
  },
  {
    id: 'G6-05',
    title: 'a month in which a name is not selected again does not sell it',
    expectedGuard: 'STATUS_MISMATCH',
    control: () => assertLifecycleDecision({
      state: 'held', consecutiveFailures: 0, deterministicFailure: false, dataSufficient: true,
    }),
    fault: () => assertLifecycleDecision({
      // a data_insufficient evaluation may never count as a deterministic
      // failure
      state: 'evaluation_blocked', consecutiveFailures: 0, deterministicFailure: true, dataSufficient: false, blockedReason: 'data_insufficient',
    }),
  },
  {
    id: 'G6-05b',
    title: 'a single deterministic failure never confirms the exit',
    expectedGuard: 'STATUS_MISMATCH',
    control: () => assertLifecycleDecision({
      state: 'watch', consecutiveFailures: 1, deterministicFailure: true, dataSufficient: true,
    }),
    fault: () => assertLifecycleDecision({
      state: 'exit_confirmed', consecutiveFailures: 1, deterministicFailure: true, dataSufficient: true,
    }),
  },
  {
    id: 'G6-06',
    title: 'the exit covers both sleeves and no buy-back is allowed during an exit',
    expectedGuard: 'DLV3_LEDGER_EXIT_REBUY',
    control: () => {
      const quantities = exitOrderQuantities([
        { bucket: 'core', quantity: 1000, sellableQuantity: 1000 },
        { bucket: 'satellite', quantity: 400, sellableQuantity: 400 },
      ]);
      assertNoRebuyDuringExit('600000', 'sell', true);
      return quantities.map((sleeve) => `${sleeve.bucket}:${sleeve.quantity}`).join(',');
    },
    fault: () => assertNoRebuyDuringExit('600000', 'buy', true),
  },
  {
    id: 'G6-07',
    title: 'the dividend entitlement is attributed FIFO and taxed on the sale',
    expectedGuard: 'CONSERVATION_MISMATCH',
    control: () => {
      const lots: AcquisitionLot[] = [
        { lotId: 'L1', acquiredOn: '2021-06-01', quantity: 1000, dividendEntitlements: [] },
        { lotId: 'L2', acquiredOn: '2022-06-01', quantity: 500, dividendEntitlements: [] },
      ];
      const { entitlements } = attributeDividend(100000, lots, 'E1', '2023-06-01', '2023-06-10');
      const withEntitlements = lots.map((lot) => ({
        ...lot,
        dividendEntitlements: entitlements.filter((entitlement) => entitlement.lotId === lot.lotId),
      }));
      const disposal = dividendTaxOnDisposal(withEntitlements, 500, '2023-07-01');
      assertDividendTaxSettlement({ soldQuantity: 500, taxFen: disposal.taxFen, entitlementIds: disposal.matched.flatMap((match) => match.entitlements.map((entitlement) => entitlement.entitlementId)) });
      return disposal.taxFen;
    },
    fault: () => assertDividendTaxSettlement({
      // the same entitlement may never be taxed twice
      soldQuantity: 500,
      taxFen: 1000,
      entitlementIds: ['E1|L1'],
      alreadyTaxedEntitlementIds: ['E1|L1'],
    }),
  },
  {
    id: 'G6-08',
    title: 'an unsold lot pays no cash tax and reports a contingent amount',
    expectedGuard: 'METRIC_NOT_COMPUTABLE',
    control: () => {
      const lots: AcquisitionLot[] = [{
        lotId: 'L1', acquiredOn: '2023-06-01', quantity: 1000,
        dividendEntitlements: [{ entitlementId: 'E1', grossFen: 50000, recordDate: '2023-06-01', payDate: '2023-06-10', lotId: 'L1' }],
      }];
      // the contingent amount: what the tax WOULD be if the lot were sold at
      // the window end. It is never a cash tax.
      const contingent = dividendTaxOnDisposal(lots, 1000, '2024-09-30').taxFen;
      assertDividendTaxSettlement({ soldQuantity: 0, taxFen: 0, entitlementIds: [] });
      return contingent;
    },
    fault: () => assertDividendTaxSettlement({
      // an unsold lot may never produce a cash tax
      soldQuantity: 0,
      taxFen: 10000,
      entitlementIds: ['E1|L1'],
    }),
  },
  {
    id: 'G6-09',
    title: 'the seller stamp duty is 10 bps before 2023-08-28 and 5 bps after it',
    expectedGuard: 'METRIC_NOT_COMPUTABLE',
    control: () => {
      const before = stampDutyFen('sell', 1000000, '2023-08-25');
      const after = stampDutyFen('sell', 1000000, '2023-08-28');
      const buyer = stampDutyFen('buy', 1000000, '2023-08-25');
      assertStampDutyConsistent({ side: 'sell', grossFen: 1000000, fillDate: '2023-08-25', claimedFen: before });
      assertStampDutyConsistent({ side: 'sell', grossFen: 1000000, fillDate: '2023-08-28', claimedFen: after });
      assertStampDutyConsistent({ side: 'buy', grossFen: 1000000, fillDate: '2023-08-25', claimedFen: buyer });
      return { before, after, buyer };
    },
    fault: () => assertStampDutyConsistent({
      // a static 5 bps over the whole window is refused
      side: 'sell', grossFen: 1000000, fillDate: '2023-08-25', claimedFen: 500,
    }),
  },
  {
    id: 'G6-10',
    title: 'the fees are separated item by item and the fen arithmetic is safe',
    expectedGuard: 'METRIC_NOT_COMPUTABLE',
    control: () => {
      const cost = p4FillCost({ side: 'sell', quantity: 10000, referencePriceFen: 1000, slippageBps: 0, fillDate: '2022-06-01' });
      return { grossFen: cost.grossFen, commissionFen: cost.commissionFen, stampDutyFen: cost.stampDutyFen, slippageFen: cost.slippageFen };
    },
    fault: () => addFen(Number.MAX_SAFE_INTEGER, 1, 'the cash'),
  },
  {
    id: 'G6-11',
    title: 'the daily ledger closes on both equity paths to the fen',
    expectedGuard: 'DLV3_LEDGER_CONSERVATION_MISMATCH',
    control: () => {
      const replay = replayP4Ledger(goldenJournal());
      return replay.maxConservationErrorFen;
    },
    fault: () => {
      // a negative fee may never enter the ledger
      const events = goldenJournal();
      events.push({
        eventId: eventIdOf('fee_charged', '2022-01-05', undefined, { amountFen: -100 }),
        seq: events.length + 1,
        date: '2022-01-05',
        type: 'fee_charged',
        payload: { amountFen: -100 },
      });
      return replayP4Ledger(events).maxConservationErrorFen;
    },
  },
  {
    id: 'G6-12',
    title: 'the held-or-pending denominator of every decision month is conserved',
    expectedGuard: 'DLV3_LEDGER_LIFECYCLE_DENOMINATOR',
    control: () => assertLifecycleDenominator(['600000', '600036'], ['600000', '600036'], '2022-01-31'),
    fault: () => assertLifecycleDenominator(['600000', '600036'], ['600000'], '2022-01-31'),
  },
  {
    id: 'G6-13',
    title: 'B0 and B1 are the frozen total-return benchmarks',
    expectedGuard: 'BENCHMARK_FIELD_MISMATCH',
    control: () => {
      const b0 = bindBenchmark('B0', BENCHMARKS.B0);
      const b1 = bindBenchmark('B1', BENCHMARKS.B1);
      assertFormalBenchmark(b1.descriptor);
      return `${b0.descriptor.code}/${b1.descriptor.code}`;
    },
    fault: () => bindBenchmark('B1', negativeControlDescriptor()),
  },
  {
    id: 'G6-14',
    title: 'P0 is proxy only and may never decide a promotion',
    expectedGuard: 'BENCHMARK_ROLE_MISMATCH',
    control: () => assertProxyNotPromotionEligible(BENCHMARKS.P0),
    fault: () => assertProxyNotPromotionEligible({ ...BENCHMARKS.P0, promotionEligible: true }),
  },
  {
    id: 'G6-15',
    title: 'the metrics reuse the accepted formulas and their null rules',
    expectedGuard: 'EQUITY_NOT_POSITIVE',
    control: () => computeReturnMetrics({
      startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000,
      dailyEquity: DAILY_EQUITY, expectedTradingDates: DAILY_EQUITY.map((point) => point.date),
    }),
    fault: () => computeReturnMetrics({
      startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000,
      dailyEquity: [{ date: '2021-10-01', value: 0 }, { date: '2021-10-02', value: 30150000 }],
      expectedTradingDates: ['2021-10-01', '2021-10-02'],
    }),
  },
  {
    id: 'G6-16',
    title: 'the turnover, the trades, the cash drag and the recovery conserve',
    expectedGuard: 'CONSERVATION_MISMATCH',
    control: () => ({
      turnover: computeTurnover({ fillGrossAmountsFen: [100000, -50000, 25000], dailyEquityFen: [30000000, 30100000, 30200000] }),
      winRate: computeWinRate([{ tradeId: 'a', netRealizedFen: 10000 }, { tradeId: 'b', netRealizedFen: -5000 }, { tradeId: 'c', netRealizedFen: 0 }]),
      cashDrag: computeCashDrag([1000000, 1100000], [0.01, -0.005], [1]),
      recovery: computeCostRecovery({ netCashDividendFen: 50000, realizedSatelliteProfitFen: 20000, allCostsFen: 10000, cumulativeExternalContributionFen: 1000000 }),
      concentration: computeConcentration([{ key: '600000', netContributionFen: 500000 }, { key: '600036', netContributionFen: -100000 }]),
    }),
    fault: () => assertContributionConservation(
      // a negative contribution may never be dropped from the attribution
      [{ key: '600000', netContributionFen: 500000 }],
      400000,
    ),
  },
  {
    id: 'G6-17',
    title: 'the primary result and the sensitivity capitals stay isolated',
    expectedGuard: 'ARM_CONFIGURATION_MISMATCH',
    control: () => {
      assertCapitalIsolation(runMatrix());
      return runMatrix().filter((cell) => cell.capitalRole === 'primary').length;
    },
    fault: () => assertCapitalIsolation(
      runMatrix().map((cell) => (cell.capitalCny === 100000 ? { ...cell, capitalRole: 'primary' as const } : cell)),
    ),
  },
  {
    id: 'G6-18',
    title: 'a stress run changes the slippage and nothing else',
    expectedGuard: 'ARM_CONFIGURATION_MISMATCH',
    control: () => {
      assertStressOnlySlippage(runMatrix());
      return runMatrix().filter((cell) => cell.slippageRole === 'stress').length;
    },
    fault: () => assertStressOnlySlippage(
      runMatrix().map((cell) => (cell.slippageBps === 20 && cell.arm === 'R2' ? { ...cell, arm: 'R0' as const } : cell)),
    ),
  },
  {
    id: 'G6-19',
    title: 'the content hashes do not depend on the run id or the absolute path',
    expectedGuard: 'MANIFEST_MISMATCH',
    control: () => {
      const entries: SourceEntry[] = [{ path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1 }];
      assertManifestDigest(pathIndependentHash(entries), entries);
      return pathIndependentHash(entries);
    },
    fault: () => {
      const entries: SourceEntry[] = [{ path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1 }];
      // the digest of a DIFFERENT content may never pass as the frozen one
      assertManifestDigest(pathIndependentHash(entries), [{ ...entries[0]!, sha256: 'b'.repeat(64) }]);
    },
  },
  {
    id: 'G6-20',
    title: 'the independent verifier never calls the production aggregation',
    expectedGuard: 'SOURCE_CLOSURE_MISMATCH',
    control: () => {
      assertNoForbiddenImports(['node:crypto']);
      assertNoProductionAggregationImport("import { replayP4Ledger } from '../src/ledger/p4-ledger.js';", 'the verifier');
      return 'clean';
    },
    fault: () => assertNoProductionAggregationImport(
      "import { computeReturnMetrics } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';",
      'the verifier',
    ),
  },
  {
    id: 'G6-21',
    title: 'the source surface is exact and the seal is immutable',
    expectedGuard: 'OUTPUT_PATH_UNSAFE',
    control: () => {
      const facts: OutputPathFacts = {
        requestedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-C0-x',
        resolvedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-C0-x',
        realPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-C0-x',
        basename: 'P4-RUN-C0-x',
        isSymlink: false,
        scratchRoot: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch',
        forbiddenRoots: ['/repo', '/repo/backend', '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs'],
        requiredBasenamePrefix: 'P4-RUN-C0-',
        existingCandidateBasenames: [],
      };
      assertSafeOutputPath(facts);
      return facts.basename;
    },
    fault: () => {
      const facts: OutputPathFacts = {
        requestedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-C0-x',
        resolvedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-C0-x',
        realPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-C0-x',
        basename: 'P4-RUN-C0-x',
        isSymlink: false,
        scratchRoot: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch',
        forbiddenRoots: ['/repo', '/repo/backend', '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs'],
        requiredBasenamePrefix: 'P4-RUN-C0-',
        existingCandidateBasenames: [],
      };
      assertSafeOutputPath(facts);
    },
  },
  {
    id: 'G6-21b',
    title: 'the source closure may neither miss a source nor carry an undeclared one',
    expectedGuard: 'SOURCE_CLOSURE_MISMATCH',
    control: () => {
      const entries: SourceEntry[] = [{ path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1, imports: [] }];
      return computeSourceClosure(entries, ['backend/a.ts']).length;
    },
    fault: () => {
      const entries: SourceEntry[] = [{ path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1, imports: ['backend/missing.ts'] }];
      return computeSourceClosure(entries, ['backend/a.ts']);
    },
  },
  {
    id: 'G6-22',
    title: 'the report keeps the successes, the failures, the blocked and the pending items',
    expectedGuard: 'MANIFEST_MISMATCH',
    control: () => assertReportIntegrity(
      ['G6-01', 'G6-02'],
      [
        { id: 'G6-01', passed: true, state: 'passed' },
        { id: 'G6-02', passed: false, state: 'failed' },
      ],
    ),
    fault: () => assertReportIntegrity(
      ['G6-01', 'G6-02'],
      [
        // the failed case is dropped from the report
        { id: 'G6-01', passed: true, state: 'passed' },
      ],
    ),
  },
];

/** The case ids of the acceptance matrix: the exact set the report must carry. */
export const G6_CASE_IDS: readonly string[] = Object.freeze(G6_CASES.map((entry) => entry.id));

/** The guard a case raises, for the report. */
export function guardOf(error: unknown): string {
  if (error instanceof PerformanceContractError) return error.code;
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  return 'UNKNOWN';
}
