import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { inspect, layers, plan } from './matrix.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file))

export function audit(spec, batch) {
  assert.match(batch, /^matrix-\d{2}$/)
  const dir = spec.root + '/' + batch
  assert.equal(fs.realpathSync(dir), dir)
  const report = read(dir + '/result.json')
  const id = sha(JSON.stringify({ layers, rows: spec.rows }))
  assert.equal(report.id, id)
  assert.deepEqual(report.layers, layers)
  assert.equal(report.results.length, spec.rows.length)
  assert.deepEqual(fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)).sort(),
    spec.rows.map(r => r.num + '.json'))
  const series = {}
  const units = new Set()
  const rawDigests = []
  let peak = 0
  const failures = []
  for (const [i, row] of spec.rows.entries()) {
    const { unit, state, kib, receipt } = read(dir + '/' + row.num + '.json')
    assert.match(unit, /^fams-d47f-e48-g6-\d{3}-\d{8}T\d{6}Z-\d+$/)
    assert(unit.startsWith('fams-d47f-e48-g6-' + row.num + '-'))
    assert(!units.has(unit))
    units.add(unit)
    assert(kib > 0 && kib < 125000)
    assert.match(state, /^MainPID=0$/m)
    assert.match(state, /^ControlGroup=$/m)
    assert.match(state, /^ActiveState=inactive$/m)
    const bytes = fs.readFileSync(dir + '/' + unit + '.log.pipe')
    const raw = bytes.toString('utf8')
    assert(raw.includes('Main processes terminated with: code=exited/status=' + receipt.exit + '\n'))
    assert.match(raw, /^Memory swap peak: 0B$/m)
    const actual = inspect(row, bytes, unit, receipt.exit, receipt.peak)
    assert.deepEqual(receipt, actual)
    assert.deepEqual(report.results[i], actual)
    if (!actual.ok) failures.push({ num: row.num, test: row.test, exit: receipt.exit })
    const s = series[row.cls] ??= { files: 0, expected: 0, passed: 0, failed: 0, skipped: 0, cancelled: 0, todo: 0 }
    s.files++
    s.expected += actual.expected
    s.passed += actual.pass
    s.failed += actual.fail
    s.skipped += actual.skipped
    s.cancelled += actual.cancelled
    s.todo += actual.todo
    peak = Math.max(peak, actual.peak)
    rawDigests.push(actual.raw)
  }
  assert.equal(report.ok, failures.length === 0)
  return { schema: 'G6_MATRIX_AUDIT_1', id, layers, units: units.size, series, peak, failures,
    receiptIndex: sha(rawDigests.join('\n') + '\n'), rawDigests, ok: report.ok }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch] = process.argv
  const result = audit(plan(work, space), batch)
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
}
