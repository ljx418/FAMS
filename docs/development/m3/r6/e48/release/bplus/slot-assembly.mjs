// Build a bounded overlay for the original empty-root installer. No host writes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { read, sha } from '../../integration/plan.mjs'
import { buildPlan } from './candidate-plan.mjs'
import { S1_DELTA_SHA, S1_EXPECTED, S1_SEALED_FILES, s1DeltaDigest } from './s1-assembly.mjs'

const prior = 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d'
const target = 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858'
const order = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0

// Only the changed rows leave the host-side planner. The kit contains the base.
export function deltaOf(original, rows) {
  const base = new Map(original.map(row => [row.path, row]))
  const remove = new Set(base.keys())
  const replace = []
  for (const row of rows) {
    remove.delete(row.path)
    if (JSON.stringify(base.get(row.path)) !== JSON.stringify(row)) replace.push(row)
  }
  return { remove: [...remove], replace }
}

// This function is also embedded verbatim in the private installer.
export function reconstruct(original, delta, expected) {
  const byPath = new Map(original.map(row => [row.path, row]))
  assert.equal(byPath.size, original.length)
  const seen = new Set()
  for (const name of delta.remove) {
    assert.equal(byPath.get(name)?.N, null, 'cannot remove an N file')
    assert(byPath.delete(name))
    seen.add(name)
  }
  for (const row of delta.replace) {
    assert(!seen.has(row.path), 'duplicate operation')
    seen.add(row.path)
    const before = byPath.get(row.path)
    assert.deepEqual(row.N, before?.N ?? null, 'N must remain unchanged')
    assert.notDeepEqual(row, before)
    byPath.set(row.path, row)
  }
  const rows = [...byPath.values()].sort(order)
  const bytes = Buffer.from(JSON.stringify(rows))
  assert.equal(bytes.length, expected.bytes)
  assert.equal(sha(bytes), expected.sha256, 'assembled ledger')
  return rows
}

export function checkRollback(before, after, item) {
  assert.equal(before.length, item.before.bytes)
  assert.equal(sha(before), item.before.sha256, 'rollback preimage')
  const bytes = Buffer.from(item.content)
  assert.equal(bytes.length, after.bytes)
  assert.equal(sha(bytes), after.sha256, 'rollback output')
  return bytes
}

function once(script, from, to) {
  const parts = script.split(from)
  assert.equal(parts.length, 2, 'missing or repeated assembly anchor')
  return parts.join(to)
}

// control 缺省即旧 107：取件、常量与生成文本逐字节不变；S1 只经 control 受控传入计划与行。
export async function assembly(work, scope, inputHash, control) {
  const s1 = control !== undefined
  const plan = s1 ? control.plan : await buildPlan(work)
  const { priorBytes, rows, artifacts, manifest } = plan
  assert.equal(scope, manifest.source)
  if (s1) {
    assert(plan.baseManifest && typeof control.priorScope === 'string', 'S1 control must carry the sealed 107 base')
    assert.equal(plan.baseManifest.source, control.priorScope, 'S1 must start from the sealed 107 source')
  }
  assert.match(inputHash, /^[0-9a-f]{64}$/)
  assert.equal(sha(priorBytes), prior)
  const rowsTarget = s1 ? S1_EXPECTED.rows.sha256 : target
  assert.equal(manifest.contract.rows.sha256, rowsTarget)
  const base = JSON.parse(priorBytes)
  const delta = deltaOf(base, rows)
  assert.deepEqual([delta.remove.length, delta.replace.length], s1 ? [24, 97] : [24, 89])
  if (s1) assert.equal(s1DeltaDigest(delta), S1_DELTA_SHA, 'S1 delta digest')
  assert.deepEqual(reconstruct(base, delta, manifest.contract.rows), rows)
  const rollback = manifest.rollback.map(({ path, before, after }) => {
    const original = base.find(r => r.path === path)
    assert.deepEqual(original.R, before)
    // source-kit.py retains a delta only when the prior R reuses neither N nor C.
    for (const role of ['N', 'C']) assert.notEqual(original[role]?.sha256, before.sha256, path)
    assert.deepEqual(rows.find(r => r.path === path).R, after)
    const bytes = artifacts.get(path)
    const item = { path, before, content: bytes.toString('utf8') }
    assert.deepEqual(checkRollback(read(work + '/d47/final/check13/rollback/N/' + path, before.sha256), after, item), bytes)
    return item
  })
  assert.equal(rollback.length, 2)
  const payload = Buffer.from(JSON.stringify({ delta, rollback, slots: manifest.slots }))
  assert(payload.length < 128 * 1024)
  const compressed = deflateRawSync(payload).toString('base64')
  // S1 才把 deltaOf 与已提交的 delta 摘要带进隔离侧复核；旧 107 的生成文本不加任何字节。
  const deltaCheck = s1
    ? `\n${deltaOf}\nassert.equal(sha(JSON.stringify(deltaOf(JSON.parse(original), rows))), '${S1_DELTA_SHA}', 'S1 delta digest')`
    : ''
  const source = fileURLToPath(new URL('../source-assemble.mjs', import.meta.url))
  let script = read(source, '2b1e3260137f8bc22dd8cca6d97162fc456de88e5ba6a50b551f4a833c9573e3').toString()
  script = once(script, 'file:///work/source-assemble.mjs', 'file:///work/bp/bplus-assemble.mjs')
  script = once(script,
    "const slots=JSON.parse(read('/work/scope-contract.json','5c9f8e6d7e7498df0e695394872dfc6f0619bd32750d8ca540f2b3d1993ceb1d'))\n" +
    "const rows=JSON.parse(read(root+'ledger.json',slots.contract.rows.sha256))",
    `import { inflateRawSync } from 'node:zlib'
const order = ${order}
${reconstruct}
${checkRollback}
const packed = inflateRawSync(Buffer.from('${compressed}', 'base64'), { maxOutputLength: 128 * 1024 })
assert.equal(sha(packed), '${sha(payload)}')
const slots = JSON.parse(packed)
const original = read(root+'ledger.json','${prior}')
const rows = reconstruct(JSON.parse(original), slots.delta, ${JSON.stringify(manifest.contract.rows)})${deltaCheck}
const patches = new Map(slots.rollback.map(item => [item.path, item]))
assert.equal(patches.size, 2)
const plan = JSON.parse(read('/work/bp/phase-read-manifest.json','${inputHash}'))
assert.equal(plan.scope, '${scope}')
const required = (slots.slots.C.kib4 + slots.slots.R.kib4 + 16 * 1024) * 1024
assert(space() > required, 'combined install reserve')`)
  script = once(script, '        copy(root+source,dir,name,R)', `        if (patches.has(name)) {
          assert.equal(source,'delta')
          const pre = root+'delta/'+name
          assert.equal(fs.realpathSync(pre), pre)
          assert(fs.lstatSync(pre).isFile())
          const bytes = checkRollback(fs.readFileSync(pre),R,patches.get(name))
          fs.mkdirSync(path.dirname(dir+'/'+name),{recursive:true})
          fs.writeFileSync(dir+'/'+name,bytes,{mode:0o400,flag:'wx'})
          patches.delete(name)
        } else copy(root+source,dir,name,R)`)
  // The original inventory describes the unpatched sources. Re-pin C as one
  // complete sealed scope; all files outside C still use their original pins.
  script = once(script,
    "for (const [key,p] of Object.entries(JSON.parse(fs.readFileSync('inventory.json')).pins)) read(key,p.sha256)",
    `assert.equal(patches.size, 0)
read(root+'ledger.json','${prior}')
const files = new Set()
for (const [key,p] of Object.entries(JSON.parse(fs.readFileSync('inventory.json')).pins)) {
  if (key.startsWith('C/')) files.add(key.slice(2))
  else read(key,p.sha256)
}
assert.equal(files.size,621)
for (const name of Object.keys(plan.overlay)) files.add(name)
assert.equal(files.size,${s1 ? S1_SEALED_FILES : 625})
const lines = [...files].sort().map(name => sha(fs.readFileSync('C/'+name))+'  '+name+'\\n')
assert.equal(sha(lines.join('')),plan.scope)
console.log('E48_BPLUS_ASSEMBLED '+JSON.stringify({ ledger:'${rowsTarget}', rows:rows.length, source:plan.scope, rollback:slots.rollback.length }))`)
  const bytes = Buffer.from(script)
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: bytes })
  return bytes
}
