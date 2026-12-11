#!/usr/bin/env node
/**
 * DLV3-401 — the P4-RUN unit suite.
 *
 * The suite runs the CONTROLS of the G6 catalogue (the valid path of every
 * case) and the unit tests of the P4-RUN production layer: the integer fen
 * arithmetic, the frozen economic policies, the P4 money ledger, the guards
 * and the policy registry.
 *
 * Every check is an assertion on a real value: a check that cannot fail is
 * not a check.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { G6_CASES } from './dlv3-data-6-p4-run-cases.js';
import { addFen, bpsFen, halfUpFen, mulFen, subFen } from '../../../src/research/dividend-low-vol-stock-v3/performance/fen.js';
import {
  attributeDividend, commissionFen, completedCalendarMonths, dividendTaxOnDisposal, dividendTaxRate,
  evaluateHoldingLifecycle, stampDutyBpsFor, stampDutyFen, HOLDING_LIFECYCLE_POLICY_ID,
  DIVIDEND_TAX_POLICY_ID, STAMP_DUTY_POLICY_ID,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/policy.js';
import {
  assertArmConfig, assertCapitalIsolation, assertContributionConservation, assertDividendTaxSettlement,
  assertLifecycleDecision, assertReportIntegrity, assertStressOnlySlippage,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/p4-guards.js';
import {
  assertP4PolicyIdentitiesBound, deriveP4RunState, P4_RUN_CLOSED_CONTRACT_GAPS,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/p4-registry.js';
import { ARM_CONFIGS, coreTargetFen, PRIMARY_CAPITAL_CNY, runMatrix, satelliteTargetFen, SENSITIVITY_CAPITALS_CNY, SLIPPAGE_BPS } from '../../../src/research/dividend-low-vol-stock-v3/performance/run-config.js';
import { p4FillCost, replayP4Ledger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.js';
import { eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { advanceBuild, cumulativeTargetFraction, resetExitForReentry } from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import { bollingerBands, satelliteSignal } from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import type { JournalEvent } from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';

const OUT = resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1]! : '/tmp/p4-run-unit');
const RUN_ID = process.argv.includes('--run-id') ? process.argv[process.argv.indexOf('--run-id') + 1] : undefined;
mkdirSync(OUT, { recursive: true });

const checks: Array<{ id: string; name: string; passed: boolean; detail: string }> = [];

function check(id: string, name: string, fn: () => void): void {
  try {
    fn();
    checks.push({ id, name, passed: true, detail: '' });
  } catch (error) {
    checks.push({ id, name, passed: false, detail: error instanceof Error ? error.message : String(error) });
  }
}

function equal<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: the observed value is ${String(actual)}, the expected one is ${String(expected)}`);
  }
}

function deepEqual(actual: unknown, expected: unknown, label: string): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${label}: the observed value is ${left}, the expected one is ${right}`);
}

function throws(fn: () => unknown, label: string): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${label}: the invalid input was accepted`);
}

// ---------------------------------------------------------------------------
// the controls of the G6 catalogue
// ---------------------------------------------------------------------------

for (const definition of G6_CASES) {
  check(`CTRL-${definition.id}`, `the control of ${definition.id}: ${definition.title}`, () => {
    definition.control();
  });
}

// ---------------------------------------------------------------------------
// the integer fen arithmetic
// ---------------------------------------------------------------------------

check('FEN-01', 'the half-up rounding is exact on the integers', () => {
  equal(halfUpFen(1, 2, 'x'), 1, 'the half-up of 1/2');
  equal(halfUpFen(3, 2, 'x'), 2, 'the half-up of 3/2');
  equal(halfUpFen(-1, 2, 'x'), -1, 'the half-up of -1/2');
  equal(halfUpFen(10000, 10000, 'x'), 1, 'the half-up of 1');
});

check('FEN-02', 'the basis-point share is rounded half-up on the fen', () => {
  equal(bpsFen(1000000, 10, 'x'), 1000, '10 bps of 10000 CNY');
  equal(bpsFen(999, 10, 'x'), 1, '10 bps of 9.99 CNY');
  equal(bpsFen(1, 10, 'x'), 0, '10 bps of 0.01 CNY');
});

check('FEN-03', 'the accumulation fails closed on an overflow', () => {
  throws(() => addFen(Number.MAX_SAFE_INTEGER, 1, 'x'), 'the addition');
  throws(() => subFen(Number.MIN_SAFE_INTEGER, 1, 'x'), 'the subtraction');
  throws(() => mulFen(Number.MAX_SAFE_INTEGER, 2, 'x'), 'the multiplication');
});

// ---------------------------------------------------------------------------
// the frozen economic policies
// ---------------------------------------------------------------------------

check('POL-01', 'the holding period ends the day BEFORE the transfer and counts whole months', () => {
  equal(completedCalendarMonths('2022-01-15', '2022-02-15'), 0, 'the sale of the same day of the month completes no month');
  equal(completedCalendarMonths('2022-01-15', '2022-02-16'), 1, 'the day after completes one month');
  equal(completedCalendarMonths('2021-06-01', '2023-07-01'), 24, 'two years');
});

check('POL-02', 'the dividend tax rates are 20 / 10 / 0 with the inclusive frozen boundaries', () => {
  // the period ends the day before the transfer: the sale of the same day of
  // the month completes exactly one month, and one month is still 20 %
  equal(dividendTaxRate('2022-01-01', '2022-02-01'), 0.2, 'less than one month');
  equal(dividendTaxRate('2022-01-01', '2022-02-02'), 0.2, 'exactly one month is still 20 %');
  equal(dividendTaxRate('2022-01-01', '2022-02-03'), 0.1, 'over one month');
  equal(dividendTaxRate('2022-01-01', '2023-01-02'), 0.1, 'exactly one year is still 10 %');
  equal(dividendTaxRate('2022-01-01', '2023-01-03'), 0, 'over one year');
});

check('POL-03', 'the seller stamp duty follows the historical schedule', () => {
  equal(stampDutyBpsFor('2023-08-27'), 10, 'the day before the halving');
  equal(stampDutyBpsFor('2023-08-28'), 5, 'the day of the halving');
  equal(stampDutyFen('sell', 1000000, '2023-08-27'), 1000, '10 bps');
  equal(stampDutyFen('sell', 1000000, '2023-08-28'), 500, '5 bps');
  equal(stampDutyFen('buy', 1000000, '2023-08-27'), 0, 'the buyer never pays');
});

check('POL-04', 'the commission is 5 bps with a 10 CNY minimum', () => {
  equal(commissionFen(10000000), 5000, '5 bps of 100000 CNY');
  equal(commissionFen(1000000), 1000, 'the 10 CNY minimum of a small fill');
  equal(commissionFen(0), 1000, 'the minimum of an empty fill');
});

check('POL-05', 'the dividend attribution conserves the fen over the lots', () => {
  const lots = [
    { lotId: 'L1', acquiredOn: '2021-06-01', quantity: 1000, dividendEntitlements: [] },
    { lotId: 'L2', acquiredOn: '2022-06-01', quantity: 500, dividendEntitlements: [] },
  ];
  const { entitlements } = attributeDividend(100001, lots, 'E1', '2023-06-01', '2023-06-10');
  equal(entitlements.reduce((sum, entitlement) => sum + entitlement.grossFen, 0), 100001, 'the attributed total');
  equal(entitlements[0]!.grossFen, 66667, 'the share of the first lot');
});

check('POL-06', 'the tax of a disposal follows the rate of the matched lot', () => {
  const lots = [{
    lotId: 'L1', acquiredOn: '2022-01-01', quantity: 1000,
    dividendEntitlements: [{ entitlementId: 'E1', grossFen: 10000, recordDate: '2022-06-01', payDate: '2022-06-10', lotId: 'L1' }],
  }];
  // the lot is held for more than one month and less than one year: 10 %
  equal(dividendTaxOnDisposal(lots, 1000, '2022-09-01').taxFen, 1000, 'the 10 % tax');
  // the lot is held for more than one year: 0 %
  equal(dividendTaxOnDisposal(lots, 1000, '2023-02-01').taxFen, 0, 'the 0 % tax');
});

check('POL-07', 'a blocked evaluation never counts as a failure and never clears the streak', () => {
  const blocked = evaluateHoldingLifecycle({ consecutiveFailures: 1 }, { deterministicFailure: false, dataSufficient: false, blockedReason: 'data_insufficient' });
  equal(blocked.state, 'evaluation_blocked', 'the state');
  equal(blocked.consecutiveFailures, 1, 'the streak');
  const first = evaluateHoldingLifecycle({ consecutiveFailures: 0 }, { deterministicFailure: true, dataSufficient: true });
  equal(first.state, 'watch', 'the first failure');
  equal(first.consecutiveFailures, 1, 'the streak after the first failure');
  const second = evaluateHoldingLifecycle({ consecutiveFailures: 1 }, { deterministicFailure: true, dataSufficient: true });
  equal(second.state, 'exit_confirmed', 'the second failure');
  const passed = evaluateHoldingLifecycle({ consecutiveFailures: 1 }, { deterministicFailure: false, dataSufficient: true });
  equal(passed.state, 'held', 'a deterministic pass');
  equal(passed.consecutiveFailures, 0, 'the streak after a pass');
});

check('POL-08', 'the frozen policy identities are the ones the checkpoint binds', () => {
  equal(DIVIDEND_TAX_POLICY_ID, 'cn_a_share_individual_dividend_fifo_20_10_0_cash_basis.v1', 'the dividend tax policy');
  equal(HOLDING_LIFECYCLE_POLICY_ID, 'hold_until_confirmed_fundamental_exit.v1', 'the holding lifecycle policy');
  equal(STAMP_DUTY_POLICY_ID, 'cn_a_share_sell_stamp_10bps_then_5bps_20230828.v1', 'the stamp duty policy');
  equal(P4_RUN_CLOSED_CONTRACT_GAPS.length, 3, 'the closed contract gaps');
  assertP4PolicyIdentitiesBound({
    dividendTaxPolicyId: DIVIDEND_TAX_POLICY_ID,
    holdingLifecyclePolicyId: HOLDING_LIFECYCLE_POLICY_ID,
    stampDutyPolicyId: STAMP_DUTY_POLICY_ID,
  });
  throws(() => assertP4PolicyIdentitiesBound({
    dividendTaxPolicyId: 'anything',
    holdingLifecyclePolicyId: HOLDING_LIFECYCLE_POLICY_ID,
    stampDutyPolicyId: STAMP_DUTY_POLICY_ID,
  }), 'an unbound policy identity');
});

check('POL-09', 'the state of the run follows the policy identities and the data', () => {
  equal(deriveP4RunState({
    dividendTaxPolicyId: DIVIDEND_TAX_POLICY_ID, holdingLifecyclePolicyId: HOLDING_LIFECYCLE_POLICY_ID,
    stampDutyPolicyId: STAMP_DUTY_POLICY_ID, dataSufficient: true, externalBlockers: [],
  }), 'P4_RUN', 'a complete profile');
  equal(deriveP4RunState({
    dividendTaxPolicyId: DIVIDEND_TAX_POLICY_ID, holdingLifecyclePolicyId: HOLDING_LIFECYCLE_POLICY_ID,
    stampDutyPolicyId: STAMP_DUTY_POLICY_ID, dataSufficient: false, externalBlockers: [],
  }), 'BLOCKED_DATA', 'insufficient data');
  equal(deriveP4RunState({
    dividendTaxPolicyId: null, holdingLifecyclePolicyId: HOLDING_LIFECYCLE_POLICY_ID,
    stampDutyPolicyId: STAMP_DUTY_POLICY_ID, dataSufficient: true, externalBlockers: [],
  }), 'BLOCKED_CONTRACT', 'a missing policy');
});

// ---------------------------------------------------------------------------
// the arm configurations and the run matrix
// ---------------------------------------------------------------------------

check('ARM-01', 'the three arms carry the frozen definitions', () => {
  equal(ARM_CONFIGS.R0.buildSchedule, 'direct_target_core', 'the R0 build schedule');
  equal(ARM_CONFIGS.R1.buildSchedule, 'forty_thirty_thirty', 'the R1 build schedule');
  equal(ARM_CONFIGS.R2.satelliteEnabled, true, 'the R2 satellite');
  equal(ARM_CONFIGS.R2.coreWeight, 0.7, 'the R2 core weight');
  equal(ARM_CONFIGS.R2.satelliteWeight, 0.3, 'the R2 satellite weight');
  for (const arm of ['R0', 'R1', 'R2'] as const) assertArmConfig(arm, ARM_CONFIGS[arm]);
});

check('ARM-02', 'the run matrix is three arms times four capitals times four slippage levels', () => {
  const matrix = runMatrix();
  equal(matrix.length, 48, 'the number of cells');
  equal(matrix.filter((cell) => cell.capitalRole === 'primary').length, 12, 'the primary cells');
  equal(matrix.filter((cell) => cell.slippageRole === 'stress').length, 36, 'the stress cells');
  equal(new Set(matrix.map((cell) => cell.capitalCny)).size, 4, 'the capitals');
  deepEqual(SENSITIVITY_CAPITALS_CNY, [100000, 500000, 1000000], 'the sensitivity capitals');
  equal(PRIMARY_CAPITAL_CNY, 300000, 'the primary capital');
  deepEqual(SLIPPAGE_BPS, [0, 5, 10, 20], 'the slippage levels');
  assertCapitalIsolation(matrix);
  assertStressOnlySlippage(matrix);
});

check('ARM-03', 'the build machine sizes the order by the COMPLETED phases', () => {
  const sessions = Array.from({ length: 40 }, (_, index) => ({ date: `2022-01-${String(index + 1).padStart(2, '0')}`, isTradingDay: true, tradeState: 'normal' as const }));
  const values = { dividendYieldPercentile3y: 91, valuationScore: 90, dividendQualityScore: 78, lowVolScore: 100, lowZoneScore: 77 };
  const recheck = { dividend: true, quality: true, low_vol: true, valuation: true, tradeability: true, cash: true, position_caps: true };
  let progress: import('../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js').BuildProgress = { phase: 'build-1', decisions: [], completedAt: {} };
  progress = advanceBuild(progress, sessions[0]!.date, values, recheck, sessions);
  equal(cumulativeTargetFraction(progress), 0.4, 'the cumulative target after build-1');
  equal(progress.phase, 'build-2', 'the phase advances to build-2');
  progress = advanceBuild(progress, sessions[0]!.date, values, recheck, sessions);
  equal(progress.phase, 'build-2', 'the phase does not advance twice on the same day');
  equal(cumulativeTargetFraction(progress), 0.4, 'the cumulative target is unchanged');
  progress = advanceBuild(progress, sessions[15]!.date, values, recheck, sessions);
  equal(cumulativeTargetFraction(progress), 0.7, 'the cumulative target after build-2');
  progress = advanceBuild(progress, sessions[30]!.date, values, recheck, sessions);
  equal(cumulativeTargetFraction(progress), 1, 'the cumulative target after build-3');
  equal(progress.phase, 'complete', 'the build is complete');
});

check('ARM-04', 'R2 applies the 70/30 sleeve split before the build phases', () => {
  const completedTargetFen = 5_000_000;
  equal(coreTargetFen('R2', completedTargetFen), 3_500_000, 'the R2 core target');
  equal(satelliteTargetFen('R2', completedTargetFen), 1_500_000, 'the R2 satellite target');
});

check('LIFE-01', 'a completed exit is reset when a later selection starts a new holding cycle', () => {
  deepEqual(resetExitForReentry({
    symbol: '600900', state: 'filled', firstFailDate: '2022-11-30', confirmFailDate: '2022-12-30',
    submitDate: '2022-12-30', terminalDate: '2023-01-03', failureDates: ['2022-11-30', '2022-12-30'],
  }), { symbol: '600900', state: 'none', failureDates: [] }, 'the reset lifecycle');
});

// ---------------------------------------------------------------------------
// the P4 money ledger
// ---------------------------------------------------------------------------

function goldenEvents(): JournalEvent[] {
  const events: Array<Omit<JournalEvent, 'seq'>> = [
    {
      eventId: eventIdOf('capital_contributed', '2022-01-04', undefined, { amountFen: 30000000 }),
      date: '2022-01-04', type: 'capital_contributed', payload: { amountFen: 30000000 },
    },
    {
      eventId: eventIdOf('order_submitted', '2022-01-04', '600000', { orderId: 'o1', side: 'buy', bucket: 'core', quantity: 10000 }),
      date: '2022-01-04', type: 'order_submitted', symbol: '600000',
      payload: {
        orderId: 'o1', symbol: '600000', side: 'buy', quantity: 10000, bucket: 'core', decisionDate: '2022-01-04', intent: 'core_build',
      },
    },
    {
      eventId: eventIdOf('fill_executed', '2022-01-05', '600000', {
        orderId: 'o1', quantity: 10000, referencePriceFen: 1000, grossFen: 10000000, commissionFen: 5000, stampDutyFen: 0, slippageFen: 0, bucket: 'core',
      }),
      date: '2022-01-05', type: 'fill_executed', symbol: '600000',
      payload: {
        orderId: 'o1', symbol: '600000', side: 'buy', quantity: 10000, bucket: 'core', referencePriceFen: 1000, executionPriceFen: 1000,
        slippageBps: 0, grossFen: 10000000, commissionFen: 5000, stampDutyFen: 0, slippageFen: 0, lotId: 'lot-1',
      },
    },
    {
      eventId: eventIdOf('mark_to_market', '2022-01-05', undefined, { closesFen: { '600000': 1050 } }),
      date: '2022-01-05', type: 'mark_to_market', payload: { closesFen: { '600000': 1050 } },
    },
  ];
  return events.map((event, index) => ({ ...event, seq: index + 1 }));
}

check('LED-01', 'the daily ledger closes on both equity paths to the fen', () => {
  const replay = replayP4Ledger(goldenEvents());
  equal(replay.maxConservationErrorFen, 0, 'the conservation error');
  equal(replay.rows.length, 2, 'the number of daily rows');
  equal(replay.rows[0]!.totalEquityFen, 30000000, 'the equity of the first day');
  equal(replay.rows[1]!.totalEquityFen, 30000000 - 10000000 - 5000 + 10000 * 1050, 'the equity of the second day');
  equal(replay.rows[1]!.profitPathEquityFen, replay.rows[1]!.totalEquityFen, 'the two equity paths');
});

check('LED-02', 'the fill cost is itemised and the slippage moves the price against the trader', () => {
  const buy = p4FillCost({ side: 'buy', quantity: 10000, referencePriceFen: 1000, slippageBps: 10, fillDate: '2022-06-01' });
  equal(buy.executionPriceFen, 1001, 'the buy pays more');
  equal(buy.grossFen, 10010000, 'the gross at the slipped price');
  equal(buy.commissionFen, 5005, 'the commission of 5 bps');
  equal(buy.stampDutyFen, 0, 'the buyer never pays the stamp duty');
  equal(buy.slippageFen, 10000, 'the slippage of 10 bps on 10000 shares');
  const sell = p4FillCost({ side: 'sell', quantity: 10000, referencePriceFen: 1000, slippageBps: 10, fillDate: '2023-08-28' });
  equal(sell.executionPriceFen, 999, 'the sell receives less');
  equal(sell.stampDutyFen, 4995, 'the 5 bps duty after the halving, on the slipped gross');
  const sellBefore = p4FillCost({ side: 'sell', quantity: 10000, referencePriceFen: 1000, slippageBps: 0, fillDate: '2023-08-27' });
  equal(sellBefore.stampDutyFen, 10000, 'the 10 bps duty before the halving');
});

check('LED-03', 'a fill that claims a fee the frozen model does not produce is refused', () => {
  const events = goldenEvents();
  const fill = events.find((event) => event.type === 'fill_executed')!;
  events[events.indexOf(fill)] = { ...fill, payload: { ...fill.payload, commissionFen: 1 } };
  throws(() => replayP4Ledger(events), 'the tampered commission');
});

check('LED-04', 'the dividend tax is charged on the sale and the contingent amount is separate', () => {
  const events: JournalEvent[] = [
    ...goldenEvents(),
    {
      eventId: eventIdOf('dividend_receivable_accrued', '2022-06-01', '600000', { entitlementId: 'E1', lotId: 'lot-1', grossFen: 10000, grossFenTotal: 10000, bucket: 'core' }),
      seq: 5, date: '2022-06-01', type: 'dividend_receivable_accrued', symbol: '600000',
      payload: {
        entitlementId: 'E1', lotId: 'lot-1', grossFen: 10000, grossFenTotal: 10000, bucket: 'core', actionKey: '600000|2022-06-01', recordDate: '2022-06-01', payDate: '2022-06-10',
      },
    },
    {
      eventId: eventIdOf('dividend_receivable_settled', '2022-06-10', '600000', { entitlementId: 'E1', grossFen: 10000, bucket: 'core' }),
      seq: 6, date: '2022-06-10', type: 'dividend_receivable_settled', symbol: '600000',
      payload: { entitlementId: 'E1', grossFen: 10000, bucket: 'core', actionKey: '600000|2022-06-01' },
    },
  ];
  const replay = replayP4Ledger(events);
  equal(replay.dividendCashFen, 10000, 'the gross dividend cash');
  equal(replay.maxConservationErrorFen, 0, 'the conservation error');
  // the lot is held for more than one month: 10 % of the 10000 fen
  equal(replay.contingentDividendTaxFen, 1000, 'the contingent tax of the unsold lot');
  equal(replay.chargedDividendTaxFen, 0, 'no cash tax was charged');
});

check('LED-05', 'a closed trade is one FIFO lot fragment with net realised costs', () => {
  const events = goldenEvents();
  events.push({
    eventId: eventIdOf('order_submitted', '2023-08-27', '600000', { orderId: 'o2', side: 'sell', bucket: 'core', quantity: 5000 }),
    seq: 5, date: '2023-08-27', type: 'order_submitted', symbol: '600000',
    payload: { orderId: 'o2', symbol: '600000', side: 'sell', quantity: 5000, bucket: 'core', decisionDate: '2023-08-27', intent: 'fundamental_exit' },
  });
  events.push({
    eventId: eventIdOf('fill_executed', '2023-08-28', '600000', { orderId: 'o2', quantity: 5000, referencePriceFen: 1100, grossFen: 5500000, commissionFen: 2750, stampDutyFen: 2750, slippageFen: 0, bucket: 'core' }),
    seq: 6, date: '2023-08-28', type: 'fill_executed', symbol: '600000',
    payload: { orderId: 'o2', symbol: '600000', side: 'sell', quantity: 5000, bucket: 'core', referencePriceFen: 1100, executionPriceFen: 1100, slippageBps: 0, grossFen: 5500000, commissionFen: 2750, stampDutyFen: 2750, slippageFen: 0 },
  });
  const replay = replayP4Ledger(events);
  equal(replay.closedTrades.length, 1, 'the closed FIFO fragment count');
  equal(replay.closedTrades[0]!.quantity, 5000, 'the closed quantity');
  equal(replay.closedTrades[0]!.netRealizedFen, 492000, 'the net realised result');
});

// ---------------------------------------------------------------------------
// the guards
// ---------------------------------------------------------------------------

check('GRD-01', 'the lifecycle guard refuses the three forbidden decisions', () => {
  throws(() => assertLifecycleDecision({
    state: 'exit_confirmed', consecutiveFailures: 1, deterministicFailure: true, dataSufficient: true,
  }), 'a single failure');
  throws(() => assertLifecycleDecision({
    state: 'held', consecutiveFailures: 2, deterministicFailure: false, dataSufficient: true,
  }), 'a held state with a streak');
  throws(() => assertLifecycleDecision({
    state: 'watch', consecutiveFailures: 0, deterministicFailure: false, dataSufficient: true,
  }), 'a watch state without a failure');
});

check('GRD-02', 'the tax settlement guard refuses an unsold lot and a double taxation', () => {
  throws(() => assertDividendTaxSettlement({ soldQuantity: 0, taxFen: 1, entitlementIds: [] }), 'an unsold lot');
  throws(() => assertDividendTaxSettlement({
    soldQuantity: 100, taxFen: 1, entitlementIds: ['E1'], alreadyTaxedEntitlementIds: ['E1'],
  }), 'a double taxation');
});

check('GRD-03', 'the contribution conservation refuses a dropped contribution', () => {
  throws(() => assertContributionConservation([{ key: 'a', netContributionFen: 100 }], 200), 'a dropped contribution');
  assertContributionConservation([{ key: 'a', netContributionFen: 100 }, { key: 'b', netContributionFen: -50 }], 50);
});

check('GRD-04', 'the report integrity refuses a dropped case and a repackaged failure', () => {
  throws(() => assertReportIntegrity(['a', 'b'], [{ id: 'a', passed: true, state: 'passed' }]), 'a dropped case');
  throws(() => assertReportIntegrity(['a'], [{ id: 'a', passed: false, state: 'passed' }]), 'a failure reported as passed');
  assertReportIntegrity(['a'], [{ id: 'a', passed: false, state: 'failed' }]);
});

check('GRD-05', 'the Bollinger signal of the frozen parameters', () => {
  const closes = Array.from({ length: 20 }, (_, index) => 10 + index * 0.01);
  const bands = bollingerBands(closes);
  equal(bands?.lookback, 20, 'the lookback');
  equal(satelliteSignal(0.01), 'buy', 'the buy signal');
  equal(satelliteSignal(0.6), 'sell', 'the sell signal');
  equal(satelliteSignal(0.3), 'none', 'no signal');
});

// ---------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------

const failed = checks.filter((entry) => !entry.passed);
const report = {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-run-unit.v1',
  runId: RUN_ID,
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  skipped: 0,
  checks,
};
writeFileSync(join(OUT, 'p4-run-unit.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

process.stdout.write('DLV3-401 — the P4-RUN unit suite\n');
process.stdout.write('=======================================\n');
for (const entry of checks) {
  if (entry.passed) continue;
  process.stdout.write(`  FAIL  ${entry.id.padEnd(9)} ${entry.name}\n        ${entry.detail}\n`);
}
process.stdout.write(`  total=${report.total} passed=${report.passed} failed=${report.failed} skipped=0\n`);
process.exit(failed.length === 0 ? 0 : 1);
