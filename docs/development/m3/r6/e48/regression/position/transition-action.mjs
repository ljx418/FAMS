// Extend the archived 658 case rather than replacing its business checks or its negative cases.
import assert from 'node:assert/strict'
import { sha } from '../../integration/plan.mjs'

export function transitionActionTest(original) {
  assert.equal(sha(original), 'cc6dee47bc9b86fcd6bfe6a0c064b281ec02f58aafc9d0f5a3f19d692e7954ac')
  const first = '  const response = await post(body)'
  const repeat = '  const replay = await post(body)'
  assert.equal(original.split(first).length, 2)
  assert.equal(original.split(repeat).length, 2)
  return original.replace(first, `  const action = (suffix: string, payload: unknown, key?: string, remoteAddress = '127.0.0.1') =>
    app.inject({ method: 'POST', remoteAddress,
      url: '/api/v1/positions/allocation-plan/default/review' + suffix, payload,
      headers: key ? { 'if-match': JSON.stringify(key) } : {} })
  const receipts = { ledgerId, ledgerSha256: ledgerSha, receipts: body.receipts }
  assert.equal((await action('/prepare', receipts, undefined, '192.0.2.1')).statusCode, 403)
  assert.equal((await action('/prepare', { ...receipts, unchanged: true })).statusCode, 400)
  assert.equal((await action('/prepare', { ...receipts, userId: 'other' })).statusCode, 403)
  assert.notEqual((await action('/prepare', { ...receipts, ledgerSha256: sha('another') })).statusCode, 200)
  const preview = await action('/prepare', receipts)
  assert.equal(preview.statusCode, 200, preview.body)
  assert.equal(preview.headers['cache-control'], 'private, no-store')
  const { request, locator, stage, frozen, executionEligible, asOf, accountTotal: total } = preview.json()
  assert.deepEqual(request, { ...receipts, portfolioId, portfolioSha256: portfolioSha })
  assert.equal(asOf, capturedAt.toISOString())
  assert.equal(total, accountTotal)
  assert.equal(stage, 'S1_CONSERVATIVE_REBUILD')
  assert.equal(frozen, true)
  assert.equal(executionEligible, false)
  assert.match(locator.key, /^[a-f0-9]{64}$/)
  assert.match(locator.scope, /^[a-f0-9]{64}$/)
  assert.deepEqual((await action('/lookup', locator)).json(), { state: 'unresolved' })
  const drift = await action('', body, sha('different-scope'))
  assert.equal(drift.statusCode, 409, drift.body)
  assert.match(drift.body, /ALIPAY_ANALYSIS_INPUT_CHANGED/)
  assert.notEqual((await action('', request, locator.key)).statusCode, 200)
  assert.deepEqual(await effects(), before)
  const response = await action('', { ...request, unchanged: true, analysisOnly: true }, locator.key)`)
    .replace(repeat, `  // Response body may never reach the browser. Only the exact locator may resolve it.
  const located = await action('/lookup', locator)
  assert.equal(located.statusCode, 200, located.body)
  assert.equal(located.headers['cache-control'], 'private, no-store')
  assert.deepEqual(located.json(), { state: 'completed', operationId: created.operationId, reviewId: created.reviewId })
  assert.equal((await action('/lookup', { ...locator, scope: sha('wrong') })).statusCode, 409)
  assert.equal((await action('/lookup', { ...locator, userId: 'other' })).statusCode, 403)
  assert.equal((await action('/lookup', { ...locator, newId: created.reviewId })).statusCode, 400)
  const changed = JSON.stringify({ ...report, evidence: { ...evidence, accountTotal: total + 1 } })
  await prisma.dailyReviewRun.update({ where: { id: created.reviewId }, data: { reportJson: changed } })
  try {
    assert.equal((await action('/lookup', locator)).statusCode, 409)
  } finally {
    await prisma.dailyReviewRun.update({ where: { id: created.reviewId }, data: { reportJson: run.reportJson } })
  }
  const fromHistory = { reuseFromOperationId: created.operationId, receipts: body.receipts }
  const old = await action('/prepare', fromHistory)
  assert.equal(old.statusCode, 200, old.body)
  assert.deepEqual(old.json().locator, locator)
  assert.deepEqual(old.json().request, { ...fromHistory, portfolioId, portfolioSha256: portfolioSha })
  const known = await action('', { ...old.json().request, unchanged: true, analysisOnly: true }, locator.key)
  assert.equal(known.statusCode, 200, known.body)
  assert.deepEqual(known.json(), { ...created, reused: true })
  assert.deepEqual(await effects(), after)
  t.diagnostic('TRANSITION_BOUND: prepare, no-effect, original-key, lookup, history-reuse, no-replay')

` + repeat)
}
