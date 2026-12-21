// 574: observe the existing query promise. No query logging, new client or engine substitution.
import assert from 'node:assert/strict'
import { withClock, clockStats } from './history-clock.mjs'

export function withEngineClock(source) {
  let text = withClock(source)
  function after(anchor, extra) {
    assert.equal(text.split(anchor).length, 2, anchor)
    text = text.replace(anchor, () => anchor + '\n' + extra)
  }
  after("import { PerformanceObserver } from 'node:perf_hooks'", "import { promiseHooks } from 'node:v8'\nimport { performance as nodeClock } from 'node:perf_hooks'")
  after("    observer.observe({ entryTypes: ['gc'] })", `    type Engine = { executingQueryPromise?: Promise<unknown> }
    const engines = [oldDb, db].map(client => (client as unknown as { _engine: Engine })._engine)
    assert(engines[0] && engines[1] && engines[0] !== engines[1])
    const lifecycle = new WeakMap<Promise<unknown>, [number, number]>()
    const intervals: number[][] = []
    let tracking: Engine | undefined
    let hits = 0, born = 0, settled = 0, idle = 0
    const dispose = promiseHooks.createHook({
      init(promise) {
        if (tracking) lifecycle.set(promise, [performance.now(), nodeClock.nodeTiming.idleTime])
      },
      settled(promise) {
        if (!tracking || tracking.executingQueryPromise !== promise) return
        settled = performance.now()
        const start = lifecycle.get(promise)
        born = start?.[0] ?? -1
        idle = nodeClock.nodeTiming.idleTime - (start?.[1] ?? 0)
        ++hits
      }
    })
    t.after(() => { dispose() })`)
  after('          profile.on = profileLive', `          hits = 0
          tracking = profileLive ? engines[side] : undefined`)
  after('          const profileTotal = performance.now()-started', '          tracking = undefined')
  after('            starts[cursor++] = queryStart', `            assert.equal(hits, 1)
            assert(born >= queryStart && settled > born && settled <= queryStart + profile.ormMs + 1e-6)
            assert(idle >= 0 && idle <= settled - born + 1e-6)
            intervals.push([side, i, born, settled, idle])`)
  after("    t.diagnostic(JSON.stringify({ probe: 'clock', starts: Array.from(starts), gc }))",
    "    t.diagnostic(JSON.stringify({ probe: 'engine', intervals }))")
  return text
}

export function engineStats(bytes) {
  const records = bytes.toString().split(/\r?\n/).filter(s => s.startsWith('# {')).map(s => JSON.parse(s.slice(2)))
  const probes = records.filter(r => r.probe === 'engine')
  assert.equal(probes.length, 1)
  const { intervals } = probes[0]
  assert(Array.isArray(intervals) && intervals.length === 360)
  let cursor = 0
  const groups = {}
  clockStats(bytes, ({ name, round, total, query, orm, overlaps }) => {
    const interval = intervals[cursor++]
    assert(Array.isArray(interval) && interval.length === 5 && interval.every(Number.isFinite))
    const [side, i, born, settled, idle] = interval
    assert.equal(side, name.endsWith('C') ? 1 : 0)
    assert.equal(i, round)
    assert(born >= query && settled > born && settled <= query + orm + 1e-6)
    const wait = settled - born
    assert(idle >= 0 && idle <= wait + 1e-6)
    const bucket = groups[name] ??= []
    bucket.push({ round, total, orm, wait, idle, overlapsGC: overlaps(born, wait) })
  })
  assert.equal(cursor, intervals.length)
  for (const [name, rows] of Object.entries(groups)) {
    // Keep each total's own timing components. Independent percentile sums are invalid.
    const sorted = rows.slice().sort((a, b) => a.total - b.total || a.round - b.round)
    groups[name] = { median: sorted[44], slowestFive: sorted.slice(85) }
  }
  return groups
}
