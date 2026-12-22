// C84: verify generated inputs without starting a service or installing a candidate.
import { readFileSync } from 'node:fs'
import { verifyCompact } from '../release/compact-audit.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { read } from '../integration/plan.mjs'
import { controlManifest, decode, isCandidate } from './verify.mjs'
import { verifyContinuation } from './continuation-audit.mjs'

const STAGE_BEFORE = '51f94b33cbacefb0a9c74ae3560986df16e41dc1b9cb0f2bae91515fbbc9e93e'
const STAGE_AFTER = '84c9f648ac42c0048ae727490d16f8890bb81183a150b11ac5d391f767167863'
const SCOPE_BEFORE = 'e4c36ace70253ceef50f1574d372a86e8320f11cd51ba9b63625c5faef33eb4c'
const SCOPE_AFTER = '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b'
const INPUTS_PREFIX = 'export const { manifest, source, wire } = '

test('C84 有独立身份；旧候选与未知目标都不得冒充', () => {
  assert.equal(isCandidate('C84'), true)
  assert.equal(isCandidate('C69'), false)
  assert.equal(isCandidate('C73'), false)
  assert.throws(() => controlManifest('C61'), /unknown controller candidate/)
  const c84 = controlManifest('C84')
  const c60 = controlManifest('C60')
  assert.equal(c84.scope, 'K11L-R + C84')
  assert.equal(c84.ledgerBefore, c60.ledgerBefore)
  assert.deepEqual(c84.N, c60.N)
  assert.deepEqual(c84.R, c60.R)
  assert.equal(c84.contract.rows.sha256, 'c59e6567386945f61072dbaa8b20c1a85b815142d664af2e247d78e8a7f15966')
  assert.equal(c84.contract.rows.bytes, 1114804)
  assert.equal(c84.contract.count, 3127)
  assert.deepEqual(c84.C, { files: 2046, bytes: 24993161,
    digest: 'ef8b2b5e48ffd08d3d368d5179f72af78b13903be9d0064cc5e1b4e7def1d424' })
  assert.deepEqual(c84.contract.legs.map(leg => leg.actions), [1972, 1929, 1929])
  assert.deepEqual(c84.budget, { kib: 62032, consolidated: 578, retained: 43, moves: [578, 655, 621] })
  assert.deepEqual([c84.changes.length, c60.changes.length], [21, 15])
  assert.notEqual(c84.contract.rows.sha256, c60.contract.rows.sha256)
  assert.notEqual(c84.C.digest, c60.C.digest)
  for (const ext of ['.js', '.js.map', '.d.ts.map']) {
    assert(c84.changes.some(change => change.name === 'platform/account-context/planCoordination' + ext), ext)
  }
  assert(!c84.changes.some(change => change.name === 'platform/account-context/planCoordination.d.ts'))
  const kib = c84.slots.N.kib4 + c84.slots.C.kib4 + c84.slots.add.kib4
  assert.equal(kib, c84.slots.R.kib4 + c84.slots.C.kib4 + c84.slots.save.kib4)
})

test('C84 不是仅历史比较目标；C69 与 C73 仍只做历史比较', () => {
  assert.throws(() => decode(Buffer.alloc(0), 'C69'), /history comparison only/)
  assert.throws(() => decode(Buffer.alloc(0), 'C73'), /history comparison only/)
  let failure = null
  try {
    decode(Buffer.alloc(0), 'C84')
  } catch (error) {
    failure = error
  }
  assert.ok(failure, 'C84 空回执必须被拒')
  assert.ok(!/history comparison only/.test(String(failure.message)), 'C84 不得被当作仅历史比较')
})

test('C60 回执改名不得当作 C84 通过', {
  skip: process.env.E48_CONTROL_PIPE_C60 ? false : '未提供 E48_CONTROL_PIPE_C60，未验',
}, () => {
  const data = read(process.env.E48_CONTROL_PIPE_C60)
  assert.doesNotThrow(() => verifyContinuation(data, 'C60'))
  assert.throws(() => verifyContinuation(data, 'C84'))
  const renamed = Buffer.from(data.toString().replaceAll('C60', 'C84').replaceAll('c60', 'c84'))
  assert.throws(() => verifyContinuation(renamed, 'C84'))
  assert.throws(() => verifyContinuation(data, 'C61'))
})

test('E48_WORK 下实际构建 C84 控制输入：源对、导入、挂载、槽位与旧合同独立', {
  skip: process.env.E48_WORK ? false : '未提供 E48_WORK，未验',
}, async () => {
  const { observedInputs } = await import('./observe-prepare.mjs')
  const data = await observedInputs(process.env.E48_WORK, 'C84')
  for (const name of ['stage-no-action.mjs', 'core-scope.mjs', 'control-overlay.mjs', 'control-inputs.mjs']) {
    assert.ok(Buffer.isBuffer(data[name]) && data[name].length > 0, name)
  }

  const text = data['control-inputs.mjs'].toString()
  assert.ok(text.startsWith(INPUTS_PREFIX), '控制输入前缀')
  const { manifest, source } = JSON.parse(text.slice(INPUTS_PREFIX.length))
  assert.equal(manifest.scope, 'K11L-R + C84')
  assert.equal(manifest.changes.length, 21)
  assert.equal(Object.keys(source).length, 430)
  const changed = Object.entries(source).filter(([, pair]) => pair[0] !== pair[1])
  assert.equal(changed.length, 10)
  assert.deepEqual(source['src/platform/account-context/ppStageEvidence.ts'], [STAGE_BEFORE, STAGE_AFTER])
  assert.deepEqual(source['src/platform/account-context/planCoordination.ts'], [SCOPE_BEFORE, SCOPE_AFTER])
  assert.notEqual(manifest.contract.rows.sha256, controlManifest('C60').contract.rows.sha256)

  const overlay = data['control-overlay.mjs'].toString()
  for (const needle of [
    "import * as stage from './stage-no-action.mjs'",
    "import * as scope from './core-scope.mjs'",
    "import * as view from './transition-readback.mjs'",
    "assert.equal(typeof stage.patchSource, 'function', 'stage-no-action API')",
    "assert.equal(typeof scope.patchSource, 'function', 'core-scope API')",
    "if (name === 'src/platform/account-context/ppStageEvidence.ts') {",
    "if (name === 'src/platform/account-context/planCoordination.ts') {",
    "assert.equal(sha(next), stage.sourceBefore, name)",
    "assert.equal(sha(next), stage.sourceAfter, name)",
    "assert.equal(sha(next), scope.PINNED, name)",
    "assert.equal(sha(next), '" + SCOPE_AFTER + "', name)",
    'assert.equal(changed, 10)',
    '  replaceHtmlMaps(ledger)',
    '  replacePlanCoordinationMaps(ledger)',
    'function replaceHtmlMaps(rows) {',
    'function replacePlanCoordinationMaps(rows) {',
    'E48_C84_COMPILED ',
  ]) {
    assert.ok(overlay.includes(needle), '缺少: ' + needle)
  }
  assert.ok(!overlay.includes('assert.equal(changed, 8)'), 'C84 不得沿用 C60 计数')

  const script = data['entry.sh'].toString()
  const binds = prefix => script.split('\n')
    .filter(line => line.trimStart().startsWith('bind_post ' + prefix)).length
  assert.equal(binds('src/'), changed.length)
  assert.equal(binds('dist/'), 2 * manifest.changes.length)
  assert.equal(binds('drain.ts'), 1)
  assert.equal(binds('rows.json'), 1)
  for (const needle of [
    '--label c84-runtime', '--label c84-input', 'E48_G6_LEDGER_INSTALLED ',
    '--expect ' + manifest.C.digest, '--files ' + manifest.C.files, '--bytes ' + manifest.C.bytes,
    manifest.contract.rows.sha256,
  ]) {
    assert.ok(script.includes(needle), '缺少: ' + needle)
  }

  const slots = data['slots.mjs'].toString()
  assert.ok(slots.includes(JSON.stringify([manifest.slots.N.files, manifest.slots.C.files, manifest.slots.R.files,
    manifest.slots.add.files, manifest.slots.save.files])), '槽位件数')
  const kib = manifest.slots.N.kib4 + manifest.slots.C.kib4 + manifest.slots.add.kib4
  assert.equal(kib, manifest.slots.R.kib4 + manifest.slots.C.kib4 + manifest.slots.save.kib4)
  assert.ok(slots.includes('assert.equal(kib,' + kib + ')'), '槽位 kib')
  assert.ok(data['compact-live.mjs'].toString().includes(JSON.stringify(manifest.budget)), '预算')
})

test('第 88 批按原摘要回读；拒绝旧候选身份、漏挂载和错误续办数', {
  skip: process.env.E48_CONTROL_PIPE_C84 ? false : '未提供 E48_CONTROL_PIPE_C84，未验',
}, () => {
  const summary = JSON.parse(readFileSync(new URL('./observed-84.json', import.meta.url)))
  const data = read(process.env.E48_CONTROL_PIPE_C84, summary.manual.inflight.raw)
  assert.deepEqual(verifyContinuation(data, 'C84'), summary)
  const compact = verifyCompact(data, controlManifest('C84').slots, 'C84')
  assert.deepEqual(compact.transitions.map(row => [row.offset, row.moved, row.repeated]),
    [[0, 578, 0], [327, 328, 0], [0, 621, 0]])
  for (const other of ['C48', 'C60', 'C65']) assert.throws(() => verifyContinuation(data, other))
  const rows = data.toString().split('\n')
  for (const marker of ['E48_C84_COMPILED ', 'E48_G6_LEDGER_INSTALLED ', '{"label":"c84-input",', '{"label":"c84-runtime",']) {
    const index = rows.findIndex(line => line.startsWith(marker))
    assert.ok(index >= 0, marker)
    assert.throws(() => verifyContinuation(Buffer.from(rows.toSpliced(index, 1).join('\n')), 'C84'))
  }

  const i = rows.findIndex(line => line.startsWith('E48_COMPACT ') && JSON.parse(line.slice(12)).resume?.stage === 2)
  assert.ok(i >= 0)
  const event = JSON.parse(rows[i].slice(12))
  assert.deepEqual([event.resume.offset, event.resume.moved, event.again.moved], [327, 328, 0])
  for (const key of ['resume', 'again']) {
    const changed = structuredClone(event)
    changed[key].moved++
    const altered = rows.with(i, 'E48_COMPACT ' + JSON.stringify(changed)).join('\n')
    assert.throws(() => verifyContinuation(Buffer.from(altered), 'C84'))
  }
})
