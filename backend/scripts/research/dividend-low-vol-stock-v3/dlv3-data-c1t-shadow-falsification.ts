#!/usr/bin/env node
import assert from 'node:assert/strict';
import { buildC1TReviewPlan } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';

const history = Array.from({ length: 220 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), close: 100 + i * 0.1 }));
const control = () => ({ decisionAt: '2026-11-02', releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY, marketCloseComplete: true, b1History: history, positions: [{ symbol: '600000', weight: .01, reconciled: true }], candidates: [{ symbol: '600000', industryCode: 'BANK', score: 1, proposedWeight: .05 }] });
const controlHash = buildC1TReviewPlan(control()).planHash;
const cases: Array<[string, RegExp, () => Parameters<typeof buildC1TReviewPlan>[0]]> = [
  ['F-C1T-01-lookahead', /C1T_TECHNICAL_LOOKAHEAD/u, () => ({ ...control(), b1History: [...history, { date: '2026-11-02', close: 130 }] })],
  ['F-C1T-02-unreconciled', /C1T_RECONCILIATION/u, () => ({ ...control(), positions: [{ symbol: '600000', weight: .01, reconciled: false }] })],
  ['F-C1T-03-duplicate', /C1T_DUPLICATE_CANDIDATE/u, () => ({ ...control(), candidates: [control().candidates[0]!, control().candidates[0]!] })],
  ['F-C1T-04-half-day', /C1T_MARKET_CLOSE_INCOMPLETE/u, () => ({ ...control(), marketCloseComplete: false })],
  ['F-C1T-05-release-drift', /C1T_IDENTITY_DRIFT/u, () => ({ ...control(), releaseIdentity: '0'.repeat(64) })],
];
let passed = 0;
for (const [id, guard, fault] of cases) {
  assert.equal(buildC1TReviewPlan(control()).planHash, controlHash);
  assert.throws(() => buildC1TReviewPlan(fault()), guard);
  assert.equal(buildC1TReviewPlan(control()).planHash, controlHash);
  passed += 1;
  process.stdout.write(`PASS ${id}\n`);
}
process.stdout.write(`${JSON.stringify({ passed, failed: 0, skipped: 0, controlFaultRecovery: true })}\n`);
