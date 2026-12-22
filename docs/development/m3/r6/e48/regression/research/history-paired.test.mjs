// P22 离线单测：只对文本与字节做断言，绝不执行变换后的代码。
// 拒绝一律按 error.code 判定，不依赖 assert 的完整错误消息。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  GROUPS, LOOP_ANCHOR, PAIRS, PAIRED_BLOCK, PROFILE, WINDOW, readPaired, withPaired,
} from './history-paired.mjs'

const countOf = (text, needle) => text.split(needle).length - 1
const codeOf = (fn) => {
  try { fn() } catch (error) { return error.code ?? 'NO_CODE' }
  return 'NO_THROW'
}
const rejects = (fn, code) => assert.equal(codeOf(fn), code)

// 合成对照：只按控制脚本的既定输出形状构造，不冒充真实测量。
const makePairs = () => Array.from({ length: PAIRS }, (_, k) => [1 + k, 101 + k])
const line = (group, pairs) => '    # ' + JSON.stringify({ profile: PROFILE, group, pairs })
const tap = (groups, extra = []) => Buffer.from(
  ['TAP version 13', 'ok 1 - synthetic', ...groups.map(([g, p]) => line(g, p)), ...extra, ''].join('\r\n'),
  'utf8',
)
const full = () => tap(GROUPS.map((group) => [group, makePairs()]), [
  '# tests 1',
  '# pass 1',
  '    # {"note":"unrelated diagnostic"}',
  '    # plain text diagnostic',
])

export function registerTests(buffer) {
  const source = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer)
  const patched = withPaired(source)

  test('只替换热读循环，其余字节逐字不变且可复原', () => {
    const index = source.indexOf(LOOP_ANCHOR)
    assert.equal(index, source.lastIndexOf(LOOP_ANCHOR))
    assert.ok(index > 0)
    assert.equal(patched.slice(0, index), source.slice(0, index))
    assert.equal(patched.slice(index + PAIRED_BLOCK.length), source.slice(index + LOOP_ANCHOR.length))
    assert.equal(patched.slice(0, index) + LOOP_ANCHOR + patched.slice(index + PAIRED_BLOCK.length), source)
    assert.equal(countOf(patched, LOOP_ANCHOR), 0)
    assert.equal(countOf(source, 'test('), countOf(patched, 'test('))
  })

  test('替换段满足代码约束：真实 get、无缓存、不动路由授权 ORM 时钟样本、不给结论', () => {
    assert.equal(countOf(PAIRED_BLOCK, 'await get(slot.apps[side], pairedPath)'), 2)
    assert.equal(countOf(PAIRED_BLOCK, 'performance.now()'), 2)
    assert.equal(countOf(PAIRED_BLOCK, 'compareHistory(pairedPath, observed[0], observed[1])'), 2)
    assert.equal(countOf(PAIRED_BLOCK, 'assert.deepEqual(observed[1], observed[0])'), 2)
    assert.ok(PAIRED_BLOCK.includes("assert.equal(mode, 'src')"))
    assert.ok(PAIRED_BLOCK.includes('assert.equal(pairedDigests?.[0], pairedDigests?.[1])'))
    assert.ok(PAIRED_BLOCK.includes("pairedOrders = [['NN', 'CC', 'NC'], ['CC', 'NC', 'NN'], ['NC', 'NN', 'CC']]"))
    assert.ok(PAIRED_BLOCK.includes('for (let i = 1; i <= 90; i++)'))
    assert.ok(PAIRED_BLOCK.includes('i % 2 ? [1,0] : [0,1]'))
    assert.ok(PAIRED_BLOCK.includes("profile: '074-paired-v1', group: name, pairs: pairedPairs[name]"))
    for (const forbidden of ['cache', 'memo', 'db.', 'prisma', 'bindLocalIdentity', 'Date.now', 'new Date',
      'relativeGate', 'WITHIN', 'BLOCK', 'ratio', ' as any', ': any']) {
      assert.equal(countOf(PAIRED_BLOCK, forbidden), 0, forbidden)
    }
    assert.ok(Buffer.byteLength(PAIRED_BLOCK, 'utf8') < 65536)
  })

  test('缺锚点、异源与二次变换按各自原因拒绝', () => {
    rejects(() => withPaired(patched), 'PAIRED_ANCHOR')
    rejects(() => withPaired(''), 'PAIRED_ANCHOR')
    rejects(() => withPaired(source.replace(LOOP_ANCHOR, () => '')), 'PAIRED_ANCHOR')
    rejects(() => withPaired(source + '\n'), 'PAIRED_DIGEST')
    rejects(() => withPaired(source + LOOP_ANCHOR), 'PAIRED_ANCHOR')
    rejects(() => withPaired(42), 'PAIRED_SOURCE_TYPE')
  })

  test('readPaired 正例：收齐三组各 90 对，分位数与槽顺序正确', () => {
    const summary = readPaired(full())
    assert.equal(summary.profile, PROFILE)
    assert.deepEqual(Object.keys(summary.groups).sort(), [...GROUPS].sort())
    for (const group of GROUPS) {
      const entry = summary.groups[group]
      assert.equal(entry.group, group)
      assert.equal(entry.count, PAIRS)
      assert.equal(entry.pairs.length, PAIRS)
      assert.deepEqual(entry.pairs[0], [1, 101])
      assert.deepEqual(entry.pairs[89], [90, 190])
      assert.deepEqual(entry.p95, { slot0: 86, slot1: 186 })
      assert.equal(entry.ratio, 186 / 86)
      assert.equal(entry.spread, 186 / 86)
      assert.equal(entry.slower, 'slot1')
      assert.equal(entry.faster, 'slot0')
      assert.deepEqual(entry.windows.map((w) => [w.from, w.to, w.p95.slot0, w.p95.slot1]),
        [[0, 30, 29, 129], [30, 60, 59, 159], [60, 90, 89, 189]])
      assert.equal(entry.order.slot1First.count, 45)
      assert.equal(entry.order.slot0First.count, 45)
      assert.deepEqual(entry.order.slot1First.p95, { slot0: 85, slot1: 185 })
      assert.deepEqual(entry.order.slot0First.p95, { slot0: 86, slot1: 186 })
      for (const key of ['gate', 'pass', 'verdict', 'ok']) assert.equal(key in entry, false)
    }
  })

  test('readPaired 拒绝：缺件、重复、畸形、拼接、NaN、非正、错结构', () => {
    const pairs = makePairs()
    rejects(() => readPaired(tap([['NN', pairs], ['CC', pairs]])), 'PAIRED_GROUP_MISSING')
    rejects(() => readPaired(tap([['NN', pairs], ['NN', pairs], ['CC', pairs], ['NC', pairs]])), 'PAIRED_DUPLICATE_GROUP')
    rejects(() => readPaired(tap(GROUPS.map((g) => [g, pairs]), ['    # {"profile":"074-paired-v1","group":"NN","pairs":[[1,2],}'])), 'PAIRED_MALFORMED')
    rejects(() => readPaired(tap([['NN', pairs]], [line('CC', pairs) + line('NC', pairs)])), 'PAIRED_MALFORMED')
    rejects(() => readPaired(tap(GROUPS.map((g) => [g, pairs]), ['    # {"profile":"074-paired-v1","group":"NN","pairs":[[NaN,1]]}'])), 'PAIRED_MALFORMED')
    rejects(() => readPaired('not a buffer'), 'PAIRED_INPUT_TYPE')
    const bad = (mutate) => {
      const next = makePairs()
      mutate(next)
      return tap(GROUPS.map((g) => [g, g === 'NN' ? next : pairs]))
    }
    rejects(() => readPaired(bad((p) => { p[0][1] = 'NaN' })), 'PAIRED_VALUE_INVALID')
    rejects(() => readPaired(bad((p) => { p[0][0] = 0 })), 'PAIRED_VALUE_INVALID')
    rejects(() => readPaired(bad((p) => { p[0][1] = -1 })), 'PAIRED_VALUE_INVALID')
    rejects(() => readPaired(bad((p) => { p[0] = [1, 2, 3] })), 'PAIRED_PAIR_SHAPE')
    rejects(() => readPaired(bad((p) => { p[0] = 1 })), 'PAIRED_PAIR_SHAPE')
    rejects(() => readPaired(bad((p) => { p.pop() })), 'PAIRED_PAIR_COUNT')
    rejects(() => readPaired(tap(GROUPS.map((g) => [g === 'NC' ? 'XX' : g, pairs]))), 'PAIRED_UNKNOWN_GROUP')
    rejects(() => readPaired(Buffer.from([
      'TAP version 13',
      '    # ' + JSON.stringify({ profile: PROFILE, group: 'NN', pairs, extra: 1 }),
      line('CC', pairs), line('NC', pairs), '',
    ].join('\n'), 'utf8')), 'PAIRED_SHAPE')
  })
}

test('同版差异与两槽方向分开核对，交换顺序不掩盖慢槽', () => {
  const values = tap([
    ['NN', makePairs().map(([a, b]) => [b, a])],
    ['CC', makePairs().map(([a]) => [a, a])],
    ['NC', makePairs()],
  ])
  const { NN, CC, NC } = readPaired(values).groups
  assert.equal(NN.spread, NC.spread)
  assert.equal(NN.ratio, 86 / 186)
  assert.equal(NN.slower, 'slot0')
  assert.equal(CC.spread, 1)
  assert.equal(CC.slower, 'tie')
  assert.equal(CC.faster, 'tie')
})

registerTests(readFileSync(new URL('./r6researchSuite.ts', import.meta.url)))
