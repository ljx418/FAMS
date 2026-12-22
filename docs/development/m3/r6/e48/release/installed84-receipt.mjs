// Audit the original isolated run; no product imports, writes or live service.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { installed84Receipt } from './candidate-review.mjs'
import { checkInstalled, contract84 } from './candidate60.mjs'
import { clockStats } from '../regression/research/history-clock.mjs'
import { engineStats } from '../regression/research/history-engine.mjs'
import { readScheduling } from '../regression/research/history-scheduling.mjs'

export function observe873(lines) {
  const bytes = Buffer.from(lines.join('\n'))
  const schedule = readScheduling(bytes)
  const records = lines.filter(l => l.startsWith('# {')).map(l => JSON.parse(l.slice(2)))
  const gates = records.filter(r => typeof r.gate === 'string')
  assert.equal(gates.length, 12)
  for (const g of gates) {
    for (const pair of [g.ledger, g.versions]) {
      assert.equal(pair.length, 2)
      assert(Number.isSafeInteger(pair[0]) && pair[0] >= 0 && pair[0] === pair[1])
    }
    assert.match(g.rows, /^[a-f0-9]{64}$/)
  }
  assert.match(gates[5].gate, /^post-seal old links/)
  assert.equal(gates[6].gate, '873 installed thread and request diagnostic')
  for (const key of ['ledger', 'versions', 'rows']) assert.deepEqual(gates[6][key], gates[5][key])
  assert.deepEqual(records.filter(r => r.diagnosticReads).map(r => [r.path, r.diagnosticReads]),
    [['/alipay-comparison/runs/v3',90], ['/alipay-comparison/runs/v4',90]])

  // Validate all engine intervals and join by original round, not by separate percentiles.
  const engine = engineStats(bytes)
  const groups = {}
  let cursor = 0
  const clocks = clockStats(bytes, ({ name, round, total, orm }) => {
    const [side, i, span, cpu, idle, queuedNs, switches] = schedule[cursor++]
    assert.equal(side, name.endsWith('C') ? 1 : 0)
    assert.equal(i, round)
    assert(span >= Math.round(total * 1000))
    const bucket = groups[name] ??= []
    bucket.push({ round, total, orm, span, cpu, idle, queuedNs, switches })
  })
  assert.equal(cursor, 360)
  const summary = {}
  for (const [name, rows] of Object.entries(groups)) {
    assert.equal(rows.length, 90)
    const ordered = rows.slice().sort((a,b) => a.total - b.total || a.round - b.round)
    const tail = ordered.slice(85).map((row, i) => {
      const interval = engine[name].slowestFive[i]
      assert.deepEqual([interval.round, interval.total, interval.orm], [row.round, row.total, row.orm])
      return { ...row, wait: interval.wait, engineIdle: interval.idle, gc: interval.overlapsGC }
    })
    assert.equal(tail[0].total, clocks.groups[name].p95)
    summary[name] = { median: ordered[44], tail, queued: rows.filter(r => r.queuedNs > 0).length,
      gc: clocks.groups[name].gc.length }
  }
  return { samples: cursor, windows: gates.length, summary }
}

export function verify86(lines) {
  const manifest = JSON.parse(contract84())
  const base = checkInstalled(lines, manifest)
  const raw = key => lines.filter(s => s.startsWith(key + ' ')).map(s => JSON.parse(s.slice(key.length+1)))
  const [stream, ...audits] = lines.filter(s => s.startsWith('{"phase":')).map(s => JSON.parse(s))
  assert.deepEqual([stream.phase, stream.ok, stream.links.length], ['stream-check',true,3])
  assert.deepEqual(audits, Array(2).fill({ phase:'audit', ok:true, links:5, escaping:0 }))
  assert.deepEqual(raw('E48_C84_TOOLS'), [9])
  assert.deepEqual(lines.filter(l => l.startsWith('E48_DEPENDENCIES ')), ['E48_DEPENDENCIES 14 58546'])
  assert.deepEqual(raw('E48_BUILT').map(x => [x.side, x.strictErrors, x.matched]),
    [['frontend',0,62], ['backend',0,2046]])
  const [revision] = raw('E48_ASSIGNMENT_BUILD')
  assert.deepEqual([revision.roots, revision.diskUntouched, revision.route.diskUntouched], [405,true,true])
  assert.deepEqual(raw('E48_CHANGED_FILES'), [manifest.changes.slice(0,5).map(c => c.name).sort()])
  assert.deepEqual(raw('E48_READBACK_EMIT').map(r => r.added), [manifest.changes.slice(5)])
  assert.equal(lines.filter(s => s === 'E48_DETACHED_BUILD_OK').length, 1)
  assert(lines.indexOf('E48_DETACHED_BUILD_OK') < lines.indexOf('E48_PROBE_BEGIN 359'))
  const start = lines.indexOf('E48_PROBE_BEGIN 073')
  const end = lines.indexOf('E48_PROBE_END 073')
  assert(start > 0 && end > start)
  return { ...base, diagnostic: observe873(lines.slice(start + 1, end)) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 3)
  const result = verify86(installed84Receipt(process.argv[2] + '/e48/plan-a-integration'))
  console.log(JSON.stringify(result))
  // A correct refusal and a successful diagnostic are not a performance pass.
  if (result.performanceBlocked) process.exitCode = 2
}
