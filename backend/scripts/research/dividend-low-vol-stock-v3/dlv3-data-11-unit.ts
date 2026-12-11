#!/usr/bin/env node
import assert from 'node:assert/strict';

import { allocate } from '../../../src/research/dividend-low-vol-stock-v3/selection/allocator.js';
import { assertStage11Parameters, stage11ParameterIdentity } from '../../../src/research/dividend-low-vol-stock-v3/training/contracts.js';
import { buildBroadSearchDenominator } from '../../../src/research/dividend-low-vol-stock-v3/training/search-space.js';

const candidates = Array.from({ length: 12 }, (_, index) => ({
  symbol: String(600000 + index), rank: index + 1, score: 100 - index,
  industryCode: index < 5 ? 'BANK' : `I${index}`, industry: null,
}));

const historical = allocate(candidates);
assert.equal(historical.rows.filter((row) => row.selected).length, 12);
assert.equal(historical.rows.find((row) => row.symbol === '600004')?.selected, true);

const research = allocate(candidates, {
  maxSelectedCount: 10,
  perNameTargetWeight: 0.08,
  maxIndustryTargetWeight: 0.24,
  cashWeightTolerence: 1e-9,
});
assert.equal(research.selectedCount, 10);
assert.ok(Math.abs(research.selectedTargetWeightSum - 0.8) <= 1e-9);
assert.equal(research.rows.filter((row) => row.industryCode === 'BANK' && row.selected).length, 3);
assert.throws(() => allocate(candidates, {
  maxSelectedCount: 30, perNameTargetWeight: 0.1, maxIndustryTargetWeight: 0.4, cashWeightTolerence: 1e-9,
}), /ALLOCATOR_POLICY_INVALID/u);

const valid = {
  arm: 'R2' as const,
  ttmDividendYieldPct: 2.5,
  average3yDividendYieldPct: 2,
  perNameTargetWeight: 0.08,
  maxSelectedCount: 12,
  maxIndustryTargetWeight: 0.32,
  coreWeight: 0.65,
  satelliteBuyThreshold: 0.1,
  satelliteSellThreshold: 0.65,
};
assert.doesNotThrow(() => assertStage11Parameters(valid));
assert.equal(stage11ParameterIdentity(valid), stage11ParameterIdentity({ ...valid }));
assert.throws(() => assertStage11Parameters({ ...valid, satelliteBuyThreshold: 0.7 }), /STAGE11_PARAMETER_OUT_OF_RANGE/u);
assert.throws(() => assertStage11Parameters({ ...valid, arm: 'R0', coreWeight: 0.65 }), /STAGE11_PARAMETER_NOT_APPLICABLE/u);

const broad = buildBroadSearchDenominator();
assert.equal(broad.length, 2048);
assert.equal(new Set(broad.map((trial) => trial.identity)).size, broad.length);
assert.deepEqual(broad, buildBroadSearchDenominator());
for (const trial of broad) assert.doesNotThrow(() => assertStage11Parameters(trial.parameters));

process.stdout.write(`${JSON.stringify({ status: 'pass', tests: 14, broadTrials: broad.length })}\n`);
