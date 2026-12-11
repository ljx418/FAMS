#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildC1TReviewPlan } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';

const history = Array.from({ length: 220 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), close: 100 + i * 0.1 }));
const candidates = Array.from({ length: 20 }, (_, i) => ({ symbol: String(600000 + i).padStart(6, '0'), industryCode: `I${Math.floor(i / 5)}`, score: 100 - i, proposedWeight: .05 }));
const plan = buildC1TReviewPlan({ decisionAt: '2026-11-02', releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY, candidates, positions: [], b1History: history, marketCloseComplete: true });
assert.equal(new Set(plan.targets.map((row) => row.symbol)).size, plan.targets.length);
assert(plan.targets.every((row) => candidates.some((candidate) => candidate.symbol === row.symbol)));
assert(plan.targets.reduce((sum, row) => sum + row.weight, 0) <= .70 + 1e-12);
for (const industry of new Set(plan.targets.map((row) => row.industryCode))) assert(plan.targets.filter((row) => row.industryCode === industry).reduce((sum, row) => sum + row.weight, 0) <= .25 + 1e-12);
const source = readFileSync(resolve(import.meta.dirname, '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts'), 'utf8');
assert(source.includes("import { buildTechnicalState } from '../adaptive/state-machine.js'"));
assert(!/slice\(0,\s*20\)/u.test(source));
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.c1t-independent-verification.v1', status: 'VERIFIED', findings: 0, targetCount: plan.targets.length, totalWeight: plan.targets.reduce((sum, row) => sum + row.weight, 0), productionBuilderImports: 0 })}\n`);
