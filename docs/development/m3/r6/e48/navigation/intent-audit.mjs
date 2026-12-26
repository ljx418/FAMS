import assert from 'node:assert/strict'
import { decode, verify } from '../controller/verify.mjs'
import { checkPages } from './bplus-audit.mjs'

export function checkIntentDetails(bytes, kind) {
  const baseline = checkPages(bytes, kind)
  const { receipt } = decode(bytes,'B107')
  assert.equal(verify(receipt,'B107').checks,54)
  const entries = tag => bytes.toString().split(/\r?\n/).filter(l=>l.startsWith(tag+' '))
    .map(l=>JSON.parse(l.slice(tag.length+1)))
  const { reviewId, operationId } = receipt.projectionExpectation
  const { checkHash } = receipt.rollback.continuation.original
  assert.match(checkHash,/^[a-f0-9]{64}$/)
  const matches = [
    ['history-bplus-saved','op-history-bplus-saved','alipay-one-click:manual:history-saved'],
    [reviewId,operationId,'broker-review:manual:'+checkHash+':e48-v4-ths-C'],
  ]
  const { operations, runs } = receipt.independentReadback
  for (const [id,op,key] of matches) {
    assert.deepEqual(operations.filter(o=>o.id===op || o.idempotencyKey===key),
      [{id:op,userId:'default',status:'completed',idempotencyKey:key}])
    const reviews = runs.filter(r=>r.id===id || r.operationId===op)
    assert.equal(reviews.length,1)
    const row = reviews[0]
    assert.deepEqual([row.id,row.operationId,row.userId,row.status],[id,op,'default','completed'])
  }
  assert.deepEqual(entries('E48_KEYS'),['C','R','C'].map((role,i)=>({seq:i+1,role,records:6,matches})))
  const events = entries('E48_PENDING')
  if (kind==='pre') assert.deepEqual(events,[])
  else assert.equal(kind,'live')
  return { ...baseline, identities:matches.length, lookupLegs:3,
    ...(kind==='live' && checkPending(events,matches)) }
}

function checkPending(events,matches) {
  const [ap,broker] = matches
  let count = 0
  const reload = (seq,channel,row,wrong=false)=>{
    const event = events[count++]
    assert.equal(event.overflow,0)
    const legacy = seq===2
    const focus = legacy ? event.focus : wrong ? 'hint' : 'verify'
    if (legacy) assert(['absent','verify','elsewhere'].includes(focus))
    assert.deepEqual(event,{point:'reload',seq,channel,key:row[2],focus,overflow:0,wrong,retained:true})
    return focus
  }
  const resolved = (seq,channel,[reviewId,operationId,key])=>{
    const event = events[count++]
    assert.deepEqual(event,{point:'resolved',seq,client:'C',channel,key,reviewId,operationId,
      sameDocument:true,cleared:true,reads:event.reads})
    // One 20-row lookup, all six details once, only the chosen detail
    // revisited on navigation, and exactly one selected workflow.
    assert.deepEqual(event.reads,channel==='alipay'?[1,1,1,2,1,1,1,1]:[1,1,1,1,1,2,1,1])
  }
  reload(1,'alipay',ap)
  resolved(1,'alipay',ap)
  reload(1,'broker',broker)
  resolved(2,'broker',broker)
  const rollbackFocus = reload(2,'alipay',ap)
  reload(3,'alipay',ap)
  resolved(3,'alipay',ap)
  reload(3,'broker',ap,true)
  reload(3,'alipay',broker,true)
  assert.equal(events.length,count)
  return {reloads:6,resolved:3,crossChannelLocked:2,rollbackFocus}
}
