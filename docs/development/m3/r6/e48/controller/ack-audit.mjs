import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read } from '../integration/plan.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { verifyInflight } from './inflight-audit.mjs'
import { decode } from './verify.mjs'

export function verifyAck(bytes,summary,target='K11L',mount) {
  const inflight=verifyInflight(bytes,summary,target,mount)
  const {receipt}=decode(bytes,target)
  const order=[],events=[]
  let committed
  for(const line of bytes.toString().split(/\r?\n/)) {
    if(line.startsWith('E48_ACK ')) {
      const event=JSON.parse(line.slice(8))
      order.push(event.point+(event.version||''))
      events.push(event)
    } else if(line.startsWith('{"phase":')) {
      const item=JSON.parse(line)
      if(item.phase==='after-C-write') committed=item.effects
      if(['h2-ths','after-C-write','start-R','readback-R','stop-R-start-C','readback-C-same-id'].includes(item.phase))
        order.push(item.phase)
    }
  }
  assert.deepEqual(order,['h2-ths','committed','after-C-write','start-R','continuedR','readback-R',
    'stop-R-start-C','continuedC','readback-C-same-id'])
  const [first,...continued]=events
  const {id,operationId,key,before,after}=first
  assert(id && operationId)
  assert.equal(key,'round-no-ack')
  assert.equal(first.consumed,false)
  assert.match(before,/^[a-f0-9]{64}$/)
  assert.match(after,/^[a-f0-9]{64}$/)
  assert.notEqual(before,after)
  assert.equal(after,committed)
  assert.notEqual(receipt.projectionExpectation.reviewId,id)
  assert.notEqual(receipt.projectionExpectation.operationId,operationId)
  const {operations,runs}=receipt.independentReadback
  const byKey=operations.filter(o=>o.idempotencyKey===key || o.id===operationId)
  assert.deepEqual(byKey,[{id:operationId,idempotencyKey:key,userId:'default',status:'completed'}])
  const matches=runs.filter(r=>r.operationId===operationId || r.id===id)
  assert.equal(matches.length,1)
  assert(matches[0].adviceId)
  assert.deepEqual(matches[0],{id,operationId,status:'completed',userId:'default',adviceId:matches[0].adviceId})
  const prefix='/api/v1/daily-reviews/'
  const wf='/api/v1/workflows/contracts/'
  const history=['buy','vol'].map(name=>['GET',prefix+name+'?userId=default',200])
  const contracts=[
    ['GET',wf+'position/1?reviewId=buy',200],['GET',wf+'volatility/1?reviewId=vol',200],
    ['GET',wf+'position/1?reviewId=vol',403],['GET',wf+'position/1?reviewId=foreign',404],
    ['GET',wf+'position/1?reviewId=buy&userId=foreign',403],
  ]
  const legs=continued.map(({version,...result})=>{
    const legacy=version==='C'?[...history,...contracts]:history
    assert.deepEqual(result,{point:'continued',id,operationId,key,legacy,unchanged:after,
      calls:[['GET',prefix+encodeURIComponent(id)+'?userId=default',200],['POST',prefix+'run',200]],
      conflict:{tree:version==='C'?'C':'N',status:409,code:'CONFLICT',blocked:true,reused:false}})
    return {version,read:200,same:200,changed:409,legacy:legacy.map(row=>row[2])}
  })
  return {inflight,consumed:first.consumed,manualKeyOnly:true,commits:matches.length,legs}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe]=process.argv
  console.log(JSON.stringify(verifyAck(read(pipe),await reconcile(work)),null,2))
}
