import assert from 'node:assert/strict'
import test from 'node:test'
import { directHistoryTiming, reviewB3 } from './history-b3.mjs'

const row = (path, nMs, cMs) => ({
  path, hotReadsPerTree: 90, batches: Array.from({ length: 3 }, () => [nMs,cMs]),
  nMs, cMs, ratio: cMs / nMs, relativeGate: cMs <= 1.2 * nMs ? 'WITHIN' : 'BLOCK',
})
const matrix = (n,c) => [
  row('/runs/classic', 1, 1), row('/alipay-comparison/runs/v3', n, c),
  row('/alipay-comparison/runs/v4', 1, 1),
]
const score = rows => directHistoryTiming(Buffer.from(rows.map(r => '# ' + JSON.stringify(r)).join('\n')))

test('both ceilings apply to the direct v3 exception; the original rule is preserved', () => {
  for (const [n,c,verdict] of [
    [0.75,1.5,'WITHIN_B3'], [0.75,1.500001,'BLOCK'], [1.25,2,'WITHIN_B3'],
    [1.25,2.000001,'BLOCK'], [2,2.4,'WITHIN'], [2,2.400001,'BLOCK'],
    [0.85,1.01,'WITHIN'], [0.85,1.51,'WITHIN_B3'],
  ]) {
    const result = score(matrix(n,c))
    assert.equal(result.originalWithin, verdict === 'WITHIN')
    assert.equal(result.within, verdict !== 'BLOCK')
    assert.equal(result.readings[1].verdict, verdict)
  }
})

test('a slow subwindow, classic or v4 cannot hide behind the exception', () => {
  for (const index of [0,1,2]) {
    const rows = matrix(0.85,1.51)
    rows[1].batches[index] = [0.7,1.5]
    assert.equal(score(rows).within, false)
    rows[1].batches[index] = [1.2,2.1]
    assert.equal(score(rows).within, false)
  }
  for (const index of [0,2]) {
    const rows = matrix(0.85,1.51)
    rows[index] = row(rows[index].path,0.85,1.51)
    assert.equal(score(rows).within, false)
  }
})

test('no exceptions on missing, forged or misrouted timing data', () => {
  for (const patch of [{path:'/wrong'}, {ratio:1}, {relativeGate:'WITHIN'}, {batches:[]},
    {hotReadsPerTree:89}, {nMs:0}, {cMs:null}]) {
    const rows = matrix(0.85,1.51)
    Object.assign(rows[1],patch)
    assert.throws(() => score(rows))
  }
  assert.throws(() => score(matrix(0.85,1.51).slice(1)))
})

if (process.env.FAMS_R6_WORK) test('pinned C84: old failure retained, scoped exception, no release', () => {
  const r = reviewB3(process.env.FAMS_R6_WORK)
  assert.equal(r.originalWithin, false)
  assert.equal(r.within, true)
  assert.deepEqual(r.readings.map(row => row.verdict), ['WITHIN','WITHIN_B3','WITHIN'])
  assert.equal(r.releaseAccepted, false)
  assert.deepEqual(r.oneClickRefused, ['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED','strict_llm_unavailable'])
})
