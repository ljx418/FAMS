// P21 · 在 release 目录集成：复核 C84 相对 C82 的清单增量。
// 只读：重建与比对，不执行任何被复核的脚本，不复制原文件。
import assert from 'node:assert/strict'
import { readBuild } from './candidate-review.mjs'
import { rebuild } from './candidate48.mjs'
import { contract84, inspect60 } from './candidate60.mjs'
import { review82 } from './candidate65.mjs'

export const BATCH = 84
export const HASH_82 = '439ab4071b95f669c2c8d47ad15015b2f9c5dfbdf395c1982231ed638fb5b3b7'
export const UNCHANGED_82 = 1686
export const UNCHANGED_84 = 1683
export const DIFFS_84 = 21
export const STEM = 'platform/account-context/planCoordination'
export const MAP_EXTS = ['.js.map', '.d.ts.map']

const distPath = (name) => 'backend/dist/' + name
const only = (rows, path) => {
  const hits = rows.filter((row) => row.path === path)
  assert.equal(hits.length, 1, path)
  return hits[0]
}

// rawDigest 由 L0 传入：经独立验收的 C84 原回执 SHA256。
export async function review84(work, rawDigest) {
  assert.equal(typeof rawDigest, 'string')
  assert.match(rawDigest, /^[0-9a-f]{64}$/)

  // 1) 82 清单与 C60 的输入、行。
  const manifest82 = await review82(work)
  assert.equal(manifest82.scope, 'K11L-R + C82')
  const { inputs, rows: rows60 } = await inspect60(work)

  // 2) 用 inspect60 的 inputs/rows 重建此前 82 增量，与 82 的目标、预算、槽摘要核对。
  const build82 = readBuild(work + '/e48/plan-a-integration', 82, HASH_82, UNCHANGED_82)
  assert.equal(build82.roots, 405)
  const stem82 = 'platform/account-context/ppStageEvidence'
  const adds82 = build82.changed.concat(build82.added).filter((item) => item.name.startsWith(stem82 + '.'))
  assert.deepEqual(adds82.map((item) => item.name).sort(),
    ['.d.ts.map', '.js', '.js.map'].map((ext) => stem82 + ext))
  const rows82 = structuredClone(rows60)
  for (const item of adds82) {
    const row = only(rows82, distPath(item.name))
    assert.deepEqual(row.C, item.before)
    Object.assign(row.C, item.after)
  }
  const next82 = await rebuild(inputs, rows82)
  assert.deepEqual(next82.layers.N, manifest82.N)
  assert.deepEqual(next82.layers.R, manifest82.R)
  assert.deepEqual(next82.layers.C, manifest82.C)
  assert.deepEqual(next82.summary, manifest82.contract)
  assert.deepEqual(next82.slots, manifest82.slots)
  assert.deepEqual(next82.budget, manifest82.budget)

  // 3) 84 严格读：405 根、1683 不变、21 差分；除 P20 三件外其余与 82 深度相等。
  const build84 = readBuild(work + '/e48/plan-a-integration', BATCH, rawDigest, UNCHANGED_84)
  assert.equal(build84.roots, 405)
  const changes84 = build84.changed.concat(build84.added)
  assert.equal(changes84.length, DIFFS_84)
  const isCore = (item) => item.name.startsWith(STEM + '.')
  assert.deepEqual(changes84.filter((item) => !isCore(item)), manifest82.changes)
  const additions = changes84.filter(isCore)
  assert.deepEqual(additions.map((item) => item.name).sort(),
    ['.d.ts.map', '.js', '.js.map'].map((ext) => STEM + ext))
  assert(!changes84.some((item) => item.name === STEM + '.d.ts'))

  // 4) 两个映射路径在 82 状态下是 equal/equal 且 N=R=C；.js 已是 replace/replace。
  const rows84 = structuredClone(rows82)
  const mapRows = MAP_EXTS.map((ext) => {
    const row = only(rows84, distPath(STEM + ext))
    assert.deepEqual([row.forward, row.rollback], ['equal', 'equal'])
    assert.deepEqual(row.N, row.R)
    assert.deepEqual(row.C, row.N)
    return row
  })
  const jsRow = only(rows84, distPath(STEM + '.js'))
  assert.deepEqual([jsRow.forward, jsRow.rollback], ['replace', 'replace'])

  // 5) 逐件核前像和后像，字节增量按三件实际求和。
  const targets = new Set()
  let byteDelta = 0
  for (const { name, before, after } of additions) {
    const path = distPath(name)
    const row = only(rows84, path)
    assert.deepEqual(row.C, before)
    assert.notEqual(before.sha256, after.sha256)
    byteDelta += after.bytes - before.bytes
    Object.assign(row.C, after)
    targets.add(path)
  }
  for (const row of mapRows) {
    assert(row.C && row.N && row.C.sha256 !== row.N.sha256)
    row.forward = row.rollback = 'replace'
  }

  // 6) rebuild 比对：N、R 不动；每段只新增这两个映射路径；槽与 C 件数不变；预算重算返回。
  const next84 = await rebuild(inputs, rows84)
  assert.equal(next84.legs.length, next82.legs.length)
  for (const role of ['N', 'R']) assert.deepEqual(next84.layers[role], next82.layers[role])
  assert.equal(next84.layers.C.files, next82.layers.C.files)
  assert.notEqual(next84.layers.C.digest, next82.layers.C.digest)
  assert.equal(next84.layers.C.bytes - next82.layers.C.bytes, byteDelta)
  assert.equal(next84.summary.count, next82.summary.count)
  assert.notEqual(next84.summary.rows.sha256, next82.summary.rows.sha256)
  for (const slot of ['N', 'R', 'add', 'save']) assert.deepEqual(next84.slots[slot], next82.slots[slot])
  assert.equal(next84.slots.C.files, next82.slots.C.files)
  const mapPaths = MAP_EXTS.map((ext) => distPath(STEM + ext)).sort()
  const outside = (change) => !targets.has(change.path)
  next84.legs.forEach((leg, index) => {
    const old = next82.legs[index]
    assert.equal(leg.changes.length, old.changes.length + 2)
    assert.deepEqual(leg.changes.filter(outside), old.changes.filter(outside))
    const priorPaths = new Set(old.changes.map((change) => change.path))
    const fresh = leg.changes.map((change) => change.path).filter((path) => !priorPaths.has(path)).sort()
    assert.deepEqual(fresh, mapPaths)
    for (const key of ['reuse', 'retain']) assert.deepEqual(leg[key], old[key])
  })

  return {
    ...manifest82,
    scope: 'K11L-R + C84',
    changes: changes84,
    C: next84.layers.C,
    contract: next84.summary,
    slots: next84.slots,
    budget: next84.budget,
    budgetChanged: JSON.stringify(next84.budget) !== JSON.stringify(next82.budget),
  }
}

// This identifies an in-memory build, not an installation or a release.
export async function accepted84(work) {
  const result = await review84(work, '5ba03bdad807009054aa12c4746b194c09252c1cbb8bce095c00d94d43a1811b')
  assert.equal(result.C.digest, 'ef8b2b5e48ffd08d3d368d5179f72af78b13903be9d0064cc5e1b4e7def1d424')
  assert.equal(result.slots.C.hash, '8909811078539bba47a4bd1d17a6925480a7e5e5273bf468fcf2a6f7d9232af4')
  assert.equal(result.contract.rows.sha256, 'c59e6567386945f61072dbaa8b20c1a85b815142d664af2e247d78e8a7f15966')
  assert.equal(result.contract.count, 3127)
  assert.deepEqual(result.contract.legs.map(leg => leg.actions), [1972, 1929, 1929])
  assert.deepEqual(result.budget, { kib: 62032, consolidated: 578, retained: 43, moves: [578, 655, 621] })
  assert.deepEqual(result, JSON.parse(contract84()))
  return result
}
