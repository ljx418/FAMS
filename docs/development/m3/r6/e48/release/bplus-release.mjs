// Independent checks of all three consumers of a stored report, not a business replay.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'

async function load(name) {
  const file = resolve(process.argv[2], name)
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8'))
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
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
