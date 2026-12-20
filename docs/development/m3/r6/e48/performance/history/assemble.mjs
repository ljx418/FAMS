import assert from 'node:assert/strict'
import fs from 'node:fs'
import { file, read, inputs, pin, sha, emit } from './files.mjs'

const [, , host, prev, captured, out] = process.argv
assert.equal(process.argv.length, 6)
const report = JSON.parse(read(captured + '/capture-manifest.json', '963667e7a986aaf1634e091f16046f17c0355574c3fffb4e7edb2a48e5d18654'))
const original = JSON.parse(read(host + '/capture-01/capture-manifest.json',
  '40e43dc238913a62056f20fee68b5cbda28fdfed098e8b02a0844c85c29ba355'))
assert.equal(report.phase, 'e48-compile-capture')
assert.deepEqual([report.inputs, report.emitted], [404, 1700])
assert.equal(report.rowsSha256, original.rowsSha256)
assert.deepEqual(report.leaseRewritten, original.leaseRewritten)
for (const [name, record] of Object.entries(original.changes)) {
  assert.deepEqual(report.changes[name], record)
  read(captured + '/' + name, record.sha256)
}
const delta = Object.keys(report.changes).filter(n => !original.changes[n]).sort()
assert.deepEqual(delta, ['.d.ts.map', '.js', '.js.map'].map(s => file + s))
const files = inputs(host + '/host-v1', 'e2c512980cd08d7059c2c999585ec0388d7bf8ba5f14b763215d5dc6a75d20a0')
assert.equal(files.size, 23)
const rowsHash = '5ab7a8626d00b48efdef452c680747ae9b475706243f354a508353430f8ddb73'
const rows = JSON.parse(read(prev + '/rows.json', rowsHash))
const lookup = new Map(rows.map(r => [r.path, r]))
assert.equal(rows.length, 3123)
assert.equal(lookup.size, rows.length)
const changes = []
for (const name of delta) {
  const r = lookup.get('backend/dist/' + name)
  assert.deepEqual([r.N, r.R, r.forward, r.rollback], [null, null, 'create', 'remove'])
  const { sha256, bytes, previousSha256 } = report.changes[name]
  assert.equal(r.C.sha256, previousSha256)
  const data = read(captured + '/' + name, sha256)
  assert.equal(data.length, bytes)
  assert(!files.has('root:build.ready/' + name))
  files.set('root:build.ready/' + name, data)
  changes.push({ name, from: r.C, to: pin(data) })
  r.C = pin(data)
}
const ledger = 'root:C/backend/tests/retire19/rows.json'
assert(files.has(ledger))
const updated = Buffer.from(JSON.stringify(rows))
files.set(ledger, updated)
const layers = {}
for (const role of ['N', 'C', 'R']) {
  const entries = rows.filter(row => row[role] && row.path.startsWith('backend/dist/'))
  entries.sort((a, b) => {
    const left = a.path.split('/'), right = b.path.split('/')
    const i = left.findIndex((s, n) => s !== right[n])
    return i < 0 ? 0 : left[i] < right[i] ? -1 : 1
  })
  const lines = entries.map(row => ['F', row.path.slice(13), row[role].sha256, row[role].bytes].join('\t'))
  layers[role] = { files: entries.length, bytes: entries.reduce((n, row) => n + row[role].bytes, 0),
    digest: sha(lines.join('\n') + '\n') }
}
assert.equal(layers.N.digest, '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c')
assert.equal(layers.C.files, 2042)
assert.equal(layers.R.files, 2706)

assert.equal(layers.R.digest, 'deeb4bb4b7afef2fe3c41ebe98e0a135010c7c7b0c00c23bbf72f3ba85e57e7b')
const runner = read(prev + '/entry.sh', 'c5cbf09e7bb062833370ccc5f88dfadabdcda0393117719d208256be051fc26f').toString()
assert.equal(runner.split(rowsHash).length, 2)
assert.equal(runner.split('1113999').length, 2)
const script = runner.replace(rowsHash, sha(updated)).replace('1113999', String(updated.length))
const extras = {
  'wall-clock.ts': read(prev + '/wall-clock.ts', '4b604e818ed8dce6c1b1c3510e16393b189bea10f4419f262b58b90123c54bfe'),
  'r6journeyResearch.test.ts': read(prev + '/r6journeyResearch.test.ts', 'eaa57ad9ccb2f9d388e0dfc7ad7429eb42eadea0591b07131c9d15a4f3e01b60'),
  'entry.sh': Buffer.from(script),
}
const receipt = { phase: 'E48-history', previous: rowsHash, rows: pin(updated), layers,
  changes, files: files.size, payload: emit(out, files), runner: {} }
for (const [name, data] of Object.entries(extras)) {
  fs.writeFileSync(out + '/' + name, data, { flag: 'wx', mode: 0o400 })
  receipt.runner[name] = sha(read(out + '/' + name, sha(data)))
}
fs.linkSync(out + '/payload/' + ledger.replace(':', '/'), out + '/rows.json')
receipt.runner['rows.json'] = sha(read(out + '/rows.json', sha(updated)))
fs.writeFileSync(out + '/receipt.json', JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o400 })
console.log(JSON.stringify(receipt))
