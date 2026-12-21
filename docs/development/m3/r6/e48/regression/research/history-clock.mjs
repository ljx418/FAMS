// Correlate the 174 middleware intervals with V8 events; never trim the latency sample.
import assert from 'node:assert/strict'
import { withHistoryProfile } from './history-profile.mjs'
import { profileStats } from './history-profile-stats.mjs'

export function withClock(source) {
  let text = withHistoryProfile(source)
  function append(anchor, extra) {
    assert.equal(text.split(anchor).length, 2, anchor)
    text = text.replace(anchor, () => anchor + '\n' + extra)
  }
  append("import { Prisma, PrismaClient } from '@prisma/client'", "import { PerformanceObserver } from 'node:perf_hooks'")
  append('    let profileEmitted = 0', `    const starts = new Float64Array(720)
    let cursor = 0
    let queryStart = 0
    const gc: number[][] = []
    const record = (e: { startTime: number; duration: number }) => gc.push([e.startTime, e.duration])
    const observer = new PerformanceObserver(list => list.getEntries().forEach(record))
    t.after(() => observer.disconnect())
    observer.observe({ entryTypes: ['gc'] })`)
  append('      profile.ormMs = performance.now() - profileStarted', '      queryStart = profileStarted')
  append('            profileRows[side].push([profileTotal, profile.ormMs, profileServiceOther, profileHttpOther])',
    `            starts[cursor++] = started
            starts[cursor++] = queryStart`)
  append("    assert.equal(profileEmitted, 4, 'profile 诊断份数')", `    assert.equal(cursor, starts.length)
    await new Promise<void>(resolve => setImmediate(resolve))
    observer.takeRecords().forEach(record)
    observer.disconnect()
    t.diagnostic(JSON.stringify({ probe: 'clock', starts: Array.from(starts), gc }))`)
  return text
}

export function clockStats(bytes, visit) {
  const profile = profileStats(bytes)
  const rows = bytes.toString().split(/\r?\n/).filter(s => s.startsWith('# {')).map(s => JSON.parse(s.slice(2)))
  const clocks = rows.filter(r => r.probe === 'clock')
  assert.equal(clocks.length, 1)
  const { starts, gc } = clocks[0]
  assert(Array.isArray(starts) && starts.length === 720 && starts.every(Number.isFinite))
  assert(Array.isArray(gc) && gc.every(g => Array.isArray(g) && g.length === 2 &&
    g.every(Number.isFinite) && g[0] >= 0 && g[1] >= 0))
  const groups = rows.filter(r => r.profile === '074-v1')
  const key = r => r.path.slice(-2) + r.side
  assert.deepEqual(groups.map(key), ['v3N', 'v3C', 'v4N', 'v4C'])
  const overlaps = (start, duration) => gc.some(([at, ms]) => ms > 0 && at < start + duration && at + ms > start)
  const result = {}
  let cursor = 0, last = 0
  for (const offset of [0, 2]) {
    const pair = groups.slice(offset, offset + 2)
    const limit = 1.2 * profile[key(pair[0])].at[0]
    for (const group of pair) result[key(group)] = { p95: profile[key(group)].at[0], limit, gc: [], inOrm: [], over: [] }
    for (let i = 0; i < 90; ++i) {
      // After warmup the first recorded pair runs C then N.
      for (const side of i % 2 ? [0, 1] : [1, 0]) {
        const group = pair[side]
        const hits = result[key(group)]
        const [total, orm] = group.samples[i]
        const start = starts[cursor++], query = starts[cursor++]
        assert(start >= last && query >= start && query + orm <= start + total + 1e-6)
        visit?.({ name: key(group), round: i + 1, total, query, orm, overlaps })
        last = start + total
        if (overlaps(start, total)) hits.gc.push(i + 1)
        if (overlaps(query, orm)) hits.inOrm.push(i + 1)
        if (total > limit) hits.over.push(i + 1)
      }
    }
  }
  return { events: gc.length, groups: result }
}
