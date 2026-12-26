// Run the patched R module, with just a stored row and no database, models or server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { createContext, runInContext, SourceTextModule, SyntheticModule } from 'node:vm'
import { read, pin } from '../../integration/plan.mjs'
import { EventEmitter } from 'node:events'
import { patchRollbackReview, reviewPath, patchRollbackRoute, routePath } from './rollback-review.mjs'

const [, , work, cRoot] = process.argv
const base = work + '/d47/final/check13/rollback/N/backend/dist/'
const ctx = createContext({ createHash, AbortController })
const evaluate = code => runInContext(code.replace(/^export /gm, ''), ctx, { timeout: 500 })
const contracts = read(base + 'platform/account-context/contracts.js',
  '5abbc7d0362f3184ab9afba34eedbe4f02b31d22ad0e55c3a9ea4f657e8fa6fc').toString()
const hash = evaluate(contracts.match(/const nonJsonUnicode = .+;/)[0] + '\n' +
  contracts.slice(contracts.indexOf('function compareKeys'), contracts.indexOf('export function parseStrictJson')) + ';hash')
const projection = evaluate(read(base + 'services/allocation/portfolioPublicProjection.js',
  '84a851cda4e8a992c49154369ec34815b3e4ddd362993d8a0ca6d41e87580540').toString() + '\n;projectReviewStorageForPublic')
assert.equal(typeof projection, 'function')
assert.equal(typeof hash, 'function')
const kernel = read(cRoot + '/reviewKernel.ts', '68071db670b0568c7a6b0c6c3092728647b90f78d32cde00dc99aab50f54fe47')
const makeReport = evaluate(stripTypeScriptTypes(kernel.toString()) + ';buildAlipayReviewReport')
const ui = read(work + '/d47/final/ui6/Nbaseline/dist/assets/DailyReviews--XKmppcv.js',
  '0dc88581457877195e63748d5aa851e9c0ad1375e0f819d96f3e4013a4cff6b1').toString()
const { Sa: decode, zr: decodeError, qr, Br } = runInContext(
  ui.slice(ui.indexOf('const L=s=>s&&typeof s=="object"'), ui.indexOf('const be=(s,a,l)=>s===a'))
  + ui.slice(ui.indexOf('function Fe(s,a,l){'), ui.indexOf('function rt(s)'))
  + ';({Sa,zr,qr,Br})', createContext())
const svc = patchRollbackReview(readFileSync(base + reviewPath.slice('backend/dist/'.length)))
const source = svc.toString()
const pending = read(work + '/d47/release-tools/increment/payload/assembled-R/normalServer.js',
  '7e6fa3a2fc613686615053e6c5b231d35187bd84f14c98107a96f945470658fc').toString()
assert.match(pending, /dailyReviewRun\.findFirst\(\{ where: \{ status: pending \}[^]+?ROLLBACK_UNSETTLED_WORK[^]+?recoverInterruptedReviews\(/)

let receipt, queries = 0, decisions = 0, forbidden = 0
const stop = () => { forbidden++; throw Error('unexpected dependency or mutation') }
let legacyReads = 0
const available = {
  getDailyReviewLlmReadiness() { legacyReads++; return { enabled: false } },
  hash, projectReviewStorageForPublic: projection, assertTaskExecutionAllowed() {},
  dailyReviewService: { async getReview(id, userId) {
    assert.equal(id, 'review')
    assert.equal(userId, 'owner')
    return 'stored'
  } },
  prisma: {
    operation: { async findUnique({ where }) {
      assert.equal(where.type_idempotencyKey.type, 'daily_portfolio_review')
      assert.equal(where.type_idempotencyKey.idempotencyKey, 'key')
      queries++
      return receipt
    } },
    dailyReviewRun: { async findUnique({ where }) {
      assert.equal(where.id, receipt.dailyReviewRun.id)
      decisions++
      return { ...receipt.dailyReviewRun, operation: receipt }
    } },
    $transaction: stop,
  },
}
async function loadModule(source) {
  const mod = new SourceTextModule(source, { context: ctx })
  await mod.link(async specifier => {
    const line = source.split('\n').find(s => s.endsWith(" from '" + specifier + "';"))
    const names = line.match(/^import \{ (.+) \} from /)[1].split(', ')
    return new SyntheticModule(names, function () {
      for (const name of names) this.setExport(name, available[name] ?? stop)
    }, { context: ctx })
  })
  await mod.evaluate({ timeout: 500 })
  return mod.namespace
}
const mod = await loadModule(source)
const service = mod.alipayOneClickReviewService
Object.assign(available, mod)
const originalRoute = readFileSync(base + routePath.slice('backend/dist/'.length))
const route = patchRollbackRoute(originalRoute)
assert.throws(() => patchRollbackRoute(route), /unexpected R review route/)
const { dailyReviewRoutes } = await loadModule(route.toString())
const handlers = new Map()
await dailyReviewRoutes({ post: (path, handler) => handlers.set(path, handler), addHook() {}, get() {}, put() {} })
const request = { userId: 'owner', sessionType: 'manual', triggerSource: 'user',
  portfolioChangedSinceLastCapture: false, idempotencyKey: 'key' }
const current = makeReport({
  context: { currentAdvice: { status: 'no_action' }, allocation: { plan: { accountTotal: 1 } } },
  business: { status: 'completed', released: true, blockers: [], draftAvailability: 'no_action' },
  preflight: {}, completedAt: new Date(0).toISOString(), tradeDrafts: [],
})
const stored = { currentAdviceIdentity: 'a'.repeat(64), currentAdviceEvidenceHash: 'c'.repeat(64),
  currentAdviceRequestHash: hash(['owner', 'manual', 'user', false]), requireLlmSuccess: true,
  sessionType: 'manual', triggerSource: 'user', oneClickContext: { currentAdvice: {} } }
function sample(report = current.report, quality = current.dataQuality) {
  return { id: 'op', type: 'daily_portfolio_review', status: 'completed', userId: 'owner',
    inputJson: JSON.stringify(stored), progressMessage: 'original',
    dailyReviewRun: { id: 'review', userId: 'owner', sessionType: 'manual', triggerSource: 'user',
      status: 'completed', operationId: 'op', reportJson: JSON.stringify(report), dataQualityJson: JSON.stringify(quality) } }
}
receipt = sample()
const unchanged = JSON.stringify(receipt)
for (let i = 0; i < 2; i++) {
  const result = await service.start(request)
  assert.equal(result.reused, true)
  const decoded = decode(result)
  assert.deepEqual([decoded.state, decoded.reviewId, decoded.operationId], ['unknown', 'review', 'op'])
  assert.match(decoded.progress, /复盘已记录，未请求解释，未交易/)
  assert.equal(JSON.stringify(receipt), unchanged)
}
const conflict = { code: 'daily_review_idempotency_key_conflict', statusCode: 409 }
await assert.rejects(service.start({ ...request, portfolioChangedSinceLastCapture: true }), conflict)
for (const field of ['operationId', 'userId', 'sessionType', 'triggerSource']) {
  receipt = sample()
  receipt.dailyReviewRun[field] = 'other'
  await assert.rejects(service.start(request), conflict)
}
for (const report of [{ ...current.report, reviewKernel: null }, { ...current.report, status: 'failed' },
  { ...current.report, explanation: { ...current.report.explanation, attempted: true } }]) {
  receipt = sample(report)
  assert.match(decode(await service.start(request)).progress, /仅可查看原复盘/)
}
const originalInput = JSON.stringify({ ...stored, currentAdviceEvidenceHash: undefined })
const legacyWriter = evaluate(source.slice(source.indexOf('async function makeReviewReport('),
  source.indexOf('async function assertCurrentReview(')) + ';makeReviewReport')
for (const synthesis of [{ status: 'available', source: 'llm' }, { status: 'error', source: null, attemptCount: null }]) {
  const saved = await legacyWriter(null, 'owner', { currentAdvice: { status: 'no_action' },
    allocation: { plan: { accountTotal: 1 } }, tradeDrafts: [] }, synthesis, {}, new Date(0))
  receipt = sample(saved.report, saved.dataQuality)
  receipt.inputJson = originalInput
  receipt.status = receipt.dailyReviewRun.status = saved.status
  assert.equal((await service.start(request)).operation.progressMessage, 'original')
}
for (const field of ['id', 'inputJson']) {
  receipt = sample()
  receipt[field] = field === 'id' ? '' : 'null'
  await assert.rejects(service.start(request), conflict)
}
receipt = sample({ status: 'failed' }, { requestedRequireLlmSuccess: true })
receipt.inputJson = JSON.stringify({ ...stored, currentAdviceEvidenceHash: undefined })
assert.equal((await service.start(request)).operation.rollbackQueryOnly, true)
assert.equal(queries, 15)

const draft = { adviceActionId: 'action', currentState: 'manual_confirmation_required', fullAmount: 1 }
const claim = { ...current.report, oneClickWorkflow: { ...current.report.oneClickWorkflow, tradeDrafts: [draft] } }
const input = { reviewId: 'review', actionId: 'action', userId: 'owner', overrideAmount: 1 }
for (const variant of ['current', 'restricted', 'missing-identity', 'bad-input', 'bad-quality', 'malformed-marker',
  'wrong-operation', 'wrong-user', 'generic-unknown']) {
  receipt = sample(claim)
  const review = receipt.dailyReviewRun
  review.adviceId = 'advice'
  review.advice = { id: 'advice', userId: 'owner', actions: [{ id: 'action', transactions: [] }] }
  if (variant === 'restricted') {
    receipt.type = 'alipay_restricted_current_advice_review'
    receipt.inputJson = JSON.stringify({ adviceIdentity: 'identity' })
  }
  if (variant === 'missing-identity') receipt.inputJson = '{}'
  if (variant === 'bad-input') receipt.inputJson = '{'
  if (variant === 'bad-quality') review.dataQualityJson = '{'
  if (variant === 'malformed-marker') review.reportJson = JSON.stringify({ ...claim, reviewKernel: null })
  if (variant === 'wrong-operation') receipt.id = 'op-2'
  if (variant === 'wrong-user') receipt.userId = 'another'
  if (variant === 'generic-unknown') {
    receipt.inputJson = JSON.stringify({ requireLlmSuccess: true, oneClickContext: { tradeDrafts: [] } })
    review.reportJson = JSON.stringify({ oneClickWorkflow: { readyForHumanReview: true, tradeDrafts: [draft] } })
    review.dataQualityJson = '{}'
  }
  const prior = JSON.stringify(receipt)
  const denied = { code: 'CURRENT_ADVICE_REVIEW_READ_ONLY', statusCode: 409 }
  for (const decision of ['accepted', 'modified', 'rejected']) {
    await assert.rejects(service.decideDraft({ ...input, decision }), denied, variant)
  }
  await assert.rejects(service.retryLlm(input), denied, variant)
  assert.equal(JSON.stringify(receipt), prior)
}
assert.equal(decisions, 36)
assert.equal(forbidden, 0)
// Original tab keeps the exact same immutable body on a read-only conflict.
async function checkTab(run, state) {
  receipt = sample()
  const row = receipt.dailyReviewRun
  if (state === 'inconsistent') {
    row.reportJson = JSON.stringify({ ...current.report,
      llmGate: { required: true, passed: true, source: 'llm', status: 'available' } })
  } else if (state === 'unknown') {
    receipt.inputJson = originalInput
    receipt.status = row.status = 'failed'
    row.reportJson = JSON.stringify({ status: 'failed', oneClickWorkflow: {} })
    row.dataQualityJson = '{'
  } else if (state !== 'completed') {
    receipt.status = row.status = state
    row.reportJson = JSON.stringify({ ...current.report, status: state })
  }
  const prior = JSON.stringify(receipt)
  const keys = new Map()
  const body = qr(keys, request, () => 'key')
  const reply = { raw: new EventEmitter(), status: 200, code(code) { this.status = code; return this } }
  const response = await run({ body, raw: new EventEmitter() }, reply)
  assert.equal(reply.status, state === 'completed' ? 200 : 409)
  if (reply.status === 409) {
    assert.equal(response.code, 'CURRENT_ADVICE_REVIEW_READ_ONLY')
    assert.deepEqual([response.recorded.reviewStatus, response.recorded.operationStatus], [row.status, receipt.status])
  }
  const result = reply.status === 200 ? decode(response) : decodeError({ status: reply.status, payload: response })
  assert.deepEqual([result.state, result.reviewId, result.operationId], ['unknown', 'review', 'op'])
  assert.match(result.progress, /不要重新提交/)
  if (state === 'failed') assert.match(result.progress, /原复盘失败/)
  if (state === 'cancelled') assert.match(result.progress, /原复盘已取消/)
  Br(keys, body, result.state)
  assert.equal(qr(keys, request, stop), body)
  assert.equal(JSON.stringify(receipt), prior)
}
for (const path of ['/alipay-one-click/run', '/alipay-research-workflow/run']) {
  for (const state of ['completed', 'failed', 'cancelled', 'inconsistent', 'unknown']) await checkTab(handlers.get(path), state)
}
const passed = { required: true, passed: true, status: 'available', source: 'llm' }
for (const [kind, drafts] of [
  ['linked', [draft]], ['partial', [draft, {}]], ['duplicate', [draft, draft]],
  ['decided', [{ ...draft, humanDecision: { decision: 'rejected' } }]],
]) {
  receipt = sample({ llmGate: passed, oneClickWorkflow: { readyForHumanReview: true, tradeDrafts: drafts } },
    { status: 'completed', llmGate: passed })
  receipt.inputJson = JSON.stringify({ requireLlmSuccess: true, oneClickContext: { tradeDrafts: drafts } })
  receipt.dailyReviewRun.adviceId = 'existing'
  receipt.dailyReviewRun.advice = { id: 'existing', userId: 'owner', status: 'proposed' }
  if (kind === 'linked') assert.equal(await service.retryLlm(input), 'stored')
  else await assert.rejects(service.retryLlm(input), { code: 'CURRENT_ADVICE_REVIEW_READ_ONLY' }, kind)
}
for (const kind of ['unknown-gate', 'other-user', 'mismatched-id', 'unbound', 'proposed', 'cancelled', 'fallback']) {
  const gate = { required: true, passed: false, status: kind === 'unknown-gate' ? 'other' : 'fallback',
    source: 'deterministic', attemptCount: 0, failureCode: 'llm_not_configured_or_disabled' }
  receipt = sample({ llmGate: gate, oneClickWorkflow: {
    readyForHumanReview: false, tradeDrafts: [], relativeRotation: { benchmark: { freshnessLag: 0 } },
  } }, { status: 'failed', llmGate: gate })
  const review = receipt.dailyReviewRun
  receipt.status = review.status = 'failed'
  receipt.inputJson = JSON.stringify({ requireLlmSuccess: true, oneClickContext: { tradeDrafts: [] } })
  receipt.cancelRequested = kind === 'cancelled'
  review.adviceId = 'existing'
  if (kind !== 'unbound') review.advice = {
    userId: kind === 'other-user' ? 'other' : 'owner',
    id: kind === 'mismatched-id' ? 'other' : 'existing', status: kind === 'proposed' ? 'proposed' : 'blocked',
  }
  const prior = JSON.stringify(receipt)
  if (kind === 'fallback') await assert.rejects(service.retryLlm(input), /Strict LLM is unavailable/)
  else await assert.rejects(service.retryLlm(input), { code: 'CURRENT_ADVICE_REVIEW_READ_ONLY' }, kind)
  assert.equal(JSON.stringify(receipt), prior)
}
assert.equal(legacyReads, 1)
assert.equal(queries, 25)
assert.equal(decisions, 47)
assert.equal(forbidden, 0)
console.log(JSON.stringify({ sourceOnly: true, service: pin(svc), route: pin(route), queries,
  guardedCalls: decisions, legacyReads, forbidden }))
