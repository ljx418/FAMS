import assert from 'node:assert/strict'
import { chmodSync, existsSync, linkSync, mkdirSync, symlinkSync, unlinkSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { loadNormalSources, normalPlanningKey, planningInputSourceHash, type ArtifactRef, type FilePin, type PlanningPin, type PlanningScope,
  type SourcePin } from '../../src/platform/account-context/normalSources.js'
import { registerNormalAccountApplication } from '../../src/platform/account-context/normalRegistration.js'
import { sha256 } from '../../src/platform/strategy-release/validate.js'
import { readRelease } from '../../src/platform/strategy-release/reader.js'
import { projectObservations, type AccountObservation } from '../../src/platform/account-context/accountObservations.js'
import { bindNormalMcpGrant, composePlatformWorkflow } from '../../src/services/investment-workflow/platformWorkflowComposition.js'
import { publicPortfolioMcpHttpRouter } from '../../src/mcp/portfolioHttp.js'
import { PUBLIC_PORTFOLIO_MCP_TOOL_NAMES } from '../../src/mcp/publicPortfolioServer.js'
import { portfolioMcpAuthService, type PortfolioMcpPrincipal } from '../../src/services/mcp/portfolioMcpAuthService.js'
import { prisma } from '../../src/db/prisma.js'
import { AccountRepository, emptyContext, type AccountContext } from '../../src/platform/account-context/repository.js'
import { servePlatformCandidateFrontend } from '../../src/routes/platformWorkflow.js'
import { executionBoundary, hash } from '../../src/platform/account-context/contracts.js'
import { instanceView, listInstances } from '../../src/platform/account-context/instances.js'
import { accountFactSources, evaluatePlanning, type PlanningSources } from '../../src/platform/account-context/industryEtfAdapter.js'
import { projectAccountRisk } from '../../src/platform/account-context/accountRisk.js'
import { makeCandidateFixture } from './verify-two-strategy-decisions.js'
import { adoptSyntheticLegacySlices } from './sb-transition-fixture.js'
import { ALIPAY_CONSERVATIVE_TRANSITION_POLICY } from '../../src/services/allocation/alipayAllocationStrategy.js'
import type { AccountReservation } from '../../src/platform/account-context/coreSwingContracts.js'
import { validateCurrentPpStage, validatePpPurchases } from '../../src/platform/account-context/ppStageEvidence.js'
import type { PlatformRuntime } from '../../src/platform/account-context/platformUseCases.js'
import type { PlatformPrincipal } from '../../src/services/investment-workflow/twoStrategyApplicationService.js'
import { verifyNormalTransportControls } from './verify-sb-normal-transport.js'
import { checkQuoteEvidence } from '../../src/services/market-data/quoteEvidence.js'
import { applyPortfolioExecutionEvent } from '../../src/services/allocation/portfolioExecutionState.js'
import { independentFundingClaimSchema,ppFundingBridgeClaimSchema,transitionPolicySchema,transitionEventSchema,transitionDirectiveSchema,lotProfitClaimSchema,lotRootSchema } from '../../src/platform/account-context/transitionContracts.js'
import {transitionCashMaterialHash,transitionFillKey,lotPhysicalKey} from '../../src/platform/account-context/transitionPlanning.js'
import type {TransitionObligation} from '../../src/platform/account-context/accountTransition.js'

if (process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1')
  throw Error('ISOLATION_REQUIRED')
const legacyOnly = process.argv.includes('--legacy-addon-only')
const coreOnly = process.argv.includes('--normal-core-only')
const quoteOnly = process.argv.includes('--attachment-etf-only')
const readbackOnly = process.argv.includes('--readback-only')
const databaseFile = legacyOnly ? '/work/candidate/legacy-addon.db' : '/work/candidate/test.db'
if (process.env.DATABASE_URL !== 'file:' + databaseFile || process.env.FAMS_SQLITE_DATABASE_PATH !== databaseFile)
  throw Error('DISPOSABLE_DATABASE_REQUIRED')

const declarationPath = '/repo/normal-assembly-observation-use.json'
const bytes = legacyOnly || coreOnly || readbackOnly || quoteOnly ? Buffer.from(JSON.stringify({
  consumerPrincipal: 'synthetic-legacy-addon', allowedAccountIds: ['synthetic-legacy-account'],
})) : readFileSync(declarationPath)
const declaration = JSON.parse(bytes.toString())
const principalId: string = declaration.consumerPrincipal
const accounts: string[] = declaration.allowedAccountIds
const pin: SourcePin = { root: '/repo/inputs', declarationPath, declarationBytes: bytes.length, declarationSha256: sha256(bytes),
  expectedPrincipalId: principalId, expectedAccountIds: accounts, requiredUse: 'observe_account' }
const principal = { principalId, accountIds: new Set(accounts), scopes: new Set(['platform:read', 'platform:write']) }
const token = 'isolated-observation-token'
const httpToken = 'fams_mcp_isolated-observe-test-only'
const headers = { authorization: 'Bearer ' + token }
let instant = new Date('2026-11-27T15:00:00Z')
const clock = () => instant
const app = Fastify({ logger: false })
const client = new Client({ name: 'sb-normal-assembly-verifier', version: '1' })
const stdio = new Client({ name: 'sb-normal-assembly-stdio-verifier', version: '1' })
const checks: string[] = []
const check = (name: string, ok: boolean) => { assert.ok(ok, name); checks.push(name) }
const observationRoute = '/api/v1/platform-workflow/v2/observations'
let routes: string[] = []
let tools: string[] = []
let stdioTools: string[] = []
let storage: Record<string, unknown> = {}
app.addHook('onRoute', route => { routes.push(`${route.method} ${route.url}`) })

const fixedAt = '2026-11-22T11:00:00Z'
const fixedUntil = '2026-11-22T11:10:00Z'
const fixedFrom = '2026-01-01T00:00:00Z'
const poolMembers = [{ symbol: '510300', market: 'CN', cluster: 'fixture', effectiveFrom: fixedFrom, effectiveUntil: null }]
const originalPool = { schemaVersion: 'fams.sb-fixture-etf-pool.v1', members: poolMembers }
const originalPoolSha = sha256(JSON.stringify(originalPool))

type QuoteVariant = 'quote-close' | 'quote-nav' | 'quote-no-session' | 'quote-wrong-session' | 'quote-break'
  | 'quote-closed' | 'quote-future' | 'quote-unpublished' | 'quote-reversed' | 'quote-five' | 'quote-five-plus' | 'quote-zero'
  | 'quote-submillisecond-publication' | 'quote-submillisecond-order' | 'quote-ambiguous-session'
type Variant = QuoteVariant | 'valid' | 'missing-check' | 'negative-check' | 'engine-replaced' | 'scope-replaced' | 'registry-digest-swapped' | 'unsupported-formula'
  | 'pp-transaction-daily' | 'pp-transaction-monthly' | 'pp-bonds-asymmetric' | 'pp-bonds-unexplained' | 'pp-bonds-balanced' | 'pp-policy-redemption' | 'pp-unreasoned-redemption'
  | 'pp-free-cash' | 'wrong-window' | 'wrong-run' | 'wrong-input-set' | 'same-evaluator' | 'pp-early-stage' | 'pp-missing-prior'
  | 'pp-recalculated' | 'pp-lookthrough-changed' | 'pp-drop-coverage' | 'pp-wrong-bucket' | 'pp-voided'
  | 'pp-closed-late' | 'pp-fifth-in-progress' | 'pp-missing-sell-calendar' | 'pp-missing-buy-calendar' | 'pp-holiday' | 'pp-expected-only' | 'pp-wrong-stage' | 'pp-missing-shares' | 'pp-exact-drift' | 'pp-cash-floor' | 'pp-gold-blocked'
  | 'pp-changed-account-total' | 'pp-monthly-limit' | 'pp-daily-limit' | 'pp-19-day-spacing' | 'pp-fee-missing'
const isBonds = (variant: Variant) => variant.startsWith('pp-bonds-')
const isRedemption = (variant: Variant) => variant === 'pp-policy-redemption' || variant === 'pp-unreasoned-redemption'

function fixturePpLegs(variant: Variant) {
  const primary = { id: 'fixture-pp-buy', instrumentId: 'asset-1', holdingId: null, allocationSliceId: null,
    direction: 'buy', quantity: '10', price: '10', fee: '0', amount: '100', sourceRef: 'fixed-engine' }
  if (isRedemption(variant)) return [{ ...primary, id: 'fixture-pp-sell',
    instrumentId: variant === 'pp-policy-redemption' ? 'asset-2' : 'asset-1',
    direction: 'sell', holdingId: 'holding-1', allocationSliceId: 'slice-1' }]
  if (variant !== 'pp-bonds-balanced') return [primary]
  return [{ ...primary, quantity: '6', amount: '60' }, { ...primary, id: 'fixture-pp-buy-other', instrumentId: 'asset-3',
    quantity: '3', amount: '30' }]
}

function makePlanningBundle(scope: PlanningScope, snapshotId: string, variant: Variant, label = 'default'): PlanningPin {
  const parent = '/work/candidate/fixed-control-' + scope.strategyKey + '-' + variant + '-' + label
  const root = parent + '/source'
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const pins: FilePin[] = []
  const add = (ref: string, role: FilePin['role'], value: unknown): ArtifactRef => {
    const bytes = Buffer.from(JSON.stringify(value)), path = ref + '.json', digest = sha256(bytes)
    writeFileSync(root + '/' + path, bytes, { mode: 0o400, flag: 'wx' })
    pins.push({ path, bytes: bytes.length, sha256: digest, role })
    return { ref, path, sha256: digest }
  }
  const { strategyKey, releaseId, ruleSha256, registrySha256 } = scope
  const isPp = strategyKey === 'permanent_portfolio'
  const release = { strategyKey, releaseId, ruleSha256, registrySha256 }
  const purposes = ['implementation', 'research', 'human_acceptance', isPp ? 'forward_not_applicable' : 'forward'] as const
  const requiredChecks: Array<{ id: string; formulaRef: string; evidenceKind: string; ruleVersion: string }>
    = purposes.map(purpose => ({ id: purpose, formulaRef: 'scoped-receipt-accepted-v1', evidenceKind: 'receipt', ruleVersion: '1' }))
  if (!isPp) requiredChecks.push({ id: 'economic', formulaRef: variant === 'unsupported-formula' ? 'unbound-formula' : 'etf-net-cagr-gte15-mdd-lte10-v1',
    evidenceKind: 'etf_annualized_and_drawdown', ruleVersion: '1' })
  const predicate = { schemaVersion: 'fams.sb-qualification-predicate.v1', ...release,
    forwardRequirement: isPp ? 'not_applicable' : 'required', requiredChecks }
  const predicateBytes = Buffer.from(JSON.stringify(predicate))
  const predicatePath = parent + '/predicate.json'
  writeFileSync(predicatePath, predicateBytes, { mode: 0o400, flag: 'wx' })
  const predicateSha256 = sha256(predicateBytes)
  const originalContract = add('original-contract', 'receipt', predicate)
  const receipts = new Map(purposes.map(purpose => [purpose, add('receipt-' + purpose, 'receipt', {
    schemaVersion: 'fams.sb-scoped-manual-plan-receipt.v1', scope, purpose, runId: 'synthetic-source-run',
    disposition: 'accepted', use: 'manual_plan', validFrom: fixedFrom, validUntil: fixedUntil, markets: ['CN'],
  })]))
  const originalRun = variant === 'wrong-run' ? 'other-run' : 'synthetic-source-run'
  const metrics = { annualizedPercent: variant === 'negative-check' ? 10 : 15, maxDrawdownPercent: 10,
    performanceBasis: 'net_after_cost', windowFrom: variant === 'wrong-window' ? '2024-02-01T00:00:00Z' : '2024-01-01T00:00:00Z', windowUntil: '2026-01-01T00:00:00Z' }
  const economic = !isPp ? add('synthetic-economic-original', 'receipt', { schemaVersion: 'fams.sb-etf-economic-receipt.v1',
    scope, runId: originalRun, ...metrics }) : null
  const checks = requiredChecks.map(rule => {
    const artifact = add('check-' + rule.id, 'check_evidence', {
      schemaVersion: 'fams.sb-fixed-check-evidence.v1', scope, checkId: rule.id, formulaRef: rule.formulaRef, ruleVersion: rule.ruleVersion,
      evidenceKind: rule.evidenceKind, evidenceAt: fixedAt, effectiveFrom: fixedFrom, effectiveUntil: fixedUntil, allowedMarkets: ['CN'],
      runId: rule.id === 'economic' ? originalRun : 'synthetic-source-run',
      evidence: rule.id === 'economic' ? { type: 'etf_annualized_and_drawdown', ...metrics, original: economic }
        : { type: 'receipt', outcome: 'accepted', use: 'manual_plan', purpose: rule.id, original: receipts.get(rule.id as typeof purposes[number]) },
    })
    return { id: rule.id, status: 'passed', artifact }
  })
  const result = add('predicate-result', 'predicate_result', { schemaVersion: 'fams.sb-qualification-result.v1',
    scope, predicateSha256, status: 'passed', checks: variant === 'missing-check' ? checks.slice(0, -1) : checks })
  const fact = (ref: string, fact: unknown) => add(ref, 'planning_input', { schemaVersion: 'fams.sb-fixed-fact.v1', scope, fact })
  const metadata = { instrumentId: 'asset-1', symbol: isPp ? (isBonds(variant) ? '020045' : '002611') : '510300', assetType: isPp ? 'fund' : 'ETF',
    quantityScale: 0, lotSize: '1', market: 'CN', currency: 'CNY' }
  const sameDay = 'synthetic-2026-11-22', etfClose = '2026-11-22T11:01:00Z'
  const quote = { instrumentId: 'asset-1', price: isPp ? '10' : variant === 'quote-zero' ? '0' : '6',
    kind: variant === 'quote-close' ? 'close' : variant === 'quote-nav' ? 'nav' : 'quote',
    observedAt: variant === 'quote-five' ? '2026-11-22T10:55:00Z' : variant === 'quote-five-plus' ? '2026-11-22T10:54:59.999Z'
      : variant === 'quote-submillisecond-order' ? '2026-11-22T10:59:59.9999Z'
      : variant === 'quote-break' || variant === 'quote-closed' ? '2026-11-22T10:59:00Z'
      : variant === 'quote-future' || variant === 'quote-reversed' ? '2026-11-22T11:00:00.001Z' : fixedAt,
    publishedAt: variant === 'quote-unpublished' || variant === 'quote-future' ? '2026-11-22T11:00:00.001Z'
      : variant === 'quote-submillisecond-publication' ? '2026-11-22T11:00:00.0009Z'
      : variant === 'quote-submillisecond-order' ? '2026-11-22T10:59:59.9991Z'
      : variant === 'quote-break' || variant === 'quote-closed' ? '2026-11-22T10:59:00Z' : fixedAt,
    sessionId: isPp ? '2026-11-22' : variant === 'quote-wrong-session' ? 'synthetic-other-session' : sameDay,
  }
  const terms = { instrumentId: 'asset-1', feeAmount: '0', settlement: 'known', cooling: 'known', maxSlippageBps: 0 }
  const risk = { snapshotId, missingDimensions: [], withinLimits: true, projectedMaximumLossPercent: 4 }
  const instrumentRef = fact('instrument-asset-1', { ...metadata, effectiveFrom: fixedFrom, effectiveUntil: null })
  const quoteRef = fact('quote-asset-1', quote), termsRef = fact('terms-asset-1', terms), riskRef = fact('risk', risk)
  const calendar = fact('calendar-cn', { market: 'CN', asOf: fixedAt, validUntil: fixedUntil, latestCompleteSession: '2026-11-20',
    tradingIntervals: isPp ? [{ opensAt: fixedAt, closesAt: fixedUntil }]
      : [
        ...(variant === 'quote-ambiguous-session' ? [{ sessionId: sameDay, opensAt: '2026-11-22T10:58:00Z', closesAt: '2026-11-22T11:02:00Z' }] : []),
        ...(variant === 'quote-break' ? [{ sessionId: sameDay, opensAt: '2026-11-22T10:54:00Z', closesAt: '2026-11-22T10:59:30Z' }] : []),
        { ...(variant === 'quote-no-session' ? {} : { sessionId: sameDay }),
          opensAt: variant === 'quote-break' ? fixedAt : '2026-11-22T10:54:00Z', closesAt: variant === 'quote-closed' ? fixedAt : etfClose },
      ] })
  const heldMetadata = { ...metadata, instrumentId: 'asset-2', symbol: '009725' }
  const heldRef = isPp ? fact('instrument-asset-2', { ...heldMetadata, effectiveFrom: fixedFrom, effectiveUntil: null }) : null
  const secondary = { ...metadata, instrumentId: 'asset-3', symbol: '014086' }
  const second = isPp && isBonds(variant) ? fact('instrument-asset-3', { ...secondary, effectiveFrom: fixedFrom, effectiveUntil: null }) : null
  const inputArtifacts = { instruments: [instrumentRef, ...(heldRef ? [heldRef] : []), ...(second ? [second] : [])], quotes: [quoteRef],
    executionTerms: [termsRef], risk: [riskRef], calendars: [calendar] }
  const facts = { ...release, accountId: scope.accountId, snapshotHash: scope.snapshotHash, policyHash: scope.policyHash,
    instanceScope: { instanceId: scope.instanceId, basketId: scope.basketId, policyHash: scope.policyHash, snapshotHash: scope.snapshotHash,
      assignmentHash: scope.assignmentHash, basketTotal: isPp ? '10000' : '160' },
    asOf: fixedAt, expiresAt: fixedUntil, latestCompleteSession: '2026-11-20', qualificationId: 'synthetic-normal-' + hash(scope).slice(0, 20),
    sourceSha256: variant === 'wrong-input-set' ? hash('unverified-input-set') : planningInputSourceHash(inputArtifacts),
    instruments: [{ ...metadata, sourceSha256: instrumentRef.sha256 },
      ...(heldRef ? [{ ...heldMetadata, sourceSha256: heldRef.sha256 }] : []),
      ...(second ? [{ ...secondary, sourceSha256: second.sha256 }] : [])], quotes: [{ ...quote, sourceSha256: quoteRef.sha256 }],
    executionTerms: [{ ...terms, evidenceRef: termsRef.ref }], risk: { ...risk, evidenceRefs: [riskRef.ref] },
  }
  const input = add('planning-input', 'planning_input', { schemaVersion: 'fams.sb-fixed-planning-input.v1', scope, facts,
    artifacts: inputArtifacts })
  const leg = { id: isPp ? 'fixture-pp-buy' : 'fixture-etf-buy', instrumentId: 'asset-1',
    holdingId: null, allocationSliceId: null, direction: 'buy',
    quantity: '10', price: isPp ? '10' : '6', fee: '0', amount: isPp ? '100' : '60', sourceRef: 'fixed-engine' }
  const basketWeights = variant === 'pp-exact-drift' ? { cash: 10, gold: 17, bond: 45.5, equity: 27.5 }
    : { cash: 40, gold: 15, bond: 25, equity: 20 }
  const output = { inputHash: scope.snapshotHash, ruleSha256, registrySha256,
    portfolio: isPp ? { accountTotal: '10000', currentWeights: basketWeights } : null }
  const engine = add('fixed-engine', 'engine_output', { schemaVersion: 'fams.sb-fixed-engine-output.v1',
    scope: variant === 'scope-replaced' ? { ...scope, instanceId: 'other-instance' } : scope,
    planningInputSha256: input.sha256, emittedAt: fixedAt, output: { ...output, legs: isPp ? fixturePpLegs(variant) : [
      variant === 'engine-replaced' ? { ...leg, quantity: '9', amount: '54' } : leg,
    ] } })
  const evaluatorRef = variant === 'same-evaluator' ? 'fixture-engine' : 'independent-fixture-calculation'
  const expected = add('external-fixture-expected', 'expected', { schemaVersion: 'fams.sb-fixed-planning-expected.v1',
    scope, evaluatorRef, evaluatedAt: fixedAt, planningInputSha256: input.sha256, blockers: [], risk: facts.risk,
    output: { ...output, legs: isPp ? fixturePpLegs(variant) : [{ id: 'fixture-etf-buy', instrumentId: 'asset-1', holdingId: null,
      allocationSliceId: null, direction: 'buy', quantity: '10', price: isPp ? '10' : '6', fee: '0',
      amount: isPp ? '100' : '60', sourceRef: 'fixed-engine' }] } })
  const binding = add('qualification-binding', 'qualification', {
    schemaVersion: 'fams.sb-qualification-binding.v1', ...release, scope, id: facts.qualificationId, allowedAccounts: [scope.accountId],
    allowedMarkets: ['CN'], allowedCapabilities: ['manual_plan'], validFrom: fixedFrom, validUntil: fixedUntil, status: 'active',
    implementationReceipt: receipts.get('implementation'), researchReceipt: receipts.get('research'), humanResearchAcceptance: receipts.get('human_acceptance'),
    forwardReceipt: receipts.get('forward') ?? null, forwardNotApplicableEvidence: receipts.get('forward_not_applicable') ?? null, independentExpected: expected,
  })
  let registry: ArtifactRef | null = null
  if (!isPp) {
    const original = add('original-etf-pool', 'registry', originalPool)
    registry = add('derived-etf-fixed-pool', 'registry', { schemaVersion: 'fams.sb-fixed-etf-registry.v1', scope,
      original: variant === 'registry-digest-swapped' ? { ...original, sha256: hash(poolMembers) } : original,
      effectiveFrom: fixedFrom, effectiveUntil: null, members: poolMembers })
  }
  const pp = isPp ? makePpEvidence(add, scope, snapshotId, basketWeights, variant) : null
  const provenance = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-planning-provenance.v1', inputKind: 'synthetic_control', predicateSha256, originalContract,
    entries: [{
      scope, checks: requiredChecks.map(rule => ({ id: rule.id, runId: 'synthetic-source-run', evidenceAt: fixedAt,
        original: rule.id === 'economic' ? economic : receipts.get(rule.id as typeof purposes[number]),
        window: rule.id === 'economic' ? ['2024-01-01T00:00:00Z', '2026-01-01T00:00:00Z'] : null })),
      engine, engineProducerRef: 'fixture-engine', emittedAt: fixedAt, expected, independentEvaluatorRef: evaluatorRef,
      evaluatedAt: fixedAt, input, sourceSetSha256: planningInputSourceHash(inputArtifacts), pp, registry,
    }],
  }))
  const provenancePath = parent + '/provenance.json'
  writeFileSync(provenancePath, provenance, { mode: 0o400, flag: 'wx' })
  const manifest = add('manifest', 'source_manifest', { schemaVersion: 'fams.sb-fixed-planning.v1',
    files: [...pins], entries: [{ scope, input, binding, result, engine, expected, registry, pp }] })
  const usage = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: scope.principalId, allowedAccountIds: [scope.accountId],
    allowedActions: ['manual_plan'], issuedAt: fixedFrom, validUntil: fixedUntil, userEvidenceRef: 'synthetic-fixture-only', inputFiles: pins,
  }))
  const declarationPath = parent + '/use.json'
  writeFileSync(declarationPath, usage, { mode: 0o400, flag: 'wx' })
  chmodSync(root, 0o500)
  return { strategyKey, manifest, provenance: { path: provenancePath, sha256: sha256(provenance), bytes: provenance.length }, predicate: { ...release, ref: 'original-predicate', file: {
    path: predicatePath, sha256: predicateSha256, bytes: predicateBytes.length,
  } }, source: { root, declarationPath, declarationBytes: usage.length, declarationSha256: sha256(usage),
    expectedPrincipalId: scope.principalId, expectedAccountIds: [scope.accountId], requiredUse: 'manual_plan' } }
}

function makePpEvidence(add: (ref: string, role: FilePin['role'], value: unknown) => ArtifactRef, scope: PlanningScope, snapshotId: string,
  basketWeights: { cash: number; gold: number; bond: number; equity: number }, variant: Variant) {
  const evidence = (kind: string, value: unknown) => add('pp-' + kind, 'pp_execution', {
    schemaVersion: 'fams.sb-fixed-pp-evidence.v1', scope, kind, evidence: value,
  })
  const config = ALIPAY_CONSERVATIVE_TRANSITION_POLICY, configHash = hash(config)
  const active = evidence('active_config', { configHash, version: 1, config, terminalWeights: { cash: 10, gold: 30, bond: 30, equity: 30 },
    state: 'active', template: 'v5_balanced' })
  const selected = { stageId: variant === 'pp-wrong-stage' ? 'S2_DEFENSIVE_BALANCE' : 'S1_CONSERVATIVE_REBUILD',
    confirmedAt: '2026-11-01T00:00:00+08:00', policyVersion: 1, effectiveFrom: variant === 'pp-early-stage' ? '2026-11-22T11:01:00Z' : '2026-11-01T00:00:00+08:00', effectiveUntil: '2027-02-01T00:00:00+08:00' }
  const confirmation = evidence('stage_confirmation', { ...selected, configHash, terminalAcceptedAt: null })
  const holdings = { snapshotId, asOf: fixedAt, accountTotal: '10000', basketTotal: '10000', accountWeights: basketWeights,
    basketWeights, availableCash: variant === 'pp-cash-floor' ? '1099.99' : variant === 'pp-exact-drift' ? '1000' : '4000' }
  const basketCash = String(basketWeights.cash * 100)
  const sourceSha256 = hash('synthetic-pp-valuation')
  const accountCash = basketCash
  const priorSnapshotHash = hash('pp-prior-snapshot')
  const priorEndpoint = variant === 'pp-missing-prior' ? null : evidence('prior_endpoint', {
    snapshotHash: priorSnapshotHash, asOf: '2026-11-12T01:00:00Z',
    accountTotal: ['pp-changed-account-total', 'pp-recalculated'].includes(variant) ? '9800' : '10000',
  })
  const instruments = [{ instrumentId: 'asset-1', symbol: isBonds(variant) ? '020045' : '002611',
    bucket: isBonds(variant) ? 'bond' : 'gold' },
    { instrumentId: 'asset-2', symbol: '009725', bucket: 'bond' },
    { instrumentId: 'redemption-1', symbol: '009725', bucket: 'bond' }]
  if (isBonds(variant)) instruments.push({ instrumentId: 'asset-3', symbol: '014086', bucket: 'bond' })
  const lookthroughRows = [{ holdingId: 'holding-1', instrumentId: 'asset-2', quantity: '10', basketQuantity: '10',
    version: 1, sourceSha256, amounts: { cash: '0', gold: String(basketWeights.gold * 100 + (variant === 'pp-lookthrough-changed' ? 1 : 0)),
      bond: String(basketWeights.bond * 100), equity: String(basketWeights.equity * 100) } }]

  const net = ['pp-transaction-daily', 'pp-transaction-monthly'].includes(variant) ? 500 : 198
  const rows: Array<[string, string, Record<string, unknown>]> = [
    ['share_opening_observed', '2026-11-12T02:00:00Z', { totalShares: 30, openShares: 20, lockedShares: 10, feeRate: 0.01 }],
    ['redemption_submitted', '2026-11-12T03:00:00Z', { quantity: 20, externalReference: 'synthetic-redemption' }],
    ['actual_fill_confirmed', '2026-11-12T04:00:00Z', { quantity: 20, grossAmount: net + 2, feeAmount: 2 }],
    ['settlement_confirmed', '2026-11-13T03:00:00Z', { grossAmount: net + 2, feeAmount: 2, netAmount: net }],
    ['cooling_started', '2026-11-13T03:01:00Z', { eligibleReviewDate: '2026-11-20T07:00:00Z', minimumCommonTradingDays: 5 }],
    ['cooling_completed', '2026-11-20T07:00:00Z', { commonTradingDaysElapsed: 5 }],
  ]
  if (variant === 'pp-voided') rows.push(['batch_voided', '2026-11-21T07:00:00Z', { reason: 'fixture-voided' }])
  if (variant === 'pp-expected-only') rows.splice(3, 3, ['settlement_in_transit', '2026-11-13T03:00:00Z', { expectedSettlementDate: '2026-11-13T03:00:00Z' }])
  const batches = [{ batchId: 'synthetic-redemption', planId: 'synthetic-previous-plan',
    planVersion: 1, planHash: hash('synthetic-previous-plan'), reviewBatchId: 'original-redemption-review', legId: 'synthetic-old-leg', instrumentId: 'redemption-1', action: 'redeem',
    events: rows.map(([eventType, occurredAt, payload], index) => {
      const evidenceId = 'synthetic-settlement-event-' + index
      return { eventId: evidenceId, sequence: index + 1, occurredAt, recordedAt: occurredAt, publishedAt: occurredAt,
        eventType, evidenceId, payload: { ...payload, evidenceRef: evidenceId } }
    }) }]
  const openShareTerms = evidence('open_share_terms', variant === 'pp-missing-shares' ? [] : [{
    instrumentId: 'asset-1', fund: isBonds(variant) ? '020045' : '002611', channel: 'alipay', market: 'CN', fundCalendar: 'gold-fund', shareClass: 'C', total: '100', open: '100', locked: '0',
    feeAmount: variant === 'pp-fee-missing' ? null : '0', unlockAt: null, asOf: fixedAt, effectiveFrom: fixedFrom, effectiveUntil: fixedUntil,
    ...(isBonds(variant) ? { buyLimit: '100' } : {}),
  }, { instrumentId: 'redemption-1', fund: '009725', channel: 'alipay-sell', market: 'CN-S', fundCalendar: 'income-fund',
    shareClass: 'A', total: '30', open: '20', locked: '10', feeAmount: '2', unlockAt: null,
    asOf: fixedAt, effectiveFrom: fixedFrom, effectiveUntil: fixedUntil },
  ...(isBonds(variant) ? [{ instrumentId: 'asset-3', fund: '014086', channel: 'alipay', market: 'CN', fundCalendar: 'second-bond',
    shareClass: 'A', total: '100', open: '100', locked: '0', feeAmount: '0', unlockAt: null,
    buyLimit: variant === 'pp-bonds-asymmetric' ? '0' : '100',
    asOf: fixedAt, effectiveFrom: fixedFrom, effectiveUntil: fixedUntil }] : []),
  ...(isRedemption(variant) ? [{ instrumentId: 'asset-2', fund: '009725', channel: 'alipay', market: 'CN', fundCalendar: 'income-fund',
    shareClass: 'A', total: '100', open: '100', locked: '0', feeAmount: '0', unlockAt: null,
    asOf: fixedAt, effectiveFrom: fixedFrom, effectiveUntil: fixedUntil }] : [])])
  const completeFrom = '2026-11-01T00:00:00+08:00'
  const priorFixtures = {
    'pp-transaction-daily': { date: '2026-11-22', bucket: 'bond', amount: '201' },
    'pp-transaction-monthly': { date: '2026-11-12', bucket: 'equity', amount: '101' },
    'pp-monthly-limit': { date: '2026-11-12', bucket: 'equity', amount: '200.01' },
    'pp-daily-limit': { date: '2026-11-22', bucket: 'bond', amount: '300.01' },
    'pp-19-day-spacing': { date: '2026-11-03', bucket: 'gold', amount: '1' },
  }
  const previous = Object.hasOwn(priorFixtures, variant) ? priorFixtures[variant as keyof typeof priorFixtures]
    : ['pp-drop-coverage', 'pp-wrong-bucket'].includes(variant) ? { date: '2026-11-12', bucket: 'bond', amount: '10' } : undefined
  const priorBuy = previous ? [{ ...previous, id: 'old-obligation', batchId: 'old-allocated-batch', reviewBatchId: 'original-buy-review',
    instrumentId: 'old-fund', bucket: variant === 'pp-wrong-bucket' ? 'equity' : previous.bucket, state: 'settled',
    fee: '0', fundingKey: hash('other-pp-funding'), reservation: null }] : []
  if (previous) {
    const events = ['purchase_submitted', 'actual_fill_confirmed'].map((eventType, index) => {
      const occurredAt = previous.date + 'T02:00:00Z', evidenceId = 'old-evidence-' + index
      const payload = index === 0 ? { amount: previous.amount, externalReference: 'old-external-ref' }
        : { quantity: '1', grossAmount: previous.amount, feeAmount: '0' }
      return { eventId: 'old-event-' + index, evidenceId, sequence: index + 1, recordedAt: occurredAt,
        publishedAt: occurredAt, occurredAt, eventType, payload: { ...payload, evidenceRef: evidenceId } }
    })
    batches.push({ batchId: 'old-allocated-batch', reviewBatchId: 'original-buy-review', planId: 'old-plan', planVersion: 2, planHash: hash('old-plan'),
      legId: 'old-buy', instrumentId: 'old-fund', action: 'buy', events })
  }
  if (previous) instruments.push({ instrumentId: 'old-fund', symbol: previous.bucket === 'bond' ? '020045' : previous.bucket === 'equity' ? '022430' : '002611', bucket: previous.bucket })
  const lookthrough = evidence('scope_lookthrough', { ...holdings, instruments, rows: lookthroughRows,
    obligationsReconciled: true, currency: 'CNY', valuationSha256: sourceSha256, accountCash, basketCash })
  const plans = batches.map(ledger => {
    const { planId, planVersion, planHash: _hash, events: _events, ...leg } = ledger
    const original = { planId, planVersion, legs: [leg] }
    ledger.planHash = hash(original)
    return original
  })
  const batchLedger = evidence('batch_ledger', batches)
  const originalPlans = evidence('original_plans', plans)
  const independentCash = variant === 'pp-free-cash' ? evidence('independent_free_cash', {
    cashRef: 'synthetic-independent-cash-fund', cashSourceRef: 'synthetic-control', snapshotHash: scope.snapshotHash, asOf: fixedAt, amount: '100',
    excludedRedemptionSourceKeys: batches.filter(row => row.action === 'redeem').map(row =>
      hash(['pp-redemption', row.planId, row.planVersion, row.planHash, row.legId, row.batchId, row.instrumentId])),
    origin: 'independent_available_cash',
  }) : null
  const coverage = evidence('complete_execution_coverage', { from: completeFrom, until: fixedAt, asOf: fixedAt,
    noUnresolved: true, verifiedFreeCash: independentCash ? '100' : '0', freeCashEvidence: independentCash?.ref ?? null, obligations: variant === 'pp-drop-coverage' ? [] : priorBuy })
  const commonSessions = evidence('common_sessions', { from: completeFrom, until: fixedAt, validUntil: fixedUntil, policyCalendar: 'pp-policy',
    sessions: ['16', '17', '18', '19', variant === 'pp-fifth-in-progress' ? '22' : '20'].map((date, index) => ({
      date: '2026-11-' + date, instruments: ['asset-1', 'asset-3', 'redemption-1'],
      calendars: [['channel', 'alipay'], ['channel', 'alipay-sell'], ['market', 'CN'], ['market', 'CN-S'],
        ['fund', 'gold-fund'], ['fund', 'income-fund'], ['fund', 'second-bond'], ['policy', 'pp-policy']]
        .filter(([, id]) => !(variant === 'pp-missing-sell-calendar' && id === 'alipay-sell')
          && !(variant === 'pp-missing-buy-calendar' && id === 'gold-fund'))
        .map(([kind, id]) => ({ kind, id, source: 'synthetic-session-' + id + '-' + date,
          publishedAt: `2026-11-${date}T01:00:00Z`, opensAt: `2026-11-${date}T01:30:00Z`,
          closesAt: `2026-11-${date}T${variant === 'pp-fifth-in-progress' && index === 4 ? '12'
            : variant === 'pp-closed-late' && index === 4 && id === 'CN-S' ? '08' : '07'}:00:00Z`,
          open: !(variant === 'pp-holiday' && index === 4 && id === 'CN-S') })),
    })) })
  const fundingLinks = evidence('funding_links', fixturePpLegs(variant).filter(leg => leg.direction === 'buy').map(leg => ({
    legId: leg.id, reviewBatchId: 'synthetic-current-review', batchId: independentCash ? null : 'synthetic-redemption',
    freeCashEvidence: independentCash?.ref ?? null, usedNet: '0', remainingNet: independentCash ? '0' : String(net),
    amountBasisSnapshotHash: ['pp-changed-account-total', 'pp-missing-prior'].includes(variant) ? priorSnapshotHash : scope.snapshotHash,
    postSettlementExposureHash: independentCash ? null : lookthrough.sha256,
  })))
  const defensiveGaps = isBonds(variant) ? evidence('defensive_product_gaps', {
    lookthroughSha256: lookthrough.sha256, asOf: fixedAt, independentRuleRef: 'fixture-bond-defensive-rule', products: [
      { symbol: '020045', instrumentId: 'asset-1', targetAmount: '100', gap: '100', available: '100', ruleAmount: variant === 'pp-bonds-balanced' ? '60' : '100' },
      { symbol: '014086', instrumentId: 'asset-3', targetAmount: '100', gap: '100', available: variant === 'pp-bonds-asymmetric' ? '0' : '100',
        ruleAmount: variant === 'pp-bonds-balanced' ? '30' : '0' },
    ],
  }) : null
  const marketRisk = evidence('market_risk', { asOf: fixedAt, validUntil: fixedUntil, goldState: variant === 'pp-gold-blocked' ? 'blocked' : 'normal' })
  return add('pp-stage-input', 'pp_execution', { schemaVersion: 'fams.sb-pp-stage-input.v1', scope,
    activeStrategyConfig: { version: 1, configHash, artifact: active }, selectedStage: { ...selected, confirmation },
    exposure: { ...holdings, lookthrough, priorEndpoint }, execution: { asOf: fixedAt, completeFrom, completeUntil: fixedAt,
      batchLedger, originalPlans, openShareTerms, coverage, commonSessions, fundingLinks, marketRisk, freeCash: independentCash, defensiveGaps } })
}

function verifySyntheticPp() {
  const scope: PlanningScope = { principalId: 'synthetic-pp', accountId: 'fixture-pp', basketId: 'basket', instanceId: 'confirmed-instance',
    strategyKey: 'permanent_portfolio', releaseId: 'synthetic-pp-release', ruleSha256: hash('synthetic-pp-rules'), registrySha256: null,
    policyHash: hash('synthetic-confirmed-policy'), snapshotHash: hash('synthetic-pp-snapshot'), assignmentHash: hash('synthetic-pp-assignment') }
  const now = new Date(fixedAt)
  const load = (variant: Variant) => loadNormalSources({ planning: [makePlanningBundle(scope, 'pp-snapshot', variant)], syntheticControl: true }, now).planning
  const positive = load('valid'), pp = [...(positive.verifiedPlanning?.values() ?? [])][0]?.pp
  check('PP imported actual settlement, five common sessions, and confirmed S1', pp?.stage.stageId === 'S1_CONSERVATIVE_REBUILD')
  const bridgeMetadata=[...(positive.verifiedPlanning?.values()??[])][0]?.ppFunding
  check('PP bridge metadata is derived only from the original verified ledger, stage and common-session artifacts',
    bridgeMetadata?.scopeSha256===hash(scope)&&bridgeMetadata.stageInputSha256===pp?.stageInputSha256
      &&bridgeMetadata.redemptions[0]?.identity.fundingKey===pp.purchases[0].fundingKey
      &&bridgeMetadata.redemptions[0]?.net==='198'&&bridgeMetadata.redemptions[0]?.calendar.tradingIntervals.length===5)
  const variants: Array<[Variant, string]> = [
    ['pp-holiday', 'PP_COOLING_INCOMPLETE'], ['pp-expected-only', 'PP_SETTLEMENT_UNPROVEN'], ['pp-wrong-stage', 'PP_STAGE_REVIEW_REQUIRED'],
    ['pp-missing-shares', 'PP_OPEN_SHARES_UNPROVEN'], ['pp-exact-drift', 'PP_NO_EXECUTABLE_GAP'], ['pp-cash-floor', 'PP_CASH_FLOOR'],
    ['pp-gold-blocked', 'PP_GOLD_RISK_LIMIT'], ['pp-changed-account-total', 'PP_STAGE_REVIEW_REQUIRED'],
    ['pp-monthly-limit', 'PP_MONTHLY_RISK_LIMIT'], ['pp-daily-limit', 'PP_DAILY_DEPLOYMENT_LIMIT'],
    ['pp-19-day-spacing', 'PP_BUCKET_BATCH_LIMIT'], ['pp-fee-missing', 'EXECUTION_TERMS_REQUIRED'],
    ['pp-early-stage', 'PP_STAGE_REVIEW_REQUIRED'], ['pp-missing-prior', 'PP_PRIOR_ENDPOINT_REQUIRED'],
    ['pp-lookthrough-changed', 'PP_EXPOSURE_INSUFFICIENT'], ['pp-drop-coverage', 'PP_BATCH_HISTORY_INSUFFICIENT'],
    ['pp-wrong-bucket', 'PP_BATCH_HISTORY_INSUFFICIENT'], ['pp-voided', 'PP_SETTLEMENT_UNPROVEN'],
    ['pp-closed-late', 'PP_COOLING_INCOMPLETE'], ['pp-fifth-in-progress', 'PP_COOLING_INCOMPLETE'],
    ['pp-missing-buy-calendar', 'PP_COOLING_INCOMPLETE'],
    ['pp-bonds-unexplained', 'PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED'], ['pp-unreasoned-redemption', 'PP_REDEMPTION_REASON_REQUIRED'], ['pp-missing-sell-calendar', 'PP_COOLING_INCOMPLETE'],
  ]
  for (const [variant, code] of variants) {
    const result = load(variant)
    check('PP stage fixture rejected ' + variant, result.verifiedPlanning?.size === 0
      && result.planningEntryBlockers?.get(normalPlanningKey(scope))?.includes(code) === true)
  }
  if (!pp) throw Error('PP_FIXTURE_NOT_LOADED')
  const ctx: AccountContext = { ...emptyContext(), policyVersion: 1, policy: { policyId: 'pp-fixture-policy', policyVersion: 1,
    strategyKey: scope.strategyKey, accountId: scope.accountId, basketId: scope.basketId, releaseId: scope.releaseId, policyHash: scope.policyHash,
    activatedAt: pp.stageConfirmedAt, humanReceiptRef: 'synthetic-fixture-confirmation', activeStageId: pp.stage.stageId,
    constraints: { weights: pp.stage.weights, terminalWeights: pp.terminalWeights, driftThresholdPercentagePoints: 3,
      maxSingleAmount: '100', maxBatchAmount: '400', cashCapacity: '4000', maxLossPercent: 20, instrumentCaps: [],
      frequency: 'manual', ruleSha256: scope.ruleSha256, registrySha256: null } },
    snapshot: { schemaVersion: 'fams.account-snapshot.v1', snapshotId: 'pp-snapshot', principalId: scope.principalId,
      accountId: scope.accountId, accountGroup: 'alipay', currency: 'CNY', asOf: fixedAt, recordedAt: fixedAt,
      sourceSetSha256: hash('synthetic-source'), holdings: [], pendingOrders: [], confirmedInputReceiptRef: 'synthetic-confirmed',
      cash: { availableAmount: '4000', frozenAmount: '0', inTransitAmount: '0', asOf: fixedAt, sourceRef: 'synthetic-cash' } },
  }
  check('PP rejects same total without matching original basket and valuation', validateCurrentPpStage(ctx, pp, now, '10000') === 'PP_EXPOSURE_INSUFFICIENT')
  for (const variant of ['pp-bonds-balanced', 'pp-bonds-asymmetric', 'pp-policy-redemption', 'pp-free-cash'] as const) {
    const positive = load(variant)
    if (positive.verifiedPlanning?.size !== 1) process.stderr.write('PP_CONTROL_' + variant + ':'
      + [...(positive.planningEntryBlockers?.values() ?? [])].flat().join(',') + '\n')
    check('PP authorizes independently evidenced ' + variant, positive.verifiedPlanning?.size === 1)
  }
  check('PP fresh input may recalculate after older baseline change exceeds 1%', load('pp-recalculated').verifiedPlanning?.size === 1)
  const source = { ...pp.purchases[0], bucket: 'bond' as const, remainingNet: '145' }
  const coverage = { id: 'partial-coverage', batchId: 'old-broker-batch', reviewBatchId: source.reviewBatchId, instrumentId: source.instrumentId,
    date: source.date, bucket: source.bucket, amount: '20', fee: '0', fundingKey: source.fundingKey, state: 'committed' as const,
    reservation: { reservationId: 'partial-reservation', legId: source.legId } }
  const confirmed = { ...pp, capacity: { ...pp.capacity, old: [coverage] } }
  const leg: AccountReservation['legs'][number] = { id: source.legId, instrumentId: source.instrumentId, direction: 'buy',
    holdingId: null, allocationSliceId: null, fee: '0', price: '10', quantity: '6', amount: '60', sourceRef: 'fixture-partial-plan' }
  const reservation: AccountReservation = { id: 'partial-reservation', runId: 'fixture-partial-run', status: 'submitted',
    remainingCash: '60', remainingCashByLeg: { [source.legId]: '60' }, submittedLegs: [source.legId], legs: [leg],
    filledQuantities: {}, settledQuantities: {}, appliedFillIds: [], cancelledLegs: [], createdAt: fixedAt, ppPurchases: [source] }
  check('PP capacity counts an external 20 plus 40 uncovered exactly once',
    validatePpPurchases(ctx, confirmed, [{ source, gross: '100', fee: '0' }], [reservation], [], now, 4000n) === null
    && validatePpPurchases(ctx, confirmed, [{ source, gross: '106', fee: '0' }], [reservation], [], now, 4000n) === 'PP_FUNDING_CAPACITY_EXCEEDED')
  check('PP per-instrument cap recognizes the shared review ID across original execution batches',
    validatePpPurchases(ctx, confirmed, [{ source: { ...source, remainingNet: '500' }, gross: '245', fee: '0' }],
      [reservation], [], now, 4000n) === 'PP_INSTRUMENT_BATCH_LIMIT')
  check('PP confirmed stage becomes invalid at the actual Shanghai stage rollover',
    validateCurrentPpStage(ctx, pp, new Date('2027-02-01T00:00:00+08:00'), '10000') === 'PP_STAGE_REVIEW_REQUIRED')
}

function verifySealedReader() {
  const parent = '/work/candidate/sb-sealed-reader-control', releaseRoot = parent + '/release'
  mkdirSync(releaseRoot, { mode: 0o700, recursive: true })
  const identity = { programId: 'synthetic-series', strategyKey: 'industry_etf_rotation_cn' as const, releaseId: 'synthetic-release', runId: 'synthetic-run' }
  const save = (directory: string, path: string, value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value))
    writeFileSync(directory + '/' + path, bytes, { mode: 0o400, flag: 'wx' })
    return { path, bytes: bytes.length, sha256: sha256(bytes) }
  }
  const source = save(releaseRoot, 'source.json', { synthetic: 'source-original' })
  const receipt = save(releaseRoot, 'receipt.json', { synthetic: 'read-only' })
  const material = { ...identity, dataAsOf: fixedAt, researchConclusion: 'negative', qualificationValidUntil: null,
    summary: 'Synthetic sealed historical result', limitations: ['No decision authority'], evidenceRefs: ['receipt.json'] }
  const result = save(releaseRoot, 'result.json', { schemaVersion: 'fams.sealed-result.v1', ...material })
  const sourceManifestSha256 = source.sha256, acceptanceReceiptSha256 = receipt.sha256, parentManifestSha256 = null
  const manifest = save(releaseRoot, 'manifest.json', { schemaVersion: 'fams.sealed-release.v1',
    ...identity, sourceManifestSha256, acceptanceReceiptSha256, parentManifestSha256,
    files: [{ ...source, role: 'source_manifest' }, { ...receipt, role: 'acceptance_receipt' }, { ...result, role: 'result' }],
  })
  const authorization = save(parent, 'authorization.json', { schemaVersion: 'fams.release-consumption.v1',
    authorizationId: 'fixed-reader-authority', userEvidenceRef: 'synthetic-ref', authorizedBy: 'synthetic-user',
    consumerPrincipal: 'synthetic-reader', consumerProgram: 'FAMS_PLATFORM_P1', ...identity, manifestSha256: manifest.sha256,
    acceptanceReceiptSha256, parentManifestSha256, scope: ['read_result', 'read_evidence'], issuedAt: fixedFrom, validUntil: fixedUntil,
  })
  const expected = save(parent, 'expected.json', { schemaVersion: 'fams.p1.expected.v1', approvedBy: 'synthetic-human',
    userEvidenceRef: 'synthetic-ref', manifestSha256: manifest.sha256, sourceManifestSha256, acceptanceReceiptSha256,
    projection: { schemaVersion: 'fams.p1.read-result.v1', ...material, manifestSha256: manifest.sha256,
      sourceManifestSha256, acceptanceReceiptSha256, qualificationEvaluatedAt: fixedAt, consumptionMode: 'read_only',
      manualPlanningAllowed: false, ...executionBoundary, blockers: ['P1_READ_ONLY_SCOPE', 'QUALIFICATION_NOT_ATTESTED', 'RESEARCH_NOT_QUALIFIED'],
    } })
  const request = { releaseRoot, authorizationPath: parent + '/' + authorization.path, expectedDtoPath: parent + '/' + expected.path,
    anchor: { ...identity, manifestSha256: manifest.sha256, sourceManifestSha256, acceptanceReceiptSha256, parentManifestSha256,
      authorizationSha256: authorization.sha256, expectedDtoSha256: expected.sha256, consumerPrincipal: 'synthetic-reader', evaluationAt: fixedAt,
    } }
  const output = readRelease(request, new Date(fixedAt))
  check('sealed reader retains its original read-only negative-research DTO', output.dto.manualPlanningAllowed === false
    && output.dto.researchConclusion === 'negative')
  save(releaseRoot, 'extraneous.json', {})
  assert.throws(() => readRelease(request, new Date(fixedAt)), /FILE_SET_INVALID/)
  checks.push('sealed reader still rejects extra package files')
}

function verifyObservationProjection() {
  const sourcePrincipal = 'synthetic-observation-source'
  const base = (label: 'alipay' | 'tonghuashun', extra = false) => {
    const accountId = 'fixture-' + label, rowId = 'holding-row-' + label, captureId = 'capture-' + label
    const assetId = 'asset-' + label, positionId = 'position-' + label, snapshotId = 'snap-' + label
    const holdings = label === 'alipay' ? { marketValue: 30, symbol: '020045', costAmount: '25', costAmountBasis: 'total_cost_cny' }
      : { marketValue: 60, symbol: '510300', quantity: 10, availableQuantity: 10, frozenQuantity: 0, avgCost: 5, currentPrice: 6 }
    const values: Record<string, unknown> = { accountId, ...holdings, name: 'non-projected reference' }
    if (extra) values.unknownConsumedKey = 123
    const times = { observedAsOf: fixedAt, recordedAt: fixedAt }
    const columns = { quantity: 'quantity', sellableQuantity: 'availableQuantity', frozenQuantity: 'frozenQuantity',
      marketValue: 'marketValue', averageCost: 'avgCost', price: 'currentPrice', symbol: 'symbol',
      ...(label === 'alipay' ? { costAmount: 'costAmount' } : {}) }
    const fields = Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, {
      value: values[column!] ?? null, sourceColumn: 'ScreenshotCaptureRow.fieldsJson.' + column, sourceRowId: rowId,
    }]))
    const mapped = { fieldMappedHoldingsFromBaseSnapshot: [{ ...times, rowId, assetId, sourceSnapshotIds: [snapshotId],
      sourcePositionIds: [positionId], fields }], strictSnapshotIssued: false }
    const packet = { current: { accountGroup: label, principalId: sourcePrincipal, sourceAccountId: accountId, currentFeeRate: null,
      latestConfirmedCapture: { id: captureId, userId: sourcePrincipal, createdAt: Date.parse(fixedAt), status: 'confirmed' },
      userCurrentConfirmation: { authority: 'user_conversation_instruction', reference: 'synthetic-shape',
        confirmedLocalDate: '2026-11-27', inTransitObservation: 'none', pendingOrdersObservation: 'none', brokerVerified: false },
      captureFieldRows: [{ ...times, rowId, assetId, rowType: 'holding', values },
        { ...times, rowId: 'summary-' + label, assetId: null, rowType: 'account_summary', values: { accountId, availableCash: 10 } }] },
    linkedAssets: [{ id: assetId, exchange: 'CN', currency: 'CNY', symbol: holdings.symbol }],
    linkedPositionRows: [{ id: positionId, userId: sourcePrincipal, assetId }],
    linkedPositionSnapshots: [{ id: snapshotId, userId: sourcePrincipal, assetId, positionId, sourceCaptureId: captureId }],
    captureLinkedOrderObservations: [], captureLinkedTransactions: [] }
    return { mapped, packet }
  }
  const project = (variant: 'valid' | 'missing-member' | 'extra-field' | 'bad-window' | 'ignore-reference') => {
    const files = new Map<string, { pin: FilePin; bytes: Buffer }>()
    const save = (path: string, value: unknown, role: FilePin['role']) => {
      const bytes = Buffer.from(JSON.stringify(value))
      const pin = { path, role, bytes: bytes.length, sha256: sha256(bytes) }
      files.set(path, { pin, bytes })
      return pin
    }
    const a = base('alipay', variant === 'extra-field'), b = base('tonghuashun')
    if (variant === 'ignore-reference') Object.assign(a.packet, { holdingCaptures: { value: 'ignored variation' } })
    save('alipay.json', a.packet, 'observation')
    save('tonghuashun.json', b.packet, 'observation')
    const common = { userId: sourcePrincipal, version: 1, status: 'stored', createdAt: fixedAt, contractHash: hash('fixture-policy') }
    save('policies-and-assignments.json', { managedStrategyVersions: [], investmentPolicyVersions: [
      { ...common, id: 'shared', contractJson: '{}' },
      { ...common, id: 'account-specific', contractJson: JSON.stringify({ accountId: 'fixture-alipay' }) },
    ] }, 'observation')
    for (const path of ['volatility-execution.json', 'canonical-bars.json', 'strategy-state-selected.json']) save(path, {}, 'reference_only')
    const members = Object.fromEntries([...files].filter(([file]) => variant !== 'missing-member' || file !== 'canonical-bars.json')
      .map(([file, { pin }]) => [file, { bytes: pin.bytes, sha256: pin.sha256 }]))
    const until = '2026-11-22T11:01:00Z'
    const manifest = save('manifest.json', { schema: 'fams.sb.current-source-return.v1', readOnly: true,
      db: { queryOnly: true, consistentTransaction: true }, files: members,
      readWindowUtc: variant === 'bad-window' ? [until, fixedAt] : [fixedAt, until],
      scope: { principalId: sourcePrincipal, accountGroups: ['alipay', 'tonghuashun'] } }, 'source_manifest')
    save('partial-mapping.json', { schema: 'fams.sb.current-source-partial-mapping.v1', baseManifestSha256: manifest.sha256,
      transactionsAreSeparate: true, supplementalReadWindowUtc: [until, '2026-11-22T11:02:00Z'],
      accounts: { alipay: a.mapped, tonghuashun: b.mapped } }, 'observation')
    return projectObservations(files, { consumerPrincipal: sourcePrincipal, allowedAccountIds: ['fixture-alipay', 'fixture-tonghuashun'],
      userEvidenceRef: 'synthetic-fixture' }, Date.parse(fixedUntil), new Date('2026-11-22T11:03:00Z'))
  }
  const values = [...project('valid').values()].map(row => row.value)
  check('v1 observation projects only evidenced total cost and declared policy visibility', values[0].holdings[0].costAmount.value === '25'
    && values[1].holdings[0].costAmount.value === null && values[1].holdings[0].unitCost.value === '5'
    && values[0].policies.map(policy => policy.appliesTo).join(',') === 'principal,account'
    && values[1].policies.map(policy => policy.appliesTo).join(',') === 'principal')
  const changed = [...project('ignore-reference').values()].map(row => row.value)
  check('permitted reference fields do not change observation values', changed.every((row, index) =>
    hash(row.holdings.map(holding => [holding.marketValue.value, holding.costAmount.value]))
      === hash(values[index].holdings.map(holding => [holding.marketValue.value, holding.costAmount.value]))))
  for (const variant of ['missing-member', 'extra-field', 'bad-window'] as const) {
    assert.throws(() => project(variant))
    checks.push('v1 observation rejects ' + variant)
  }
}

function makeFacts(label: string, principalId: string, accountId: string, requiredUse: SourcePin['requiredUse'],
    validUntil = fixedUntil, target: { instanceId: string; policyHash: string } | null = null,
  executionRefs:Array<{ref:string;sha256:string;factKind?:'cash_transfer';snapshotSourceSetSha256?:string}>
    = [{ ref: 'synthetic-fact', sha256: hash('synthetic-fact') }],
  policyRefs?: { transitionPolicyRefs?: NonNullable<PlanningSources['factSources']>[number]['transitionPolicyRefs'];
    independentFundingSources?: NonNullable<PlanningSources['factSources']>[number]['independentFundingSources'];
    ppFundingBridges?: NonNullable<PlanningSources['factSources']>[number]['ppFundingBridges'];
    lotProfitClaims?:readonly {ref:string;claim:unknown}[];
    transferFundingClaims?:readonly {ref:string;claim:unknown}[];
    instruments?: NonNullable<PlanningSources['factSources']>[number]['instruments'];
    rolePolicyRefs?: Array<{ref:string;sha256:string}> }) {
  const parent = '/work/candidate/facts-' + label, root = parent + '/input'
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const leaf = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-account-fact-source.v1', principalId, accountId, target, effectiveFrom: fixedFrom,
    effectiveUntil: fixedUntil, instruments: [{ instrumentId: 'asset-1', market: 'CN', currency: 'CNY', symbol: '510300',
      assetType: 'ETF', quantityScale: 0, lotSize: '1', effectiveFrom: fixedFrom, effectiveUntil: null }],
    executionRefs, rolePolicyRefs: [], ...policyRefs,
  }))
  writeFileSync(root + '/facts.json', leaf, { mode: 0o400, flag: 'wx' })
  const declaration = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: principalId,
    allowedAccountIds: [accountId], allowedActions: [requiredUse], issuedAt: fixedFrom, validUntil,
    userEvidenceRef: 'synthetic-facts-grant', inputFiles: [{ path: 'facts.json', sha256: sha256(leaf), bytes: leaf.length, role: 'planning_input' }],
  }))
  const declarationPath = parent + '/use.json'
  writeFileSync(declarationPath, declaration, { mode: 0o400, flag: 'wx' })
  return { root, declarationPath, declarationBytes: declaration.length, declarationSha256: sha256(declaration),
    expectedPrincipalId: principalId, expectedAccountIds: [accountId], requiredUse }
}

function verifyScopedFacts(scope: PlanningScope, plan: PlanningPin) {
  const now = new Date(fixedAt)
  const has = (planning: ReturnType<typeof loadNormalSources>['planning'], accountId = scope.accountId,
    principalId = scope.principalId, at = now, instanceId?: string, policyHash?: string) => {
    const facts = accountFactSources(planning, principalId, accountId, at, instanceId, policyHash)
    return facts.instruments.has('asset-1') && facts.executionRefs.get('synthetic-fact') === hash('synthetic-fact')
  }
  const valid = makeFacts('valid', scope.principalId, scope.accountId, 'record_facts')
  const scoped = loadNormalSources({ facts: [valid], syntheticControl: true }, now).planning
  check('financial fact source remains available without research qualification', scoped.qualifications.size === 0 && has(scoped))
  check('same instrument and reference do not cross principal, account, or expiry', !has(scoped, 'unrelated')
    && !has(scoped, scope.accountId, 'other-principal') && !has(scoped, scope.accountId, scope.principalId, new Date(fixedUntil)))
  const grant = { ref:'synthetic-transition-policy',sha256:hash('synthetic-transition-policy'),
    purposes:['transition_policy' as const] }
  const policySource = loadNormalSources({facts:[makeFacts('transition-policy',scope.principalId,scope.accountId,
    'record_facts',fixedUntil,null,[],{transitionPolicyRefs:[grant]})],syntheticControl:true},now).planning
  const policyFacts = accountFactSources(policySource,scope.principalId,scope.accountId,now)
  check('account transition grants publish only their exact independent purpose, not role or research authority',
    policyFacts.transitionPolicyRefs.get(grant.ref)?.sha256===grant.sha256
    && policyFacts.transitionPolicyRefs.get(grant.ref)?.purposes.has('transition_policy')===true
    && !policyFacts.transitionPolicyRefs.get(grant.ref)?.purposes.has('transition_release_rule')
    && !policyFacts.verifiedArtifacts.has(grant.ref) && policySource.qualifications.size===0)
  check('transition grants do not cross principal, account, expiry or pre-effective clock',
    accountFactSources(policySource,'other-principal',scope.accountId,now).transitionPolicyRefs.size===0
    &&accountFactSources(policySource,scope.principalId,'other-account',now).transitionPolicyRefs.size===0
    &&accountFactSources(policySource,scope.principalId,scope.accountId,new Date(fixedUntil)).transitionPolicyRefs.size===0
    &&accountFactSources(policySource,scope.principalId,scope.accountId,new Date(Date.parse(fixedFrom)-1)).transitionPolicyRefs.size===0)
  for (const [label,refs,target] of [
    ['empty-purpose',[{...grant,purposes:[]}],null],
    ['duplicate-purpose',[{...grant,purposes:['transition_policy','transition_policy']}],null],
    ['unknown-purpose',[{...grant,purposes:['role_policy']}],null],
    ['duplicate-ref',[grant,grant],null],
    ['instance-target',[grant],{instanceId:scope.instanceId,policyHash:scope.policyHash}],
  ] as const) {
    const refused=loadNormalSources({facts:[makeFacts('transition-'+label,scope.principalId,scope.accountId,
      'record_facts',fixedUntil,target,[],{transitionPolicyRefs:refs as any})],syntheticControl:true},now).planning
    check('invalid transition catalogue grants no partial source '+label,
      refused.factSources?.length===0&&accountFactSources(refused,scope.principalId,scope.accountId,now).transitionPolicyRefs.size===0)
  }
  const merge=loadNormalSources({facts:[
    makeFacts('transition-merge-a',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[],{transitionPolicyRefs:[grant]}),
    makeFacts('transition-merge-b',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[],
      {transitionPolicyRefs:[{...grant,purposes:['transition_template']}]})],syntheticControl:true},now).planning
  check('same account exact hash may merge granted purposes without granting a different purpose',
    accountFactSources(merge,scope.principalId,scope.accountId,now).transitionPolicyRefs.get(grant.ref)?.purposes.size===2)
  const conflict=loadNormalSources({facts:[
    makeFacts('transition-conflict-a',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[],{transitionPolicyRefs:[grant]}),
    makeFacts('transition-conflict-b',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[],
      {transitionPolicyRefs:[{...grant,sha256:hash('conflict')}]})],syntheticControl:true},now).planning
  check('same reference conflicting hashes grant neither transition version',
    accountFactSources(conflict,scope.principalId,scope.accountId,now).transitionPolicyRefs.size===0)
  const independentClaim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',
    principalId:scope.principalId,accountId:scope.accountId,currency:'CNY',bindingId:'synthetic-binding',bindingSha256:hash('binding'),
    familyKey:hash('family'),batchRef:{principalId:scope.principalId,sourceAccountId:scope.accountId,fundingBatchId:'A'},independentPurposeId:'purpose',
    economicOrigin:{namespace:'synthetic-bank',id:'origin-80',sourceRef:'original-bank-row',sourceSha256:hash('original-bank-row'),rowId:'row',
      firstAvailableAt:fixedFrom,initialCapacity:'80'},snapshotId:'synthetic-snapshot',sourceSetSha256:hash('snapshot'),
    cashMaterialSha256:hash('cash'),currentBalance:'80',asOf:fixedAt,validUntil:fixedUntil,
    excludedBatchRefs:[{principalId:scope.principalId,sourceAccountId:scope.accountId,fundingBatchId:'A'}],disjointOriginKeys:[],coveredExecutionIds:[]})
  const fundingRef='synthetic-independent-origin'
  const independent=loadNormalSources({facts:[makeFacts('independent-valid',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:fundingRef,sha256:hash(independentClaim)}],{independentFundingSources:[{ref:fundingRef,claim:independentClaim}]})],syntheticControl:true},now).planning
  const available=accountFactSources(independent,scope.principalId,scope.accountId,now)
  check('normal independent source exposes only the account-scoped exact execution-granted claim',
    available.independentFundingSources.has(fundingRef)&&hash(available.independentFundingSources.get(fundingRef))===hash(independentClaim)
      &&available.executionRefs.get(fundingRef)===hash(independentClaim)&&available.verifiedArtifacts.size===0)
  check('independent funding claims do not cross principal, account or expiry',
    accountFactSources(independent,'foreign',scope.accountId,now).independentFundingSources.size===0
      &&accountFactSources(independent,scope.principalId,'foreign',now).independentFundingSources.size===0
      &&accountFactSources(independent,scope.principalId,scope.accountId,new Date(fixedUntil)).independentFundingSources.size===0)
  for(const [label,claim,digest,target]of [
    ['wrong-digest',independentClaim,hash('wrong'),null],
    ['foreign-claim',{...independentClaim,accountId:'foreign'},hash({...independentClaim,accountId:'foreign'}),null],
    ['instance-claim',independentClaim,hash(independentClaim),{instanceId:scope.instanceId,policyHash:scope.policyHash}],
  ] as const){
    const denied=loadNormalSources({facts:[makeFacts('independent-'+label,scope.principalId,scope.accountId,'record_facts',fixedUntil,target,
      [{ref:fundingRef,sha256:digest}],{independentFundingSources:[{ref:fundingRef,claim}]})],syntheticControl:true},now).planning
    check('normal independent claim rejects '+label+' without publishing partial source grants',
      denied.factSources?.length===0&&accountFactSources(denied,scope.principalId,scope.accountId,now).independentFundingSources.size===0)
  }
  const lotRoot=lotRootSchema.parse({acquisitionNamespace:'synthetic-broker',acquisitionEventId:'purchase',componentId:'component',
    holdingId:'holding-1',assetId:'asset-1',market:'CN',currency:'CNY',quantity:'1',costAmount:'1',buyFeeAmount:'0',requiredProfitAmount:'0.1',
    source:{sourceRef:'synthetic-cost-row',sourceSha256:hash('synthetic-cost-row'),rowId:'purchase-row',asOf:fixedAt},
    parts:[{partId:'part',fromQuantity:'0',toQuantity:'1',costAmount:'1',buyFeeAmount:'0',requiredProfitAmount:'0.1',
      dividendAmount:'0',dividendBasis:'excluded',ownerScope:{kind:'unmanaged_residual'}}],legacyAliases:[],legAllocations:[]})
  const lotClaim=lotProfitClaimSchema.parse({schemaVersion:'fams.lot-profit-evidence.v1',kind:'release',principalId:scope.principalId,accountId:scope.accountId,
    holdingId:'holding-1',assetId:'asset-1',market:'CN',currency:'CNY',snapshotId:'synthetic-cost-snapshot',snapshotVersion:1,
    sourceSetSha256:hash('cost-snapshot'),holdingVersion:1,roleVersion:0,sliceVersion:0,scope:{kind:'unmanaged_residual'},
    targetId:'profit-step',ruleSha256:hash('profit-rule'),roots:[lotRoot],disjointLegacyLots:[],
    selectedParts:[{rootKey:lotPhysicalKey(scope.principalId,scope.accountId,lotRoot),partId:'part'}],
    execution:{evidenceSha256:hash('quote'),legId:'sell',quantity:'1',price:'2',gross:'2',fee:'0',tax:'0'},
    parentEvidenceSha256:null,realizedFill:null,asOf:fixedAt,validUntil:fixedUntil})
  const lotRef='synthetic-normal-profit',lotPin=makeFacts('lot-valid',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:lotRef,sha256:hash(lotClaim)}],{lotProfitClaims:[{ref:lotRef,claim:lotClaim}]})
  const lotSources=loadNormalSources({facts:[lotPin],syntheticControl:true},now).planning
  check('normal lot costs require account-scoped exact execution hash and grant no strategy qualification',
    hash(accountFactSources(lotSources,scope.principalId,scope.accountId,now).lotProfitClaims.get(lotRef)??null)===hash(lotClaim)
      &&lotSources.qualifications.size===0)
  check('normal lot costs do not cross subject account or source expiry',
    accountFactSources(lotSources,'foreign',scope.accountId,now).lotProfitClaims.size===0
      &&accountFactSources(lotSources,scope.principalId,'foreign',now).lotProfitClaims.size===0
      &&accountFactSources(lotSources,scope.principalId,scope.accountId,new Date(fixedUntil)).lotProfitClaims.size===0)
  for(const [label,claim,digest,target]of [
    ['wrong-hash',lotClaim,hash('wrong'),null],
    ['wrong-owner',{...lotClaim,accountId:'foreign'},hash({...lotClaim,accountId:'foreign'}),null],
    ['unknown-field',{...lotClaim,approved:true},hash({...lotClaim,approved:true}),null],
    ['instance-grant',lotClaim,hash(lotClaim),{instanceId:scope.instanceId,policyHash:scope.policyHash}],
  ] as const){
    const denied=loadNormalSources({facts:[makeFacts('lot-'+label,scope.principalId,scope.accountId,'record_facts',fixedUntil,target,
      [{ref:lotRef,sha256:digest}],{lotProfitClaims:[{ref:lotRef,claim}]})],syntheticControl:true},now).planning
    check('normal lot catalogue rejects '+label+' without partial fact grants',denied.factSources?.length===0
      &&accountFactSources(denied,scope.principalId,scope.accountId,now).lotProfitClaims.size===0)
  }
  const conflictingCosts=loadNormalSources({facts:[lotPin,makeFacts('lot-execution-conflict',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:lotRef,sha256:hash('different-cost-reference')}])],syntheticControl:true},now).planning
  check('conflicting account execution reference cannot leave a separately cached lot claim authorized',
    accountFactSources(conflictingCosts,scope.principalId,scope.accountId,now).lotProfitClaims.size===0)
  const staleLot={...lotClaim,validUntil:now.toISOString()}
  const expiredCosts=loadNormalSources({facts:[makeFacts('lot-claim-expired',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:lotRef,sha256:hash(staleLot)}],{lotProfitClaims:[{ref:lotRef,claim:staleLot}]})],syntheticControl:true},now).planning
  check('expired lot claim is unavailable even while its account source remains current',
    accountFactSources(expiredCosts,scope.principalId,scope.accountId,now).lotProfitClaims.size===0)
  const transferOrigin={schemaVersion:'fams.transfer-funding-origin.v1',principalId:scope.principalId,sourceAccountId:scope.accountId,
    targetAccountId:'synthetic-transfer-target',batchRef:{principalId:scope.principalId,sourceAccountId:scope.accountId,fundingBatchId:'synthetic-batch'},
    policyRootId:'synthetic-source-policy',rulesDigest:hash([]),purposeId:'synthetic-funding-purpose',intentPlanId:'synthetic-intent',intentStepId:'transfer',
    debitPartKey:hash('debit'),debitPartSha256:hash('debit-part'),creditPartKey:hash('credit'),creditPartSha256:hash('credit-part'),
    sourceSnapshotPin:{snapshotId:'source-cut',snapshotVersion:1,sourceSetSha256:hash('source-cut'),cashMaterialSha256:hash('source-cash'),cashAsOf:fixedAt},
    targetSnapshotPin:{snapshotId:'target-cut',snapshotVersion:1,sourceSetSha256:hash('target-cut'),cashMaterialSha256:hash('target-cash'),cashAsOf:fixedAt},
    availableEvidenceAt:fixedAt,fxClaimSha256:null,asOf:fixedAt,validUntil:fixedUntil,
    parts:[{obligationId:'original-obligation',releaseLegId:'original-release',settlementPartKey:hash('settlement-part'),
      settlementEvidenceSha256:hash('settlement-event'),settlementPartSha256:hash('settlement-body'),sourceCurrency:'CNY',targetCurrency:'CNY',
      fromNet:'0',toNet:'100',debitNet:'99',debitFee:'1',creditGross:'99',creditFee:'1',creditNet:'98'}]}
  const originRef='synthetic-transfer-origin',originPin=makeFacts('transfer-origin-valid',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:originRef,sha256:hash(transferOrigin)}],{transferFundingClaims:[{ref:originRef,claim:transferOrigin}]})
  const originSources=loadNormalSources({facts:[originPin],syntheticControl:true},now).planning
  check('normal transfer origin source grants exact scoped metadata not financial bridge acceptance or research qualification',
    hash(accountFactSources(originSources,scope.principalId,scope.accountId,now).transferFundingClaims.get(originRef)??null)===hash(transferOrigin)
      &&originSources.qualifications.size===0)
  check('normal transfer origin source never grants destination subject or instance access',
    accountFactSources(originSources,scope.principalId,transferOrigin.targetAccountId,now).transferFundingClaims.size===0
      &&accountFactSources(originSources,'foreign',scope.accountId,now).transferFundingClaims.size===0)
  for(const [label,claim,digest,target]of[
    ['wrong-hash',transferOrigin,hash('wrong-origin'),null],
    ['wrong-source',{...transferOrigin,sourceAccountId:'foreign',batchRef:{...transferOrigin.batchRef,sourceAccountId:'foreign'}},
      hash({...transferOrigin,sourceAccountId:'foreign',batchRef:{...transferOrigin.batchRef,sourceAccountId:'foreign'}}),null],
    ['unknown-field',{...transferOrigin,approved:true},hash({...transferOrigin,approved:true}),null],
    ['instance-grant',transferOrigin,hash(transferOrigin),{instanceId:scope.instanceId,policyHash:scope.policyHash}],
  ]as const){
    const rejected=loadNormalSources({facts:[makeFacts('transfer-origin-'+label,scope.principalId,scope.accountId,'record_facts',fixedUntil,target,
      [{ref:originRef,sha256:digest}],{transferFundingClaims:[{ref:originRef,claim}]})],syntheticControl:true},now).planning
    check('normal transfer origin rejects '+label+' without partial authority',rejected.factSources?.length===0
      &&accountFactSources(rejected,scope.principalId,scope.accountId,now).transferFundingClaims.size===0)
  }
  const conflictOrigins=loadNormalSources({facts:[originPin,makeFacts('transfer-origin-conflict',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:originRef,sha256:hash('conflicting-source')}])],syntheticControl:true},now).planning
  check('normal transfer origin cannot survive a conflicting execution hash',
    accountFactSources(conflictOrigins,scope.principalId,scope.accountId,now).transferFundingClaims.size===0)
  const expiredOrigin={...transferOrigin,validUntil:now.toISOString()}
  const expiredOrigins=loadNormalSources({facts:[makeFacts('transfer-origin-expired',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,
    [{ref:originRef,sha256:hash(expiredOrigin)}],{transferFundingClaims:[{ref:originRef,claim:expiredOrigin}]})],syntheticControl:true},now).planning
  check('normal transfer origin expiry is separate from source leaf lifetime',
    accountFactSources(expiredOrigins,scope.principalId,scope.accountId,now).transferFundingClaims.size===0)
  const transfer={ref:'synthetic-transfer',sha256:hash('synthetic-transfer-part'),factKind:'cash_transfer' as const,
    snapshotSourceSetSha256:hash('synthetic-transfer-snapshot')}
  const named=loadNormalSources({facts:[makeFacts('transfer-named',scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[transfer])],syntheticControl:true},now).planning
  check('trusted transfer classification remains a restriction after expiry without extending fact permissions',
    accountFactSources(named,scope.principalId,scope.accountId,now).namedTransfers[0]?.snapshotSourceSetSha256===transfer.snapshotSourceSetSha256
    &&accountFactSources(named,'other-principal',scope.accountId,now).namedTransfers.length===0
    &&accountFactSources(named,scope.principalId,scope.accountId,new Date(fixedUntil)).namedTransfers.length===1
    &&accountFactSources(named,scope.principalId,scope.accountId,new Date(fixedUntil)).executionRefs.size===0)
  const targetNamed=loadNormalSources({facts:[makeFacts('transfer-targeted',scope.principalId,scope.accountId,'record_facts',fixedUntil,
    {instanceId:scope.instanceId,policyHash:scope.policyHash},[transfer])],syntheticControl:true},now).planning
  const targetFacts=accountFactSources(targetNamed,scope.principalId,scope.accountId,now)
  check('transfer classification cannot turn instance fact authority into account-level reference access',
    targetFacts.namedTransfers.length===1&&targetFacts.executionRefs.size===0)
  for(const [label,value]of [['kind-only',{ref:transfer.ref,sha256:transfer.sha256,factKind:transfer.factKind}],
    ['snapshot-only',{ref:transfer.ref,sha256:transfer.sha256,snapshotSourceSetSha256:transfer.snapshotSourceSetSha256}]] as const){
    const invalid=loadNormalSources({facts:[makeFacts('transfer-invalid-'+label,scope.principalId,scope.accountId,'record_facts',fixedUntil,null,[value])],syntheticControl:true},now).planning
    const result=accountFactSources(invalid,scope.principalId,scope.accountId,now)
    check('incomplete transfer source classification publishes neither metadata nor facts '+label,
      result.namedTransfers.length===0&&result.executionRefs.size===0&&result.instruments.size===0)
  }
  const planned = loadNormalSources({ planning: [plan], syntheticControl: true }, now).planning
  check('accepted manual plan does not publish fact metadata or references', planned.verifiedPlanning?.size === 1
    && planned.instruments.size === 0 && planned.verifiedArtifacts.size === 0 && !has(planned))
  const releaseMetadata=[...planned.verifiedPlanning!.values()][0]
  const provenance=JSON.parse(readFileSync(plan.provenance!.path,'utf8'))
  check('funding release artifact uses the pinned original contract not the per-output hash',
    releaseMetadata.releaseArtifactSha256===provenance.originalContract.sha256
      &&releaseMetadata.releaseArtifactSha256!==releaseMetadata.engineHash)
  check('funding producer identity comes from the verified external provenance anchor',
    releaseMetadata.engineProducerRef===provenance.entries[0].engineProducerRef)
  const restricted = makeFacts('instance', scope.principalId, scope.accountId, 'record_facts', fixedUntil,
    { instanceId: scope.instanceId, policyHash: scope.policyHash })
  const versioned = loadNormalSources({ facts: [restricted], syntheticControl: true }, now).planning
  check('instance fact source requires confirmed version', has(versioned, scope.accountId, scope.principalId, now, scope.instanceId, scope.policyHash)
    && !has(versioned, scope.accountId, scope.principalId, now, scope.instanceId, hash('prior-policy')))
  for (const fact of [{ ...valid, expectedAccountIds: ['another-account'] }, { ...valid, requiredUse: 'manual_plan' as const },
    makeFacts('expired', scope.principalId, scope.accountId, 'record_facts', fixedAt)]) {
    const result = loadNormalSources({ facts: [fact], syntheticControl: true }, now)
    check('unapproved fact declaration publishes no scope ' + fact.declarationPath.split('/').at(-2) + ':' + fact.requiredUse,
      !has(result.planning))
  }
}

function verifyAggregateSourceBound() {
  const full = (label: string, requiredUse: SourcePin['requiredUse']): SourcePin => {
    const parent = '/work/candidate/source-cap-' + label, root = parent + '/source'
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const inputFiles = Array.from({ length: 8 }, (_, index) => {
      const path = label + '-' + index + '.json'
      writeFileSync(root + '/' + path, '{}', { mode: 0o400, flag: 'wx' })
      return { path, sha256: sha256('{}'), bytes: 8 * 1024 * 1024, role: 'planning_input' }
    })
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: 'scope-cap',
      allowedAccountIds: ['scope-cap'], allowedActions: [requiredUse], issuedAt: fixedFrom, validUntil: fixedUntil,
      userEvidenceRef: 'synthetic-cap', inputFiles }))
    const declarationPath = parent + '/use.json'
    writeFileSync(declarationPath, bytes, { mode: 0o400, flag: 'wx' })
    return { root, declarationPath, declarationBytes: bytes.length, declarationSha256: sha256(bytes),
      expectedPrincipalId: 'scope-cap', expectedAccountIds: ['scope-cap'], requiredUse }
  }
  const manifest = { ref: 'provider', path: 'provider.json', sha256: hash('provider') }
  const predicate = { strategyKey: 'permanent_portfolio' as const, ruleSha256: hash('rule'), releaseId: 'provider',
    registrySha256: null, ref: 'provider', file: { path: '/work/no-read.json', bytes: 1, sha256: hash('provider') } }
  const source = full('planning', 'manual_plan')
  assert.throws(() => loadNormalSources({
    observation: full('observation', 'observe_account'), planning: [{ strategyKey: 'permanent_portfolio', manifest, predicate,
      source: { ...source, expectedAccountIds: [...source.expectedAccountIds] } }], facts: [full('facts', 'record_facts')], syntheticControl: true,
  }, new Date(fixedAt)), /SOURCE_TOTAL_BYTES_EXCEEDED/)
  checks.push('normal startup bounds combined declared archive, planning and fact inputs')
}

async function verifyNormalTransitionPolicySources() {
  const f=await makeCandidateFixture('normal-transition-policy-control','12',hash('synthetic-fixed-registry'),true)
  let accountId='account-a'
  const principal={...f.principal,accountIds:new Set([...f.principal.accountIds,'synthetic-no-facts'])}
  let time=new Date(fixedAt),app=Fastify()
  const source=(ref:string)=>({sourceRef:ref,sourceSha256:hash(ref),rowId:ref,asOf:fixedAt})
  const policy={schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,
    templateRefs:[{ruleId:'template',sourceRef:'template',sourceSha256:hash('template')}],
    scope:[{holdingId:'holding-1',roleId:null}],
    releaseRules:[{ruleId:'release',reasonType:'user_selected_release',holdingIds:['holding-1'],
      maximumQuantity:'1',limitPrice:null,minimumNetProfit:null,...source('release')}],
    fundingBatches:[{batchLocalId:'A',sourceAccountId:accountId,releaseRuleId:'release',
      scope:{kind:'unmanaged_residual',quantity:'1'},purposeId:'reallocate',existingBatchRef:null}],
    runFundingBindings:[],targets:[],cashBufferAmount:null,completionTolerance:null,
    rules:[{ruleId:'funding',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',
      minimumCommonTradingDays:null,minimumCalendarDays:null,batchCap:null,monthCap:null,
      instrumentCap:null,dailyCap:null,...source('funding')}],
    effectiveFrom:fixedFrom,validUntil:'2026-12-01T00:00:00Z',...source('policy')}
  type Grants=NonNullable<NonNullable<PlanningSources['factSources']>[number]['transitionPolicyRefs']>
  const grants:Grants=[{ref:'policy',sha256:hash('policy'),purposes:['transition_policy']},
    {ref:'template',sha256:hash('template'),purposes:['transition_template']},
    {ref:'release',sha256:hash('release'),purposes:['transition_release_rule']},
    {ref:'funding',sha256:hash('funding'),purposes:['transition_funding_rule']}]
  let nextPin=0
  const attach=async(refs:Grants,roleOnly=false)=>{
    const ctx=await f.repository.read(principal.principalId,accountId)
    const instance=listInstances(ctx,principal.principalId,accountId)[0]
    const facts=makeFacts('policy-http-'+nextPin++,principal.principalId,accountId,'record_facts',fixedUntil,
      roleOnly?{instanceId:instance.instanceId,policyHash:instance.policy.policyHash}:null,[],
      roleOnly?{rolePolicyRefs:grants.map(({ref,sha256})=>({ref,sha256}))}:{transitionPolicyRefs:refs})
    const loaded=loadNormalSources({facts:[facts],syntheticControl:true},time)
    await registerNormalAccountApplication(app,{mode:'attached',clock:()=>time,database:f.repository.db,
      entryPolicy:{trustedOrigins:[],sessionCookieName:null},authenticatedGrants:new Map([[token,principal]]),
      load:()=>loaded,syntheticControl:true})
  }
  const send=async(action:string,payload:unknown,confirmed=false)=>{
    const ctx=await f.repository.read(principal.principalId,accountId)
    return app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers,payload:{
      schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),
      expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,idempotencyKey:randomUUID(),
      confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}})
  }
  const preview=async(value:unknown=policy)=>{
    const ctx=await f.repository.read(principal.principalId,accountId)
    return send('previewTransitionPolicy',{expectedModeVersion:ctx.transitionManagement?.modeVersion??0,
      expectedTransitionPolicyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,policy:value})
  }
  const financialState=async()=>hash({context:await f.repository.read(principal.principalId,accountId),
    policies:await f.repository.entities(principal.principalId,accountId,'transition-policy'),
    roots:await f.repository.entities(principal.principalId,accountId,'transition-funding-batch'),
    bindings:await f.repository.entities(principal.principalId,accountId,'transition-funding-binding'),
    reservations:await f.repository.entities(principal.principalId,accountId,'reservation')})
  try {
    await attach(grants)
    const initial=await financialState()
    for(const [label,value,code]of [
      ['policy hash',{...policy,sourceSha256:hash('wrong')},'TRANSITION_POLICY_SOURCE_REQUIRED'],
      ['future policy',{...policy,asOf:fixedUntil},'TRANSITION_POLICY_SOURCE_REQUIRED'],
      ['template purpose',{...policy,templateRefs:[{...policy.templateRefs[0],sourceRef:'policy',sourceSha256:hash('policy')}]},'TRANSITION_TEMPLATE_SOURCE_REQUIRED'],
      ['funding cannot release',{...policy,releaseRules:[{...policy.releaseRules[0],...source('funding')}]},'TRANSITION_RULE_SOURCE_REQUIRED'],
      ['release cannot fund',{...policy,rules:[{...policy.rules[0],...source('release')}]},'TRANSITION_FUNDING_RULE_SOURCE_REQUIRED'],
      ['future release',{...policy,releaseRules:[{...policy.releaseRules[0],asOf:fixedUntil}]},'TRANSITION_RULE_SOURCE_REQUIRED'],
      ['future funding',{...policy,rules:[{...policy.rules[0],asOf:fixedUntil}]},'TRANSITION_FUNDING_RULE_SOURCE_REQUIRED'],
    ] as const){
      const response=await preview(value)
      assert.notEqual(response.statusCode,200,response.body);assert.equal(response.json().code,code,response.body)
      assert.equal(await financialState(),initial)
      checks.push('normal HTTP transition policy refuses '+label+' without policy or financial writes')
    }
    const draft=await preview()
    assert.equal(draft.statusCode,200,draft.body);assert.equal(await financialState(),initial)
    check('normal loader and original HTTP preview accept exact four-purpose account policy without economic mutation',
      draft.json().status==='confirmation_required'&&draft.json().after.fundingBatches.length===1)
    time=new Date(fixedUntil)
    const expired=await send('confirmTransitionPolicy',{draftId:draft.json().draft.id},true)
    assert.equal(expired.json().code,'TRANSITION_POLICY_SOURCE_REQUIRED',expired.body)
    assert.equal(await financialState(),initial)
    checks.push('source expiry between normal HTTP preview and confirmation cannot write policy, batches or balances')
    time=new Date(fixedAt)
    await app.close();app=Fastify()
    await attach(grants.map(row=>row.ref==='policy'?{...row,purposes:['transition_policy','transition_template']}:row))
    const changed=await send('confirmTransitionPolicy',{draftId:draft.json().draft.id},true)
    assert.equal(changed.json().code,'VERSION_CONFLICT',changed.body);assert.equal(await financialState(),initial)
    checks.push('normal source-catalogue reload invalidates the exact preview dependency without partial writes')
    const fresh=await preview();assert.equal(fresh.statusCode,200,fresh.body)
    const before=await f.repository.read(principal.principalId,accountId)
    const accepted=await send('confirmTransitionPolicy',{draftId:fresh.json().draft.id},true)
    assert.equal(accepted.statusCode,200,accepted.body)
    const after=await f.repository.read(principal.principalId,accountId)
    assert.deepEqual(before.snapshot,after.snapshot);assert.deepEqual(before.instances,after.instances)
    assert.deepEqual(before.policy,after.policy);assert.deepEqual(before.assignment,after.assignment)
    assert.equal((await f.repository.entities(principal.principalId,accountId,'transition-policy')).length,1)
    assert.equal((await f.repository.entities(principal.principalId,accountId,'transition-funding-batch')).length,1)
    checks.push('normal HTTP explicitly confirms one policy and batch while preserving holdings, cash and strategy qualification')
    const directive=transitionDirectiveSchema.parse({directiveId:'normal-policy-exit',holdingId:'holding-1',scope:{kind:'unmanaged_residual'},
      effect:'exit',reasonType:'user_selected_release',ruleRef:'release',ruleSha256:hash(policy.releaseRules[0]),...source('release'),
      effectiveFrom:fixedAt,validUntil:fixedUntil,releaseCondition:'explicit revocation'})
    const withDirective={...policy,directives:[directive],fundingBatches:[{...policy.fundingBatches[0],
      existingBatchRef:accepted.json().policy.fundingBatches[0].batchRef}]}
    const beforeDirective=await financialState()
    const wrongDirective=await preview({...withDirective,directives:[{...directive,sourceSha256:hash('other-rule-source')}]})
    assert.equal(wrongDirective.json().code,'TRANSITION_DIRECTIVE_RULE_REQUIRED',wrongDirective.body)
    assert.equal(await financialState(),beforeDirective)
    checks.push('normal HTTP directive cannot borrow another source or write a partial policy')
    const directivePreview=await preview(withDirective)
    assert.equal(directivePreview.statusCode,200,directivePreview.body)
    const directiveConfirmed=await send('confirmTransitionPolicy',{draftId:directivePreview.json().draft.id},true)
    assert.equal(directiveConfirmed.statusCode,200,directiveConfirmed.body)
    const getDirective=()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+encodeURIComponent(accountId),headers})
    const active=await getDirective();assert.equal(active.statusCode,200,active.body)
    assert.equal(active.json().directives[0].status,'active')
    assert.equal(active.json().directives[0].principalId,principal.principalId)
    checks.push('normal loader and original HTTP confirm and read the account-scoped explicit directive')
    const activeState=await financialState()
    await app.close();app=Fastify();await attach(grants.filter(row=>row.ref!=='release'))
    const unavailable=await getDirective();assert.equal(unavailable.statusCode,200,unavailable.body)
    assert.equal(unavailable.json().directives[0].status,'source_unavailable')
    assert.equal(await financialState(),activeState)
    checks.push('normal directive source withdrawal changes only its read eligibility without deleting history or financial facts')
    await app.close();app=Fastify();await attach([],true)
    const current=await financialState(),role=await preview()
    assert.equal(role.json().code,'TRANSITION_POLICY_SOURCE_REQUIRED',role.body);assert.equal(await financialState(),current)
    checks.push('normal instance role-policy grant cannot substitute for account transition policy authority')
    await app.close();app=Fastify();accountId='synthetic-no-facts';await attach(grants)
    const emptyBefore=await f.repository.read(principal.principalId,accountId)
    assert.equal(emptyBefore.snapshot,null)
    const configure=await preview({...policy,scope:[],releaseRules:[],fundingBatches:[],rules:[],templateRefs:[]})
    assert.equal(configure.statusCode,200,configure.body)
    const configured=await send('confirmTransitionPolicy',{draftId:configure.json().draft.id},true)
    assert.equal(configured.statusCode,200,configured.body)
    assert.equal((await f.repository.read(principal.principalId,accountId)).snapshot,null)
    checks.push('normal account policy configuration needs its own source grant, not a personal holdings snapshot or strategy qualification')
  }finally{await app.close();await f.close()}
}

async function verifyIndependentFactRecords() {
  const f = await makeCandidateFixture('normal-facts-control','10',hash('synthetic-fixed-registry'),true)
  const principal = f.principal, app = Fastify()
  let time = new Date(fixedAt)
  const fact = { reservationId: null, legId: null, brokerExecutionId: 'synthetic-broker-fill', eventType: 'fill',
    instrumentId: 'asset-1', direction: 'buy', quantity: '1', grossAmount: '6', feeAmount: '0', occurredAt: fixedAt,
    evidenceRef: 'synthetic-fact', relatedFillId: null, positionEffectPolicy: 'record_only', snapshotIncludesExecution: true }
  try {
    const later = { ...fact, evidenceRef: 'separately-granted-fact', brokerExecutionId: 'late-broker-fill' }
    const granted = ['account-a', 'account-b'].map(accountId =>
      makeFacts('record-' + accountId, principal.principalId, accountId, 'record_facts', fixedUntil, null,
        [{ ref: fact.evidenceRef, sha256: hash(fact) }, { ref: later.evidenceRef, sha256: hash(later) }]))
    const host = await registerNormalAccountApplication(app, { mode: 'attached', clock: () => time, database: f.repository.db,
      entryPolicy: { trustedOrigins: [], sessionCookieName: null }, authenticatedGrants: new Map([[token, principal]]),
      load: () => loadNormalSources({ facts: granted, syntheticControl: true }, time), syntheticControl: true })
    const mutate = async (accountId: string, action: string, payload: unknown, confirmed = false) => {
      const ctx = await f.repository.read(principal.principalId, accountId)
      return host!.application!.mutate(principal, { schemaVersion: 'fams.account-command.v2', accountId,
        expectedSliceVersion: ctx.sliceVersion, expectedSnapshotVersion: ctx.snapshotVersion,
        instanceId: listInstances(ctx, principal.principalId, accountId)[0].instanceId, expectedInstancePolicyVersion: ctx.policyVersion,
        action, payload, payloadSha256: hash(payload), idempotencyKey: randomUUID(),
        confirmation: confirmed ? { confirmed: true, confirmationSource: 'agent_reported', userEvidenceRef: null } : null })
    }
    const record = async (accountId: string, payload: object) => {
      const pending = await mutate(accountId, 'previewExecution', payload)
      return mutate(accountId, 'confirmExecution', { draftId: (pending.draft as { id: string }).id }, true)
    }
    await assert.rejects(() => record('account-b', { ...fact, grossAmount: '7' }), /EXECUTION_FACT_SOURCE_REQUIRED/)
    for (const accountId of ['account-a', 'account-b']) {
      const before = await f.repository.read(principal.principalId, accountId)
      const result = await record(accountId, fact)
      const after = await f.repository.read(principal.principalId, accountId)
      check('each account records its own evidenced fact without strategy qualification ' + accountId, result.status === 'succeeded'
        && host!.sources?.planning.qualifications.size === 0 && hash(before.snapshot) === hash(after.snapshot)
        && (await f.repository.entities(principal.principalId, accountId, 'execution-fact')).length === 1)
    }
    time = new Date(fixedUntil)
    await assert.rejects(() => record('account-a', later), /EXECUTION_FACT_SOURCE_REQUIRED/)
    checks.push('modified or expired independent fact evidence creates zero additional executions')
  } finally {
    await app.close()
    await f.close()
  }
}

function verifyNormalFilesystem(scope: PlanningScope, snapshotId: string, now: Date) {
  for (const kind of ['symlink', 'hardlink', 'extra', 'changed-leaf'] as const) {
    const pin = makePlanningBundle(scope, snapshotId, 'valid', kind)
    const leaf = pin.source.root + '/fixed-engine.json'
    const other = pin.source.root + '/../copy.json'
    chmodSync(pin.source.root, 0o700)
    const original = readFileSync(leaf)
    if (kind === 'extra') writeFileSync(pin.source.root + '/extra.json', '{}', { mode: 0o400 })
    else {
      unlinkSync(leaf)
      if (kind === 'changed-leaf') writeFileSync(leaf, Buffer.alloc(original.length, 32), { mode: 0o400 })
      else {
        writeFileSync(other, original, { mode: 0o400 })
        if (kind === 'symlink') symlinkSync(other, leaf)
        else linkSync(other, leaf)
      }
    }
    chmodSync(pin.source.root, 0o500)
    const result = loadNormalSources({ planning: [pin], syntheticControl: true }, now).planning
    check('fixed planning loader rejects ' + kind, result.verifiedPlanning?.size === 0
      && !result.verifiedArtifacts.size && !result.instruments.size)
  }
}

async function verifyNormalPpTransitionFunding(mode:'batch'|'independent'){
  const f=await makeCandidateFixture('normal-pp-transition-'+mode,'10',originalPoolSha,true)
  const principal=f.principal,accountId='account-a',clock=()=>new Date(fixedAt)
  let app=Fastify(),host:Awaited<ReturnType<typeof registerNormalAccountApplication>>=null,revision=0
  try{
    await adoptSyntheticLegacySlices(f,accountId);await adoptSyntheticLegacySlices(f,'account-b')
    await f.repository.command(principal.principalId,await f.request(accountId,'previewFacts',{syntheticPpSameCut:true}),async(_tx,ctx)=>{
      const snapshot=ctx.snapshot!,policy=ctx.policy!,holding=snapshot.holdings[0]
      snapshot.cash.availableAmount='4000';snapshot.cash.asOf=fixedAt;snapshot.asOf=fixedAt
      Object.assign(holding,{assetId:'asset-2',symbol:'009725',asOf:fixedAt})
      Object.assign(policy,{activeStageId:'S1_CONSERVATIVE_REBUILD',activatedAt:'2026-11-01T00:00:00+08:00'})
      Object.assign(policy.constraints,{weights:ALIPAY_CONSERVATIVE_TRANSITION_POLICY.stages[1].weights,
        terminalWeights:{cash:10,gold:30,bond:30,equity:30},driftThresholdPercentagePoints:3})
      const {policyHash:_hash,activatedAt:_at,humanReceiptRef:_receipt,...core}=policy;policy.policyHash=hash(core)
      Object.values(ctx.instances!)[0].policy=policy
      const sourceSha256=hash('synthetic-pp-valuation')
      ctx.valuation={snapshotId:snapshot.snapshotId,asOf:fixedAt,sourceRef:'synthetic-pp-valuation',sourceSha256,rows:[{
        holdingId:holding.holdingId,expectedHoldingVersion:holding.version,assetId:holding.assetId,market:holding.market,currency:holding.currency,
        marketValue:'6000',cnyValue:'6000',observedAt:fixedAt,publishedAt:fixedAt,sourceSha256,fxSourceRef:null}]}
      return {syntheticPpSameCut:true}
    })
    const context=await f.repository.read(principal.principalId,accountId),instance=listInstances(context,principal.principalId,accountId)[0],view=instanceView(context,instance)
    const scope:PlanningScope={principalId:principal.principalId,accountId,basketId:instance.basketId,instanceId:instance.instanceId,
      strategyKey:'permanent_portfolio',releaseId:instance.policy.releaseId,ruleSha256:instance.policy.constraints.ruleSha256,registrySha256:null,
      policyHash:instance.policy.policyHash,snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment)}
    const planning=makePlanningBundle(scope,context.snapshot!.snapshotId,mode==='batch'?'valid':'pp-free-cash','transition-'+mode)
    const policySource={sourceRef:'synthetic-normal-transition-policy',sourceSha256:hash('synthetic-normal-transition-policy'),rowId:'policy',asOf:fixedFrom}
    const batchRef={principalId:principal.principalId,sourceAccountId:accountId,fundingBatchId:'synthetic-existing-pp-A'}
    const policy=transitionPolicySchema.parse({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,
      templateRefs:[],scope:[],targets:[],runFundingBindings:[],cashBufferAmount:null,completionTolerance:null,rules:[],
      releaseRules:[{ruleId:'historical-redemption',reasonType:'allocation_reduction',holdingIds:['synthetic-redeemed-holding'],maximumQuantity:'20',
        limitPrice:null,minimumNetProfit:null,...policySource}],fundingBatches:[{batchLocalId:'A',sourceAccountId:accountId,
        releaseRuleId:'historical-redemption',scope:{kind:'unmanaged_residual',quantity:'20'},purposeId:'pp-rebuild',existingBatchRef:null}],
      effectiveFrom:fixedFrom,validUntil:fixedUntil,...policySource})
    // Explicitly preconfirmed synthetic history. Current adoption, binding and acceptance
    // below use the normal loader and original HTTP routes, not fabricated receipts.
    const rootId='synthetic-earlier-transition-policy'
    await f.client.$transaction(async tx=>{
      await f.repository.put(tx,principal.principalId,accountId,'transition-policy',rootId,{id:rootId,version:1,policy,payloadSha256:hash(policy),
        confirmedAt:'2026-11-11T03:00:00Z',fundingBatches:[{batchLocalId:'A',batchRef}],retainedFundingBindingIds:[]})
      await f.repository.put(tx,principal.principalId,accountId,'transition-funding-batch',hash(batchRef),{id:hash(batchRef),batchRef,policyRootId:rootId,
        sourceAccountId:accountId,releaseRuleId:'historical-redemption',scope:policy.fundingBatches[0].scope,
        holdingIds:['synthetic-redeemed-holding'],purposeId:'pp-rebuild',createdAt:'2026-11-11T03:00:00Z'})
      const ctx=await f.repository.read(principal.principalId,accountId,tx)
      ctx.transitionManagement={mode:'transition',source:'explicit',modeVersion:1,transitionPolicyVersion:1,activePolicyId:rootId,
        planHeadId:null,planHeadVersion:0,obligationSetVersion:0,dataReadiness:'confirmed',activeFundingBindingIds:[]}
      await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',JSON.stringify(ctx),principal.principalId,accountId)
    })
    const grants=[{ref:policySource.sourceRef,sha256:policySource.sourceSha256,purposes:['transition_policy','transition_release_rule'] as const}]
    const attach=async(extra:{ppFundingBridges?:any[];independentFundingSources?:any[];executionRefs?:Array<{ref:string;sha256:string}>}={})=>{
      if(host){await app.close();app=Fastify()}
      const facts=makeFacts('normal-pp-transition-'+mode+'-'+revision++,principal.principalId,accountId,'record_facts',fixedUntil,null,extra.executionRefs??[],
        {instruments:[],transitionPolicyRefs:grants.map(row=>({...row,purposes:[...row.purposes]})),
          ...(extra.ppFundingBridges?{ppFundingBridges:extra.ppFundingBridges}:{}),
          ...(extra.independentFundingSources?{independentFundingSources:extra.independentFundingSources}:{})})
      host=await registerNormalAccountApplication(app,{mode:'attached',clock,database:f.repository.db,syntheticControl:true,
        entryPolicy:{trustedOrigins:[],sessionCookieName:null},authenticatedGrants:new Map([[token,principal]]),
        load:()=>loadNormalSources({planning:[planning],facts:[facts],syntheticControl:true},clock())})
      return host
    }
    const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
      const ctx=await f.repository.read(principal.principalId,accountId)
      const response=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers,payload:{
        schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
        ...(instanceAction?{instanceId:instance.instanceId,expectedInstancePolicyVersion:instance.policyVersion}:{}),
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}})
      if(response.statusCode!==200)throw Error(response.json().code??response.body)
      return response.json() as any
    }
    const run=async()=>{
      const started=await send('startRun',{strategyKey:instance.strategyKey},false,true)
      for(let attempt=0;attempt<100;attempt++){
        const value=await f.repository.entity<any>(principal.principalId,accountId,'run',started.runId)
        if(value&&!['queued','running'].includes(value.status)){assert.equal(value.status,'succeeded',JSON.stringify(value.blockers));return value}
        await new Promise(resolve=>setTimeout(resolve,20))
      }
      throw Error('NORMAL_PP_TRANSITION_TIMEOUT')
    }
    const initialHost=await attach()
    const seed=await run(),adoptedPolicy={...policy,fundingBatches:[{...policy.fundingBatches[0],existingBatchRef:batchRef}],
      runFundingBindings:[{bindingId:'normal-pp-binding',instanceId:instance.instanceId,runId:seed.id,runSha256:hash(seed),batchLocalId:'A'}]}
    const preview=await send('previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,policy:adoptedPolicy})
    await send('confirmTransitionPolicy',{draftId:preview.draft.id},true)
    if(mode==='independent'){
      const ctx=await f.repository.read(principal.principalId,accountId),binding=await f.repository.entity<any>(principal.principalId,accountId,'transition-funding-binding','normal-pp-binding')
      const claim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',principalId:principal.principalId,accountId,
        currency:'CNY',bindingId:binding.id,bindingSha256:hash(binding),familyKey:binding.familyKey,batchRef,independentPurposeId:'pp-independent-free-cash',
        economicOrigin:{namespace:'synthetic-confirmed-bank',id:'pp-independent-100',sourceRef:ctx.snapshot!.cash.sourceRef,
          sourceSha256:ctx.snapshot!.sourceSetSha256,rowId:'cash',firstAvailableAt:fixedFrom,initialCapacity:'100'},
        snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,cashMaterialSha256:transitionCashMaterialHash(ctx),
        currentBalance:'100',asOf:fixedAt,validUntil:fixedUntil,excludedBatchRefs:[batchRef],disjointOriginKeys:[],coveredExecutionIds:[]})
      const ref='normal-pp-independent-claim'
      await attach({independentFundingSources:[{ref,claim}],executionRefs:[{ref,sha256:hash(claim)}]})
      const release=await send('previewTransitionPolicy',{expectedModeVersion:2,expectedTransitionPolicyVersion:2,policy:{...adoptedPolicy,runFundingBindings:[],
        fundingBindingReleases:[{bindingId:binding.id,independentPurposeId:claim.independentPurposeId,fundingSourceRef:ref,fundingSourceSha256:hash(claim)}]}})
      await send('confirmTransitionPolicy',{draftId:release.draft.id},true)
      const independent=await run()
      const wrong={...claim,economicOrigin:{...claim.economicOrigin,sourceRef:'different-cash-origin'}}
      await attach({independentFundingSources:[{ref,claim:wrong}],executionRefs:[{ref,sha256:hash(wrong)}]})
      const beforeWrongOrigin=await f.repository.read(principal.principalId,accountId)
      // The same stable origin with a renamed physical source is now rejected by
      // the shared anti-alias guard before PP's narrower source check.
      await assert.rejects(send('decidePlan',{runId:independent.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT/)
      assert.deepEqual(await f.repository.read(principal.principalId,accountId),beforeWrongOrigin)
      assert.equal((await f.repository.entities(principal.principalId,accountId,'reservation')).length,0)
      await attach({independentFundingSources:[{ref,claim}],executionRefs:[{ref,sha256:hash(claim)}]})
      const accepted=await send('decidePlan',{runId:independent.id,decision:'accepted'},true,true)
      assert.equal(accepted.plan.transitionDependencyRef.kind,'independent')
      checks.push('normal loader and original HTTP accept PP independent free cash only when the original PP source matches its physical origin')
    }else{
      const planningSources=initialHost?.sources?.planning
      assert.ok(planningSources?.verifiedPlanning)
      const verified=[...planningSources.verifiedPlanning.values()][0]
      assert.ok(verified?.ppFunding)
      const metadata=verified.ppFunding,redemption=metadata.redemptions[0]
      const base={obligationId:'normal-pp-historical-obligation',legId:'normal-pp-redemption-leg',brokerNamespace:'synthetic-alipay-history',
        market:redemption.sourceMarket,brokerOrderId:'normal-pp-historical-order',recordedAt:fixedAt,currency:'CNY',
        source:{sourceRef:'synthetic-bank-history',sourceSha256:hash('synthetic-bank-history'),rowId:'settlement',asOf:fixedAt}}
      const submitted=transitionEventSchema.parse({...base,eventId:'normal-pp-submitted',eventType:'submitted',occurredAt:'2026-11-12T03:00:00Z',quantity:'20'})
      const fill=transitionEventSchema.parse({...base,eventId:'normal-pp-fill',eventType:'fill',occurredAt:'2026-11-12T04:00:00Z',
        brokerExecutionId:'normal-pp-execution',quantity:'20',gross:redemption.gross,fee:redemption.fee,tax:'0',net:redemption.net})
      const settled=transitionEventSchema.parse({...base,eventId:'normal-pp-settled',eventType:'settled',settlementId:'normal-pp-settlement',
        occurredAt:redemption.settledAt,parts:[{settlementPartId:'normal-pp-part',fillId:'normal-pp-execution',quantity:'20',
          gross:redemption.gross,fee:redemption.fee,tax:'0',net:redemption.net}]})
      assert.equal(fill.eventType,'fill');assert.equal(settled.eventType,'settled')
      const obligation:TransitionObligation={id:base.obligationId,version:1,releaseLegId:base.legId,planId:'synthetic-historical-transition-plan',
        policyId:rootId,policyVersion:1,ruleId:'historical-redemption',expectedHoldingVersion:1,
        sourceRef:base.source.sourceRef,sourceSha256:base.source.sourceSha256,accountId,
        holdingId:'synthetic-redeemed-holding',assetId:redemption.identity.instrumentId,market:redemption.sourceMarket,currency:'CNY',
        scope:{kind:'unmanaged_residual',quantity:'20'},nodeKey:hash('synthetic-historical-node'),acceptedQuantity:'20',withdrawnQuantity:'0',
        createdAt:'2026-11-12T02:00:00Z',expiresAt:fixedUntil,fundingBatchRef:batchRef,events:[submitted,fill,settled],
        includedFillIds:[transitionFillKey(fill)],settledFillIds:[transitionFillKey(fill)]}
      await f.client.$transaction(async tx=>{
        await f.repository.put(tx,principal.principalId,accountId,'transition-obligation',obligation.id,obligation)
        const ctx=await f.repository.read(principal.principalId,accountId,tx)
        const row={kind:'included_settlement' as const,obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:1,
          snapshotId:ctx.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,cashLocation:'available' as const,source:policySource}
        ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[row],cashProof:null}
        ctx.transitionSettlementContinuations=[{row,originReconciliationId:'synthetic-preconfirmed-normal-pp-settlement',
          originSnapshotId:row.snapshotId,cashMaterialSha256:transitionCashMaterialHash(ctx),
          bridgeSha256:hash(['synthetic-preconfirmed',row,redemption.settledAt]),availableAt:redemption.settledAt}]
        await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',JSON.stringify(ctx),principal.principalId,accountId)
      })
      await assert.rejects(send('decidePlan',{runId:seed.id,decision:'accepted'},true,true),/TRANSITION_PP_FUNDING_BRIDGE_REQUIRED/)
      const part=settled.parts[0],ref='normal-pp-physical-bridge',claim=ppFundingBridgeClaimSchema.parse({
        schemaVersion:'fams.transition-pp-funding-bridge.v1',principalId:principal.principalId,accountId,currency:'CNY',batchRef,
        ppScopeSha256:metadata.scopeSha256,stageInputSha256:metadata.stageInputSha256,ledgerSha256:metadata.ledgerSha256,
        commonSessionsSha256:metadata.commonSessionsSha256,lookthroughSha256:metadata.lookthroughSha256,redemption:redemption.identity,
        parts:[{partKey:hash([settled.brokerNamespace,settled.market,settled.settlementId,part.settlementPartId]),obligationId:obligation.id,
          settlementEventId:settled.eventId,settlementEventSha256:hash(settled),partSha256:hash(part)}],asOf:fixedAt,validUntil:fixedUntil})
      const wrong={...claim,redemption:{...claim.redemption,settlementEventSha256:hash('same-value-wrong-PP-event')}}
      await attach({ppFundingBridges:[{ref,claim:wrong}],executionRefs:[{ref,sha256:hash(wrong)}]})
      await assert.rejects(send('decidePlan',{runId:seed.id,decision:'accepted'},true,true),/TRANSITION_PP_FUNDING_BRIDGE_REQUIRED/)
      assert.equal((await f.repository.entities(principal.principalId,accountId,'reservation')).length,0)
      await attach({ppFundingBridges:[{ref,claim}],executionRefs:[{ref,sha256:hash(claim)}]})
      const accepted=await send('decidePlan',{runId:seed.id,decision:'accepted'},true,true)
      assert.equal(accepted.plan.transitionDependencyRef.ppFundingBridges[0].sourceSha256,hash(claim))
      assert.equal(accepted.plan.transitionDependencyRef.runFundingPartAllocations[0].amount,'100')
      const reservation=await f.repository.entity<any>(principal.principalId,accountId,'reservation',seed.id)
      assert.equal(reservation.remainingCash,'100');assert.equal(reservation.ppPurchases[0].fundingKey,redemption.identity.fundingKey)
      checks.push('normal loader and original HTTP accept hash-bound PP historical settlement bridge; absent or same-value wrong event creates no reservation')
    }
  }finally{await app.close();await f.close()}
}

async function verifyPpAccountDecisions(variant: 'valid' | 'pp-transaction-daily' | 'pp-transaction-monthly' = 'valid') {
  const f = await makeCandidateFixture('normal-pp-account-control-' + variant, '10', originalPoolSha,true)
  const app = Fastify()
  const accountId = 'account-a'
  let time = new Date(fixedAt)
  const clock = () => time
  const principal = f.principal
  try {
    await adoptSyntheticLegacySlices(f, accountId)
    await adoptSyntheticLegacySlices(f, 'account-b')
    const seed = await f.request(accountId, 'previewFacts', {})
    await f.repository.command(principal.principalId, seed, async (_tx, ctx) => {
      const snapshot = ctx.snapshot!, policy = ctx.policy!, holding = snapshot.holdings[0]
      Object.assign(snapshot.cash, { availableAmount: '4000', asOf: fixedAt })
      snapshot.asOf = fixedAt
      Object.assign(holding, { assetId: 'asset-2', symbol: '009725', asOf: fixedAt })
      Object.assign(policy, { activeStageId: 'S1_CONSERVATIVE_REBUILD', activatedAt: '2026-11-01T00:00:00+08:00' })
      Object.assign(policy.constraints, { weights: ALIPAY_CONSERVATIVE_TRANSITION_POLICY.stages[1].weights,
        terminalWeights: { cash: 10, gold: 30, bond: 30, equity: 30 }, driftThresholdPercentagePoints: 3, cashCapacity: '4000' })
      const { policyHash: _hash, activatedAt: _at, humanReceiptRef: _receipt, ...core } = policy
      policy.policyHash = hash(core)
      const instance = Object.values(ctx.instances!)[0]
      instance.policy = policy
      const sourceSha256 = hash('synthetic-pp-valuation')
      ctx.valuation = { snapshotId: snapshot.snapshotId, asOf: fixedAt, sourceRef: 'synthetic-pp-valuation', sourceSha256,
        rows: [{ holdingId: holding.holdingId, expectedHoldingVersion: holding.version, assetId: holding.assetId, market: holding.market,
          currency: holding.currency, marketValue: '6000', cnyValue: '6000', observedAt: fixedAt, publishedAt: fixedAt,
          sourceSha256, fxSourceRef: null }] }
      return { seeded: true }
    })
    const current = () => f.repository.read(principal.principalId, accountId)
    const context = await current()
    const instance = listInstances(context, principal.principalId, accountId)[0]
    const view = instanceView(context, instance)
    const policy = instance.policy
    const scope: PlanningScope = { principalId: principal.principalId, accountId, basketId: instance.basketId,
      instanceId: instance.instanceId, strategyKey: instance.strategyKey, releaseId: policy.releaseId,
      ruleSha256: policy.constraints.ruleSha256, registrySha256: null, policyHash: policy.policyHash,
      snapshotHash: hash(view.snapshot), assignmentHash: hash(view.assignment) }
    const sources = loadNormalSources({ planning: [makePlanningBundle(scope, context.snapshot!.snapshotId, variant, 'transaction')],
      syntheticControl: true }, clock())
    const host = await registerNormalAccountApplication(app, { mode: 'attached', clock, database: f.repository.db,
      entryPolicy: { trustedOrigins: [], sessionCookieName: null }, authenticatedGrants: new Map([[token, principal]]),
      load: () => sources, candidateMcp: true })
    const url = '/api/v1/platform-workflow/v2/'
    const ready = await app.inject({ url: url + 'readiness?accountId=' + accountId + '&instanceId=' + encodeURIComponent(instance.instanceId), headers })
    const readiness = ready.json().currentReadiness
    if (!readiness?.currentManualPlanningEligible) process.stderr.write('SYNTHETIC_PP_ADMISSION ' + JSON.stringify(readiness?.blockers ?? ready.json().code) + '\n')
    check('PP normal loader attaches to the confirmed same-cut account and basket', readiness?.currentManualPlanningEligible === true)
    const command = async (action: string, payload: Record<string, unknown>, confirm = false, instanceAction = true) => {
      const state = await current()
      return { schemaVersion: 'fams.account-command.v2', accountId,
        ...(instanceAction ? { instanceId: instance.instanceId, expectedInstancePolicyVersion: instance.policyVersion } : {}),
        expectedSliceVersion: state.sliceVersion,
        expectedSnapshotVersion: state.snapshotVersion, action, payload, payloadSha256: hash(payload), idempotencyKey: randomUUID(),
        confirmation: confirm ? { confirmed: true, confirmationSource: 'agent_reported', userEvidenceRef: null } : null }
    }
    const send = (payload: unknown) => app.inject({ method: 'POST', url: url + 'actions', headers, payload: payload as object })
    const run = async () => {
      const response = await send(await command('startRun', { strategyKey: instance.strategyKey }))
      assert.equal(response.statusCode, 200, response.body)
      const id = response.json().runId as string
      for (let attempt = 0; attempt < 100; attempt++) {
        const detail = await host!.application!.getRunV2(principal, accountId, instance.instanceId, id)
        const finished = detail.run as { status: string; blockers: string[] }
        if (!['queued', 'running'].includes(finished.status)) {
          assert.equal(finished.status, 'succeeded', JSON.stringify(finished.blockers))
          return id
        }
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw Error('SYNTHETIC_PP_RUN_TIMEOUT')
    }
    const first = await run(), second = await run()
    const coordinate = (runId: string) => command('previewCoordinatedPlan', {
      expectedRoleVersion: context.roleVersion ?? 0, reason: 'synthetic account capacity',
      runRefs: [{ instanceId: instance.instanceId, runId }], legacyPlanRefs: [],
    }, false, false).then(send)
    if (variant !== 'valid') {
      const preview = await coordinate(first)
      assert.equal(preview.json().coordination?.status, 'ready', JSON.stringify(preview.json().coordination?.blockers ?? preview.json().code))
      const confirmed = await send(await command('confirmCoordinatedPlan', {
        draftId: preview.json().draft.id, decision: 'accepted', legs: null, reason: 'capacity control',
      }, true, false))
      assert.equal(confirmed.statusCode, 200, confirmed.body)
      const expected = variant === 'pp-transaction-daily' ? 'PP_DAILY_DEPLOYMENT_LIMIT' : 'PP_MONTHLY_RISK_LIMIT'
      const refreshed = await send(await command('decidePlan', { runId: second, decision: 'accepted' }, true))
      const nextCoordination = await coordinate(second)
      const reservations = await f.repository.entities<{ remainingCash: string }>(principal.principalId, accountId, 'reservation')
      check('coordinated and direct actions share ' + expected, refreshed.statusCode === 409 && refreshed.json().code === expected
        && nextCoordination.json().coordination?.blockers.includes(expected)
        && reservations.length === 1 && reservations[0].remainingCash === '100')
      return
    }
    const decline = await run(), modify = await run()
    const declined = await send(await command('decidePlan', { runId: decline, decision: 'rejected' }, true))
    check('PP rejection records a decision without reserving cash', declined.statusCode === 200
      && (await f.repository.entities(principal.principalId, accountId, 'reservation')).length === 0)
    const original = (await host!.application!.getRunV2(principal, accountId, instance.instanceId, modify)).run as { advice: { legs: unknown[] } }
    const modified = await send(await command('decidePlan', { runId: modify, decision: 'modified', legs: original.advice.legs }, true))
    check('PP modified legs require a qualified recalculation', modified.statusCode === 409 && modified.json().code === 'MODIFICATION_RECALCULATION_REQUIRED')
    const commands = await Promise.all([first, second].map(runId => command('decidePlan', { runId, decision: 'accepted' }, true)))
    const rollbackTrigger = 'sb_fixture_pp_plan_insert_failure'
    await f.repository.db.$executeRawUnsafe(
      "CREATE TRIGGER " + rollbackTrigger + " BEFORE INSERT ON PlatformAccountEntity "
      + "WHEN NEW.kind='plan' AND NEW.principalId='synthetic-normal-pp-account-control-valid' "
      + "BEGIN SELECT RAISE(ABORT, 'synthetic PP decision failure'); END")
    try {
      const forced = await send(commands[0])
      check('PP decision write failure rolls back reservation and can retry the same key', forced.statusCode >= 400
        && (await f.repository.entities(principal.principalId, accountId, 'reservation')).length === 0
        && await f.repository.entity(principal.principalId, accountId, 'plan', first) === null)
    } finally { await f.repository.db.$executeRawUnsafe('DROP TRIGGER ' + rollbackTrigger) }
    const responses = await Promise.all(commands.map(send))
    const winner = responses.findIndex(response => response.statusCode === 200)
    if (winner >= 0 && ['ACCOUNT_WRITE_CONFLICT', 'VERSION_CONFLICT'].includes(responses[1 - winner].json().code)) {
      const retryId = winner === 0 ? second : first
      responses[1 - winner] = await send(await command('decidePlan', { runId: retryId, decision: 'accepted' }, true))
    }
    if (winner < 0 || responses[1 - winner].json().code !== 'PP_FUNDING_CAPACITY_EXCEEDED')
      process.stderr.write('SYNTHETIC_PP_DECISIONS ' + JSON.stringify(responses.map(response => [response.statusCode, response.json().code])) + '\n')
    const active = await f.repository.entities<{ remainingCash: string }>(principal.principalId, accountId, 'reservation')
    check('two eligible PP runs compete for the same 198 net under the original writer', winner >= 0
      && responses[1 - winner].json().code === 'PP_FUNDING_CAPACITY_EXCEEDED' && active.length === 1 && active[0].remainingCash === '100')
    const loser = winner === 0 ? second : first, runId = winner === 0 ? first : second
    const refreshed = await send(await command('decidePlan', { runId: loser, decision: 'accepted' }, true))
    check('refreshed CAS still refuses PP funding; replay returns the first decision', refreshed.json().code === 'PP_FUNDING_CAPACITY_EXCEEDED'
      && hash((await send(commands[winner])).json()) === hash(responses[winner].json()))
    const submit = { reservationId: runId, legId: 'fixture-pp-buy', brokerExecutionId: 'synthetic-pp-submission',
      eventType: 'submitted', instrumentId: 'asset-1', direction: 'buy', quantity: '10', grossAmount: null, feeAmount: null,
      occurredAt: fixedAt, evidenceRef: 'synthetic-pp-submission-ref', relatedFillId: null,
      positionEffectPolicy: 'apply', snapshotIncludesExecution: false }
    const draft = await send(await command('previewExecution', submit))
    const persisted = await send(await command('confirmExecution', { draftId: draft.json().draft.id }, true))
    check('PP submission writes the original fact and never a fill', persisted.statusCode === 200
      && (await f.repository.entities<{ eventType: string }>(principal.principalId, accountId, 'execution-fact'))[0]?.eventType === 'submitted')
    time = new Date('2026-11-22T11:01:00Z')
    const partial = { ...submit, eventType: 'fill', brokerExecutionId: 'synthetic-pp-fill',
      evidenceRef: 'synthetic-pp-fill-ref', occurredAt: clock().toISOString(), quantity: '4', grossAmount: '40', feeAmount: '0' }
    const record = async (fact: object) => {
      const prepared = await send(await command('previewExecution', { ...fact }))
      const recorded = await send(await command('confirmExecution', { draftId: prepared.json().draft.id }, true))
      assert.equal(recorded.statusCode, 200, recorded.body)
    }
    await record(partial)
    check('PP partial fill spends 40 and keeps 60 reserved',
      (await f.repository.entity<{ remainingCash: string }>(principal.principalId, accountId, 'reservation', runId))?.remainingCash === '60')
    await record({ ...submit, eventType: 'cancel', brokerExecutionId: 'synthetic-pp-cancel', occurredAt: clock().toISOString(),
      evidenceRef: 'synthetic-pp-cancel-ref' })
    await record({ ...partial, eventType: 'settled', brokerExecutionId: 'synthetic-pp-settle', relatedFillId: partial.brokerExecutionId,
      evidenceRef: 'synthetic-pp-settle-ref' })
    const after = await current()
    check('PP cancel releases only unused cash; settlement makes exactly the filled shares sellable',
      after.snapshot?.cash.availableAmount === '3960' && after.snapshot.holdings.find(row => row.assetId === 'asset-1')?.sellableQuantity === '4')
    assertNewProcessReadback(principal.principalId, accountId, runId, 'PP', true)
  } finally {
    await app.close()
    await f.close()
  }
}

async function openAttachedSdk(app: ReturnType<typeof Fastify>, runtime: PlatformRuntime, principal: PlatformPrincipal,
  sdk: Client, local: Client) {
  const bearer = 'fams_mcp_synthetic-attached-test', tokenId = 'synthetic-attached-grant'
  await prisma.user.create({ data: { id: principal.principalId, name: 'synthetic attached SDK', email: 'sb-attached@isolation.test',
    passwordHash: 'no-login-fixture' } })
  await prisma.mcpAccessToken.create({ data: { id: tokenId, userId: principal.principalId, name: 'synthetic attached',
    tokenPrefix: 'test', tokenHash: sha256(bearer), scopesJson: '["platform:read","platform:write","portfolio:read"]' } })
  const grants = new Map([['token:' + tokenId, principal]])
  await app.register(publicPortfolioMcpHttpRouter, { prefix: '/mcp', platform: {
    runtime, forMcp: (who: PortfolioMcpPrincipal) => bindNormalMcpGrant(runtime, grants, who),
  } })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  await sdk.connect(new StreamableHTTPClientTransport(new URL(address + '/mcp'),
    { requestInit: { headers: { authorization: 'Bearer ' + bearer } } }))
  const forbidden = '/work/candidate/stdio-attached-must-stay-unopened.sqlite'
  await local.connect(new StdioClientTransport({
    command: '/usr/bin/node', args: ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs', '/work/candidate/src/mcp/portfolioStdio.ts'],
    env: { FAMS_MCP_USER_ID: principal.principalId, FAMS_PLATFORM_STDIO_ENABLED: 'true', FAMS_PLATFORM_STDIO_BASE: address,
      FAMS_PLATFORM_STDIO_ACCOUNT_IDS: [...principal.accountIds].join(','), FAMS_PLATFORM_STDIO_BEARER: token,
      FAMS_PLATFORM_STDIO_WRITE: 'true', DATABASE_URL: 'file:' + forbidden, FAMS_SQLITE_DATABASE_PATH: forbidden },
    stderr: 'pipe',
  }))
  return forbidden
}

function assertNewProcessReadback(principalId: string, accountId: string, runId: string, label: string, settled = false) {
  const result = spawnSync('/usr/bin/node', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs',
    '/work/candidate/scripts/platform/verify-sb-normal-source-assembly.ts', '--readback-only', principalId, accountId, runId, settled ? 'settled' : 'submitted'],
  { encoding: 'utf8', timeout: 15000 })
  writeFileSync('/work/results/readback-' + label + '.json', result.stdout ?? '')
  writeFileSync('/work/results/readback-' + label + '-stderr.log', result.stderr ?? '')
  check(label + ' plan, original reservation and execution facts read back in a new process', result.status === 0)
}

async function verifySyntheticPlanning() {
  const f = await makeCandidateFixture('normal-assembly-control', '10', originalPoolSha,true)
  let normalTime = new Date(fixedAt)
  const clock = () => normalTime
  const app = Fastify()
  const historyHost = Fastify()
  const sdk = new Client({ name: 'synthetic-attached-http', version: '1' })
  const local = new Client({ name: 'synthetic-attached-stdio', version: '1' })
  const accountId = 'account-b'
  try {
    await adoptSyntheticLegacySlices(f, 'account-a')
    await adoptSyntheticLegacySlices(f, accountId)
    let current = await f.repository.read(f.principal.principalId, accountId)
    const instance = listInstances(current, f.principal.principalId, accountId)[0]
    const command = (action: string, payload: unknown, confirmed = false, selected = false) => ({
      schemaVersion: 'fams.account-command.v2', accountId, action, payload, payloadSha256: hash(payload), idempotencyKey: randomUUID(),
      expectedSnapshotVersion: current.snapshotVersion, expectedSliceVersion: current.sliceVersion,
      ...(selected ? { instanceId: instance.instanceId, expectedInstancePolicyVersion: instance.policyVersion } : {}),
      confirmation: confirmed ? { confirmed: true, confirmationSource: 'agent_reported', userEvidenceRef: null } : null,
    })
    const snapshot = current.snapshot!
    const prepared = await f.service.mutate(f.principal, command('previewValuation', { snapshotId: snapshot.snapshotId, asOf: snapshot.asOf,
      sourceRef: 'synthetic-valuation', sourceSha256: hash('synthetic-valuation'), rows: [{
        holdingId: 'holding-1', expectedHoldingVersion: snapshot.holdings[0].version, assetId: 'asset-1', market: 'CN', currency: 'CNY',
        marketValue: '60', cnyValue: '60', fxSourceRef: null, observedAt: snapshot.asOf, publishedAt: snapshot.asOf, sourceSha256: hash('synthetic-valuation'),
      }] }))
    await f.service.mutate(f.principal, command('confirmValuation', { draftId: (prepared.draft as { id: string }).id }, true))
    current = await f.repository.read(f.principal.principalId, accountId)
    const view = instanceView(current, instance)
    const scope: PlanningScope = {
      principalId: f.principal.principalId, accountId, basketId: instance.basketId, instanceId: instance.instanceId,
      strategyKey: instance.policy.strategyKey, releaseId: instance.policy.releaseId, ruleSha256: instance.policy.constraints.ruleSha256,
      registrySha256: instance.policy.constraints.registrySha256, policyHash: instance.policy.policyHash,
      snapshotHash: hash(view.snapshot), assignmentHash: hash(view.assignment),
    }
    const valid = makePlanningBundle(scope, snapshot.snapshotId, 'valid')
    verifyScopedFacts(scope, valid)
    verifyNormalFilesystem(scope, snapshot.snapshotId, clock())
    const planSources = loadNormalSources({ planning: [valid], syntheticControl: true }, clock())
    const prerequisite = planSources.planning.planningEntryBlockers?.get(normalPlanningKey(scope)) ?? []
    const validation = evaluatePlanning(view, planSources.planning, clock(), projectAccountRisk(current, clock())).blockers
    if (planSources.planning.verifiedPlanning?.size !== 1 || validation.length) process.stderr.write(
      `SYNTHETIC_ETF_ADMISSION ${[...new Set([...prerequisite, ...validation])].join(',')}\n`)
    check('normalized fixed ETF package passed the original planning adapter', planSources.planning.verifiedPlanning?.size === 1 && validation.length === 0)
    const boundary = loadNormalSources({ planning: [makePlanningBundle(scope, snapshot.snapshotId, 'quote-five')], syntheticControl: true }, clock())
    check('fixed and current quote exactly five minutes old is eligible', boundary.planning.verifiedPlanning?.size === 1
      && evaluatePlanning(view, boundary.planning, clock(), projectAccountRisk(current, clock())).blockers.length === 0)
    const oneMsLater = new Date(Date.parse(fixedAt) + 1)
    check('five minutes plus one millisecond is stale at the later clock',
      evaluatePlanning(view, boundary.planning, oneMsLater, projectAccountRisk(current, oneMsLater)).blockers.includes('STALE_INPUT'))
    const syntheticInterval = [{ sessionId: 'synthetic', opensAt: '2026-11-22T10:40:00Z', closesAt: '2026-11-22T11:05:00Z' }]
    const old = { kind: 'quote', price: '1', sessionId: 'synthetic', observedAt: '2026-11-22T10:45:00Z', publishedAt: '2026-11-22T10:45:00Z' }
    check('pure 15-minute boundary only, no volatility entry integration',
      checkQuoteEvidence(old, syntheticInterval, Date.parse(fixedAt), 900000).ok
      && !checkQuoteEvidence(old, syntheticInterval, Date.parse(fixedAt) + 1, 900000).ok)
    const currentQuote = { ...old, observedAt: fixedAt, publishedAt: fixedAt }
    check('runtime quote accepts exact millisecond publication equality',
      checkQuoteEvidence(currentQuote, syntheticInterval, Date.parse(fixedAt), 300000).ok)
    check('runtime quote refuses publication beyond the cutoff within one millisecond',
      !checkQuoteEvidence({ ...currentQuote, publishedAt: '2026-11-22T11:00:00.0009Z' }, syntheticInterval, Date.parse(fixedAt), 300000).ok)
    check('runtime quote refuses reversed ordering hidden by submillisecond truncation',
      !checkQuoteEvidence({ ...currentQuote, observedAt: '2026-11-22T10:59:59.9999Z', publishedAt: '2026-11-22T10:59:59.9991Z' }, syntheticInterval, Date.parse(fixedAt), 300000).ok)
    const invalid: Array<[Variant, string]> = [
      ['quote-close', 'INPUT_INSUFFICIENT'], ['quote-nav', 'INPUT_INSUFFICIENT'], ['quote-zero', 'INPUT_INSUFFICIENT'],
      ['quote-no-session', 'MARKET_CALENDAR_REQUIRED'], ['quote-wrong-session', 'MARKET_CALENDAR_REQUIRED'],
      ['quote-break', 'MARKET_CLOSED'], ['quote-closed', 'MARKET_CLOSED'],
      ['quote-future', 'STALE_INPUT'], ['quote-unpublished', 'STALE_INPUT'], ['quote-reversed', 'STALE_INPUT'], ['quote-five-plus', 'STALE_INPUT'],
      ['quote-submillisecond-publication', 'STALE_INPUT'], ['quote-submillisecond-order', 'STALE_INPUT'], ['quote-ambiguous-session', 'MARKET_CALENDAR_REQUIRED'],
      ['missing-check', 'QUALIFICATION_CHECK_SET_INVALID'],
      ['negative-check', 'QUALIFICATION_CHECK_FAILED'], ['engine-replaced', 'ENGINE_EXPECTED_MISMATCH'],
      ['scope-replaced', 'PLANNING_SCOPE_MISMATCH'], ['registry-digest-swapped', 'PLANNING_ARTIFACT_BINDING_MISMATCH'],
      ['unsupported-formula', 'QUALIFICATION_CHECK_UNSUPPORTED'],
      ['wrong-window', 'QUALIFICATION_PROVENANCE_MISMATCH'], ['wrong-run', 'QUALIFICATION_PROVENANCE_MISMATCH'],
      ['wrong-input-set', 'PLANNING_INPUT_SOURCE_SET_MISMATCH'], ['same-evaluator', 'INDEPENDENT_EXPECTED_REQUIRED']]
    for (const [variant, blocker] of invalid) {
      const options = { planning: [makePlanningBundle(scope, snapshot.snapshotId, variant)], syntheticControl: true }
      const bad = loadNormalSources(options, clock())
      check('fixed package rejected ' + variant, bad.planning.verifiedPlanning?.size === 0
        && bad.planning.planningEntryBlockers?.get(normalPlanningKey(scope))?.includes(blocker) === true)
    }
    const bound = await registerNormalAccountApplication(app, { mode: 'attached', clock, database: f.repository.db,
      entryPolicy: { trustedOrigins: [], sessionCookieName: null }, authenticatedGrants: new Map([[token, f.principal]]),
      load: () => planSources, syntheticControl: true })
    const forbidden = await openAttachedSdk(app, bound!, f.principal, sdk, local)
    const clients = [sdk, local]
    const call = async (name: string, arguments_: Record<string, unknown>) =>
      Promise.all(clients.map(client => client.callTool({ name: 'platform_v2_' + name, arguments: arguments_ })))
    const sameSuccessful = async (name: string, args: Record<string, unknown>, rest: unknown) =>
      (await call(name, args)).every(result => result.isError !== true && hash(result.structuredContent) === hash(rest))
    const url = '/api/v1/platform-workflow/v2/'
    const params = { accountId, instanceId: instance.instanceId }
    const query = '?' + new URLSearchParams(params)
    const context = await app.inject({ url: url + 'readiness?accountId=' + accountId + '&instanceId=' + encodeURIComponent(instance.instanceId), headers })
    check('fixed source readiness is served by the attached host', context.statusCode === 200
      && context.json().currentReadiness?.currentManualPlanningEligible === true && bound?.application?.inputKind === 'synthetic_control')
    check('attached REST readiness, HTTP SDK and stdio SDK return one original context',
      await sameSuccessful('context', params, context.json()))
    const intake = { accountId, accountGroup: 'tonghuashun', currency: 'CNY', asOf: fixedAt,
      sourceRef: 'synthetic://attached-intake', sourceSha256: hash('synthetic-attached-intake'),
      sourceKind: 'excel', rows: [{ section: 'cash', sheet: 'fixture', rowIndex: 1, fields: { availableAmount: '100' } }] }
    const prepare = (endpoint: string, payload: object) => app.inject({ method: 'POST', url: url + endpoint, headers, payload })
    const preparation = await prepare('intake/prepare', intake)
    check('three attached transports return the same intake preparation DTO', preparation.statusCode === 200
      && await sameSuccessful('prepare_facts', { input: intake }, preparation.json()))
    const image = Buffer.from([255, 216, 255, 224, 0, 16, 1, 2, 3, 4, 255, 217])
    const imageSha256 = sha256(image), extractorId = 'synthetic-attached-extractor'
    const capture = { accountId, accountGroup: 'tonghuashun', currency: 'CNY', asOf: fixedAt,
      sourceRef: 'synthetic://attached-capture', sourceSha256: imageSha256, mimeType: 'image/jpeg',
      imageBase64: image.toString('base64'), extractorId, consent: { granted: true, extractorId, imageSha256 } }
    const unavailable = await prepare('capture/prepare', capture)
    check('three attached transports report CAPTURE_NOT_CONFIGURED without provider', unavailable.json().code === 'CAPTURE_NOT_CONFIGURED'
      && (await call('prepare_capture', { input: capture })).every(result => result.isError === true
        && (result.structuredContent as any)?.code === 'CAPTURE_NOT_CONFIGURED'))
    bound!.application!.configureCaptureExtractor({ id: extractorId, label: 'Synthetic attached fixture', kind: 'synthetic_control',
      extract: async () => ({ accountGroup: 'tonghuashun', currency: 'CNY', factsRows: intake.rows, executionRows: [] }) })
    const captured = await prepare('capture/prepare', capture)
    check('three attached transports return the same configured synthetic capture preparation', captured.statusCode === 200
      && await sameSuccessful('prepare_capture', { input: capture }, captured.json()))
    const deny = { ...intake, accountId: 'fixture-ungranted' }
    check('three attached transports refuse ungranted facts before mutation', (await prepare('intake/prepare', deny)).statusCode === 403
      && (await call('prepare_facts', { input: deny })).every(result => result.isError === true))
    const action = (action: string, payload: unknown, confirmed = false) =>
      app.inject({ method: 'POST', url: url + 'actions', headers, payload: command(action, payload, confirmed, true) })
    const startRequest = command('startRun', { strategyKey: instance.strategyKey }, false, true)
    const start = await prepare('actions', startRequest)
    check('three attached transports replay one qualified start command',
      start.statusCode === 200 && await sameSuccessful('action', { request: startRequest }, start.json()))
    const startSecond = await action('startRun', { strategyKey: instance.strategyKey })
    check('fixed source run was accepted by the original action route', start.statusCode === 200 && typeof start.json().runId === 'string')
    const readRun = async (runId: string) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const value = await bound!.application!.getRunV2(f.principal, accountId, instance.instanceId, runId)
        const run = value.run as { status: string; expiresAt: string; advice?: { legs: unknown[] }; blockers: string[]; completedAt: string }
        if (!['queued', 'running'].includes(run.status)) return run
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw Error('SYNTHETIC_NORMAL_RUN_TIMEOUT')
    }
    const runIds: string[] = [start.json().runId, startSecond.json().runId]
    const runs = await Promise.all(runIds.map(readRun))
    check('fixed engine generated one original advised leg per run', runs.every(run => run.status === 'succeeded' && run.advice?.legs.length === 1
      && Date.parse(run.expiresAt) === Date.parse('2026-11-22T11:01:00Z')))
    const application = bound!.application! as any
    const originalChange = application.internalRunChange.bind(application)
    const originalEvaluation = application.evaluateInstancePlanning.bind(application)
    let completing = false
    application.internalRunChange = (principal: unknown, account: string, run: string, phase: string, work: (...args: any[]) => unknown) =>
      originalChange(principal, account, run, phase, async (...args: any[]) => {
        completing = phase === 'complete'
        try { return await work(...args) } finally { completing = false }
      })
    application.evaluateInstancePlanning = async (...args: any[]) => {
      const result = await originalEvaluation(...args)
      if (completing) normalTime = new Date('2026-11-22T11:01:00Z')
      return result
    }
    try {
      normalTime = new Date('2026-11-22T11:00:59.999Z')
      const crossing = await action('startRun', { strategyKey: instance.strategyKey })
      check('cross-boundary fixture enters through the original start action', crossing.statusCode === 200)
      const blocked = await readRun(crossing.json().runId)
      check('funding read crossing session close cannot publish a successful instance advice',
        blocked.status === 'blocked_external' && blocked.blockers.includes('MARKET_CLOSED') && blocked.advice === null
        && blocked.expiresAt === null && blocked.completedAt === '2026-11-22T11:01:00.000Z'
        && (await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length === 0)
    } finally {
      application.internalRunChange = originalChange
      application.evaluateInstancePlanning = originalEvaluation
      normalTime = new Date(fixedAt)
    }
    const runDetail = await app.inject({ url: url + 'history/' + runIds[0] + query, headers })
    check('three attached transports return the same qualified run', runDetail.statusCode === 200
      && await sameSuccessful('run', { ...params, runId: runIds[0] }, runDetail.json()))
    const declineStart = await action('startRun', { strategyKey: instance.strategyKey })
    const declineId = declineStart.json().runId as string
    const declineRun = await readRun(declineId)
    assert.equal(declineRun.status, 'succeeded')
    const modify = await action('decidePlan', { runId: declineId, decision: 'modified', legs: declineRun.advice!.legs }, true)
    check('normal ETF modification without fixed recalculation is correctly insufficient',
      modify.statusCode === 409 && modify.json().code === 'MODIFICATION_RECALCULATION_REQUIRED')
    const decline = await action('decidePlan', { runId: declineId, decision: 'rejected' }, true)
    check('normal ETF rejection records the decision with zero reservations', decline.statusCode === 200
      && (await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length === 0
      && (await f.repository.entity<{ decision: string }>(f.principal.principalId, accountId, 'plan', declineId))?.decision === 'rejected')
    const decisionRequests = runIds.map(runId => command('decidePlan', { runId, decision: 'accepted' }, true, true))
    const decisions = await Promise.all(decisionRequests.map(request => prepare('actions', request)))
    const accepted = decisions.filter(response => response.statusCode === 200)
    check('concurrent fixed ETF plans share the original reservation transaction', accepted.length === 1
      && Object.keys(executionBoundary).every(lock => accepted[0].json().executionBoundary[lock] === false)
      && (await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length === 1)
    const runId: string = accepted[0].json().runId
    const acceptedIndex = decisions.findIndex(response => response.statusCode === 200)
    check('three attached transports confirm one decision using the same key and one reservation',
      await sameSuccessful('action', { request: decisionRequests[acceptedIndex] }, accepted[0].json())
      && (await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length === 1
      && !existsSync(forbidden) && (await prisma.mcpAccessToken.findUnique({ where: { id: 'synthetic-attached-grant' } }))?.lastUsedAt === null)
    const historyList = await app.inject({ url: url + 'history' + query, headers })
    check('three attached transports read the same history', historyList.statusCode === 200
      && await sameSuccessful('history', params, historyList.json()))
    const rejectedRunId = runIds.find(id => id !== runId)!
    normalTime = new Date('2026-11-22T11:01:00Z')
    const expired = await action('decidePlan', { runId: rejectedRunId, decision: 'accepted' }, true)
    check('generated plan expires at session close and cannot create another reservation', expired.statusCode === 409
      && expired.json().code === 'PLAN_EXPIRED' && (await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length === 1)
    await sdk.close()
    await local.close()
    await app.close()
    const reopened = await registerNormalAccountApplication(historyHost, { mode: 'attached', clock, database: f.repository.db,
      entryPolicy: { trustedOrigins: [], sessionCookieName: null }, authenticatedGrants: new Map([[token, f.principal]]),
      load: () => loadNormalSources({}, clock()) })
    const history = await reopened!.application!.getRunV2(f.principal, accountId, instance.instanceId, runId)
    check('history survives detaching qualification inputs', (history.run as { status: string }).status === 'succeeded' && history.stale === true)
    const submit = { reservationId: runId, legId: 'fixture-etf-buy', brokerExecutionId: 'synthetic-post-expiry-fact',
      eventType: 'submitted', instrumentId: 'asset-1', direction: 'buy', quantity: '10', grossAmount: null, feeAmount: null,
      occurredAt: clock().toISOString(), evidenceRef: 'synthetic-submission-record', relatedFillId: null,
      positionEffectPolicy: 'apply', snapshotIncludesExecution: false }
    const draft = await reopened!.application!.mutate(f.principal, command('previewExecution', submit, false, true))
    const write = command('confirmExecution', { draftId: (draft.draft as { id: string }).id }, true, true)
    const acceptedFact = await reopened!.application!.mutate(f.principal, write)
    const replayedFact = await reopened!.application!.mutate(f.principal, write)
    check('existing reservation fact after qualification removal is recorded once', hash(acceptedFact) === hash(replayedFact)
      && (await f.repository.entities(f.principal.principalId, accountId, 'execution-fact')).length === 1)
    const record = async (fact: object) => {
      current = await f.repository.read(f.principal.principalId, accountId)
      const preview = await reopened!.application!.mutate(f.principal, command('previewExecution', fact, false, true))
      return reopened!.application!.mutate(f.principal, command('confirmExecution', { draftId: (preview.draft as { id: string }).id }, true, true))
    }
    const partial = { ...submit, eventType: 'fill', brokerExecutionId: 'synthetic-etf-fill',
      evidenceRef: 'synthetic-etf-fill-ref', quantity: '4', grossAmount: '24', feeAmount: '0' }
    await record(partial)
    await record({ ...submit, eventType: 'cancel', brokerExecutionId: 'synthetic-etf-cancel', evidenceRef: 'synthetic-etf-cancel-ref' })
    await record({ ...partial, eventType: 'settled', brokerExecutionId: 'synthetic-etf-settle', relatedFillId: partial.brokerExecutionId,
      evidenceRef: 'synthetic-etf-settle-ref' })
    const after = await f.repository.read(f.principal.principalId, accountId)
    check('ETF expiry preserves actual partial fill, cancellation and settlement', after.snapshot?.cash.availableAmount === '76'
      && after.snapshot.holdings[0].sellableQuantity === '14')
    assertNewProcessReadback(f.principal.principalId, accountId, runId, 'ETF', true)
  } finally {
    await sdk.close()
    await local.close()
    await historyHost.close()
    await app.close()
    await f.close()
  }
}

async function verifyDisabledLegacyStdio() {
  const legacy = new Client({ name: 'isolated-legacy-stdio', version: '1' })
  const transport = new StdioClientTransport({
    command: '/usr/bin/node', args: ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs', '/work/candidate/src/mcp/portfolioStdio.ts'],
    env: { FAMS_MCP_USER_ID: principalId, DATABASE_URL: 'file:' + databaseFile, FAMS_SQLITE_DATABASE_PATH: databaseFile,
      FAMS_PLATFORM_STDIO_ENABLED: 'false', FAMS_SQLITE_JOURNAL_MODE: 'DELETE' },
    stderr: 'pipe',
  })
  try {
    await legacy.connect(transport)
    const tools = (await legacy.listTools()).tools.map(tool => tool.name).sort()
    check('disabled stdio keeps its original tool inventory', tools.length === PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.length
      && PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.every(name => tools.includes(name)))
    const result = await legacy.callTool({ name: 'portfolio_get_current_state', arguments: { accountScope: 'alipay' } })
    const value = result.structuredContent as { schemaVersion?: string; accountScope?: string } | undefined
    check('disabled stdio runs the legacy handler and returns its DTO', result.isError !== true
      && value?.schemaVersion === 'fams.mcp.portfolio-state.v1' && value.accountScope === 'alipay')
  } finally { await legacy.close() }
}

async function prepareLegacyStore() {
  const schemaPath = '/repo/backend/node_modules/.prisma/client/schema.prisma'
  check('disposable legacy schema matches the pinned generated client',
    sha256(readFileSync(schemaPath)) === 'f63a7b323019c54c3d89ba17f2be8b6262f1fd90cb9263878169b1f302d4af25')
  const schema = spawnSync('/usr/bin/node', ['/repo/backend/node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate',
    '--schema', schemaPath], { encoding: 'utf8', timeout: 45000 })
  writeFileSync('/work/results/disposable-schema-stdout.log', schema.stdout ?? '')
  writeFileSync('/work/results/disposable-schema-stderr.log', schema.stderr ?? '')
  check('original legacy schema prepared only in the disposable fixture', schema.status === 0)
  await prisma.user.create({ data: { id: principalId, name: 'synthetic infrastructure fixture', email: 'sb-normal-mcp@isolation.test',
    passwordHash: 'no-login-fixture' } })
  await portfolioMcpAuthService.ensureStorage()
  await prisma.mcpAccessToken.create({ data: {
    id: 'synthetic-observe-grant', userId: principalId, name: 'isolation-only', tokenPrefix: 'test',
    tokenHash: sha256(httpToken), scopesJson: '["platform:read","portfolio:read"]',
  } })
}

async function verifyLegacyState(client: Client) {
  const result = await client.callTool({ name: 'portfolio_get_current_state', arguments: { accountScope: 'alipay' } })
  const dto = result.structuredContent as { schemaVersion?: string; accountScope?: string; code?: string; message?: string;
    executionBoundary?: typeof executionBoundary } | undefined
  if (result.isError && typeof dto?.code === 'string') {
    process.stderr.write('LEGACY_STATE_ERROR ' + dto.code + '\n')
    if (dto.code === 'ENOENT') writeFileSync('/work/results/legacy-missing-file.json', JSON.stringify({ message: dto.message }))
    if (legacyOnly && dto.code === 'PORTFOLIO_MCP_INTERNAL_ERROR') {
      try {
        const { portfolioWorkflowFacade } = await import('../../src/services/mcp/portfolioWorkflowFacade.js')
        await portfolioWorkflowFacade.getCurrentState(principalId, 'alipay')
        writeFileSync('/work/results/legacy-direct-diagnostic.json', JSON.stringify({ directRead: 'succeeded' }))
      } catch (error) {
        writeFileSync('/work/results/legacy-direct-diagnostic.json', JSON.stringify({
          name: error instanceof Error ? error.name : 'Unknown',
          message: error instanceof Error ? error.message : 'Unknown',
          stack: error instanceof Error ? error.stack : undefined,
        }))
      }
    }
  }
  check('configured normal HTTP keeps the old portfolio-state handler and DTO', result.isError !== true
    && dto?.schemaVersion === 'fams.mcp.portfolio-state.v1' && dto.accountScope === 'alipay'
    && Object.keys(executionBoundary).every(lock => dto.executionBoundary?.[lock as keyof typeof executionBoundary] === false))
  const oldReducer = await import('../../src/services/allocation/portfolioExecutionFactService.js')
  check('old execution fact service re-exports the same pure reducer', oldReducer.applyPortfolioExecutionEvent === applyPortfolioExecutionEvent)
}

async function verifyLegacyPolicy() {
  mkdirSync('/work/candidate/legacy-policy', { mode: 0o700 })
  const policy = spawnSync('/usr/bin/node', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs',
    '/work/candidate/scripts/verify-investment-workflow-portfolio-policy.ts'],
  { encoding: 'utf8', timeout: 45000, cwd: '/work/candidate/legacy-policy' })
  writeFileSync('/work/results/legacy-portfolio-policy-stdout.log', policy.stdout ?? '')
  writeFileSync('/work/results/legacy-portfolio-policy-stderr.log', policy.stderr ?? '')
  check('original portfolio policy regression passes on disposable schema', policy.status === 0)
}

async function verifyLegacyAddon() {
  const staticCatalog = await import('../../src/services/strategy/assetStrategyCatalog.js')
  check('legacy catalog can load only its pinned static binding', staticCatalog.C4_RESEARCH_BINDING_SHA256 ===
    'ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db')
  const configPath = '/repo/normal-assembly-legacy-startup.json', config = readFileSync(configPath)
  const composition = await composePlatformWorkflow(app, undefined, { FAMS_PLATFORM_MODE: 'observe', FAMS_PLATFORM_CONFIG_PATH: configPath,
    FAMS_PLATFORM_CONFIG_BYTES: String(config.length), FAMS_PLATFORM_CONFIG_SHA256: sha256(config), FAMS_PLATFORM_GRANT_TEST: token }, clock)
  await app.register(publicPortfolioMcpHttpRouter, { prefix: '/mcp', platform: composition })
  await prepareLegacyStore()
  const otherToken = 'fams_mcp_isolated-legacy-only'
  await prisma.mcpAccessToken.create({ data: {
    id: 'synthetic-unmapped-legacy-token', userId: principalId, name: 'isolation-only', tokenPrefix: 'test',
    tokenHash: sha256(otherToken), scopesJson: '["portfolio:read"]',
  } })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const transport = (token: string) => new StreamableHTTPClientTransport(new URL(address + '/mcp'),
    { requestInit: { headers: { authorization: 'Bearer ' + token } } })
  await client.connect(transport(httpToken))
  tools = (await client.listTools()).tools.map(tool => tool.name).sort()
  check('normal HTTP serves one unique combined registry', tools.length === new Set(tools).size
    && PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.every(name => tools.includes(name)) && tools.includes('platform_v2_observations')
    && routes.filter(route => route === 'POST /mcp').length === 1)
  await verifyLegacyState(client)
  const unmapped = new Client({ name: 'isolated-legacy-unmapped-token', version: '1' })
  await unmapped.connect(transport(otherToken))
  try {
    const inventory = (await unmapped.listTools()).tools.map(item => item.name)
    check('legacy bearer without a platform grant keeps only the legacy inventory', inventory.length === PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.length
      && PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.every(name => inventory.includes(name)))
  } finally { await unmapped.close() }
  check('normal HTTP token verification left both access stamps untouched',
    await prisma.mcpAccessToken.count({ where: { lastUsedAt: null } }) === 2)
  await client.close()
  await verifyDisabledLegacyStdio()
  await verifyLegacyPolicy()
}

if (legacyOnly) {
  try { await verifyLegacyAddon() }
  catch (error) {
    if (error instanceof assert.AssertionError)
      process.stderr.write(`LEGACY_ADDON_ASSERTION ${error.message.split('\n')[0]}\n`)
    else if (error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message)) process.stderr.write(error.message + '\n')
    else if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      && /^[A-Z0-9_]+$/.test(error.code)) process.stderr.write(error.code + '\n')
    process.exitCode = 1
  } finally {
    await client.close()
    await app.close()
    await prisma.$disconnect()
    writeFileSync('/work/results/legacy-addon.json', JSON.stringify({ checks, tools, routes: routes.sort(),
      inputKind: 'synthetic_legacy_transport_profile', exitCode: process.exitCode ?? 0 }, null, 2))
  }
  process.exit(process.exitCode ?? 0)
}

if (readbackOnly) {
  try {
    const [principalId, accountId, runId, expectedStatus] = process.argv.slice(process.argv.indexOf('--readback-only') + 1)
    const repository = new AccountRepository(prisma)
    const plan = await repository.entity<{ decision: string }>(principalId, accountId, 'plan', runId)
    const reservation = await repository.entity<{ status: string; remainingCash: string }>(principalId, accountId, 'reservation', runId)
    const facts = (await repository.entities<{ reservationId: string; eventType: string }>(principalId, accountId, 'execution-fact'))
      .filter(row => row.reservationId === runId)
    assert.equal(plan?.decision, 'accepted')
    assert.equal(reservation?.status, expectedStatus)
    assert.deepEqual(facts.map(row => row.eventType).sort(), expectedStatus === 'settled'
      ? ['cancel', 'fill', 'settled', 'submitted'] : ['submitted'])
    process.stdout.write(JSON.stringify({ decision: plan.decision, status: reservation.status, remainingCash: reservation.remainingCash, facts: facts.length }))
  } finally { await prisma.$disconnect() }
  process.exit(0)
}

if (quoteOnly) {
  try {
    await prepareLegacyStore()
    verifyObservationProjection()
    await verifySyntheticPlanning()
    await verifyPpAccountDecisions()
  } finally {
    await prisma.$disconnect()
    writeFileSync('/work/results/attachment-etf-controls.json', JSON.stringify({ inputKind: 'synthetic_controls', checks }, null, 2))
  }
  process.exit(0)
}

if (coreOnly) {
  try {
    await prepareLegacyStore()
    await verifyPpAccountDecisions()
    await verifyPpAccountDecisions('pp-transaction-daily')
    await verifyPpAccountDecisions('pp-transaction-monthly')
    verifySyntheticPp()
    verifyObservationProjection()
    verifyAggregateSourceBound()
    await verifyIndependentFactRecords()
    await verifyNormalTransitionPolicySources()
    await verifyNormalPpTransitionFunding('batch')
    await verifyNormalPpTransitionFunding('independent')
    await verifySyntheticPlanning()
    const transport = await verifyNormalTransportControls()
    checks.push(...transport.checks)
  } finally {
    await prisma.$disconnect()
    writeFileSync('/work/results/normal-core.json', JSON.stringify({ inputKind: 'synthetic_control', checks }, null, 2))
  }
  process.exit(0)
}

try {
  const disabled = Fastify()
  try {
    check('default startup leaves platform routes disabled', await composePlatformWorkflow(disabled, undefined, {}, clock) === null
      && (await disabled.inject({ url: '/api/v1/platform-workflow/v2/capabilities' })).statusCode === 404)
  } finally { await disabled.close() }
  const configPath = '/repo/normal-assembly-startup.json'
  const config = readFileSync(configPath)
  const composition = await composePlatformWorkflow(app, undefined, {
    FAMS_PLATFORM_MODE: 'observe', FAMS_PLATFORM_CONFIG_PATH: configPath,
    FAMS_PLATFORM_CONFIG_BYTES: String(config.length), FAMS_PLATFORM_CONFIG_SHA256: sha256(config),
    FAMS_PLATFORM_GRANT_TEST: token, FAMS_PLATFORM_GRANT_TEST_NO_READ: 'isolated-wrong-scope',
    FAMS_PLATFORM_GRANT_TEST_OTHER: 'isolated-wrong-subject',
  }, clock)
  const runtime = composition?.runtime
  check('mapped both fixed archive accounts', runtime?.sources?.observations.size === 2)
  check('observe has no repository or application', runtime?.application === null)
  app.get('/api/v1/mcp/isolation-control', async () => ({ available: true }))
  app.get('/health', async () => ({ status: 'ok', database: 'ok', scope: 'isolated-archive-observation-only' }))
  app.all('/api/*', async (_request, reply) => reply.code(503).send({ code: 'LEGACY_SERVICE_NOT_INCLUDED_IN_SB_CANDIDATE' }))
  check('normal platform registration does not own /mcp', routes.every(route => !route.endsWith(' /mcp')))
  await app.register(publicPortfolioMcpHttpRouter, { prefix: '/mcp', platform: composition })
  servePlatformCandidateFrontend(app, '/work/frontend/dist', token)
  check('normal registration leaves unrelated API untouched', (await app.inject({ url: '/api/v1/mcp/isolation-control' })).statusCode === 200)
  await prepareLegacyStore()
  const platformTables = () => prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM sqlite_schema WHERE name GLOB 'Platform*' ORDER BY name")
  const before = await platformTables()
  check('platform tables absent before observe', before.length === 0)
  const address = await app.listen({ host: '127.0.0.1', port: 4173 })
  await client.connect(new StreamableHTTPClientTransport(new URL(address + '/mcp'),
    { requestInit: { headers: { authorization: 'Bearer ' + httpToken } } }))
  tools = (await client.listTools()).tools.map(tool => tool.name).sort()
  check('SDK inventory is unique and includes all legacy tools', tools.length === new Set(tools).size
    && tools.includes('platform_v2_observations') && PUBLIC_PORTFOLIO_MCP_TOOL_NAMES.every(name => tools.includes(name)))
  check('normal registry appends a scoped observation resource', (await client.listResourceTemplates()).resourceTemplates
    .filter(template => template.uriTemplate === 'fams-account://{accountId}/observations').length === 1)
  const duplicate = await app.inject({ method: 'POST', url: '/mcp', headers: {
    authorization: 'Bearer ' + httpToken, 'content-type': 'application/json',
  }, payload: '{"jsonrpc":"2.0","id":1,"method":"tools/list","method":"tools/call"}' })
  check('normal HTTP parser rejects duplicate request keys', duplicate.statusCode === 400)
  const forbiddenDb = '/work/candidate/stdio-must-stay-unopened.sqlite'
  await stdio.connect(new StdioClientTransport({
    command: '/usr/bin/node', args: ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs', '/work/candidate/src/mcp/portfolioStdio.ts'],
    env: { FAMS_MCP_USER_ID: principalId, FAMS_PLATFORM_STDIO_ENABLED: 'true', FAMS_PLATFORM_STDIO_BASE: address,
      FAMS_PLATFORM_STDIO_ACCOUNT_IDS: accounts.join(','), FAMS_PLATFORM_STDIO_BEARER: token,
      DATABASE_URL: 'file:' + forbiddenDb, FAMS_SQLITE_DATABASE_PATH: forbiddenDb },
    stderr: 'pipe',
  }))
  stdioTools = (await stdio.listTools()).tools.map(tool => tool.name).sort()
  check('stdio and HTTP tool inventory equal', JSON.stringify(stdioTools) === JSON.stringify(tools))
  const legacyScoped = await client.callTool({ name: 'portfolio_get_current_state', arguments: { accountId: accounts[0] } })
  check('legacy names refuse explicit platform scope before executing', legacyScoped.isError === true)
  const capabilities = await app.inject({ url: '/api/v1/platform-workflow/v2/capabilities', headers })
  const capabilityPayload = capabilities.json()
  check('observe grant is read-only even with write scope', capabilities.statusCode === 200 && capabilityPayload.storageReady === false
    && capabilityPayload.writeEnabled === false && capabilityPayload.observationsEnabled === true)
  for (const accountId of accounts) {
    const query = '?accountId=' + encodeURIComponent(accountId)
    const rest = await app.inject({ url: observationRoute + query, headers })
    const payload = rest.json()
    check('REST observation is private and available', rest.statusCode === 200 && rest.headers['cache-control'] === 'no-store' && payload.status === 'succeeded')
    const result = await client.callTool({ name: 'platform_v2_observations', arguments: { accountId } })
    check('SDK and REST observations are equal', JSON.stringify(result.structuredContent) === JSON.stringify(payload))
    const fromStdio = await stdio.callTool({ name: 'platform_v2_observations', arguments: { accountId } })
    check('stdio proxy and REST observations are equal', JSON.stringify(fromStdio.structuredContent) === JSON.stringify(payload))
    const observation: AccountObservation = payload.observation
    check('observation is account-bound and fees remain unknown', observation.accountId === accountId
      && observation.principalId === principalId && observation.currentFee.value === null
      && observation.cash.frozen.value === null && payload.readOnly === true)
    if (observation.accountGroup === 'alipay') {
      check('Alipay amount-only holdings retain the observed time and missing shares', observation.holdings.length === 8
        && observation.holdings.every(row => row.total.value === null && row.sellable.value === null && row.frozen.value === null
          && row.marketValue.value !== null && row.marketValue.basis.factAt === '2026-10-23T10:05:00+08:00'))
    } else {
      check('Tonghuashun quantity and unknown fact time are independent', observation.holdings.length === 6
        && observation.holdings.every(row => row.total.value !== null && row.total.basis.factAt === null && row.total.basis.recordedAt !== null))
      check('historical orders and user statement coexist', observation.obligations.userStatement?.noInTransit === true
        && observation.obligations.userStatement.noOrders && observation.obligations.historicalOrders?.observed === 249
        && observation.obligations.historicalOrders.unresolved === 240 && observation.historicalFeeCoverage?.rows === 118
        && observation.historicalFeeCoverage.nonzeroRows === 113)
    }
    for (const name of ['context', 'performance', 'readiness', 'history', 'account-history']) {
      const pending = await app.inject({ url: '/api/v1/platform-workflow/v2/' + name + query, headers })
      check('scoped storage routes return 503', pending.statusCode === 503 && pending.json().code === 'PLATFORM_STORAGE_NOT_READY')
    }
    check('extra query rejected', (await app.inject({ url: observationRoute + query + '&unexpected=1', headers })).statusCode === 400)
    check('wrong scope denied', (await app.inject({ url: observationRoute + query,
      headers: { authorization: 'Bearer isolated-wrong-scope' } })).statusCode === 403)
    const foreign = await app.inject({ url: observationRoute + query, headers: { authorization: 'Bearer isolated-wrong-subject' } })
    check('wrong subject cannot see any observations', foreign.statusCode === 200 && foreign.json().observation === null)
    check('unauthenticated read denied', (await app.inject({ url: observationRoute + query })).statusCode === 401)
  }
  check('wrong account denied', (await app.inject({ url: observationRoute + '?accountId=synthetic-ungranted', headers })).statusCode === 403)
  check('history use cannot load observations', loadNormalSources({ observation: { ...pin, requiredUse: 'read_history' } }, clock()).observations.size === 0)
  check('declaration hash drift cannot load observations', loadNormalSources({ observation: { ...pin, declarationSha256: '0'.repeat(64) } }, clock()).observations.size === 0)
  check('platform discovery and observations never opened the stdio database', !existsSync(forbiddenDb))
  check('platform HTTP auth did not touch lastUsedAt', (await prisma.mcpAccessToken.findUnique({ where: { id: 'synthetic-observe-grant' } }))?.lastUsedAt === null)
  check('platform tables absent after observe', (await platformTables()).length === 0)
  await verifyLegacyState(client)
  await stdio.close()
  await client.close()
  await verifyDisabledLegacyStdio()
  const ui = spawn('/usr/bin/node', ['/repo/scripts/verify-sb-transition-ui.mjs', '--archive-observation'],
    { stdio: ['ignore', 'inherit', 'inherit'], timeout: 95000, killSignal: 'SIGKILL' })
  const browserExit = await new Promise<number>(resolve => { ui.on('error', () => resolve(1)); ui.on('exit', code => resolve(code ?? 1)) })
  const absent = Fastify()
  const attachOptions = {
    mode: 'attached' as const, database: prisma, clock, entryPolicy: { trustedOrigins: [], sessionCookieName: null },
    authenticatedGrants: new Map([[token, principal]]), load: () => loadNormalSources({ observation: pin }, clock()),
  }
  try {
    const fallback = await registerNormalAccountApplication(absent, attachOptions)
    check('attach with missing schema downgrades to observe', fallback?.application === null && (await platformTables()).length === 0)
  } finally { await absent.close() }
  const repository = new AccountRepository(prisma)
  await repository.initialize()
  await repository.put(prisma, 'synthetic-attached-control', 'synthetic-account', 'run', 'queued-run', { status: 'queued' })
  const ledgerBefore = await prisma.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity ORDER BY rowid')
  const attached = Fastify()
  try {
    const host = await registerNormalAccountApplication(attached, attachOptions)
    check('attach found the existing store', host?.application !== null)
    const response = await attached.inject({ url: '/api/v1/platform-workflow/v2/context?accountId=' + encodeURIComponent(accounts[0]), headers })
    check('attached context does not create a confirmed archive snapshot', response.statusCode === 200 && response.json().context.snapshot === null)
    const byAttach = await attached.inject({ url: observationRoute + '?accountId=' + encodeURIComponent(accounts[0]), headers })
    const byObserve = await app.inject({ url: observationRoute + '?accountId=' + encodeURIComponent(accounts[0]), headers })
    check('observe and attached return identical observations', byAttach.statusCode === 200 && byAttach.body === byObserve.body)
    const ledgerAfter = await prisma.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity ORDER BY rowid')
    check('attach and reads never recover queued work or write observations', JSON.stringify(ledgerAfter) === JSON.stringify(ledgerBefore))
    storage = { platformTablesBeforeObserve: before.length, platformTablesAfterAttachment: (await platformTables()).length,
      retainedQueuedRows: (ledgerAfter as unknown[]).length, stdioDatabaseOpened: existsSync(forbiddenDb), updatedMcpLastUsed: false }
  } finally { await attached.close() }
  instant = new Date('2026-11-28T00:00:00Z')
  const expired = await app.inject({ url: observationRoute + '?accountId=' + encodeURIComponent(accounts[0]), headers })
  check('expired observation hides data', expired.statusCode === 200 && expired.json().observation === null
    && expired.json().blockers.includes('SOURCE_USE_EXPIRED'))
  check('exactly one normal MCP POST', routes.filter(route => route === 'POST /mcp').length === 1)
  verifySealedReader()
  verifySyntheticPp()
  verifyObservationProjection()
  verifyAggregateSourceBound()
  await verifyIndependentFactRecords()
  await verifyNormalTransitionPolicySources()
  await verifyNormalPpTransitionFunding('batch')
  await verifyNormalPpTransitionFunding('independent')
  await verifySyntheticPlanning()
  await verifyPpAccountDecisions()
  await verifyPpAccountDecisions('pp-transaction-daily')
  await verifyPpAccountDecisions('pp-transaction-monthly')
  checks.push(...(await verifyNormalTransportControls()).checks)
  await verifyLegacyPolicy()
  check('original App observes both accounts and ActualPerformance remains insufficient', browserExit === 0)
} catch (error) {
  // The archive and structured responses contain private account values.
  process.stderr.write(`NORMAL_ASSEMBLY_FAILED_AFTER_${checks.length}\n`)
  if (error instanceof assert.AssertionError && typeof error.message === 'string' && !error.message.includes('\n'))
    process.stderr.write(`NORMAL_ASSEMBLY_ASSERTION ${error.message}\n`)
  else if (error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message)) process.stderr.write(error.message + '\n')
  else if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    && /^[A-Z0-9_]+$/.test(error.code)) process.stderr.write(error.code + '\n')
  process.exitCode = 1
} finally {
  await client.close()
  await stdio.close()
  await app.close()
  await prisma.$disconnect()
  writeFileSync('/work/results/ui-host-cleanup.json', JSON.stringify({ httpClosed: !app.server.listening, databaseDisconnected: true }))
  writeFileSync('/work/results/normal-assembly.json', JSON.stringify({
    stage: 'S-B', mode: 'authorized_archive_observation', completeStageAccepted: false, checks, routes: routes.sort(), tools, stdioTools, storage,
    exitCode: process.exitCode ?? 0,
  }, null, 2))
}
