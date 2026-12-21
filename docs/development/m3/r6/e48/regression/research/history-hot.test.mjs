// history-hot.test.mjs —— 只用自造数字的解析单测；不跑产品、不读封存管道，数字不代表任何实测结论。
import test from 'node:test'
import assert from 'node:assert/strict'
import { historyHot } from './history-hot.mjs'

const PATHS = ['/runs/classic', '/alipay-comparison/runs/v3', '/alipay-comparison/runs/v4']
const MARK = 'MARKER_DO_NOT_ECHO'
const diag = (path, nMs, cMs, over) => Object.assign({
  path, hotReadsPerTree: 90, batches: [[1.5, 2.5], [1.6, 2.6], [1.7, 2.7]],
  nMs, cMs, ratio: cMs / nMs, relativeGate: cMs <= 1.2 * nMs ? 'WITHIN' : 'BLOCK',
}, over)
const line = route => '# ' + JSON.stringify(route)
const tap = (routes, extra) => Buffer.from(['TAP version 13', ...(extra || []), ...routes.map(line),
  '1..1', '# tests 1', '# pass 1', ''].join('\n'), 'utf8')
const literal = (route, key, text) => line(route).replace('"' + key + '":' + JSON.stringify(route[key]), '"' + key + '":' + text)
const rejects = (bytes, label) => assert.throws(() => historyHot(bytes), error => {
  assert.ok(error instanceof Error, label)
  assert.ok(error.message.startsWith('history-hot: '), label + ' 消息前缀')
  assert.equal(error.message.includes(MARK), false, label + ' 回显了原文')
  assert.equal(error.message.includes('{'), false, label + ' 回显了原文')
  return true
}, label)

test('三条 WITHIN：within 为真，routes 即原摘要且原回执不被改动', () => {
  const routes = PATHS.map((path, index) => diag(path, 10 + index, 11 + index))
  const bytes = tap(routes)
  const before = Buffer.from(bytes)
  const result = historyHot(bytes)
  assert.deepEqual(Object.keys(result).sort(), ['routes', 'within'])
  assert.equal(result.within, true)
  assert.deepEqual(result.routes, routes)
  assert.ok(bytes.equals(before))
})

test('1.2 边界：恰好 1.2 倍判 WITHIN，高一个双精度刻度判 BLOCK，低一格仍 WITHIN', () => {
  const at = diag(PATHS[0], 5, 6)
  assert.equal(at.relativeGate, 'WITHIN')
  const over = diag(PATHS[1], 5, 6.000000000000001)
  assert.equal(over.relativeGate, 'BLOCK')
  const under = diag(PATHS[1], 5, 5.999999999999999)
  assert.equal(under.relativeGate, 'WITHIN')
  const third = diag(PATHS[2], 8, 9)
  assert.equal(historyHot(tap([at, over, third])).within, false)
  assert.equal(historyHot(tap([at, under, third])).within, true)
})

test('单超限与多超限：真实 BLOCK 返回 false，不抛错', () => {
  const slow = index => diag(PATHS[index], 10, 13)
  const fast = index => diag(PATHS[index], 10, 11)
  const one = historyHot(tap([fast(0), slow(1), fast(2)]))
  assert.equal(one.within, false)
  assert.deepEqual(one.routes.map(route => route.relativeGate), ['WITHIN', 'BLOCK', 'WITHIN'])
  const many = historyHot(tap([slow(0), fast(1), slow(2)]))
  assert.equal(many.within, false)
  assert.deepEqual(many.routes.map(route => route.relativeGate), ['BLOCK', 'WITHIN', 'BLOCK'])
})

test('CRLF、缩进与非计时行：只取三条计时诊断', () => {
  const routes = PATHS.map(path => diag(path, 12, 13))
  const extra = [
    '# N and N+1 modules: dist',
    '# {"id":"classic","status":"completed","commonDigest":"abc"}',
    '    # {"receipts":[],"N":"DTO_ONLY","tasks":0}',
    '# ["not","an","object"]',
    '# plain comment { not json',
    '# {"id":"classic",',
  ]
  const text = ['TAP version 13', ...extra, ...routes.map(line), '1..1', '# tests 1'].join('\r\n')
  const result = historyHot(Buffer.from(text, 'utf8'))
  assert.equal(result.within, true)
  assert.deepEqual(result.routes, routes)
})

test('负例：缺失、重复、顺序、冒充、计数、batches、非有限、ratio 舍入与判定冲突一律拒绝', () => {
  const base = PATHS.map((path, index) => diag(path, 10 + index, 11 + index))
  const edge = diag(PATHS[1], 5, 6.000000000000001)
  const withSecond = over => tap([base[0], Object.assign({}, base[1], over), base[2]])
  const cases = [
    ['缺失', tap(base.slice(0, 2))],
    ['多余', tap([...base, diag(PATHS[0], 10, 11)])],
    ['重复', tap([base[0], base[0], base[1]])],
    ['顺序', tap([base[1], base[0], base[2]])],
    ['冒充', tap([base[0], diag('/runs/' + MARK, 10, 11), base[2]])],
    ['缺路径', withSecond({ path: undefined })],
    ['计数', withSecond({ hotReadsPerTree: 89 })],
    ['计数文本', withSecond({ hotReadsPerTree: '90' })],
    ['缺 batches', withSecond({ batches: undefined })],
    ['batches 长度', withSecond({ batches: [[1, 2], [3, 4]] })],
    ['batches 元素', withSecond({ batches: [[1, 2], [3, 4, 5], [6, 7]] })],
    ['batches 非正', withSecond({ batches: [[1, 2], [0, 4], [6, 7]] })],
    ['batches 非数', withSecond({ batches: [[1, 2], ['3', 4], [6, 7]] })],
    ['非有限', Buffer.from([line(base[0]), literal(base[1], 'ratio', '1e999'), line(base[2])].join('\n'), 'utf8')],
    ['ratio 舍入', tap([base[0], Object.assign({}, edge, { ratio: 1.2 }), base[2]])],
    ['判定冲突', tap([base[0], Object.assign({}, edge, { relativeGate: 'WITHIN' }), base[2]])],
    ['判定非法', withSecond({ relativeGate: 'within' })],
    ['畸形', Buffer.from([line(base[0]), '# {"path":"/runs/' + MARK + '","hotReadsPerTree":90,', line(base[2])].join('\n'), 'utf8')],
  ]
  for (const [label, bytes] of cases) rejects(bytes, label)
})

test('输入必须是 Buffer', () => {
  for (const bad of ['# {}', new Uint8Array(4), null, undefined, 7]) rejects(bad, '非 Buffer')
})
