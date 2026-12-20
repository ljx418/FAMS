// Derive the next isolated file plan, never a live install or a service result.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan, pin, read, sha } from '../integration/plan.mjs'

const perf = fileURLToPath(new URL('../performance/',import.meta.url))
const chain = [
  ['k9','reads/candidate.json','add382317db9717a4850a7b04c066b4ef02eaaadf6d047fc66784d454105a8ba'],
  ['k10','compat/candidate.json','8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'],
  ['k11','compat/admission.json','4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228']
]
const src = 'root:C/backend/src/'
const dist = 'backend/dist/'

function bundle(dir, receipt) {
  const files = new Map()
  for (const line of read(dir+'/files.txt',receipt.payload).toString().trimEnd().split('\n')) {
    const [hash,key] = line.split('  ')
    const name = dir+'/payload/'+key.replace(':','/')
    assert(!files.has(key) && path.resolve(name)===name)
    files.set(key,pin(read(name,hash)))
  }
  assert.equal(files.size,receipt.files)
  assert.deepEqual(files.get('root:C/backend/tests/retire19/rows.json'),receipt.rows)
  for (const [key,value] of Object.entries(receipt.runner)) read(dir+'/'+key,value)
  return files
}

export function applyDelta(current, changes, files) {
  const next = new Map(current)
  const touched = new Set()
  for(const {file,from,to} of changes) {
    const key = dist+file
    assert(!touched.has(key) && key===path.posix.normalize(key) && key.startsWith(dist))
    touched.add(key)
    assert.deepEqual(next.get(key) ?? null,from,key)
    assert.notDeepEqual(from,to,key)
    assert.deepEqual(files.get('root:build.ready/'+file),to,key)
    next.set(key,to)
  }
  return next
}

function tree(rows,role) {
  const entries = rows.filter(row=>row[role]).map(row=>[row.path,row[role]])
  const result = new Map(entries)
  assert.equal(result.size,entries.length)
  return result
}

export async function derive(work, q8, baseRows, contract) {
  const root = work+'/e48/plan-a-integration'
  const tools = work+'/d47/final/C/backend/tests/retire19/frontend'
  const trees = Object.fromEntries(['N','C','R'].map(role=>[role,tree(baseRows,role)]))
  let previous = q8
  let files = bundle(root+'/history-01',q8)
  let actual
  const trail = []
  const replacement = structuredClone(contract.replacement)
  for (const [batch,relative,hash] of chain) {
    const dir = root+'/'+batch+'-run-01'
    const receipt = JSON.parse(read(dir+'/receipt.json',hash))
    assert.deepEqual(receipt,JSON.parse(read(perf+relative,hash)))
    assert.equal(receipt.previous,previous.rows.sha256)
    for (const role of ['N','R']) assert.deepEqual(receipt.layers[role],q8.layers[role])
    const next = bundle(dir,receipt)
    trees.C = applyDelta(trees.C,receipt.changes,next)
    for (const [key,value] of files) {
      assert(next.has(key))
      if (!key.startsWith(src) && !key.startsWith('root:build.ready/') &&
          key!=='root:C/backend/tests/retire19/rows.json') assert.deepEqual(value,next.get(key))
    }
    for (const [key,value] of next) if (key.startsWith('root:build.ready/')) {
      assert.deepEqual(value,trees.C.get(key.replace('root:build.ready/',dist)),key)
    }
    for (const {file,from,to} of receipt.changes) {
      const key = dist+file
      const earlier = replacement[key]
      if (earlier) assert.deepEqual(earlier.to,from)
      replacement[key] = {from: earlier ? earlier.from : from, to}
    }
    const changedSources = new Map([...next].filter(([key,v])=>
      key.startsWith(src) && files.get(key)?.sha256 !== v.sha256))
    assert.deepEqual([...changedSources.values()].map(v=>v.sha256).sort(),Object.values(receipt.sources).sort())
    actual = await plan(tools,trees)
    assert.deepEqual(actual.rows,JSON.parse(read(dir+'/rows.json',receipt.rows.sha256)))
    assert.deepEqual(actual.summary.rows,receipt.rows)
    trail.push({batch,ledger:receipt.rows.sha256,changes:receipt.changes.length,
      sources:[...changedSources.keys()].map(k=>k.slice(src.length))})
    previous = receipt
    files = next
  }

  // v4 is applied before the final overlay; these are not all D47 inputs.
  const original = {
    "backend/src/db/detailReads.ts": null,
    "backend/src/platform/account-context/applicationHost.ts": "29b7ce5b3b26318bb5eade3b3e2dfc5659d51028586e937505dd2a8bc887166f",
    "backend/src/services/operation/operationService.ts": "6ee3e3f4c60451faa5f26edb1fb2065d3a22733191ceab0d3c1c0771820787a9",
    "backend/src/services/position/positionService.ts": "e552915b8fb8d2c97bb195bf43dced5452a54830b2da86f2fb958452609193f4",
    "backend/src/services/review/alipayOneClickReviewService.ts": "e521eff7c7cb3729c21f1191d38beb1831a9f638de160d0f05c3aee80044a8eb",
    "backend/src/services/review/dailyReviewService.ts": "18265de08793d8cb7470a540fd57a9b02cc357cf26c1d452c62620136b22d690",
    "backend/src/services/runtime/serverAdmission.ts": "aeba308af3ca7688cb0dce85d2d490c9757c55adbfdb1f4d406ef84baa523bfb"
  }
  const source = {...contract.source}
  const v4 = root+'/../v4-increment'
  read(path.resolve(v4,'files.txt'),'22414ae8f8079bf5f5212f8235871d7235f6c33f2d7a9ffb7a5756c1e7200cca')
  for (const [key,hash] of Object.entries(original)) {
    const after = files.get('root:C/'+key).sha256
    if (key.startsWith('backend/src/services/review/')) read(path.resolve(v4,'payload/root/C/'+key),hash)
    else if (hash) read(work+'/d47/final/C/'+key,hash)
    else assert.equal(fs.lstatSync(work+'/d47/final/C/'+key,{throwIfNoEntry:false}),undefined)
    if (source[key]) assert.equal(source[key][0],hash)
    source[key] = [hash,after]
  }
  assert.equal([...files.keys()].filter(k=>k.startsWith(src)).length,Object.keys(original).length)
  const result = {...contract,after:actual.summary,layers:{...contract.layers,C:previous.layers.C},source,replacement}
  return {trail,contract:result,legs:actual.legs}
}
function substitute(text, target, next) {
  assert.equal(text.split(target).length,2,target)
  return text.replace(target,()=>next)
}

// No files are emitted here. The original reviewed, private launcher is still
// required for any materialized run; this is not evidence of one.
export function buildParts(root, contract) {
  const dir = root+'/pack-01/'
  const pieces = new Map()
  const candidate = root+'/k11-run-01/payload/root/'
  for (const [key,{to}] of Object.entries(contract.replacement)) {
    assert(key.startsWith(dist))
    const value = read(candidate+'build.ready/'+key.slice(dist.length),to.sha256)
    assert.deepEqual(pin(value),to)
    pieces.set(key,value)
  }
  const changed = []
  for (const [key,[,after]] of Object.entries(contract.source)) {
    if (key.startsWith('backend/src/')) {
      pieces.set(key,read(candidate+'C/'+key,after))
      changed.push(key)
    } else read(root+'/stage-01/'+key,after)
  }
  assert.equal(changed.length,7)
  const meta = Buffer.from(JSON.stringify(contract,null,2)+'\n')
  pieces.set('contract.json',meta)
  let script = read(dir+'install.mjs','da99754a31ac6dbf8989f0111a1a75ef291761266119735070e809205d8c5e0a').toString()
  script = substitute(script,'87044ed762049d707bb778bfe9181df92b3bea09557a2cec3d2147eae15a11f2',sha(meta))
  script = substitute(script,'assert.deepEqual(expected.C.get(key), from)',
    'if (from === null) assert(!expected.C.has(key))\n  else assert.deepEqual(expected.C.get(key), from)')
  script = substitute(script,'key === "backend/src/services/runtime/serverAdmission.ts"',
    JSON.stringify(changed)+'.includes(key)')
  pieces.set('install.mjs',Buffer.from(script))
  pieces.set('plan.mjs',read(dir+'plan.mjs','d8289b990c9bc79a8e3a5b350b4e8875979594a848113a6c2efcf7120cf650f4'))
  const shell = read(dir+'e48-v4-ledger-isolate.sh','3f644f1ed36b706bd1eb098445e311a8eda2b1c36430d40b53e6373a791d4385').toString()
  pieces.set('e48-v4-ledger-isolate.sh',Buffer.from(substitute(shell,'step q8-install ','step k11-install ')))
  return pieces
}
