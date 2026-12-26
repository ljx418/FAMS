// Source-level boundary probe, never a release builder or a live retry.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { patchRollbackReview } from './rollback-review.mjs'

function pinned(file, sha) {
  const bytes = readFileSync(file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, String(file))
  return bytes.toString()
}
const root = process.argv[2]
const r = pinned(0, '84e349e8fe2f72f21dcc7fd2a6882814e06105bafa0fa3088eba706441ca7855')
const c = pinned(join(root, 'alipayOneClickReviewService.ts'), '9d0f431c63735b848a9aa512877596c2951b8b055b5e8ef2b25725ffa32633fd')
const kernel = pinned(join(root, 'reviewKernel.ts'), '68071db670b0568c7a6b0c6c3092728647b90f78d32cde00dc99aab50f54fe47')
const api = runInNewContext(stripTypeScriptTypes(kernel).replace(/^export /gm, '') +
  '\n;({buildBusinessFailureReport, buildReviewKernelMarker, buildExplanationRecord, readReviewKernelState})')
const failed = api.buildBusinessFailureReport({
  runningReport: { oneClickWorkflow: {}, reviewKernel: api.buildReviewKernelMarker(),
    explanation: api.buildExplanationRecord() },
  code: 'fixture', blockers: ['fixture'], completedAt: '2026-12-26T00:00:00Z', dataQuality: {},
})
assert.equal(api.readReviewKernelState(failed.report).kind, 'v1')

// Extract only the original methods; module initialization, database and provider are absent.
function method(source) {
  const from = source.indexOf('async retryLlm(')
  const to = source.indexOf('async decideDraft(', from)
  assert.ok(from > 0 && to > from)
  return source.slice(from, to)
}
const parser = r.match(/const parseJson = [^]+?\n};/)[0]
const errors = r.match(/export (class CurrentAdviceReviewError[^]+?\n})/)[1] + '\n' +
  r.match(/const reviewError = .*;/)[0]
const legacy = method(r)
const current = stripTypeScriptTypes('class Service { ' + method(c) + ' }')

const patched = patchRollbackReview(Buffer.from(r))
assert.throws(() => patchRollbackReview(patched), /unexpected R review service/)
const changed = Buffer.from(r)
changed[changed.length - 1] ^= 1
assert.throws(() => patchRollbackReview(changed), /unexpected R review service/)
const built = patched.toString()
const guard = built.slice(built.indexOf('function requireLegacyReview('), built.indexOf('class AlipayOneClickReviewService'))
const guarded = method(built)
assert.match(c, /currentAdviceEvidenceHash: hash\(advice\)/)
assert.doesNotMatch(r, /currentAdviceEvidenceHash/)

// Exercise both outcomes of the original writer with no drafts or database access.
const writer = runInNewContext(r.slice(r.indexOf('async function makeReviewReport('),
  r.indexOf('async function assertCurrentReview(')) + ';makeReviewReport')
const currentAdvice = { status: 'no_action' }
const context = { currentAdvice, allocation: { plan: { accountTotal: 1 } }, tradeDrafts: [] }
const saved = async success => writer(null, 'owner', context, success
  ? { status: 'available', source: 'llm' } : { status: 'error', source: null }, {}, new Date(0))
const oldFailed = await saved(false), oldCompleted = await saved(true)
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const oldInput = {
  sessionType: 'manual', triggerSource: 'user', currentAdviceIdentity: 'a'.repeat(64),
  currentAdviceRequestHash: hash(['owner', 'manual', 'user', false]), requireLlmSuccess: true,
  oneClickContext: { currentAdvice },
}

async function check(source, { report, quality = {}, userId = 'owner', status = 'failed',
  input = {}, type = 'daily_portfolio_review', operationUser = 'owner' }, expected, calls) {
  let reads = 0
  let readiness = 0
  const review = { id: 'r', userId: 'owner', sessionType: 'manual', triggerSource: 'user',
    status, reportJson: JSON.stringify(report), operationId: 'op',
    dataQualityJson: JSON.stringify(quality), operation: { id: 'op', status, type, userId: operationUser,
      inputJson: JSON.stringify({ ...oldInput, ...input }) } }
  const instance = runInNewContext([parser, errors, source === guarded ? guard : '',
    source === current ? source : 'class Service { ' + source + ' }', 'new Service()'].join('\n'), {
    hash, readReviewKernelState: api.readReviewKernelState,
    assertTaskExecutionAllowed() {},
    prisma: { dailyReviewRun: { async findUnique({ where }) {
      assert.equal(where.id, 'r')
      reads++
      return review
    } } },
    getDailyReviewLlmReadiness() { readiness++; return { enabled: false } },
    dailyReviewService: { getReview(id, who) {
      assert.equal(id, 'r')
      assert.equal(who, 'owner')
      return 'read-only'
    } },
  })
  const value = await instance.retryLlm({ reviewId: 'r', userId }).catch(e =>
    e.statusCode ? e.statusCode + ':' + e.message : e.message)
  assert.equal(value, expected)
  assert.equal(reads, 1)
  assert.equal(readiness, calls)
}

const refused = '409:CURRENT_ADVICE_REVIEW_READ_ONLY'
const prior = '422:CURRENT_ADVICE_LLM_UNAVAILABLE'
const invalid = '409:CURRENT_ADVICE_REVIEW_KERNEL_INVALID'
const noRetry = '422:EXPLANATION_RETRY_NOT_ENABLED'
const old = oldFailed.report
const oldClaim = { report: old, quality: oldFailed.dataQuality }
const unsupported = '409:LEGACY_REVIEW_RETRY_NOT_SUPPORTED'
for (const [name, sample, cResult, rResult, gResult] of [
  ['failed-v1', { report: failed.report, quality: failed.dataQuality }, noRetry, prior, refused],
  ['unknown-marker', { report: { ...old, reviewKernel: { version: 2 } } }, invalid, prior, refused],
  ['invalid-marker', { report: { ...old, reviewKernel: null } }, invalid, prior, refused],
  ['quality-only', { report: old, quality: failed.dataQuality }, '409:LEGACY_REVIEW_RETRY_NOT_SUPPORTED', prior, refused],
  ['input-only', { ...oldClaim, input: { currentAdviceEvidenceHash: 'c'.repeat(64) } }, unsupported, prior, refused],
  ['input-malformed', { ...oldClaim, input: { currentAdviceEvidenceHash: null } }, unsupported, prior, refused],
  ['missing-gate', { ...oldClaim, report: { oneClickWorkflow: {} } }, unsupported, prior, refused],
  ['missing-quality', { report: old }, unsupported, prior, refused],
  ['quality-unreadable', { report: old, quality: null }, unsupported, prior, refused],
  ['operation-owner', { ...oldClaim, operationUser: 'other' }, unsupported, prior, refused],
  ['operation-type', { ...oldClaim, type: 'other' }, unsupported, prior, refused],
  ['request-hash', { ...oldClaim, input: { currentAdviceRequestHash: hash(['owner', 'open', 'user', false]) } }, unsupported, prior, refused],
  ['empty-identity', { ...oldClaim, input: { currentAdviceIdentity: '' } }, unsupported, prior, refused],
  ['bad-quality-status', { ...oldClaim, quality: { ...oldClaim.quality, status: 'completed' } }, unsupported, prior, refused],
  ['gate-conflict', { ...oldClaim, quality: { ...oldClaim.quality, llmGate: { ...old.llmGate, failureCode: 'different' } } }, unsupported, prior, refused],
  ['old-failure', oldClaim, unsupported, prior, prior],
  ['old-complete', { report: oldCompleted.report, quality: oldCompleted.dataQuality, status: 'completed' }, 'read-only', 'read-only', 'read-only'],
  ['different-owner', { report: failed.report, userId: 'other' },
    '404:review_not_found', 'One-click review not found', 'One-click review not found'],
]) {
  await check(current, sample, cResult, 0)
  await check(legacy, sample, rResult, Number(rResult === prior))
  await check(guarded, sample, gResult, Number(gResult === prior))
  console.log('SOURCE_ONLY', name, 'C', cResult, 'original-R', rResult, 'patched-R', gResult)
}
