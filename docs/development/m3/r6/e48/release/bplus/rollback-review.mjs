// Installed R bytes only. N and the original frozen rollback bundle stay immutable.
import assert from 'node:assert/strict'
import { pin } from '../../integration/plan.mjs'

export const routePath = 'backend/dist/routes/dailyReview.js'
export const beforeRoute = Object.freeze({
  sha256: '69ddd720641912b8124c1c7e19cd00af8093019caf133d8f44ec120846cf48b1', bytes: 13281,
})
export const reviewPath = 'backend/dist/services/review/alipayOneClickReviewService.js'
export const beforeReview = Object.freeze({
  sha256: '84e349e8fe2f72f21dcc7fd2a6882814e06105bafa0fa3088eba706441ca7855', bytes: 52772,
})

export const afterReview = Object.freeze({
  sha256: 'ec41f8693501b7a799e5bb9a4d69a2ad9fb207c5de4bba6bfd8332fbf7ed9d51', bytes: 59490,
})
export const afterRoute = Object.freeze({
  sha256: '6e6e6d744cd819dfa6813fa0a9d586568ab3fcfad432806f31ec1ad83b0fe81c', bytes: 14367,
})

// Embedded in the existing R service, using its own parser and error mapping.
// A missing kernel tag alone does not positively identify an old strict record.
function requireLegacyReview(review, report, mode) {
  const retry = mode === 'retry'
  const operation = review.operation
  const input = parseJson(operation?.inputJson, null)
  const quality = parseJson(review.dataQualityJson, null)
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const current = value => ['reviewKernel', 'explanation', 'currentAdviceEvidenceHash'].some(key => Object.hasOwn(value, key))
  const reject = () => { throw reviewError('CURRENT_ADVICE_REVIEW_READ_ONLY', 409) }
  if (!review.operationId || operation?.id !== review.operationId || operation.userId !== review.userId
    || operation.cancelRequested
    || operation.type !== 'daily_portfolio_review' || !record(input) || !record(quality)
    || !record(report) || !record(report.oneClickWorkflow) || [input, report, quality].some(current)
    || Object.hasOwn(input, 'adviceIdentity') || Object.hasOwn(quality, 'requestedRequireLlmSuccess')) reject()

  const context = input.oneClickContext
  const workflow = report.oneClickWorkflow
  const identified = typeof input.currentAdviceIdentity === 'string' && /^[a-f0-9]{64}$/.test(input.currentAdviceIdentity)
  if (!record(context) || input.requireLlmSuccess !== true) reject()
  if (identified) {
    if (!record(context.currentAdvice) || !record(workflow.currentAdvice)
      || !review.sessionType || !review.triggerSource || input.sessionType !== review.sessionType
      || input.triggerSource !== review.triggerSource || ![null, false, true].some(flag =>
        hash([review.userId, review.sessionType, review.triggerSource, flag]) === input.currentAdviceRequestHash)) reject()
    // This exact branch in the old retry method only returns the existing record.
    if (retry && review.status !== 'failed') return
  } else if (mode === 'read' || Object.hasOwn(input, 'currentAdviceIdentity') || Object.hasOwn(input, 'currentAdviceRequestHash')
    || Object.hasOwn(context, 'currentAdvice') || Object.hasOwn(workflow, 'currentAdvice')
    || !Array.isArray(context.tradeDrafts)) reject()

  const failed = review.status === 'failed'
  const gate = report.llmGate
  if (!(failed || ['completed', 'partial'].includes(review.status)) || operation.status !== review.status
    || quality.status !== review.status || ((identified || report.status != null) && report.status !== review.status)
    || !record(gate) || !record(quality.llmGate) || gate.required !== true || gate.passed !== !failed
    || ['required', 'passed', 'status', 'source', 'attemptCount', 'failureCode'].some(k => gate[k] !== quality.llmGate[k])
    || workflow.readyForHumanReview !== !failed) reject()
  if (failed) {
    const fallback = gate.status === 'fallback' && gate.source === 'deterministic'
      && Number.isSafeInteger(gate.attemptCount) && gate.attemptCount >= 0
    const error = identified && gate.status === 'error' && gate.source === null && gate.attemptCount == null
    if (mode === 'decide' || (identified && review.adviceId != null) || !(fallback || error)
      || typeof gate.failureCode !== 'string' || !gate.failureCode.trim()) reject()
  } else if (gate.status !== 'available' || gate.source !== 'llm' || gate.failureCode != null) reject()

  if (mode !== 'read' && (!identified || !retry || review.advice != null)) {
    if (!review.adviceId || review.advice?.id !== review.adviceId || review.advice.userId !== review.userId
      || (failed && review.advice.status !== 'blocked')) reject()
  }

  if (retry && !identified) {
    const drafts = workflow.tradeDrafts
    if (!Array.isArray(drafts) || drafts.some(d => !record(d) || d.humanDecision != null)) reject()
    if (failed) {
      if (drafts.some(d => d.adviceActionId != null)) reject()
    } else {
      const ids = drafts.map(d => d.adviceActionId)
      if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length
        || (ids.length && !review.adviceId)) reject()
    }
  }
}

// The old tab renders progress even when its strict gate cannot establish eligibility.
// Describe only the stored review. Never promote a draft or change the persisted receipt.
function rollbackReceipt(review, operation, stored) {
  const report = parseJson(review.reportJson, null)
  const quality = parseJson(review.dataQualityJson, null)
  const marked = value => value && typeof value === 'object'
    && ['reviewKernel', 'explanation', 'currentAdviceEvidenceHash'].some(key => Object.hasOwn(value, key))
  if (![report, quality, stored].some(marked)) {
    try {
      requireLegacyReview({ ...review, operation }, report, 'read')
      return operation
    } catch (error) {
      if (error?.code !== 'CURRENT_ADVICE_REVIEW_READ_ONLY') throw error
    }
  }
  const recorded = row => {
    const marker = row?.reviewKernel, explanation = row?.explanation, gate = row?.llmGate
    return row?.status === 'completed' && marker?.schemaVersion === 'fams.review-business-kernel.v1'
      && marker.version === 1 && marker.modelInRuntime === false && marker.statusSource === 'deterministic_business_facts'
      && explanation?.schemaVersion === 'fams.review-explanation.v1' && explanation.status === 'not_requested'
      && explanation.attempted === false && explanation.attemptCount === 0 && explanation.provider === null
      && explanation.model === null && explanation.requestedAt === null && explanation.failureCode === null
      && gate?.required === false && gate.passed === false && gate.status === 'not_requested'
      && gate.source === null && gate.attemptCount === 0 && gate.failureCode === null
  }
  const saved = operation.status === 'completed' && review.status === 'completed'
    && typeof stored.currentAdviceEvidenceHash === 'string' && /^[a-f0-9]{64}$/.test(stored.currentAdviceEvidenceHash)
    && recorded(report) && recorded(quality) && report.llmSynthesis === null
    && report.oneClickWorkflow?.currentAdvice != null
  const outcome = operation.status === review.status
    ? ({ failed: '原复盘失败。', cancelled: '原复盘已取消。' })[review.status] : null
  const progressMessage = saved
    ? '复盘已记录，未请求解释，未交易。请查看原复盘，不要重新提交。'
    : (typeof outcome === 'string' ? outcome : '') + '回退期间仅可查看原复盘。请核实原记录，不要重新提交。'
  return { ...operation, progressMessage, rollbackQueryOnly: !saved }
}

export function patchRollbackReview(bytes) {
  assert.deepEqual(pin(bytes), beforeReview, 'unexpected R review service or already patched')
  let js = bytes.toString('utf8')
  const name = 'class AlipayOneClickReviewService {'
  assert.equal(js.split(name).length, 2)
  const functions = [requireLegacyReview, rollbackReceipt].map(fn => fn.toString().replaceAll('\r\n', '\n'))
  js = js.replace(name, () => functions.join('\n') + '\n' + name)
  const guard = 'if (stored.currentAdviceRequestHash !== requestHash || !receipt.dailyReviewRun)'
  assert.equal(js.split(guard).length, 2)
  js = js.replace(guard, 'if (!stored || !receipt.id || stored.currentAdviceRequestHash !== requestHash || !receipt.dailyReviewRun)')
  const readback = 'return { review: receipt.dailyReviewRun, operation: receipt };'
  assert.equal(js.split(readback).length, 2)
  js = js.replace(readback, `const original = receipt.dailyReviewRun;
            if (!original.id || original.operationId !== receipt.id || original.userId !== userId
                || original.sessionType !== sessionType || original.triggerSource !== triggerSource)
                throw reviewError('daily_review_idempotency_key_conflict', 409);
            return { review: original, operation: rollbackReceipt(original, receipt, stored) };`)
  const rebind = '            await this.ensureAdviceActions(review, report);'
  assert.equal(js.split(rebind).length, 2)
  js = js.replace(rebind, '            // R only reads completed drafts. Never rewrite existing actions.')
  const marker = 'const report = parseJson(review.reportJson, {});'
  for (const method of ['retryLlm', 'decideDraft']) {
    const signature = 'async ' + method + '(input) {'
    const start = js.indexOf(signature)
    const pos = js.indexOf(marker, start)
    const end = js.indexOf('\n    }\n', start)
    assert(start > 0 && js.lastIndexOf(signature) === start && pos > start && pos < end, method)
    const insert = pos + marker.length
    const mode = method === 'retryLlm' ? 'retry' : 'decide'
    js = js.slice(0, insert) + "\n        requireLegacyReview(review, report, '" + mode + "');" + js.slice(insert)
  }
  const service = Buffer.from(js)
  assert.deepEqual(pin(service), afterReview, 'unexpected generated R review service')
  return service
}

// A failed/corrupt B+ receipt is not a legacy run result. The original tab
// drops its key on a terminal result. Give it a read-only conflict with both
// original IDs and explicit stored states, not a fabricated pending run.
export function patchRollbackRoute(bytes) {
  assert.deepEqual(pin(bytes), beforeRoute, 'unexpected R review route or already patched')
  const marker = '        if (!result.started)\n            reply.code(409);\n        else if (result.review.status === \'running\')'
  const parts = bytes.toString('utf8').split(marker)
  assert.equal(parts.length, 3)
  const route = Buffer.from(parts.join(`        if (result.reused && result.operation?.rollbackQueryOnly === true) {
            reply.code(409);
            return {
                code: 'CURRENT_ADVICE_REVIEW_READ_ONLY', started: true, reused: true,
                review: { id: result.review.id, operationId: result.review.operationId },
                operation: { id: result.operation.id, progressMessage: result.operation.progressMessage },
                recorded: { reviewStatus: result.review.status, operationStatus: result.operation.status },
            };
        }
` + marker))
  assert.deepEqual(pin(route), afterRoute, 'unexpected generated R review route')
  return route
}
