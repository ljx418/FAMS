import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { inspect, layers, plan } from './matrix.mjs'

// Replay an actual retired unit. Nothing here starts a service or writes any log.
const [, , work, space, batch] = process.argv
const spec = plan(work, space)
assert.match(batch, /^matrix-\d{2}$/)
const dir = spec.root + '/' + batch
const row = spec.rows[0]
const { unit, receipt } = JSON.parse(fs.readFileSync(dir + '/001.json'))
assert.match(unit, /^fams-d47f-e48-g6-001-\d{8}T\d{6}Z-\d+$/)
const raw = fs.readFileSync(dir + '/' + unit + '.log.pipe', 'utf8')
const run = (log, id = unit, exit = 0) => inspect(row, Buffer.from(log), id, exit, receipt.peak)
test('exact replay', () => assert.deepEqual(run(raw), receipt))
test('ordinary nonzero exit', () => assert.equal(run(raw, unit, 1).ok, false))
test('foreign unit', () => assert.throws(() => run(raw, 'foreign')))
for (const [name, before, after] of [
  ['wrong backend', layers.C, layers.N],
  ['wrong UI', layers.uiC, layers.uiN],
  ['wrong ledger', layers.ledger, layers.config],
  ['missing swap receipt', '"swapPeakBytes":0', '"missing":0'],
  ['high memory event', '"high":0', '"high":1'],
  ['missing G5 source', 'g5-src count=3', 'g5-src count=2'],
  ['duplicate TAP', '# tests ', '# tests 1\n# tests '],
  ['storage', 'TAP version', 'SQLITE_FULL\nTAP version'],
]) {
  test(name, () => {
    const tampered = raw.replaceAll(before, after)
    assert.notEqual(tampered, raw)
    assert.throws(() => run(tampered))
  })
}
for (const key of ['fail', 'cancelled', 'todo', 'skipped']) {
  test(key, () => assert.equal(run(raw.replace('# ' + key + ' 0', '# ' + key + ' 1')).ok, false))
}
test('short TAP', () => assert.equal(run(raw.replace('# tests ' + row.expected, '# tests 0')).ok, false))
