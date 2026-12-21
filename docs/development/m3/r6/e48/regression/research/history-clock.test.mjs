import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { withClock, clockStats } from './history-clock.mjs'
import { withEngineClock, engineStats } from './history-engine.mjs'
import { withHistoryProfile } from './history-profile.mjs'

test('clock instrumentation only inserts lines into the pinned profile', () => {
  const source = readFileSync(new URL('r6researchSuite.ts', import.meta.url), 'utf8')
  const generated = withClock(source)
  assert.equal(createHash('sha256').update(generated).digest('hex'), '4d9a350738f0c25588aa7c901fa17723473e4420f284ed86f726e9de67685122')
  const original = withHistoryProfile(source).split('\n')
  let next = 0
  for (const line of generated.split('\n')) if (line === original[next]) ++next
  assert.equal(next, original.length)
  assert.throws(() => withClock(source + '\n'))
})

function records() {
  const rows = ['v3N', 'v3C', 'v4N', 'v4C'].map(k => ({ profile: '074-v1', side: k.at(-1),
    path: '/alipay-comparison/runs/' + k.slice(0, 2), count: 90,
    samples: Array.from({ length: 90 }, () => [3, 1, 1, 1]) }))
  rows[1].samples[0] = [4, 2, 1, 1]
  const starts = Array.from({ length: 360 }, (_, i) => [i * 5, i * 5 + 1]).flat()
  return [...rows, { probe: 'clock', starts, gc: [[0, 1], [1.5, 0.25], [8, 2], [11, 1], [16, 0], [905, 1]] }]
}

const stats = (rows, read = clockStats) => read(Buffer.from(rows.map(r => '# ' + JSON.stringify(r)).join('\n')))

test('pairs alternate C/N; interval endpoints, idle gaps and zero duration do not count', () => {
  const rows = records()
  const { groups } = stats(rows)
  assert.deepEqual(groups.v3C.gc, [1])
  assert.deepEqual(groups.v3C.inOrm, [1])
  assert.deepEqual(groups.v3C.over, [1])
  assert.deepEqual(groups.v3N.gc, [2])
  assert.deepEqual(groups.v3N.inOrm, [2])
  assert.deepEqual(groups.v4N.gc, [1])
  assert.deepEqual(groups.v4N.inOrm, [])
  assert.deepEqual(groups.v4C.gc, [])
  rows[4].gc = []
  assert.deepEqual(stats(rows).groups.v3C.over, [1])
})

test('incomplete, inconsistent or reordered timing evidence is rejected', () => {
  for (const change of [
    r => r.pop(), r => r.push(r[4]), r => r[4].starts.pop(),
    r => { r[4].starts[2] = 2 }, r => { r[4].starts[1] = 3 },
    r => r[4].gc.push([11, -1]), r => r[4].gc.push([NaN, 1]),
    r => r[0].samples.pop(), r => r.splice(0, 2, r[1], r[0]),
  ]) {
    const rows = records()
    change(rows)
    assert.throws(() => stats(rows))
  }
})

test('query observation does not replace the clock, original calls or the client', () => {
  const source = readFileSync(new URL('r6researchSuite.ts', import.meta.url), 'utf8')
  const generated = withEngineClock(source)
  assert.equal(createHash('sha256').update(generated).digest('hex'), '46988b9663e82bcf4d9219edc84aeb0e66bb1dd0b5b94b35e2aa790aee72ca49')
  const original = withClock(source).split('\n')
  let next = 0
  for (const line of generated.split('\n')) if (line === original[next]) ++next
  assert.equal(next, original.length)
  assert.throws(() => withEngineClock(source + '\n'))
})

function traced() {
  const rows = records()
  const intervals = Array.from({ length: 360 }, (_, j) => [
    [1, 0, 0, 1][j % 4], 1 + Math.floor((j % 180) / 2), 5 * j + 1.25, 5 * j + 1.75, 0.25,
  ])
  return [...rows, { probe: 'engine', intervals }]
}

test('query, idle, GC and ORM intervals belong to the very same request', () => {
  const groups = stats(traced(), engineStats)
  assert.deepEqual(groups.v3C.slowestFive.at(-1),
    { round: 1, total: 4, orm: 2, wait: 0.5, idle: 0.25, overlapsGC: true })
  assert.equal(groups.v4C.slowestFive[0].round, 86)
  assert.equal(groups.v4N.median.round, 45)
  assert.equal(groups.v3N.median.overlapsGC, false)
})

test('query identity, phase boundaries and loop idle time must be consistent', () => {
  for (const change of [
    r => r.pop(), r => r.push(r[5]), r => r[5].intervals.pop(),
    r => { r[5].intervals[1][0] = 1 }, r => { r[5].intervals[0][1] = 0 },
    r => { r[5].intervals[1][2] = 5.9 }, r => { r[5].intervals[1][3] = 7.1 },
    r => { r[5].intervals[1][4] = 0.6 }, r => { r[5].intervals[1][4] = -0.1 },
    r => { r[5].intervals[1][2] = NaN },
  ]) {
    const rows = traced()
    change(rows)
    assert.throws(() => stats(rows, engineStats))
  }
})
