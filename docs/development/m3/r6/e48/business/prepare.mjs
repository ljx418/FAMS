// Derive test instruments from the fixed H4 driver. No live host or DB access.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, pin, sha } from '../integration/plan.mjs'

const [h4, tools, output] = process.argv.slice(2)
assert.equal(process.argv.length, 5, 'expected: H4-tools E48-tools fresh-output')
const here = fileURLToPath(new URL('.', import.meta.url))
const original = read(h4 + '/plan-a-attached.mjs', '7fb1169181b4b83c5588fb3d1de591830aa4247b9b916a797edc6ce7bfe6f870').toString()
const checks = read(h4 + '/plan-a-predicates.mjs', '0f1780063d02ea46585a7f26ce1aff774aa2ca30350922533d0ee552ab47924d')
const h2 = read(tools + '/e48-h2.mjs', '371c7231fcd1ac527a407cf124b5c0dc8716e50d65db6abee1b482411ca3a534').toString()
read(tools + '/e48-control-predicates-v3.mjs', '435c7b5a222b1465d91459f7ba8d9bd0c84fbedd20c290f379b6c533a452e19c')
const observer = read(path.join(here, '../host/storage-observer.mjs'),
  'd314f3e5fdc736ff3cdc850974bc8a7d402a14a84f8e18e685d8c9436a10f6b4')
function once(text, from, to) {
  const parts = text.split(from)
  assert.equal(parts.length, 2, from)
  return parts.join(to)
}
let driver = "import { inspectAccountStorage } from './storage-observer.mjs'\n" + original
function change(a, b) { driver = once(driver, a, b) }
function block(start, stop, replacement) {
  const a = driver.indexOf(start), b = driver.indexOf(stop, a + 1)
  assert(a > 0 && b > a)
  change(driver.slice(a, b), replacement + '\n')
}
block('function readPlatformStorage(', '// —— 合成观察源', `function readPlatformStorage(dbPath) {
  const db = openObserver(dbPath)
  try { return inspectAccountStorage(db) } finally { db.close() }
}`)
block('  const repoModule = await import(', '  // —— 启动前', '')
for (const field of ['before', 'after']) {
  change('evaluateStorageStructure(storage.' + field + ', repoModule.accountStorageSql)', 'storage.' + field)
}
change('const expectationReady = Object.values(result.calibration).every((v) => v === true)',
  `const { callsCount, ...checks } = result.calibration
          const expectationReady = callsCount === 3 && Object.values(checks).every(v => v === true)`)
change('measureChange(before, afterPreflight)', 'measureChange(afterHistory, afterPreflight)')
change('  let contractOk = storage.afterStructure.ok === true',
  `  let contractOk = storage.afterStructure.ok === true && storage.afterStructure.layout === 'prisma'`)
change('      const before = snapshot(obs)', `      result.attachedStorage = inspectAccountStorage(obs)
      const before = snapshot(obs)`)
change('      let cellOk = result.historyOk === true', `      let cellOk = result.historyOk === true
        && result.attachedStorage.ok === true && result.attachedStorage.layout === storage.afterStructure.layout`)
// Keep the original 13 required tables and inspect every other synthetic table,
// including those with composite primary keys. Hash rows without exposing contents.
block('    const parts = []', "    obs.exec('COMMIT')", `    const parts = []
    const names = obs.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
    for (const t of [...new Set([...TABLES, ...names.map(n => n.name)])].sort()) {
      assert.match(t, /^[a-zA-Z_][a-zA-Z0-9_]*$/)
      const statement = obs.prepare('SELECT * FROM "' + t + '"')
      statement.setReadBigInts(true)
      const rows = statement.all().map(row => sha(JSON.stringify(row, (key, v) =>
        typeof v === 'bigint' ? { integer: v.toString() } : v))).sort()
      out.counts[t] = rows.length
      parts.push(t + ':' + sha(JSON.stringify(rows)))
    }`)
change('  return out\n}\n// /proc/', `  assert.equal(out.error, null)
  assert.ok(Number.isSafeInteger(out.dataVersion) && out.digest)
  return out
}
// /proc/`)
change("/work/e48-tools/e48-h2.mjs", "/work/e48-tools/observed-h2.mjs")
const sig = 'export async function thsFlow({ base, dbPath, holdId, key, version, settleAttempts = 15 }) {'
const observed = once(h2, sig, `export async function thsFlow({ base, dbPath, holdId, key, version, settleAttempts = 15, record }) {
  const http = (...args) => record(() => originalHttp(...args))`)
// Only instrument the local POST sequence and settlement lookups in thsFlow.
// Other helpers stay on the original HTTP function. No replacement responses.
const instrument = once(observed, 'export async function thsFlow(',
  'const originalHttp = http\nexport async function thsFlow(')
change("        const ths = await h2.thsFlow({ base: BASE, dbPath: DB, holdId: HOLD, key: key + '-ths', version: 'C' })",
`        result.observedPosts = []
        const record = async send => {
          const last = snapshot(obs)
          const actual = await send()
          const change = measureChange(last, snapshot(obs))
          if (actual.method === 'POST') result.observedPosts.push({ path: actual.path, status: actual.status, change })
          return actual
        }
        const ths = await h2.thsFlow({ base: BASE, dbPath: DB, holdId: HOLD, key: key + '-ths', version: 'C', record })`)
change('          const proj = await projectionsFor(ths.id, predicates.extractHtmlReviewId)',
`          const beforeReads = snapshot(obs)
          const proj = await projectionsFor(ths.id, predicates.extractHtmlReviewId)
          result.projectionReadChange = measureChange(beforeReads, snapshot(obs))`)
change('        cellOk = cellOk && result.tonghuashun.flow.ok === true',
`        const posts = result.observedPosts
        cellOk = cellOk && result.tonghuashun.flow.ok === true
          && result.projectionReadChange?.zeroWrite === true && posts.length === 5
          && posts[3].change.zeroWrite === true && posts[4].change.zeroWrite === true`)
change('      markers: markers(detail.text) },',
`      auditDenied: deepFind(detail.json, 'volatilityAudit')?.denied ?? null,
      markers: markers(detail.text) },`)
const entries = { 'plan-a-attached-g6.mjs': driver, 'observed-h2.mjs': instrument,
  'storage-observer.mjs': observer, 'plan-a-predicates.mjs': checks }
fs.mkdirSync(output, { mode: 0o700 })
const receipts = {}
for (const [name, data] of Object.entries(entries)) {
  const file = path.join(output, name)
  fs.writeFileSync(file, data, { flag: 'wx', mode: 0o400 })
  receipts[name] = pin(read(file, sha(data)))
}
console.log(JSON.stringify(receipts))
