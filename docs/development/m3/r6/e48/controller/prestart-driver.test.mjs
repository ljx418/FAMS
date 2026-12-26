import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { prestartDriver } from './prestart-driver.mjs'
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
