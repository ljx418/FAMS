// Read only the pinned empty-root run. Never import a product or execute a probe.
import assert from 'node:assert/strict'
import test from 'node:test'
import { detachedReceipt } from './candidate-review.mjs'
import { checkAssembly, contract60 } from './candidate60.mjs'

const work = process.env.FAMS_R6_WORK
assert(work?.startsWith('/'), 'set FAMS_R6_WORK to the private input root')
const original = detachedReceipt(work + '/e48/plan-a-integration')
const manifest = JSON.parse(contract60())

function verify(lines) {
  assert.deepEqual(lines.filter(s => s.startsWith('E48_')).map(s => s.split(' ')[0]), [
    'E48_DEPENDENCIES', 'E48_BUILT', 'E48_BUILT', 'E48_CHANGED_FILES', 'E48_READBACK_EMIT',
    'E48_ASSIGNMENT_BUILD', 'E48_SOURCE_SLOT', 'E48_SOURCE_SLOT', 'E48_SOURCE_SLOT',
    'E48_CANDIDATE_INSTALLED', 'E48_DETACHED_BUILD_OK',
  ])
  assert(lines.includes('E48_DEPENDENCIES 14 58546'))
  const [stream, ...audits] = lines.filter(s => s.startsWith('{"phase":')).map(s => JSON.parse(s))
  assert.deepEqual([stream.phase, stream.ok, stream.links.length], ['stream-check',true,3])
  assert.deepEqual(audits, Array(2).fill({ phase:'audit', ok:true, links:5, escaping:0 }))
  const { list, one } = checkAssembly(lines, manifest)
  assert.deepEqual(list('E48_BUILT').map(x => [x.side, x.strictErrors, x.matched]),
    [['frontend',0,62], ['backend',0,2046]])
  const assignment = one('E48_ASSIGNMENT_BUILD')
  assert.deepEqual([assignment.roots, assignment.diskUntouched, assignment.route.diskUntouched], [405,true,true])
  assert.deepEqual(one('E48_CHANGED_FILES'), manifest.changes.slice(0,5).map(c => c.name).sort())
  assert.deepEqual(one('E48_READBACK_EMIT').added, manifest.changes.slice(5))
  assert.equal(lines.at(-8), 'E48_DETACHED_BUILD_OK')
  assert.match(lines.at(-7), /^C_UNIT_MEMORY_PEAK_BYTES=[1-9]\d*$/)
  assert(Number(lines.at(-7).split('=')[1]) < 4 * 1024 ** 3)
  assert.equal(lines.at(-6), 'Finished with result: success')
  assert.equal(lines.at(-5), 'Main processes terminated with: code=exited/status=0')
  assert.equal(lines.at(-1), 'Memory swap peak: 0B')
}

test('C60 was assembled from sealed volumes with the exact N/C/R slots', () => verify(original))

test('wrong slot, unexpected build, missing evidence and probes are not accepted', () => {
  verify(original)
  for (const [from, to] of [
    [manifest.slots.R.hash, manifest.slots.N.hash],
    [manifest.contract.rows.sha256, manifest.slots.C.hash],
    [manifest.changes[2].after.sha256, manifest.changes[2].before.sha256],
    ['"matched":2046', '"matched":2045'],
    ['"unchanged":1689', '"unchanged":1688'],
    ['E48_DEPENDENCIES 14 58546', ''],
    ['Memory swap peak: 0B', 'Memory swap peak: 1M'],
  ]) {
    const changed = original.map(line => line.replace(from, to))
    assert.notDeepEqual(changed, original)
    assert.throws(() => verify(changed), assert.AssertionError)
  }
  assert.throws(() => verify(['E48_PROBE_BEGIN 359', ...original]), assert.AssertionError)
  assert.throws(() => verify(original.slice(0,-1)), assert.AssertionError)
})
