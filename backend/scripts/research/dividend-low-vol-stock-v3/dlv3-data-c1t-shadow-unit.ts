#!/usr/bin/env node
import assert from 'node:assert/strict';
import { buildC1TReviewPlan, assertC1TPlanBounds } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';
import { IsolatedForwardShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/store.js';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const history = Array.from({ length: 220 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), close: 100 + i * 0.1 }));
const input = () => ({ decisionAt: '2026-11-02', releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY, marketCloseComplete: true, b1History: history, positions: [{ symbol: '600000', weight: 0.01, reconciled: true }], candidates: [
  { symbol: '600036', industryCode: 'BANK', score: 90, proposedWeight: 0.08 },
  { symbol: '600000', industryCode: 'BANK', score: 80, proposedWeight: 0.08 },
  { symbol: '000333', industryCode: 'APPLIANCE', score: 70, proposedWeight: 0.08 },
] });
let passed = 0;
const check = (name: string, fn: () => void): void => { fn(); passed += 1; process.stdout.write(`PASS ${name}\n`); };
check('C1T-01-bounds', () => { const p = buildC1TReviewPlan(input()); assertC1TPlanBounds(p); assert(p.targets.every((row) => row.weight <= 0.05)); });
check('C1T-02-review-only', () => { const p = buildC1TReviewPlan(input()); assert.deepEqual([p.canCreateOrder, p.brokerWriteAllowed, p.capitalAuthority, p.productionDatabaseAllowed], [false, false, false, false]); });
check('C1T-03-deterministic-reordering', () => { const a = buildC1TReviewPlan(input()); const b = buildC1TReviewPlan({ ...input(), candidates: [...input().candidates].reverse(), positions: [...input().positions].reverse() }); assert.equal(a.planHash, b.planHash); });
check('C1T-04-empty-cash', () => { const p = buildC1TReviewPlan({ ...input(), candidates: [], positions: [] }); assert.equal(p.reason, 'NO_ELIGIBLE_CANDIDATE'); assert.equal(p.cashWeight, 1); });
check('C1T-05-no-lookahead', () => assert.throws(() => buildC1TReviewPlan({ ...input(), b1History: [...history, { date: '2026-11-02', close: 100 }] }), /C1T_TECHNICAL_LOOKAHEAD/u));
check('C1T-06-reconciliation', () => assert.throws(() => buildC1TReviewPlan({ ...input(), positions: [{ symbol: '600000', weight: .01, reconciled: false }] }), /C1T_RECONCILIATION/u));
check('C1T-07-close-complete', () => assert.throws(() => buildC1TReviewPlan({ ...input(), marketCloseComplete: false }), /C1T_MARKET_CLOSE_INCOMPLETE/u));
check('C1T-08-identity-required', () => assert.throws(() => buildC1TReviewPlan({ ...input(), selectorIdentity: '' }), /C1T_IDENTITY_MISSING/u));
check('C1T-09-duplicate-candidate', () => assert.throws(() => buildC1TReviewPlan({ ...input(), candidates: [input().candidates[0]!, input().candidates[0]!] }), /C1T_DUPLICATE_CANDIDATE/u));
check('C1T-10-green-never-scales-up', () => { const p = buildC1TReviewPlan(input()); assert(p.technicalMultiplier <= 1); assert(p.targets.every((row) => row.weight <= .05)); });
check('C1T-11-persistent-state-history', () => { const p = buildC1TReviewPlan(input()); assert.equal(p.technicalState, 'GREEN'); assert.equal(p.technicalMultiplier, 1); });
check('C1T-12-isolated-exclusive-lease', () => { const root = mkdtempSync(resolve(tmpdir(), 'c1t-shadow-')); mkdirSync(resolve(root, 'shadow')); const store = new IsolatedForwardShadowStore(resolve(root, 'shadow/c1t.db'), root); assert(store.acquireLease('c1t', 'A', '2026-11-03')); assert(!store.acquireLease('c1t', 'B', '2026-11-03')); store.releaseLease('c1t', 'A'); store.close(); rmSync(root, { recursive: true, force: true }); });
check('C1T-13-scale-after-base-allocation', () => { const candidates = Array.from({ length: 20 }, (_, i) => ({ symbol: String(600000 + i), industryCode: `I${Math.floor(i / 5)}`, score: 100 - i, proposedWeight: .05 })); const green = buildC1TReviewPlan({ ...input(), candidates, positions: [] }); const red = buildC1TReviewPlan({ ...input(), candidates, positions: [], b1History: [] }); assert.equal(green.targets.length, 14); assert.equal(red.targets.length, green.targets.length); assert(Math.abs(red.targets.reduce((sum, row) => sum + row.weight, 0) - .7 / 3) < 1e-12); });
process.stdout.write(`${JSON.stringify({ passed, failed: 0, skipped: 0 })}\n`);
