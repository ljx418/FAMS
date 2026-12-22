import assert from 'node:assert/strict'
import test from 'node:test'
import { checkInstalled, contract60, contract84 } from './candidate60.mjs'
import { installedReceipt, installed84Receipt } from './candidate-review.mjs'
import { verify86 } from './installed84-receipt.mjs'
import { verifyAllocation } from './stage-tools.mjs'

test('directory growth cannot hide an oversized child or unrelated writes', () => {
  const prior = { before: 140208, after: 140336, size: 120, child: 120, parentGrowth: 8 }
  verifyAllocation(prior)
  verifyAllocation({ ...prior, after: 140328, parentGrowth: 0 })
  for (const delta of [{ after: 140340 }, { child: 124, parentGrowth: 4 },
    { after: 140340, parentGrowth: 12 }, { after: 140324, parentGrowth: -4 }])
    assert.throws(() => verifyAllocation({ ...prior, ...delta }), assert.AssertionError)
})

const work = process.env.FAMS_R6_WORK
assert(work?.startsWith('/'))
const lines = installedReceipt(work + '/e48/plan-a-integration')
test('C60 remains an 11-test failed performance gate and is never a C84 installation', () => {
  const c60 = JSON.parse(contract60())
  const old = checkInstalled(lines, c60)
  assert.equal(old.tests, 11)
  assert.equal(old.performanceBlocked, true)
  assert.throws(() => checkInstalled(lines, JSON.parse(contract84())))
  for (const prefix of ['E48_PROBE_READY ', 'ok 3 - ', 'C_UNIT_MEMORY_PEAK_BYTES='])
    assert.throws(() => checkInstalled(lines.filter(l => !l.startsWith(prefix)), c60))
})

const fresh = installed84Receipt(work + '/e48/plan-a-integration')
test('C84 installation, old 11 tests, separate 873 and blocked v3 are inseparable', () => {
  const { tests, diagnostics, diagnostic, performanceBlocked, readings } = verify86(fresh)
  assert.deepEqual([tests, diagnostics, diagnostic.samples, diagnostic.windows], [11,1,360,12])
  assert.equal(performanceBlocked, true)
  assert.deepEqual(readings.filter(r => r.relativeGate === 'BLOCK').map(r => r.path),
    ['/alipay-comparison/runs/v3'])
  for (const marker of ['E48_DETACHED_BUILD_OK', 'E48_C84_TOOLS', '"probe":"engine"',
    '"probe":"sched873"', '"gate":"873 ', 'ok 4 - 873 ', 'E48_PROBE_VERIFY ']) {
    const remaining = fresh.filter(l => !l.includes(marker))
    assert.equal(remaining.length, fresh.length - 1)
    assert.throws(() => verify86(remaining))
  }
  assert.throws(() => verify86(fresh.map(l => l.replace('"relativeGate":"BLOCK"', '"relativeGate":"WITHIN"'))))
})
