// Derive from the verified K11 rows and bytes. No writes or installation here.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { pin, plan, read, sha } from '../integration/plan.mjs'
import { k11Identity } from './identity.mjs'
import { prestage, rollbackRoot } from './prestage.mjs'
import { layout } from './slots.mjs'
import { compact } from './compact.mjs'
import { route, patchLedger, preimage } from './rollback-ledger.mjs'

const dist='backend/dist/'
// Same directory-wise order as d47f-layer.mjs, independent of locale.
function compare([a],[b]) {
  const xs=a.split('/'),ys=b.split('/')
  const at=xs.findIndex((p,i)=>p!==ys[i])
  assert(at!==-1)
  return xs[at]<ys[at]?-1:1
}
export function layer(tree) {
  const rows=[...tree].filter(([key])=>key.startsWith(dist)).sort(compare)
  const bytes=rows.reduce((n,[,meta])=>n+meta.bytes,0)
  const lines=rows.map(([key,meta])=>['F',key.slice(dist.length),meta.sha256,meta.bytes].join('\t'))
  return {files:rows.length,bytes,digest:sha(lines.join('\n')+'\n')}
}

export async function derive(work) {
  const {ledger}=await prestage(work)
  const base=k11Identity()
  assert.equal(ledger,base.ledger)
  const rows=JSON.parse(read(work+'/e48/plan-a-integration/k11-run-01/rows.json',ledger))
  const trees=Object.fromEntries(['N','C','R'].map(role=>[role,new Map(rows.filter(x=>x[role]).map(x=>[x.path,x[role]]))]))
  const N=layer(trees.N), C=layer(trees.C), prior=layer(trees.R)
  assert.equal(N.digest,'396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c')
  assert.deepEqual(C,{files:base.files,bytes:base.bytes,digest:base.C})
  assert.deepEqual(prior,{files:2706,bytes:28045712,digest:'deeb4bb4b7afef2fe3c41ebe98e0a135010c7c7b0c00c23bbf72f3ba85e57e7b'})
  assert.deepEqual(trees.R.get(route),preimage)
  const file=patchLedger(read(rollbackRoot(work)+'/'+route.slice(dist.length)))
  const postimage=pin(file)
  trees.R.set(route,postimage)
  const R=layer(trees.R)
  const frontend=work+'/d47/final/C/backend/tests/retire19/frontend'
  const actual=await plan(frontend,trees)
  const target=rows.filter(x=>x.path===route)
  assert.equal(target.length,1)
  target[0].R=postimage
  assert.deepEqual(rows,actual.rows,'unexpected second change')
  const {steps}=await import(pathToFileURL(frontend+'/steps.mjs'))
  const slots=layout(rows,steps)
  const {budget}=compact(slots)
  const manifest={scope:'K11L-R rollback route only',ledgerBefore:ledger,route,preimage,postimage,
    N,C,prior,R,contract:actual.summary,slots:slots.summary,budget}
  return {file,manifest}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  assert.equal(process.argv.length,3)
  console.log(JSON.stringify((await derive(process.argv[2])).manifest,null,2))
}
