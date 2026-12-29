// Derive the B+ three-leg plan from frozen inputs. No staged/live writes or compilation.
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pin, read, sha } from '../../integration/plan.mjs'
import { reviewInputs } from '../candidate-review.mjs'
import { rebuild } from '../candidate48.mjs'
import { applyChanges, inScope, sideSummary } from '../bplus-bundle.mjs'
import {
  patchRollbackReview, beforeReview, reviewPath, patchRollbackRoute, beforeRoute, routePath,
} from './rollback-review.mjs'
import { changeInventory, parseArgs } from './change-inventory.mjs'
import { S1_EXPECTED, S1_TARGETS, applyS1Images, s1CliArgs, s1Images, s1RowsDigest, verifyS1Plan } from './s1-assembly.mjs'

const local = (file, hash) => read(fileURLToPath(new URL(file, import.meta.url)), hash)
const displayHash = 'e212eb7c20539608570efb4a2aa52ad78907d05dd706f862d503052b3da1b0b5'

function applyCandidate(trees, receipt) {
  const original = new Map([...trees.C].filter(([path]) => inScope(path)))
  const changed = applyChanges(original, receipt.changes)
  const reverse = receipt.changes.map(({ path, before, after }) => ({ path, before: after, after: before }))
  assert.deepEqual(applyChanges(changed, reverse), original)
  for (const side of ['backend', 'frontend']) {
    const subset = new Map([...changed].filter(([path]) => path.startsWith(side + '/dist/')))
    assert.deepEqual(sideSummary(subset), receipt.build.sides[side])
  }
  for (const path of original.keys()) trees.C.delete(path)
  for (const [path, entry] of changed) trees.C.set(path, entry)
}

async function derive(work) {
  const display = JSON.parse(local('display-104.json', displayHash))
  const base = JSON.parse(local('candidate-99.json', display.base.candidate99))
  const backend = JSON.parse(local('../candidate-84.json', base.base.candidate84))
  local('candidate.patch', base.source.patch)
  local('current-review-display.patch', display.source.patch)
  local('current-review-binding.patch', display.source.binding)
  local('../bplus-bundle.mjs', display.build.reuse100['bplus-bundle.mjs'])
  const deps = await reviewInputs(work)
  assert.equal(sha(deps.priorBytes), base.base.ledger)
  const rows = JSON.parse(deps.priorBytes)
  const trees = Object.fromEntries(['N', 'C', 'R'].map(role =>
    [role, new Map(rows.filter(row => row[role]).map(row => [row.path, row[role]]))]))
  const plan = () => deps.plan(deps.tools, trees)
  for (const op of backend.changes) {
    const path = 'backend/dist/' + op.name
    assert.deepEqual(trees.C.get(path), op.before)
    trees.C.set(path, op.after)
  }
  assert.equal((await plan()).summary.rows.sha256, base.base.rows)
  for (const receipt of [base, display]) {
    applyCandidate(trees, receipt)
    const stage = await rebuild(deps, (await plan()).rows)
    assert.deepEqual([stage.summary, stage.slots, stage.budget], [receipt.contract, receipt.slots, receipt.budget])
    for (const role of ['N', 'C', 'R']) assert.deepEqual(stage.layers[role], receipt[role])
  }
  assert.equal(display.base.rows, base.contract.rows.sha256)
  assert.equal(display.base.scope, base.source.scope)
  const artifacts = new Map()
  const rollback = [
    [reviewPath, beforeReview, patchRollbackReview],
    [routePath, beforeRoute, patchRollbackRoute],
  ].map(([path, before, transform]) => {
    assert.deepEqual(trees.R.get(path), before)
    const bytes = transform(read(work + '/d47/final/check13/rollback/N/' + path, before.sha256))
    const after = pin(bytes)
    artifacts.set(path, bytes)
    trees.R.set(path, after)
    return { path, before, after }
  })
  const next = await plan()
  const { layers, summary, slots, budget } = await rebuild(deps, next.rows)
  assert.equal(summary.rows.sha256, 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858')
  assert.deepEqual(layers.N, display.N)
  assert.deepEqual(layers.C, display.C)
  assert.notEqual(layers.R.digest, display.R.digest)
  assert.equal(layers.R.files, display.R.files)
  assert.equal(layers.R.bytes, rollback.reduce((n, row) => n - row.before.bytes + row.after.bytes, display.R.bytes))
  assert.deepEqual(summary.legs[0], display.contract.legs[0])
  for (const [i, leg] of summary.legs.entries()) {
    assert.equal(leg.last, 'frontend/dist/index.html')
    if (i) assert.notEqual(leg.digest, display.contract.legs[i].digest)
  }
  const manifest = {
    status: 'ISOLATED_PLAN_ONLY', displayHash, prior: display.contract.rows,
    source: display.source.scope, rollback,
    ...layers, contract: summary, slots, budget,
  }
  return { rows: next.rows, artifacts, manifest, priorBytes: deps.priorBytes, deps, legs: next.legs }
}

export async function buildPlan(work) {
  const { rows, artifacts, manifest, priorBytes } = await derive(work)
  return { rows, artifacts, manifest, priorBytes }
}

// S1 增量（--sealed-s1-assembly）：复用同一 buildPlan / reviewInputs / rebuild 三段，只把已提交的
// 8 项 C 后像套到已封存 107 行表上，再重算行表、槽、腿与预算；derive 的既有行为逐字节不变。
// 真实 dist 字节由隔离侧构建与安装逐件核验；本函数只复算表与槽，不生成任何产物。
const treesOf = rows => Object.fromEntries(['N', 'C', 'R'].map(role =>
  [role, new Map(rows.filter(row => row[role]).map(row => [row.path, row[role]]))]))

export async function buildS1Plan(work, scope) {
  const base = await derive(work)
  assert.equal(s1RowsDigest(base.rows).sha256, S1_EXPECTED.priorRows, 'sealed 107 rows identity')
  const images = s1Images(base.rows)
  const rows = applyS1Images(base.rows, images)
  const next = await base.deps.plan(base.deps.tools, treesOf(rows))
  // 逆向：用同一 plan 对还原树再算一遍，逐行比对 107 的全部原行；派生列由原 compare 重算，
  // 不硬拷旧值、不跳过任何一行，也不接受稀疏腿或缺项。
  const priorByPath = new Map(base.rows.map(row => [row.path, row]))
  const replaced = new Set(S1_TARGETS.filter(t => t.before !== null).map(t => t.path))
  const added = new Set(S1_TARGETS.filter(t => t.before === null).map(t => t.path))
  const reverse = next.rows.filter(row => !added.has(row.path)).map(row => {
    const from = priorByPath.get(row.path)
    assert(from, 'reverse needs a sealed 107 row: ' + row.path)
    return replaced.has(row.path) ? { ...row, C: from.C } : row
  })
  const back = await base.deps.plan(base.deps.tools, treesOf(reverse))
  assert.equal(back.legs.length, 3, 'the reverse plan must keep all three legs')
  assert.deepEqual(back.rows, base.rows, 'the reverse plan must restore every sealed 107 row')
  const { layers, summary, slots, budget } = await rebuild(base.deps, next.rows)
  assert(summary && summary.trees && summary.legs, 'S1 summary must carry trees and legs')
  const checked = verifyS1Plan({
    ledger: JSON.parse(base.priorBytes), prior: base.rows, rows: next.rows, scope,
    trees: summary.trees, legs: summary.legs, layers, slots, budget,
  })
  return {
    rows: next.rows, prior: base.rows, priorBytes: base.priorBytes, deps: base.deps,
    artifacts: base.artifacts, baseManifest: base.manifest,
    legs: next.legs, layers, summary, slots, budget, checked,
    manifest: { ...base.manifest, source: scope, contract: summary, slots, budget,
      N: layers.N, C: layers.C, R: layers.R },
  }
}

// 历史修订候选（已核 126 → 修订后）三段计划的只读复算内核：不写任何产物、不放行、不接外部路径或用户输入，
// 也不新增命令；旧 107/126 的 derive / buildPlan / buildS1Plan 与 CLI 一律不动。
// 变更表由调用方给出（已核 126 到修订后完整后端 dist 的精确有序差分），本函数只做闸门、复算与正反核。
const HISTORY_DIST_SUFFIXES = Object.freeze(['.js', '.js.map', '.d.ts', '.d.ts.map'])

// 三个修订源在 dist 侧的对应件：由钉死的源目录推导，不另写第二份常量。
function historyDistPaths(targets, dir) {
  assert(dir.startsWith('backend/src/'), 'history sources must live under backend/src: ' + dir)
  const distDir = dir.replace('/src/', '/dist/') + '/'
  const paths = new Set()
  for (const target of targets) {
    const name = target.name
    assert(name.startsWith(dir + '/') && name.endsWith('.ts'), 'history target must be a review source: ' + name)
    const stem = name.slice(dir.length + 1, -3)
    for (const suffix of HISTORY_DIST_SUFFIXES) {
      const path = distDir + stem + suffix
      assert(inScope(path), 'history dist path must stay in scope: ' + path)
      paths.add(path)
    }
  }
  assert.equal(paths.size, targets.length * HISTORY_DIST_SUFFIXES.length, 'history dist paths must be unique')
  return paths
}

// 变更闸门：非空、单调唯一、无新增删除、精确键型、只准三源十二件、真变化。
// 条目形状、越界、空变更与假变化一律交给既有 applyChanges 判定，不另写一套。
function assertHistoryChanges(changes, allowed) {
  assert(Array.isArray(changes) && changes.length > 0, 'history changes must be a non-empty array')
  let previous = null
  for (const change of changes) {
    assert(change !== null && typeof change === 'object' && !Array.isArray(change),
      'history change must be an object')
    assert.deepEqual(Object.keys(change).sort(), ['after', 'before', 'path'], 'history change shape')
    const name = change.path
    assert(typeof name === 'string' && inScope(name),
      'history change outside backend/dist or frontend/dist: ' + name)
    assert(allowed.has(name), 'history change outside the three revised sources: ' + name)
    if (previous !== null) assert(name > previous, 'history changes must be strictly ascending by path: ' + name)
    previous = name
    assert(change.before !== null && typeof change.before === 'object' && !Array.isArray(change.before),
      'history change must not add a file: ' + name)
    assert(change.after !== null && typeof change.after === 'object' && !Array.isArray(change.after),
      'history change must not remove a file: ' + name)
    assert.deepEqual(applyChanges(new Map([[name, change.before]]), [change]), new Map([[name, change.after]]),
      'history change must be a real replacement: ' + name)
  }
}

// 整 C 含 dist 之外的生命周期脚本与前端件，而既有 applyChanges 只接受 dist 路径（dropPlaceholders 会拒 scripts/…）。
// 因此只在完整 C 的副本上，对已声明且已由闸门限定为三源十二件的路径应用变更并写回；
// 其余条目（生命周期脚本、frontend/dist 与未变 dist 件）原样保留，原树不被改写；inScope 与旧行为一律不改。
export function applyHistoryChanges(fullTree, changes, allowed) {
  assert(fullTree instanceof Map, 'history C tree must be a Map')
  assert(allowed instanceof Set, 'history allowed paths must be a Set')
  assert(Array.isArray(changes) && changes.length > 0, 'history changes must be a non-empty array')
  const subset = new Map()
  for (const change of changes) {
    assert(change !== null && typeof change === 'object' && !Array.isArray(change),
      'history change must be an object')
    assert(allowed.has(change.path), 'history change outside the three revised sources: ' + change.path)
    const current = fullTree.get(change.path)
    assert(current !== undefined, 'history change needs a sealed 126 C file: ' + change.path)
    subset.set(change.path, current)
  }
  const applied = applyChanges(subset, changes)
  const next = new Map(fullTree)
  for (const change of changes) {
    const entry = applied.get(change.path)
    assert(entry !== undefined, 'history change must stay in the C tree: ' + change.path)
    next.set(change.path, entry)
  }
  assert.deepEqual([...next.keys()].sort(), [...fullTree.keys()].sort(), 'history must not add or remove C files')
  const touched = new Set(changes.map(change => change.path))
  for (const [path, entry] of fullTree) {
    if (touched.has(path)) continue
    assert.deepEqual(next.get(path), entry, 'history must leave every other C file untouched: ' + path)
  }
  return next
}
// 内部只读复算：scope 必须是同目录 history-assembly 钉死的 HISTORY_SCOPE；
// 返回与 buildS1Plan 同形可消费的形状，但不带 checked（本函数不签收任何批次）。
export async function deriveHistoryPlan(work, scope, changes) {
  const { HISTORY_DIR, HISTORY_SCOPE, HISTORY_TARGETS, assertHistoryTargets } = await import('./history-assembly.mjs')
  const targets = assertHistoryTargets()
  assert.equal(scope, HISTORY_SCOPE, 'history plan scope must be the pinned HISTORY_SCOPE')
  const allowed = historyDistPaths(targets, HISTORY_DIR)
  assertHistoryChanges(changes, allowed)
  const s1 = await buildS1Plan(work, S1_EXPECTED.scope)
  const trees = treesOf(s1.rows)
  // 实前像：每条变更的前像必须正是已核 126 的 C 实件。
  for (const change of changes) {
    const current = trees.C.get(change.path)
    assert(current !== undefined, 'history change needs a sealed 126 C file: ' + change.path)
    assert.deepEqual(current, change.before, 'history change pre-image must be the sealed 126 image: ' + change.path)
  }
  const changed = applyHistoryChanges(trees.C, changes, allowed)
  assert.deepEqual([...changed.keys()].sort(), [...trees.C.keys()].sort(), 'history must not add or remove C files')
  const next = await s1.deps.plan(s1.deps.tools, { N: trees.N, C: changed, R: trees.R })
  // 全表正：路径集合与行数不变、N/R 逐行全等、C 只在声明的路径上变为后像。
  const priorByPath = new Map(s1.rows.map(row => [row.path, row]))
  const byPath = new Map(changes.map(change => [change.path, change]))
  assert.equal(next.rows.length, s1.rows.length, 'history must not add or remove rows')
  for (const row of next.rows) {
    const from = priorByPath.get(row.path)
    assert(from, 'history row must exist in the sealed 126 table: ' + row.path)
    assert.deepEqual(row.N, from.N, 'history must not change N: ' + row.path)
    assert.deepEqual(row.R, from.R, 'history must not change R: ' + row.path)
    const change = byPath.get(row.path)
    assert.deepEqual(row.C, change ? change.after : from.C, 'history C image: ' + row.path)
  }
  // 全表反：把后像换回前像再 plan，逐行回到 126；派生列由原 planner 重算，不删行、不伪造。
  const reverse = changes.map(({ path, before, after }) => ({ path, before: after, after: before }))
  const restored = applyHistoryChanges(changed, reverse, allowed)
  assert.deepEqual(restored, trees.C, 'the reverse changes must restore the sealed 126 C tree')
  const back = await s1.deps.plan(s1.deps.tools, { N: trees.N, C: restored, R: trees.R })
  assert.equal(back.legs.length, 3, 'the reverse plan must keep all three legs')
  assert.deepEqual(back.rows, s1.rows, 'the reverse plan must restore every sealed 126 row')
  // 重算三段、槽、层与预算，并核派生一致（rebuild 自身已核 planner 重算结果与清单一致）。
  const rebuilt = await rebuild(s1.deps, next.rows)
  const { layers, summary, slots, budget } = rebuilt
  assert(summary && summary.trees && summary.legs, 'history summary must carry trees and legs')
  assert.equal(next.legs.length, 3, 'history plan must keep all three legs')
  assert.equal(summary.legs.length, 3, 'history summary must keep all three legs')
  assert.deepEqual(rebuilt.legs, next.legs, 'history legs must be reproducible from the rows')
  assert.equal(s1RowsDigest(next.rows).count, s1RowsDigest(s1.rows).count, 'history must not add or remove rows')
  assert.notEqual(s1RowsDigest(next.rows).sha256, s1RowsDigest(s1.rows).sha256, 'history rows must really change')
  assert.deepEqual(layers.N, s1.layers.N, 'history must not change the N layer')
  assert.deepEqual(layers.R, s1.layers.R, 'history must not change the R layer')
  assert.equal(layers.C.files, s1.layers.C.files, 'history must not add or remove C files')
  assert.notEqual(layers.C.digest, s1.layers.C.digest, 'history C layer must really change')
  return {
    rows: next.rows, prior: s1.rows, priorBytes: s1.priorBytes, deps: s1.deps,
    artifacts: s1.artifacts, baseManifest: s1.baseManifest,
    legs: next.legs, layers, summary, slots, budget,
    manifest: { ...s1.baseManifest, source: scope, contract: summary, slots, budget,
      N: layers.N, C: layers.C, R: layers.R },
  }
}

// 历史差分实表的唯一本地钉（408 根完整编译的原始差分，含末尾 LF）：
// 全源码只此一处，不从参数、不从调用者传摘要或路径，read 以固定摘要校验原始字节。
const HISTORY_DELTA_SHA = 'd2b8de196844eb7b0509bbc4e7fbd2d97ecad95682483612218edbd8a3a1f50f'
const HISTORY_DELTA_FILE = 'history-delta.json'

// 受信读取：固定同目录 history-delta.json，绝对路径 + 固定摘要；调用者给不出摘要、作用域、变化行或路径。
function readHistoryDelta() {
  const bytes = local(HISTORY_DELTA_FILE, HISTORY_DELTA_SHA)
  assert(Buffer.isBuffer(bytes), 'history delta must be read as raw bytes')
  assert.equal(sha(bytes), HISTORY_DELTA_SHA, 'history delta digest')
  return JSON.parse(bytes.toString())
}

// 修订版变更清单、崩溃恢复与封存装配共用的唯一入口：只收 work，
// 内部自取已核差分与钉死的 HISTORY_SCOPE，再交既有 deriveHistoryPlan 复算；不重复实现其内核。
export async function buildHistoryPlan(work) {
  assert.equal(arguments.length, 1, 'buildHistoryPlan takes only the work root')
  const { HISTORY_SCOPE } = await import('./history-assembly.mjs')
  return deriveHistoryPlan(work, HISTORY_SCOPE, readHistoryDelta())
}

function reviewDelta() {
  const edit = JSON.parse(local('review-channel.json', '282867491fe7896ac46ed6909ac00db04b3a31f0f8a86ba329cfca01087ff611'))
  assert.equal(edit.source.path, 'C/frontend/src/pages/DailyReviews.tsx')
  local('review-channel.patch', edit.patch)
  return edit
}

function sleeveDelta() {
  const edit = JSON.parse(local('review-sleeves.json', '6783c0cd264a819dc269a21cf5f96877408e1990a8397189acae3a27ae9c66a7'))
  assert.equal(edit.source.path, 'C/backend/src/services/review/dailyReviewHtmlService.ts')
  local('review-sleeves.patch', edit.patch)
  return edit
}

function reanchorDelta() {
  const edit = JSON.parse(local('reanchor-link.json', '9893e591c6ab75723b4a66bc1541e8fa1ba82efac696bb71a15e3377588ea8ac'))
  assert.deepEqual(edit.sources.map(s => s.path), ['dailyReviewService', 'volatilityWorkflowService']
    .map(name => 'C/backend/src/services/review/' + name + '.ts'))
  assert.deepEqual(edit.prior, [edit.sources[0].before.sha256, null])
  local('reanchor-link.patch', edit.patch)
  return edit
}

function transitionDelta() {
  const edit = JSON.parse(local('transition-review.json', '8182020cb3886f171bf3984a3670b52e9ca3ebc42ff01092edb8fcbd8965a2f5'))
  const payload = Buffer.concat([
    local('transition-review.patch', '36b07c8cff2c31bd992767e635d0cd4db68e9b517414461d132dcfc8392a09a1'),
    local('position-select.patch', '6e7046eb9c76b87c90e748035a134bdb68cd50174b5f2d8c6237b8c5102a650b'),
  ])
  assert.equal(sha(payload), edit.patch)
  assert.deepEqual(edit.sources.map(s => s.path), [
    'C/frontend/src/components/investment-workflow/SbAccountWorkspace.tsx',
    'C/frontend/src/pages/DailyReviews.tsx',
    'C/frontend/src/components/review/TransitionReview.tsx',
  ])
  assert.equal(edit.sources[2].before, null)
  return { edit, payload }
}

// Run the unmodified 185 source checks before adding the three UI files.
// Reversing the manifest must recover the exact sealed phase, not just its scope.
function previousPhase(delivery, edit, expected) {
  assert.deepEqual(delivery.transition, { base: edit.base.source, patch: edit.patch })
  assert.equal(delivery.scope, edit.scope)
  const phase = structuredClone(delivery)
  delete phase.transition
  phase.scope = edit.base.source
  for (const item of edit.sources) {
    const path = item.path.slice(2)
    assert.equal(phase.overlay[path].hash, item.after.sha256)
    if (path === 'frontend/src/pages/DailyReviews.tsx') phase.overlay[path].hash = item.before.sha256
    else delete phase.overlay[path]
  }
  assert.equal(sha(JSON.stringify(phase)), expected, 'transition must derive from sealed 185')
  return phase
}

export function captureInputFor(mode) {
  if (mode === 'transition') return transitionDelta().edit.phase
  if (mode === 'reanchor') return reanchorDelta().phase
  if (mode === 'sleeves') return sleeveDelta().phase
  if (mode === 'channel') return reviewDelta().phase
  if (mode === true) return 'a5fc0132de029cbe86a9685ba8d49f27dbfe8035b5f584410cde28d1d92a3fdf'
  assert.equal(mode, 'row', 'capture must use the pinned plan')
  return '57c515f2349743d8ea21f33dbc885b2e49e0cb1d1b8bd866a8ed86be483ab38c'
}

function captureDelta(mode) {
  const captureInput = captureInputFor(mode)
  const fix = JSON.parse(local('capture-confirm.json', '3f1e54600a87da0aa4180c18c971f674ea8f97e73d9f7f4dc8ddc3df9332453c'))
  const original = local('capture-confirm.patch', fix.patch)
  if (mode === true) return { fix, payload: original, captureInput }

  // The second edit starts at 137. Compose from the sealed 127 inputs without
  // touching the 137 receipt, its rollback files or its launcher.
  const edit = JSON.parse(local('capture-row.json', '3743422873329da139e3b58c3ea4a932f7d13208b3e8077ed0879fea1c7f314d'))
  assert.deepEqual(edit.base, { source: fix.source.scope, rows: fix.rows })
  assert.equal(edit.source.path, fix.source.path)
  assert.deepEqual(edit.source.before, fix.source.after)
  assert.deepEqual(edit.C.map(r => [r.path, r.before]), fix.C.map(r => [r.path, r.after]))
  const payload = Buffer.concat([original, local('capture-row.patch', edit.patch)])
  assert.equal(sha(payload), edit.combined)
  const source = { ...edit.source, before: fix.source.before }
  const C = edit.C.map((r, i) => ({ ...r, before: fix.C[i].before }))
  const { rows, legs, slots, budget } = edit
  return { captureInput, payload, fix: { ...fix, patch: edit.combined, source, C, rows, legs, slots, budget } }
}

// The direct compiler entry checks every overlay source in the TS program.
// Do not run the old source transformer or reuse its assembly receipt.
export function capturePhase(original, mode = true) {
  assert(Buffer.isBuffer(original))
  assert.equal(sha(original), '98fae4eab1324b50c690a04104694e4e922584ead5ab34d79288f1a6ca5093fd', '127 input manifest')
  if (mode === 'transition') {
    const { edit } = transitionDelta()
    const phase = JSON.parse(capturePhase(original, 'reanchor'))
    assert.equal(phase.scope, edit.base.source)
    for (const item of edit.sources) phase.overlay[item.path.slice(2)] = { hash: item.after.sha256 }
    phase.transition = { base: phase.scope, patch: edit.patch }
    phase.scope = edit.scope
    previousPhase(phase, edit, captureInputFor('reanchor'))
    const result = Buffer.from(JSON.stringify(phase))
    assert.equal(sha(result), edit.phase)
    return result
  }
  if (mode === 'reanchor') {
    const edit = reanchorDelta()
    const phase = JSON.parse(capturePhase(original, 'sleeves'))
    assert.equal(phase.scope, edit.base.source)
    for (const [i, source] of edit.sources.entries()) {
      const name = source.path.slice(2)
      assert.equal(phase.overlay[name]?.hash ?? null, edit.prior[i])
      phase.overlay[name] = { ...phase.overlay[name], hash: source.after.sha256 }
    }
    phase.reanchor = { base: phase.scope, patch: edit.patch }
    phase.scope = edit.scope
    const result = Buffer.from(JSON.stringify(phase))
    assert.equal(sha(result), edit.phase)
    return result
  }
  if (mode === 'sleeves') {
    const edit = sleeveDelta()
    const phase = JSON.parse(capturePhase(original, 'channel'))
    const file = edit.source.path.slice(2)
    assert.equal(phase.scope, edit.base.source)
    assert(!Object.hasOwn(phase.overlay, file))
    phase.sleeves = { base: phase.scope, patch: edit.patch }
    phase.scope = edit.source.scope
    phase.overlay[file] = { hash: edit.source.after.sha256 }
    const result = Buffer.from(JSON.stringify(phase))
    assert.equal(sha(result), edit.phase)
    return result
  }
  if (mode === 'channel') {
    const { source: page, patch: pagePatch } = reviewDelta()
    const phase = JSON.parse(capturePhase(original, 'row'))
    const target = page.path.slice(2)
    assert.equal(phase.overlay[target].hash, page.before.sha256)
    assert.equal(phase.display.inputs[target], page.before.sha256)
    phase.channel = { base: phase.scope, patch: pagePatch }
    phase.scope = page.scope
    phase.overlay[target].hash = page.after.sha256
    const result = Buffer.from(JSON.stringify(phase))
    assert.equal(sha(result), captureInputFor(mode), 'channel input manifest')
    return result
  }
  const { fix, captureInput } = captureDelta(mode)
  const phase = JSON.parse(original)
  const path = fix.source.path.slice(2)
  assert.equal(phase.scope, fix.base.source)
  assert(!Object.hasOwn(phase.overlay, path))
  phase.overlay[path] = { hash: fix.source.after.sha256 }
  phase.scope = fix.source.scope
  phase.capture = { base: fix.base.source, patch: fix.patch }
  const bytes = Buffer.from(JSON.stringify(phase))
  assert.equal(sha(bytes), captureInput, 'capture input manifest')
  return bytes
}

// Embedded in the existing offline verifier, after all 127 preimages pass.
// Only work on the restored tree. R is derived from two different kit roots.
function correctCapture(fix, patch, git, names, checkScope) {
  assert.deepEqual(Object.keys(os.networkInterfaces()), [])
  assert.equal(fs.statfsSync('.').type, 0x01021994)
  assert.equal(fs.statSync('.').dev, fs.statSync('/work').dev)
  assert.equal(fs.lstatSync('/work/R', { throwIfNoEntry: false }), undefined)
  assert.equal(sha(patch), plan.capture.patch)
  assert.equal(fix.patch, plan.capture.patch)
  assert.equal(plan.scope, fix.source.scope)
  assert(names.has(fix.source.path))
  const verify = (file, pin) => {
    const st = fs.lstatSync(file)
    assert(st.isFile() && st.nlink === 1 && st.size === pin.bytes, file)
    assert.equal(fs.realpathSync(file), path.resolve(file), file)
    assert.equal(sha(fs.readFileSync(file)), pin.sha256, file)
  }
  verify(fix.source.path, fix.source.before)
  fs.mkdirSync('R', { mode: 0o700 })
  for (const item of fix.R) {
    const kit = '/work/kit/' + (item.path === 'backend/dist/routes/capture.js' ? 'N/' : 'delta/') + item.path
    const dest = 'R/' + item.path
    verify(kit, item.before)
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
    fs.copyFileSync(kit, dest, fs.constants.COPYFILE_EXCL)
    verify(dest, item.before)
  }
  for (const args of [['--check'], []]) {
    const result = git(['--whitespace=error-all', ...args], patch)
    assert(!result.error && !result.signal && result.status === 0, 'capture patch ' + (args[0] ?? 'apply') + ' failed')
  }
  verify(fix.source.path, fix.source.after)
  checkScope(plan.scope)
  assert.equal(names.size, fix.source.files)
  for (const item of fix.R) verify('R/' + item.path, item.after)
  fs.renameSync('R', '/work/R')
}

// Reuse the same offline git and single-link verifier, after the full 144 scope.
function correctPage(page, payload, git, verify, names, checkScope) {
  assert(names.has(page.path) && names.size === page.files)
  assert.equal(sha(payload), plan.channel.patch)
  assert.equal(plan.scope, page.scope)
  verify(page.path, page.before)
  for (const args of [['--check'], []]) {
    const result = git(['--whitespace=error-all', ...args], payload)
    assert(!result.error && !result.signal && result.status === 0, 'review channel patch rejected')
  }
  verify(page.path, page.after)
  checkScope(plan.scope)
}

// Runs inside the isolated verifier after checking the entire sleeves tree.
function linkReanchor(edit, payload, git, verify, names, checkScope) {
  assert.equal(names.size, edit.files)
  assert.equal(plan.reanchor.base, edit.base.source)
  assert.equal(plan.scope, edit.scope)
  assert.equal(sha(payload), plan.reanchor.patch)
  for (const file of edit.sources) {
    assert(names.has(file.path))
    assert.equal(plan.overlay[file.path.slice(2)].hash, file.after.sha256)
    verify(file.path, file.before)
  }
  for (const args of [['--check'], []]) {
    const result = git(['--whitespace=error-all', ...args], payload)
    assert(!result.error && !result.signal && result.status === 0, 'reanchor link patch rejected')
  }
  for (const file of edit.sources) verify(file.path, file.after)
  checkScope(plan.scope)
}

function applyTransition(edit, payload, git, verify, names, checkScope) {
  assert.equal(sha(payload), edit.patch)
  for (const item of edit.sources) {
    assert.equal(names.has(item.path), item.before !== null)
    if (item.before) verify(item.path, item.before)
    else {
      assert.equal(fs.realpathSync(path.dirname(item.path)), path.resolve(path.dirname(item.path)))
      assert.equal(fs.lstatSync(item.path, { throwIfNoEntry: false }), undefined)
    }
  }
  for (const args of [['--check'], []]) {
    const result = git(['--whitespace=error-all', ...args], payload)
    assert(!result.error && !result.signal && result.status === 0, 'transition UI patch rejected')
  }
  for (const item of edit.sources) {
    verify(item.path, item.after)
    names.add(item.path)
  }
  assert.equal(names.size, edit.files)
  checkScope(edit.scope)
}

export function captureVerifyVariant(history, mode = true) {
  assert(Buffer.isBuffer(history))
  assert.equal(sha(history), '994a123be2e6223c4e0eb75f8d3b654cc07c5c40a54f836aec3ebb9500b6c841', '127 verifier')
  const reanchor = mode === 'reanchor' ? reanchorDelta() : null
  const sleeves = mode === 'sleeves' || reanchor ? sleeveDelta() : null
  const channel = mode === 'channel' || !!sleeves
  const { fix: { source, patch, R }, payload } = captureDelta(channel ? 'row' : mode)
  const captureInput = captureInputFor(mode)
  const once = (text, from, to) => {
    const parts = text.split(from)
    assert.equal(parts.length, 2, 'missing or repeated verifier anchor')
    return parts.join(to)
  }
  if (mode === 'transition') {
    const { edit: { base, scope, patch, sources, files, phase }, payload } = transitionDelta()
    const prior = captureInputFor('reanchor')
    const old = captureVerifyVariant(history, 'reanchor').toString()
    const edit = JSON.stringify({ base, scope, patch, sources, files })
    const start = 'async function verify() {'
    // Finish every 626-file predecessor assertion before growing the inventory.
    const end = "  fs.renameSync('R', '/work/R')"
    assert(!old.includes('sealedPageDelta') && !old.includes('delivery'))
    let current = once(old, prior, phase)
    current = once(current, start, [
      String(previousPhase), String(applyTransition), 'const delivery = plan',
      'const sealedPageDelta = ' + edit, start,
      '  const plan = previousPhase(delivery, sealedPageDelta, "' + prior + '")',
    ].join('\n'))
    current = once(current, end, end + '\n  applyTransition(sealedPageDelta, Buffer.from("' +
      payload.toString('base64') + '", "base64"), git, verify, names, checkScope)')
    return Buffer.from(once(current, 'await runBundle({ plan, self, completeRuntime })',
      'await runBundle({ plan: delivery, self, completeRuntime })'))
  }
  const phase = "fs.readFileSync('/work/bp/phase-read-manifest.json')"
  let script = once(history.toString(), 'const plan = JSON.parse(' + phase + ')',
    'const phaseBytes = ' + phase + '\nassert.equal(sha(phaseBytes), "' + captureInput + '")\nconst plan = JSON.parse(phaseBytes)')
  const added = [source, ...(sleeves ? [sleeves.source] : []), ...(reanchor ? [reanchor.sources[1]] : [])]
    .map(s => JSON.stringify(s.path.slice(2)))
  script = once(script, 'plan.s1.module.name].sort()', 'plan.s1.module.name, ' + added.join(', ') + '].sort()')
  script = once(script, '        checkScope(plan.scope)\n        let historyBytes',
    '        checkScope(plan.capture.base)\n        let historyBytes')
  const anchor = "        assert.equal(historyBytes, history.sourceBytes, 'history source bytes')"
  let correction = String(correctCapture)
  if (channel) {
    const { source: page, patch: pagePatch } = reviewDelta()
    const data = local('review-channel.patch', pagePatch).toString('base64')
    const overlay = "      else assert.equal(plan.overlay[name].hash, display?.inputs[name] ?? source.inputs[name], 'sealed overlay digest: ' + name)"
    script = once(script, overlay, '      else if (name === ' + JSON.stringify(page.path.slice(2)) +
      ') assert.equal(plan.overlay[name].hash, ' + JSON.stringify(page.after.sha256) + ')\n' + overlay)
    correction = once(correction, 'assert.equal(plan.scope, fix.source.scope)', 'assert.equal(plan.channel.base, fix.source.scope)')
    correction = once(correction, '  checkScope(plan.scope)', '  checkScope(plan.channel.base)\n' +
      '  correctPage(' + JSON.stringify(page) + ', Buffer.from("' + data + '", "base64"), git, verify, names, checkScope)')
    if (sleeves) {
      const { source: report, patch } = sleeves
      const payload = local('review-sleeves.patch', patch).toString('base64')
      const apply = '  correctReport(' + JSON.stringify(report) + ', Buffer.from("' + payload +
        '", "base64"), git, verify, names, checkScope)'
      const pageVerifier = String(correctPage).replaceAll('plan.scope', 'plan.sleeves.base')
      const reportVerifier = String(correctPage).replace('correctPage', 'correctReport')
        .replace('plan.channel.patch', 'plan.sleeves.patch').replace('review channel', 'review sleeves')
      const tail = '  checkScope(plan.sleeves.base)'
      correction += '\n' + once(pageVerifier, tail, tail + '\n' + apply) + '\n' + reportVerifier
      if (reanchor) {
        // Only dailyReviewService was already present in the original overlay.
        const daily = reanchor.sources[0]
        script = once(script, overlay, '      else if (name === ' + JSON.stringify(daily.path.slice(2)) +
          ') assert.equal(plan.overlay[name].hash, ' + JSON.stringify(daily.after.sha256) + ')\n' + overlay)
        const data = local('reanchor-link.patch', reanchor.patch).toString('base64')
        const { files, scope, sources, base } = reanchor
        const start = '  checkScope(plan.reanchor.base)'
        const reportStep = reportVerifier.replaceAll('plan.scope', 'plan.reanchor.base')
        const link = '  linkReanchor(' + JSON.stringify({ files, scope, sources, base }) +
          ', Buffer.from("' + data + '", "base64"), git, verify, names, checkScope)'
        correction = once(correction, reportVerifier, once(reportStep, start, start + '\n' + link)) + '\n' + linkReanchor
      }
    } else correction += '\n' + correctPage
  }
  script = once(script, anchor, anchor + '\n' + correction + '\n        correctCapture(' +
    JSON.stringify({ source, patch, R }) + ', Buffer.from("' + payload.toString('base64') +
    '", "base64"), git, names, checkScope)')
  return Buffer.from(script)
}

// 127 is a preimage, not a receipt for this change. The two rollback edits
// include a route previously shared with N; derive physical moves again.
export async function buildCapturePlan(work) {
  assert.equal(arguments.length, 1, 'buildCapturePlan takes only the work root')
  return deriveCapture(work, true)
}

export async function buildCaptureRowPlan(work) {
  assert.equal(arguments.length, 1, 'buildCaptureRowPlan takes only the work root')
  return deriveCapture(work, 'row')
}

async function deriveCapture(work, mode) {
  const { fix } = captureDelta(mode)
  const base = await buildHistoryPlan(work)
  assert.deepEqual({ source: base.manifest.source, rows: base.summary.rows }, fix.base)
  const trees = treesOf(base.rows)
  for (const role of ['C', 'R']) {
    const original = new Map([...trees[role]].filter(([path]) => inScope(path)))
    const next = applyChanges(original, fix[role])
    const reverse = fix[role].map(({ path, before, after }) => ({ path, before: after, after: before }))
    assert.deepEqual(applyChanges(next, reverse), original)
    for (const { path } of fix[role]) {
      assert(original.has(path) && next.has(path), 'capture fix must only replace existing files')
      trees[role].set(path, next.get(path))
    }
  }
  const { rows, legs } = await base.deps.plan(base.deps.tools, trees)
  const { layers, summary, slots, budget } = await rebuild(base.deps, rows)
  assert.deepEqual(layers.N, base.layers.N)
  assert.equal(rows.length, base.rows.length)
  assert.deepEqual([summary.rows, summary.legs, slots, budget], [fix.rows, fix.legs, fix.slots, fix.budget])
  const manifest = {
    ...base.manifest, ...layers, contract: summary, slots, budget, source: fix.source.scope,
    prior: fix.base.rows, capture: { patch: fix.patch, source: fix.source, base: fix.base },
    rollback: [...base.manifest.rollback, ...fix.R],
  }
  return { rows, legs, deps: base.deps, priorBytes: base.priorBytes, artifacts: base.artifacts, manifest }
}

// Only the candidate's compiled UI changes. Verify the inverse against the
// actual 144 tree, including hashed chunks that were removed or newly named.
export async function buildChannelPlan(work) {
  assert.equal(arguments.length, 1, 'buildChannelPlan takes only the work root')
  const base = await buildCaptureRowPlan(work)
  const edit = reviewDelta()
  const { source: page, patch: pagePatch } = edit
  assert.deepEqual({ source: base.manifest.source, rows: base.manifest.contract.rows }, edit.base)
  assert.equal(page.files, base.manifest.capture.source.files)
  return buildPageDelta(base, edit, page.scope, { channel: { patch: pagePatch, source: page, base: edit.base } })
}

export async function buildTransitionPlan(work) {
  assert.equal(arguments.length, 1, 'buildTransitionPlan takes only the work root')
  const base = await buildReanchorPlan(work)
  const { edit } = transitionDelta()
  assert.deepEqual({ source: base.manifest.source, rows: base.manifest.contract.rows }, edit.base)
  assert.equal(edit.files, base.manifest.capture.source.files + 1)
  const { patch, sources, files } = edit
  return buildPageDelta(base, edit, edit.scope, { transition: { patch, sources, files, base: edit.base } })
}

async function buildPageDelta(base, edit, source, change) {
  const trees = treesOf(base.rows)
  const old = new Map([...trees.C].filter(([path]) => path.startsWith('frontend/dist/')))
  assert(edit.C.length && edit.C.every(item => item.path.startsWith('frontend/dist/')))
  const rebuilt = applyChanges(old, edit.C)
  assert.deepEqual(sideSummary(rebuilt), edit.frontend)
  assert.deepEqual(applyChanges(rebuilt, edit.C.map(({ path, before, after }) =>
    ({ path, before: after, after: before }))), old)
  for (const path of old.keys()) trees.C.delete(path)
  for (const [path, entry] of rebuilt) trees.C.set(path, entry)
  const { rows, legs } = await base.deps.plan(base.deps.tools, trees)
  const { layers, summary, slots, budget } = await rebuild(base.deps, rows)
  for (const role of ['N', 'R']) {
    assert.deepEqual(layers[role], base.manifest[role])
    const pins = list => list.filter(row => row[role]).map(row => [row.path, row[role]])
    assert.deepEqual(pins(rows), pins(base.rows))
  }
  assert.deepEqual([summary.rows, summary.legs, slots, budget], [edit.rows, edit.legs, edit.slots, edit.budget])
  const manifest = {
    ...base.manifest, ...layers, contract: summary, slots, budget, source,
    prior: edit.base.rows, ...change,
  }
  return { ...base, rows, legs, manifest }
}

// Bind the report to the complete channel build. N and R must remain byte-identical.
export async function buildSleevePlan(work) {
  assert.equal(arguments.length, 1, 'buildSleevePlan takes only the work root')
  const base = await buildChannelPlan(work)
  const edit = sleeveDelta()
  assert.deepEqual({ source: base.manifest.source, rows: base.manifest.contract.rows }, edit.base)
  assert.equal(edit.source.files, base.manifest.channel.source.files)
  const prefix = 'backend/dist/services/review/dailyReviewHtmlService.'
  assert.deepEqual(edit.C.map(r => r.path).sort(), ['d.ts.map', 'js', 'js.map'].map(ext => prefix + ext))
  return buildReviewDelta(base, edit, edit.source.scope, {
    sleeves: { patch: edit.patch, source: edit.source, base: edit.base },
  })
}

export async function buildReanchorPlan(work) {
  assert.equal(arguments.length, 1, 'buildReanchorPlan takes only the work root')
  const base = await buildSleevePlan(work)
  const edit = reanchorDelta()
  assert.deepEqual({ source: base.manifest.source, rows: base.manifest.contract.rows }, edit.base)
  assert.equal(edit.files, base.manifest.sleeves.source.files)
  assert.deepEqual(edit.C.map(r => r.path).sort(), edit.sources.flatMap(s => ['d.ts.map', 'js', 'js.map']
    .map(ext => s.path.replace('C/backend/src/', 'backend/dist/').slice(0, -2) + ext)))
  return buildReviewDelta(base, edit, edit.scope, {
    reanchor: { patch: edit.patch, sources: edit.sources, base: edit.base },
  })
}

async function buildReviewDelta(base, edit, source, change) {
  const trees = treesOf(base.rows)
  const prior = new Map([...trees.C].filter(([path]) => inScope(path)))
  const next = applyChanges(prior, edit.C)
  assert.deepEqual(applyChanges(next, edit.C.map(({ path, before, after }) =>
    ({ path, before: after, after: before }))), prior)
  for (const { path } of edit.C) trees.C.set(path, next.get(path))
  const { rows, legs } = await base.deps.plan(base.deps.tools, trees)
  const { layers, summary, slots, budget } = await rebuild(base.deps, rows)
  assert.equal(base.rows.length, rows.length)
  for (const role of ['N', 'R']) assert.deepEqual(layers[role], base.manifest[role])
  assert.deepEqual([summary.rows, summary.legs, slots, budget], [edit.rows, edit.legs, edit.slots, edit.budget])
  const manifest = {
    ...base.manifest, ...layers, contract: summary, slots, budget, source, prior: edit.base.rows, ...change,
  }
  return { ...base, rows, legs, manifest }
}

// 显式 --history 模式的参数闸门：argv[2] 不是 --history 时返回 null，调用方继续走原 parseArgs 的全部校验；
// 是 --history 时只接受 [--changes] WORK，缺参、多参、未知参数、错序与叠用一律拒绝。
export function historyCliArgs(argv, options = {}) {
  const allowChanges = options.changes !== false
  assert(Array.isArray(argv), 'history CLI args must be an array')
  if (argv[2] !== '--history') return null
  const changes = argv[3] === '--changes'
  assert(allowChanges || !changes, 'UNKNOWN_ARGUMENT')
  assert.equal(argv.length, changes ? 5 : 4, 'node candidate-plan.mjs --history [--changes] WORK')
  const work = argv[changes ? 4 : 3]
  assert(typeof work === 'string' && work.length > 0 && !work.startsWith('-'), 'UNKNOWN_ARGUMENT')
  return { history: true, changes, work }
}

// node candidate-plan.mjs [--s1 | --history | --capture | --capture-row | --channel | --sleeves | --reanchor | --transition] [--changes] WORK
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const s1 = s1CliArgs(process.argv)
  const history = historyCliArgs(process.argv)
  if (['--capture', '--capture-row', '--channel', '--sleeves', '--reanchor', '--transition'].includes(process.argv[2])) {
    const { work, changes } = parseArgs([...process.argv.slice(0, 2), ...process.argv.slice(3)])
    const plan = process.argv[2] === '--transition' ? await buildTransitionPlan(work)
      : process.argv[2] === '--reanchor' ? await buildReanchorPlan(work)
      : process.argv[2] === '--sleeves' ? await buildSleevePlan(work)
      : process.argv[2] === '--channel' ? await buildChannelPlan(work)
      : await deriveCapture(work, process.argv[2] === '--capture-row' ? 'row' : true)
    if (changes) console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
    else console.log(JSON.stringify(plan.manifest, null, 2))
  } else if (s1) {
    // 显式 --s1：计划与 --s1 --changes 的真实 changeInventory 都来自 buildS1Plan，不写死成功。
    const plan = await buildS1Plan(s1.work, S1_EXPECTED.scope)
    if (s1.changes) console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
    else console.log(JSON.stringify(plan.manifest, null, 2))
  } else if (history) {
    // 显式 --history：计划与 --history --changes 的真实 changeInventory 都来自共同入口 buildHistoryPlan，不写死成功。
    const plan = await buildHistoryPlan(history.work)
    if (history.changes) console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
    else console.log(JSON.stringify(plan.manifest, null, 2))
  } else {
    const { changes, work } = parseArgs(process.argv)
    if (changes) {
      const plan = await derive(work)
      console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
    } else {
      const { manifest } = await buildPlan(work)
      console.log(JSON.stringify(manifest, null, 2))
    }
  }
}
