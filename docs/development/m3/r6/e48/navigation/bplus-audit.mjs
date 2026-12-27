import assert from 'node:assert/strict'
import { controlManifest, decode } from '../controller/verify.mjs'
import { verifyContinuation } from '../controller/continuation-audit.mjs'
import { verifyReceiptHistory } from '../controller/bplus-receipts.mjs'
import { browserMonitor, checkVisits, profiles } from './browser-audit.mjs'

// 目标与期望值参数化：缺省逐字保持旧 B107 行为；新批次必须显式传入自己的目标与期望，
// 不得沿用旧批的 54 项、旧回执历史与旧账本来签收新预检；pending 与 position 断言一律不放宽。
const OLD_EXPECT = Object.freeze({ checks: 54, history: 3 })

// Always re-read the original bytes, not an aggregate or different run's controller.
export function checkPages(bytes, kind, target = 'B107', expect = OLD_EXPECT) {
  // 期望数固定为原始 54 项与 3 份历史：不得由调用方调低或改写。
  assert.deepEqual(expect, OLD_EXPECT, '页面期望数必须保持原始 54 项与 3 份历史')
  const evidence = browserMonitor(bytes,kind)
  const { rows,report } = evidence
  const { receipt } = decode(bytes, target)
  const result = verifyContinuation(bytes, target)
  assert.equal(receipt.checks.length, expect.checks)
  assert.equal(receipt.controller.stopped,true)
  assert.equal(result.positiveWorkflowAcceptance,false)
  assert.equal(verifyReceiptHistory(bytes, receipt.lifecycle).length, expect.history)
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
    profiles(probes, controlManifest(target).contract.rows.sha256)
    return { ...report, groups:probes.length, reads:probes.reduce((n,e)=>n+e.reads,0) }
  }
  assert.equal(rows('E48_READ').length,0)
  const visits = checkVisits(evidence,{reviewId:lost.id,operationId:lost.operationId})
  return { ...report, ...visits }
}
