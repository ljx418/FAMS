import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const routes = ['holdings', 'alipay', 'tonghuashun', 'task', 'list']
const sha = buf => createHash('sha256').update(buf).digest('hex')
const measure = sample => {
  const sorted = sample.slice().sort((a, b) => a - b)
  assert.equal(sorted.length, 90)
  const at = f => Number(sorted[Math.ceil(f * sorted.length) - 1].toFixed(5))
  return { p50: at(.50), p95: at(.95) }
}

export function analyze(blocks) {
  assert.deepEqual(blocks.map(b => b.tree), ['N', 'C', 'C', 'N'])
  return blocks.map(({ tree, points }) => {
    assert.equal(points.length, 505)
    const bins = routes.map(() => ({ endToEnd: [], server: [] }))
    for (const [pos, row] of points.entries()) {
      assert.equal(row.length, 4)
      const [round, k, ms, server] = row
      const n = Math.floor(pos / routes.length)
      assert.equal(round, n - 11)
      assert.equal(k, (n + pos % 5) % 5)
      assert([ms, server].every(t => Number.isFinite(t) && t >= 0))
      if (round < 0) continue
      bins[k].endToEnd.push(ms)
      bins[k].server.push(server)
    }
    return { tree, routes: Object.fromEntries(routes.map((name, i) => [name, {
      server: measure(bins[i].server), endToEnd: measure(bins[i].endToEnd),
    }])) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const log = fs.readFileSync(process.argv[2])
  const digest = sha(log)
  assert.equal(digest, 'fd4c22c036f3a283a89d9a737ef18033bdbcee55e18e9b7b126a0894e6b90ad6')
  const lines = log.toString().split('\n')
  const records = key => lines.filter(s => s.startsWith(key))
  for (const s of ['# pass 1', '# fail 0', '# skipped 0', 'Finished with result: success',
    'Main processes terminated with: code=exited/status=0']) assert.equal(lines.filter(t => t === s).length, 1)
  const stats = records('{"phase":"e48-cgroup-probe"')
  assert.equal(stats.length, 1)
  const p = JSON.parse(stats[0])
  assert.equal(p.available, true)
  assert.equal(p.swapPeakBytes, 0)
  for (const k of ['high', 'max', 'oom', 'oom_kill']) assert.equal(p.memoryEvents[k], 0)
  const raw = records('# TRACE_G6 ').map(s => JSON.parse(s.slice('# TRACE_G6 '.length)))
  const samples = analyze(raw)
  const invalid = [
    b => b.pop(), b => { b[1].tree = 'N' }, b => b[1].points.shift(),
    b => { b[2].points[5][0]++ }, b => { b[0].points[1][1]++ },
    b => { b[3].points[504][2] = null }, b => { b[0].points[300][3] = -1 },
  ]
  for (const mutate of invalid) {
    const copy = structuredClone(raw)
    mutate(copy)
    assert.throws(() => analyze(copy), assert.AssertionError)
  }
  console.log(JSON.stringify({ scope: 'G6 diagnostic only', digest, rows: '5ab7a8626d00b48efdef452c680747ae9b475706243f354a508353430f8ddb73',
    memoryPeakBytes: p.memoryPeakBytes, rejectedMutations: invalid.length, pairs: 2020,
    unit: 'ms', hotPerRoutePerBlock: 90, p95Rank: 86, samples }, null, 2))
}
