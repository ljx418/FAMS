// 历史修订装配侧闸门的纯测试：不读工作区、不联网、不装配；真实补丁与真实 verify 只作只读输入。
// 正例只用真实补丁、真实 verify 与固定钉；合成数据只作反控，不得当作任何真实批次的证据。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  HISTORY_DIR, HISTORY_FILES, HISTORY_OVERLAY_KEYS, HISTORY_PATCH_BYTES, HISTORY_PATCH_SHA,
  HISTORY_SCOPE, HISTORY_SOURCE_BYTES, HISTORY_TARGETS, HISTORY_VERIFY_ANCHOR_OVERLAY,
  HISTORY_VERIFY_ANCHOR_SEALED, HISTORY_VERIFY_ANCHOR_TAIL, assertHistoryPatch,
  assertHistoryPatchPaths, assertHistoryScope, assertHistoryTargets, assertS1PlanInputs,
  historyInputs, historyOverlay, historyPatchPaths, historyPlanInputs, historyVerifyVariant,
  sealHistoryScope,
} from './history-assembly.mjs'
import {
  S1_ANALYSIS_POSTIMAGE, S1_ANALYSIS_POSTIMAGE_BYTES, S1_ANALYSIS_PREIMAGE, S1_ANALYSIS_SOURCE,
  S1_EXPECTED, S1_MODULE_BYTES, S1_MODULE_SHA, S1_PATCH_BYTES, S1_PATCH_SHA, S1_SEALED_FILES,
  S1_SOURCE_MODULE, s1VerifyVariant,
} from './s1-assembly.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const patchFile = process.env.HISTORY_PATCH_FILE
  ?? fileURLToPath(new URL('../../regression/position/s1-history/history-guard.patch', import.meta.url))
const verifyFile = process.env.HISTORY_VERIFY_FILE
  ?? fileURLToPath(new URL('../bplus-verify.mjs', import.meta.url))
const patch = readFileSync(patchFile)
const verify = readFileSync(verifyFile)
const names = HISTORY_TARGETS.map(target => target.name)
const filler = 'a'.repeat(64)

function syntheticPrior(size = S1_SEALED_FILES) {
  const prior = new Map()
  for (let i = 0; i < size - HISTORY_TARGETS.length; i++) prior.set('backend/src/filler-' + i + '.ts', filler)
  for (const target of HISTORY_TARGETS) prior.set(target.name, target.preimage)
  return prior
}

function syntheticPatch(path, lines, head = null) {
  const header = 'diff --git a/' + path + ' b/' + path + '\n--- a/' + path + '\n+++ b/' + path + '\n'
  return header + (head ?? '@@ -1,1 +1,1 @@\n') + lines.join('\n') + '\n'
}

test('三源钉：路径、摘要与已核 126 前身关系', () => {
  assert.equal(assertHistoryTargets(), HISTORY_TARGETS)
  assert.deepEqual(names, [
    'backend/src/services/review/alipayTransitionAnalysis.ts',
    'backend/src/services/review/alipayTransitionSource.ts',
    'backend/src/services/review/r4PositionProjection.ts',
  ])
  assert.equal(HISTORY_TARGETS[0].preimage, S1_ANALYSIS_POSTIMAGE)
  assert.equal(HISTORY_TARGETS[1].preimage, S1_MODULE_SHA)
  assert.equal(HISTORY_FILES, S1_SEALED_FILES)
  assert.equal(HISTORY_FILES, 626)
  assert.equal(HISTORY_OVERLAY_KEYS, 19)
  assert.equal(HISTORY_SCOPE, '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3')
  assert.equal(HISTORY_SOURCE_BYTES, 13837370)
  assert.equal(HISTORY_PATCH_BYTES, 21404)
  assert.equal(HISTORY_DIR, 'backend/src/services/review')
})

test('真实补丁过闸：长度、摘要、结构与三源路径', () => {
  assert.equal(patch.length, HISTORY_PATCH_BYTES)
  assert.equal(sha(patch), HISTORY_PATCH_SHA)
  assert.deepEqual(assertHistoryPatch(patch), names)
  assert.deepEqual(historyPatchPaths(patch), names)
  assert.deepEqual(assertHistoryPatchPaths(historyPatchPaths(patch)), names)
})

test('补丁反例：截断、错摘要、非字节与路径集合', () => {
  assert.throws(() => assertHistoryPatch(Buffer.concat([patch, Buffer.from('x')])), /history patch bytes/)
  assert.throws(() => assertHistoryPatch(patch.subarray(0, patch.length - 1)), /history patch (bytes|digest)/)
  const flipped = Buffer.from(patch)
  flipped[10] = flipped[10] === 0x61 ? 0x62 : flipped[10] + 1
  assert.throws(() => assertHistoryPatch(flipped), /history patch digest/)
  assert.throws(() => assertHistoryPatch(patch.toString('utf8')), /history patch must be bytes/)
  assert.throws(() => assertHistoryPatchPaths([...names, 'backend/src/services/review/extra.ts']),
    /exactly the three targets/)
  assert.throws(() => assertHistoryPatchPaths(names.slice(0, 2)), /exactly the three targets/)
  assert.throws(() => assertHistoryPatchPaths([names[0], names[0], names[1]]), /duplicate/)
  assert.throws(() => assertHistoryPatchPaths(['backend/src/other/x.ts', names[1], names[2]]), /outside/)
})

test('补丁结构反例：新增、改名、索引行、计数不自洽与缺尾换行', () => {
  assert.deepEqual(historyPatchPaths(Buffer.from(syntheticPatch('backend/src/services/review/x.ts', ['-a', '+b']))),
    ['backend/src/services/review/x.ts'])
  const renamed = 'diff --git a/backend/src/services/review/x.ts b/backend/src/services/review/y.ts\n'
    + '--- a/backend/src/services/review/x.ts\n+++ b/backend/src/services/review/y.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n'
  assert.throws(() => historyPatchPaths(Buffer.from(renamed)), /must not rename/)
  const newFile = 'diff --git a/backend/src/services/review/x.ts b/backend/src/services/review/x.ts\n'
    + 'new file mode 100644\n--- a/backend/src/services/review/x.ts\n+++ b/backend/src/services/review/x.ts\n'
    + '@@ -1,1 +1,1 @@\n-a\n+b\n'
  assert.throws(() => historyPatchPaths(Buffer.from(newFile)), /history patch file header/)
  const indexed = 'diff --git a/backend/src/services/review/x.ts b/backend/src/services/review/x.ts\n'
    + '--- a/backend/src/services/review/x.ts\n+++ b/backend/src/services/review/x.ts\n'
    + 'index 1111111..2222222 100644\n@@ -1,1 +1,1 @@\n-a\n+b\n'
  assert.throws(() => historyPatchPaths(Buffer.from(indexed)), /unexpected history patch line/)
  assert.throws(() => historyPatchPaths(Buffer.from(
    syntheticPatch('backend/src/services/review/x.ts', ['-a', '+b'], '@@ -1,2 +1,1 @@\n'))), /history hunk counts/)
  assert.throws(() => historyPatchPaths(Buffer.from(
    syntheticPatch('backend/src/services/review/x.ts', ['-a', '+b']).slice(0, -1))), /end with a newline/)
  assert.throws(() => historyPatchPaths(Buffer.from(
    'diff --git a/backend/src/services/review/x.ts b/backend/src/services/review/x.ts\n'
    + '--- a/backend/src/services/review/x.ts\n+++ b/backend/src/services/review/x.ts\n-a\n+b\n')),
    /body before any hunk/)
})

test('scope 复算反例：前身、件数、输入与尺寸形状', () => {
  const prior = syntheticPrior()
  const inputs = historyInputs()
  assert.deepEqual(inputs, Object.fromEntries(HISTORY_TARGETS.map(target => [target.name, target.postimage])))
  assert.equal(prior.size, S1_SEALED_FILES)
  assert.throws(() => sealHistoryScope({ prior, inputs }), /must start from the sealed 126 scope/)
  assert.throws(() => sealHistoryScope({ prior: null, inputs }), /history prior must be a Map/)
  assert.throws(() => sealHistoryScope({ prior: syntheticPrior(625), inputs }),
    /history prior must be the sealed 126 scope/)
  assert.throws(() => sealHistoryScope({ prior, inputs: null }), /history inputs must be an object/)
  assert.throws(() => sealHistoryScope({ prior, inputs: { ...inputs, 'backend/src/extra.ts': filler } }),
    /history inputs must be exactly the three targets/)
  assert.throws(() => sealHistoryScope({ prior, inputs: { [names[0]]: HISTORY_TARGETS[0].postimage } }),
    /history inputs must be exactly the three targets/)
  const sizes = new Map([...prior.keys()].map(name => [name, 10]))
  sizes.delete(names[0])
  assert.throws(() => sealHistoryScope({ prior, inputs, sizes }),
    /history sizes must cover every sealed file/)
  assert.throws(() => sealHistoryScope({ prior, inputs, sizes: {} }), /history sizes must be a Map/)
  assert.equal(assertHistoryScope({ scope: HISTORY_SCOPE }).scope, HISTORY_SCOPE)
  assert.throws(() => assertHistoryScope({ scope: S1_EXPECTED.scope }), /history sealed scope mismatch/)
})

test('overlay 终像与 126 中间态分清，19 项不增不减', () => {
  const overlay = {}
  for (let i = 0; i < 16; i++) overlay['backend/src/filler-' + i + '.ts'] = { hash: 'b'.repeat(64) }
  for (const target of HISTORY_TARGETS) overlay[target.name] = { hash: target.preimage }
  assert.equal(Object.keys(overlay).length, HISTORY_OVERLAY_KEYS)
  const next = historyOverlay(overlay)
  assert.equal(Object.keys(next).length, HISTORY_OVERLAY_KEYS)
  for (const target of HISTORY_TARGETS) assert.equal(next[target.name].hash, target.postimage)
  for (const [key, value] of Object.entries(overlay)) {
    if (names.includes(key)) continue
    assert.deepEqual(next[key], value)
  }
  const alreadyFinal = { ...overlay, [names[0]]: { hash: HISTORY_TARGETS[0].postimage } }
  assert.throws(() => historyOverlay(alreadyFinal), /must start from the 126 image/)
  const missing = { ...overlay }
  delete missing[names[2]]
  assert.throws(() => historyOverlay(missing), /must carry exactly 19 keys/)
  const noEntry = { ...overlay, [names[1]]: 'nope' }
  assert.throws(() => historyOverlay(noEntry), /history overlay must carry/)
})

test('计划输入反例：不能靠传入自报摘要', () => {
  const base = {
    files: S1_SEALED_FILES,
    priorScope: 'c'.repeat(64),
    analysis: {
      name: S1_ANALYSIS_SOURCE, preimage: S1_ANALYSIS_PREIMAGE, postimage: S1_ANALYSIS_POSTIMAGE,
      postimageBytes: S1_ANALYSIS_POSTIMAGE_BYTES, patchSha256: S1_PATCH_SHA, patchBytes: S1_PATCH_BYTES,
      patch: Buffer.alloc(S1_PATCH_BYTES).toString('base64'),
    },
    module: {
      name: S1_SOURCE_MODULE, sha256: S1_MODULE_SHA, bytes: S1_MODULE_BYTES,
      content: Buffer.alloc(S1_MODULE_BYTES).toString('base64'),
    },
  }
  assert.throws(() => assertS1PlanInputs(null), /S1 plan inputs must be an object/)
  assert.throws(() => assertS1PlanInputs(base), /S1 patch digest/)
  assert.throws(() => assertS1PlanInputs({ ...base, files: 625 }), /S1 plan inputs files/)
  assert.throws(() => assertS1PlanInputs({ ...base, priorScope: 'nope' }), /S1 prior scope/)
  assert.throws(() => historyPlanInputs({ patch, s1: base }), /S1 patch digest/)
  assert.throws(() => historyPlanInputs({ patch: 'x', s1: base }), /history patch must be bytes/)
})

test('verify 变体：在真实原件上追加历史一步，原件与 S1 变体逐字节不变', () => {
  const original = verify.toString('utf8')
  assert(!original.includes('plan.history'), '原件不得含历史一步')
  const s1 = s1VerifyVariant(verify)
  const s1Text = s1.toString('utf8')
  assert(!s1Text.includes('plan.history'), 'S1 变体不得含历史一步')
  const variant = historyVerifyVariant(verify)
  const text = variant.toString('utf8')
  assert(text.includes('checkScope(plan.history ? plan.history.priorScope : plan.scope)'))
  assert(text.includes("'history pre-image digest: '"))
  assert(text.includes("'history post-image digest: '"))
  assert(text.includes("'history source bytes'"))
  assert(text.includes("'history overlay final digest: '"))
  assert(text.includes("'history pre-image must belong to the sealed 126 tree: '"))
  assert(text.includes("assert(!plan.history || plan.s1, 'history requires the sealed 126 step')"))
  assert(text.includes("assert(!plan.history || Array.isArray(plan.history.targets), 'history targets must be an array')"))
  // 107 → 126 的原检查逐字保留。
  assert(text.includes("'sealed inputs must be 17'"))
  assert(text.includes("'sealed patch digest'"))
  assert(text.includes("'S1 analysis pre-image must belong to the sealed 625 tree'"))
  assert(text.includes("'S1 source module must not exist in the sealed 625 tree'"))
  assert(text.includes("'S1 sealed files must be '"))
  // 三个锚点各自只出现一次，且替换后不再残留。
  assert(!text.includes(HISTORY_VERIFY_ANCHOR_OVERLAY))
  assert(!text.includes(HISTORY_VERIFY_ANCHOR_SEALED))
  assert(!text.includes(HISTORY_VERIFY_ANCHOR_TAIL))
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: variant })
  assert.equal(verify.toString('utf8'), original, '原件字节不得改变')
})

test('verify 变体反例：锚点缺失或已被消费一律拒绝', () => {
  assert.throws(() => historyVerifyVariant(s1VerifyVariant(verify)), /must appear exactly once/)
  const broken = Buffer.from(verify.toString('utf8')
    .replace("'sealed overlay digest: ' + name", "'sealed overlay digest'"))
  assert.throws(() => historyVerifyVariant(broken), /history sealed digest anchor must appear exactly once/)
  const doubled = Buffer.from(verify.toString('utf8') + verify.toString('utf8'))
  assert.throws(() => historyVerifyVariant(doubled), /must appear exactly once/)
})
