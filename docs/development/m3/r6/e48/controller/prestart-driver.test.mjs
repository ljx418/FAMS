import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { prestartBase, prestartDriver } from './prestart-driver.mjs'
const NL = String.fromCharCode(10)
const ANCHOR = 'const databaseMount = mountDatabase()'
const ISO = 'const isolation = verifyIsolation()'
const LAY = 'const scriptDigests = buildLayout()'
const base = [ISO, LAY, ANCHOR, 'export const ready = true'].join(NL)
const check = (src) => execFileSync(process.execPath,
  ['--input-type=module', '--check'], { input: src })
test('inject before anchor and parses', () => {
  const out = prestartDriver(base)
  assert.ok(out.includes('applyPrestartDelta'))
  assert.ok(out.indexOf('applyPrestartDelta') < out.indexOf(ANCHOR))
  check(out)
})
test('drift, no isolation and order rejected', () => {
  assert.throws(() => prestartDriver(base.replace(ANCHOR, 'x')))
  assert.throws(() => prestartDriver([LAY, ANCHOR].join(NL)))
  assert.throws(() => prestartDriver([ISO, ANCHOR, LAY].join(NL)))
  assert.throws(() => prestartDriver(base + NL + ANCHOR))
})
test('second insert rejected', () => {
  assert.throws(() => prestartDriver(prestartDriver(base)))
})
test('both prestart files must be pinned; preserve unrelated receipts for the full set check', () => {
  const call = prestartDriver(base).split(NL).find(row => row.startsWith('applyPrestartDelta('))
  const rows = JSON.parse(call.slice('applyPrestartDelta('.length,-1))
  const pins = Object.fromEntries(rows.map(r => [r.name, r.after]))
  const actual = Object.freeze({ ...pins, other: 'untouched' })
  const old = prestartBase(actual)
  assert.equal(old.other, 'untouched')
  for (const {name,before} of rows) {
    assert.equal(old[name], before)
    for (const bad of [undefined, before, '0'.repeat(64)])
      assert.throws(() => prestartBase({ ...pins, [name]: bad }), /PRESTART_PIN/)
  }
})
