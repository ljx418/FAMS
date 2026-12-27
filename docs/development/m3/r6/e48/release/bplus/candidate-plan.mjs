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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { changes, work } = parseArgs(process.argv)
  if (changes) {
    const plan = await derive(work)
    console.log(JSON.stringify(changeInventory(plan, { pin, sha })))
  } else {
    const { manifest } = await buildPlan(work)
    console.log(JSON.stringify(manifest, null, 2))
  }
}
