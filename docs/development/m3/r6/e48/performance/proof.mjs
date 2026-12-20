import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { rank, compare, routes } from './statistics.mjs'
import { derive } from './prepare.mjs'

function series(order, tree, hot) {
  const samples = []
  let at = 50
  for (let i = -11; i < 300; i++) {
    for (let j = 0; j < 5; j++) {
      const ms = i < 0 ? 10 : hot
      samples.push([i, (j + i + 11) % 5, at, ms, null])
      at += ms + 1
    }
  }
  return { raw: 'G6', mode: 'installed', order, tree, readyMs: 50, firstValidMs: 60, names: routes, samples }
}
const fixture = (n = 10, c = 12) => ['NC', 'CN'].flatMap(o => [...o].map(t => series(o, t, t === 'C' ? c : n)))

test('nearest rank on descending input', () => {
  for (const [n, want] of [[60, 57], [300, 285], [600, 570]]) {
    const a = Array.from({ length: n }, (_, i) => n - i)
    assert.equal(rank(a, 0.95), want)
    assert.equal(a[0], n)
  }
})
test('all three ratios and 15 summaries at equality', () => {
  const r = compare(fixture())
  assert(r.relativeOK && r.absoluteOK)
  assert.equal(r.summary.length, 15)
  assert.deepEqual(r.summary.map(x => x.n.n), Array(10).fill(300).concat(Array(5).fill(600)))
})
test('do not round before comparing', () => assert.equal(compare(fixture(10, 12.000001)).relativeOK, false))
test('absolute limit independent of ratio', () => {
  const r = compare(fixture(990, 1001))
  assert(r.relativeOK && !r.absoluteOK)
})
test('pooling never masks a failing order', () => {
  const rows = fixture(10, 10)
  for (const sample of rows[1].samples) if (sample[0] >= 280) sample[3] = 13
  let at = 50
  for (const sample of rows[1].samples) { sample[2] = at; at += sample[3] + 1 }
  const r = compare(rows)
  assert(!r.relativeOK)
  assert(r.summary.filter(v => v.order === 'combined').every(v => v.relativeOK))
})
test('failed cold response is not first content; retain failed warm and hot timings', () => {
  const data = fixture()
  for (const [pos, value] of [[0, 'cold:-11:x'], [5, 'warm:-10:x'], [55, 'hot:0:x']]) data[0].samples[pos][4] = value
  data[0].firstValidMs = 71
  const r = compare(data)
  assert(!r.relativeOK && !r.absoluteOK)
  assert.equal(r.failures.length, 3)
  assert.equal(r.starts[0].firstValidMs, 71)
})
test('cold first valid over budget', () => {
  const data = fixture()
  data[0].readyMs += 2941
  data[0].firstValidMs += 2941
  for (const point of data[0].samples) point[2] += 2941
  assert.equal(compare(data).absoluteOK, false)
})
for (const [name, mutate] of Object.entries({
  incomplete: a => a.pop(),
  short: a => a[0].samples.pop(),
  reversed: a => a.reverse(),
  rotation: a => { a[0].samples[58][1] = 6 },
  drift: a => { a[0].samples[2][2] = 14 },
  replay: a => { a[3] = a[1] },
  infinite: a => { a[1].samples[20][3] = Infinity },
  falseFirst: a => { a[2].firstValidMs = null },
})) test(name, () => {
  const rows = fixture()
  mutate(rows)
  assert.throws(() => compare(rows))
})

if (process.argv[2]) test('check original five files and every derived byte', () => {
  const [base, dir] = process.argv.slice(2)
  const inputs = Object.fromEntries(['r6perf.test.ts', 'r6perfSource.test.ts', 'r6perfSuite.ts',
    'r6switchServer.ts', 'r6switchEvidence.ts'].map(n => [n, fs.readFileSync(base + '/' + n, 'utf8')]))
  for (const order of ['NC', 'CN']) {
    assert.equal(derive(inputs, order), fs.readFileSync(dir + '/r6perfSuite' + order + '.ts', 'utf8'))
  }
  for (const n of Object.keys(inputs)) assert.throws(() => derive({ ...inputs, [n]: inputs[n] + ' ' }, 'NC'))
})
