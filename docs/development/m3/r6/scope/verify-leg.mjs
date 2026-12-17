import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

export function verifyLeg(plan, expected) {
  const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
  const keys = (o, ks, m) => {
    assert.ok(o !== null && typeof o === 'object' && !Array.isArray(o), m);
    assert.ok(JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...ks].sort()), m);
  };
  const image = (v, m) => {
    if (v === null) return;
    keys(v, ['sha256', 'bytes'], m);
    assert.ok(/^[0-9a-f]{64}$/.test(v.sha256), m);
    assert.ok(Number.isSafeInteger(v.bytes) && v.bytes >= 0, m);
  };
  const shaped = (p) => typeof p === 'string'
    && (p === 'scripts/fams-task-recovery-lifecycle.mjs' || /^(backend|frontend)\/dist\//.test(p))
    && p.split('/').every((s) => /^[\w@.-]+$/.test(s) && !s.endsWith('.') &&
      !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(s));
  const isAsset = (p) => p.startsWith('frontend/dist/assets/');
  const HOME = 'frontend/dist/index.html';
  const DIRS = new Set(['N>C', 'C>R', 'R>C']);

  keys(plan, ['from', 'to', 'changes', 'reuse', 'retain'], 'plan keys');
  assert.ok(DIRS.has(plan.from + '>' + plan.to), 'direction');
  assert.ok(expected.from === plan.from && expected.to === plan.to, 'scope');
  for (const k of ['changes', 'reuse', 'retain']) {
    assert.ok(Number.isInteger(expected[k]) && Array.isArray(plan[k]) && plan[k].length === expected[k], 'count ' + k);
  }

  const seen = new Set();
  const claim = (p, m) => {
    assert.ok(shaped(p), m);
    assert.ok(!seen.has(p.toLowerCase()), 'duplicate or case collision: ' + p);
    seen.add(p.toLowerCase());
  };

  let homes = 0;
  for (const c of plan.changes) {
    keys(c, ['path', 'before', 'after'], 'row keys');
    claim(c.path, 'change path');
    if (c.path === HOME) {
      assert.ok(c.before && c.after && c === plan.changes.at(-1), 'index must be replaced last');
      homes++;
    }
    if (isAsset(c.path)) assert.ok(!c.before && c.after, 'only new assets can be written');
    image(c.before, 'before');
    image(c.after, 'after');
    assert.ok(c.before?.sha256 !== c.after?.sha256, 'no-op row: ' + c.path);
  }
  for (const k of ['reuse', 'retain']) {
    for (const p of plan[k]) {
      assert.ok(typeof p === 'string' && isAsset(p), k + ' must be assets: ' + p);
      claim(p, k + ' path');
    }
  }
  assert.ok(homes === 1, 'frontend/dist/index.html must be replaced exactly once');
  assert.ok(expected.digest === sha(plan.changes), 'changes digest');
  assert.ok(expected.fullDigest === sha(plan), 'plan digest');
  return true;
}
