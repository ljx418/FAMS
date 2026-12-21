import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sha } from '../integration/plan.mjs'
import { bindRows, ordinaryRun } from './handoff.mjs'

const status = 'D47E_ISOLATION_VERIFIED base=/test candidate=1 rollback=0 decision=0 source=0 lifecycle=0 compile=none variant=none'
const regular = status + '\nD47E_LAYERS {}'
test('default variant label is not enough to exclude an applied overlay', () => {
  ordinaryRun(regular, 'B1')
  for (const marker of ['D47E_PATCH_VERIFIED variant-src-original count=1',
    'D47E_PATCH_APPLIED variant-none count=4 scope=dist', 'D47E_PATCH_VERIFIED variant-control count=4'])
    assert.throws(() => ordinaryRun(regular + '\n' + marker, 'NC'), assert.AssertionError)
})

test('source and installed profiles cannot stand in for each other', () => {
  const source = status.replace('source=0', 'source=1')
  ordinaryRun(source, 'source')
  for (const data of [regular, source + '\nD47E_LAYERS {}', source + '\n' + source])
    assert.throws(() => ordinaryRun(data, 'source'), assert.AssertionError)
  assert.throws(() => ordinaryRun(source, 'CN'), assert.AssertionError)
})

const rows = Array.from({ length: 108 }, (_, i) => ({ num: String(i + 1).padStart(3, '0'),
  test: 'sample-' + i, cls: 'primary', expected: 1, pass: 1, tests: 1, exit: 0, ok: true, raw: sha(String(i)) }))
const hashes = rows.map(r => r.raw)
const expected = { receiptIndex: sha(hashes.join('\n') + '\n'), case060: hashes[59] }

test('bind every result including research heartbeat in the original order', () => {
  assert.equal(bindRows(rows, hashes, expected)['060'].raw, expected.case060)
  for (const changes of [{ num: '100' }, { raw: hashes[4] }, { ok: false }, { exit: 1 }, { pass: 0 }, { expected: 2 }]) {
    const copy = rows.with(59, { ...rows[59], ...changes })
    assert.throws(() => bindRows(copy, hashes, expected), assert.AssertionError)
  }
  assert.throws(() => bindRows(rows.slice(1), hashes, expected), assert.AssertionError)
  assert.throws(() => bindRows(rows, hashes, { ...expected, case060: hashes[99] }), assert.AssertionError)
  assert.throws(() => bindRows(rows, hashes, { ...expected, receiptIndex: sha('other') }), assert.AssertionError)
})
