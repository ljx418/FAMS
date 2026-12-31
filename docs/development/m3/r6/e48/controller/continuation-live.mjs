// Isolated API rehearsal. The account, port and ledger are fixed by the K11L driver.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const prefix='/api/v1/trade-ledger/'
const api=prefix+'reconciliations'
const batchApi=prefix+'ingestion-batches'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const mutable=['TradeIngestionBatch','TradeIngestionRow','TradeReconciliationRun']
const fixed=['ScreenshotCapture','ScreenshotCaptureRow','Transaction','Position','PositionSleeveLedgerEntry']

function snapshot(db) {
  const reader=new DatabaseSync(db,{readOnly:true})
  try {
    reader.exec('BEGIN')
    const rows=[...mutable,...fixed].map(name=>reader.prepare('SELECT * FROM "'+name+'" ORDER BY id').all())
    return {records:rows.slice(0,3),protectedRows:hash(rows.slice(3))}
  } finally {
    reader.close()
  }
}

function difference(before,after) {
  assert.equal(before.protectedRows,after.protectedRows)
  return before.records.map((values,i)=>{
    const rows=new Map(after.records[i].map(item=>[item.id,item]))
    assert.equal(rows.size,after.records[i].length)
    for(const row of values) {
      assert.deepEqual(rows.get(row.id),row)
      rows.delete(row.id)
    }
    return [...rows.values()]
  })
}

export function ledgerWalk(db,base,http,effects) {
  assert.equal(db,'/work/C/app/backend/prisma/dev.db')
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(new URL(base).port,'4000')
  assert(['http://127.0.0.1:4000','http://localhost:4000'].includes(base))
  const hold='e48-v4-hold-C'
  const saved=[]
  let last
  async function call(uri,body,status=200) {
    const method=body?'POST':'GET'
    const result=await http(base,method,uri,body)
    assert.equal(result.status,status,method+' '+uri.split('?')[0]+' '+result.status+' '+result.code)
    assert(result.json && typeof result.json==='object')
    if(status!==200) {
      assert(!result.json.reconciliationRunId && !result.json.ingestionBatchId)
    }
    return result.json
  }

  async function read(item) {
    const receipt=await call(api+'/'+encodeURIComponent(item.id)+'?userId=default')
    const batch=await call(batchApi+'/'+encodeURIComponent(item.batch)+'?userId=default')
    assert.equal(receipt.id,item.id)
    assert.equal(receipt.ingestionBatchId,batch.id)
    assert.equal(receipt.idempotencyKey,item.body.idempotencyKey)
    assert.equal(receipt.userId,'default')
    assert.equal(receipt.inputRefs.holdingsCaptureId,item.body.holdingsCaptureId)
    assert.equal(receipt.inputRefs.zeroAttestationBatchId,item.batch)
    assert.equal(receipt.status,item.status)
    assert.equal(batch.id,item.batch)
    assert.equal(batch.accountSource,'tonghuashun')
    assert.equal(batch.status,'reconciled')
    assert.equal(batch.userId,'default')
    assert.equal(batch.rows.length,3)
    assert(batch.rows.every(row=>row.status==='confirmed' && row.normalized.count===0))
    assert.deepEqual(batch.rows.map(r=>r.normalized.kind).sort(),['conditional_orders','ordinary_orders','trades'])
    return hash([receipt,batch])
  }

  async function create(version) {
    const before=snapshot(db), stable=await effects('before')
    const at=new Date().toISOString()
    const body={
      sessionType:'manual',userId:'default',idempotencyKey:'isolated-reconciliation-'+version,
      holdingsCaptureId:version==='C'?hold:hold+'-next',
      zeroNewTradesConfirmed:true,zeroOrdinaryOrdersConfirmed:true,zeroConditionalOrdersConfirmed:true,
      asOf:at,confirmation:{confirmed:true,confirmedBy:'default',confirmedAt:at},
    }
    if(last) {
      assert.deepEqual(before,last)
      assert(Date.parse(at)>Date.parse(saved[0].body.asOf))
    }
    const res=await call(api,body)
    const {reconciliationRunId:id,ingestionBatchId:batch,reconciliationStatus:status}=res
    assert(id && batch && ['blocked','warning','ready'].includes(status))
    assert.equal(res.reconciliationReused,false)
    const after=snapshot(db)
    const [batches,rows,receipts]=difference(before,after)
    assert.deepEqual([batches.length,rows.length,receipts.length],[1,3,1])
    assert.equal(batches[0].id,batch)
    assert.equal(receipts[0].id,id)
    assert.equal(receipts[0].ingestionBatchId,batch)
    assert.equal(receipts[0].status,status)
    assert(rows.every(row=>row.batchId===batch && row.rowType==='zero_attestation'))
    const item={body,id,batch,status}
    item.digest=await read(item)
    assert.deepEqual(snapshot(db),after)
    assert.equal(await effects('after'),stable)
    saved.push(item)
    last=after
    console.log('E48_LEDGER '+JSON.stringify({point:'append',version,id,batch,status,digest:item.digest,
      before:hash(before),after:hash(after),prior:before.records.map(rows=>rows.length),
      counts:after.records.map(rows=>rows.length),protectedRows:after.protectedRows,stable}))
  }

  async function verify(version,item) {
    const before=snapshot(db),stable=await effects('before')
    assert.deepEqual(before,last)
    assert.equal(await read(item),item.digest)
    const same=await call(api,item.body)
    assert.equal(same.reconciliationRunId,item.id)
    assert.equal(same.ingestionBatchId,item.batch)
    assert.equal(same.reconciliationReused,true)
    const body=item.body
    const changed=await call(api,{...body,ingestionBatchId:'isolated-unrelated'},409)
    const consumed=await call(api,{...body,idempotencyKey:body.idempotencyKey+'-other',ingestionBatchId:item.batch},409)
    // A mismatched channel on the original key must be rejected, not ignored.
    const wrong=await http(base,'POST',api,{...body,accountSource:'alipay'})
    assert.deepEqual(snapshot(db),before)
    assert.equal(await effects('after'),stable)
    const scopeRejected=wrong.status===403 && !wrong.json?.reconciliationRunId && !wrong.json?.ingestionBatchId
    if(!scopeRejected) process.exitCode=1
    console.log('E48_LEDGER '+JSON.stringify({point:'checked',version,id:item.id,batch:item.batch,digest:item.digest,
      state:hash(before),stable,read:200,same:200,reused:true,scopeRejected,
      sameReceiptOnMismatch:wrong.json?.reconciliationRunId===item.id, statuses:[wrong.status,409,409],
      codes:[wrong.code,changed.code,consumed.code]}))
  }

  return {
    async first() { assert.equal(saved.length,0);await create('C') },
    async rollback() {
      assert.equal(saved.length,1)
      await verify('R',saved[0])
      await create('R')
      await verify('R',saved[1])
    },
    async forward() {
      assert.equal(saved.length,2)
      for(const item of saved) await verify('C',item)
    }
  }
}
