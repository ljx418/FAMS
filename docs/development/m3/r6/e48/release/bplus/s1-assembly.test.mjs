// S1 核验模块的纯函数自测：不读工作区、不联网、不装配；只验闸门、差分表与 8 项前后像正逆。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import {
  S1_ANALYSIS_POSTIMAGE, S1_ANALYSIS_POSTIMAGE_BYTES, S1_ANALYSIS_PREIMAGE, S1_ANALYSIS_PREIMAGE_PREFIX,
  S1_ANALYSIS_SOURCE, S1_ASSEMBLY_MIN_BATCH, S1_ASSEMBLY_OPTION, S1_DELTA_SHA, S1_EXPECTED,
  S1_MODULE_BYTES, S1_MODULE_SHA, S1_PATCH_BYTES, S1_PATCH_SHA, S1_SOURCE_MODULE, S1_TARGETS,
  S1_VERIFY_ANCHOR_OVERLAY, S1_VERIFY_ANCHOR_TAIL,
  applyS1Images, assertS1AnalysisPreimage, assertS1Batch, assertS1DeltaDigest, assertS1Scope,
  s1AssemblyMode, s1CliArgs, s1Classify, s1DeltaCounts, s1DeltaDigest, s1Images, s1Overlay, s1PlanInputs, s1RowsDigest,
  s1VerifyVariant, sealS1Scope, verifyS1Images, verifyS1Plan,
} from './s1-assembly.mjs'

const entry = (sha256, bytes) => ({ sha256, bytes })
const filler = name => ({ sha256: 'a'.repeat(64), bytes: 10 + name.length })
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0
// 行条目与原 compare.mjs 同形：派生列一律由 classify 现算，不沿用旧值。
const row = (path, N, C, R) => ({ path, N, C, R, forward: s1Classify(N, C), rollback: s1Classify(C, R) })

// 最小 107 行表：8 项中 4 项已在，另加无关后端路径与一条前端路径。
// 4 件替换目标在 107 里 N/C/R 字节相同（forward、rollback 皆 equal），复现真实动作变化。
function priorRows() {
  const rows = [
    row('backend/dist/services/review/other.js', entry('1'.repeat(64), 11), entry('2'.repeat(64), 12), entry('3'.repeat(64), 13)),
    row('frontend/dist/index.html', entry('4'.repeat(64), 21), entry('5'.repeat(64), 22), entry('6'.repeat(64), 23)),
  ]
  for (const t of S1_TARGETS) {
    if (t.before === null) continue
    const image = entry(t.before.sha256, t.before.bytes)
    rows.push(row(t.path, image, image, image))
  }
  return rows.sort(byPath)
}

function s1Rows(prior) {
  const rows = prior.map(item => ({ ...item }))
  for (const t of S1_TARGETS) {
    const from = prior.find(item => item.path === t.path)
    const next = t.before === null
      ? row(t.path, null, entry(t.after.sha256, t.after.bytes), null)
      : row(t.path, from.N, entry(t.after.sha256, t.after.bytes), from.R)
    const at = rows.findIndex(item => item.path === t.path)
    if (at >= 0) rows[at] = next
    else rows.push(next)
  }
  return rows.sort(byPath)
}

test('the batch gate only accepts new three-digit batches from 126', () => {
  for (const id of ['126', '127', '999']) assert.equal(assertS1Batch(id), id)
  for (const id of ['125', '107', '99', '0126', '012', 'abc', '', '1000', '1e3']) {
    assert.throws(() => assertS1Batch(id))
  }
  assert.equal(S1_ASSEMBLY_MIN_BATCH, 126)
})

test('only the explicit option dispatches, and it always relocates', () => {
  assert.equal(s1AssemblyMode('107', '--sealed-assembly'), 'legacy')
  assert.equal(s1AssemblyMode('126', '--sealed-assembly'), 'legacy')
  assert.equal(s1AssemblyMode('126', undefined), 'legacy')
  assert.equal(s1AssemblyMode('126', S1_ASSEMBLY_OPTION), 'relocated')
  assert.throws(() => s1AssemblyMode('107', S1_ASSEMBLY_OPTION))
  assert.throws(() => s1AssemblyMode('125', S1_ASSEMBLY_OPTION))
})

test('the committed diff table pins four replaced and four added C images', () => {
  assert.equal(S1_TARGETS.length, 8)
  assert.equal(S1_TARGETS.filter(t => t.before !== null).length, 4)
  assert.equal(S1_TARGETS.filter(t => t.before === null).length, 4)
  for (const t of S1_TARGETS) {
    assert.match(t.path, /^backend\/dist\/services\/review\/alipayTransition(Analysis|Source)\.(d\.ts|d\.ts\.map|js|js\.map)$/)
    assert.match(t.after.sha256, /^[a-f0-9]{64}$/)
    assert(Number.isSafeInteger(t.after.bytes) && t.after.bytes > 0)
    if (t.before !== null) {
      assert.match(t.before.sha256, /^[a-f0-9]{64}$/)
      assert.notEqual(t.before.sha256, t.after.sha256)
    }
  }
  assert.deepEqual(S1_EXPECTED.delta, { remove: 24, replace: 97 })
  assert.equal(S1_EXPECTED.rows.sha256, 'fd4db025207a6dd2c55701c0275f54b6cb0bb0c253583121f76b1487accc364e')
  assert.equal(S1_EXPECTED.rows.count, 3139)
  assert.equal(S1_EXPECTED.scope, '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97')
  assert.equal(assertS1DeltaDigest(S1_DELTA_SHA), S1_DELTA_SHA)
  assert.throws(() => assertS1DeltaDigest('b'.repeat(64)))
})

test('the eight images verify forward and reverse', () => {
  const prior = priorRows()
  assert.deepEqual(verifyS1Images(prior, s1Rows(prior)), { replaced: 4, added: 4 })
})

test('a wrong post-image, a wrong pre-image and a missing row are refused', () => {
  const prior = priorRows()
  const wrongAfter = s1Rows(prior)
  wrongAfter.find(row => row.path === S1_TARGETS[0].path).C = entry('b'.repeat(64), S1_TARGETS[0].after.bytes)
  assert.throws(() => verifyS1Images(prior, wrongAfter), /S1 post-image/)
  const wrongBefore = priorRows()
  wrongBefore.find(row => row.path === S1_TARGETS[0].path).C = entry('c'.repeat(64), S1_TARGETS[0].before.bytes)
  assert.throws(() => verifyS1Images(wrongBefore, s1Rows(prior)), /S1 pre-image/)
  const missing = s1Rows(prior).filter(row => row.path !== S1_TARGETS[7].path)
  assert.throws(() => verifyS1Images(prior, missing), /missing S1 row/)
  const alreadyThere = priorRows().concat([row(S1_TARGETS[7].path, null, filler('c'), null)])
  assert.throws(() => verifyS1Images(alreadyThere, s1Rows(prior)), /must not exist in the 107 rows/)
})

test('nothing outside the eight targets may move; N, R and the frontend stay put', () => {
  const prior = priorRows()
  const other = 'backend/dist/services/review/other.js'
  const moved = (path, role) => {
    const rows = s1Rows(prior)
    rows.find(row => row.path === path)[role] = filler('moved')
    return rows
  }
  assert.throws(() => verifyS1Images(prior, moved(other, 'C')), /unexpected C change/)
  assert.throws(() => verifyS1Images(prior, moved(other, 'N')), /N must remain unchanged/)
  assert.throws(() => verifyS1Images(prior, moved(other, 'R')), /R must remain unchanged/)
  assert.throws(() => verifyS1Images(prior, moved('frontend/dist/index.html', 'C')), /frontend must remain unchanged/)
  const extra = s1Rows(prior).concat([row('backend/dist/services/review/extra.js', null, filler('c'), null)])
  assert.throws(() => verifyS1Images(prior, extra), /unexpected new path/)
  const dropped = s1Rows(prior).filter(row => row.path !== 'frontend/dist/index.html')
  assert.throws(() => verifyS1Images(prior, dropped), /disappeared/)
  const duplicated = s1Rows(prior).concat([s1Rows(prior)[0]])
  assert.throws(() => verifyS1Images(prior, duplicated), /duplicate path/)
})

test('the row digest and the delta counts follow the original ledger order', () => {
  const prior = priorRows()
  const rows = s1Rows(prior)
  const digest = s1RowsDigest(rows)
  assert.equal(digest.count, rows.length)
  assert.equal(digest.bytes, Buffer.from(JSON.stringify([...rows].sort(byPath))).length)
  assert.equal(s1RowsDigest([...rows].reverse()).sha256, digest.sha256)
  const ledger = prior.concat([{ path: 'backend/dist/services/review/removed.js', N: null, C: filler('c'), R: filler('r') }])
  assert.deepEqual(s1DeltaCounts(ledger, rows), { remove: 1, replace: 8 })
})

test('the whole plan check accepts a consistent set and refuses any drift', () => {
  const prior = priorRows()
  const rows = s1Rows(prior)
  const ledger = prior.concat([{ path: 'backend/dist/services/review/removed.js', N: null, C: filler('c'), R: filler('r') }])
  const leg = (from, to, actions) => ({ from, to, digest: 'd'.repeat(64), actions, create: 1, replace: 2, remove: 3, reuse: 4, retain: 5, last: 'frontend/dist/index.html' })
  const expected = {
    priorLedger: s1RowsDigest(ledger).sha256,
    priorRows: s1RowsDigest(prior).sha256,
    scope: 'e'.repeat(64),
    delta: s1DeltaCounts(ledger, rows),
    rows: s1RowsDigest(rows),
    trees: { N: 1, C: 2, R: 3 },
    legs: [leg('N', 'C', 10), leg('C', 'R', 11), leg('R', 'C', 12)],
    budget: { kib: 1, consolidated: 2, retained: 3, moves: [4, 5, 6] },
    layers: { N: { files: 1, bytes: 2, digest: 'f'.repeat(64) } },
    slots: { C: { files: 1, hash: 'f'.repeat(64), kib4: 2 } },
  }
  const input = {
    ledger, prior, rows, scope: expected.scope, trees: expected.trees,
    layers: expected.layers, slots: expected.slots, budget: expected.budget, legs: expected.legs,
  }
  assert.deepEqual(verifyS1Plan(input, expected),
    { rows: expected.rows.sha256, delta: expected.delta, images: { replaced: 4, added: 4 } })
  assert.throws(() => verifyS1Plan({ ...input, scope: 'c'.repeat(64) }, expected), /S1 source scope/)
  assert.throws(() => verifyS1Plan(input, { ...expected, rows: { ...expected.rows, sha256: 'a'.repeat(64) } }), /S1 rows identity/)
  assert.throws(() => verifyS1Plan(input, { ...expected, delta: { remove: 24, replace: 89 } }), /S1 delta counts/)
  assert.throws(() => verifyS1Plan(input, { ...expected, legs: expected.legs.map((row, i) => i ? row : { ...row, actions: 99 }) }), /S1 legs\[0\]\.actions/)
  assert.throws(() => verifyS1Plan(input, { ...expected, slots: { C: { files: 9, hash: 'f'.repeat(64), kib4: 2 } } }), /S1 slots\.C\.files/)
  assert.throws(() => verifyS1Plan({ ...input, prior: rows }, expected), /sealed 107 rows identity/)
})
test('the 626 scope adds the source module and changes only the analysis service', () => {
  const h = n => String(n).padStart(64, '0')
  const names = Array.from({ length: 621 }, (_, i) => 'backend/src/mod' + i + '.ts')
  names[0] = S1_ANALYSIS_SOURCE
  const pins = new Map(names.map((name, i) => [name, h(i + 1)]))
  pins.set(S1_ANALYSIS_SOURCE, S1_ANALYSIS_PREIMAGE)
  const sealedAdditions = ['backend/src/services/review/reviewKernel.ts',
    'backend/src/services/review/reviewExplanation.ts',
    'frontend/src/components/review/reviewContractView.ts',
    'frontend/src/lib/alipayResultView.ts']
  const prior = new Map(pins)
  for (const [i, name] of sealedAdditions.entries()) prior.set(name, h(700 + i))
  assert.equal(prior.size, 625)
  const additions = new Set([...sealedAdditions, S1_SOURCE_MODULE])
  const inputs = {}
  for (const name of sealedAdditions) inputs[name] = prior.get(name)
  inputs[S1_SOURCE_MODULE] = h(900)
  inputs[S1_ANALYSIS_SOURCE] = h(901)
  const sealed = sealS1Scope({ pins, inputs, additions, prior })
  assert.equal(sealed.added.length, 5)
  assert.deepEqual(sealed.modified, [S1_ANALYSIS_SOURCE])
  assert.equal(sealed.names.size, 626)
  assert.match(sealed.scope, /^[a-f0-9]{64}$/)
  assert.throws(() => assertS1Scope(sealed), /S1 sealed scope mismatch/)
  assert.equal(assertS1Scope({ scope: S1_EXPECTED.scope }).scope, S1_EXPECTED.scope)
  const wrongPrefix = new Map(prior)
  wrongPrefix.set(S1_ANALYSIS_SOURCE, 'f'.repeat(64))
  assert.throws(() => sealS1Scope({ pins, inputs, additions, prior: wrongPrefix }), /pre-image/)
  const noModule = { ...inputs }
  delete noModule[S1_SOURCE_MODULE]
  assert.throws(() => sealS1Scope({ pins, inputs: noModule, additions, prior }), /S1 sealed additions must be 5/)
  const extraChange = { ...inputs, 'backend/src/mod5.ts': h(999) }
  assert.throws(() => sealS1Scope({ pins, inputs: extraChange, additions, prior }), /only the S1 analysis service may change/)
  assert.throws(() => sealS1Scope({ pins, inputs, additions: new Set(sealedAdditions), prior }), /S1 additions must be exactly 5/)
  const unchanged = { ...inputs, [S1_ANALYSIS_SOURCE]: prior.get(S1_ANALYSIS_SOURCE) }
  assert.throws(() => sealS1Scope({ pins, inputs: unchanged, additions, prior }), /unchanged sealed input/)
  assert.equal(assertS1AnalysisPreimage(S1_ANALYSIS_PREIMAGE), S1_ANALYSIS_PREIMAGE)
  assert.throws(() => assertS1AnalysisPreimage(S1_ANALYSIS_PREIMAGE_PREFIX + '1'.repeat(56)), /sealed 625 image/)})
test('the eight real images apply to the sealed 107 rows and still verify', () => {
  const prior = priorRows()
  const images = s1Images(prior)
  const rows = applyS1Images(prior, images)
  assert.equal(rows.length, prior.length + 4)
  assert.deepEqual(verifyS1Images(prior, rows), { replaced: 4, added: 4 })
  const wrong = images.map(image => ({ ...image }))
  wrong[0].C = entry('b'.repeat(64), images[0].C.bytes)
  assert.throws(() => applyS1Images(prior, wrong), /S1 image .* digest/)
  const movedN = images.map(image => ({ ...image }))
  movedN[0].N = filler('moved')
  assert.throws(() => applyS1Images(prior, movedN), /N must remain unchanged/)
  const movedR = images.map(image => ({ ...image }))
  movedR[0].R = filler('moved')
  assert.throws(() => applyS1Images(prior, movedR), /R must remain unchanged/)
  const addedN = images.map(image => ({ ...image }))
  addedN[7].N = filler('n')
  assert.throws(() => applyS1Images(prior, addedN), /must keep N null/)
  const addedR = images.map(image => ({ ...image }))
  addedR[7].R = filler('r')
  assert.throws(() => applyS1Images(prior, addedR), /must keep R null/)
  assert.throws(() => applyS1Images(prior, images.slice(1)), /exactly the eight targets/)
  assert.throws(() => applyS1Images(prior, images.concat([{ path: 'backend/dist/services/review/extra.js', N: null, C: filler('c'), R: null }])), /exactly the eight targets/)
  assert.throws(() => applyS1Images(prior, images.concat([images[0]])), /exactly the eight targets/)
})

test('the eight images are derived from the sealed 107 rows and the committed table', () => {
  const prior = priorRows()
  const images = s1Images(prior)
  assert.equal(images.length, 8)
  for (const [i, t] of S1_TARGETS.entries()) {
    const image = images[i]
    assert.equal(image.path, t.path)
    assert.deepEqual(image.C, entry(t.after.sha256, t.after.bytes))
    if (t.before === null) {
      assert.equal(image.N, null)
      assert.equal(image.R, null)
    } else {
      const from = prior.find(row => row.path === t.path)
      assert.deepEqual(image.N, from.N)
      assert.deepEqual(image.R, from.R)
    }
  }
  const rows = applyS1Images(prior, images)
  assert.deepEqual(verifyS1Images(prior, rows), { replaced: 4, added: 4 })
  const missing = prior.filter(row => row.path !== S1_TARGETS[0].path)
  assert.throws(() => s1Images(missing), /missing 107 row/)
  const already = prior.concat([{ path: S1_TARGETS[7].path, N: null, C: filler('c'), R: null }])
  assert.throws(() => s1Images(already), /must not exist in the 107 rows/)
  assert.throws(() => s1Images('rows'), /sealed 107 rows/)
})

test('the 626 overlay adds exactly the analysis service and the source module', () => {
  const sealed = {}
  for (let i = 0; i < 17; i++) sealed['backend/src/mod' + i + '.ts'] = { hash: 'a'.repeat(64) }
  const overlay = s1Overlay(sealed)
  assert.equal(Object.keys(overlay).length, 19)
  assert.deepEqual(overlay[S1_ANALYSIS_SOURCE], { hash: S1_ANALYSIS_POSTIMAGE })
  assert.deepEqual(overlay[S1_SOURCE_MODULE], { hash: S1_MODULE_SHA })
  assert.equal(Object.keys(sealed).length, 17)
  assert.throws(() => s1Overlay(null), /sealed overlay must be an object/)
})

test('the S1 plan inputs pin the patch, the source module and the prior scope', () => {
  assert.match(S1_PATCH_SHA, /^[a-f0-9]{64}$/)
  assert.equal(S1_PATCH_BYTES, 12368)
  assert.match(S1_MODULE_SHA, /^[a-f0-9]{64}$/)
  assert.equal(S1_MODULE_BYTES, 9101)
  assert.equal(S1_ANALYSIS_POSTIMAGE_BYTES, 14572)
  assert.match(S1_ANALYSIS_PREIMAGE, /^820543f3/)
  assert.notEqual(S1_ANALYSIS_PREIMAGE, S1_ANALYSIS_POSTIMAGE)
  const priorScope = 'a'.repeat(64)
  const patch = Buffer.alloc(S1_PATCH_BYTES)
  const module = Buffer.alloc(S1_MODULE_BYTES)
  assert.throws(() => s1PlanInputs({ patch: Buffer.alloc(S1_PATCH_BYTES - 1), module, priorScope }), /S1 patch bytes/)
  assert.throws(() => s1PlanInputs({ patch: 'bytes', module, priorScope }), /S1 patch bytes/)
  assert.throws(() => s1PlanInputs({ patch, module, priorScope }), /S1 patch digest/)
  assert.throws(() => s1PlanInputs({ patch, module: Buffer.alloc(S1_MODULE_BYTES - 1), priorScope }), /S1 source module bytes/)
  assert.throws(() => s1PlanInputs({ patch, module, priorScope: 'x' }), /S1 prior scope/)
})

test('the delta digest follows the original key order', () => {
  const delta = { remove: ['a', 'b'], replace: [{ path: 'x' }, { path: 'y' }] }
  const expected = createHash('sha256').update(Buffer.from(JSON.stringify(delta))).digest('hex')
  assert.equal(s1DeltaDigest(delta), expected)
  assert.throws(() => s1DeltaDigest({ replace: [], remove: [] }), /S1 delta shape/)
  assert.throws(() => s1DeltaDigest({ remove: 'a', replace: [] }), /S1 delta arrays/)
  assert.throws(() => s1DeltaDigest(null), /S1 delta must be an object/)
})

test('the S1 verify variant rewrites exactly two anchors and still parses', () => {
  const original = "import assert from 'node:assert/strict'\n" +
    'const plan = {}\n' +
    'async function verify() {\n' +
    '  if (plan.sealedBundle) {\n' +
    '    const names = new Set()\n' +
    '    const checkScope = () => {}\n' +
    '    const git = () => ({ status: 0 })\n' +
    S1_VERIFY_ANCHOR_OVERLAY +
    '    for (const name of Object.keys(plan.source.inputs)) {\n' +
    '      assert.equal(plan.overlay[name].hash, plan.source.inputs[name])\n' +
    '    }\n' +
    S1_VERIFY_ANCHOR_TAIL +
    '    for (const [name] of Object.entries(plan.overlay)) {\n' +
    '      names.add(name)\n' +
    '    }\n' +
    '  }\n' +
    '}\n' +
    'await verify()\n'
  const variant = s1VerifyVariant(Buffer.from(original))
  const text = variant.toString()
  assert(variant.length > Buffer.byteLength(original))
  assert.equal(text.split('\n' + S1_VERIFY_ANCHOR_OVERLAY).length, 1, 'the overlay anchor must be gone')
  assert.equal(text.split('\n' + S1_VERIFY_ANCHOR_TAIL).length, 1, 'the tail anchor must be gone')
  assert(text.includes('if (plan.s1) {'))
  assert(text.includes('S1 overlay keys'))
  assert(text.includes('S1 analysis post-image digest'))
  assert(text.includes('S1 source module digest'))
  assert(text.includes('checkScope(plan.s1 ? plan.s1.priorScope : plan.scope)'))
  assert.equal(text.split("assert.deepEqual(Object.keys(plan.overlay).sort(), Object.keys(source.inputs).sort(), 'sealed overlay keys')").length, 2)
  assert.equal(text.split('assert.equal(plan.overlay[name].hash, plan.source.inputs[name])').length, 2)
  assert(text.startsWith("import assert from 'node:assert/strict'\n"))
  assert(text.endsWith('await verify()\n'))
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: variant })
  assert.throws(() => s1VerifyVariant(original + S1_VERIFY_ANCHOR_OVERLAY), /exactly once/)
  assert.throws(() => s1VerifyVariant(original.replace(S1_VERIFY_ANCHOR_TAIL, '')), /exactly once/)
})

test('the classify semantics follow the original compare', () => {
  const a = entry('a'.repeat(64), 10)
  const b = entry('b'.repeat(64), 10)
  assert.equal(s1Classify(null, null), 'equal')
  assert.equal(s1Classify(undefined, null), 'equal')
  assert.equal(s1Classify(null, a), 'create')
  assert.equal(s1Classify(a, null), 'remove')
  assert.equal(s1Classify(a, { ...a }), 'equal')
  assert.equal(s1Classify(a, { ...a, bytes: 11 }), 'replace')
  assert.equal(s1Classify(a, b), 'replace')
})

test('a real action change turns equal into replace and stale derived columns are refused', () => {
  const prior = priorRows()
  const target = S1_TARGETS[0].path
  const from = prior.find(item => item.path === target)
  assert.equal(from.forward, 'equal')
  assert.equal(from.rollback, 'equal')
  const rows = s1Rows(prior)
  const to = rows.find(item => item.path === target)
  assert.equal(to.forward, 'replace')
  assert.equal(to.rollback, 'replace')
  assert.deepEqual(verifyS1Images(prior, rows), { replaced: 4, added: 4 })
  const copied = rows.map(item => item.path === target ? { ...item, forward: 'equal', rollback: 'equal' } : item)
  assert.throws(() => verifyS1Images(prior, copied), /S1 forward action/)
  const staleRollback = rows.map(item => item.path === target ? { ...item, rollback: 'equal' } : item)
  assert.throws(() => verifyS1Images(prior, staleRollback), /S1 rollback action/)
})

test('an added target must be create and remove with N and R null', () => {
  const prior = priorRows()
  const rows = s1Rows(prior)
  for (const t of S1_TARGETS.filter(item => item.before === null)) {
    const item = rows.find(line => line.path === t.path)
    assert.equal(item.N, null)
    assert.equal(item.R, null)
    assert.equal(item.forward, 'create')
    assert.equal(item.rollback, 'remove')
  }
  const smuggled = rows.map(item => item.path === S1_TARGETS[7].path ? { ...item, R: filler('r') } : item)
  assert.throws(() => verifyS1Images(prior, smuggled), /must keep R null/)
  const badAction = rows.map(item => item.path === S1_TARGETS[7].path ? { ...item, forward: 'replace' } : item)
  assert.throws(() => verifyS1Images(prior, badAction), /S1 forward action/)
})

test('every plan segment must really be present, and each one is refused on its own', () => {
  const prior = priorRows()
  const rows = s1Rows(prior)
  const ledger = prior.concat([{ path: 'backend/dist/services/review/removed.js', N: null, C: filler('c'), R: filler('r') }])
  const leg = (from, to, actions) => ({ from, to, digest: 'd'.repeat(64), actions, create: 1, replace: 2, remove: 3, reuse: 4, retain: 5, last: 'frontend/dist/index.html' })
  const expected = {
    priorLedger: s1RowsDigest(ledger).sha256,
    priorRows: s1RowsDigest(prior).sha256,
    scope: 'e'.repeat(64),
    delta: s1DeltaCounts(ledger, rows),
    rows: s1RowsDigest(rows),
    trees: { N: 1, C: 2, R: 3 },
    legs: [leg('N', 'C', 10), leg('C', 'R', 11), leg('R', 'C', 12)],
    budget: { kib: 1, consolidated: 2, retained: 3, moves: [4, 5, 6] },
    layers: { N: { files: 1, bytes: 2, digest: 'f'.repeat(64) } },
    slots: { C: { files: 1, hash: 'f'.repeat(64), kib4: 2 } },
  }
  const input = {
    ledger, prior, rows, scope: expected.scope, trees: expected.trees,
    layers: expected.layers, slots: expected.slots, budget: expected.budget, legs: expected.legs,
  }
  // 对照组：字段齐全的同一份输入必须通过，缺段拒绝才真的来自缺段闸门。
  assert.deepEqual(verifyS1Plan(input, expected),
    { rows: expected.rows.sha256, delta: expected.delta, images: { replaced: 4, added: 4 } })
  for (const key of ['ledger', 'prior', 'rows', 'scope', 'trees', 'layers', 'slots', 'budget', 'legs']) {
    const dropped = { ...input }
    delete dropped[key]
    assert.throws(() => verifyS1Plan(dropped, expected), new RegExp('S1 plan input must carry ' + key))
    assert.throws(() => verifyS1Plan({ ...input, [key]: undefined }, expected),
      new RegExp('S1 plan input must not leave ' + key + ' empty'))
    assert.throws(() => verifyS1Plan({ ...input, [key]: null }, expected),
      new RegExp('S1 plan input must not leave ' + key + ' empty'))
  }
  // 逐索引查自有属性：空洞不得被 forEach 或 undefined 跳过。
  const holed = expected.legs.slice()
  delete holed[1]
  assert.equal(holed.length, 3)
  assert.throws(() => verifyS1Plan({ ...input, legs: holed }, expected), /S1 legs\[1\] must be present/)
  const sparse = new Array(3)
  assert.equal(sparse.length, 3)
  assert.throws(() => verifyS1Plan({ ...input, legs: sparse }, expected), /S1 legs\[0\] must be present/)
  const hollow = expected.legs.map(item => ({ ...item }))
  delete hollow[2].actions
  assert.throws(() => verifyS1Plan({ ...input, legs: hollow }, expected), /S1 legs\[2\]\.actions must be present/)
  // 稀疏与错值的 trees.C：原型继承、删键、空值、错类型与错值各自给出各自的拒绝。
  const inherited = Object.create({ C: expected.trees.C })
  inherited.N = expected.trees.N
  inherited.R = expected.trees.R
  assert.throws(() => verifyS1Plan({ ...input, trees: inherited }, expected), /S1 trees\.C must be present/)
  const withoutC = { ...expected.trees }
  delete withoutC.C
  assert.throws(() => verifyS1Plan({ ...input, trees: withoutC }, expected), /S1 trees\.C must be present/)
  assert.throws(() => verifyS1Plan({ ...input, trees: { ...expected.trees, C: null } }, expected),
    /S1 trees\.C must not be empty/)
  assert.throws(() => verifyS1Plan({ ...input, trees: { ...expected.trees, C: 9 } }, expected), /S1 trees\.C/)
  assert.throws(() => verifyS1Plan({ ...input, layers: { N: 9 } }, expected), /S1 layers\.N must be an object/)
  assert.throws(() => verifyS1Plan({ ...input, trees: { ...expected.trees, C: 3 } }, expected), /S1 trees\.C/)
})

test('the explicit --s1 mode only accepts [--changes] WORK', () => {
  assert.equal(s1CliArgs(['node', 'candidate-plan.mjs', '/work']), null)
  assert.equal(s1CliArgs(['node', 'candidate-plan.mjs', '--changes', '/work']), null)
  assert.equal(s1CliArgs(['node', 'candidate-plan.mjs']), null)
  assert.deepEqual(s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '/work']),
    { s1: true, changes: false, work: '/work' })
  assert.deepEqual(s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '--changes', '/work']),
    { s1: true, changes: true, work: '/work' })
  assert.deepEqual(s1CliArgs(['node', 'candidate-recovery.mjs', '--s1', '/work'], { changes: false }),
    { s1: true, changes: false, work: '/work' })
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1']))
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '--changes']))
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '/work', 'extra']))
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '--changes', '/work', 'extra']))
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '--foo', '/work']))
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '--work']), /UNKNOWN_ARGUMENT/)
  assert.throws(() => s1CliArgs(['node', 'candidate-plan.mjs', '--s1', '']), /UNKNOWN_ARGUMENT/)
  assert.throws(() => s1CliArgs(['node', 'candidate-recovery.mjs', '--s1', '--changes', '/work'], { changes: false }),
    /UNKNOWN_ARGUMENT/)
  assert.throws(() => s1CliArgs('argv'), /S1 CLI args must be an array/)
})
