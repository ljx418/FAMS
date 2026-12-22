// history-bound.mjs —— P26：974 三臂配对，只在 C 的合成研究历史取数层；只生成文本，不执行查询。
import assert from 'node:assert/strict'
import { projectionProbe } from './history-projection.mjs'

export const TEST_NAME = '974 paired bound history read'
export const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
export const ROUNDS = 90
export const COLUMNS = [27, 4, 4]
const MARKER = "  test('274 paired Operation projection on synthetic history only'"

const BODY = [
  "  test('974 paired bound history read', async t => {",
  "    assert.equal(mode, 'src')",
  '    const before = await writes()',
  '    const select = { id: true, userId: true, status: true, resultJson: true } as const',
  '    const orders: number[][] = ' + JSON.stringify(ORDERS),
  '    for (const row of legacy.slice(1)) {',
  '      const { id, type, status, resultJson } = row',
  '      const where = { id, userId: access.userId, type }',
  '      const expected = { id, userId: access.userId, status, resultJson }',
  '      const full = () => db.operation.findFirst({ where })',
  '      const narrow = () => db.operation.findFirst({ where, select })',
  '      const rawRows = (rowId: string, userId: string, rowType: string) => db.$queryRaw<Array<Record<string, unknown>>>`',
  '        SELECT "id", "userId", "status", "resultJson" FROM "Operation"',
  '        WHERE "id" = ${rowId} AND "userId" = ${userId} AND "type" = ${rowType}',
  '        LIMIT 1`',
  '      const raw = async () => (await rawRows(id, access.userId, type))[0] ?? null',
  "      for (const other of [{ ...where, userId: 'other' }, { ...where, type: legacy[0].type },",
  "        { ...where, id: 'missing' }, { ...where, id: \"'\" + id + \"'\" }]) {",
  '        assert.equal(await db.operation.findFirst({ where: other }), null)',
  '        assert.equal(await db.operation.findFirst({ where: other, select }), null)',
  '        assert.equal((await rawRows(other.id, other.userId, other.type))[0] ?? null, null)',
  '      }',
  '      const all = await full()',
  '      const projected = await narrow()',
  '      const direct = await raw()',
  '      assert.ok(all)',
  '      assert.ok(projected && direct)',
  '      assert.deepEqual({ id: all.id, userId: all.userId, status: all.status, resultJson: all.resultJson }, expected)',
  '      assert.deepEqual(projected, expected)',
  '      assert.deepEqual(direct, expected)',
  '      const columns = [Object.keys(all).length, Object.keys(projected).length,',
  '        Object.keys(direct as Record<string, unknown>).length]',
  '      assert.deepEqual(columns, ' + JSON.stringify(COLUMNS) + ')',
  '      for (let n = 0; n < 3; n++) {',
  '        assert.deepEqual(await full(), all)',
  '        assert.deepEqual(await narrow(), expected)',
  '        assert.deepEqual(await raw(), expected)',
  '      }',
  '      const arms = [full, narrow, raw]',
  '      const group: number[][] = []',
  '      for (let i = 0; i < ' + ROUNDS + '; i++) {',
  '        const order = orders[i % ' + ORDERS.length + ']',
  '        const elapsed = [0, 0, 0]',
  '        const values: unknown[] = [null, null, null]',
  '        for (const arm of order) {',
  '          const start = process.hrtime.bigint()',
  '          const value = await arms[arm]()',
  '          elapsed[arm] = Number(process.hrtime.bigint() - start)',
  '          values[arm] = value',
  '        }',
  '        assert.deepEqual(values[0], all)',
  '        assert.deepEqual(values[1], expected)',
  '        assert.deepEqual(values[2], expected)',
  "        for (const ns of elapsed) assert(Number.isSafeInteger(ns) && ns > 0, '974 臂时长')",
  '        group.push([i, i % ' + ORDERS.length + ', elapsed[0], elapsed[1], elapsed[2]])',
  '      }',
  "      t.diagnostic(JSON.stringify({ probe: '974', id, status, columns, rounds: group }))",
  '    }',
  '    await assertNoWrites(t, before)',
  '  })',
  '}',
  '',
].join('\n')

export function boundProbe(suite) {
  const source = projectionProbe(suite)
  const parts = source.split(MARKER)
  assert.equal(parts.length, 2, '274 起点唯一')
  const setup = parts[0]
  assert(!setup.includes('  test('), '准备段不得含用例')
  return setup + BODY
}

export function boundStats(bytes) {
  const records = bytes.toString().split(/\r?\n/).filter(line => line.startsWith('# {'))
    .map(line => JSON.parse(line.slice(2)))
  const groups = records.filter(row => row.probe === '974')
  const guards = records.filter(row => row.gate === TEST_NAME)
  assert(!records.some(row => row.probe === '974' && row.gate === TEST_NAME), '974 组不得兼见证')
  assert.deepEqual(groups.map(row => [row.id, row.status]), [['v3', 'completed'], ['v4', 'partial']])
  assert.equal(guards.length, 1, '974 见证唯一')
  const guard = guards[0]
  assert(records.indexOf(guard) > records.indexOf(groups[groups.length - 1]), '974 见证须在两组之后')
  const extra = records.filter(row => !groups.includes(row) && !guards.includes(row))
  assert(extra.every(row => row.probe === undefined && row.gate === undefined), '974 额外伪组')
  assert.deepEqual(Object.keys(guard).sort(), ['gate', 'ledger', 'pools', 'rows', 'versions'])
  assert.deepEqual(guard.ledger, [0, 0])
  assert(Array.isArray(guard.versions) && guard.versions.length === 2, '974 版本形状')
  for (const version of guard.versions) assert(Number.isSafeInteger(version) && version > 0, '974 版本正整数')
  assert.equal(guard.versions[0], guard.versions[1], '974 版本相等')
  assert(typeof guard.rows === 'string', '974 摘要须为字符串')
  assert.match(guard.rows, /^[a-f0-9]{64}$/)
  assert(Array.isArray(guard.pools) && guard.pools.length === 2, '974 池形状')
  for (const pool of guard.pools) {
    assert(Array.isArray(pool) && pool.length === 2, '974 池宽')
    for (const count of pool) assert(Number.isSafeInteger(count) && count >= 0, '974 池计数')
  }
  const quantile = (values, p) => values.sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]
  return groups.map(row => {
    assert.deepEqual(Object.keys(row).sort(), ['columns', 'id', 'probe', 'rounds', 'status'])
    const { id, status, columns, rounds } = row
    assert.deepEqual(columns, COLUMNS)
    assert(Array.isArray(rounds) && rounds.length === ROUNDS, '974 轮次')
    for (const item of rounds) {
      assert(Array.isArray(item) && item.length === 5, '974 行宽')
      for (const value of item) assert(Number.isSafeInteger(value), '974 行值')
      for (const ns of item.slice(2)) assert(ns > 0, '974 臂时长')
    }
    assert.deepEqual(rounds.map(item => item[0]), Array.from({ length: ROUNDS }, (_, i) => i))
    const counts = ORDERS.map(() => 0)
    for (const item of rounds) {
      assert.equal(item[1], item[0] % ORDERS.length, '974 排列')
      counts[item[1]] += 1
    }
    assert.deepEqual(counts, ORDERS.map(() => ROUNDS / ORDERS.length))
    const arm = k => rounds.map(item => item[2 + k])
    const faster = k => rounds.filter(item => item[4] < item[2 + k]).length
    return {
      id, status, columns,
      p50Ns: [0, 1, 2].map(k => quantile(arm(k), 0.5)),
      p95Ns: [0, 1, 2].map(k => quantile(arm(k), 0.95)),
      fasterThanA: faster(0),
      fasterThanB: faster(1),
      medianRatio: { dOverA: quantile(rounds.map(item => item[4] / item[2]), 0.5),
        dOverB: quantile(rounds.map(item => item[4] / item[3]), 0.5) },
      fasterByPosition: [0, 1, 2].map(position => rounds
        .filter(item => ORDERS[item[1]].indexOf(2) === position && item[4] < item[2]).length),
    }
  })
}
