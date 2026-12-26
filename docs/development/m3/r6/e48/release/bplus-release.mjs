// Independent checks of all three consumers of a stored report, not a business replay.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function sourceUrl(name) {
  const file = resolve(process.argv[2], name)
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8'))
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
}

function load(name) {
  return import(sourceUrl(name))
}

const k = await load('backend/src/services/review/reviewKernel.ts')
const v = await load('frontend/src/components/review/reviewContractView.ts')
const state = 'manual_confirmation_required'
const flow = { readyForHumanReview: true, draftAvailability: state, tradeDrafts: [{ currentState: state }] }
const base = { status: 'completed', oneClickWorkflow: flow, errors: [], blockers: [],
  reviewKernel: k.buildReviewKernelMarker(), llmGate: k.buildNotRequestedLlmGate(), explanation: k.buildExplanationRecord() }
const cases = [
  ['eligible', {}, true],
  ['comparison complete', { oneClickWorkflow: { ...flow, portfolioComparison: { status: 'completed' } },
    reanchorGate: { state: 'clear', ordersActionable: true, requiresAdditionalConfirmation: false } }, true],
  ['hard blocker', { blockers: ['PLAN_MISSING'] }],
  ['asset error', { errors: [{ message: 'fixture' }] }],
  ['incomplete comparison', { oneClickWorkflow: { ...flow, portfolioComparison: { status: 'partial' } } }],
  ['waiting', { reanchorGate: { state: 'awaiting_confirmation', ordersActionable: false, requiresAdditionalConfirmation: true } }],
  ['suggestions only', { reanchorGate: { state: 'suggestions_only', ordersActionable: false, requiresAdditionalConfirmation: false } }],
  ['reference', { oneClickWorkflow: { ...flow, currentAdvice: { status: 'reference_only' } } }],
  ['invalid version', { reviewKernel: { ...base.reviewKernel, version: 99 } }],
  ['missing explanation', { explanation: null }],
  ['legacy failure', { reviewKernel: undefined, llmGate: { required: true, passed: false } }],
  ['partial', { status: 'partial' }],
  ['failed', { status: 'failed' }],
  ['risk frozen', { oneClickWorkflow: { readyForHumanReview: false, draftAvailability: 'blocked_by_risk_freeze', tradeDrafts: [] } }],
]
const failures = []
for (const [label, patch, expected = false] of cases) {
  const raw = JSON.stringify({ ...base, ...patch })
  const report = JSON.parse(raw)
  const args = { report, reviewStatus: report.status, draftState: state }
  const read = k.readReviewRelease(args).released
  const page = v.readReviewContract(report).released
  const accept = k.gateDraftDecision({ ...args, decision: 'accepted' }).allowed
  const modify = k.gateDraftDecision({ ...args, decision: 'modified' }).allowed
  if (![read, page, accept, modify].every(b => b === expected))
    failures.push({ label, expected, read, page, accept, modify })
  assert.equal(JSON.stringify(report), raw, label + ' mutated source')
}
console.log(JSON.stringify({ releaseCases: cases.length, failures }))
if (failures.length) process.exitCode = 2

// Exercise the real client state machine; only the transport and UI are in memory.
const lib = 'frontend/src/lib/'
const imports = new Map(['brokerRunConfirmation', 'alipayResultView'].map(name =>
  ['./' + name, sourceUrl(lib + name + '.ts')]))
const hook = registerHooks({
  resolve(specifier, context, next) {
    const url = imports.get(specifier)
    return url ? { url, shortCircuit: true } : next(specifier, context)
  },
})
const { createAlipayRunFlow } = await load(lib + 'alipayRunFlow.ts')
hook.deregister()

const completed = 'completed'
const receipts = [
  // label, operation state, report state, expected disposition
  ['manual', completed, completed, 'success'],
  ['no_action', completed, completed, 'success'],
  ['blocked_by_risk_freeze', completed, completed, 'warning'],
  ['frozen_reuse', completed, completed, 'warning'],
  ['wrong_key', completed, completed, 'locked'],
  ['op_failed', 'failed', completed, 'locked'],
  ['op_missing', undefined, completed, 'locked'],
  ['op_running', 'running', completed, 'locked'],
  ['report_failed', completed, 'failed', 'locked'],
]
const mismatches = []
for (const [label, operationStatus, reportStatus, expected] of receipts) {
  let marker, tone, target
  let posts = 0
  const frozen = expected === 'warning'
  const context = { ...flow, currentAdvice: { status: 'proposed' }, readyForHumanReview: !frozen,
    draftAvailability: frozen ? 'blocked_by_risk_freeze' : label === 'no_action' ? 'no_action' : state,
    tradeDrafts: label === 'manual' ? flow.tradeDrafts : [] }
  const machine = createAlipayRunFlow({
    userId: 'fixture', random: () => 'test-intent-1', now: () => 1760000000000,
    markerStore: { save: value => { marker = value }, clear: () => { marker = null }, load: () => marker },
    notify: Object.fromEntries(['success', 'warning', 'error'].map(key => [key, () => { tone = key }])),
    navigate: value => { target = value }, refreshHistory: async () => {},
    post: async ({ userId, sessionType, idempotencyKey }) => {
      posts++
      const reportJson = JSON.stringify({ ...base, status: reportStatus, oneClickWorkflow: context })
      return {
        started: true, context, reused: label === 'frozen_reuse', comparison: null,
        review: { userId, sessionType, operationId: 'op', id: 'review', status: completed, reportJson },
        operation: { userId, id: 'op', status: operationStatus,
          idempotencyKey: label === 'wrong_key' ? 'other' : idempotencyKey },
      }
    },
  })
  const intent = { sessionType: 'manual', portfolioChanged: false }
  const result = await machine.run(intent)
  const held = !!machine.getLock() && !!marker && !target && !result.ok && tone !== 'success'
  if (expected === 'locked' && held) await machine.run(intent)
  const correct = expected === 'locked' ? held && !!machine.getLock() && !!marker
    : result.ok && target === 'review' && !marker && !machine.getLock() && tone === expected
  if (!correct || posts !== 1) mismatches.push({ label, held, tone, posts })
}
console.log(JSON.stringify({ receiptCases: receipts.length, mismatches }))
if (mismatches.length) process.exitCode = 2

// Offline failure injection only. Load emitted modules; no SDK request may leave this process.
const dist = name => pathToFileURL(resolve(process.argv[2], 'backend/dist', name + '.js')).href
const stubs = new Map([
  ['axios', 'export default { post: async url => { globalThis.attempts.push(new URL(url).hostname); throw Error("offline") } }'],
  ['@earendil-works/pi-ai', 'export async function complete(model) { globalThis.attempts.push(model.provider); throw Error("offline") }'],
  ['../llm/llmRuntimeStatusService.js', 'export const llmRuntimeStatusService = { recordAttempt(){}, recordFailure(){}, publicStatus(){return {capabilities:{chatPlanner:{state:"unknown"},chatSummary:{state:"unknown"}}}} }'],
])
const transport = registerHooks({
  resolve(specifier, context, next) {
    const code = stubs.get(specifier)
    if (code) return { url: 'data:text/javascript;base64,' + Buffer.from(code).toString('base64'), shortCircuit: true }
    return next(specifier, context)
  },
})
const { getFamsReviewExplanationConfig: configFor } = await import(dist('config/llmConfig'))
const { dailyReviewSynthesisService: synthesis, getDailyReviewLlmReadiness: readiness } =
  await import(dist('services/review/dailyReviewSynthesisService'))
const { chatLlmPlannerService: chat } = await import(dist('services/chat/chatLlmPlannerService'))
transport.deregister()

for (const key of Object.keys(process.env)) {
  if (/^(FAMS_|LLM_|OPENAI_|MINIMAX_|DEEPSEEK_)/.test(key)) delete process.env[key]
}
Object.assign(process.env, {
  FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_DAILY_REVIEW_LLM_ENABLED: 'true',
  FAMS_CHAT_LLM_ENABLED: 'true',
})
const vendors = [
  ['deepseek', 'dm', 'deepseek'], ['minimax', 'dm', 'minimax'],
  ['openai', 'dm', null], ['typo', 'dm', null], ['off', 'dm', null],
  ['', 'dm', null], ['auto', 'dm', null], ['minimax', 'd', null], ['deepseek', 'm', null],
  ['', 'd', 'deepseek'], ['', 'm', 'minimax'],
]
const broken = []
for (const [choice, keys, expected] of vendors) {
  Object.assign(process.env, {
    FAMS_LLM_PROVIDER: choice,
    DEEPSEEK_API_KEY: keys.includes('d') ? 'offline-d' : '',
    MINIMAX_API_KEY: keys.includes('m') ? 'offline-m' : '',
  })
  const cfg = configFor()
  const ready = readiness()
  const status = chat.publicStatus()
  globalThis.attempts = []
  const failure = await synthesis.synthesize({ decisionSummary: { assets: [] }, assets: [] })
  const daily = globalThis.attempts.splice(0)
  const intent = await chat.plan('offline').catch(e => e.message)
  const summary = await chat.summarizeResult({ userMessage: 'offline', intent: 'help',
    deterministicReply: 'offline', structuredResult: {} }).catch(e => e.message)
  const planner = globalThis.attempts.splice(0)
  const chatOk = expected === 'deepseek'
  try {
    assert.equal(cfg.enabled ? cfg.provider : null, expected)
    assert.equal(failure.status, 'fallback')
    assert.equal(ready.enabled, !!expected)
    assert.equal(ready.failoverAvailable, false)
    assert(ready.maximumAttempts <= 1)
    assert.deepEqual(daily, expected ? [expected === 'deepseek' ? 'api.deepseek.com' : 'api.minimaxi.com'] : [])
    assert.equal(chat.isAvailable(), chatOk)
    assert.equal(status.plannerConfigured, chatOk)
    assert.deepEqual(planner, chatOk ? ['deepseek', 'deepseek'] : [])
    assert.deepEqual([intent, summary], chatOk ? ['offline', 'offline'] : [null, null])
  } catch {
    broken.push({ choice, keys, daily, planner, enabled: cfg.enabled, chatEnabled: chat.isAvailable() })
  }
}
console.log(JSON.stringify({ providerRoutes: vendors.length, broken }))
if (broken.length) process.exitCode = 2
