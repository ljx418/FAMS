// Pinned offline source check. Not a rendered session, an API run, or a release signature.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, posix } from 'node:path'
import vm from 'node:vm'

const [root, modules = join(root || '.', 'node_modules')] = process.argv.slice(2)
assert(root, 'usage: node --experimental-vm-modules current-review-display.mjs <frontend> [node_modules|-]')
const hash = data => createHash('sha256').update(data).digest('hex')
const read = name => readFileSync(join(root, 'src', name), 'utf8')
const page = read('pages/DailyReviews.tsx')
const current = read('components/review/currentReview.ts')
const contract = read('components/review/reviewContractView.ts')
const baseline = hash(page) === '2cc50a3d36a896791dbd464a8a6b63cbbf6a18141b11d69d52d571517006940e'
assert.equal(hash(contract), 'c28962045617b90522b893dbba64336cba4693ec966134c7f2b76af75122ca66')
const bound = hash(current) === 'ae5d04df7b1dec9ca8803cb57606dc0f911199a3e29ca4eccbfa255db51020ab'
if (bound) assert(!baseline)
else assert.equal(hash(current), baseline
  ? '8a6287ee5c98b5e5f49abc50a9c1749c6a652e44741b436b473b523635321ee3'
  : 'e6daa610d6058bbbc194923c17a74ac234c27e6ff5c2fd9c0e50c0c28fece017')
if (!baseline) assert.equal(hash(page), '791843084f12f854bcefec5eda038dd008cbd185b970c19de69a04399c264b0d')

// In a sealed build, "-" accepts the same ordered { module: source } object from the dependency archive.
const files = [
  'zod/index.js',
  'zod/v3/ZodError.js',
  'zod/v3/errors.js',
  'zod/v3/external.js',
  'zod/v3/helpers/enumUtil.js',
  'zod/v3/helpers/errorUtil.js',
  'zod/v3/helpers/parseUtil.js',
  'zod/v3/helpers/partialUtil.js',
  'zod/v3/helpers/typeAliases.js',
  'zod/v3/helpers/util.js',
  'zod/v3/index.js',
  'zod/v3/locales/en.js',
  'zod/v3/standard-schema.js',
  'zod/v3/types.js',
]
const zod = modules === '-' ? JSON.parse(readFileSync(0, 'utf8'))
  : Object.fromEntries(files.map(name => [name, readFileSync(join(modules, name), 'utf8')]))
assert.equal(hash(JSON.stringify(zod)), '9ce151bf06c9367569b6e3d94fe0fe0772a2bc81a66ff94d353bfd489e5a675f')
const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })
const sources = { ...zod, 'currentReview.ts': current, 'reviewContractView.ts': contract }
const cache = new Map()
function load(name) {
  if (!cache.has(name)) {
    const code = name.endsWith('.ts') ? stripTypeScriptTypes(sources[name], { mode: 'transform' }) : sources[name]
    cache.set(name, new vm.SourceTextModule(code, { context, identifier: name }))
  }
  return cache.get(name)
}
const entry = load('currentReview.ts')
await entry.link((id, from) => load(id === 'zod' ? 'zod/index.js' : id === './reviewContractView'
  ? 'reviewContractView.ts' : posix.join(posix.dirname(from.identifier), id)))
await entry.evaluate({ timeout: 1500 })
const { currentReview } = entry.namespace
const { readReviewContract, businessTone } = load('reviewContractView.ts').namespace
const card = page.split('data-testid="alipay-current-advice-result"')[1].split('</section>')[0]
const warning = card.match(/message=\{(oneClickContract\.kind[^}]+)\}/)[1]
const pendingMessage = vm.runInContext('((oneClickContract,oneClickTone)=>(' + warning + '))', context)
if (!baseline) {
  assert.match(card, /current\.verified \? \(\s*<Alert [^>]+message="已核当期建议，仅供人工复核"/)
  assert.match(card, /当前不提供可用草案；解释：/)
  assert.doesNotMatch(card, /DRAFT_AVAILABILITY_TEXT/)
}
const statement = page.slice(page.indexOf('const firstScreenConclusion ='), page.indexOf('const draftStateText ='))
assert(statement.length > 200 && statement.length < 1400)
const header = vm.runInContext('((detail,current,oneClickContract)=>{' + statement +
  ';return firstScreenConclusion})', context, { timeout: 500 })

const time = '2020-06-01T09:00:00Z'
const deadline = '2020-06-02T09:00:00Z'
const now = Date.parse(time)
const digest = 'a'.repeat(64)
const advice = {
  status: 'ready_for_review', type: 'saved_current_advice', planId: 'example', planVersion: 1,
  planHash: digest, decisionHash: digest, adviceDigest: digest, captureId: 'cap',
  exposureSnapshotId: 'snap', exposureInputHash: digest, asOf: time, valuationAsOf: time,
  materializedAt: time, validUntil: deadline, manualReviewEligible: true, executionEligible: false,
}
const marker = { schemaVersion: 'fams.review-business-kernel.v1', version: 1, modelInRuntime: false,
  statusSource: 'deterministic_business_facts' }
const explanation = { schemaVersion: 'fams.review-explanation.v1', status: 'not_requested',
  attempted: false, attemptCount: 0, provider: null, model: null, requestedAt: null, failureCode: null }
const report = { reviewId: 'r', status: 'completed', reviewKernel: marker, explanation,
  llmGate: { required: false, passed: false, status: 'not_requested', source: null,
    attemptCount: 0, failureCode: null } }
const draft = { legId: 'leg-1', adviceActionId: 'act-1', action: 'buy', amount: null, validUntil: deadline,
  currentState: 'manual_confirmation_required' }
const action = { id: 'act-1', actionType: 'buy', adviceId: 'rec', status: 'proposed', execution: null, executedAt: null }
const linked = { id: 'rec', schemaVersion: 'fams.alipay-current-advice-review.v1', status: 'proposed', actions: [action] }
const row = { adviceId: 'rec', advice: linked }
const flow = { currentAdvice: advice, readyForHumanReview: true,
  sourceSnapshot: { captureId: 'cap' }, allocation: { plan: { planHash: digest, portfolioExposureSnapshotId: 'snap' } },
  draftAvailability: 'manual_confirmation_required', tradeDrafts: [draft] }
const none = { currentAdvice: { ...advice, status: 'no_action' }, draftAvailability: 'no_action', tradeDrafts: [] }
const frozen = { ...none, currentAdvice: { ...none.currentAdvice, manualReviewEligible: false },
  draftAvailability: 'blocked_by_risk_freeze', readyForHumanReview: false }
const strict = { required: true, passed: true, source: 'llm', status: 'available' }
const failed = { ...explanation, status: 'failed', attempted: true, attemptCount: 1, failureCode: 'OFFLINE' }

const results = []
function check(label, expected, fields = {}, workflow = {}, at = now, opts = {}) {
  const f = { ...flow, ...workflow }
  const saved = { ...report, ...fields, oneClickWorkflow: f }
  if (opts.legacy) delete saved.reviewKernel
  const inputJson = JSON.stringify({ oneClickContext: { currentAdvice: opts.original ?? f.currentAdvice } })
  const detail = { id: 'r', status: 'completed', operationId: 'o', report: saved,
    ...(opts.row ?? (f.currentAdvice.status === 'no_action' ? { adviceId: null, advice: null } : row)),
    operation: { id: opts.operationId ?? 'o', status: 'completed', inputJson } }
  const view = readReviewContract(saved)
  const result = currentReview(detail, at)
  assert(result !== null, label + ': must not fall through to editable legacy actions')
  const text = header(detail, result, view)
  const visible = result.verified === true || /已核当期|当期已核对|可人工核对/.test(text)
  results.push({ label, mismatch: visible !== expected })
  if (baseline) return
  assert.equal(result.verified, expected, label)
  assert.equal(visible, expected, label)
  if (!expected) {
    const message = pendingMessage(view, businessTone(view))
    assert.match(message, /不予放行|不出可用草案|当期建议未通过核对|未放行可核对草案/, label)
    if (f.draftAvailability === 'no_action') assert.doesNotMatch(message, /本次无操作/, label)
  }
  if (expected) assert.match(text, f.currentAdvice.status === 'no_action' ? /本次无操作，未交易/ : /已核当期.*未交易/, label)
  if (f.draftAvailability === 'blocked_by_risk_freeze') assert.match(text, /风险冻结.*未交易/, label)
}

check('manual', true)
check('no-action', true, {}, none)
check('explanation-failed', true, { explanation: failed })
check('expiry-exclusive', false, {}, {}, Date.parse(deadline))
check('expired-no-action', false, {}, none, Date.parse(deadline))
check('future', false, {}, {}, now - 1)
check('blocked', false, { blockers: ['SYNTHETIC'] })
check('errors', false, { errors: ['SYNTHETIC'] })
check('wrong-review', false, { reviewId: 'other' })
check('wrong-operation', false, {}, {}, now, { operationId: 'other' })
check('wrong-plan', false, {}, {}, now, { original: { ...advice, planVersion: 2 } })
check('bad-marker', false, { reviewKernel: { ...marker, version: 2 } })
check('not-ready', false, {}, { readyForHumanReview: false })
check('risk-freeze', false, { blockers: ['RISK_FROZEN'] }, frozen)
check('freeze-contradiction', false, {}, { draftAvailability: 'blocked_by_risk_freeze' })
check('empty-drafts', false, {}, { tradeDrafts: [] })
check('drafts-on-no-action', false, {}, { ...none, tradeDrafts: flow.tradeDrafts })
check('unknown-availability', false, {}, { draftAvailability: 'unrecognized' })
check('comparison', false, {}, { portfolioComparison: { status: 'partial' } })
check('reanchor', false, { reanchorGate: { state: 'pending' } })
check('legacy', true, { llmGate: strict }, { draftAvailability: undefined, tradeDrafts: undefined }, now, { legacy: true })
check('legacy-refusal', false, { llmGate: { ...strict, passed: false } }, {}, now, { legacy: true })
check('legacy-error', false, { llmGate: strict, errors: ['SYNTHETIC'] }, {}, now, { legacy: true })

if (bound) {
  const sell = { ...draft, legId: 'leg-2', adviceActionId: 'act-2', action: 'sell' }
  const actions = [action, { ...action, id: 'act-2', actionType: 'sell' }]
  const pair = { tradeDrafts: [sell, draft] }
  const link = actions => ({ row: { ...row, advice: { ...linked, actions } } })
  check('two-legs-reversed', true, {}, pair, now, link(actions))
  check('null-draft', false, {}, { tradeDrafts: [null] })
  check('empty-draft', false, {}, { tradeDrafts: [{}] })
  check('wrong-leg-id', false, {}, { tradeDrafts: [draft, { ...sell, legId: draft.legId }] }, now, link(actions))
  check('reused-action', false, {}, { tradeDrafts: [draft, { ...sell, action: 'buy', adviceActionId: action.id }] }, now, link(actions))
  check('duplicate-action', false, {}, pair, now, link([action, action]))
  check('foreign-advice', false, {}, {}, now, link([{ ...action, adviceId: 'foreign' }]))
  check('wrong-advice-id', false, {}, {}, now, { row: { adviceId: 'foreign', advice: linked } })
  check('different-side', false, {}, {}, now, link([{ ...action, actionType: 'sell' }]))
  check('already-rejected', false, {}, {}, now, link([{ ...action, status: 'rejected' }]))
  check('resolved', false, {}, {}, now, link([{ ...action, execution: { decision: 'rejected' } }]))
  check('not-current', false, {}, { tradeDrafts: [{ ...draft, validUntil: time }] })
  check('blocked-leg', false, {}, { tradeDrafts: [{ ...draft, currentState: 'blocked_by_risk_freeze' }] })
  check('wrong-advice-digest', false, {}, {}, now, { original: { ...advice, adviceDigest: 'b'.repeat(64) } })
  check('missing-actions', false, {}, {}, now, link([]))
  check('actions-on-no-action', false, {}, none, now, { row })
  check('missing-execution', false, {}, {}, now, link([{ ...action, execution: undefined }]))
  check('missing-execution-time', false, {}, {}, now, link([{ ...action, executedAt: undefined }]))
  check('execution-time', false, {}, {}, now, link([{ ...action, executedAt: time }]))
  check('absent-advice-link', false, {}, none, now, { row: {} })
  check('missing-advice', false, {}, none, now, { row: { adviceId: null } })
  check('missing-advice-id', false, {}, none, now, { row: { advice: null } })
  check('resolved-draft', false, {}, { tradeDrafts: [{ ...draft, humanDecision: { decision: 'rejected' } }] })
}
const mismatches = results.filter(r => r.mismatch).map(r => r.label)
console.log(JSON.stringify({ baseline, cases: results.length, mismatches }))
if (baseline) {
  for (const id of ['expiry-exclusive', 'blocked', 'errors', 'wrong-review', 'freeze-contradiction']) {
    assert(mismatches.includes(id), 'baseline did not reproduce ' + id)
  }
} else assert.deepEqual(mismatches, [])
