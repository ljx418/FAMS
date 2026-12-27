import assert from 'node:assert/strict'
import { test } from 'node:test'
import { netReceiptSourceFromCandidates, parseNetReceiptSource, verifyHistoricalAnalysis } from './alipayTransitionSource.ts'

// In-memory vectors for the pure parsing and the historical check only.
// No ledger, no service, no run log; nothing here is a real run.
const sha = 'a'.repeat(64)
const other = 'b'.repeat(64)
const expected = { ledgerId: 'l-1', ledgerSha256: sha }
const key = index => sha + ':' + index + ':trade'
const row = (index, day) => ({ sourceImportKey: key(index), day })
const source = (...rows) => ({ ledgerId: 'l-1', ledgerSha256: sha, rows })
const good = source(row(3, '2026-03-05'), row(1, '2026-03-04'))

function rejected(fn, code) {
  let error = null
  try { fn() } catch (e) { error = e }
  assert.ok(error, 'expected rejection ' + code)
  assert.equal(error.message, code)
}

test('a verified source parses into canonical receipts and a keyed map', () => {
  const out = parseNetReceiptSource(good, expected)
  assert.deepEqual(Object.keys(out).sort(), ['netReceipts', 'receipts'])
  assert.deepEqual(out.receipts, [{ index: 1, day: '2026-03-04' }, { index: 3, day: '2026-03-05' }])
  assert.equal(out.netReceipts.size, 2)
  assert.equal(out.netReceipts.get(key(1)), '2026-03-04')
  assert.equal(out.netReceipts.get(key(3)), '2026-03-05')
  for (const field of ['unchanged', 'executionEligible', 'orderCreateAllowed', 'authorization']) {
    assert.equal(field in out, false)
    assert.equal(field in out.receipts[0], false)
  }
  const built = netReceiptSourceFromCandidates('l-1', sha, [{ index: 3, day: '2026-03-05' }, { index: 1, day: '2026-03-04' }])
  assert.deepEqual(built.source, { ledgerId: 'l-1', ledgerSha256: sha, rows: [row(1, '2026-03-04'), row(3, '2026-03-05')] })
  assert.deepEqual(parseNetReceiptSource(built.source, expected).receipts, built.receipts)
})

test('identity, digest, index, day and count limits are enforced', () => {
  rejected(() => parseNetReceiptSource({ ...good, ledgerId: 'l-2' }, expected), 'ALIPAY_NET_RECEIPT_SOURCE_LEDGER_CHANGED')
  rejected(() => parseNetReceiptSource({ ...good, ledgerSha256: other }, expected), 'ALIPAY_NET_RECEIPT_SOURCE_LEDGER_CHANGED')
  rejected(() => parseNetReceiptSource(good, { ledgerId: '', ledgerSha256: sha }), 'ALIPAY_NET_RECEIPT_ID_INVALID')
  rejected(() => parseNetReceiptSource(good, { ledgerId: 'l-1', ledgerSha256: 'A'.repeat(64) }), 'ALIPAY_NET_RECEIPT_DIGEST_INVALID')
  rejected(() => parseNetReceiptSource({ ...good, ledgerId: 7 }, expected), 'ALIPAY_NET_RECEIPT_ID_INVALID')
  rejected(() => parseNetReceiptSource({ ...good, ledgerSha256: 'zz' }, expected), 'ALIPAY_NET_RECEIPT_DIGEST_INVALID')
  rejected(() => parseNetReceiptSource(source({ sourceImportKey: other + ':1:trade', day: '2026-03-04' }), expected),
    'ALIPAY_NET_RECEIPT_SOURCE_KEY_INVALID')
  rejected(() => parseNetReceiptSource(source({ sourceImportKey: sha + ':01:trade', day: '2026-03-04' }), expected),
    'ALIPAY_NET_RECEIPT_SOURCE_KEY_INVALID')
  rejected(() => parseNetReceiptSource(source({ sourceImportKey: sha + ':1:buy', day: '2026-03-04' }), expected),
    'ALIPAY_NET_RECEIPT_SOURCE_KEY_INVALID')
  rejected(() => parseNetReceiptSource(source(row(1, '2026-03-04'), row(1, '2026-03-05')), expected),
    'ALIPAY_NET_RECEIPT_DUPLICATE')
  for (const day of ['2026-02-31', '2026-3-04', '20260304', '2026-03-04T00:00:00Z', ' 2026-03-04', '']) {
    rejected(() => parseNetReceiptSource(source(row(1, day)), expected), 'ALIPAY_NET_RECEIPT_DAY_INVALID')
  }
  const many = []
  for (let index = 0; index < 33; index += 1) many.push({ index, day: '2026-03-04' })
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, many), 'ALIPAY_NET_RECEIPT_SOURCE_INVALID')
  rejected(() => parseNetReceiptSource({ ...good, rows: many.map(r => row(r.index, r.day)) }, expected),
    'ALIPAY_NET_RECEIPT_SOURCE_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, [{ index: -1, day: '2026-03-04' }]), 'ALIPAY_NET_RECEIPT_INDEX_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, [{ index: 1.5, day: '2026-03-04' }]), 'ALIPAY_NET_RECEIPT_INDEX_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, [{ index: '1', day: '2026-03-04' }]), 'ALIPAY_NET_RECEIPT_INDEX_INVALID')
  rejected(() => netReceiptSourceFromCandidates('', sha, []), 'ALIPAY_NET_RECEIPT_ID_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, [{ index: 1, day: '2026-03-04', note: 'x' }]),
    'ALIPAY_NET_RECEIPT_CANDIDATE_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, 'rows'), 'ALIPAY_NET_RECEIPT_SOURCE_INVALID')
  rejected(() => netReceiptSourceFromCandidates('l-1', sha, [{ index: 1, day: '2026-03-04' }, { index: 1, day: '2026-03-05' }]),
    'ALIPAY_NET_RECEIPT_DUPLICATE')
})

test('an absent or malformed source is refused without inventing a receipt', () => {
  for (const value of [undefined, null, 'source', 7, [], {}, { ledgerId: 'l-1', ledgerSha256: sha },
    { ledgerId: 'l-1', ledgerSha256: sha, rows: [], extra: true }]) {
    rejected(() => parseNetReceiptSource(value, expected), 'ALIPAY_NET_RECEIPT_SOURCE_REQUIRED')
  }
  rejected(() => parseNetReceiptSource(source(row(1, '2026-03-04'), 'x'), expected),
    'ALIPAY_NET_RECEIPT_SOURCE_ROW_INVALID')
  rejected(() => parseNetReceiptSource(source({ sourceImportKey: key(1), day: '2026-03-04', note: 'x' }), expected),
    'ALIPAY_NET_RECEIPT_SOURCE_ROW_INVALID')
})

const report = {
  schemaVersion: 'fams.alipay-transition-analysis.v1', reviewId: 'review-1', status: 'completed',
  executionEligible: false, orderCreateAllowed: false, priorPlanRole: 'history_only',
  evidence: { source: 'existing_alipay_transition_v1', status: 'existing_evidence_checked',
    stageId: 'S1_CONSERVATIVE_REBUILD', executionEligible: false, orderCreateAllowed: false, ledgerDigest: sha },
  allocation: { plan: {
    implementationTarget: { stageId: 'S1_CONSERVATIVE_REBUILD' },
    priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'frozen', multiplier: 0 } },
  } },
  assets: [], manualOrderDrafts: { actionableOrders: [] },
}
const history = {
  id: 'op-1', userId: 'default', type: 'alipay_transition_analysis', status: 'completed',
  inputJson: JSON.stringify({ portfolioId: 'p-1', ledgerId: 'l-1' }),
  resultJson: JSON.stringify({ reviewId: 'review-1', analysisOnly: true, executionEligible: false }),
  dailyReviewRun: { id: 'review-1', operationId: 'op-1', userId: 'default',
    sessionType: 'alipay_transition_analysis', status: 'completed', reportJson: JSON.stringify(report) },
}
const historyExpected = { operationId: 'op-1', userId: 'default', type: 'alipay_transition_analysis' }
const mutated = mutate => { const copy = structuredClone(history); mutate(copy); return copy }
const withReport = mutate => {
  const copy = structuredClone(history)
  const parsed = JSON.parse(copy.dailyReviewRun.reportJson)
  mutate(parsed)
  copy.dailyReviewRun.reportJson = JSON.stringify(parsed)
  return copy
}

test('a completed historical analysis passes only when operation, review, report and evidence agree', () => {
  assert.deepEqual(verifyHistoricalAnalysis(history, historyExpected),
    { portfolioId: 'p-1', ledgerId: 'l-1', ledgerDigest: sha })
  const laterStage = withReport(r => {
    r.evidence.stageId = 'S9_LATER_STAGE'
    r.allocation.plan.implementationTarget.stageId = 'S9_LATER_STAGE'
  })
  assert.deepEqual(verifyHistoricalAnalysis(laterStage, historyExpected),
    { portfolioId: 'p-1', ledgerId: 'l-1', ledgerDigest: sha })
})

test('history negatives refuse a foreign, unfinished or rewired record', () => {
  rejected(() => verifyHistoricalAnalysis(history, { operationId: '', userId: 'default', type: 'alipay_transition_analysis' }),
    'ALIPAY_HISTORY_SCOPE_INVALID')
  rejected(() => verifyHistoricalAnalysis(history, { operationId: 'op-1', userId: '', type: 'alipay_transition_analysis' }),
    'ALIPAY_HISTORY_SCOPE_INVALID')
  rejected(() => verifyHistoricalAnalysis(undefined, historyExpected), 'ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.id = 'op-2' }), historyExpected),
    'ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.userId = 'other' }), historyExpected),
    'ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.type = 'alipay_current_advice_refresh' }), historyExpected),
    'ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.status = 'running' }), historyExpected),
    'ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.dailyReviewRun = null }), historyExpected),
    'ALIPAY_HISTORY_REVIEW_MISSING')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.dailyReviewRun.operationId = 'op-9' }), historyExpected),
    'ALIPAY_HISTORY_REVIEW_MISMATCH')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.dailyReviewRun.status = 'failed' }), historyExpected),
    'ALIPAY_HISTORY_REVIEW_MISMATCH')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.dailyReviewRun.sessionType = 'other' }), historyExpected),
    'ALIPAY_HISTORY_REVIEW_MISMATCH')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.inputJson = 'not json' }), historyExpected),
    'ALIPAY_HISTORY_INPUT_INVALID')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.inputJson = JSON.stringify({ portfolioId: 'p-1' }) }), historyExpected),
    'ALIPAY_HISTORY_INPUT_INVALID')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.inputJson = JSON.stringify({ portfolioId: 'p-1', ledgerId: 'l-1', extra: 1 }) }), historyExpected),
    'ALIPAY_HISTORY_INPUT_INVALID')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.resultJson = JSON.stringify({ reviewId: 'review-2', analysisOnly: true, executionEligible: false }) }), historyExpected),
    'ALIPAY_HISTORY_RESULT_INVALID')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.resultJson = JSON.stringify({ reviewId: 'review-1', analysisOnly: false, executionEligible: false }) }), historyExpected),
    'ALIPAY_HISTORY_RESULT_INVALID')
  rejected(() => verifyHistoricalAnalysis(mutated(o => { o.resultJson = JSON.stringify({ reviewId: 'review-1', analysisOnly: true, executionEligible: true }) }), historyExpected),
    'ALIPAY_HISTORY_RESULT_INVALID')
})

test('the stored report and evidence contract is enforced field by field', () => {
  for (const mutate of [
    r => { r.reviewId = 'review-2' },
    r => { delete r.reviewId },
    r => { r.schemaVersion = 'other' },
    r => { r.status = 'running' },
    r => { r.executionEligible = true },
    r => { r.orderCreateAllowed = true },
    r => { r.priorPlanRole = 'active' },
    r => { r.assets = [{ symbol: 'x' }] },
    r => { r.manualOrderDrafts.actionableOrders = [{}] },
    r => { r.evidence.source = 'existing_alipay_ledger_v1' },
    r => { delete r.evidence.source },
    r => { r.evidence.status = 'other' },
    r => { r.evidence.executionEligible = true },
    r => { r.evidence.orderCreateAllowed = true },
    r => { r.evidence.stageId = 'S9_LATER_STAGE' },
    r => { delete r.evidence.stageId },
    r => { r.evidence.ledgerDigest = 'zz' },
    r => { r.evidence = null },
    r => { r.allocation.plan.implementationTarget.stageId = 'S9_LATER_STAGE' },
    r => { delete r.allocation.plan.implementationTarget },
    r => { r.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier = 1 },
    r => { r.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.state = 'open' },
    r => { delete r.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate },
    r => { delete r.allocation },
  ]) {
    rejected(() => verifyHistoricalAnalysis(withReport(mutate), historyExpected), 'ALIPAY_HISTORY_REPORT_INVALID')
  }
})
