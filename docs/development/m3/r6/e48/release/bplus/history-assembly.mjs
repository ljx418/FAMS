// 历史修订（已核 126 → 修订后）装配侧的纯函数：固定补丁与三源前后像的闸门、scope 与 overlay 核验，
// 以及在原 bplus-verify.mjs 的 S1 变体上追加历史一步的生成函数。
// 不读工作区源码、不读期望文件、不联网、无副作用；只被 bplus-check.mjs 与本包自测引用。
// 以已核 126 为唯一前身：不改原模块、不改原输出，也不生成任何假编译或装配回执。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  S1_ANALYSIS_POSTIMAGE, S1_ANALYSIS_POSTIMAGE_BYTES, S1_ANALYSIS_PREIMAGE, S1_ANALYSIS_SOURCE,
  S1_EXPECTED, S1_MODULE_BYTES, S1_MODULE_SHA, S1_PATCH_BYTES, S1_PATCH_SHA, S1_SEALED_FILES,
  S1_SOURCE_MODULE, s1VerifyVariant,
} from './s1-assembly.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const DIGEST = /^[a-f0-9]{64}$/
const NL = String.fromCharCode(10)

// 相对 bplus-check.mjs 所在 release 目录的取件路径；按固定摘要读入，不复制依赖树。
export const HISTORY_PATCH_FILE = '../regression/position/s1-history/history-guard.patch'
export const HISTORY_PATCH_SHA = '2726be8f52078258f5c03b8fa3b3553dcc93b3b618f79dd6a0b8f307e680beb6'
export const HISTORY_PATCH_BYTES = 18604
export const HISTORY_DIR = 'backend/src/services/review'
// 126 是唯一前身：修订前后件数不变，只改固定三源。
export const HISTORY_FILES = 626
export const HISTORY_OVERLAY_KEYS = 19
export const HISTORY_SCOPE = 'b0fb84720844ce6d80988375a78d54a3100f633d3a35f58acc42b6f64c71bcc6'
export const HISTORY_SOURCE_BYTES = 13835682

// 固定三源：前像必须正是已核 126 的后像（来源模块与投影件），后像是修订后像。
export const HISTORY_TARGETS = Object.freeze([
  Object.freeze({ name: 'backend/src/services/review/alipayTransitionAnalysis.ts',
    preimage: '8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb',
    postimage: 'f792859b2724feefd63d8bb34cef3f807a207bf7549f28a4b783bb3a3c5c580d' }),
  Object.freeze({ name: 'backend/src/services/review/alipayTransitionSource.ts',
    preimage: '7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34',
    postimage: 'ab2322dd62cedb41ea4edefe8b11f356b8ad42028866544bf53cf6cf0386a9bc' }),
  Object.freeze({ name: 'backend/src/services/review/r4PositionProjection.ts',
    preimage: '266384c7a01b2b85bfd62634e37c92beaabf7315c8094761073e565021d3bcc9',
    postimage: 'c8e8e5f520dac508c0919ce71a24616dccb3bec26b7c55aee6edf75d27d3cce0' }),
])

// 三源钉的形状与 126 前身关系：路径安全、摘要成对、且前像必须等于 S1 的两件后像。
export function assertHistoryTargets() {
  assert.equal(HISTORY_TARGETS.length, 3, 'history targets must be exactly three')
  const names = HISTORY_TARGETS.map(target => target.name)
  assert.equal(new Set(names).size, 3, 'duplicate history target')
  for (const target of HISTORY_TARGETS) {
    assert(typeof target.name === 'string' && target.name.startsWith(HISTORY_DIR + '/'),
      'history target must live under ' + HISTORY_DIR + ': ' + target.name)
    assert(/^[\w./-]+$/.test(target.name) && !target.name.includes('..') && !target.name.includes('.git'),
      'history target path: ' + target.name)
    assert(DIGEST.test(target.preimage) && DIGEST.test(target.postimage),
      'history target digest shape: ' + target.name)
    assert.notEqual(target.preimage, target.postimage, 'history target must change: ' + target.name)
  }
  assert.equal(HISTORY_TARGETS[0].name, S1_ANALYSIS_SOURCE, 'history target 0 must be the S1 analysis service')
  assert.equal(HISTORY_TARGETS[0].preimage, S1_ANALYSIS_POSTIMAGE,
    'history target 0 pre-image must be the sealed 126 analysis image')
  assert.equal(HISTORY_TARGETS[1].name, S1_SOURCE_MODULE, 'history target 1 must be the S1 source module')
  assert.equal(HISTORY_TARGETS[1].preimage, S1_MODULE_SHA,
    'history target 1 pre-image must be the sealed 126 source module')
  assert.equal(HISTORY_FILES, S1_SEALED_FILES, 'history must not add or remove sealed files')
  return HISTORY_TARGETS
}

function hunkHead(line) {
  if (!line.startsWith('@@ -')) return null
  const parts = line.slice(3).split(' @@')[0].split(' ')
  if (parts.length !== 2) return null
  const nums = []
  for (const [index, part] of parts.entries()) {
    const sign = index === 0 ? '-' : '+'
    if (!part.startsWith(sign)) return null
    const fields = part.slice(1).split(',')
    if (fields.length > 2 || !fields.every(field => /^\d+$/.test(field))) return null
    nums.push({ start: Number(fields[0]), count: fields.length === 2 ? Number(fields[1]) : 1 })
  }
  return { oldCount: nums[0].count, newCount: nums[1].count }
}

// 补丁结构纯闸门：只接受若干段 a==b 的纯修改 diff；无新增、删除、改名、模式或二进制；
// 每个 hunk 的实际行数必须与声明计数一致。返回按出现顺序的路径数组。
export function historyPatchPaths(patch) {
  assert(Buffer.isBuffer(patch) && patch.length > 0, 'history patch must be bytes')
  const lines = patch.toString('utf8').split(NL)
  assert.equal(lines.pop(), '', 'history patch must end with a newline')
  assert(lines.length > 0 && lines[0].startsWith('diff --git '), 'history patch must start with a diff header')
  const out = []
  let i = 0
  const total = lines.length
  while (i < total) {
    const head = lines[i].split(' ')
    assert(head.length === 4 && head[0] === 'diff' && head[1] === '--git'
      && head[2].startsWith('a/') && head[3].startsWith('b/'), 'history patch header')
    const from = head[2].slice(2)
    assert.equal(from, head[3].slice(2), 'history patch must not rename a file')
    assert(/^[\w./-]+$/.test(from) && !from.includes('..') && !from.includes('.git')
      && !/[*?[]/.test(from), 'history patch path: ' + from)
    assert(!out.includes(from), 'duplicate history patch path: ' + from)
    assert(i + 2 < total && lines[i + 1] === '--- a/' + from && lines[i + 2] === '+++ b/' + from,
      'history patch file header')
    i += 3
    let hunks = 0
    let oldLines = 0
    let newLines = 0
    let want = null
    while (i < total && !lines[i].startsWith('diff --git ')) {
      const line = lines[i]
      if (line.startsWith('@@ ')) {
        if (want !== null) {
          assert(oldLines === want.oldCount && newLines === want.newCount, 'history hunk counts')
        }
        want = hunkHead(line)
        assert(want !== null, 'history hunk header')
        hunks += 1
        oldLines = 0
        newLines = 0
      } else if (line.startsWith('\\ ')) {
        assert(hunks > 0, 'history patch escape line before any hunk')
      } else if (line[0] === ' ' || line[0] === '+' || line[0] === '-' || line === '') {
        // 空行按被剥去前导空格的空上下文行计，仍须与声明计数自洽。
        assert(hunks > 0, 'history patch body before any hunk')
        if (line[0] === '-') oldLines += 1
        else if (line[0] === '+') newLines += 1
        else { oldLines += 1; newLines += 1 }
      } else {
        assert.fail('unexpected history patch line: ' + line.slice(0, 48))
      }
      i += 1
    }
    assert(hunks > 0 && oldLines === want.oldCount && newLines === want.newCount, 'history hunk counts')
    out.push(from)
  }
  return out
}

// 路径集合必须与固定三源精确一致：多路径、缺项、重复与目录外路径一律拒绝。
export function assertHistoryPatchPaths(paths) {
  assertHistoryTargets()
  assert(Array.isArray(paths) && paths.length > 0, 'history patch paths must be an array')
  assert.equal(new Set(paths).size, paths.length, 'duplicate history patch path')
  for (const path of paths) {
    assert(typeof path === 'string' && path.startsWith(HISTORY_DIR + '/'),
      'history patch path outside ' + HISTORY_DIR + ': ' + path)
  }
  const wanted = HISTORY_TARGETS.map(target => target.name)
  assert.deepEqual([...paths].sort(), [...wanted].sort(), 'history patch must cover exactly the three targets')
  return paths
}

// 补丁闸门：长度与全 SHA 先验，结构与路径集合再验；不自报摘要，也不接受替代补丁。
export function assertHistoryPatch(patch) {
  assert(Buffer.isBuffer(patch), 'history patch must be bytes')
  assert.equal(patch.length, HISTORY_PATCH_BYTES, 'history patch bytes')
  assert.equal(sha(patch), HISTORY_PATCH_SHA, 'history patch digest')
  const paths = historyPatchPaths(patch)
  assertHistoryPatchPaths(paths)
  return paths
}

// 修订后像的输入表：只取已提交钉，调用方不得自报摘要。
export function historyInputs() {
  assertHistoryTargets()
  return Object.fromEntries(HISTORY_TARGETS.map(target => [target.name, target.postimage]))
}

// 修订后的 626 源作用域复算：前像必须正是已核 126 的整树，逐件核三源前像与钉死后像，
// 只改这三件、不少不多；实算 scope 必须等于已提交值。
export function sealHistoryScope({ prior, inputs, sizes }) {
  assertHistoryTargets()
  assert(inputs !== null && typeof inputs === 'object' && !Array.isArray(inputs),
    'history inputs must be an object')
  const names = HISTORY_TARGETS.map(target => target.name)
  assert.deepEqual(Object.keys(inputs).sort(), [...names].sort(),
    'history inputs must be exactly the three targets')
  assert(prior instanceof Map, 'history prior must be a Map')
  assert.equal(prior.size, S1_SEALED_FILES, 'history prior must be the sealed 126 scope')
  if (sizes !== undefined) {
    assert(sizes instanceof Map, 'history sizes must be a Map')
    assert.deepEqual([...sizes.keys()].sort(), [...prior.keys()].sort(),
      'history sizes must cover every sealed file')
  }
  const priorScope = sha([...prior.keys()].sort().map(name => prior.get(name) + '  ' + name + NL).join(''))
  assert.equal(priorScope, S1_EXPECTED.scope, 'history must start from the sealed 126 scope')
  const next = new Map(prior)
  const modified = []
  for (const target of HISTORY_TARGETS) {
    assert.equal(prior.get(target.name), target.preimage,
      'history pre-image must be the sealed 126 image: ' + target.name)
    const digest = inputs[target.name]
    assert(typeof digest === 'string' && DIGEST.test(digest), 'history input digest: ' + target.name)
    assert.equal(digest, target.postimage, 'history input must be the pinned post-image: ' + target.name)
    assert.notEqual(prior.get(target.name), digest, 'history input must change the file: ' + target.name)
    next.set(target.name, digest)
    modified.push(target.name)
  }
  assert.equal(next.size, HISTORY_FILES, 'history must not add or remove sealed files')
  for (const [name, digest] of prior) {
    if (names.includes(name)) continue
    assert.equal(next.get(name), digest, 'only the three history targets may change: ' + name)
  }
  if (sizes !== undefined) {
    let total = 0
    for (const name of next.keys()) {
      const size = sizes.get(name)
      assert(Number.isSafeInteger(size) && size > 0, 'history size: ' + name)
      total += size
    }
    assert.equal(total, HISTORY_SOURCE_BYTES, 'history source bytes')
  }
  const scope = sha([...next.keys()].sort().map(name => next.get(name) + '  ' + name + NL).join(''))
  assert.equal(scope, HISTORY_SCOPE, 'history scope')
  return { scope, priorScope, modified, names: next }
}

export function assertHistoryScope(sealed) {
  assert(sealed !== null && typeof sealed === 'object' && typeof sealed.scope === 'string',
    'history sealed scope must be an object')
  assert.equal(sealed.scope, HISTORY_SCOPE, 'history sealed scope mismatch')
  return sealed
}

// 19 项 overlay 的终像：输入必须是 126 中间态（两件 S1 后像与 17 件里的投影件），
// 输出换成修订后像；键数与其它键逐字不变，不放松既有 17/19 件核验。
export function historyOverlay(overlay) {
  assert(overlay !== null && typeof overlay === 'object' && !Array.isArray(overlay),
    'sealed overlay must be an object')
  assertHistoryTargets()
  assert.equal(Object.keys(overlay).length, HISTORY_OVERLAY_KEYS,
    'history overlay must carry exactly ' + HISTORY_OVERLAY_KEYS + ' keys')
  const next = { ...overlay }
  for (const target of HISTORY_TARGETS) {
    const entry = overlay[target.name]
    assert(entry !== null && typeof entry === 'object' && typeof entry.hash === 'string',
      'history overlay must carry ' + target.name)
    assert.equal(entry.hash, target.preimage,
      'history overlay must start from the 126 image: ' + target.name)
    next[target.name] = { hash: target.postimage }
  }
  assert.equal(Object.keys(next).length, HISTORY_OVERLAY_KEYS, 'history overlay must not add or remove keys')
  return next
}

// 已核 126 的计划输入必须逐项复算：不能靠传入自报摘要。
export function assertS1PlanInputs(s1) {
  assert(s1 !== null && typeof s1 === 'object' && !Array.isArray(s1), 'S1 plan inputs must be an object')
  assert.equal(s1.files, S1_SEALED_FILES, 'S1 plan inputs files')
  assert(typeof s1.priorScope === 'string' && DIGEST.test(s1.priorScope), 'S1 prior scope')
  const analysis = s1.analysis
  assert(analysis !== null && typeof analysis === 'object', 'S1 analysis inputs')
  assert.equal(analysis.name, S1_ANALYSIS_SOURCE, 'S1 analysis name')
  assert.equal(analysis.preimage, S1_ANALYSIS_PREIMAGE, 'S1 analysis pre-image')
  assert.equal(analysis.postimage, S1_ANALYSIS_POSTIMAGE, 'S1 analysis post-image')
  assert.equal(analysis.postimageBytes, S1_ANALYSIS_POSTIMAGE_BYTES, 'S1 analysis post-image bytes')
  assert.equal(analysis.patchSha256, S1_PATCH_SHA, 'S1 patch digest')
  assert.equal(analysis.patchBytes, S1_PATCH_BYTES, 'S1 patch bytes')
  const patchBytes = Buffer.from(analysis.patch, 'base64')
  assert.equal(patchBytes.length, S1_PATCH_BYTES, 'S1 patch bytes')
  assert.equal(sha(patchBytes), S1_PATCH_SHA, 'S1 patch digest')
  const module = s1.module
  assert(module !== null && typeof module === 'object', 'S1 module inputs')
  assert.equal(module.name, S1_SOURCE_MODULE, 'S1 module name')
  assert.equal(module.sha256, S1_MODULE_SHA, 'S1 source module digest')
  assert.equal(module.bytes, S1_MODULE_BYTES, 'S1 source module bytes')
  const moduleBytes = Buffer.from(module.content, 'base64')
  assert.equal(moduleBytes.length, S1_MODULE_BYTES, 'S1 source module bytes')
  assert.equal(sha(moduleBytes), S1_MODULE_SHA, 'S1 source module digest')
  assert.equal(HISTORY_TARGETS[0].preimage, analysis.postimage, 'history must start from the S1 analysis image')
  assert.equal(HISTORY_TARGETS[1].preimage, module.sha256, 'history must start from the S1 source module')
  return s1
}

// 交给 phase-read-manifest 的历史一步输入：补丁以 base64 内嵌，暂存名闸门不放 .patch/.ts。
export function historyPlanInputs({ patch, s1 }) {
  const paths = assertHistoryPatch(patch)
  assertS1PlanInputs(s1)
  return {
    files: HISTORY_FILES,
    priorScope: S1_EXPECTED.scope,
    scope: HISTORY_SCOPE,
    sourceBytes: HISTORY_SOURCE_BYTES,
    patchSha256: HISTORY_PATCH_SHA,
    patchBytes: HISTORY_PATCH_BYTES,
    patch: patch.toString('base64'),
    targets: HISTORY_TARGETS.map(target => ({
      name: target.name, preimage: target.preimage, postimage: target.postimage })),
    paths,
  }
}

// 三个精确锚点：前两个在 S1 变体的 overlay 段，第三个在 S1 变体的收尾段。
export const HISTORY_VERIFY_ANCHOR_OVERLAY = [
  "      assert.equal(plan.overlay[plan.s1.analysis.name].hash, plan.s1.analysis.postimage, 'S1 analysis overlay digest')",
  "      assert.equal(plan.overlay[plan.s1.module.name].hash, plan.s1.module.sha256, 'S1 module overlay digest')",
  "",
].join(NL)
export const HISTORY_VERIFY_ANCHOR_SEALED =
  "      assert.equal(plan.overlay[name].hash, display?.inputs[name] ?? source.inputs[name], 'sealed overlay digest: ' + name)" + NL
export const HISTORY_VERIFY_ANCHOR_TAIL = [
  "      assert.equal(names.size, s1.files, 'S1 sealed files must be ' + s1.files)",
  "      checkScope(plan.scope)",
  "    }",
  "  } else {",
  "",
].join(NL)

const HISTORY_VERIFY_OVERLAY_BLOCK = [
  "      if (plan.history) {",
  "        // 历史修订：19 项终像；S1 两件与 17 件里的投影件都必须钉终像，不得回退到 126 中间态。",
  "        for (const target of plan.history.targets) {",
  "          assert(plan.overlay[target.name], 'history overlay must keep ' + target.name)",
  "          assert.equal(plan.overlay[target.name].hash, target.postimage, 'history overlay final digest: ' + target.name)",
  "        }",
  "      } else {",
  "        assert.equal(plan.overlay[plan.s1.analysis.name].hash, plan.s1.analysis.postimage, 'S1 analysis overlay digest')",
  "        assert.equal(plan.overlay[plan.s1.module.name].hash, plan.s1.module.sha256, 'S1 module overlay digest')",
  "      }",
  "",
].join(NL)

const HISTORY_VERIFY_SEALED_BLOCK = [
  "      // 历史一步必须挂在已核 126 之后；缺 S1 一步或目标形状非法一律拒绝，不得静默跳过。",
  "      assert(!plan.history || plan.s1, 'history requires the sealed 126 step')",
  "      assert(!plan.history || Array.isArray(plan.history.targets), 'history targets must be an array')",
  "      const historyTarget = plan.history ? plan.history.targets.find(target => target.name === name) : undefined",
  "      if (historyTarget) assert.equal(plan.overlay[name].hash, historyTarget.postimage, 'history overlay final digest: ' + name)",
  "      else assert.equal(plan.overlay[name].hash, display?.inputs[name] ?? source.inputs[name], 'sealed overlay digest: ' + name)",
  "",
].join(NL)

const HISTORY_VERIFY_TAIL_BLOCK = [
  "      assert.equal(names.size, s1.files, 'S1 sealed files must be ' + s1.files)",
  "      // 107 → 126 的原检查逐字保留；历史一步只改固定三源，前后不得增删。",
  "      checkScope(plan.history ? plan.history.priorScope : plan.scope)",
  "      if (plan.history) {",
  "        const history = plan.history",
  "        const historyFiles = history.targets.map(target => 'C/' + target.name)",
  "        for (const file of historyFiles) {",
  "          assert(names.has(file), 'history pre-image must belong to the sealed 126 tree: ' + file)",
  "          const pre = fs.lstatSync(file)",
  "          assert(pre.isFile() && !pre.isSymbolicLink() && pre.nlink === 1,",
  "            'history pre-image must be a single-link regular file: ' + file)",
  "          assert.equal(fs.realpathSync(file), path.resolve(file), file)",
  "        }",
  "        for (const target of history.targets) {",
  "          assert.equal(sha(fs.readFileSync('C/' + target.name)), target.preimage,",
  "            'history pre-image digest: ' + target.name)",
  "        }",
  "        const historyPatch = Buffer.from(history.patch, 'base64')",
  "        assert.equal(sha(historyPatch), history.patchSha256, 'history patch digest')",
  "        assert.equal(historyPatch.length, history.patchBytes, 'history patch bytes')",
  "        for (const file of historyFiles) fs.chmodSync(file, 0o600)",
  "        for (const args of [['--check'], []]) {",
  "          const result = git(['--directory=C', ...args], historyPatch)",
  "          assert(!result.error && !result.signal && result.status === 0,",
  "            'history patch ' + (args[0] ?? 'apply') + ' failed')",
  "        }",
  "        for (const target of history.targets) {",
  "          const file = 'C/' + target.name",
  "          const post = fs.lstatSync(file)",
  "          assert(post.isFile() && !post.isSymbolicLink() && post.nlink === 1,",
  "            'history output must be a single-link regular file: ' + target.name)",
  "          assert.equal(fs.realpathSync(file), path.resolve(file), target.name)",
  "          assert.equal(sha(fs.readFileSync(file)), target.postimage, 'history post-image digest: ' + target.name)",
  "        }",
  "        assert.equal(names.size, history.files, 'history sealed files must be ' + history.files)",
  "        checkScope(plan.scope)",
  "        let historyBytes = 0",
  "        for (const name of names) historyBytes += fs.readFileSync(name).length",
  "        assert.equal(historyBytes, history.sourceBytes, 'history source bytes')",
  "      }",
  "    }",
  "  } else {",
  "",
].join(NL)

// 历史模式专用增量：先完整复用 S1 变体（107 → 126 的原检查逐字保留），
// 再按三个精确锚点追加历史一步；原件与 S1 变体逐字节不变。
export function historyVerifyVariant(original) {
  const s1 = s1VerifyVariant(original)
  const text = Buffer.isBuffer(s1) ? s1.toString('utf8') : String(s1)
  let next = text
  for (const [anchor, block, label] of [
    [HISTORY_VERIFY_ANCHOR_OVERLAY, HISTORY_VERIFY_OVERLAY_BLOCK, 'history overlay anchor'],
    [HISTORY_VERIFY_ANCHOR_SEALED, HISTORY_VERIFY_SEALED_BLOCK, 'history sealed digest anchor'],
    [HISTORY_VERIFY_ANCHOR_TAIL, HISTORY_VERIFY_TAIL_BLOCK, 'history tail anchor'],
  ]) {
    const parts = next.split(anchor)
    assert.equal(parts.length, 2, label + ' must appear exactly once')
    next = parts.join(block)
  }
  assert(next.length > text.length, 'history variant must extend the S1 variant')
  return Buffer.from(next, 'utf8')
}
