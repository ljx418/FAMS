// A separate Prisma experiment, not a new score for either history suite.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export function projectionProbe(suite) {
  assert.equal(createHash('sha256').update(suite).digest('hex'),
    'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92')
  // Reuse only the pinned synthetic catalog, clients and cross-connection write guard.
  function block(from, to) {
    const start = suite.indexOf(from), end = suite.indexOf(to, start)
    assert(start >= 0 && end > start)
    return suite.slice(start, end)
  }
  const setup = [
    block('import assert', 'import Fastify'),
    block('export async function runResearchMatrix', '  const { canonical'),
    "  const { detailSha256 } = await load('C', 'services/portfolio-backtest/portfolioArchive')\n",
    block('  const { prisma: oldDb }', '  const oldApp'),
    '  test.after(async () => {\n',
    block('    await oldDb.$disconnect()', '  const { operationService: old }'),
    block('  for (const client of [oldDb, db])', '  function fixture('),
    block('  const sourceHash =', '  const receipts:'),
    block('  const legacy = [', '  const legacyDigests'),
    block('  // Cross-connection write ledger.', '  const get = (app: typeof oldApp'),
  ].join('')
  assert(!setup.includes('  test('))
  return setup + `
  test('274 paired Operation projection on synthetic history only', async t => {
    assert.equal(mode, 'src')
    const before = await writes()
    const select = { id: true, userId: true, status: true, resultJson: true } as const
    for (const row of legacy.slice(1)) {
      const { id, type, status, resultJson } = row
      const where = { id, userId: access.userId, type }
      const expected = { id, userId: access.userId, status, resultJson }
      const full = () => db.operation.findFirst({ where })
      const projected = () => db.operation.findFirst({ where, select })
      for (const other of [{ ...where, userId: 'other' }, { ...where, type: legacy[0].type }, { ...where, id: 'missing' }]) {
        assert.equal(await db.operation.findFirst({ where: other }), null)
        assert.equal(await db.operation.findFirst({ where: other, select }), null)
      }
      const all = await full()
      assert.ok(all)
      assert.ok(Object.keys(all).length > Object.keys(expected).length)
      assert.deepEqual({ id: all.id, userId: all.userId, status: all.status, resultJson: all.resultJson }, expected)
      assert.deepEqual(await projected(), expected)
      const pairs: number[][] = []
      for (let i = 0; i < 90; i++) {
        const elapsed: number[] = []
        const values: unknown[] = []
        for (const side of i % 2 ? [1, 0] : [0, 1]) {
          const start = process.hrtime.bigint()
          const value = side === 0 ? await full() : await projected()
          elapsed[side] = Number(process.hrtime.bigint() - start)
          values[side] = value
        }
        assert.deepEqual(values[0], all)
        assert.deepEqual(values[1], expected)
        pairs.push(elapsed)
      }
      t.diagnostic(JSON.stringify({ probe: '274', id, status, columns: [Object.keys(all).length, Object.keys(select).length],
        jsonBytes: [all, expected].map(v => Buffer.byteLength(JSON.stringify(v))), pairsNs: pairs }))
    }
    await assertNoWrites(t, before)
  })
}
`
}

export function projectionStats(bytes) {
  const records = bytes.toString().split(/\r?\n/).filter(line => line.startsWith('# {'))
    .map(line => JSON.parse(line.slice(2)))
  const groups = records.filter(row => row.probe === '274')
  assert.deepEqual(groups.map(row => [row.id, row.status]), [['v3', 'completed'], ['v4', 'partial']])
  const guard = records.filter(row => row.gate === '274 paired Operation projection on synthetic history only')
  assert.equal(guard.length, 1)
  assert.deepEqual(guard[0].ledger, [0, 0])
  assert.equal(guard[0].versions.length, 2)
  assert.equal(guard[0].versions[0], guard[0].versions[1])
  const quantile = (values, p) => values.sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]
  return groups.map(({ id, columns, jsonBytes, pairsNs: pairs }) => {
    assert.deepEqual(columns, [27, 4])
    assert.equal(pairs.length, 90)
    for (const pair of [jsonBytes, ...pairs]) {
      assert(Array.isArray(pair) && pair.length === 2 && pair.every(v => Number.isSafeInteger(v) && v > 0))
    }
    const at = p => [0, 1].map(i => quantile(pairs.map(pair => pair[i]), p))
    const faster = pairs.filter(([full, projected]) => projected < full).length
    const medianRatio = quantile(pairs.map(([full, projected]) => projected / full), 0.5)
    return { id, columns, jsonBytes, faster, medianRatio, p50Ns: at(0.5), p95Ns: at(0.95) }
  })
}
