// history-profile-stats.test.mjs —— 内存自测；数字全为自造，不代表任何实测，也不含性能判决。
import test from 'node:test'
import assert from 'node:assert/strict'
import { profileStats } from './history-profile-stats.mjs'

const V3 = '/alipay-comparison/runs/v3'
const V4 = '/alipay-comparison/runs/v4'
const KEYS = ['v3N', 'v3C', 'v4N', 'v4C']
const NAMES = ['at', 'top', 'mean', 'first', 'second']
const build = mode => Array.from({ length: 90 }, (_, i) => {
  const k = (i * 37) % 90
  const orm = mode === 'flat' ? 1 + i / 256 : mode === 'inc' ? 1 + i / 100 : 1 + k / 100
  const svc = mode === 'flat' ? 0.5 - i / 256 : mode === 'inc' ? 0.5 + i / 1000 : 0.5 + k / 1000
  const http = mode === 'flat' ? 0.25 : mode === 'inc' ? 0.25 + i / 2000 : 0.25 + k / 2000
  return [orm + svc + http, orm, svc, http]
})
// v3 两侧喂完全相同的递增序列作金样；v4N 乱序、v4C 全等 total 验稳定排序。
const G = { v3N: build('inc'), v3C: build('inc'), v4N: build('scr'), v4C: build('flat') }
const group = (path, side, rows) => '# {"profile":"074-v1","path":"' + path + '","side":"' + side + '","count":' + rows.length +
  ',"samples":[' + rows.map(row => '[' + row.join(',') + ']').join(',') + ']}'
const D = [group(V3, 'N', G.v3N), group(V3, 'C', G.v3C), group(V4, 'N', G.v4N), group(V4, 'C', G.v4C)]
const text = (lines, extra) => Buffer.from(['TAP version 13', '# N and N+1 modules: dist', '    # {"profile":"other","x":1}',
  '# plain { not json', '# {"id":"classic",', ...(extra || []), ...lines, '1..4', '# tests 4'].join('\r\n'), 'utf8')
const mean = rows => [0, 1, 2, 3].map(column => rows.reduce((sum, row) => sum + row[column], 0) / rows.length)
const asc = rows => rows.map((row, index) => ({ row, index })).sort((a, b) => a.row[0] - b.row[0] || a.index - b.index)
const p95 = rows => asc(rows)[Math.ceil(rows.length * 0.95) - 1].row
const swap = (rows, row) => [row, ...rows.slice(1)]
const rejects = (bytes, label) => assert.throws(() => profileStats(bytes), error => {
  assert.ok(error instanceof Error && error.message.startsWith('history-profile-stats: '), label)
  return true
}, label)

test('四组齐全、键与形状固定，且原 Buffer 不被改动', () => {
  const bytes = text(D)
  const before = Buffer.from(bytes)
  const stats = profileStats(bytes)
  assert.deepEqual(Object.keys(stats), KEYS)
  for (const key of KEYS) {
    assert.deepEqual(Object.keys(stats[key]), NAMES)
    for (const name of NAMES) {
      assert.equal(stats[key][name].length, 4)
      assert.ok(stats[key][name].every(Number.isFinite), key + ' ' + name)
    }
  }
  assert.ok(bytes.equals(before))
})

test('按轮次配对的 first/second、at、top 与 mean', () => {
  const stats = profileStats(text(D))
  const inc = G.v3N
  assert.deepEqual(stats.v3C.first, inc[84])
  assert.deepEqual(stats.v3C.second, inc[85])
  assert.deepEqual(stats.v3N.first, inc[85])
  assert.deepEqual(stats.v3N.second, inc[84])
  assert.deepEqual(stats.v3N.at, inc[85])
  assert.deepEqual(stats.v3N.top, mean(inc.slice(85)))
  assert.deepEqual(stats.v3N.mean, mean(inc))
  const scr = G.v4N
  assert.deepEqual(stats.v4N.first, p95(scr.filter((row, j) => j % 2 === 1)))
  assert.deepEqual(stats.v4N.second, p95(scr.filter((row, j) => j % 2 === 0)))
  assert.deepEqual(stats.v4N.at, asc(scr)[85].row)
  assert.deepEqual(stats.v4N.top, mean(asc(scr).slice(85).map(item => item.row)))
  assert.deepEqual(stats.v4N.mean, mean(scr))
  const flat = G.v4C
  assert.deepEqual(stats.v4C.first, flat[84])
  assert.deepEqual(stats.v4C.second, flat[85])
  assert.deepEqual(stats.v4C.at, flat[85])
  assert.deepEqual(stats.v4C.top, mean(flat.slice(85)))
})

test('缺失、重复、错路径、错端、条数、畸形与非有限一律拒绝', () => {
  rejects(text(D.slice(0, 3)), '缺失')
  rejects(text([...D, D[0]]), '重复')
  rejects(text([D[0], D[1], D[2], group('/alipay-comparison/runs/v2', 'C', G.v4C)]), '错路径')
  rejects(text([D[0], D[1], D[2], group(V4, 'R', G.v4C)]), '错端')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', G.v4C.slice(0, 89))]), '条数')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', swap(G.v4C, [2, 1, 1]))]), '列数')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', swap(G.v4C, ['1e999', 1, 1, 1]))]), '非有限')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', swap(G.v4C, [2, 0, 1, 1]))]), 'orm 非正')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', swap(G.v4C, [2, 1, -1, 2]))]), 'serviceOther 负')
  rejects(text([D[0], D[1], D[2], group(V4, 'C', swap(G.v4C, [2, 1, 1, 0.5]))]), '和不等')
  rejects(text(D, ['# {"profile":"074-v1","path":']), '畸形')
  for (const bad of ['# {}', new Uint8Array(4), null]) rejects(bad, '非 Buffer')
})
