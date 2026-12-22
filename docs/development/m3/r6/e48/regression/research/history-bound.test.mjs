// history-bound.test.mjs —— P26：974 片段与统计读取的文本核与反例；只生成不执行。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { boundProbe, boundStats, ORDERS, ROUNDS, TEST_NAME } from './history-bound.mjs'

const SUITE_SHA = 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'
const suite = () => readFileSync(new URL('./r6researchSuite.ts', import.meta.url), 'utf8')

const rows = () => {
  const list = []
  for (let i = 0; i < ROUNDS; i++) list.push([i, i % ORDERS.length, 1000 + i, 900 + i, 800 + i])
  return list
}
const group = (id, status, patch) => ({ probe: '974', id, status, columns: [27, 4, 4], rounds: rows(), ...patch })
const gate = patch => ({ gate: TEST_NAME, ledger: [0, 0], versions: [7, 7],
  rows: 'a'.repeat(64), pools: [[0, 0], [0, 0]], ...patch })
const tap = records => ['TAP version 13', ...records.map(record => '# ' + JSON.stringify(record)),
  'ok 1 - 974'].join('\n') + '\n'
const good = () => tap([group('v3', 'completed'), group('v4', 'partial'), gate()])
const withRounds = mutate => {
  const list = rows()
  mutate(list)
  return tap([group('v3', 'completed', { rounds: list }), group('v4', 'partial'), gate()])
}
const rejected = (build, label) => assert.throws(() => boundStats(Buffer.from(build(), 'utf8')), '应拒绝: ' + label)
const withGate = patch => tap([group('v3', 'completed'), group('v4', 'partial'), gate(patch)])

test('P26 片段：只生成一个 974 用例并复用 274 准备段', () => {
  const source = suite()
  assert.equal(createHash('sha256').update(source).digest('hex'), SUITE_SHA, '套件摘要')
  const text = boundProbe(source)
  assert.equal(text.split('  test(').length - 1, 1, '只生成一个用例')
  assert.ok(text.includes("  test('" + TEST_NAME + "', async t => {"), '用例名')
  assert.ok(!text.includes("test('274"), '不保留 274 用例')
  for (const needle of [
    "assert.equal(mode, 'src')",
    'const before = await writes()',
    'db.operation.findFirst({ where })',
    'db.operation.findFirst({ where, select })',
    'db.$queryRaw<Array<Record<string, unknown>>>`',
    'FROM "Operation"',
    'LIMIT 1`',
    'WHERE "id" = ${rowId} AND "userId" = ${userId} AND "type" = ${rowType}',
    'process.hrtime.bigint()',
    'assert.deepEqual(columns, [27,4,4])',
    "probe: '974'",
    'await assertNoWrites(t, before)',
    "{ ...where, userId: 'other' }",
    "{ ...where, id: 'missing' }",
  ]) assert.ok(text.includes(needle), '缺少: ' + needle)
  const body = text.slice(text.indexOf("  test('" + TEST_NAME + "'"))
  assert.equal(body.split('t.diagnostic(').length - 1, 1, '每组只输出一次诊断')
  for (const forbidden of ['$queryRawUnsafe', '$executeRaw', 'db.operation.update', 'db.operation.create',
    'db.operation.upsert', 'db.operation.delete', 'db.operation.createMany', 'db.operation.updateMany',
    'db.operation.deleteMany', 'new PrismaClient', 'import ', 'JSON.stringify(resultJson', 'JSON.parse(',
    'Buffer.from(resultJson', 'UPDATE "Operation"', 'INSERT INTO "Operation"', 'DELETE FROM "Operation"']) {
    assert.ok(!body.includes(forbidden), '用例内不得出现: ' + forbidden)
  }
  assert.ok(!/resultJson\s*=[^=]/.test(body), '用例内不得改写 resultJson')
  for (const original of [
    'const select = { id: true, userId: true, status: true, resultJson: true } as const',
    'const { id, type, status, resultJson } = row',
    'assert.deepEqual({ id: all.id, userId: all.userId, status: all.status, resultJson: all.resultJson }, expected)',
    'assert.deepEqual(projected, expected)',
    'assert.deepEqual(direct, expected)',
  ]) assert.ok(body.includes(original), '缺少原文: ' + original)
})

test('P26 片段拒绝：改动套件即拒绝', () => {
  const source = suite()
  assert.throws(() => boundProbe(source + '\n'), '尾部多换行')
  assert.throws(() => boundProbe(source.slice(0, -1)), '缺尾字节')
  assert.throws(() => boundProbe(source.replace("status:'completed'", "status:'done'")), '内容被改')
  assert.throws(() => boundProbe(''), '空串')
  assert.throws(() => boundProbe(null), '非字符串')
})

test('P26 boundStats 正例：两组与恰一零写见证', () => {
  const result = boundStats(Buffer.from(good(), 'utf8'))
  assert.equal(result.length, 2)
  assert.deepEqual(result.map(row => [row.id, row.status]), [['v3', 'completed'], ['v4', 'partial']])
  for (const row of result) {
    assert.deepEqual(row.columns, [27, 4, 4])
    assert.equal(row.p50Ns.length, 3)
    assert.equal(row.p95Ns.length, 3)
    assert.ok(row.p50Ns.every(v => Number.isSafeInteger(v) && v > 0))
    assert.ok(row.p95Ns.every(v => Number.isSafeInteger(v) && v > 0))
    assert.equal(row.fasterThanA, ROUNDS)
    assert.equal(row.fasterThanB, ROUNDS)
    assert.deepEqual(row.p50Ns, [1044, 944, 844])
    assert.deepEqual(row.p95Ns, [1085, 985, 885])
    assert.deepEqual(row.fasterByPosition, [30, 30, 30])
    assert.equal(row.fasterByPosition.reduce((sum, value) => sum + value, 0), row.fasterThanA)
    assert.equal(row.medianRatio.dOverA, 844 / 1044)
    assert.equal(row.medianRatio.dOverB, 844 / 944)
  }
  const uneven = boundStats(Buffer.from(withGate({ pools: [[3, 0], [0, 12]] }), 'utf8'))
  assert.equal(uneven.length, 2, '池计数不相等仍接受')
})

test('P26 boundStats 反例：形状、组序、排列、轮次、值域、漏样、截断、版本、事件、摘要', () => {
  rejected(() => tap([group('v3', 'completed'), gate()]), '缺一组')
  rejected(() => tap([group('v3', 'completed'), group('v3', 'completed'), group('v4', 'partial'), gate()]), '重复组')
  rejected(() => tap([group('v4', 'partial'), group('v3', 'completed'), gate()]), '组序错')
  rejected(() => tap([group('v3', 'partial'), group('v4', 'partial'), gate()]), '状态错')
  rejected(() => tap([group('v3', 'completed', { columns: [27, 4] }), group('v4', 'partial'), gate()]), '列数错')
  rejected(() => tap([group('v3', 'completed', { jsonBytes: [1, 2] }), group('v4', 'partial'), gate()]), '多余键')
  rejected(() => withRounds(list => list.pop()), '少一轮')
  rejected(() => withRounds(list => list.push(list[0])), '多一轮')
  rejected(() => withRounds(list => list.splice(10, 1)), '漏样')
  rejected(() => withRounds(list => { list[1] = [0, 0, 1001, 901, 801] }), '重复序号')
  rejected(() => withRounds(list => { list[3] = [3, 4, 1003, 903, 803] }), '排列错')
  rejected(() => withRounds(list => { for (let i = 6; i < 12; i++) list[i] = [i, 0, 1000 + i, 900 + i, 800 + i] }), '排列不均')
  rejected(() => withRounds(list => { list[5][2] = 0 }), '零时长')
  rejected(() => withRounds(list => { list[5][3] = -1 }), '负时长')
  rejected(() => withRounds(list => { list[5][4] = 1.5 }), '小数时长')
  rejected(() => withRounds(list => { list[5][2] = '1000' }), '字符串值')
  rejected(() => withRounds(list => { list[7] = list[7].slice(0, 4) }), '行宽不足')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial')]), '缺见证')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate(), gate()]), '两份见证')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate({ ledger: [0, 1] })]), '事件变化')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate({ versions: [7, 8] })]), '版本不等')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate({ rows: 'zz' })]), '摘要非十六进制')
  rejected(() => withGate({ versions: [null, null] }), '版本空')
  rejected(() => withGate({ versions: ['7', '7'] }), '版本字符串')
  rejected(() => withGate({ versions: [0, 0] }), '版本非正')
  rejected(() => withGate({ versions: [7.5, 7.5] }), '版本小数')
  rejected(() => withGate({ versions: [7] }), '版本缺项')
  rejected(() => withGate({ pools: [[0, 0], [0, -1]] }), '池负计数')
  rejected(() => withGate({ pools: [[0, 1.5], [0, 0]] }), '池小数')
  rejected(() => withGate({ pools: [['0', 0], [0, 0]] }), '池字符串')
  rejected(() => withGate({ pools: [[0, 0]] }), '池缺行')
  rejected(() => withGate({ pools: [[0, 0, 0], [0, 0]] }), '池多列')
  rejected(() => withGate({ pools: [null, null] }), '池空')
  rejected(() => withGate({ extra: 1 }), '见证多余键')
  rejected(() => withGate({ pools: undefined }), '见证缺键')
  rejected(() => withGate({ rows: null }), '摘要非字符串')
  rejected(() => withGate({ rows: ['a'.repeat(64)] }), '摘要为数组')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate(),
    { probe: '9740', id: 'v9', status: 'completed', columns: [27, 4, 4], rounds: rows() }]), '额外伪组')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'), gate(),
    { gate: 'other gate', ledger: [0, 0] }]), '多余见证名')
  rejected(() => tap([gate(), group('v3', 'completed'), group('v4', 'partial')]), '见证在组前')
  rejected(() => tap([group('v3', 'completed'), gate(), group('v4', 'partial')]), '见证夹在组间')
  rejected(() => tap([group('v3', 'completed'), group('v4', 'partial'),
    { ...gate(), probe: '974', id: 'v3', status: 'completed', columns: [27, 4, 4], rounds: rows() }]), '组兼见证')
  rejected(() => 'TAP version 13\n# {"probe":"974"\nok 1 - 974\n', '截断行')
})
