// Mutate only in memory. Do not ask the launcher to rerun a consumed build.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkBuild, checkWeb, imageAudit, imageLog } from './image-audit.mjs'

assert.equal(process.argv.length, 3)
const work = process.argv[2]
const expected = JSON.parse(readFileSync(new URL('k11-image.json', import.meta.url)))
const { files, report } = await imageAudit(work)
const { raw, status } = imageLog(work)
const rows = JSON.parse(readFileSync(work + '/e48/plan-a-integration/k11-run-01/rows.json'))

test('source, build, installation and review agree', () => assert.deepEqual(report, expected))
for (const [needle, replacement] of [
  ['D47E_CANDIDATE_MOUNTED', 'D47E_CANDIDATE_MOUNTED\nD47E_CANDIDATE_MOUNTED'],
  ['E48_G6_LEDGER_INSTALLED ', 'E48_G6_LEDGER_INSTALLED 0'],
  ['g5-src count=7\n', 'g5-src count=6\n'],
  ['g5-dist count=27\n', 'g5-dist count=28\n'],
  ['"candidate":1', '"candidate":0'], ['"rollback":0', '"rollback":1'],
  ['"read":430', '"read":429'], ['"phaseReferences":10', '"phaseReferences":9'],
  ['"files":1704', '"files":1703'], ['"installedMatches":2046', '"installedMatches":0'],
  [expected.inputs.sourceDigest, 'invalid'], [expected.inputs.groups.research.sha256, 'invalid'],
  ['"oom_kill":0', '"oom_kill":1'], ['"swapPeakBytes":0', '"swapPeakBytes":1'],
  ['Memory swap peak: 0B', 'Memory swap peak: 4K'], ['Finished with result: success', 'timeout'],
]) test('reject ' + needle.slice(0, 24), () => {
  const changed = raw.replace(needle, replacement)
  assert.notEqual(changed, raw)
  assert.throws(() => checkBuild(changed, status, report.inputs), assert.AssertionError)
})

test('nonzero exit status', () =>
  assert.throws(() => checkBuild(raw, status.replace('Status=0', 'Status=1'), report.inputs), assert.AssertionError))
test('frontend template replaced', () =>
  assert.throws(() => checkWeb({ ...files, 'ui6/templates/index.html': { sha256: 'old' } }, rows), assert.AssertionError))
test('missing frontend output', () =>
  assert.throws(() => checkWeb(files, rows.filter(r => r.path !== 'frontend/dist/index.html')), assert.AssertionError))
