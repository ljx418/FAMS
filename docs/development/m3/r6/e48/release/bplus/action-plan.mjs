// The review entry changes only the candidate; N and its fallback R stay byte-identical.
import assert from 'node:assert/strict'
import { pin, sha } from '../../integration/plan.mjs'
import { rebuild } from '../candidate48.mjs'
import { changeInventory } from './change-inventory.mjs'
import { optimizedDigest } from './optimized-plan.mjs'

const source = '6f7df7de79dc341b4080e45e011ef06a1937be4d6a2be853ed0987796d32f343'
const publication = '39d9fc4b1fa6acf4db16c3d711d1f423a707db3d166b1e11d01e19bb5bd3e8a1'
const filesDigest = '2b69f1128eb67c715f9b9be740b997fa63d4e522bad364b8b5b30fb44aebf3d6'
const backend = ['routes/position', 'services/review/alipayTransitionAnalysis', 'db/detailReads', 'services/review/alipayResearchWorkflowService', 'routes/portfolioBacktest', 'services/operation/operationService', 'routes/operation', 'routes/dailyReview', 'services/review/dailyReviewService', 'startupRecovery']
  .flatMap(f => ['.js','.js.map','.d.ts','.d.ts.map'].map(ext => 'backend/dist/' + f + ext))
const web = 'frontend/dist/'
const priorSums = 'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9'
export const actionDigest = '8d6083ed363d2b868b179c30cf67ab4e3ac44cb0f53a93b5db593f20dbd6be29'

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

const phase = 'backend/dist/phase-read-manifest.json'
const route = 'backend/dist/routes/taskRecovery.js'

// Only the compiled C route changed in 317. The old phase file still describes 242.
function updatePhase(base) {
  const prior = base('C/' + phase)
  assert.equal(sha(prior),'6aed268bbbcf82acd718ccb0849493c4b6363a69814617cb4ab7d9f2fc5a3403','PHASE_PREIMAGE')
  const body = JSON.parse(prior)
  const next = pin(base('C/' + route))
  assert.equal(next.sha256,'2c95975e47ac5eab7d24bb28bb8925175e782e64e920517427165f2897f3c9db','PHASE_ROUTE')
  const dep = body.dependencies.find(row => row.path === route)
  Object.assign(dep,next)
  return Buffer.from(JSON.stringify(body,null,2) + '\n')
}

export function checkPhase(bytes, tree) {
  const { mode, artifacts, dependencies } = JSON.parse(bytes)
  assert.equal(mode,'formal')
  assert(artifacts.length && dependencies.length,'PHASE_EMPTY')
  const seen = new Set()
  for (const { path, sha256, bytes } of [...artifacts,...dependencies]) {
    assert(!seen.has(path),'PHASE_DUPLICATE')
    seen.add(path)
    assert.deepEqual(tree.get(path),{ sha256, bytes },'PHASE_MISMATCH:' + path)
  }
  assert(dependencies.some(d => d.path === route),'PHASE_ROUTE_MISSING')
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
    transitionAction:{ base:optimizedDigest, source:prior.source, patch:publication, reviewProgress:'3899734d8824898cfa14cd32f1054e43a77b796f101310d090e91b3339a058b4', taskStatus:'0aedd9e2c48b185e3ec31cd17221ca8a65dee0d39e09c94f1d65f0edf8ce2b21', lifecycle:'e207815ef77a33c9342600f6ac1b7d0b00a0eacc0a43a09a1620bfae134f3f3d', detailSql:'c11ccdf35413b298fc5ec23c94395e150a04872d75d2990060141b55cf39ec36', positionsEntry:'a42ccfebcba15fa6655c46b33e4874367d0181a6d326c1471bd8c3afaf911739', reviewPage:'a51c60984ae4e14bda8e1fdefafff86a160a495f3d74a5004d5fdebd24b1298f', reviewDetail:'64dece1729229d0eda6f676cf35fe048c8524b96e26d771ee60df93eca2e69ad', readerInit:'f9b00abcd388b3f6ffa9235f19b674eaf7f27b491031648fc35a3de42640b8db', archiveStore:'e99cab71881203311478f5d6658a8c55399b92c846f3e2735ba942b07e28a7b7', emitted:filesDigest },
  }
  const inventory = changeInventory({deps, rows:result.rows, legs:checked.legs, manifest},{pin,sha})
  assert.equal(sha(JSON.stringify(inventory)),actionDigest,'ACTION_INVENTORY')
  return inventory
}

// Validate the old package before using any of its unchanged bytes, then emit
// exactly the new ledger. A missing lazy chunk must not survive by accident.
export async function assembleAction({ deps, sourceManifest, patch, emitted, launcher, readBase, publish }) {
  const sums = readBase('SHA256SUMS')
  assert.equal(sha(sums),priorSums,'ACTION_PRIOR_SUMS')
  const original = new Map(sums.toString().trimEnd().split('\n').map(l => [l.slice(66),l.slice(0,64)]))
  function base(name) {
    const data = readBase(name)
    assert.equal(sha(data),original.get(name),'ACTION_PREIMAGE:' + name)
    return data
  }
  const artifacts = capture(emitted)
  const script = 'scripts/fams-task-recovery-lifecycle.mjs'
  const prior = base('C/' + script)
  assert.equal(sha(prior),'aa0ab1e177129b6dd9381ee514606bf0b49c5e84a112855b756cf2a806d35070','LIFECYCLE_PREIMAGE')
  assert(base('maintenance/' + script).equals(prior),'MAINTENANCE_PREIMAGE')
  assert(Buffer.isBuffer(launcher) && sha(launcher) === '64eece8ef6e812fcf97aa93245d428a0f3ba1e7f845d435a7b5e34596d530cb7','LIFECYCLE_BUILD')
  assert(sourceManifest.toString().split('\n').includes(sha(launcher) + '  ' + script),'LIFECYCLE_SOURCE')
  artifacts.set(script,Buffer.from(launcher))
  artifacts.set(phase,updatePhase(base))
  const inventory = await plan(deps,base('changes.json'),sourceManifest,patch,artifacts)
  for (const side of ['N','C','R']) {
    const manifest = side === 'C' ? artifacts.get(phase) : base(side + '/' + phase)
    checkPhase(manifest,new Map(inventory.rows.map(r => [r.path,r[side]])))
  }
  const result = []
  function push(name,data) {
    result.push(sha(data) + '  ' + name)
    publish(name,data)
  }
  const { manifest, rows } = inventory
  const assembly = Buffer.from(JSON.stringify({scope:'OFFLINE_ASSEMBLY_ONLY',base:317,batch:340,plan:manifest}) + '\n')
  push('assembly-340.json',assembly)
  push('changes.json',Buffer.from(JSON.stringify(inventory)))
  for (const name of original.keys()) {
    if (name.startsWith('maintenance/')) push(name,name === 'maintenance/' + script ? artifacts.get(script) : base(name))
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
  // The account stylesheet used to be shared by N, C and R. N's old page
  // and C's new page both have to survive either direction of the switch.
  const shared = 'frontend/dist/assets/SbAccountWorkspace-Bkpjs1ta.css'
  const fresh = [...artifacts.keys()].filter(name => /^frontend\/dist\/assets\/SbAccountWorkspace-[\w-]+\.css$/.test(name))
  assert.equal(fresh.length,1)
  const css = fresh[0]
  assert(css !== shared && !slots.N[css], 'ACCOUNT_STYLESHEET')
  assert.equal(slots.C[shared].sha256, slots.N[shared].sha256)
  assert.equal(slots.R[shared].sha256, slots.N[shared].sha256)
  assert.equal(slots.R[css].sha256, slots.C[css].sha256)
  assert.equal(result.length,7737)
  const index = Buffer.from(result.sort().join('\n') + '\n')
  assert.equal(sha(assembly),'f5453d919deea08fff8be38721d1addb4bd43308dd4eb1a6989ac6a9bfbb845a','ACTION_ASSEMBLY')
  assert.equal(sha(index),'9037040c5a5f6576ebd7f7be12b12a0c8a254e8fcb3fce79ab0a4162914ba301','ACTION_SUMS')
  publish('SHA256SUMS',index)
  return { sums:sha(index), assembly:sha(assembly), changes:actionDigest }
}
