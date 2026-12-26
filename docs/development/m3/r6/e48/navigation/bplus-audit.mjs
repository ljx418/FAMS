import assert from 'node:assert/strict'
import { controlManifest, decode } from '../controller/verify.mjs'
import { verifyContinuation } from '../controller/continuation-audit.mjs'
import { verifyReceiptHistory } from '../controller/bplus-receipts.mjs'
import { browserMonitor, checkVisits, profiles } from './browser-audit.mjs'

// Always re-read the original bytes, not an aggregate or different run's controller.
export function checkPages(bytes,kind) {
  const evidence = browserMonitor(bytes,kind)
  const { rows,report } = evidence
  const { receipt } = decode(bytes,'B107')
  const result = verifyContinuation(bytes,'B107')
  assert.equal(receipt.checks.length,54)
  assert.equal(receipt.controller.stopped,true)
  assert.equal(result.positiveWorkflowAcceptance,false)
  assert.equal(verifyReceiptHistory(bytes,receipt.lifecycle).length,3)
  const replies = rows('E48_ACK').filter(e=>e.point==='committed')
  assert.equal(replies.length,1)
  const lost = replies[0]
  assert.equal(lost.key,'round-no-ack')
  assert.equal(lost.consumed,false)
  assert.notEqual(lost.id,receipt.projectionExpectation.reviewId)
  assert.notEqual(lost.operationId,receipt.projectionExpectation.operationId)
  if (kind === 'pre') {
    for (const tag of ['E48_TAB','E48_TAB_OFFLINE','E48_GUIDE']) assert.equal(rows(tag).length,0)
    const probes = rows('E48_READ')
    profiles(probes,controlManifest('B107').contract.rows.sha256)
    return { ...report, groups:probes.length, reads:probes.reduce((n,e)=>n+e.reads,0) }
  }
  assert.equal(rows('E48_READ').length,0)
  const visits = checkVisits(evidence,{reviewId:lost.id,operationId:lost.operationId})
  return { ...report, ...visits }
}
