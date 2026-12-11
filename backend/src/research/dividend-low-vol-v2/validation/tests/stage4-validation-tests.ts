import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BacktestResult } from '../../backtest/engine.js';
import type { PriceRow } from '../../data/sources.js';
import {
  decideOverlays,
  elapsedYears,
  median,
  metricsFromBacktest,
  metricsFromIndex,
  monthlyFiveYearWindows,
  phaseReturnLabel,
  recordsToCsv,
  yearlyWindows,
  type EvaluationMetricRow,
} from '../analytics.js';

const tests: Array<{ name: string; run: () => void }> = [];
const test = (name: string, run: () => void) => tests.push({ name, run });

const bars: PriceRow[] = [
  { date: '2024-01-02', open: 10, high: 10, low: 10, close: 10, volume: 1 },
  { date: '2024-01-03', open: 10, high: 11, low: 10, close: 11, volume: 1 },
  { date: '2024-01-04', open: 10, high: 10, low: 9, close: 9, volume: 1 },
  { date: '2024-01-05', open: 10, high: 12, low: 10, close: 12, volume: 1 },
];

function sampleResult(): BacktestResult {
  return {
    config: {
      initialCapitalCny: 100,
      coreRatio: 0.8,
      bollinger: { lookback: 2, standardDeviations: 2, buyThreshold: 0.05, sellThreshold: 0.55 },
      commission: { feeRateBps: 5, minCommissionCny: 0 },
      stampDuty: { appliesTo: ['sell'], assetClassSpecific: { cn_etf: { rateBps: 0 } }, fallbackRateBps: 0 },
      slippageBps: 10,
      lotSize: 1,
      startDate: '2024-01-02',
      endDate: '2024-01-05',
      taxPolicyTable: {},
      maxUnfilledDelayBars: 5,
      forbidden: { forbidSameBarExecution: true, forbidLookAheadRead: true, noExecutionOnHaltOrLimit: true },
      liquidateAtEnd: false,
    },
    metrics: {
      startDate: '2024-01-02', endDate: '2024-01-05', observations: 4, endingEquity: 120,
      profit: 20, totalReturnPct: 20, cagrPct: 1, maxDrawdownPct: 18.181818,
      annualizedVolatilityPct: 1, sharpe: 1, totalFees: 2, tradeCount: 2, turnoverPct: 200,
    },
    slices: [100, 110, 90, 120].map((totalEquityCny, index) => ({
      date: bars[index]!.date,
      cashCny: totalEquityCny,
      coreQuantity: 0,
      coreValueMarkToMarket: 0,
      satelliteQuantity: 0,
      satelliteValueMarkToMarket: 0,
      dividendReceivableCny: 0,
      totalEquityCny,
      cumulativeFeesCny: index === 0 ? 1 : 2,
      cumulativeRealizedTradingPnlNetCny: index === 3 ? 5 : 0,
      cumulativeCashDividendGrossCny: 0,
      cumulativeCashDividendTaxCny: 0,
      cumulativeCashDistributedRecoveryCny: 0,
      cumulativeInternalRecoveryCny: index === 3 ? 5 : 0,
      pendingDividendRights: [],
    })),
    trades: [
      {
        signalDate: '2024-01-02', executionDate: '2024-01-02', side: 'BUY', quantity: 5, price: 10.01,
        gross: 50.05, commissionCny: 1, dutyCny: 0, feesTotalCny: 1, slippageBps: 10,
        realizedPnlNet: null, signalPercentB: 0, reasonIfDelayed: 'seed',
      },
      {
        signalDate: '2024-01-03', executionDate: '2024-01-04', side: 'SELL', quantity: 5, price: 9.99,
        gross: 49.95, commissionCny: 1, dutyCny: 0, feesTotalCny: 1, slippageBps: 10,
        realizedPnlNet: 5, signalPercentB: 0.8,
      },
    ],
    costRecovery: {
      externalPrincipalCumulative: 100,
      saleProceedsGrossCumulative: 49.95,
      salePrincipalReturnedCumulative: 43.95,
      saleMarginCumulative: 5,
      cashDistributedRecovery: 0,
      internalRecovery: 5,
      totalRecovery: 5,
      residualExternalPrincipal: 95,
      zeroCostAchieved: false,
      zeroCostReason: 'residualExternalPrincipal=95.00>0',
      coreHoldingRetained: false,
      totalReturnNav: 120,
      totalReturnNavCny: 120,
      marketValue: 0,
      cashBalance: 120,
      dividendReceivableCny: 0,
      coreQuantityRetained: 0,
      invariants: {
        salePrincipalNeverInRecovery: true,
        saleMarginSigned: true,
        lossesReduceRecovery: true,
        totalReturnNavIncludesReceivable: true,
      },
    },
  };
}

test('elapsedYears uses actual calendar elapsed time', () => {
  assert.ok(Math.abs(elapsedYears('2020-01-01', '2021-01-01') - 1.002) < 0.01);
});

test('extended metrics preserve ending equity and return', () => {
  const metrics = metricsFromBacktest(sampleResult(), bars);
  assert.equal(metrics.endingEquityCny, 120);
  assert.ok(Math.abs(metrics.totalReturnPct - 20) < 1e-12);
});

test('extended metrics compute drawdown from daily NAV', () => {
  const metrics = metricsFromBacktest(sampleResult(), bars);
  assert.ok(Math.abs(metrics.maxDrawdownPct - 18.1818181818) < 1e-6);
});

test('extended metrics compute Sortino and Calmar', () => {
  const metrics = metricsFromBacktest(sampleResult(), bars);
  assert.notEqual(metrics.sortino, null);
  assert.notEqual(metrics.calmar, null);
});

test('trade win rate uses completed sells only', () => {
  assert.equal(metricsFromBacktest(sampleResult(), bars).realizedTradeWinRatePct, 100);
});

test('slippage cost is reconstructed against execution-day open', () => {
  assert.ok(Math.abs(metricsFromBacktest(sampleResult(), bars).slippageCostCny - 0.1) < 1e-9);
});

test('qfq cash dividend and zero-cost fields are unobservable', () => {
  const metrics = metricsFromBacktest(sampleResult(), bars);
  assert.equal(metrics.netCashDividendsCny, null);
  assert.equal(metrics.zeroCostTargetStatus, 'not_observable_qfq_proxy');
});

test('median handles odd and even arrays', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('monthly five-year windows enumerate every feasible start month', () => {
  const rows: PriceRow[] = [];
  for (let year = 2019; year <= 2025; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      rows.push({ date: `${year}-${String(month).padStart(2, '0')}-01`, open: 1, high: 1, low: 1, close: 1, volume: 1 });
    }
  }
  const windows = monthlyFiveYearWindows(rows);
  assert.equal(windows.length, 24);
  assert.equal(windows[0]?.id, 'rolling_5y_2019-01');
  assert.equal(windows.at(-1)?.id, 'rolling_5y_2020-12');
});

test('yearly windows retain partial first and last years', () => {
  assert.deepEqual(yearlyWindows(bars), [{ id: 'year_2024', startDate: '2024-01-02', endDate: '2024-01-05' }]);
});

test('index metrics use close-to-close normalized levels with no trading costs', () => {
  const metrics = metricsFromIndex(bars, 'INDEX', 'officialIndexTotalReturn', { id: 'w', startDate: '2024-01-02', endDate: '2024-01-05' });
  assert.ok(Math.abs(metrics.periodReturnPct - 20) < 1e-12);
  assert.equal(metrics.executionCosts, 'not_applicable_non_tradable_index_level');
});

test('Stage 4 benchmark configuration distinguishes H30269 price from H20269 total return', () => {
  const config = JSON.parse(readFileSync('src/research/dividend-low-vol-v2/validation/stage4.config.v1.json', 'utf8')) as {
    inputs: Record<string, { indexCode?: string; semanticMode?: string }>;
  };
  assert.deepEqual(
    { code: config.inputs.h30269?.indexCode, mode: config.inputs.h30269?.semanticMode },
    { code: 'H30269', mode: 'officialPriceIndex' },
  );
  assert.deepEqual(
    { code: config.inputs.h20269?.indexCode, mode: config.inputs.h20269?.semanticMode },
    { code: 'H20269', mode: 'officialIndexTotalReturn' },
  );
});

function evaluationRows(): EvaluationMetricRow[] {
  const rows: EvaluationMetricRow[] = [];
  for (let index = 1; index <= 5; index += 1) {
    rows.push({ windowId: `w${index}`, scheme: 'H0', totalReturnPct: 10, cagrPct: 10, maxDrawdownPct: 10, annualizedTurnoverPct: 100 });
    rows.push({ windowId: `w${index}`, scheme: 'H1', totalReturnPct: index <= 3 ? 11 : 9, cagrPct: 9.7, maxDrawdownPct: 7.5, annualizedTurnoverPct: 150 });
    rows.push({ windowId: `w${index}`, scheme: 'H2', totalReturnPct: 9, cagrPct: 9, maxDrawdownPct: 8, annualizedTurnoverPct: 250 });
    rows.push({ windowId: `w${index}`, scheme: 'H3', totalReturnPct: 8, cagrPct: 8, maxDrawdownPct: 6, annualizedTurnoverPct: 350 });
  }
  return rows;
}

test('earnings enhancement requires both beat rate and positive median excess', () => {
  const decisions = decideOverlays(evaluationRows(), {
    minimumEvaluationBeatRatePct: 60,
    minimumMedianExcessTotalReturnPctPoints: 0,
    minimumMedianMaxDrawdownImprovementPctPoints: 2,
    maximumMedianCagrGiveUpPctPoints: 0.5,
    annualizedTurnoverLimitPct: 200,
  });
  assert.equal(decisions[0]?.earningsEnhanced.pass, true);
  assert.equal(decisions[1]?.earningsEnhanced.pass, false);
});

test('risk control fails closed when turnover ceiling was not pre-registered', () => {
  const decision = decideOverlays(evaluationRows(), {
    minimumEvaluationBeatRatePct: 60,
    minimumMedianExcessTotalReturnPctPoints: 0,
    minimumMedianMaxDrawdownImprovementPctPoints: 2,
    maximumMedianCagrGiveUpPctPoints: 0.5,
    annualizedTurnoverLimitPct: null,
  })[0]!;
  assert.equal(decision.riskControlled.drawdownPass, true);
  assert.equal(decision.riskControlled.cagrGiveUpPass, true);
  assert.equal(decision.riskControlled.turnoverCapPass, null);
  assert.equal(decision.riskControlled.pass, false);
});

test('risk control can pass only with a numeric ceiling and all numeric tests', () => {
  const decision = decideOverlays(evaluationRows(), {
    minimumEvaluationBeatRatePct: 60,
    minimumMedianExcessTotalReturnPctPoints: 0,
    minimumMedianMaxDrawdownImprovementPctPoints: 2,
    maximumMedianCagrGiveUpPctPoints: 0.5,
    annualizedTurnoverLimitPct: 200,
  })[0]!;
  assert.equal(decision.riskControlled.pass, true);
});

test('CSV writer quotes commas and double quotes', () => {
  assert.equal(recordsToCsv([{ a: 'x,y', b: 'a"b' }]), 'a,b\n"x,y","a""b"\n');
});

test('market phase labels are mechanical return buckets', () => {
  assert.equal(phaseReturnLabel(10), 'rising');
  assert.equal(phaseReturnLabel(-10), 'falling');
  assert.equal(phaseReturnLabel(0), 'rangebound');
});

let passed = 0;
for (const item of tests) {
  try {
    item.run();
    passed += 1;
    process.stdout.write(`PASS ${item.name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${item.name}\n${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  }
}
process.stdout.write(`\n== ${passed} passed, ${tests.length - passed} failed ==\n`);
