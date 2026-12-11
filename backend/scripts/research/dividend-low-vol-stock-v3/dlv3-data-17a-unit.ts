#!/usr/bin/env node
import assert from 'node:assert/strict';

import {
  assertStage17aDate,
  Stage17aError,
  STAGE17A_INPUT_IDENTITIES,
  STAGE17A_WINDOW,
} from '../../../src/research/dividend-low-vol-stock-v3/qualification/contracts.js';
import { selectX2q, type X2RankedCandidate } from '../../../src/research/dividend-low-vol-stock-v3/qualification/x2q.js';

let passed = 0;
const test = (name: string, body: () => void): void => {
  body();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
};
const rejects = (code: string, body: () => void): void => {
  assert.throws(body, (error: unknown) => error instanceof Stage17aError && error.code === code);
};
const names = (industries: number, perIndustry: number): X2RankedCandidate[] => {
  const rows: X2RankedCandidate[] = [];
  for (let industry = 0; industry < industries; industry += 1) {
    for (let rank = 0; rank < perIndustry; rank += 1) {
      rows.push({
        symbol: String(100000 + industry * 100 + rank).padStart(6, '0'),
        industryCode: `I${String(industry).padStart(2, '0')}`,
        score: 100 - industry - rank / 100,
      });
    }
  }
  return rows;
};

test('frozen identities and window', () => {
  assert.equal(STAGE17A_WINDOW.from, '2010-01-01');
  assert.equal(STAGE17A_WINDOW.to, '2017-12-31');
  assert.equal(STAGE17A_INPUT_IDENTITIES.x2TargetSha256.length, 64);
});

test('date boundary accepts exact window', () => {
  assert.doesNotThrow(() => assertStage17aDate('2010-01-01'));
  assert.doesNotThrow(() => assertStage17aDate('2017-12-31'));
});

test('date boundary rejects outside and exposed holdout', () => {
  rejects('STAGE17A_WINDOW_VIOLATION', () => assertStage17aDate('2018-01-01'));
  rejects('STAGE17A_HOLDOUT_READ_FORBIDDEN', () => assertStage17aDate('2025-10-01'));
});

test('largest feasible identity count wins', () => {
  const result = selectX2q(names(5, 4));
  assert.equal(result.state, 'INVESTED');
  assert.equal(result.selected.length, 20);
  assert.equal(result.K, 5);
  assert.equal(result.k, 4);
  assert.equal(result.equityWeight, 0.6);
  assert.equal(result.cashWeight, 0.4);
  assert.equal(result.industryShareOfEquity, 0.2);
});

test('four industries at five names meets exact 25 percent cap', () => {
  const result = selectX2q(names(4, 5));
  assert.equal(result.selected.length, 20);
  assert.equal(result.K, 4);
  assert.equal(result.k, 5);
  assert.equal(result.industryShareOfEquity, 0.25);
});

test('insufficient diversification remains cash', () => {
  const result = selectX2q(names(3, 10));
  assert.deepEqual(result, {
    state: 'DIVERSIFICATION_INSUFFICIENT', K: null, k: null, selected: [],
    equityWeight: 0, cashWeight: 1, industryShareOfEquity: null,
  });
});

test('input ordering cannot change selection', () => {
  const input = names(6, 4);
  const forward = selectX2q(input);
  const reversed = selectX2q([...input].reverse());
  assert.deepEqual(reversed, forward);
});

test('industry tie breaks by industry code', () => {
  const input = names(5, 4).map((row) => ({ ...row, score: Number(row.symbol.slice(-2)) }));
  const result = selectX2q(input);
  assert.equal(result.K, 5);
  assert.equal(result.selected[0]?.industryCode, 'I00');
});

test('duplicate symbol fails closed', () => {
  const input = names(4, 3);
  rejects('STAGE17A_DUPLICATE_CANDIDATE', () => selectX2q([...input, input[0]!]));
});

test('invalid factor identity fails closed', () => {
  rejects('STAGE17A_INVALID_CANDIDATE', () => selectX2q([{ symbol: '600000', industryCode: '', score: 1 }]));
  rejects('STAGE17A_INVALID_CANDIDATE', () => selectX2q([{ symbol: '600000', industryCode: 'I', score: Number.NaN }]));
});

process.stdout.write(`${JSON.stringify({ status: 'PASS', passed, failed: 0, skipped: 0 })}\n`);

