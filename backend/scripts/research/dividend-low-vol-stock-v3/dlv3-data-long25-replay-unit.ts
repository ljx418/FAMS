import assert from 'node:assert/strict';

import { evaluateDividendBreakers } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/breakers.js';
import { simulateOverlay, type SimulationInput } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';

const input: SimulationInput = {
  calendar: ['2020-01-02', '2020-01-03', '2020-01-06'],
  closes: new Map([['600000', new Map([['2020-01-02', 10], ['2020-01-03', 10.1], ['2020-01-06', 10.2]])]]),
  b1Close: new Map(),
  targets: [{ date: '2020-01-02', allocations: [{ symbol: '600000', industryCode: 'BANK', weight: .03, score: 1 }] }],
  actions: [],
  verifiedTradeState: new Map([['600000|2020-01-03', true]]),
};
const simulation = simulateOverlay(input, 'T3', { costBps: 5, delayDays: 1, dividendHaircut: 0, dividendDelayDays: 0 });
assert.equal(simulation.records.length, 3);
assert.equal(simulation.records[0]!.equityExposure, 0);
assert.ok(simulation.records[1]!.equityExposure > 0);
assert.throws(() => simulateOverlay({ ...input, verifiedTradeState: new Map([['600000|2020-01-02', true]]) }, 'T3', { costBps: 5, delayDays: 1, dividendHaircut: 0, dividendDelayDays: 0 }), /STAGE13_UNKNOWN_TRADE_STATE:600000:2020-01-03/u);

const breakerInput = {
  targets: [{ date: '2020-01-03', allocations: [{ symbol: '600000', industryCode: 'BANK', weight: .03, score: 1 }] }],
  decisionDates: ['2020-01-02'], cashflows: [], profits: [], dividends: [],
  classifications: [{ decisionAt: '2020-01-02', symbol: '600000', evaluations: [{ identity: { fieldId: 'E13' }, year: null, inputFactRefs: [], availableAtMax: null, value: null, unit: 'ratio_fraction', reasonCode: 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' }] }],
};
assert.throws(() => evaluateDividendBreakers(breakerInput), /STAGE14_BREAKER_COVERAGE_BELOW_THRESHOLD/u);
const descriptive = evaluateDividendBreakers({ ...breakerInput, enforceAggregateCoverage: false });
assert.equal(descriptive.targets[0]!.allocations.length, 0);
assert.equal(descriptive.missingFailClosedCount, 1);

process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-long25-replay-unit.v1', passed: 7, failed: 0, skipped: 0 })}\n`);
