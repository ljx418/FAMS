import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { ledgerScope, patchLedger } from '../release/rollback-ledger.mjs'
import { rollbackIdentity } from '../release/identity.mjs'
import { verifyAck } from './ack-audit.mjs'
import { audit, inputs, verifyContinuation } from './continuation-audit.mjs'

async function check(parts={},remoteAddress='127.0.0.1') {
  let cache, status
  const value=await ledgerScope({headers:{},raw:{socket:{remoteAddress}},...parts},{
    header(name,val) { assert.equal(name,'Cache-Control'); cache=val },
    code(n) { status=n; return this },
    send(v) { return v },
  })
  assert.equal(cache,'no-store')
  if(status!==undefined) {
    assert.equal(status,403)
    assert.deepEqual(value,{code:'ACCOUNT_MISMATCH'})
  } else assert.equal(value,undefined)
  return status===undefined
}

test('rollback ledger accepts the local default, not a caller-selected account',async()=>{
  for(const host of ['127.0.0.1','::ffff:127.0.0.1','::1'])
    assert(await check({headers:{origin:'http://[::1]:9000','x-fams-user-id':'default'},body:{userId:'default'}},host))
  assert(!await check({},'192.0.2.1'))
  for(const place of ['query','body']) {
    for(const key of ['userId','accountGroup','accountSource','accountId','accountIds','scopes','principalId','channel'])
      assert(!await check({[place]:{[key]:'foreign'}}))
    for(const value of [[],false,'']) assert(!await check({[place]:value}))
  }
})

test('rollback ledger rejects cross-site and identity overrides',async()=>{
  for(const key of ['authorization','forwarded','x-forwarded-for','x-user-id','x-account-id','x-principal-id',
    'x-fams-scopes','x-fams-role','x-fams-channel','x-fams-user-id'])
    assert(!await check({headers:{[key]:''}}))
  assert(!await check({headers:{'sec-fetch-site':'cross-site'}}))
  for(const origin of ['https://localhost.invalid','null','http://[::1]@invalid','http://127.0.0.1:1/'])
    assert(!await check({headers:{origin}}))
})

test('a different legacy input cannot receive the amendment',()=>{
  assert.throws(()=>patchLedger(Buffer.from('export async function tradeLedgerRoutes(app) {}')))
  const spec=rollbackIdentity()
  assert.equal(spec.prior.files,spec.R.files)
  assert.equal(spec.R.bytes-spec.prior.bytes,spec.postimage.bytes-spec.preimage.bytes)
  assert.notEqual(spec.prior.digest,spec.R.digest)
  assert.notEqual(spec.ledgerBefore,spec.contract.rows.sha256)
})

const work=process.env.E48_WORK
const saved=JSON.parse(fs.readFileSync(new URL('continuation-result.json',import.meta.url)))
test('three separate receipts, no successful workflow or integrated drill claim',()=>{
  assert.equal(saved.profile,'K11LR')
  assert.equal(saved.R,rollbackIdentity().R.digest)
  assert.deepEqual(saved.rejected.map(r=>[r.batch,r.exit]),[[36,1],[37,1]])
  assert.deepEqual(saved.receipts,['blocked','blocked'])
  assert.equal(saved.manual.inflight.fullSwitchDrills,0)
  assert.equal(saved.positiveWorkflowAcceptance,false)
  assert.equal(saved.production,false)
})

if(work) {
  const [old,failed,ok]=inputs(work)
  test('replay both refusals and controller chain without mixing profiles',()=>{
    assert.deepEqual(audit(old,failed,ok),saved)
    assert.throws(()=>audit(failed,old,ok))
    assert.throws(()=>verifyContinuation(old))
    assert.throws(()=>verifyContinuation(failed))
    assert.throws(()=>verifyAck(ok,rollbackIdentity().slots))
    assert.throws(()=>verifyAck(ok,{},'K11LR'))
  })
  test('refuse altered scope, receipt attribution, duplicate effects or reordering',()=>{
    const lines=ok.toString().split('\n')
    const slots=lines.flatMap((s,i)=>s.startsWith('E48_LEDGER ')?[i]:[])
    assert.equal(slots.length,6)
    for(const [i,change] of [
      [0,e=>e.status='ready'],[1,e=>e.statuses[0]=200],[1,e=>e.sameReceiptOnMismatch=true],
      [2,e=>e.prior[1]++],[2,e=>e.protectedRows='0'.repeat(64)],[3,e=>e.state='0'.repeat(64)],
      [4,e=>e.digest='0'.repeat(64)],[4,e=>e.stable='0'.repeat(64)],[5,e=>e.reused=false],
      [5,e=>e.batch=JSON.parse(lines[slots[0]].slice(11)).batch],
    ]) {
      const copies=[...lines], event=JSON.parse(copies[slots[i]].slice(11))
      change(event)
      copies[slots[i]]='E48_LEDGER '+JSON.stringify(event)
      assert.throws(()=>verifyContinuation(Buffer.from(copies.join('\n'))))
    }
    const moved=[...lines]
    moved.splice(slots[1],0,moved.splice(slots[2],1)[0])
    assert.throws(()=>verifyContinuation(Buffer.from(moved.join('\n'))))
    assert.throws(()=>verifyContinuation(Buffer.from(ok.toString().replace('account-scope-before','invalid'))))
  })
}
