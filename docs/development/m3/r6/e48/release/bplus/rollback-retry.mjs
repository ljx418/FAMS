// Source-level boundary probe, never a release builder or a live retry.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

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

// Proposed guard is in memory only. No second distributable rollback patch.
const before = 'const operationInput = parseJson(review.operation?.inputJson, {});'
assert.equal(legacy.split(before).length, 2)
assert.match(c, /currentAdviceEvidenceHash: hash\(advice\)/)
assert.doesNotMatch(r, /currentAdviceEvidenceHash/)
// Missing markers are not themselves proof of an eligible old failure.
const guarded = legacy.replace(before, `const operationInput = parseJson(review.operation?.inputJson, null);
        const quality = parseJson(review.dataQualityJson, null);
        const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
        const oldFailure = v => v?.llmGate?.required === true && v.llmGate.passed === false;
        if (!record(operationInput) || !record(quality) || review.operation.userId !== review.userId
            || review.operation.type !== 'daily_portfolio_review'
            || Object.hasOwn(report, 'reviewKernel') || Object.hasOwn(quality, 'reviewKernel')
            || Object.hasOwn(operationInput, 'currentAdviceEvidenceHash')
            || (report.oneClickWorkflow.currentAdvice && typeof operationInput.currentAdviceIdentity !== 'string')
            || (review.status === 'failed' && typeof operationInput.currentAdviceIdentity === 'string'
                && !(oldFailure(report) && oldFailure(quality))))
            throw reviewError('CURRENT_ADVICE_REVIEW_READ_ONLY', 409);`)

async function check(source, { report, quality = {}, userId = 'owner', status = 'failed',
  input = {}, type = 'daily_portfolio_review', operationUser = 'owner' }, expected, calls) {
  let reads = 0
  let readiness = 0
  const review = { id: 'r', userId: 'owner', status, reportJson: JSON.stringify(report),
    dataQualityJson: JSON.stringify(quality), operation: { type, userId: operationUser,
      inputJson: JSON.stringify({ currentAdviceIdentity: 'fixture', ...input }) } }
  const instance = runInNewContext([parser, errors, source === current ? source : 'class Service { ' + source + ' }',
    'new Service()'].join('\n'), {
    readReviewKernelState: api.readReviewKernelState,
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
const old = { oneClickWorkflow: { currentAdvice: {} }, llmGate: { required: true, passed: false } }
const oldClaim = { report: old, quality: { llmGate: old.llmGate } }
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
  ['old-failure', oldClaim, unsupported, prior, prior],
  ['old-complete', { report: old, status: 'completed' }, 'read-only', 'read-only', 'read-only'],
  ['different-owner', { report: failed.report, userId: 'other' },
    '404:review_not_found', 'One-click review not found', 'One-click review not found'],
]) {
  await check(current, sample, cResult, 0)
  await check(legacy, sample, rResult, Number(rResult === prior))
  await check(guarded, sample, gResult, Number(gResult === prior))
  console.log('SOURCE_ONLY', name, 'C', cResult, 'R', rResult, 'proposal', gResult)
}
