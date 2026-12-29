// Build a bounded overlay for the original empty-root installer. No host writes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { read, sha } from '../../integration/plan.mjs'
import { buildCapturePlan, buildCaptureRowPlan, buildChannelPlan, buildSleevePlan, buildReanchorPlan, buildTransitionPlan, buildPlan, captureInputFor } from './candidate-plan.mjs'
import { S1_DELTA_SHA, S1_EXPECTED, S1_SEALED_FILES, s1DeltaDigest } from './s1-assembly.mjs'

const prior = 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d'
const target = 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858'
const order = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0

// 历史修订（已核 126 → 修订后）的实值：来自 408 根完整编译；
// 只作模块内私有钉，不导出、也不接受调用方覆盖（阈值、摘要与路径一律不外传）。
const historyPriorScope = 'ed196c93043c011d553efd311ee685267f5dc7ce9f81a032cd9888484b2584b9'
const historyRows = Object.freeze({ sha256: '047ae6c4afd4f1ed0e438472558a22fcbe033fd2ed64dc06bc963694461f2c7b', bytes: 1117446, count: 3139 })
const historyDelta = Object.freeze({ remove: 24, replace: 97 })
const historyDeltaSha = '118542b1d081636db81557d03e773f0b958ba115c9aba9beca72c6226bdb4735'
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

// 历史修订槽位的唯一入口判定：只有显式 control.history === true，且控制对象恰好携带
// history / plan / priorScope 三项时才算选中；未知取值、未知键与任何外传的阈值、摘要或路径一律拒绝。
export function selectHistory(control) {
  assert(control !== null && typeof control === 'object' && !Array.isArray(control),
    'history control must be an object')
  assert.deepEqual(Object.keys(control).sort(), ['history', 'plan', 'priorScope'],
    'history control must carry exactly history, plan and priorScope')
  assert.equal(control.history, true, 'history assembly must be selected by control.history === true')
  assert(control.plan !== null && typeof control.plan === 'object' && !Array.isArray(control.plan),
    'history control must carry a plan object')
  assert(typeof control.priorScope === 'string', 'history control must carry a priorScope string')
  return true
}

// control 缺省即旧 107：取件、常量与生成文本逐字节不变；S1 只经 control 受控传入计划与行。
export async function assembly(work, scope, inputHash, control) {
  const capture = control != null && Object.hasOwn(control, 'capture')
  let capturePlan
  if (capture) {
    assert(Object.getPrototypeOf(control) === Object.prototype && Reflect.ownKeys(control).length === 1,
      'capture must use the pinned plan')
    const mode = Object.getOwnPropertyDescriptor(control, 'capture').value
    assert.equal(inputHash, captureInputFor(mode), 'capture input manifest')
    capturePlan = mode === 'transition' ? buildTransitionPlan
      : mode === 'reanchor' ? buildReanchorPlan : mode === 'sleeves' ? buildSleevePlan
      : mode === 'channel' ? buildChannelPlan : mode === 'row' ? buildCaptureRowPlan : buildCapturePlan
  }
  const s1 = control !== undefined && !capture
  // 历史修订槽位只认显式 control.history === true；未知取值与多余键由 selectHistory 拒绝。
  const history = s1 && control !== null && typeof control === 'object'
    && Object.prototype.hasOwnProperty.call(control, 'history')
  if (history) selectHistory(control)
  const plan = capture ? await capturePlan(work) : s1 ? control.plan : await buildPlan(work)
  const { priorBytes, rows, artifacts, manifest } = plan
  assert.equal(scope, manifest.source)
  if (s1) {
    assert(plan.baseManifest && typeof control.priorScope === 'string', 'S1 control must carry the sealed 107 base')
    assert.equal(plan.baseManifest.source, control.priorScope, 'S1 must start from the sealed 107 source')
  }
  assert.match(inputHash, /^[0-9a-f]{64}$/)
  assert.equal(sha(priorBytes), prior)
  const rowsTarget = capture ? manifest.contract.rows.sha256 : history ? historyRows.sha256 : s1 ? S1_EXPECTED.rows.sha256 : target
  assert.equal(manifest.contract.rows.sha256, rowsTarget)
  const base = JSON.parse(priorBytes)
  const delta = deltaOf(base, rows)
  assert.deepEqual([delta.remove.length, delta.replace.length], capture ? [24, manifest.reanchor ? 104 : 101] : s1 ? [24, 97] : [24, 89])
  if (s1) assert.equal(s1DeltaDigest(delta), history ? historyDeltaSha : S1_DELTA_SHA,
    history ? 'history delta digest' : 'S1 delta digest')
  assert.deepEqual(reconstruct(base, delta, manifest.contract.rows), rows)
  // 历史修订的宿主侧回执核准：626 槽位、107 前身、126 前像、目标行表、delta 计数与 N/R 逐行全等。
  let sealedFiles = capture ? (manifest.transition?.files ?? manifest.capture.source.files) : s1 ? S1_SEALED_FILES : 625
  if (history) {
    const { s1RowsDigest } = await import('./s1-assembly.mjs')
    const { HISTORY_FILES, HISTORY_SCOPE } = await import('./history-assembly.mjs')
    assert.equal(scope, HISTORY_SCOPE, 'history scope must be the pinned HISTORY_SCOPE')
    assert.equal(plan.baseManifest.source, historyPriorScope, 'history must start from the sealed 107 source')
    assert.equal(control.priorScope, historyPriorScope, 'history priorScope must be the sealed 107 source')
    assert(Array.isArray(plan.prior), 'history plan must carry the sealed 126 rows')
    assert.deepEqual(s1RowsDigest(plan.prior),
      { sha256: S1_EXPECTED.rows.sha256, bytes: S1_EXPECTED.rows.bytes, count: S1_EXPECTED.rows.count },
      'history prior must be the sealed 126 rows')
    assert.deepEqual(s1RowsDigest(rows),
      { sha256: historyRows.sha256, bytes: historyRows.bytes, count: historyRows.count },
      'history rows identity')
    assert.equal(manifest.contract.rows.bytes, historyRows.bytes, 'history rows bytes')
    assert.deepEqual([delta.remove.length, delta.replace.length],
      [historyDelta.remove, historyDelta.replace], 'history delta counts')
    const priorByPath = new Map(plan.prior.map(row => [row.path, row]))
    assert.equal(rows.length, plan.prior.length, 'history must not add or remove rows')
    for (const row of rows) {
      const from = priorByPath.get(row.path)
      assert(from, 'history row must exist in the sealed 126 table: ' + row.path)
      assert.deepEqual(row.N, from.N, 'history must not change N: ' + row.path)
      assert.deepEqual(row.R, from.R, 'history must not change R: ' + row.path)
    }
    assert.equal(HISTORY_FILES, S1_SEALED_FILES, 'history must not add or remove sealed files')
    sealedFiles = HISTORY_FILES
  }
  const rollback = manifest.rollback.map(({ path, before, after }) => {
    const original = base.find(r => r.path === path)
    assert.deepEqual(original.R, before)
    assert.deepEqual(rows.find(r => r.path === path).R, after)
    if (capture && !artifacts.has(path)) {
      // The old HTTP route is shared with N; the old service is in kit/delta.
      return { path, before, from: original.N?.sha256 === before.sha256 ? 'N' : 'delta' }
    }
    // source-kit.py retains a delta only when the prior R reuses neither N nor C.
    for (const role of ['N', 'C']) assert.notEqual(original[role]?.sha256, before.sha256, path)
    const bytes = artifacts.get(path)
    const item = { path, before, content: bytes.toString('utf8') }
    assert.deepEqual(checkRollback(read(work + '/d47/final/check13/rollback/N/' + path, before.sha256), after, item), bytes)
    return item
  })
  assert.equal(rollback.length, capture ? 4 : 2)
  const payload = Buffer.from(JSON.stringify({ delta, rollback, slots: manifest.slots }))
  assert(payload.length < 128 * 1024)
  const compressed = deflateRawSync(payload).toString('base64')
  // S1 才把 deltaOf 与已提交的 delta 摘要带进隔离侧复核；旧 107 的生成文本不加任何字节。
  const deltaCheck = history
    ? `\n${deltaOf}\nassert.equal(sha(JSON.stringify(deltaOf(JSON.parse(original), rows))), '${historyDeltaSha}', 'history delta digest')
const historyLedger = Buffer.from(JSON.stringify(rows))
assert.equal(rows.length, ${historyRows.count}, 'history rows count')
assert.equal(historyLedger.length, ${historyRows.bytes}, 'history rows bytes')
assert.equal(sha(historyLedger), '${historyRows.sha256}', 'history rows digest')`
    : s1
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
assert.equal(patches.size, ${rollback.length})
const plan = JSON.parse(read('/work/bp/phase-read-manifest.json','${inputHash}'))
assert.equal(plan.scope, '${scope}')
const required = (slots.slots.C.kib4 + slots.slots.R.kib4 + 16 * 1024) * 1024
assert(space() > required, 'combined install reserve')`)
  const staged = capture ? `
          const item = patches.get(name)
          const pre = root+(item.from ?? 'delta')+'/'+name
          if (item.from) {
            const file = '/work/R/'+name
            assert.equal(fs.realpathSync(file),file)
            const stat = fs.lstatSync(file)
            assert(stat.isFile() && stat.nlink === 1 && stat.size === R.bytes)
            item.content = read(file,R.sha256).toString('utf8')
          }` : `
          const pre = root+'delta/'+name`
  script = once(script, '        copy(root+source,dir,name,R)', `        if (patches.has(name)) {
          assert.equal(source,'delta')${staged}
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
assert.equal(files.size,${sealedFiles})
const lines = [...files].sort().map(name => sha(fs.readFileSync('C/'+name))+'  '+name+'\\n')
assert.equal(sha(lines.join('')),plan.scope)
console.log('E48_BPLUS_ASSEMBLED '+JSON.stringify({ ledger:'${rowsTarget}', rows:rows.length, source:plan.scope, rollback:slots.rollback.length }))`)
  const bytes = Buffer.from(script)
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: bytes })
  return bytes
}
