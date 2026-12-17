import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyLeg } from './verify-leg.mjs';

const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const change = { path: 'frontend/dist/index.html', before: { sha256: 'a'.repeat(64), bytes: 1 }, after: { sha256: 'b'.repeat(64), bytes: 1 } };
const plan = { from: 'N', to: 'C', changes: [change], reuse: [], retain: ['frontend/dist/assets/x.js'] };
const pins = {
  from: 'N', to: 'C', changes: 1, reuse: 0, retain: 1, digest: sha(plan.changes), fullDigest: sha(plan),
};

test('accepts a plan that matches its pins', () => {
  assert.equal(verifyLeg(plan, pins), true);
});

test('rejects a mutated plan against the old pins', () => {
  const mutated = {
    ...plan, changes: [{ ...change, after: { sha256: 'c'.repeat(64), bytes: 1 } }],
  };
  assert.throws(() => verifyLeg(mutated, pins));
});

test('a retained path substitution fails even when changed bytes are identical', () => {
  assert.throws(() => verifyLeg({...plan, retain:['frontend/dist/assets/y.js']}, pins), /plan digest/);
});

test('unsafe shapes are not admissible even with recomputed digests', () => {
  for (const delta of [
    {reuse:['frontend/dist/assets/X.js']},
    {retain:['backend/dist/assets/x.js']},
    {retain:['frontend/dist/assets/../x.js']},
    {retain:['frontend/dist/assets/NUL.js']},
    {changes:[{...change,path:'scripts/other.mjs'},change]},
    {to:'R'},
    {changes:[]},
    {changes:[change, {...change, path:'backend/dist/b.js'}]},
    {changes:[{...change, before:null}]},
  ]) {
    const p={...plan,...delta};
    assert.throws(() => verifyLeg(p, {...pins, to:p.to, changes:p.changes.length,
      reuse:p.reuse.length, digest:sha(p.changes), fullDigest:sha(p)}));
  }
});
