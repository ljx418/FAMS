// Pure in-memory cases for the assignment build helpers. No project, database or product run.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as build from './assignment-build.mjs'
import { patchSource, onlyArgumentChanged, OLD_CALL, NEW_CALL } from './assignment-build.mjs'

const SPREAD = '{ ...this.sources, currentAccount: projection }'
const DOWNLEVEL = 'Object.assign({}, this.sources, { currentAccount: projection })'
const call = arg => 'evaluatePlanning(' + OLD_CALL.replace('this.sources', arg) + ')'
const before = [
  'const a = ' + call('this.sources'),
  'const untouched = 1',
  'const b = ' + call('this.sources'),
  'const tail = { nested: { deep: [1, 2] }, note: "保持" }',
].join('\n')
const withArg = arg => before.split(call('this.sources')).join(call(arg))

test('patchSource rewrites exactly the two call sites', () => {
  const out = patchSource(before)
  assert.equal(out, before.split(OLD_CALL).join(NEW_CALL))
  assert.equal(out.split(NEW_CALL).length, 3)
  assert.equal(out.split(OLD_CALL).length, 1)
  assert.equal(out.includes('const untouched = 1'), true)
  assert.equal(out.includes('保持'), true)
})

test('patchSource refuses any other site count', () => {
  assert.throws(() => patchSource('no call here'))
  assert.throws(() => patchSource(call('this.sources')))
  assert.throws(() => patchSource([call('this.sources'), call('this.sources'), call('this.sources')].join('\n')))
  assert.throws(() => patchSource(patchSource(before)))
  assert.throws(() => patchSource(null))
})

test('patchSource preserves every byte outside the two sites', () => {
  const crlf = 'const a = ' + call('this.sources') + '\r\nconst b = ' + call('this.sources') + '\r\n// 尾部\r\n'
  const out = patchSource(crlf)
  assert.equal(out.split('\r\n').length, 4)
  assert.equal(out.endsWith('// 尾部\r\n'), true)
})

test('onlyArgumentChanged accepts the two-site argument change', () => {
  assert.equal(onlyArgumentChanged(before, withArg(SPREAD)), SPREAD)
  assert.throws(() => onlyArgumentChanged(before, withArg(DOWNLEVEL)))
})

test('onlyArgumentChanged refuses anything but the two arguments', () => {
  assert.throws(() => onlyArgumentChanged(before, withArg(SPREAD).replace('const untouched = 1', 'const untouched = 2')))
  assert.throws(() => onlyArgumentChanged(before, before.replace(call('this.sources'), call(SPREAD))))
  assert.throws(() => onlyArgumentChanged(before, withArg('{ ...this.sources }')))
  assert.throws(() => onlyArgumentChanged(before, withArg('{ currentAccount: projection }')))
  assert.throws(() => onlyArgumentChanged(before, before))
})

test('reject additional fields or a second account override in both arguments', () => {
  for (const arg of ['{ ...this.sources, currentAccount: projection, normalMode: false }',
    '{ ...this.sources, currentAccount: projection, currentAccount: other }']) {
    assert.throws(() => onlyArgumentChanged(before, withArg(arg)))
  }
})

test('importing the build module runs nothing', () => {
  assert.deepEqual(Object.keys(build).sort(), ['AFTER', 'BEFORE', 'NEW_CALL', 'OLD_CALL', 'TARGET', 'onlyArgumentChanged', 'patchSource'])
  assert.equal(typeof build.main, 'undefined')
})
