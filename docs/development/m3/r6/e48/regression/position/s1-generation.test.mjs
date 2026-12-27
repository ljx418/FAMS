// s1-generation.test.mjs —— S1 生成器自测：纯内存、匿名、明确非正式的分项输入。
// 正反例取自实际合同（normalSources.ts、ppStageEvidence.ts 与只读 C84 摘录），不照抄实现自证。
// 这里的字节只是本机对照用的合成控制件，不是任何真实授权、资格、净值、日期或客户材料，
// 不得当作生产通过或签发依据。本文件不写盘、不联网、不注入 validator、不自签资格。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { S1_CONTRACT, canonicalJson, finalizeS1, finalizeS1FromSources, hashJson, inspectS1Request, prepareS1,
  prepareS1FromSources } from './s1-generation.mjs'

const NOW = Date.parse('2026-03-02T00:00:00Z')
const REAL = Date.now()
const HOUR = 3600000
const atBase = (hours, base) => new Date(base + hours * HOUR).toISOString()
const at = (hours) => atBase(hours, NOW)
const sha = (value) => createHash('sha256').update(value).digest('hex')
const shaText = (value) => sha(Buffer.from(value, 'utf8'))
const enc = (value) => new Uint8Array(Buffer.from(value, 'utf8'))
const json = (value) => enc(JSON.stringify(value))
const text = (bytes) => Buffer.from(bytes).toString('utf8')
const UNPINNED = shaText('anon-not-yet-pinned')
const CODE = /^[A-Z][A-Z0-9_]{1,95}$/
const HEX64 = /^[a-f0-9]{64}$/

const ROOT = '/anon/s1/root'
const DECLARATION_PATH = '/anon/s1/control/declaration.json'
const PREDICATE_PATH = '/anon/s1/control/predicate.json'
const PROVENANCE_PATH = '/anon/s1/control/provenance.json'
const GEN = {
  manifest: { ref: 'anon-gen-manifest', path: 'generated/planning-manifest.json' },
  planningInput: { ref: 'anon-gen-planning-input', path: 'generated/planning-input.json' },
  stageInput: { ref: 'anon-gen-stage-input', path: 'generated/pp-stage-input.json' },
}
const SCOPE = {
  strategyKey: 'permanent_portfolio',
  releaseId: 'anon-release-s1',
  ruleSha256: shaText('anon-rule'),
  registrySha256: null,
  principalId: 'anon-principal',
  accountId: 'anon-account',
  basketId: 'anon-basket',
  instanceId: 'anon-instance',
  policyHash: shaText('anon-policy'),
  snapshotHash: shaText('anon-snapshot'),
  assignmentHash: shaText('anon-assignment'),
}
const PURPOSES = ['implementation', 'research', 'human_acceptance', 'forward']
const MARKET = 'CN'
const INSTRUMENT_ID = 'anon-instrument-1'
const WEIGHTS = { cash: 10, gold: 30, bond: 30, equity: 30 }
const VALUATION = shaText('anon-valuation')
const LEGS = [{
  id: 'anon-leg-1', instrumentId: INSTRUMENT_ID, holdingId: null, allocationSliceId: null, direction: 'buy',
  quantity: '10', price: '1.5', fee: '0.01', amount: '15.01', sourceRef: 'anon-leg-source',
}]
const RISK_FACT = { snapshotId: 'anon-risk-snapshot', missingDimensions: [], withinLimits: true, projectedMaximumLossPercent: 12.5 }
const adviceDecision = (legsSha256, withNav, base) => {
  const value = {
    schemaVersion: 'fams.sb-current-advice-risk.v1',
    valuationSha256: shaText('anon-advice-valuation'), exposureMaterialSha256: shaText('anon-exposure-material'),
    legsSha256: legsSha256, asOf: atBase(-2, base), validUntil: atBase(24, base),
  }
  if (withNav) {
    value.actualAccountNav = {
      asOfDate: '2026-03-01', sourceRef: 'anon-nav-source', currentValue: 100000,
      highWatermarkValue: 120000, drawdownPct: 16.67, cashflowAdjusted: true,
    }
  }
  return value
}

function build(options) {
  const opts = options || {}
  const base = opts.base || NOW
  const clock = (hours) => atBase(hours, base)
  const planningSha = opts.planningSha || UNPINNED
  const stageSha = opts.stageSha || UNPINNED
  const sourceSetSha256 = opts.sourceSetSha256 || UNPINNED
  const scope = { ...SCOPE, ...(opts.scope || {}) }
  const records = []
  const add = (path, role, value) => {
    const content = json(value)
    const record = { ref: 'anon-ref-' + path, path, bytes: content.length, sha256: sha(content), role, content }
    records.push(record)
    return { ref: record.ref, path: record.path, sha256: record.sha256 }
  }
  const envelope = (kind, evidence) => ({ schemaVersion: 'fams.sb-fixed-pp-evidence.v1', scope, kind, evidence })
  const exposureValue = {
    snapshotId: 'anon-snapshot', asOf: clock(-3), accountTotal: '100000', basketTotal: '100000',
    accountWeights: { ...WEIGHTS }, basketWeights: { ...WEIGHTS }, availableCash: '10000',
  }
  const configValue = { anon: 'active-strategy-config' }
  const configHash = hashJson(configValue)
  const configArtifact = add('pp/strategy-config.json', 'pp_execution', envelope('active_config', {
    version: 1, configHash, config: configValue, terminalWeights: { ...WEIGHTS }, state: 'active', template: 'v5_balanced',
  }))
  const confirmation = add('pp/stage-confirmation.json', 'pp_execution', envelope('stage_confirmation', {
    stageId: 'S1_CONSERVATIVE_REBUILD', confirmedAt: clock(-48), policyVersion: 1, configHash,
    effectiveFrom: clock(-24), effectiveUntil: clock(24), terminalAcceptedAt: null,
  }))
  const lookthrough = add('pp/lookthrough.json', 'pp_execution', envelope('scope_lookthrough', {
    ...exposureValue,
    instruments: [{ instrumentId: INSTRUMENT_ID, symbol: 'anon-symbol', bucket: 'cash' }],
    obligationsReconciled: true, currency: 'CNY', valuationSha256: VALUATION,
    rows: [], accountCash: '10000', basketCash: '10000',
  }))
  const priorEndpoint = add('pp/prior-endpoint.json', 'pp_execution', envelope('prior_endpoint', {
    snapshotHash: shaText('anon-prior-snapshot'), asOf: clock(-72), accountTotal: '90000',
  }))
  const execution = {
    batchLedger: add('pp/batch-ledger.json', 'pp_execution', envelope('batch_ledger', [])),
    originalPlans: add('pp/original-plans.json', 'pp_execution', envelope('original_plans', [])),
    openShareTerms: add('pp/open-share-terms.json', 'pp_execution', envelope('open_share_terms', [])),
    coverage: add('pp/coverage.json', 'pp_execution', envelope('complete_execution_coverage', {
      from: clock(-48), until: clock(-2), asOf: clock(-3), noUnresolved: true, verifiedFreeCash: '0',
      freeCashEvidence: null, obligations: [],
    })),
    commonSessions: add('pp/common-sessions.json', 'pp_execution', envelope('common_sessions', {
      from: clock(-48), until: clock(-2), validUntil: clock(24), policyCalendar: 'anon-calendar', sessions: [],
    })),
    fundingLinks: add('pp/funding-links.json', 'pp_execution', envelope('funding_links', [])),
    marketRisk: add('pp/market-risk.json', 'pp_execution', envelope('market_risk', {
      asOf: clock(-3), validUntil: clock(24), goldState: 'normal',
    })),
  }
  let policyBinding
  if (opts.policyBinding === true) {
    policyBinding = add('pp/account-policy-binding.json', 'pp_execution', envelope('account_transition_policy_binding', {
      policyId: 'anon-policy', policyVersion: 1, payloadSha256: shaText('anon-policy-payload'),
      confirmedAt: clock(-48), stageId: 'S1_CONSERVATIVE_REBUILD', effectiveFrom: clock(-24), validUntil: clock(24),
      instancePolicyVersion: 1, stageConfirmationSha256: confirmation.sha256, lookthroughSha256: lookthrough.sha256,
      valuationSha256: VALUATION,
    }))
  }
  const fact = (name, value) => add('facts/' + name + '.json', 'planning_input', { schemaVersion: 'fams.sb-fixed-fact.v1', scope, fact: value })
  const instruments = [fact('instruments', {
    instrumentId: INSTRUMENT_ID, symbol: 'anon-symbol', assetType: 'ETF', quantityScale: 2, lotSize: '1',
    market: MARKET, currency: 'CNY', effectiveFrom: clock(-48), effectiveUntil: null,
  })]
  const quotes = [fact('quotes', {
    instrumentId: INSTRUMENT_ID, price: '1.5', kind: 'close', observedAt: clock(-5), publishedAt: clock(-4),
    sessionId: 'anon-session',
  })]
  const executionTerms = [fact('execution-terms', {
    instrumentId: INSTRUMENT_ID, feeAmount: '0.01', settlement: 'known', cooling: 'not_applicable', maxSlippageBps: 10,
  })]
  const riskValue = { ...RISK_FACT }
  if (opts.advice !== false) {
    riskValue.currentAdviceDecision = adviceDecision(opts.adviceLegsSha256 || hashJson(LEGS), opts.adviceNav !== false, base)
  }
  const risk = [fact('risk', riskValue)]
  const calendars = [fact('calendars', {
    market: MARKET, asOf: clock(-5), validUntil: clock(24), latestCompleteSession: '2026-03-01',
    tradingIntervals: [{ opensAt: clock(-6), closesAt: clock(-5), sessionId: 'anon-session' }],
  })]

  let qualification = null
  let refs = null
  if (opts.qualification !== false) {
    const receiptRef = {}
    for (const purpose of PURPOSES) {
      receiptRef[purpose] = add('receipts/' + purpose + '.json', 'receipt', {
        schemaVersion: 'fams.sb-scoped-manual-plan-receipt.v1', runId: 'anon-run-' + purpose, scope,
        purpose, disposition: 'accepted', use: 'manual_plan', validFrom: clock(-24), validUntil: clock(24), markets: [MARKET],
      })
    }
    const checks = []
    const anchors = []
    const resultChecks = []
    for (const purpose of PURPOSES) {
      const checkId = 'anon-check-' + purpose
      const artifactRef = add('checks/' + purpose + '.json', 'check_evidence', {
        schemaVersion: 'fams.sb-fixed-check-evidence.v1', scope, checkId,
        formulaRef: 'scoped-receipt-accepted-v1', evidenceKind: 'receipt', ruleVersion: 'anon-rule-v1',
        evidenceAt: clock(-2), effectiveFrom: clock(-1), effectiveUntil: clock(24), allowedMarkets: [MARKET],
        runId: 'anon-run-' + purpose,
        evidence: { type: 'receipt', outcome: 'accepted', use: 'manual_plan', purpose, original: receiptRef[purpose] },
      })
      checks.push(artifactRef)
      resultChecks.push({ id: checkId, status: 'passed', artifact: artifactRef })
      anchors.push({ id: checkId, runId: 'anon-run-' + purpose, evidenceAt: clock(-2), original: receiptRef[purpose], window: null })
    }
    const predicateValue = {
      schemaVersion: 'fams.sb-qualification-predicate.v1', strategyKey: scope.strategyKey, releaseId: scope.releaseId,
      ruleSha256: scope.ruleSha256, registrySha256: null, forwardRequirement: 'required',
      requiredChecks: PURPOSES.map((purpose) => ({
        id: 'anon-check-' + purpose, formulaRef: 'scoped-receipt-accepted-v1', evidenceKind: 'receipt', ruleVersion: 'anon-rule-v1',
      })),
    }
    const predicateContent = json(predicateValue)
    const predicateSha = sha(predicateContent)
    const originalContract = add('qualification/original-contract.json', 'receipt', {
      requiredChecks: predicateValue.requiredChecks, forwardRequirement: 'required', registrySha256: null,
      ruleSha256: scope.ruleSha256, releaseId: scope.releaseId, strategyKey: scope.strategyKey,
      schemaVersion: 'fams.sb-qualification-predicate.v1',
    })
    const engineOutput = {
      inputHash: scope.snapshotHash, ruleSha256: scope.ruleSha256, registrySha256: null, legs: LEGS,
      portfolio: { accountTotal: '100000', currentWeights: { ...WEIGHTS } },
    }
    const engine = add('qualification/engine-output.json', 'engine_output', {
      schemaVersion: 'fams.sb-fixed-engine-output.v1', scope, planningInputSha256: planningSha,
      emittedAt: clock(-1), output: engineOutput,
    })
    const expectedRisk = {
      snapshotId: RISK_FACT.snapshotId, missingDimensions: RISK_FACT.missingDimensions,
      withinLimits: RISK_FACT.withinLimits, projectedMaximumLossPercent: RISK_FACT.projectedMaximumLossPercent,
      evidenceRefs: [risk[0].ref],
    }
    const expected = add('qualification/independent-expected.json', 'expected', {
      schemaVersion: 'fams.sb-fixed-planning-expected.v1', scope, evaluatorRef: 'anon-independent-evaluator',
      evaluatedAt: clock(-1), planningInputSha256: planningSha, output: engineOutput, risk: expectedRisk, blockers: [],
    })
    const binding = add('qualification/binding.json', 'qualification', {
      schemaVersion: 'fams.sb-qualification-binding.v1', scope, id: 'anon-qualification',
      strategyKey: scope.strategyKey, releaseId: scope.releaseId, ruleSha256: scope.ruleSha256, registrySha256: null,
      allowedAccounts: [scope.accountId], allowedMarkets: [MARKET], allowedCapabilities: ['manual_plan'],
      validFrom: clock(-24), validUntil: clock(24), status: 'active',
      implementationReceipt: receiptRef.implementation, researchReceipt: receiptRef.research,
      humanResearchAcceptance: receiptRef.human_acceptance, forwardReceipt: receiptRef.forward,
      forwardNotApplicableEvidence: null, independentExpected: expected,
    })
    const result = add('qualification/result.json', 'predicate_result', {
      schemaVersion: 'fams.sb-qualification-result.v1', scope, predicateSha256: predicateSha,
      status: 'passed', checks: resultChecks,
    })
    qualification = { binding, result, engine, expected, originalContract, checks }
    refs = { receiptRef, anchors, predicateValue, predicateContent, predicateSha, engineOutput }
  }

  let control = null
  if (opts.control === true && refs) {
    const provenanceValue = {
      schemaVersion: 'fams.sb-planning-provenance.v1', inputKind: 'authorized_original',
      predicateSha256: refs.predicateSha, originalContract: qualification.originalContract,
      entries: [{
        scope, checks: refs.anchors, engine: qualification.engine, engineProducerRef: 'anon-engine-producer',
        emittedAt: clock(-1), expected: qualification.expected, independentEvaluatorRef: 'anon-independent-evaluator',
        evaluatedAt: clock(-1),
        input: { ref: GEN.planningInput.ref, path: GEN.planningInput.path, sha256: planningSha },
        sourceSetSha256: sourceSetSha256,
        pp: { ref: GEN.stageInput.ref, path: GEN.stageInput.path, sha256: stageSha },
        registry: null,
      }],
    }
    const provenanceContent = json(provenanceValue)
    control = {
      predicate: {
        ref: 'anon-predicate-pin', path: PREDICATE_PATH, bytes: refs.predicateContent.length,
        sha256: refs.predicateSha, content: refs.predicateContent,
      },
      provenance: {
        path: PROVENANCE_PATH, bytes: provenanceContent.length, sha256: sha(provenanceContent), content: provenanceContent,
      },
    }
  }

  let source = null
  let declaration = null
  if (opts.source === true) {
    const rows = opts.declarationRows || records.map((record) => ({
      path: record.path, bytes: record.bytes, sha256: record.sha256, role: record.role,
    }))
    const declarationValue = {
      schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: scope.principalId,
      userEvidenceRef: 'anon-evidence', allowedAccountIds: [scope.accountId], allowedActions: ['manual_plan'],
      issuedAt: clock(-24), validUntil: clock(24), inputFiles: rows,
    }
    const declarationContent = json(declarationValue)
    source = {
      root: ROOT, declarationPath: DECLARATION_PATH, declarationBytes: declarationContent.length,
      declarationSha256: sha(declarationContent), expectedPrincipalId: scope.principalId,
      expectedAccountIds: [scope.accountId], requiredUse: 'manual_plan',
    }
    declaration = { content: declarationContent }
  }

  const stage = {
    activeStrategyConfig: { version: 1, configHash, artifact: configArtifact },
    selectedStage: {
      stageId: 'S1_CONSERVATIVE_REBUILD', confirmedAt: clock(-48), policyVersion: 1, confirmation,
      effectiveFrom: clock(-24), effectiveUntil: clock(24),
    },
    exposure: { ...exposureValue, lookthrough, priorEndpoint },
    execution: {
      asOf: clock(-3), completeFrom: clock(-48), completeUntil: clock(-2),
      batchLedger: execution.batchLedger, originalPlans: execution.originalPlans,
      openShareTerms: execution.openShareTerms, coverage: execution.coverage,
      commonSessions: execution.commonSessions, fundingLinks: execution.fundingLinks,
      marketRisk: execution.marketRisk, freeCash: null, defensiveGaps: null,
    },
  }
  if (policyBinding) stage.accountPolicyBinding = policyBinding

  return {
    schemaVersion: 'fams.s1-generation-request.v1',
    scope,
    source,
    declaration,
    records,
    stage,
    planning: {
      meta: { asOf: clock(-3), expiresAt: clock(24), latestCompleteSession: '2026-03-01', qualificationId: 'anon-qualification' },
      artifacts: { instruments, quotes, executionTerms, risk, calendars },
    },
    generated: { manifest: { ...GEN.manifest }, planningInput: { ...GEN.planningInput }, stageInput: { ...GEN.stageInput } },
    qualification,
    control,
  }
}

const declarationOf = (request) => JSON.parse(text(request.declaration.content))
const provenanceOf = (request) => JSON.parse(text(request.control.provenance.content))
const predicateOf = (request) => JSON.parse(text(request.control.predicate.content))
const recordValue = (request, path) => JSON.parse(text(request.records.find((item) => item.path === path).content))
const writeDeclaration = (request, value) => {
  const content = json(value)
  request.declaration.content = content
  request.source.declarationBytes = content.length
  request.source.declarationSha256 = sha(content)
}
const writeProvenance = (request, value) => {
  const content = json(value)
  request.control.provenance.content = content
  request.control.provenance.bytes = content.length
  request.control.provenance.sha256 = sha(content)
}
const editDeclaration = (request, mutate) => { const value = declarationOf(request); mutate(value); writeDeclaration(request, value); return request }
const editProvenance = (request, mutate) => { const value = provenanceOf(request); mutate(value); writeProvenance(request, value); return request }
const editPredicate = (request, mutate) => {
  const value = predicateOf(request)
  mutate(value)
  const content = json(value)
  request.control.predicate.content = content
  request.control.predicate.bytes = content.length
  request.control.predicate.sha256 = sha(content)
  return request
}

// 只替换一个记录的原始字节并把新摘要传播到声明、控制锚点与全部引用；不重排其它记录。
function pinContent(request, target, content) {
  const digest = sha(content)
  const declaration = request.declaration ? declarationOf(request) : null
  const provenance = request.control ? provenanceOf(request) : null
  const walk = (node) => {
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (node === null || typeof node !== 'object' || node instanceof Uint8Array) return
    if (node.path === target && typeof node.sha256 === 'string') {
      node.sha256 = digest
      if (typeof node.bytes === 'number') node.bytes = content.length
      if ('content' in node) node.content = content
    }
    for (const item of Object.values(node)) walk(item)
  }
  if (declaration) walk(declaration)
  if (provenance) walk(provenance)
  walk(request)
  if (declaration) writeDeclaration(request, declaration)
  if (provenance) writeProvenance(request, provenance)
  return request
}
const repin = (request, target, value) => pinContent(request, target, json(value))
const envelopeOf = (kind, evidence) => ({ schemaVersion: 'fams.sb-fixed-pp-evidence.v1', scope: SCOPE, kind, evidence })

// 改值后整体重封：记录、声明、predicate、provenance 的摘要与互相引用一并收敛到一致。
function reseal(request, mutate) {
  const parsed = new Map()
  for (const record of request.records) parsed.set(record.path, JSON.parse(text(record.content)))
  const declaration = request.declaration ? declarationOf(request) : null
  const provenance = request.control ? provenanceOf(request) : null
  const predicate = request.control ? predicateOf(request) : null
  mutate({ request, parsed, declaration, provenance, predicate })
  const resultPath = request.qualification ? request.qualification.result.path : null
  const predicateContent = predicate ? json(predicate) : null
  const predicateDigest = predicateContent ? sha(predicateContent) : null
  for (let round = 0; round < 12; round += 1) {
    if (predicateDigest !== null) {
      if (resultPath && parsed.has(resultPath)) parsed.get(resultPath).predicateSha256 = predicateDigest
      if (provenance) provenance.predicateSha256 = predicateDigest
    }
    const digests = new Map()
    const sizes = new Map()
    for (const record of request.records) {
      const content = json(parsed.get(record.path))
      digests.set(record.path, sha(content))
      sizes.set(record.path, content.length)
    }
    const walk = (node) => {
      if (Array.isArray(node)) { for (const item of node) walk(item); return }
      if (node === null || typeof node !== 'object' || node instanceof Uint8Array) return
      if (typeof node.path === 'string' && digests.has(node.path) && typeof node.sha256 === 'string') {
        node.sha256 = digests.get(node.path)
        if (typeof node.bytes === 'number') node.bytes = sizes.get(node.path)
      }
      for (const item of Object.values(node)) walk(item)
    }
    if (declaration) walk(declaration)
    if (provenance) walk(provenance)
    if (predicate) walk(predicate)
    for (const value of parsed.values()) walk(value)
    walk(request)
    let stable = true
    for (const record of request.records) {
      if (sha(json(parsed.get(record.path))) !== digests.get(record.path)) { stable = false; break }
    }
    if (stable) break
  }
  for (const record of request.records) {
    const content = json(parsed.get(record.path))
    record.content = content
    record.bytes = content.length
    record.sha256 = sha(content)
  }
  if (declaration) writeDeclaration(request, declaration)
  if (predicate) {
    request.control.predicate.content = predicateContent
    request.control.predicate.bytes = predicateContent.length
    request.control.predicate.sha256 = predicateDigest
  }
  if (provenance) writeProvenance(request, provenance)
  return request
}

// 合成时钟只用于 prepare；finalize 一律用真实时间，因此交接用例必须锚定真实时刻。
function complete(base, extra) {
  const opts = { ...(extra || {}), ...(base ? { base } : {}) }
  const clock = base || NOW
  const first = prepareS1(build(opts), { now: clock })
  assert.deepEqual(first.codes, [])
  const facts = JSON.parse(text(first.prepared.planningInput.bytes)).facts
  const pins = {
    planningSha: first.prepared.planningInput.sha256,
    stageSha: first.prepared.stageInput.sha256,
    sourceSetSha256: facts.sourceSha256,
  }
  const pinned = prepareS1(build({ ...opts, ...pins }), { now: clock })
  assert.deepEqual(pinned.codes, [])
  const rows = pinned.prepared.inputFiles.map((row) => ({ path: row.path, bytes: row.bytes, sha256: row.sha256, role: row.role }))
  const request = build({ ...opts, ...pins, control: true, source: true, declarationRows: rows })
  const prepared = prepareS1(request, { now: clock })
  return { request, prepared, first, pinned, pins }
}

const assertSafeFailure = (result) => {
  assert.equal(result.ok, false)
  assert.deepEqual(Object.keys(result).sort(), ['codes', 'ok'])
  assert.ok(Array.isArray(result.codes) && result.codes.length > 0)
  for (const code of result.codes) assert.match(code, CODE)
  const dump = JSON.stringify(result)
  assert.equal(dump.includes('/anon/'), false)
  assert.equal(dump.includes('anon-'), false)
  assert.equal(HEX64.test(dump), false)
  return result.codes
}
const expectGap = (result, code) => {
  assert.deepEqual(result.codes, [])
  assert.equal(result.ok, true)
  assert.equal(result.available, false)
  assert.equal(result.nextGate, 'P28_ASSEMBLE')
  assert.ok(result.gaps.includes(code), 'gap ' + code + ' in ' + result.gaps.join(','))
}
const expectedSourceSet = (request) => {
  const artifacts = request.planning.artifacts
  const out = {}
  for (const key of ['instruments', 'quotes', 'executionTerms', 'risk', 'calendars']) {
    out[key] = [...artifacts[key]].sort((left, right) => left.ref.localeCompare(right.ref))
  }
  return out
}

test('L1 无授权层：无声明、无包外锚点、无资格原件也能复算阶段与规划输入', () => {
  const request = build({ qualification: false })
  assert.deepEqual(inspectS1Request(request), [])
  const result = prepareS1(request, { now: NOW })
  assert.deepEqual(result.codes, [])
  assert.equal(result.ok, true)
  assert.equal(result.available, false)
  assert.equal(result.nextGate, 'P28_ASSEMBLE')
  assert.deepEqual(result.layers, { stageInput: true, planningInput: true, fileSet: false, authorized: false })
  assert.equal(result.prepared.manifest, null)
  for (const code of ['S1_SOURCE_DECLARATION_MISSING', 'S1_CONTROL_PREDICATE_MISSING', 'S1_CONTROL_PROVENANCE_MISSING',
    'S1_QUALIFICATION_BINDING_MISSING', 'S1_QUALIFICATION_CHECKS_MISSING', 'S1_MANIFEST_NOT_READY',
    'S1_QUALIFICATION_FORWARD_REQUIREMENT_UNKNOWN']) {
    assert.ok(result.gaps.includes(code), code)
  }
  const planning = JSON.parse(text(result.prepared.planningInput.bytes))
  assert.equal(planning.schemaVersion, 'fams.sb-fixed-planning-input.v1')
  assert.equal(planning.facts.qualificationId, 'anon-qualification')
  assert.deepEqual(planning.facts.instanceScope, {
    instanceId: SCOPE.instanceId, basketId: SCOPE.basketId, policyHash: SCOPE.policyHash,
    snapshotHash: SCOPE.snapshotHash, assignmentHash: SCOPE.assignmentHash, basketTotal: '100000',
  })
  assert.deepEqual(planning.facts.risk.evidenceRefs, [request.planning.artifacts.risk[0].ref])
  assert.equal('currentAdviceDecision' in planning.facts.risk, false)
  assert.equal(planning.facts.sourceSha256, hashJson(expectedSourceSet(request)))
  assert.deepEqual(planning.facts.instruments[0].sourceSha256, request.planning.artifacts.instruments[0].sha256)
  assert.equal(planning.facts.executionTerms[0].evidenceRef, request.planning.artifacts.executionTerms[0].ref)
  assert.equal(sha(result.prepared.planningInput.bytes), result.prepared.planningInput.sha256)
  assert.equal(text(result.prepared.planningInput.bytes), canonicalJson(planning))
  assert.match(result.prepared.verificationDigest, HEX64)
  const paths = result.prepared.inputFiles.map((row) => row.path)
  assert.ok(paths.includes(GEN.stageInput.path))
  assert.ok(paths.includes(GEN.planningInput.path))
  assert.equal(paths.includes(GEN.manifest.path), false)
  // 省略 accountPolicyBinding 合法：生成物不得补造该键；权重按合同是有限 number。
  const stageValue = JSON.parse(text(result.prepared.stageInput.bytes))
  assert.equal('accountPolicyBinding' in stageValue, false)
  assert.deepEqual(stageValue.exposure.accountWeights, WEIGHTS)
  assert.equal(typeof stageValue.exposure.accountWeights.cash, 'number')
  assert.equal(stageValue.exposure.freeCash, undefined)
  assert.equal(stageValue.execution.freeCash, null)
})

test('L1 不接受自报 facts、源集摘要或未知字段', () => {
  const withFacts = build({ qualification: false })
  withFacts.planning.facts = { accountId: SCOPE.accountId }
  assert.ok(assertSafeFailure(prepareS1(withFacts, { now: NOW })).includes('S1_REQUEST_PLANNING_FIELD_UNKNOWN'))

  const withSourceSha = build({ qualification: false })
  withSourceSha.planning.meta.sourceSha256 = shaText('anon-self-reported')
  assert.ok(assertSafeFailure(prepareS1(withSourceSha, { now: NOW })).includes('S1_PLANNING_META_FIELD_UNKNOWN'))

  const unknown = build({ qualification: false })
  unknown.extra = 1
  assert.ok(assertSafeFailure(prepareS1(unknown, { now: NOW })).includes('S1_REQUEST_FIELD_UNKNOWN'))
})

test('敞口权重按真实合同：必须严格四桶有限 number 且和为 100，文本权重一律拒收', () => {
  const cases = [
    ['文本权重', { cash: '10', gold: '30', bond: '30', equity: '30' }],
    ['缺桶', { cash: 10, gold: 30, bond: 30 }],
    ['多余键', { cash: 10, gold: 30, bond: 30, equity: 30, other: 0 }],
    ['和不为 100', { cash: 10, gold: 30, bond: 30, equity: 31 }],
    ['非有限数', { cash: 10, gold: 30, bond: 30, equity: Number.NaN }],
    ['负值', { cash: -10, gold: 40, bond: 30, equity: 40 }],
  ]
  for (const [label, weights] of cases) {
    const request = build()
    request.stage.exposure.basketWeights = weights
    const result = prepareS1(request, { now: NOW })
    assert.ok(assertSafeFailure(result).includes('S1_STAGE_EXPOSURE_WEIGHTS_INVALID'), label)
    assert.equal(result.prepared, undefined, label)
  }
  // 含小数的权重合法；穿透件必须与敞口镜像，因此正例同时改写两侧。
  const decimals = build()
  decimals.stage.exposure.basketWeights = { cash: 12.5, gold: 27.5, bond: 30, equity: 30 }
  const mirrored = recordValue(decimals, 'pp/lookthrough.json')
  mirrored.evidence.basketWeights = { cash: 12.5, gold: 27.5, bond: 30, equity: 30 }
  repin(decimals, 'pp/lookthrough.json', mirrored)
  assert.deepEqual(prepareS1(decimals, { now: NOW }).codes, [])
})

test('阶段引用槽位：绑定件可省略；显式 null 与必需件缺失一律拒收', () => {
  const omitted = build()
  assert.deepEqual(prepareS1(omitted, { now: NOW }).codes, [])

  const nullBinding = build()
  nullBinding.stage.accountPolicyBinding = null
  assert.ok(assertSafeFailure(prepareS1(nullBinding, { now: NOW })).includes('S1_STAGE_POLICY_BINDING_NULL_NOT_ALLOWED'))

  const nullLookthrough = build()
  nullLookthrough.stage.exposure.lookthrough = null
  assert.ok(assertSafeFailure(prepareS1(nullLookthrough, { now: NOW })).includes('S1_STAGE_LOOKTHROUGH_NULL_NOT_ALLOWED'))

  const nullBatch = build()
  nullBatch.stage.execution.batchLedger = null
  assert.ok(assertSafeFailure(prepareS1(nullBatch, { now: NOW })).includes('S1_STAGE_EXECUTION_BATCHLEDGER_NULL_NOT_ALLOWED'))

  const withBinding = build({ policyBinding: true })
  const prepared = prepareS1(withBinding, { now: NOW })
  assert.deepEqual(prepared.codes, [])
  const stageValue = JSON.parse(text(prepared.prepared.stageInput.bytes))
  assert.equal(stageValue.accountPolicyBinding.path, 'pp/account-policy-binding.json')

  const drift = build({ policyBinding: true })
  const value = recordValue(drift, 'pp/account-policy-binding.json')
  value.evidence.stageConfirmationSha256 = shaText('anon-drift')
  repin(drift, 'pp/account-policy-binding.json', value)
  assert.ok(assertSafeFailure(prepareS1(drift, { now: NOW }))
    .includes('S1_STAGE_POLICY_BINDING_EVIDENCE_BINDING_MISMATCH'))
})

test('阶段子证据必须是真实信封：假空对象、异种 kind 与容器类型不符一律拒收', () => {
  const fake = pinContent(build(), 'pp/coverage.json', json({}))
  assert.ok(assertSafeFailure(prepareS1(fake, { now: NOW })).includes('S1_STAGE_EVIDENCE_ENVELOPE_INVALID'))

  const wrongKind = repin(build(), 'pp/coverage.json', envelopeOf('batch_ledger', []))
  assert.ok(assertSafeFailure(prepareS1(wrongKind, { now: NOW })).includes('S1_STAGE_EVIDENCE_KIND_MISMATCH'))

  const foreignKind = repin(build(), 'pp/funding-links.json', envelopeOf('batch_ledger', []))
  assert.ok(assertSafeFailure(prepareS1(foreignKind, { now: NOW })).includes('S1_STAGE_EVIDENCE_KIND_MISMATCH'))

  const wrongContainer = repin(build(), 'pp/coverage.json', envelopeOf('complete_execution_coverage', []))
  assert.ok(assertSafeFailure(prepareS1(wrongContainer, { now: NOW })).includes('S1_STAGE_EVIDENCE_CONTENT_INVALID'))

  const arrayAsObject = repin(build(), 'pp/batch-ledger.json', envelopeOf('batch_ledger', { anon: 'not-an-array' }))
  assert.ok(assertSafeFailure(prepareS1(arrayAsObject, { now: NOW })).includes('S1_STAGE_EVIDENCE_CONTENT_INVALID'))

  const linksAsObject = repin(build(), 'pp/funding-links.json', envelopeOf('funding_links', { anon: 'not-an-array' }))
  assert.ok(assertSafeFailure(prepareS1(linksAsObject, { now: NOW })).includes('S1_STAGE_EVIDENCE_CONTENT_INVALID'))

  const riskAsArray = repin(build(), 'pp/market-risk.json', envelopeOf('market_risk', []))
  assert.ok(assertSafeFailure(prepareS1(riskAsArray, { now: NOW })).includes('S1_STAGE_EVIDENCE_CONTENT_INVALID'))
})

test('阶段子证据交叉绑定：active_config 的 hash 与 version、stage_confirmation 与 selectedStage、scope_lookthrough 与 exposure', () => {
  const hashDrift = build()
  const wrongHash = shaText('anon-wrong-config-hash')
  hashDrift.stage.activeStrategyConfig.configHash = wrongHash
  repin(hashDrift, 'pp/strategy-config.json', envelopeOf('active_config', {
    version: 1, configHash: wrongHash, config: { anon: 'active-strategy-config' },
    terminalWeights: { ...WEIGHTS }, state: 'active', template: 'v5_balanced',
  }))
  assert.ok(assertSafeFailure(prepareS1(hashDrift, { now: NOW })).includes('S1_STAGE_CONFIG_EVIDENCE_HASH_MISMATCH'))

  const versionDrift = build()
  versionDrift.stage.activeStrategyConfig.version = 2
  assert.ok(assertSafeFailure(prepareS1(versionDrift, { now: NOW })).includes('S1_STAGE_CONFIG_EVIDENCE_BINDING_MISMATCH'))

  const confirmationDrift = build()
  confirmationDrift.stage.selectedStage.policyVersion = 2
  assert.ok(assertSafeFailure(prepareS1(confirmationDrift, { now: NOW }))
    .includes('S1_STAGE_CONFIRMATION_EVIDENCE_BINDING_MISMATCH'))

  const exposureDrift = build()
  exposureDrift.stage.exposure.accountTotal = '100001'
  assert.ok(assertSafeFailure(prepareS1(exposureDrift, { now: NOW })).includes('S1_STAGE_LOOKTHROUGH_EXPOSURE_MISMATCH'))

  const weightsDrift = build()
  weightsDrift.stage.exposure.accountWeights = { cash: 20, gold: 20, bond: 30, equity: 30 }
  assert.ok(assertSafeFailure(prepareS1(weightsDrift, { now: NOW })).includes('S1_STAGE_LOOKTHROUGH_EXPOSURE_MISMATCH'))
})

test('L2 文件集层：只凭记录字节与资格原件即可生成清单与 inputFiles', () => {
  const request = build()
  const result = prepareS1(request, { now: NOW })
  assert.deepEqual(result.codes, [])
  assert.deepEqual(result.layers, { stageInput: true, planningInput: true, fileSet: true, authorized: false })
  const manifest = result.prepared.manifest
  assert.equal(sha(manifest.bytes), manifest.sha256)
  const value = JSON.parse(text(manifest.bytes))
  assert.equal(value.schemaVersion, 'fams.sb-fixed-planning.v1')
  assert.equal(value.entries.length, 1)
  assert.equal(value.entries[0].registry, null)
  assert.equal(value.entries[0].input.sha256, result.prepared.planningInput.sha256)
  assert.equal(value.entries[0].pp.sha256, result.prepared.stageInput.sha256)
  assert.equal(value.files.some((row) => row.path === GEN.manifest.path), false)
  assert.ok(result.prepared.inputFiles.some((row) => row.path === GEN.manifest.path))
  for (const code of ['S1_SOURCE_DECLARATION_MISSING', 'S1_CONTROL_PREDICATE_MISSING', 'S1_CONTROL_PROVENANCE_MISSING',
    'S1_ENGINE_INPUT_NOT_PINNED', 'S1_EXPECTED_INPUT_NOT_PINNED']) {
    assert.ok(result.gaps.includes(code), code)
  }
  assert.equal(result.available, false)
  // 有 provenance 但尚未固定未知摘要：只列缺口，不要求外部先覆盖，也不阻断已生成的文件集。
  const unpinned = prepareS1(build({ control: true }), { now: NOW })
  assert.deepEqual(unpinned.codes, [])
  assert.deepEqual(unpinned.layers, { stageInput: true, planningInput: true, fileSet: true, authorized: false })
  for (const code of ['S1_PROVENANCE_INPUT_NOT_PINNED', 'S1_PROVENANCE_PP_NOT_PINNED', 'S1_PROVENANCE_SOURCE_SET_NOT_PINNED']) {
    assert.ok(unpinned.gaps.includes(code), code)
  }
})

test('L3 完整层：声明与包外锚点齐备后零缺口，交接必须走真 P28 且不收任何注入', async (t) => {
  const { request, prepared } = complete(REAL)
  assert.deepEqual(prepared.codes, [])
  assert.deepEqual(prepared.gaps, [])
  assert.deepEqual(prepared.warnings, [])
  assert.equal(prepared.available, false)
  assert.deepEqual(prepared.layers, { stageInput: true, planningInput: true, fileSet: true, authorized: false })
  const handover = await finalizeS1(request, prepared)
  const codes = assertSafeFailure(handover)
  t.diagnostic('真 P28 实际拒收码: ' + codes.join(','))
  assert.ok(codes.every((code) => code.startsWith('S1_P28_')), codes.join(','))
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, prepared, { now: NOW })), ['S1_FINALIZE_INJECTION_REJECTED'])
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, prepared, { validator: () => ({ ok: true, planning: [] }) })),
    ['S1_FINALIZE_INJECTION_REJECTED'])
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, prepared, { synthetic: true })), ['S1_FINALIZE_INJECTION_REJECTED'])
})

test('风险链：缺决策仍生成但准入硬拒；缺净值只给冻结警示；腿哈希不一致如实指出', async () => {
  // 缺决策：不阻断未授权分项摘要生成，但仍标明不可用，最终核验与准入硬拒。
  const missingDecision = prepareS1(build({ advice: false }), { now: NOW })
  assert.deepEqual(missingDecision.codes, [])
  assert.ok(missingDecision.gaps.includes('S1_CURRENT_ADVICE_RISK_DECISION_MISSING'))
  assert.equal(missingDecision.available, false)
  assert.ok(missingDecision.prepared.stageInput !== null)
  assert.ok(missingDecision.prepared.planningInput !== null)
  const undecided = complete(REAL, { advice: false })
  const undecidedCodes = assertSafeFailure(await finalizeS1(undecided.request, undecided.prepared))
  assert.ok(undecidedCodes.includes('S1_FINALIZE_CURRENT_ADVICE_RISK_DECISION_MISSING'), undecidedCodes.join(','))

  const frozen = prepareS1(build({ adviceNav: false }), { now: NOW })
  assert.deepEqual(frozen.codes, [])
  assert.ok(frozen.warnings.includes('S1_CURRENT_ADVICE_RISK_NAV_FROZEN'))
  assert.equal(frozen.gaps.includes('S1_CURRENT_ADVICE_RISK_NAV_FROZEN'), false)
  assert.equal(frozen.available, false)
  const frozenFacts = JSON.parse(text(frozen.prepared.planningInput.bytes)).facts
  assert.equal('actualAccountNav' in frozenFacts.risk, false)

  const { request, prepared } = complete(REAL, { adviceNav: false })
  assert.deepEqual(prepared.gaps, [])
  assert.ok(prepared.warnings.includes('S1_CURRENT_ADVICE_RISK_NAV_FROZEN'))
  const codes = assertSafeFailure(await finalizeS1(request, prepared))
  assert.ok(codes.every((code) => code.startsWith('S1_P28_')), codes.join(','))

  const legsDrift = build({ adviceLegsSha256: shaText('anon-drift') })
  assert.ok(assertSafeFailure(prepareS1(legsDrift, { now: NOW })).includes('S1_BINDING_DRIFT_CURRENT_ADVICE_LEGS'))
})

test('严格 JSON、混域与篡改：畸形一律稳定拒收', () => {
  const target = 'pp/coverage.json'
  assert.ok(assertSafeFailure(prepareS1(pinContent(build(), target, enc('{"a":1,"a":2}')), { now: NOW }))
    .includes('S1_RECORD_CONTENT_NOT_CONTROL_JSON'))
  assert.ok(assertSafeFailure(prepareS1(pinContent(build(), target, enc(String.fromCharCode(0xfeff) + '{"a":1}')), { now: NOW }))
    .includes('S1_RECORD_CONTENT_NOT_CONTROL_JSON'))

  const mixed = reseal(build(), (view) => {
    view.parsed.get('qualification/engine-output.json').scope.basketId = 'anon-other-basket'
  })
  assert.ok(assertSafeFailure(prepareS1(mixed, { now: NOW })).includes('S1_IDENTITY_RECORD_SCOPE_MISMATCH'))

  const engineNoScope = reseal(build(), (view) => { delete view.parsed.get('qualification/engine-output.json').scope })
  assert.ok(assertSafeFailure(prepareS1(engineNoScope, { now: NOW })).includes('S1_IDENTITY_ENGINE_SCOPE_MISMATCH'))

  const tampered = build()
  tampered.records[0].content = enc(text(tampered.records[0].content) + ' ')
  assert.ok(assertSafeFailure(prepareS1(tampered, { now: NOW })).includes('S1_RECORD_DIGEST_MISMATCH'))

  const bytesCase = build()
  bytesCase.records[0].bytes += 1
  assert.ok(assertSafeFailure(prepareS1(bytesCase, { now: NOW })).includes('S1_RECORD_BYTES_MISMATCH'))

  const badFact = pinContent(build(), 'facts/quotes.json', json({
    schemaVersion: 'fams.sb-fixed-fact.v1', scope: SCOPE,
    fact: { instrumentId: INSTRUMENT_ID, price: '1.50', kind: 'close', observedAt: at(-5), publishedAt: at(-4), sessionId: 'anon-session' },
  }))
  assert.ok(assertSafeFailure(prepareS1(badFact, { now: NOW })).includes('S1_PLANNING_QUOTE_INVALID'))
})

test('重复与别名：路径、引用、声明行与回执用途一律拒收', () => {
  const duplicatePath = build()
  duplicatePath.records.push({ ...duplicatePath.records[0] })
  assert.ok(assertSafeFailure(prepareS1(duplicatePath, { now: NOW })).includes('S1_RECORD_PATH_DUPLICATE'))

  const alias = build()
  alias.records.push({ ...alias.records[0], path: 'pp/alias.json' })
  assert.ok(assertSafeFailure(prepareS1(alias, { now: NOW })).includes('S1_RECORD_REF_ALIAS'))

  const duplicateRow = build({ source: true })
  editDeclaration(duplicateRow, (value) => { value.inputFiles.push({ ...value.inputFiles[0] }) })
  assert.ok(assertSafeFailure(prepareS1(duplicateRow, { now: NOW })).includes('S1_SOURCE_DECLARATION_FILE_DUPLICATE'))

  const duplicatePurpose = reseal(build(), (view) => {
    view.parsed.get('checks/research.json').evidence.purpose = 'implementation'
  })
  assert.ok(assertSafeFailure(prepareS1(duplicatePurpose, { now: NOW })).includes('S1_QUALIFICATION_CHECK_PURPOSE_DUPLICATE'))
})

test('路径：越界、绝对、反斜杠、冒号、控制符与非规范锚点一律拒收', () => {
  const cases = [
    '../escape.json',
    '/abs.json',
    'pp' + String.fromCharCode(92) + 'bad.json',
    'pp:bad.json',
    'pp/' + String.fromCharCode(7) + 'bad.json',
  ]
  for (const path of cases) {
    const request = build()
    request.records[0].path = path
    assert.ok(assertSafeFailure(prepareS1(request, { now: NOW })).includes('S1_PATH_RECORD_REJECTED'), path)
  }
  const rootCase = build({ source: true })
  rootCase.source.root = ROOT + '/../root'
  assert.ok(assertSafeFailure(prepareS1(rootCase, { now: NOW })).includes('S1_PATH_ROOT_NOT_CANONICAL'))

  const insideCase = build({ source: true })
  insideCase.source.declarationPath = ROOT + '/declaration.json'
  assert.ok(assertSafeFailure(prepareS1(insideCase, { now: NOW })).includes('S1_PATH_DECLARATION_INSIDE_ROOT'))

  const predicateCase = build({ control: true, source: true })
  predicateCase.control.predicate.path = ROOT + '/predicate.json'
  assert.ok(assertSafeFailure(prepareS1(predicateCase, { now: NOW })).includes('S1_PATH_PREDICATE_INSIDE_ROOT'))

  const generatedCase = build()
  generatedCase.generated.stageInput.path = '../stage.json'
  assert.ok(assertSafeFailure(prepareS1(generatedCase, { now: NOW })).includes('S1_PATH_GENERATED_STAGEINPUT_REJECTED'))

  const distinctCase = build({ control: true, source: true })
  distinctCase.control.predicate.path = DECLARATION_PATH
  assert.ok(assertSafeFailure(prepareS1(distinctCase, { now: NOW })).includes('S1_PATH_NOT_DISTINCT'))
})

test('注入：未知字段、原型键、合成来源与非 JSON 控制件一律拒收', () => {
  const scopeUnknown = build()
  scopeUnknown.scope.extra = 1
  assert.ok(assertSafeFailure(prepareS1(scopeUnknown, { now: NOW })).includes('S1_REQUEST_SCOPE_FIELD_UNKNOWN'))

  const recordUnknown = build()
  recordUnknown.records[0].extra = 1
  assert.ok(assertSafeFailure(prepareS1(recordUnknown, { now: NOW })).includes('S1_REQUEST_RECORD_FIELD_UNKNOWN'))

  const injected = JSON.parse('{"schemaVersion":"fams.s1-generation-request.v1","__proto__":{"polluted":true}}')
  assert.ok(assertSafeFailure(prepareS1(injected, { now: NOW })).includes('S1_REQUEST_FIELD_UNKNOWN'))
  assert.equal(({}).polluted, undefined)

  const synthetic = editProvenance(build({ control: true }), (value) => { value.inputKind = 'synthetic_control' })
  assert.ok(assertSafeFailure(prepareS1(synthetic, { now: NOW })).includes('S1_CONTROL_SYNTHETIC_REJECTED'))

  const notJson = build({ control: true })
  const raw = enc('not-json')
  notJson.control.provenance.content = raw
  notJson.control.provenance.bytes = raw.length
  notJson.control.provenance.sha256 = sha(raw)
  assert.ok(assertSafeFailure(prepareS1(notJson, { now: NOW })).includes('S1_CONTROL_PROVENANCE_NOT_CONTROL_JSON'))

  assert.deepEqual(assertSafeFailure(prepareS1(null, { now: NOW })), ['S1_REQUEST_NOT_OBJECT'])
})

test('假前向豁免：无证据或与 predicate 冲突一律不放行', () => {
  const conflict = reseal(build({ control: true }), (view) => {
    const binding = view.parsed.get('qualification/binding.json')
    binding.forwardNotApplicableEvidence = binding.implementationReceipt
  })
  assert.ok(assertSafeFailure(prepareS1(conflict, { now: NOW })).includes('S1_QUALIFICATION_FORWARD_EXEMPTION_CONFLICT'))

  const flipped = reseal(build({ control: true }), (view) => { view.predicate.forwardRequirement = 'not_applicable' })
  assert.ok(assertSafeFailure(prepareS1(flipped, { now: NOW })).includes('S1_QUALIFICATION_FORWARD_EXEMPTION_CONFLICT'))

  const unproven = reseal(build({ control: true }), (view) => {
    view.predicate.forwardRequirement = 'not_applicable'
    view.parsed.get('qualification/original-contract.json').forwardRequirement = 'not_applicable'
    view.parsed.get('qualification/binding.json').forwardReceipt = null
    view.parsed.get('checks/forward.json').evidence.purpose = 'forward_not_applicable'
  })
  expectGap(prepareS1(unproven, { now: NOW }), 'S1_QUALIFICATION_FORWARD_NOT_APPLICABLE_EVIDENCE_MISSING')
})

test('绑定漂移：predicate、合同、回执、清单与独立期望不一致一律拒收', () => {
  const resultDrift = build({ control: true })
  const resultValue = recordValue(resultDrift, 'qualification/result.json')
  resultValue.predicateSha256 = shaText('anon-drift')
  repin(resultDrift, 'qualification/result.json', resultValue)
  assert.ok(assertSafeFailure(prepareS1(resultDrift, { now: NOW })).includes('S1_BINDING_DRIFT_RESULT_PREDICATE'))

  const contractDrift = build({ control: true })
  const contract = recordValue(contractDrift, 'qualification/original-contract.json')
  contract.forwardRequirement = 'not_applicable'
  repin(contractDrift, 'qualification/original-contract.json', contract)
  assert.ok(assertSafeFailure(prepareS1(contractDrift, { now: NOW })).includes('S1_BINDING_DRIFT_ORIGINAL_CONTRACT'))

  const provenanceContract = editProvenance(build({ control: true }), (value) => {
    value.originalContract.sha256 = shaText('anon-drift')
  })
  assert.ok(assertSafeFailure(prepareS1(provenanceContract, { now: NOW }))
    .includes('S1_BINDING_DRIFT_PROVENANCE_ORIGINAL_CONTRACT'))

  const slotDrift = build()
  const binding = recordValue(slotDrift, 'qualification/binding.json')
  binding.researchReceipt = binding.implementationReceipt
  repin(slotDrift, 'qualification/binding.json', binding)
  assert.ok(assertSafeFailure(prepareS1(slotDrift, { now: NOW })).includes('S1_BINDING_DRIFT_RECEIPT_PURPOSE'))

  const checkDrift = build()
  const resultChecks = recordValue(checkDrift, 'qualification/result.json')
  resultChecks.checks[0].artifact = { ref: 'anon-ref-unknown', path: 'checks/unknown.json', sha256: shaText('anon-drift') }
  repin(checkDrift, 'qualification/result.json', resultChecks)
  assert.ok(assertSafeFailure(prepareS1(checkDrift, { now: NOW })).includes('S1_BINDING_DRIFT_RESULT_CHECK'))

  const engineDrift = editProvenance(build({ control: true }), (value) => {
    value.entries[0].engine = { ref: 'anon-ref-other', path: 'qualification/other.json', sha256: shaText('anon-drift') }
  })
  assert.ok(assertSafeFailure(prepareS1(engineDrift, { now: NOW })).includes('S1_BINDING_DRIFT_PROVENANCE_ENGINE'))

  const anchorDrift = editProvenance(build({ control: true }), (value) => {
    value.entries[0].checks[0].original = { ref: 'anon-ref-other', path: 'receipts/other.json', sha256: shaText('anon-drift') }
  })
  assert.ok(assertSafeFailure(prepareS1(anchorDrift, { now: NOW })).includes('S1_BINDING_DRIFT_PROVENANCE_CHECK'))

  const expectedDrift = build()
  const bindingExpected = recordValue(expectedDrift, 'qualification/binding.json')
  bindingExpected.independentExpected = expectedDrift.qualification.engine
  repin(expectedDrift, 'qualification/binding.json', bindingExpected)
  assert.ok(assertSafeFailure(prepareS1(expectedDrift, { now: NOW })).includes('S1_BINDING_DRIFT_INDEPENDENT_EXPECTED'))

  const sameArtifact = build()
  sameArtifact.qualification.expected = sameArtifact.qualification.engine
  assert.ok(assertSafeFailure(prepareS1(sameArtifact, { now: NOW })).includes('S1_QUALIFICATION_INDEPENDENT_EXPECTED_REQUIRED'))
})

test('交接：生成物、清单、摘要、inputFiles 以及外部 pin 与记录文件被换一律拒收', async () => {
  const { request, prepared } = complete(REAL)
  const artifact = structuredClone(prepared)
  artifact.prepared.stageInput.bytes[0] = artifact.prepared.stageInput.bytes[0] ^ 1
  assert.ok(assertSafeFailure(await finalizeS1(request, artifact)).includes('S1_BINDING_DRIFT_ARTIFACT'))

  const manifest = structuredClone(prepared)
  manifest.prepared.manifest = null
  assert.ok(assertSafeFailure(await finalizeS1(request, manifest)).includes('S1_BINDING_DRIFT_MANIFEST'))

  const digest = structuredClone(prepared)
  digest.prepared.verificationDigest = shaText('anon-drift')
  assert.ok(assertSafeFailure(await finalizeS1(request, digest)).includes('S1_BINDING_DRIFT_DIGEST'))

  const files = structuredClone(prepared)
  files.prepared.inputFiles = files.prepared.inputFiles.slice(1)
  assert.ok(assertSafeFailure(await finalizeS1(request, files)).includes('S1_BINDING_DRIFT_INPUT_FILES'))

  assert.deepEqual(assertSafeFailure(await finalizeS1(request, { ok: true, prepared: {} })), ['S1_FINALIZE_PREPARED_INVALID'])

  const noControl = build({ base: REAL })
  const noControlPrepared = prepareS1(noControl, { now: REAL })
  assert.deepEqual(assertSafeFailure(await finalizeS1(noControl, noControlPrepared)), ['S1_FINALIZE_CONTROL_MISSING'])

  const pinSwap = structuredClone(request)
  pinSwap.control.provenance.sha256 = shaText('anon-drift')
  assert.ok(assertSafeFailure(await finalizeS1(pinSwap, prepared))
    .includes('S1_FINALIZE_CONTROL_PROVENANCE_DIGEST_MISMATCH'))

  const declarationSwap = structuredClone(request)
  declarationSwap.source.declarationSha256 = shaText('anon-drift')
  assert.ok(assertSafeFailure(await finalizeS1(declarationSwap, prepared))
    .includes('S1_FINALIZE_SOURCE_DECLARATION_DIGEST_MISMATCH'))

  const fileSwap = structuredClone(request)
  const target = fileSwap.records.find((row) => row.path === 'facts/quotes.json')
  target.content = enc(text(target.content) + ' ')
  assert.ok(assertSafeFailure(await finalizeS1(fileSwap, prepared)).includes('S1_FINALIZE_RECORD_DIGEST_MISMATCH'))
})

test('不可用阶段单独覆盖：缺口只汇总、不误报可用，也不自签资格', () => {
  const unavailable = prepareS1(build({ qualification: false }), { now: NOW })
  assert.equal(unavailable.available, false)
  assert.equal(unavailable.layers.authorized, false)
  assert.deepEqual(unavailable.codes, [])
  for (const code of unavailable.gaps) assert.match(code, CODE)
  for (const code of unavailable.warnings) assert.match(code, CODE)
  assert.match(unavailable.prepared.verificationDigest, HEX64)
  const keys = Object.keys(unavailable).sort()
  assert.deepEqual(keys, ['available', 'codes', 'gaps', 'layers', 'nextGate', 'ok', 'prepared', 'unverified', 'warnings'])
  for (const code of unavailable.unverified) assert.ok(code.startsWith('S1_UNVERIFIED_'))
  assert.equal(S1_CONTRACT.strategyKey, 'permanent_portfolio')
  assert.equal(S1_CONTRACT.requiredUse, 'manual_plan')
  assert.equal(S1_CONTRACT.stageId, 'S1_CONSERVATIVE_REBUILD')
  assert.equal(S1_CONTRACT.factSchema, 'fams.sb-fixed-fact.v1')
})

// 原件直组入口的请求：去掉 stage，用 planning.sourceRefs 的 ref 字符串数组替代 artifacts。
const toSources = (request) => {
  const out = {
    schemaVersion: request.schemaVersion,
    scope: request.scope,
    records: request.records,
    planning: {
      meta: request.planning.meta,
      sourceRefs: Object.fromEntries(Object.entries(request.planning.artifacts)
        .map(([key, rows]) => [key, rows.map((row) => row.ref)])),
    },
    generated: request.generated,
  }
  for (const key of ['source', 'declaration', 'qualification', 'control']) {
    if (request[key] !== undefined && request[key] !== null) out[key] = request[key]
  }
  return out
}

test('原件直组：与手填 stage 的详细调用产出逐字节一致，记录顺序调换不串', () => {
  const detailed = build()
  const expected = prepareS1(detailed, { now: NOW })
  assert.deepEqual(expected.codes, [])
  const sources = toSources(detailed)
  const actual = prepareS1FromSources(sources, { now: NOW })
  assert.deepEqual(actual.codes, [])
  assert.deepEqual(actual.gaps, expected.gaps)
  assert.deepEqual(actual.layers, expected.layers)
  assert.equal(actual.available, false)
  for (const key of ['stageInput', 'planningInput', 'manifest']) {
    assert.equal(actual.prepared[key].sha256, expected.prepared[key].sha256, key)
    assert.equal(Buffer.compare(Buffer.from(actual.prepared[key].bytes), Buffer.from(expected.prepared[key].bytes)), 0, key)
  }
  assert.equal(actual.prepared.verificationDigest, expected.prepared.verificationDigest)
  assert.deepEqual(actual.prepared.inputFiles, expected.prepared.inputFiles)

  const reordered = prepareS1FromSources({ ...sources, records: [...sources.records].reverse() }, { now: NOW })
  assert.deepEqual(reordered.codes, [])
  assert.equal(reordered.prepared.stageInput.sha256, expected.prepared.stageInput.sha256)
  assert.equal(reordered.prepared.planningInput.sha256, expected.prepared.planningInput.sha256)
  assert.equal(reordered.prepared.verificationDigest, expected.prepared.verificationDigest)
  assert.deepEqual(reordered.prepared.inputFiles, expected.prepared.inputFiles)

  // 实例键按 instanceIdSchema：idSchema 或 legacy 前缀加 24 位小写十六进制。
  const legacy = build({ scope: { instanceId: 'legacy:' + 'ab'.repeat(12) } })
  assert.deepEqual(prepareS1FromSources(toSources(legacy), { now: NOW }).codes, [])
  const badInstance = build({ scope: { instanceId: 'legacy:zz' } })
  assert.ok(assertSafeFailure(prepareS1FromSources(toSources(badInstance), { now: NOW })).includes('S1_SCOPE_FIELD_INVALID'))
})

test('原件直组：错关联、重复 kind、未知件、混域、缺件、双供、歧义与乱码一律拒收，未授权绝不放行', () => {
  const base = toSources(build())
  const ready = prepareS1FromSources(base, { now: NOW })
  assert.deepEqual(ready.codes, [])
  assert.equal(ready.available, false)
  assert.equal(ready.layers.authorized, false)

  const dual = { ...base, stage: build().stage }
  assert.ok(assertSafeFailure(prepareS1FromSources(dual, { now: NOW })).includes('S1_SOURCES_STAGE_NOT_ACCEPTED'))

  const dualArtifacts = { ...base, planning: { ...base.planning, artifacts: build().planning.artifacts } }
  assert.ok(assertSafeFailure(prepareS1FromSources(dualArtifacts, { now: NOW })).includes('S1_SOURCES_ARTIFACTS_NOT_ACCEPTED'))

  const injected = { ...base, synthetic: true }
  assert.ok(assertSafeFailure(prepareS1FromSources(injected, { now: NOW })).includes('S1_SOURCES_REQUEST_FIELD_UNKNOWN'))

  const missingRef = structuredClone(base)
  missingRef.planning.sourceRefs.quotes = ['anon-ref-missing']
  assert.ok(assertSafeFailure(prepareS1FromSources(missingRef, { now: NOW })).includes('S1_SOURCES_REF_MISSING'))

  const missingKind = structuredClone(base)
  missingKind.records.find((row) => row.path === 'pp/batch-ledger.json').role = 'reference_only'
  assert.ok(assertSafeFailure(prepareS1FromSources(missingKind, { now: NOW })).includes('S1_SOURCES_KIND_MISSING'))

  const duplicateKind = structuredClone(base)
  duplicateKind.records.push({ ...duplicateKind.records.find((row) => row.path === 'pp/batch-ledger.json'),
    path: 'pp/batch-ledger-copy.json' })
  assert.ok(assertSafeFailure(prepareS1FromSources(duplicateKind, { now: NOW })).includes('S1_SOURCES_KIND_DUPLICATE'))

  const unknownKind = build()
  repin(unknownKind, 'pp/market-risk.json', envelopeOf('anon_unknown_kind', { anon: 'unknown' }))
  assert.ok(assertSafeFailure(prepareS1FromSources(toSources(unknownKind), { now: NOW })).includes('S1_SOURCES_KIND_UNKNOWN'))

  const mixed = reseal(build(), (view) => { view.parsed.get('pp/market-risk.json').scope.basketId = 'anon-other-basket' })
  assert.ok(assertSafeFailure(prepareS1FromSources(toSources(mixed), { now: NOW }))
    .includes('S1_SOURCES_EVIDENCE_ENVELOPE_INVALID'))

  const garbled = build()
  const target = garbled.records.find((row) => row.path === 'pp/coverage.json')
  target.content = enc('{"a":1,"a":2}')
  target.bytes = target.content.length
  target.sha256 = sha(target.content)
  assert.ok(assertSafeFailure(prepareS1FromSources(toSources(garbled), { now: NOW }))
    .includes('S1_SOURCES_EVIDENCE_ENVELOPE_INVALID'))

  const crossType = structuredClone(base)
  crossType.planning.sourceRefs.quotes = ['anon-ref-pp/coverage.json']
  assert.ok(assertSafeFailure(prepareS1FromSources(crossType, { now: NOW })).includes('S1_PLANNING_REF_ROLE_INVALID'))

  const ambiguous = structuredClone(base)
  ambiguous.records.push({ ...ambiguous.records[0], path: 'pp/ambiguous.json' })
  assert.ok(assertSafeFailure(prepareS1FromSources(ambiguous, { now: NOW })).includes('S1_SOURCES_REF_AMBIGUOUS'))
})

test('原件直组交接：仍走真 P28，注入一律拒收', async (t) => {
  const { request, prepared } = complete(REAL)
  const sources = toSources(request)
  const handover = await finalizeS1FromSources(sources, prepared)
  const codes = assertSafeFailure(handover)
  t.diagnostic('原件直组真 P28 实际拒收码: ' + codes.join(','))
  assert.ok(codes.every((code) => code.startsWith('S1_P28_')), codes.join(','))
  assert.deepEqual(assertSafeFailure(await finalizeS1FromSources(sources, prepared, { now: NOW })),
    ['S1_FINALIZE_INJECTION_REJECTED'])
  assert.deepEqual(assertSafeFailure(await finalizeS1FromSources({ ...sources, stage: request.stage }, prepared)),
    ['S1_SOURCES_STAGE_NOT_ACCEPTED'])
})

test('verificationDigest 绑定外部 pin：单换路径或同换控制字节与摘要都在交接前拒绝', async () => {
  const { request, prepared } = complete(REAL)
  const cases = [
    ['source.root', (req) => { req.source.root = '/anon/s1/other-root' }],
    ['predicate.path', (req) => { req.control.predicate.path = '/anon/s1/control/predicate-2.json' }],
    ['provenance.path', (req) => { req.control.provenance.path = '/anon/s1/control/provenance-2.json' }],
  ]
  for (const [label, mutate] of cases) {
    const swapped = structuredClone(request)
    mutate(swapped)
    const codes = assertSafeFailure(await finalizeS1(swapped, prepared))
    assert.ok(codes.includes('S1_BINDING_DRIFT_DIGEST'), label + ': ' + codes.join(','))
    assert.equal(codes.some((code) => code.startsWith('S1_P28_')), false, label)
  }
  // 同时换控制字节与摘要（内部自洽）：仍须在交接前拒绝；新增或更换外件后必须重做 prepare。
  const contentSwap = structuredClone(request)
  const value = provenanceOf(contentSwap)
  value.entries[0].engineProducerRef = 'anon-engine-producer-2'
  writeProvenance(contentSwap, value)
  const codes = assertSafeFailure(await finalizeS1(contentSwap, prepared))
  assert.ok(codes.includes('S1_BINDING_DRIFT_DIGEST'), codes.join(','))
  assert.equal(codes.some((code) => code.startsWith('S1_P28_')), false)
  const redone = prepareS1(contentSwap, { now: REAL })
  assert.deepEqual(redone.codes, [])
  assert.notEqual(redone.prepared.verificationDigest, prepared.prepared.verificationDigest)
  // L1 仍可无外件生成。
  const l1 = prepareS1(build({ qualification: false }), { now: NOW })
  assert.deepEqual(l1.codes, [])
  assert.match(l1.prepared.verificationDigest, HEX64)
})

test('交接前稠密逐项校验：空项、稀疏数组、多余键与角色被改一律固定原因码且不抛异常', async () => {
  const { request, prepared } = complete(REAL)
  const nullRow = structuredClone(prepared)
  nullRow.prepared.inputFiles[0] = null
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, nullRow)), ['S1_FINALIZE_PREPARED_INVALID'])

  const sparse = structuredClone(prepared)
  delete sparse.prepared.inputFiles[1]
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, sparse)), ['S1_FINALIZE_PREPARED_INVALID'])

  const extraKey = structuredClone(prepared)
  extraKey.prepared.inputFiles[0].extra = 1
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, extraKey)), ['S1_FINALIZE_PREPARED_INVALID'])

  const badRole = structuredClone(prepared)
  badRole.prepared.inputFiles[0].role = 'not-a-role'
  assert.deepEqual(assertSafeFailure(await finalizeS1(request, badRole)), ['S1_FINALIZE_PREPARED_INVALID'])

  const roleDrift = structuredClone(prepared)
  roleDrift.prepared.stageInput.role = 'receipt'
  const codes = assertSafeFailure(await finalizeS1(request, roleDrift))
  assert.ok(codes.includes('S1_BINDING_DRIFT_ARTIFACT'), codes.join(','))
  assert.equal(codes.some((code) => code.startsWith('S1_P28_')), false)
})

test('缺 schemaVersion 的详细输入与原件直组输入一律拒收', () => {
  const detailed = build()
  delete detailed.schemaVersion
  assert.ok(assertSafeFailure(prepareS1(detailed, { now: NOW })).includes('S1_REQUEST_SCHEMA_MISSING'))
  const sources = toSources(build())
  delete sources.schemaVersion
  assert.ok(assertSafeFailure(prepareS1FromSources(sources, { now: NOW })).includes('S1_SOURCES_SCHEMA_MISSING'))
})
