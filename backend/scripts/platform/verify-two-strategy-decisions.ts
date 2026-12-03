import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { hash, parseStrictJson, type Mutation, type Snapshot, type Policy } from '../../src/platform/account-context/contracts.js'
import { AccountRepository, type TransactionClient } from '../../src/platform/account-context/repository.js'
import { TwoStrategyApplicationService, type PlatformPrincipal, type PlatformRun } from '../../src/services/investment-workflow/twoStrategyApplicationService.js'
import { evaluatePlanning, planningDeadline, type PlanningEvidence, type Qualification, type InstrumentMetadata, type Registry } from '../../src/platform/account-context/industryEtfAdapter.js'

export async function makeCandidateFixture(namespace: string = randomUUID(), holdingQuantity = '10',
  registryDigest = hash('synthetic-fixed-registry'), completeSyntheticCoverage=false) {
  if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1') throw Error('ISOLATION_REQUIRED')
  const client = new PrismaClient({ datasources: { db: { url: 'file:/work/candidate/test.db' } } })
  const repository = new AccountRepository(client as unknown as TransactionClient)
  await repository.initialize()
  const principal: PlatformPrincipal = { principalId: `synthetic-${namespace}`, accountIds: new Set(['account-a', 'account-b']), scopes: new Set(['platform:read', 'platform:write']) }
  let now = new Date('2026-11-22T11:00:00Z')
  const qualifications = new Map<string, Qualification>(), evidence = new Map<string, PlanningEvidence>()
  const instruments = new Map<string, InstrumentMetadata>([['asset-1', { instrumentId: 'asset-1', symbol: '510300', assetType: 'ETF', quantityScale: 0, lotSize: '1',
    market: 'CN', currency: 'CNY', sourceSha256: hash('synthetic-instrument'), effectiveFrom: '2026-01-01T00:00:00Z', effectiveUntil: null }]])
  const verifiedArtifacts = new Map<string, string>()
  const registry: Registry = { registrySha256: registryDigest, releaseId: 'synthetic-release', ruleSha256: hash('synthetic-rule'), sourceRef: 'synthetic-fixed-registry',
    effectiveFrom: '2026-01-01T00:00:00Z', effectiveUntil: null, members: [{ instrumentId: 'asset-1', symbol: '510300',
      market: 'CN', currency: 'CNY', effectiveFrom: '2026-01-01T00:00:00Z', effectiveUntil: null }] }
  const registries = new Map([[registry.registrySha256, registry]])
  verifiedArtifacts.set(registry.sourceRef, hash(registry))
  const calendars = new Map([['CN', { asOf: '2026-11-22T11:00:00Z', validUntil: '2026-11-22T11:10:00Z', latestCompleteSession: '2026-11-20',
    sourceRef: 'synthetic-calendar', sourceSha256: hash('synthetic-calendar-not-real-trading-day'), tradingIntervals: [{ sessionId: '2026-11-22', opensAt: '2026-11-22T11:00:00Z', closesAt: '2026-11-22T11:10:00Z' }] }]])
  verifiedArtifacts.set('synthetic-calendar', hash('synthetic-calendar-not-real-trading-day'))
  const sources = { qualifications, evidence, instruments, verifiedArtifacts, calendars, registries }
  const service = new TwoStrategyApplicationService(repository, () => now, sources, 'synthetic_control')
  const request = async (accountId: string, action: Mutation['action'], payload: unknown, confirm = false) => {
    const ctx = await repository.read(principal.principalId, accountId)
    return { accountId, action, payload, payloadSha256: hash(payload), idempotencyKey: randomUUID(),
      expectedSnapshotVersion: ctx.snapshotVersion, expectedPolicyVersion: ctx.policyVersion, expectedSliceVersion: ctx.sliceVersion,
      confirmation: confirm ? { confirmed: true as const, confirmationSource: 'agent_reported' as const, userEvidenceRef: null } : null }
  }
  const act = async (accountId: string, action: Mutation['action'], payload: unknown, confirm = false) => service.mutate(principal, await request(accountId, action, payload, confirm)) as Promise<any>
  const previewConfirm = async (accountId: string, preview: Mutation['action'], confirm: Mutation['action'], payload: unknown) => {
    const result = await act(accountId, preview, payload)
    return act(accountId, confirm, { draftId: result.draft.id }, true)
  }
  for (const accountId of principal.accountIds) {
    const strategyKey = accountId === 'account-a' ? 'permanent_portfolio' : 'industry_etf_rotation_cn'
    const snapshot: Snapshot = { schemaVersion: 'fams.account-snapshot.v1', snapshotId: `snapshot-${accountId}`, principalId: principal.principalId,
      accountId, accountGroup: accountId === 'account-a' ? 'alipay' : 'tonghuashun', currency: 'CNY',
      asOf: now.toISOString(), recordedAt: now.toISOString(), sourceSetSha256: hash({ synthetic: namespace, accountId }),
      holdings: [{ holdingId: 'holding-1', version: 1, assetId: 'asset-1', symbol: '510300', market: 'CN', currency: 'CNY', quantity: holdingQuantity,
        sellableQuantity: holdingQuantity, frozenQuantity: '0', costAmount: null, sourceRef: 'synthetic-control', asOf: now.toISOString() }],
      cash: { availableAmount: '100', frozenAmount: '0', inTransitAmount: '0', asOf: now.toISOString(), sourceRef: 'synthetic-control' },
      pendingOrders: [], confirmedInputReceiptRef: null }
    await previewConfirm(accountId, 'previewFacts', 'confirmFacts', snapshot)
    if(completeSyntheticCoverage){
      // This disposable fixture enumerates its entire synthetic account universe.
      // It is not a coverage declaration for any real account or imported archive.
      await repository.command(principal.principalId,await request(accountId,'previewFacts',{syntheticCoverage:true}),async(_tx,ctx)=>{
        ctx.factCoverage={snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
          holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-account-fixture',confirmedAt:now.toISOString()}
        return {syntheticCoverage:true}
      })
    }
    await previewConfirm(accountId, 'previewAssignment', 'confirmAssignment', { sourceSnapshotId: snapshot.snapshotId,
      allocations: [{ sliceId: 'slice-1', holdingId: 'holding-1', accountId, basketId: 'basket-1', strategyKey, allocatedQuantity: '10', expectedHoldingVersion: 1, sourceRef: 'synthetic-control' }], reason: 'synthetic-only' })
    const core = { policyId: 'policy-1', policyVersion: 1, accountId, basketId: 'basket-1', strategyKey,
      releaseId: 'synthetic-release', activeStageId: 'human-selected-stage', constraints: {
        weights: strategyKey === 'permanent_portfolio' ? { cash: 25, gold: 25, bond: 25, equity: 25 } : null,
        terminalWeights: strategyKey === 'permanent_portfolio' ? { cash: 25, gold: 25, bond: 25, equity: 25 } : null,
        driftThresholdPercentagePoints: 5, maxSingleAmount: '100', maxBatchAmount: '1000', cashCapacity: '100', maxLossPercent: 8,
        instrumentCaps: [{ instrumentId: 'asset-1', maxWeightPercent: 100 }], frequency: 'manual', ruleSha256: hash('synthetic-rule'),
        registrySha256: strategyKey === 'industry_etf_rotation_cn' ? registry.registrySha256 : null } }
    const policy = { ...core, policyHash: hash(core), activatedAt: null, humanReceiptRef: null } as Policy
    await previewConfirm(accountId, 'previewPolicy', 'activatePolicy', policy)
    const context = await repository.read(principal.principalId, accountId)
    const q: Qualification = { id: `qualification-${accountId}`, strategyKey, releaseId: policy.releaseId, ruleSha256: policy.constraints.ruleSha256,
      registrySha256: policy.constraints.registrySha256, implementationReceiptSha256: hash('synthetic-implementation-receipt'),
      researchReceiptSha256: hash('synthetic-research-receipt'), predicateSha256: hash('synthetic-predicate'),
      allowedAccounts: [accountId], allowedCapabilities: ['manual_plan'], validFrom: '2026-11-21T00:00:00Z', validUntil: '2026-11-23T00:00:00Z', status: 'active',
      implementationReceiptRef: 'synthetic-implementation', researchReceiptRef: 'synthetic-research',
      forwardRequirement: 'not_applicable', forwardReceiptRef: null, forwardReceiptSha256: null, forwardNotApplicableEvidenceRef: 'synthetic-original-predicate-no-forward',
      humanResearchAcceptanceRef: 'synthetic-human-research', humanResearchAcceptanceSha256: hash('synthetic-human-research'), allowedMarkets: ['CN'],
      predicateRef: 'synthetic-predicate', independentExpectedRef: 'synthetic-independent-expected', independentExpectedSha256: hash('synthetic-independent-expected'),
      predicateResult: { status: 'passed', formulaRef: 'synthetic-predicate', requiredCheckIds: ['synthetic-gate'],
        checks: [{ id: 'synthetic-gate', status: 'passed', evidenceRef: 'synthetic-research' }] } }
    for (const [ref, digest] of [[q.implementationReceiptRef, q.implementationReceiptSha256], [q.researchReceiptRef, q.researchReceiptSha256],
      [q.humanResearchAcceptanceRef, q.humanResearchAcceptanceSha256], [q.predicateRef, q.predicateSha256], [q.independentExpectedRef, q.independentExpectedSha256],
      [q.forwardNotApplicableEvidenceRef!, hash('synthetic-original-predicate-no-forward')]]) verifiedArtifacts.set(ref, digest)
    qualifications.set(q.id, q)
    const input: PlanningEvidence = { accountId, strategyKey, releaseId: policy.releaseId, ruleSha256: policy.constraints.ruleSha256,
      registrySha256: policy.constraints.registrySha256, snapshotHash: hash(context.snapshot), policyHash: policy.policyHash,
      asOf: now.toISOString(), expiresAt: '2026-11-22T11:10:00Z', latestCompleteSession: '2026-11-20', sourceSha256: hash('synthetic-engine-output'), qualificationId: q.id,
      instruments: [{ instrumentId: 'asset-1', symbol: '510300', assetType: 'ETF', quantityScale: 0, lotSize: '1', market: 'CN', currency: 'CNY', sourceSha256: hash('synthetic-instrument') }],
      quotes: [{ instrumentId: 'asset-1', price: '6', kind: 'quote', observedAt: now.toISOString(), publishedAt: now.toISOString(), sessionId: '2026-11-22', sourceSha256: hash('synthetic-quote') }],
      executionTerms: [{ instrumentId: 'asset-1', feeAmount: '0', settlement: 'known', cooling: 'known', maxSlippageBps: 0, evidenceRef: 'synthetic-zero-fee-control-not-real' }],
      risk: { snapshotId: snapshot.snapshotId, missingDimensions: [], withinLimits: true, projectedMaximumLossPercent: 4, evidenceRefs: ['synthetic-risk'] },
      engineOutput: { inputHash: hash(context.snapshot), ruleSha256: policy.constraints.ruleSha256, registrySha256: policy.constraints.registrySha256,
        evidenceRef: 'synthetic-engine-output', legs: [{ id: 'leg-1', instrumentId: 'asset-1', holdingId: 'holding-1', allocationSliceId: null, direction: 'buy', quantity: '10', price: '6', fee: '0', amount: '60', sourceRef: 'synthetic-engine-output' }],
        portfolio: strategyKey === 'permanent_portfolio' ? { accountTotal: '160', currentWeights: { cash: 62.5, equity: 37.5, gold: 0, bond: 0 } } : null } }
    evidence.set(`${principal.principalId}:${accountId}:${policy.releaseId}`, input)
  }
  const run = async (accountId = 'account-a') => {
    const ctx = await repository.read(principal.principalId, accountId)
    const started = await act(accountId, 'startRun', { strategyKey: ctx.policy!.strategyKey })
    for (let i = 0; i < 200; i++) {
      const value = await service.getRun(principal, accountId, started.runId) as any
      if (!['queued', 'running'].includes(value.run.status)) return value.run as PlatformRun
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw Error('CONTROL_RUN_TIMEOUT')
  }
  return { client, repository, service, principal, request, act, previewConfirm, sources, run, setClock: (date: Date) => { now = date }, close: async () => { await service.close(); await client.$disconnect() } }
}

export async function runDecisionControls(out: string) {
  const f = await makeCandidateFixture()
  const controls: Array<{ name: string; status: string; inputKind: string }> = []
  const check = async (name: string, work: () => void | Promise<void>) => {
    try { await work(); controls.push({ name, status: 'passed', inputKind: 'synthetic_control' }); console.log(`PASS ${name}`) }
    catch (error) { controls.push({ name, status: 'failed', inputKind: 'synthetic_control' }); console.error(`FAIL ${name}: ${error instanceof Error ? error.message : 'unknown'}`) }
  }
  try {
    await check('both strategy adapters operate only with explicitly injected synthetic qualification', async () => {
      for (const account of f.principal.accountIds) assert.equal((await f.run(account)).status, 'succeeded')
    })
    await check('legacy run rechecks the publication cut instead of publishing an expired success', async () => {
      const g = await makeCandidateFixture('publication-cut-control')
      const before = new Date('2026-11-22T11:04:59.999Z'), after = new Date('2026-11-22T11:05:00.001Z')
      const service = g.service as any
      const originalChange = service.internalRunChange.bind(service)
      let completing = false, reads = 0, crossBoundary = false
      service.clock = () => completing && crossBoundary && reads++ > 0 ? after : before
      service.internalRunChange = (principal: unknown, account: string, run: string, phase: string, work: (...args: any[]) => unknown) =>
        originalChange(principal, account, run, phase, async (...args: any[]) => {
          completing = phase === 'complete'; reads = 0
          try { return await work(...args) } finally { completing = false }
        })
      try {
        assert.equal((await g.run('account-b')).status, 'succeeded', 'same-cut positive control')
        crossBoundary = true
        const rejected = await g.run('account-b')
        assert.equal(rejected.status, 'blocked_external')
        assert.ok(rejected.blockers.includes('STALE_INPUT'))
        assert.equal(rejected.advice, null)
        assert.equal(rejected.expiresAt, null)
        assert.equal(rejected.completedAt, after.toISOString())
        assert.equal((await g.repository.entities(g.principal.principalId, 'account-b', 'reservation')).length, 0)
      } finally { await g.close() }
    })
    await check('stock contamination and expired quote are rejected', async () => {
      const ctx = await f.repository.read(f.principal.principalId, 'account-b')
      const key = `${f.principal.principalId}:account-b:${ctx.policy!.releaseId}`
      const original = f.sources.evidence.get(key)!
      const invalid = structuredClone(original); invalid.instruments[0].assetType = 'stock'; invalid.quotes[0].observedAt = '2026-11-21T00:00:00Z'
      const result = evaluatePlanning(ctx, { ...f.sources, evidence: new Map([[key, invalid]]) }, new Date('2026-11-22T11:00:00Z'))
      assert.ok(result.blockers.includes('ETF_SCOPE_VIOLATION')); assert.ok(result.blockers.includes('STALE_INPUT'))
    })
    await check('unqualified sources cannot issue an executable plan', async () => {
      const ctx = await f.repository.read(f.principal.principalId, 'account-a')
      assert.ok(evaluatePlanning(ctx, { ...f.sources, qualifications: new Map() }, new Date('2026-11-22T11:00:00Z')).blockers.includes('QUALIFICATION_REQUIRED'))
    })
    await check('two independent connections requesting 60 of 100 accept at most one', async () => {
      const a = await f.run(), b = await f.run()
      const secondClient = new PrismaClient({ datasources: { db: { url: 'file:/work/candidate/test.db' } } })
      const second = new TwoStrategyApplicationService(new AccountRepository(secondClient as unknown as TransactionClient), () => new Date('2026-11-22T11:00:00Z'), f.sources)
      try {
        const inputs = await Promise.all([f.request('account-a', 'decidePlan', { runId: a.id, decision: 'accepted' }, true), f.request('account-a', 'decidePlan', { runId: b.id, decision: 'accepted' }, true)])
        const results = await Promise.allSettled([f.service.mutate(f.principal, inputs[0]), second.mutate(f.principal, inputs[1])])
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
        assert.equal((await f.repository.entities(f.principal.principalId, 'account-a', 'reservation')).length, 1)
        assert.equal((await f.repository.entities(f.principal.principalId, 'account-a', 'plan')).length, 1)
      } finally { await second.close(); await secondClient.$disconnect() }
    })
    await check('missing confirmation cannot accept a valid plan', async () => {
      const run = await f.run('account-b')
      await assert.rejects(f.act('account-b', 'decidePlan', { runId: run.id, decision: 'accepted' }), /CONFIRMATION_REQUIRED/)
    })
    await check('each decision write boundary rolls back reservation plan confirmation and audit together', async () => {
      for (const boundary of ['reservation', 'plan', 'run', 'audit', 'command']) {
        const isolated = await makeCandidateFixture()
        try {
          const run = await isolated.run()
          const faultClient: TransactionClient = {
            $queryRawUnsafe: (...args: any[]) => (isolated.client.$queryRawUnsafe as any)(...args),
            $executeRawUnsafe: (...args: any[]) => (isolated.client.$executeRawUnsafe as any)(...args),
            $transaction: (work: any) => isolated.client.$transaction(async tx => work({
              $queryRawUnsafe: tx.$queryRawUnsafe.bind(tx),
              $executeRawUnsafe: async (sql: string, ...values: unknown[]) => {
                if ((sql.startsWith('INSERT INTO PlatformAccountEntity') && values[2] === boundary)
                    || (boundary === 'audit' && sql.startsWith('INSERT INTO PlatformAccountAudit'))
                    || (boundary === 'command' && sql.startsWith('INSERT INTO PlatformAccountCommand'))) throw Error(`INJECTED_${boundary}`)
                return tx.$executeRawUnsafe(sql, ...values)
              },
            })),
          }
          const faultService = new TwoStrategyApplicationService(new AccountRepository(faultClient), () => new Date('2026-11-22T11:00:00Z'), isolated.sources)
          const before = await isolated.client.$queryRawUnsafe('SELECT COUNT(*) AS n FROM PlatformAccountAudit WHERE principalId=?', isolated.principal.principalId)
          await assert.rejects(faultService.mutate(isolated.principal, await isolated.request('account-a', 'decidePlan', { runId: run.id, decision: 'accepted' }, true)), new RegExp(`INJECTED_${boundary}`))
          assert.equal((await isolated.repository.entities(isolated.principal.principalId, 'account-a', 'reservation')).length, 0)
          assert.equal((await isolated.repository.entities(isolated.principal.principalId, 'account-a', 'plan')).length, 0)
          assert.deepEqual(await isolated.client.$queryRawUnsafe('SELECT COUNT(*) AS n FROM PlatformAccountAudit WHERE principalId=?', isolated.principal.principalId), before)
          await faultService.close()
        } finally { await isolated.close() }
      }
    })
    await check('cancelled queued run cannot later turn into success', async () => {
      const started = await f.act('account-b', 'startRun', { strategyKey: 'industry_etf_rotation_cn' })
      await f.act('account-b', 'cancelRun', { runId: started.runId })
      await new Promise(resolve => setTimeout(resolve, 75))
      assert.equal(((await f.service.getRun(f.principal, 'account-b', started.runId)) as any).run.status, 'cancelled')
    })
    await check('history and readiness queries produce no database writes', async () => {
      const before = await f.client.$queryRawUnsafe('SELECT total_changes() AS n')
      await f.service.getHistory(f.principal, 'account-b'); await f.service.getReadiness(f.principal, 'account-b')
      assert.deepEqual(await f.client.$queryRawUnsafe('SELECT total_changes() AS n'), before)
    })
    await check('startup recovery marks interrupted work failed and an identical retry never restarts it', async () => {
      const x = await makeCandidateFixture()
      const resumed = new TwoStrategyApplicationService(x.repository, () => new Date('2026-11-22T11:00:00Z'), x.sources, 'synthetic_control')
      try {
        const input = await x.request('account-b', 'startRun', { strategyKey: 'industry_etf_rotation_cn' })
        const started = await x.service.mutate(x.principal, input)
        assert.equal(typeof started.runId, 'string')
        const runId = started.runId as string
        await x.service.close()
        const interrupted = await x.repository.entity<PlatformRun>(x.principal.principalId, 'account-b', 'run', runId)
        assert.equal(interrupted!.status, 'queued')
        await resumed.recoverInterrupted(x.principal)
        const restored = await resumed.getRun(x.principal, 'account-b', runId)
        assert.equal((restored.run as PlatformRun).status, 'failed')
        assert.deepEqual((restored.run as PlatformRun).blockers, ['RUN_INTERRUPTED_NO_REPLAY'])
        const auditBefore = await x.client.$queryRawUnsafe('SELECT COUNT(*) AS n FROM PlatformAccountAudit WHERE principalId=?', x.principal.principalId)
        const retry = await resumed.mutate(x.principal, input)
        assert.equal(retry.status, 'failed')
        await new Promise(resolve => setTimeout(resolve, 75))
        assert.equal((await x.repository.entity<PlatformRun>(x.principal.principalId, 'account-b', 'run', runId))!.status, 'failed')
        assert.deepEqual(await x.client.$queryRawUnsafe('SELECT COUNT(*) AS n FROM PlatformAccountAudit WHERE principalId=?', x.principal.principalId), auditBefore)
        const readsBefore = await x.client.$queryRawUnsafe('SELECT total_changes() AS n')
        await resumed.getRun(x.principal, 'account-b', runId); await resumed.getHistory(x.principal, 'account-b')
        assert.deepEqual(await x.client.$queryRawUnsafe('SELECT total_changes() AS n'), readsBefore)
      } finally { await resumed.close(); await x.close() }
    })
    await check('external submitted event is not a fill, partial fill and cancel preserve settlement', async () => {
      const run = await f.run('account-b')
      await f.act('account-b', 'decidePlan', { runId: run.id, decision: 'accepted' }, true)
      const context = await f.repository.read(f.principal.principalId, 'account-b')
      const base = { reservationId: run.id, legId: 'leg-1', brokerExecutionId: 'order-1', eventType: 'submitted', instrumentId: 'asset-1', direction: 'buy',
        quantity: null, grossAmount: null, feeAmount: null, occurredAt: '2026-11-22T11:00:00Z', evidenceRef: 'synthetic-external-order',
        relatedFillId: null, positionEffectPolicy: 'apply', snapshotIncludesExecution: false }
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', base)
      assert.equal((await f.repository.read(f.principal.principalId, 'account-b')).snapshot!.holdings[0].quantity, context.snapshot!.holdings[0].quantity)
      const fill = { ...base, brokerExecutionId: 'fill-1', eventType: 'fill', quantity: '4', grossAmount: '24', feeAmount: '0' }
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', fill)
      assert.equal((await f.repository.read(f.principal.principalId, 'account-b')).snapshot!.holdings[0].quantity, '14')
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', { ...base, eventType: 'cancel', brokerExecutionId: 'cancel-1' })
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', { ...fill, eventType: 'settled', brokerExecutionId: 'settle-1', relatedFillId: 'fill-1' })
      const after = await f.repository.read(f.principal.principalId, 'account-b')
      assert.equal(after.snapshot!.holdings[0].sellableQuantity, '14')
      const duplicate = { ...fill, eventType: 'settled', brokerExecutionId: 'settle-again', relatedFillId: 'fill-1' }
      await assert.rejects(f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', duplicate), /RESERVATION_NOT_ACTIVE|SETTLEMENT_ALREADY_RECORDED/)
    })
    await check('record_only facts cannot double apply holdings and duplicate row is idempotent', async () => {
      const before = await f.repository.read(f.principal.principalId, 'account-b')
      const fact = { reservationId: null, legId: null, brokerExecutionId: 'old-fill', eventType: 'fill', instrumentId: 'asset-1', direction: 'buy',
        quantity: '2', grossAmount: '12', feeAmount: '0', occurredAt: '2026-11-22T10:00:00Z', evidenceRef: 'synthetic-existing-snapshot',
        relatedFillId: null, positionEffectPolicy: 'record_only', snapshotIncludesExecution: true }
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', fact)
      await f.previewConfirm('account-b', 'previewExecution', 'confirmExecution', fact)
      assert.deepEqual(await f.repository.read(f.principal.principalId, 'account-b'), before)
    })
    await check('M01 record-only fill cannot be settled against an unrelated applied reservation', async () => {
      const x = await makeCandidateFixture()
      try {
        const run = await x.run('account-b')
        await x.act('account-b', 'decidePlan', { runId: run.id, decision: 'accepted' }, true)
        const fill = { reservationId: run.id, legId: 'leg-1', brokerExecutionId: 'record-only-exploit', eventType: 'fill', instrumentId: 'asset-1', direction: 'buy',
          quantity: '2', grossAmount: '12', feeAmount: '0', occurredAt: '2026-11-22T11:00:00Z', evidenceRef: 'synthetic-record-only',
          relatedFillId: null, positionEffectPolicy: 'record_only', snapshotIncludesExecution: true }
        await x.previewConfirm('account-b', 'previewExecution', 'confirmExecution', fill)
        const before = await x.repository.read(x.principal.principalId, 'account-b')
        await assert.rejects(x.previewConfirm('account-b', 'previewExecution', 'confirmExecution', { ...fill, eventType: 'settled',
          brokerExecutionId: 'settlement-exploit', relatedFillId: fill.brokerExecutionId, positionEffectPolicy: 'apply', snapshotIncludesExecution: false }), /SETTLEMENT_FILL_MISMATCH/)
        assert.deepEqual(await x.repository.read(x.principal.principalId, 'account-b'), before)
      } finally { await x.close() }
    })
    await check('M02 M03 summed sell shares are slice-bound and cancelled legs release only their own shares', async () => {
      const x = await makeCandidateFixture(randomUUID(), '100')
      try {
        const key = `${x.principal.principalId}:account-b:synthetic-release`
        const evidence = x.sources.evidence.get(key)!
        const leg = evidence.engineOutput.legs[0]
        evidence.engineOutput.legs = [{ ...leg, id: 'sell-a', direction: 'sell', quantity: '6', amount: '36' }, { ...leg, id: 'sell-b', direction: 'sell', quantity: '6', amount: '36' }]
        const ctx = await x.repository.read(x.principal.principalId, 'account-b')
        assert.ok(evaluatePlanning(ctx, x.sources, new Date('2026-11-22T11:00:00Z')).blockers.includes('SELLABLE_QUANTITY_INSUFFICIENT'))
        evidence.engineOutput.legs = [{ ...leg, id: 'sell-a', direction: 'sell', quantity: '4', amount: '24' }, { ...leg, id: 'sell-b', direction: 'sell', quantity: '6', amount: '36' }]
        const first = await x.run('account-b')
        assert.equal(first.status, 'succeeded')
        await x.act('account-b', 'decidePlan', { runId: first.id, decision: 'accepted' }, true)
        const next = await x.run('account-b')
        await assert.rejects(x.act('account-b', 'decidePlan', { runId: next.id, decision: 'accepted' }, true), /INSUFFICIENT_UNRESERVED_SHARES/)
        await x.previewConfirm('account-b', 'previewExecution', 'confirmExecution', { reservationId: first.id, legId: 'sell-a', brokerExecutionId: 'cancel-sell-a',
          eventType: 'cancel', instrumentId: 'asset-1', direction: 'sell', quantity: null, grossAmount: null, feeAmount: null,
          occurredAt: '2026-11-22T11:00:00Z', evidenceRef: 'synthetic-cancel', relatedFillId: null, positionEffectPolicy: 'apply', snapshotIncludesExecution: false })
        const updated = await x.repository.read(x.principal.principalId, 'account-b')
        evidence.snapshotHash = evidence.engineOutput.inputHash = hash(updated.snapshot)
        evidence.engineOutput.legs = [{ ...leg, direction: 'sell', quantity: '4', amount: '24' }]
        const replacement = await x.run('account-b')
        assert.equal(replacement.status, 'succeeded')
        await x.act('account-b', 'decidePlan', { runId: replacement.id, decision: 'accepted' }, true)
        assert.equal((await x.repository.entities(x.principal.principalId, 'account-b', 'reservation')).length, 2)
      } finally { await x.close() }
    })
    await check('M04 M05 modified risk needs recalculation and changed engine bytes invalidate old plans', async () => {
      const x = await makeCandidateFixture()
      try {
        const run = await x.run('account-b')
        await assert.rejects(x.act('account-b', 'decidePlan', { runId: run.id, decision: 'modified', legs: run.advice!.legs }, true), /MODIFICATION_RECALCULATION_REQUIRED/)
        const evidence = x.sources.evidence.get(`${x.principal.principalId}:account-b:synthetic-release`)!
        evidence.engineOutput.legs[0].quantity = '5'; evidence.engineOutput.legs[0].amount = '30'
        assert.equal((await x.service.getRun(x.principal, 'account-b', run.id)).stale, true)
        await assert.rejects(x.act('account-b', 'decidePlan', { runId: run.id, decision: 'accepted' }, true), /PLANNING_INPUT_CHANGED/)
      } finally { await x.close() }
    })
    await check('modified plans use recomputed risk and reserve the accepted amended amount only', async () => {
      const x = await makeCandidateFixture()
      // Synthetic risk model exercises the adapter boundary, not investment validity.
      const modifiedService = new TwoStrategyApplicationService(x.repository, () => new Date('2026-11-22T11:00:00Z'), {
        ...x.sources,
        recalculateModified: (_ctx, original, legs) => ({ ...original, engineOutput: { ...original.engineOutput, legs },
          executionTerms: original.executionTerms.map(term => ({ ...term, feeAmount: '0' })),
          risk: { ...original.risk, projectedMaximumLossPercent: Number(legs[0].amount) * 2 / 15 } }),
      }, 'synthetic_control')
      try {
        const run = await x.run('account-b')
        assert.equal(run.status, 'succeeded')
        const leg = run.advice!.legs[0]
        const unsafe = [{ ...leg, quantity: '15', amount: '90' }]
        await assert.rejects(modifiedService.mutate(x.principal, await x.request('account-b', 'decidePlan', { runId: run.id, decision: 'modified', legs: unsafe }, true)), /MODIFIED_PLAN_INVALID/)
        assert.equal((await x.repository.entities(x.principal.principalId, 'account-b', 'reservation')).length, 0)
        const safe = [{ ...leg, quantity: '5', amount: '30' }]
        const saved = await modifiedService.mutate(x.principal, await x.request('account-b', 'decidePlan', { runId: run.id, decision: 'modified', legs: safe }, true))
        assert.deepEqual((saved.plan as any).legs, safe)
        const reservation = (await x.repository.entities<any>(x.principal.principalId, 'account-b', 'reservation'))[0]
        assert.equal(reservation.remainingCash, '30')
      } finally { await modifiedService.close(); await x.close() }
    })
    await check('M06 M07 every input freshness and complete qualification are required', async () => {
      const x = await makeCandidateFixture()
      try {
        const ctx = await x.repository.read(x.principal.principalId, 'account-b')
        const key = `${x.principal.principalId}:account-b:synthetic-release`, original = x.sources.evidence.get(key)!
        const now = new Date('2026-11-22T11:00:00Z'), q = x.sources.qualifications.get(original.qualificationId)!
        assert.equal(evaluatePlanning(ctx, x.sources, now).blockers.length, 0)
        const old = structuredClone(ctx); old.snapshot!.cash.asOf = '2026-11-20T00:00:00Z'
        assert.ok(evaluatePlanning(old, x.sources, now).blockers.includes('STALE_ACCOUNT_INPUT'))
        const extra = structuredClone(original); extra.quotes.push({ ...extra.quotes[0], instrumentId: 'valuation-only', observedAt: '2026-11-20T00:00:00Z' })
        assert.ok(evaluatePlanning(ctx, { ...x.sources, evidence: new Map([[key, extra]]) }, now).blockers.includes('STALE_INPUT'))
        for (const field of ['humanResearchAcceptanceRef', 'forwardNotApplicableEvidenceRef', 'independentExpectedRef'] as const) {
          const bad = { ...q, [field]: '' }
          assert.ok(evaluatePlanning(ctx, { ...x.sources, qualifications: new Map([[q.id, bad]]) }, now).blockers.includes('QUALIFICATION_REQUIRED'))
        }
        assert.ok(evaluatePlanning(ctx, { ...x.sources, calendars: new Map() }, now).blockers.includes('MARKET_CALENDAR_REQUIRED'))
        x.sources.calendars.get('CN')!.validUntil = '2026-11-22T11:00:30Z'
        assert.equal(planningDeadline(ctx, original, q, now, x.sources), Date.parse('2026-11-22T11:00:30Z'))
      } finally { await x.close() }
    })
    await check('M08 M09 facts reject mixed currencies, invalid precision and reused source bytes with changed content', async () => {
      const x = await makeCandidateFixture()
      try {
        const ctx = await x.repository.read(x.principal.principalId, 'account-b')
        for (const variant of ['currency', 'precision', 'source-conflict']) {
          const snap = structuredClone(ctx.snapshot!)
          if (variant === 'currency') snap.holdings[0].currency = 'USD'
          if (variant === 'precision') snap.holdings[0].quantity = '10.1'
          if (variant === 'source-conflict') snap.holdings[0].quantity = '11'
          await assert.rejects(x.previewConfirm('account-b', 'previewFacts', 'confirmFacts', snap), variant === 'currency' ? /ACCOUNT_CURRENCY_MISMATCH/ : variant === 'precision' ? /DECIMAL_PRECISION_EXCEEDED/ : /SOURCE_IDENTITY_CONFLICT/)
          assert.deepEqual(await x.repository.read(x.principal.principalId, 'account-b'), ctx)
        }
      } finally { await x.close() }
    })
    await check('M11 strict JSON preserves normal data but rejects nested and escaped duplicate keys', () => {
      assert.deepEqual(parseStrictJson('{"a":[{"b":1}],"c":true}'), { a: [{ b: 1 }], c: true })
      for (const raw of ['{"a":1,"a":2}', '{"a":{"b":1,"b":2}}', '{"a":1,"\\u0061":2}']) assert.throws(() => parseStrictJson(raw), /DUPLICATE_JSON_KEY/)
    })
    await check('expired plan cannot be accepted', async () => {
      const run = await f.run()
      f.setClock(new Date('2026-11-22T11:16:00Z'))
      await assert.rejects(f.act('account-a', 'decidePlan', { runId: run.id, decision: 'accepted' }, true), /PLAN_EXPIRED|PLAN_NOT_ELIGIBLE/)
    })
    mkdirSync(out, { recursive: true })
    writeFileSync(`${out}/decision-controls.json`, JSON.stringify({ stageId: 'FIP-TWO-STRATEGY-DELIVERY', inputKind: 'synthetic_engineering_controls_only', controls,
      realAccountAcceptanceStatus: 'BLOCKED_EXTERNAL', realPositiveCases: [{ caseId: 'AC-03', status: 'blocked' }, { caseId: 'AC-04', status: 'blocked' }, { caseId: 'AC-06', status: 'blocked' }],
      executionBoundary: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false } }, null, 2))
    if (controls.some(row => row.status !== 'passed')) process.exitCode = 1
  } finally { await f.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runDecisionControls(process.argv[process.argv.indexOf('--out') + 1] ?? '/work/results')
}
