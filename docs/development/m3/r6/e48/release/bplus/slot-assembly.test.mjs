import assert from 'node:assert/strict'
import test from 'node:test'
import { pin } from '../../integration/plan.mjs'
import { assembly, checkRollback, deltaOf, reconstruct } from './slot-assembly.mjs'
import { captureInputFor, capturePhase, captureVerifyVariant } from './candidate-plan.mjs'

const first = { path: 'a', N: pin('n'), C: pin('c'), R: pin('r') }
const base = [first, { path: 'old', N: null, C: pin('old'), R: null }]
const next = [{ ...first, R: pin('rollback') }, { path: 'new', N: null, C: pin('new'), R: null }]
const original = JSON.stringify(base)
const expected = pin(JSON.stringify(next))
const delta = deltaOf(base, next)

test('capture slots reject caller plans and wrong phase bytes before loading any material', async () => {
  const control = { capture: true, get plan() { assert.fail('must not read the external plan') } }
  const accessor = { get capture() { assert.fail('must not invoke a caller-supplied selector') } }
  for (const invalid of [control, accessor, { capture: 1 }, { capture: true, history: true }, { capture: false },
    { capture: 'row', plan: {} }, { capture: 'latest' }]) {
    await assert.rejects(assembly(null, null, null, invalid), /capture must use the pinned plan/)
  }
  await assert.rejects(assembly(null, null, '0'.repeat(64), { capture: true }), /capture input manifest/)
  await assert.rejects(assembly(null, null, captureInputFor(true), { capture: 'row' }), /capture input manifest/)
  await assert.rejects(assembly(null, null, captureInputFor('row'), { capture: true }), /capture input manifest/)
  for (const mode of [true, 'row']) {
    await assert.rejects(assembly(null, null, captureInputFor(mode), { capture: 'channel' }), /capture input manifest/)
    await assert.rejects(assembly(null, null, captureInputFor('channel'), { capture: mode }), /capture input manifest/)
  }
  await assert.rejects(assembly(null, null, captureInputFor('channel'), { capture: 'channel', plan: {} }),
    /capture must use the pinned plan/)
  assert.throws(() => capturePhase(Buffer.from('{}')), /127 input manifest/)
  assert.throws(() => captureVerifyVariant(Buffer.from('unsealed')), /127 verifier/)
})

test('the transition build and 185 must reject each other before accessing the work root', async () => {
  const old = captureInputFor('reanchor')
  const next = captureInputFor('transition')
  assert.notEqual(next, old)
  await assert.rejects(assembly(null, null, old, { capture: 'transition' }), /capture input manifest/)
  await assert.rejects(assembly(null, null, next, { capture: 'reanchor' }), /capture input manifest/)
  assert.throws(() => capturePhase(Buffer.from('{}'), 'transition'), /127 input manifest/)
  assert.throws(() => captureVerifyVariant(Buffer.from('unsealed'), 'transition'), /127 verifier/)
})

test('reconstruct the same sorted rows without writing the source ledger', () => {
  assert.deepEqual(reconstruct(base, { ...delta, replace: [...delta.replace].reverse() }, expected), next)
  assert.equal(JSON.stringify(base), original)
})

test('refuse mutation or deletion of the original N even if the new digest matches', () => {
  for (const changed of [[{ ...first, N: null }], [], [...next, { ...first, path: 'new-N' }]]) {
    assert.throws(() => reconstruct(base, deltaOf(base, changed), pin(JSON.stringify(changed))), /N/)
  }
})

test('reject duplicate paths, conflicting edits and missing inputs', () => {
  const run = (remove, replace) => reconstruct(base, { remove, replace }, expected)
  assert.throws(() => run(['old', 'old'], next))
  assert.throws(() => run(['old'], [...next, next[0]]), /duplicate/)
  assert.throws(() => run(['old'], [...next, base[1]]), /duplicate/)
  assert.throws(() => run(['missing'], next))
  assert.throws(() => reconstruct([...base, first], delta, expected))
  assert.throws(() => run([], next))
})

test('reject drift in the target digest, output size and unchanged rows', () => {
  assert.throws(() => reconstruct(base, delta, { ...expected, sha256: pin('wrong').sha256 }), /assembled ledger/)
  assert.throws(() => reconstruct(base, delta, { ...expected, bytes: expected.bytes + 1 }))
  assert.throws(() => reconstruct(base, { remove: [], replace: [first] }, pin(original)))
})

test('require both the exact rollback preimage and the delivered bytes', () => {
  const item = { content: 'rollback', before: first.R }
  const before = Buffer.from('r')
  assert.deepEqual(checkRollback(before, next[0].R, item), Buffer.from(item.content))
  assert.throws(() => checkRollback(Buffer.from('s'), next[0].R, item), /preimage/)
  assert.throws(() => checkRollback(before, next[0].R, { ...item, content: 'newbuild' }), /output/)
  assert.throws(() => checkRollback(before, { ...next[0].R, bytes: 4 }, item))
})
