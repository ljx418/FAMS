// Plan only. Nothing here opens a ledger, installs files or authorizes a switch.
import assert from 'node:assert/strict'
import { pin, sha } from '../../integration/plan.mjs'
import { rebuild } from '../candidate48.mjs'
import { changeInventory } from './change-inventory.mjs'

const baseInventory = '06e387db7a45aacd0d3d0d6c5b645adfcf166aa3f4bc7e5b9e3fe6ec249b1fd0'
const source = 'c32e72d1ea0308ac490c7a43944af1ed09099e57102f7dcd29da8d6e7bd98cfc'
const scheduler = 'services/runtime/sqliteBackupService'
const modules = ['routes/taskRecovery', 'services/market-data/marketDataFreshnessService', scheduler]
const suffixes = ['.js', '.js.map', '.d.ts', '.d.ts.map']
const outputs = modules.flatMap(name => suffixes.map(ext => 'backend/dist/' + name + ext))
const emittedDigest = 'a9ec18a7fc4af905e756b082b9c8e0c3a44757015ff7a82ba318b477c41c52ea'
export const optimizedDigest = 'fa330d0b0e1768ddaa0c697590676bf273f85c5090c3fb9560450ca2fe016b50'

// Reuse the verified three-leg planner, including its retained lazy chunks.
// R only receives the scheduler quartet, never the two C business changes.
export async function optimizedInventory(deps, base, sourceManifest, emitted) {
  assert.equal(sha(base), baseInventory, 'OPT_BASE_INVENTORY')
  assert.equal(sha(sourceManifest), source, 'OPT_SOURCE_MANIFEST')
  assert.deepEqual([...emitted.keys()].sort(), [...outputs].sort(), 'OPT_EMIT_SCOPE')
  // Bind the bytes before the asynchronous planner runs. A caller cannot
  // swap a map entry or mutate a source map buffer while we rebuild.
  const artifacts = new Map(outputs.map(name => {
    const data = emitted.get(name)
    assert(Buffer.isBuffer(data) && data.length, 'OPT_MISSING:' + name)
    return [name, Buffer.from(data)]
  }))
  const set = outputs.slice().sort().map(name => [name,sha(artifacts.get(name)),artifacts.get(name).length])
  assert.equal(sha(JSON.stringify(set)), emittedDigest, 'OPT_EMIT_DIGEST')
  const prior = JSON.parse(base)
  const { rows, manifest: before } = prior
  const check = await rebuild(deps, rows)
  assert.deepEqual(check.summary, before.contract)
  assert.deepEqual(check.slots, before.slots)
  assert.deepEqual(check.budget, before.budget)
  const trees = Object.fromEntries(['N','C','R'].map(k =>
    [k, new Map(rows.filter(row => row[k]).map(row => [row.path, row[k]]))]))
  const previous = new Map(trees.R)
  for (const path of outputs) {
    const data = artifacts.get(path)
    assert(trees.C.has(path), 'OPT_UNKNOWN:' + path)
    const artifact = pin(data)
    if (path.endsWith('.map')) {
      const map = JSON.parse(data)
      assert.equal(map.version, 3)
      assert.equal(map.file, path.split('/').at(-1).slice(0, -4))
      assert.equal(map.sources?.length, 1)
      assert(map.sources[0].endsWith('/src/' + path.slice('backend/dist/'.length).replace(/\.(?:js|d\.ts)\.map$/, '.ts')))
    } else {
      assert(data.toString().trimEnd().endsWith('//# sourceMappingURL=' + path.split('/').at(-1) + '.map'))
    }
    if (path.endsWith('.js')) assert.notDeepEqual(artifact, trees.C.get(path), 'OPT_STALE_JS:' + path)
    trees.C.set(path, artifact)
    if (path.startsWith('backend/dist/' + scheduler + '.')) {
      assert.deepEqual(previous.get(path), trees.N.get(path), 'OPT_R_PREIMAGE')
      trees.R.set(path, artifact)
    }
  }
  const planned = await deps.plan(deps.tools, trees)
  const result = await rebuild(deps, planned.rows)
  assert.deepEqual(result.layers.N, before.N)
  assert.deepEqual(result.slots.N, before.slots.N)
  assert.deepEqual(result.summary.trees, before.contract.trees)
  assert.equal(result.summary.count, before.contract.count)
  const rollback = before.rollback.slice()
  // Keep emission order within the quartet, not lexical ledger order.
  for (const path of outputs) {
    const after = trees.R.get(path)
    if (after && previous.get(path).sha256 !== after.sha256) {
      rollback.push({ path, before:previous.get(path), after })
    }
  }
  const manifest = {
    ...before, prior:before.contract.rows, source, rollback, ...result.layers,
    contract:result.summary, slots:result.slots, budget:result.budget,
    optimization:{ baseInventory, source:before.source, outputs:outputs.map(path => ({ path, ...trees.C.get(path) })) },
  }
  const inventory = changeInventory({ deps, rows:planned.rows, legs:result.legs, manifest }, { pin, sha })
  assert.equal(sha(JSON.stringify(inventory)), optimizedDigest, 'OPT_INVENTORY')
  return inventory
}

// Materialize a new tree through the caller's exclusive, empty staging root.
// The old parcel remains a read-only input. Only emitted C/R bytes can change.
export async function assembleOptimized({ deps, sourceManifest, emitted, readBase, publish }) {
  const sums = readBase('SHA256SUMS')
  assert.equal(sha(sums), '334481f337cfdf3780223c5baa728ad00bb3dcc7a71a7639b3ee5efde01fea36', 'OPT_BASE_SUMS')
  const updates = new Map()
  for (const path of outputs) {
    const data = emitted.get(path)
    assert(Buffer.isBuffer(data), 'OPT_MISSING:' + path)
    updates.set(path, Buffer.from(data))
  }
  assert.equal(updates.size, emitted.size, 'OPT_EMIT_SCOPE')
  const inventory = await optimizedInventory(deps, readBase('changes.json'), sourceManifest, updates)
  const { manifest } = inventory
  const assembly = Buffer.from(JSON.stringify({ scope:'OFFLINE_ASSEMBLY_ONLY', base:242, batch:317, plan:manifest }) + '\n')
  const result = []
  const trees = { N:[], C:[], R:[] }
  function push(path, bytes) {
    const hash = sha(bytes)
    result.push(hash + '  ' + path)
    const side = path[0]
    if (path[1] === '/' && Object.hasOwn(trees,side)) trees[side].push([path.slice(2),hash,bytes.length])
    publish(path,bytes)
  }
  for (const line of sums.toString().trimEnd().split('\n')) {
    const name = line.slice(66)
    const original = readBase(name)
    assert.equal(sha(original), line.slice(0,64), 'OPT_PREIMAGE:' + name)
    if (name === 'assembly-242.json') push('assembly-317.json',assembly)
    else if (name === 'changes.json') push(name,Buffer.from(JSON.stringify(inventory)))
    else {
      const side = name[0], path = name.slice(2)
      const change = name[1] === '/' && (side === 'C' ||
        (side === 'R' && path.startsWith('backend/dist/' + scheduler + '.')))
      push(name,change && updates.has(path) ? updates.get(path) : original)
    }
  }
  assert.equal(result.length,7735)
  for (const [side,rows] of Object.entries(trees)) {
    rows.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    assert.equal(rows.length,manifest.slots[side].files)
    assert.equal(sha(JSON.stringify(rows)),manifest.slots[side].hash,'OPT_SLOT:' + side)
  }
  const index = Buffer.from(result.sort().join('\n') + '\n')
  assert.equal(sha(assembly), 'e1276d5a09530f6eb790090def6cea97319a422654d8072d8aa3a5d9eaac347f', 'OPT_ASSEMBLY')
  assert.equal(sha(index), 'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9', 'OPT_SUMS')
  publish('SHA256SUMS',index)
  return { sums:sha(index), assembly:sha(assembly), changes:optimizedDigest }
}
