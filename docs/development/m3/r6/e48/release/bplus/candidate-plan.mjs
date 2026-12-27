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

// node candidate-plan.mjs WORK | --changes WORK | --s1 WORK | --s1 --changes WORK
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const s1 = s1CliArgs(process.argv)
  if (s1) {
    // 显式 --s1：计划与 --s1 --changes 的真实 changeInventory 都来自 buildS1Plan，不写死成功。
    const plan = await buildS1Plan(s1.work, S1_EXPECTED.scope)
    if (s1.changes) console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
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
