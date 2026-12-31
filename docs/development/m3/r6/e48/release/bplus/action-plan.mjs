// The review entry changes only the candidate; N and its fallback R stay byte-identical.
import assert from 'node:assert/strict'
import { pin, sha } from '../../integration/plan.mjs'
import { rebuild } from '../candidate48.mjs'
import { changeInventory } from './change-inventory.mjs'
import { optimizedDigest } from './optimized-plan.mjs'

const source = '6f018653ae532207c1308b66110133873a1d6cf687939c4f0c69d38c43166b21'
const publication = '39d9fc4b1fa6acf4db16c3d711d1f423a707db3d166b1e11d01e19bb5bd3e8a1'
const filesDigest = '24c4734217fafaf061f57f39c9791e70776a5cfe9999e3e361db3bb25b98cd58'
const backend = ['routes/position', 'services/review/alipayTransitionAnalysis']
  .flatMap(f => ['.js','.js.map','.d.ts','.d.ts.map'].map(ext => 'backend/dist/' + f + ext))
const web = 'frontend/dist/'
const priorSums = 'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9'
export const actionDigest = 'dc26b4e7eda1961f6a1ad2665ac9bd1cbe9886e78cc70cadb1e30ac58996dd4e'

// Bind the whole web build. A changed entry can add, retire or rename lazy chunks.
function capture(emitted) {
  assert(emitted instanceof Map && backend.every(f => emitted.has(f)) && emitted.has(web + 'index.html'), 'ACTION_SET')
  const snapshot = new Map()
  for (const [f,d] of emitted) {
    assert(backend.includes(f) || (f.startsWith(web) && /^[\w@.-]+(?:\/[\w@.-]+)*$/.test(f)
      && f.split('/').every(n => n !== '.' && n !== '..')), 'ACTION_PATH')
    assert(Buffer.isBuffer(d) && d.length, 'ACTION_MISSING')
    snapshot.set(f,Buffer.from(d))
  }
  const digest = sha(JSON.stringify([...snapshot.keys()].sort().map(f => [f,pin(snapshot.get(f))])))
  assert.equal(digest,filesDigest,'ACTION_EMITTED')
  return snapshot
}

async function plan(deps, base, inputs, patch, artifacts) {
  assert.equal(sha(base),optimizedDigest,'ACTION_BASE')
  assert.equal(sha(inputs),source,'ACTION_SOURCE')
  assert.equal(sha(patch),publication,'ACTION_PATCH')
  const { rows, manifest: prior } = JSON.parse(base)
  const original = await rebuild(deps,rows)
  assert.deepEqual(original.summary,prior.contract)
  assert.deepEqual(original.slots,prior.slots)
  assert.deepEqual(original.budget,prior.budget)
  const trees = Object.fromEntries(['N','C','R'].map(k =>
    [k,new Map(rows.filter(r => r[k]).map(r => [r.path,r[k]]))]))
  const old = new Map(trees.C)
  for (const f of old.keys()) if (f.startsWith(web)) trees.C.delete(f)
  for (const [f,d] of artifacts) trees.C.set(f,pin(d))
  for (const f of backend) {
    assert(old.has(f),'ACTION_BACKEND')
    if (f.endsWith('.js')) assert.notDeepEqual(old.get(f),trees.C.get(f),'ACTION_STALE')
  }
  const result = await deps.plan(deps.tools,trees)
  const checked = await rebuild(deps,result.rows)
  for (const fixed of ['N','R']) {
    assert.deepEqual(checked.layers[fixed],prior[fixed])
    const unchanged = result.rows.filter(r => r[fixed]).map(r => [r.path, r[fixed]])
    assert.deepEqual(unchanged, rows.filter(r => r[fixed]).map(r => [r.path, r[fixed]]))
  }
  assert.deepEqual(checked.slots.N,prior.slots.N)
  assert.deepEqual(checked.summary.trees,prior.contract.trees)
  for (const leg of checked.legs) assert.equal(leg.changes.at(-1).path,web + 'index.html')
  const manifest = {
    ...prior, prior:prior.contract.rows, source, ...checked.layers,
    contract:checked.summary, slots:checked.slots, budget:checked.budget,
    transitionAction:{ base:optimizedDigest, source:prior.source, patch:publication, emitted:filesDigest },
  }
  const inventory = changeInventory({deps, rows:result.rows, legs:checked.legs, manifest},{pin,sha})
  assert.equal(sha(JSON.stringify(inventory)),actionDigest,'ACTION_INVENTORY')
  return inventory
}

// Validate the old package before using any of its unchanged bytes, then emit
// exactly the new ledger. A missing lazy chunk must not survive by accident.
export async function assembleAction({ deps, sourceManifest, patch, emitted, readBase, publish }) {
  const sums = readBase('SHA256SUMS')
  assert.equal(sha(sums),priorSums,'ACTION_PRIOR_SUMS')
  const original = new Map(sums.toString().trimEnd().split('\n').map(l => [l.slice(66),l.slice(0,64)]))
  function base(name) {
    const data = readBase(name)
    assert.equal(sha(data),original.get(name),'ACTION_PREIMAGE:' + name)
    return data
  }
  const artifacts = capture(emitted)
  const inventory = await plan(deps,base('changes.json'),sourceManifest,patch,artifacts)
  const result = []
  function push(name,data) {
    result.push(sha(data) + '  ' + name)
    publish(name,data)
  }
  const { manifest, rows } = inventory
  const assembly = Buffer.from(JSON.stringify({scope:'OFFLINE_ASSEMBLY_ONLY',base:317,batch:323,plan:manifest}) + '\n')
  push('assembly-323.json',assembly)
  push('changes.json',Buffer.from(JSON.stringify(inventory)))
  for (const name of original.keys()) {
    if (name.startsWith('maintenance/')) push(name,base(name))
    else if (!/^[NCR]\//.test(name)) assert(['assembly-317.json','changes.json'].includes(name))
  }
  // R also carries C's hashed lazy assets for already open pages. Preserve
  // their actual source side; never promote them into R's program identity.
  const slots = deps.layout(rows,deps.steps)
  for (const side of ['N','C','R']) {
    const tree = []
    for (const [path,{side:owner,sha256,bytes}] of Object.entries(slots[side])) {
      const file = side + '/' + path
      const data = owner === 'C' && artifacts.has(path) ? artifacts.get(path) : base(owner + '/' + path)
      assert.deepEqual(pin(data),{sha256,bytes},file)
      push(file,data)
      tree.push([path,sha256,bytes])
    }
    tree.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    assert.equal(tree.length,manifest.slots[side].files)
    assert.equal(sha(JSON.stringify(tree)),manifest.slots[side].hash,'ACTION_SLOT:' + side)
  }
  assert.equal(result.length,7735)
  const index = Buffer.from(result.sort().join('\n') + '\n')
  assert.equal(sha(assembly),'1d343dff76c45fc86f22282514a83b07901d4655806d0d3c21c852097a1ad14e','ACTION_ASSEMBLY')
  assert.equal(sha(index),'582b177eb8c6c5183681c1f63bca7a1bdd342cb49ea1df02830bffeaedddc3b1','ACTION_SUMS')
  publish('SHA256SUMS',index)
  return { sums:sha(index), assembly:sha(assembly), changes:actionDigest }
}
