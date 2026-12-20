// Rebuild the host increment from the approved v4 payload and a strict capture.
// No discovery, database path, deployment action or in-place mode.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [prior, frozen, capture, entry, out] = process.argv.slice(2)
assert.equal(process.argv.length, 7, 'expected: v4-dir D-root capture-dir|- v4-runner new-output-dir')
const read = (p, expected) => {
  assert(fs.lstatSync(p).isFile())
  const b = fs.readFileSync(p)
  if (expected) assert.equal(sha(b), expected, path.basename(p))
  return b
}
const sha = b => createHash('sha256').update(b).digest('hex')
const pin = b => ({ sha256: sha(b), bytes: b.length })
const manifest = read(path.join(prior, 'files.txt'), '22414ae8f8079bf5f5212f8235871d7235f6c33f2d7a9ffb7a5756c1e7200cca')
const files = new Map()
for (const line of manifest.toString().trim().split('\n')) {
  const [hash, key] = line.split('  ')
  files.set(key, read(path.join(prior, 'payload', key.replace(':', '/')), hash))
}
assert.equal(files.size, 17)
const ledger = 'root:C/backend/tests/retire19/rows.json'
const oldRowsHash = 'c162cd57af22bb1165f16fcb4f0f94d87daaf8f718a2516cef2a7446357c2ba0'
assert.equal(sha(files.get(ledger)), oldRowsHash)
const rows = JSON.parse(files.get(ledger))
const byPath = new Map(rows.map(row => [row.path, row]))
assert.equal(byPath.size, 3123)
const host = 'platform/account-context/applicationHost'
for (const tree of ['N', 'C', 'rollback/N']) {
  read(path.join(frozen, tree, 'backend/src/' + host + '.ts'),
    '29b7ce5b3b26318bb5eade3b3e2dfc5659d51028586e937505dd2a8bc887166f')
}
const source = read(fileURLToPath(new URL('backend/src/' + host + '.ts', import.meta.url)),
  'adde7cadc7f9bc71f562c6676dff2bb56c030bef6f13271d7d0bd346c1102e15')
files.set('root:C/backend/src/' + host + '.ts', source)
if (capture === '-') {
  const payload = emit()
  assert.equal(payload, '4db5bc4e07efe97c32771b10c4733bd08aeeb9dad60ba8ca4f203d06ae8660d8')
  console.log(JSON.stringify({ files: files.size, payload }))
  process.exit(0)
}
const report = JSON.parse(read(path.join(capture, 'capture-manifest.json')))
assert.equal(report.phase, 'e48-compile-capture')
assert.equal(report.inputs, 404)
assert.equal(report.emitted, 1700)
assert.equal(report.rowsSha256, '6c938ecf2a365ba00041df223d1a12c96c3107ec2097c03674342061f61f7684')
const changed = new Map([
  [host + '.js', 'c5a78dc525e2495741db60a4a3adbb6dd19d31ddf5b2f810e13d52bfd89ff3c2'],
  [host + '.js.map', 'eadffcc785e3bd960d0416514b12f7f27ba817900a15a4778bbc18bc64f44f34']
])
const prefix = 'root:build.ready/'
const existing = [...files.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
assert.deepEqual(Object.keys(report.changes).sort(), [...existing, ...changed.keys()].sort())
for (const name of existing) {
  const bytes = read(path.join(capture, name), report.changes[name].sha256)
  assert.deepEqual(bytes, files.get(prefix + name))
  assert.deepEqual(pin(bytes), byPath.get('backend/dist/' + name).C)
}

for (const [name, digest] of changed) {
  const row = byPath.get('backend/dist/' + name)
  assert.deepEqual(row.N, row.R)
  const priorC = read(path.join(frozen, 'build.ready', name), row.C.sha256)
  const priorR = read(path.join(frozen, 'check13/rollback/N/backend/dist', name), row.R.sha256)
  assert.equal(report.changes[name].previousSha256, row.C.sha256)
  const c = read(path.join(capture, name), digest)
  assert.equal(c.length, report.changes[name].bytes)
  let r = c
  if (name.endsWith('.js')) {
    // Rollback retains the legacy JS packaging: exact same body, no map trailer.
    const suffix = '//# sourceMappingURL=applicationHost.js.map'
    assert.equal(row.C.bytes - row.R.bytes, suffix.length)
    assert.deepEqual(priorC, Buffer.concat([priorR, Buffer.from(suffix)]))
    assert(c.toString().endsWith(suffix))
    r = c.subarray(0, c.length - suffix.length)
  } else {
    assert.deepEqual(row.C, row.R)
  }
  files.set(prefix + name, c)
  files.set('assembled-R:' + name, r)
  row.C = pin(c)
  row.R = pin(r)
  row.forward = row.N.sha256 === row.C.sha256 ? 'equal' : 'replace'
  row.rollback = row.C.sha256 === row.R.sha256 ? 'equal' : 'replace'
}
files.set(ledger, Buffer.from(JSON.stringify(rows)))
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
let runner = read(entry, 'c260f919ca86b2814101d0e623f7727c4d436214faa6381017d8fc39646e7e6c').toString()
const newRows = pin(files.get(ledger))
for (const [from, to] of [[oldRowsHash, newRows.sha256], ['1113996', String(newRows.bytes)],
  ['E48_V4_LEDGER_INSTALLED', 'E48_HOST_LEDGER_INSTALLED']]) {
  assert.equal(runner.split(from).length, 2)
  runner = runner.replace(from, to)
}
const receipt = { layers, rows: newRows, files: files.size, payload: emit(), entry: sha(runner) }
function emit() {
  const build = [...files.keys()].sort().map(k => sha(files.get(k)) + '  ' + k).join('\n') + '\n'
  fs.mkdirSync(out, { mode: 0o700 })
  for (const [key, buf] of files) write('payload/' + key.replace(':', '/'), buf)
  write('files.txt', build)
  return sha(build)
}
function write(rel, data) {
  const p = path.join(out, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, data, { flag: 'wx', mode: 0o600 })
  assert.equal(sha(read(p)), sha(data))
}
write('entry.sh', runner)
write('receipt.json', JSON.stringify(receipt, null, 2) + '\n')
console.log(JSON.stringify(receipt))
