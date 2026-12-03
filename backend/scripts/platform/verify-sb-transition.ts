import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { makeCandidateFixture } from './verify-two-strategy-decisions.js'
import { hash, mutationV2Schema, policySchema, executionBoundary, type MutationV2 } from '../../src/platform/account-context/contracts.js'
import { instanceView, listInstances, legacyInstanceId, validateCashCoverage,valuationSchema,validateValuation } from '../../src/platform/account-context/instances.js'
import { projectTransition,projectStrategyBudgets, attributedProfit, sharedCash } from '../../src/platform/account-context/transition.js'
import { AccountRepository, type TransactionClient } from '../../src/platform/account-context/repository.js'
import { TwoStrategyApplicationService } from '../../src/services/investment-workflow/twoStrategyApplicationService.js'
import { planningEvidenceKey,planningIdentity,evaluatePlanning,validateSnapshotMetadata } from '../../src/platform/account-context/industryEtfAdapter.js'
import { registerPlatformWorkflow } from '../../src/routes/platformWorkflow.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createTwoStrategyMcpServer,createPlatformStdioTransport } from '../../src/platform/account-context/mcpServer.js'
import { adoptSyntheticLegacySlices,acceptSyntheticInstance } from './sb-transition-fixture.js'
import { createAccountApplicationHost } from '../../src/platform/account-context/applicationHost.js'
import { registerAccountApplication } from '../../src/platform/account-context/normalRegistration.js'
import { allocationOf } from '../../src/platform/account-context/assignmentHistory.js'
import { managedIntervalKey } from '../../src/platform/account-context/assignmentHistory.js'
import { legacyManualPlanSchema } from '../../src/platform/account-context/coreSwingContracts.js'
import { performanceProjection,validatePerformanceLedger } from '../../src/platform/account-context/performance.js'
import { emptyPlanningSources,type InstrumentMetadata } from '../../src/platform/account-context/industryEtfAdapter.js'
import { prepareFactsIntake } from '../../src/platform/account-context/intake.js'
import { projectAccountRisk } from '../../src/platform/account-context/accountRisk.js'
import { projectMaterialIntake,bindPlatformUseCases } from '../../src/platform/account-context/platformUseCases.js'
import type { AccountObservation } from '../../src/platform/account-context/accountObservations.js'
import { configuredAccountInventory } from '../../src/services/investment-workflow/platformWorkflowComposition.js'
import { captureSchema,ScopedCaptureReader,imageDigest,type CaptureExtractor } from '../../src/platform/account-context/capture.js'

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1'
  || process.env.DATABASE_URL !== 'file:/work/candidate/test.db') throw Error('ISOLATION_REQUIRED')
if(process.argv.includes('--stdio-reopen-fixture')){
  const index=process.argv.indexOf('--stdio-reopen-fixture'),principalId=process.argv[index+1],accountId=process.argv[index+2],at=process.argv[index+3]
  if(!principalId?.startsWith('synthetic-')||!['account-a','account-b'].includes(accountId))throw Error('SYNTHETIC_REOPEN_SCOPE_REQUIRED')
  if(!at||!Number.isFinite(Date.parse(at)))throw Error('SYNTHETIC_REOPEN_CLOCK_REQUIRED')
  const database=new PrismaClient({datasources:{db:{url:'file:/work/candidate/test.db'}}})
  const principal={principalId,accountIds:new Set([accountId]),scopes:new Set(['platform:read'])}
  const application=new TwoStrategyApplicationService(new AccountRepository(database as unknown as TransactionClient),
    ()=>new Date(at),emptyPlanningSources(),'synthetic_control')
  const server=createTwoStrategyMcpServer(principal,application)
  let closed:Promise<void>|null=null,finish:()=>void=()=>{}
  const stopped=new Promise<void>(resolve=>{finish=resolve})
  const close=()=>closed??=(async()=>{
    try{await server.close();await application.close();await database.$disconnect()}
    finally{
      mkdirSync('/work/results',{recursive:true})
      writeFileSync(`/work/results/reopen-${hash([principalId,accountId])}-cleanup.json`,JSON.stringify({databaseClosed:true,
        scope:'synthetic_disposable_candidate_only',principalId,accountId,executionBoundary}))
      finish()
    }
  })()
  process.once('SIGTERM',()=>{void close()});process.stdin.once('end',()=>{void close()})
  try{await server.connect(createPlatformStdioTransport(process.stdin,process.stdout));await stopped}finally{await close()}
  process.exit(0)
}
if(process.argv.includes('--stdio-fixture')){
  const mode=process.argv[process.argv.indexOf('--stdio-fixture')+1]
  if(!['write','read','raw'].includes(mode))throw Error('STDIO_FIXTURE_MODE_INVALID')
  const principal={principalId:'synthetic-stdio-protocol',accountIds:new Set(['stdio-account']),scopes:new Set(mode==='write'?['platform:read','platform:write']:['platform:read'])}
  const database=new PrismaClient({datasources:{db:{url:'file:/work/candidate/migration.db'}}})
  let databaseClosed=false
  const sources={...emptyPlanningSources(),instruments:new Map<string,InstrumentMetadata>([['asset-1',{instrumentId:'asset-1',symbol:'510300',assetType:'ETF',quantityScale:0,lotSize:'1',market:'CN',currency:'CNY',
    sourceSha256:hash('synthetic-stdio-metadata'),effectiveFrom:'2026-01-01T00:00:00Z',effectiveUntil:null}]])}
  const host=await createAccountApplicationHost({database:database as unknown as TransactionClient,closeDatabase:async()=>{await database.$disconnect();databaseClosed=true},
    principals:[principal],sources,clock:()=>new Date('2026-11-22T11:00:00Z'),inputKind:'synthetic_control'})
  const server=createTwoStrategyMcpServer(principal,host.application)
  let stop:()=>void=()=>{},closing:Promise<void>|null=null
  const stopped=new Promise<void>(resolve=>{stop=resolve})
  const close=()=>closing??=(async()=>{
    try{await server.close();await host.close()}
    finally{
      mkdirSync('/work/results',{recursive:true})
      writeFileSync(`/work/results/stdio-${mode}-cleanup.json`,JSON.stringify({mode,databaseClosed,inputKind:'synthetic_control',database:'/work/candidate/migration.db',executionBoundary}))
      stop()
    }
  })()
  process.once('SIGTERM',()=>{void close()});process.stdin.once('end',()=>{void close()})
  try{await server.connect(createPlatformStdioTransport(process.stdin,process.stdout));await stopped}
  finally{await close()}
  process.exit(databaseClosed?0:1)
}
const checks: Array<{ id: string; status: string; error?: string }> = []
const withFreshReadProcess=async(principalId:string,accountId:string,work:(client:Client)=>Promise<void>,at='2026-11-22T11:00:00Z')=>{
  const environment=Object.fromEntries(['PATH','HOME','TMPDIR','NODE_OPTIONS','UV_THREADPOOL_SIZE','RAYON_NUM_THREADS',
    'PRISMA_QUERY_ENGINE_LIBRARY','FAMS_RESEARCH_SANDBOX','FAMS_PLATFORM_CANDIDATE','DATABASE_URL',
    'FAMS_SQLITE_DATABASE_PATH'].flatMap(key=>process.env[key]===undefined?[]:[[key,process.env[key]!]]))
  const transport=new StdioClientTransport({command:'/usr/bin/node',args:['--import','/repo/backend/node_modules/tsx/dist/loader.mjs',
    '/work/candidate/scripts/platform/verify-sb-transition.ts','--stdio-reopen-fixture',principalId,accountId,at],
    cwd:'/work/candidate',env:environment,stderr:'pipe'})
  const client=new Client({name:'sb-fresh-core-swing-reader',version:'1'})
  let stderr=''
  transport.stderr?.on('data',chunk=>{stderr+=String(chunk)})
  try{await client.connect(transport);await work(client)}finally{
    const pid=transport.pid
    await client.close()
    writeFileSync(`/work/results/reopen-${hash([principalId,accountId])}-stderr.log`,stderr)
    if(pid)assert.throws(()=>process.kill(pid,0),(error:any)=>error.code==='ESRCH')
    const receipt=JSON.parse(readFileSync(`/work/results/reopen-${hash([principalId,accountId])}-cleanup.json`,'utf8'))
    assert.equal(receipt.databaseClosed,true)
  }
}
const integrationOnly=process.argv.includes('--core-swing-integration-only')
const qualificationOnly=process.argv.includes('--qualification-delta-only')
const platformDeltaOnly=process.argv.includes('--platform-delta-only')
const transitionFactsOnly=process.argv.includes('--transition-facts-only')
const skippedControls:string[]=[]
const check = async (id: string, work: () => unknown | Promise<unknown>) => {
  if(transitionFactsOnly&&!['SB-04 role facts','F1 confirmed fill','F2 an included','SB-PLATFORM-04 independent',
    'SB-08 complete snapshot','SB-08 coverage rejects','SB-08 same-basket instances'].some(prefix=>id.startsWith(prefix))){
    skippedControls.push(id);return
  }
  if(platformDeltaOnly&&!id.startsWith('SB-PLATFORM-')){skippedControls.push(id);return}
  if(qualificationOnly&&!id.startsWith('SB-QUAL-')){skippedControls.push(id);return}
  if(integrationOnly&&!id.startsWith('SB-01/03 role preview')&&!id.startsWith('SB-08/11 confirmed series')
    &&!id.startsWith('SB-04 role facts')&&!id.startsWith('SB-06 coordinated transaction')
    &&!id.startsWith('SB-INTERNAL-')){
    skippedControls.push(id);return
  }
  try { await work(); checks.push({ id, status: 'passed' }); console.log(`PASS ${id}`) }
  catch (error) { checks.push({ id, status: 'failed', error: error instanceof Error ? error.stack : String(error) }); console.error(`FAIL ${id}: ${error}`) }
}
const f = await makeCandidateFixture(`sb-${randomUUID()}`)
const accountId = 'account-b'

// A synthetic legacy volatility source that a named owner handed over. It is an
// engineering control: it grants no real qualification and it reads no real handover.
type SyntheticLegacyInput = {
  accountId: string
  instanceId: string
  roleId?: string
  holdingId?: string
  asOf?: string
  expiresAt?: string
  legs: Array<{ id: string; direction: 'buy' | 'sell'; quantity: string; price: string; amount: string
    fee?: string; sourceLegId: string; parentOrderId?: string | null; lotRef?: string | null; instrumentId?: string }>
  lots?: Map<string, any>
  parentFills?: Map<string, any>
  exitAllocations?: Map<string, any>
}
const installSyntheticLegacySource = async (g: any, input: SyntheticLegacyInput, ref = 'synthetic-legacy') => {
  const context = await g.repository.read(g.principal.principalId, input.accountId)
  const ruleRef = `${ref}-rule`, ruleSha256 = hash(ruleRef)
  g.sources.verifiedArtifacts.set(ruleRef, ruleSha256)
  const qualification = g.sources.qualifications.get(`qualification-${input.accountId}`)!
  g.sources.qualifications.set(qualification.id, { ...qualification,
    allowedCapabilities: [...qualification.allowedCapabilities, `legacy_volatility_overlay:${ruleSha256}`] })
  const legs = input.legs.map(leg => ({ id: leg.id, instrumentId: leg.instrumentId ?? 'asset-1',
    holdingId: input.holdingId ?? 'holding-1', allocationSliceId: 'slice-1', direction: leg.direction,
    quantity: leg.quantity, price: leg.price, fee: leg.fee ?? '0', amount: leg.amount,
    sourceRef: `${ref}-leg`, sourceLegId: leg.sourceLegId, parentOrderId: leg.parentOrderId ?? null,
    lotRef: leg.lotRef ?? null }))
  const payload = legacyManualPlanSchema.parse({ sourcePlanId: `${ref}-plan`, accountId: input.accountId,
    instanceId: input.instanceId, roleId: input.roleId ?? 'synthetic-legacy-role',
    holdingId: input.holdingId ?? 'holding-1', sourceSnapshotHash: hash(context.snapshot),
    ruleRef, ruleSha256, asOf: input.asOf ?? '2026-11-22T11:00:00Z',
    expiresAt: input.expiresAt ?? '2026-11-22T12:00:00Z', coreDirective: 'pending', legs,
    sourceRef: ref, sourceSha256: hash(ref) })
  const source = { payload, payloadHash: hash(payload), ownerRef: `${ref}-owner`,
    allowedAccounts: [input.accountId], allowedInstances: [input.instanceId], instrumentIds: ['asset-1'],
    sourceSnapshotHash: hash(context.snapshot), roleVersion: context.roleVersion ?? 0, ruleRef, ruleSha256,
    asOf: payload.asOf, expiresAt: payload.expiresAt, lots: input.lots ?? new Map(),
    parentFills: input.parentFills ?? new Map(), ...(input.exitAllocations ? { exitAllocations: input.exitAllocations } : {}) }
  Object.assign(g.sources, { legacyManualPlans: new Map([[ref, source]]) })
  return { ref, source, payload }
}
const command = async (action: MutationV2['action'], payload: unknown, instanceId?: string, confirm = false): Promise<any> => {
  const ctx = await f.repository.read(f.principal.principalId, accountId)
  const instance = listInstances(ctx, f.principal.principalId, accountId).find(i => i.instanceId === instanceId)
  return { schemaVersion: 'fams.account-command.v2', accountId, action, payload, payloadSha256: hash(payload), idempotencyKey: randomUUID(),
    expectedSnapshotVersion: ctx.snapshotVersion, expectedSliceVersion: ctx.sliceVersion,
    ...(instanceId ? { instanceId, expectedInstancePolicyVersion: instance?.policyVersion ?? 0 } : {}),
    confirmation: confirm ? { confirmed: true, confirmationSource: 'agent_reported', userEvidenceRef: null } : null }
}
const act = async (action: MutationV2['action'], payload: unknown, instanceId?: string, confirm = false) => f.service.mutate(f.principal, await command(action, payload, instanceId, confirm)) as Promise<any>
const confirm = async (preview: MutationV2['action'], done: MutationV2['action'], payload: unknown, instanceId?: string) => {
  const p = await act(preview, payload, instanceId)
  return act(done, { draftId: p.draft.id }, instanceId, true)
}
type CsvFixture = Awaited<ReturnType<typeof makeCandidateFixture>>
type CsvRow = { section: 'holdings' | 'cash' | 'account' | 'orders'; rowIndex: number; fields: Record<string, string | null> }
const csvAsOf = '2026-11-22T11:01:00Z'
const csvClock = '2026-11-22T11:02:00.000Z'

const csvCommand = (base: { snapshotVersion: number; sliceVersion: number },
  action: 'previewFacts' | 'confirmFacts', payload: unknown, account = accountId) => ({
  schemaVersion: 'fams.account-command.v2', accountId: account, action, payload, payloadSha256: hash(payload),
  idempotencyKey: randomUUID(), expectedSnapshotVersion: base.snapshotVersion, expectedSliceVersion: base.sliceVersion,
  confirmation: action === 'confirmFacts' ? { confirmed: true, confirmationSource: 'agent_reported', userEvidenceRef: null } : null,
})

const csvReadState = async (g: CsvFixture, account = accountId) => {
  const { principalId } = g.principal
  return {
    context: await g.repository.read(principalId, account),
    drafts: await g.repository.entities(principalId, account, 'draft'),
    snapshots: await g.repository.entities(principalId, account, 'snapshot-history'),
    sources: await g.repository.entities(principalId, account, 'source-snapshot'),
    history: await g.repository.entities(principalId, account, 'transition-history'),
    audits: (await g.repository.operationAuditWindow(principalId, account, null)).filter(row => row.id !== null),
    // Inspect idempotency keys only in the disposable fixture. The repository exposes no command enumeration.
    commands: await g.client.$queryRawUnsafe<Array<{ commandKey: string }>>(
      'SELECT commandKey FROM PlatformAccountCommand WHERE principalId=? AND accountId=? ORDER BY rowid DESC', principalId, account),
  }
}

const seedCsvFacts = async (g: CsvFixture) => {
  const base = await g.repository.read(g.principal.principalId, accountId)
  const snapshot = structuredClone(base.snapshot!)
  snapshot.snapshotId = 'synthetic-csv-prior'
  snapshot.sourceSetSha256 = hash('synthetic-csv-prior')
  Object.assign(snapshot.holdings[0], { sellableQuantity: '8', frozenQuantity: '2', costAmount: '120.25' })
  Object.assign(snapshot.cash, { availableAmount: '100', frozenAmount: '60', inTransitAmount: '5' })
  snapshot.pendingOrders = [{ orderId: 'synthetic-prior-order', holdingId: 'holding-1', direction: 'buy',
    quantity: '2', amount: '60', status: 'partial' }]
  const preview = await g.service.mutate(g.principal, csvCommand(base, 'previewFacts', snapshot))
  await g.service.mutate(g.principal, csvCommand(base, 'confirmFacts', { draftId: (preview.draft as { id: string }).id }))
  g.setClock(new Date(csvClock))
}

const csvSource = (row: CsvRow, kind: 'csv' | 'excel' = 'csv') => ({
  accountId, accountGroup: 'tonghuashun', currency: 'CNY', asOf: csvAsOf, sourceKind: kind,
  sourceRef: `synthetic-${row.section}.${kind === 'csv' ? 'csv' : 'xlsx'}`,
  sourceSha256: hash(['synthetic-intake-source', kind, row.section]),
  rows: [{ ...row, sheet: '合成事实' }],
})

try {
  await check('SB-QUAL-01 ETF registry and authoritative instrument metadata cannot be bypassed',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,'account-b')
    const key=planningEvidenceKey(ctx),evidence=f.sources.evidence.get(key)!
    const now=new Date('2026-11-22T11:00:00Z')
    assert.deepEqual(evaluatePlanning(ctx,f.sources,now).blockers,[])
    assert.equal(policySchema.safeParse({...ctx.policy!,constraints:{...ctx.policy!.constraints,registrySha256:null}}).success,false)
    const pp=await f.repository.read(f.principal.principalId,'account-a')
    assert.equal(policySchema.safeParse(pp.policy).success,true)
    const q=f.sources.qualifications.get(evidence.qualificationId)!
    const noRegistry=structuredClone(ctx);noRegistry.policy!.constraints.registrySha256=null
    f.sources.qualifications.set(q.id,{...q,registrySha256:null})
    f.sources.evidence.set(key,{...evidence,registrySha256:null,engineOutput:{...evidence.engineOutput,registrySha256:null}})
    assert.ok(evaluatePlanning(noRegistry,f.sources,now).blockers.includes('ETF_REGISTRY_REQUIRED'))
    f.sources.qualifications.set(q.id,q);f.sources.evidence.set(key,evidence)
    // A new buy has no holding; validation must use trusted metadata, not just held assets.
    const freshBuy=structuredClone(ctx);freshBuy.snapshot!.holdings=[]
    const buyEvidence=structuredClone(evidence);buyEvidence.snapshotHash=hash(freshBuy.snapshot)
    buyEvidence.engineOutput.inputHash=hash(freshBuy.snapshot);buyEvidence.risk.snapshotId=freshBuy.snapshot!.snapshotId
    buyEvidence.engineOutput.legs[0].holdingId=null
    f.sources.evidence.set(key,buyEvidence)
    assert.deepEqual(evaluatePlanning(freshBuy,f.sources,now).blockers,[])
    const metadata=f.sources.instruments.get('asset-1')!
    try{
      for(const changed of [{...metadata,assetType:'stock' as const},{...metadata,currency:'USD' as const}]){
        f.sources.instruments.set('asset-1',changed)
        assert.ok(evaluatePlanning(freshBuy,f.sources,now).blockers.includes('INSTRUMENT_IDENTITY_MISMATCH'))
      }
      for(const changed of [{...metadata,effectiveFrom:'2026-11-23T00:00:00Z'},
        {...metadata,effectiveUntil:now.toISOString()},{...metadata,effectiveFrom:'not-a-date'},
        {...metadata,effectiveFrom:'2026-11-21'},{...metadata,effectiveUntil:'2026-11-23'},
        {...metadata,effectiveFrom:'2026-02-30T00:00:00Z'}]){
        f.sources.instruments.set('asset-1',changed)
        assert.ok(evaluatePlanning(freshBuy,f.sources,now).blockers.includes('INSTRUMENT_METADATA_EXPIRED'))
        assert.throws(()=>validateSnapshotMetadata(ctx.snapshot!,f.sources,now),/INSTRUMENT_METADATA_EXPIRED/)
      }
      f.sources.instruments.set('asset-1',{...metadata,effectiveFrom:now.toISOString()})
      assert.deepEqual(evaluatePlanning(freshBuy,f.sources,now).blockers,[])
    }finally{f.sources.instruments.set('asset-1',metadata);f.sources.evidence.set(key,evidence)}
  })
  await check('SB-QUAL-02 ETF exact fixed registry members bind release market and validity',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,'account-b'),key=planningEvidenceKey(ctx)
    const evidence=f.sources.evidence.get(key)!,digest=evidence.registrySha256!,registry=f.sources.registries.get(digest)!
    const now=new Date('2026-11-22T11:00:00Z'),identity=planningIdentity(evidence,f.sources)
    assert.deepEqual(evaluatePlanning(ctx,f.sources,now).blockers,[])
    const changes=[{...registry,members:[]},{...registry,releaseId:'wrong-release'},
      {...registry,members:[{...registry.members[0],instrumentId:'another-ETF'}]},
      {...registry,members:[{...registry.members[0],market:'HK'}]},
      {...registry,members:[{...registry.members[0],effectiveUntil:now.toISOString()}]},
      {...registry,members:[{...registry.members[0],effectiveFrom:'2026-11-23T00:00:00Z'}]}]
    try{
      for(const changed of changes){
        // Keep every supplied digest consistent, so a missing member cannot hide behind a hash failure.
        const d=changed.registrySha256,test=structuredClone(ctx),input=structuredClone(evidence)
        test.policy!.constraints.registrySha256=d;input.registrySha256=d;input.engineOutput.registrySha256=d
        const q=f.sources.qualifications.get(input.qualificationId)!
        f.sources.qualifications.set(q.id,{...q,registrySha256:d});f.sources.registries.set(d,changed)
        f.sources.verifiedArtifacts.set(changed.sourceRef,hash(changed));f.sources.evidence.set(key,input)
        assert.ok(evaluatePlanning(test,f.sources,now).blockers.some(b=>b==='ETF_REGISTRY_REQUIRED'||b==='ETF_REGISTRY_MEMBERSHIP_REQUIRED'))
        f.sources.registries.delete(d)
      }
      f.sources.registries.set(digest,{...registry,members:[{...registry.members[0],symbol:'another-symbol'}]})
      assert.notEqual(planningIdentity(evidence,f.sources),identity)
      assert.ok(evaluatePlanning(ctx,f.sources,now).blockers.includes('ETF_REGISTRY_REQUIRED'))
    }finally{
      const q=f.sources.qualifications.get(evidence.qualificationId)!
      f.sources.qualifications.set(q.id,{...q,registrySha256:digest});f.sources.evidence.set(key,evidence)
      f.sources.registries.set(digest,registry);f.sources.verifiedArtifacts.set(registry.sourceRef,hash(registry))
    }
  })
  await check('SB-01/03 role preview is inert, confirmation is atomic, versioned and idempotent',async()=>{
    const g=await makeCandidateFixture(`sb-role-application-${randomUUID()}`)
    try{
      const send=async(action:MutationV2['action'],payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(g.principal.principalId,accountId)
        const input={schemaVersion:'fams.account-command.v2' as const,accountId,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true as const,confirmationSource:'agent_reported' as const,userEvidenceRef:null}:null}
        return {input,result:await g.service.mutate(g.principal,input) as any}
      }
      const before=await g.repository.read(g.principal.principalId,accountId)
      const payload={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:before.snapshot!.snapshotId,
        expectedRoleVersion:0,reason:'synthetic-role-control',sourceRef:'synthetic-role-source',sourceSha256:hash('synthetic-role-source'),
        rows:[{roleId:'role-core',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'6',role:'core',
          budgetStrategyKey:'industry_etf_rotation_cn',managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null},
          {roleId:'role-swing',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'3',role:'swing',
            budgetStrategyKey:'industry_etf_rotation_cn',managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null}]}
      const preview=await send('previewRoles',payload)
      assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),hash(before))
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'role-allocation-history')).length,0)
      await assert.rejects(send('confirmRoles',{draftId:preview.result.draft.id}),/CONFIRMATION_REQUIRED/)
      const confirmed=await send('confirmRoles',{draftId:preview.result.draft.id},true)
      assert.deepEqual(await g.service.mutate(g.principal,confirmed.input),confirmed.result)
      const after=await g.repository.read(g.principal.principalId,accountId)
      assert.equal(after.roleVersion,1);assert.equal(after.sliceVersion,before.sliceVersion+1)
      assert.deepEqual(after.snapshot,before.snapshot);assert.deepEqual(after.policy,before.policy)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'role-allocation-history')).length,1)
      const projected:any=await g.service.getContextV2(g.principal,accountId)
      assert.equal(projected.roles.holdings[0].unassignedQuantity,'1')
      assert.equal(projected.roles.unconfirmedBudgetAttribution,true)
      const repeated=await send('previewRoles',{...payload,expectedRoleVersion:1})
      await send('confirmRoles',{draftId:repeated.result.draft.id},true)
      assert.equal((await g.repository.read(g.principal.principalId,accountId)).roleVersion,1)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'role-allocation-history')).length,1)
      await assert.rejects(send('previewRoles',{...payload,expectedRoleVersion:1,rows:[{...payload.rows[0],quantity:'11'}]}))
      await assert.rejects(send('previewRoles',{...payload,expectedRoleVersion:1,arbitrarySecret:'rejected'}))
      const replacement=await send('previewRoles',{...payload,expectedRoleVersion:1,rows:[{...payload.rows[0],quantity:'5'},payload.rows[1]]})
      await send('confirmRoles',{draftId:replacement.result.draft.id},true)
      await assert.rejects(send('confirmRoles',{draftId:preview.result.draft.id},true),/VERSION_CONFLICT/)
      const histories=await g.repository.entities<any>(g.principal.principalId,accountId,'role-allocation-history')
      assert.equal(histories.length,2)
      await assert.rejects(g.repository.db.$transaction(tx=>g.repository.put(tx,g.principal.principalId,accountId,
        'role-allocation-history',histories[0].id,{...histories[0],contentHash:hash('altered')})),/IMMUTABLE_HISTORY_CONFLICT/)
      const readOnly=new TwoStrategyApplicationService(g.repository,()=>new Date('2026-11-22T11:00:00Z'),g.sources)
      const denied={...g.principal,scopes:new Set(['platform:read'])}
      await assert.rejects(readOnly.mutate(denied,confirmed.input),/MCP_SCOPE_REQUIRED/)
      g.setClock(new Date('2026-11-22T11:00:02Z'))
      const oldRoles=await g.repository.read(g.principal.principalId,accountId)
      const refreshed=structuredClone(oldRoles.snapshot!)
      refreshed.snapshotId='role-refresh';refreshed.sourceSetSha256=hash('synthetic-role-refresh')
      refreshed.asOf='2026-11-22T11:00:01Z'
      const refresh=await send('previewFacts',refreshed)
      await send('confirmFacts',{draftId:refresh.result.draft.id},true)
      const refreshedContext=await g.repository.read(g.principal.principalId,accountId)
      assert.equal(refreshedContext.roleAllocationSet!.input.sourceSnapshotId,'role-refresh')
      assert.equal(refreshedContext.roleAllocationSet!.input.rows[0].quantity,'5')
      assert.equal(refreshedContext.roleAllocationSet!.input.rows[0].expectedHoldingVersion,2)
      assert.deepEqual((await g.service.getContextV2(g.principal,accountId) as any).roles.blockers,['UNCONFIRMED_BUDGET_ATTRIBUTION'])
      const unexplained=structuredClone(refreshedContext.snapshot!)
      unexplained.snapshotId='unexplained-role-change';unexplained.sourceSetSha256=hash('unexplained-role-change')
      unexplained.holdings[0].quantity='11';unexplained.holdings[0].sellableQuantity='11'
      const bad=await send('previewFacts',unexplained)
      await assert.rejects(send('confirmFacts',{draftId:bad.result.draft.id},true),/ROLE_RECONCILIATION_REQUIRED/)
      assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),hash(refreshedContext))
    }finally{await g.close()}
  })
  await check('SB-04 role facts preserve fill-time history and apply/included-fill equivalence without double counting',async()=>{
    const results:unknown[]=[]
    for(const mode of ['apply','included']){
      const g=await makeCandidateFixture(`sb-role-fill-${mode}-${randomUUID()}`)
      try{
        await adoptSyntheticLegacySlices(g,'account-a')
        const {command}=await acceptSyntheticInstance(g,accountId)
        const base=await g.repository.read(g.principal.principalId,accountId)
        const roleSet={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:base.snapshot!.snapshotId,
          expectedRoleVersion:0,reason:'synthetic-role-fill',sourceRef:'synthetic-role-fill',sourceSha256:hash('synthetic-role-fill'),
          rows:[{roleId:'core',holdingId:'holding-1',expectedHoldingVersion:base.snapshot!.holdings[0].version,quantity:'6',role:'core',
            budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null},
            {roleId:'swing',holdingId:'holding-1',expectedHoldingVersion:base.snapshot!.holdings[0].version,quantity:'4',role:'swing',
              budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null}]}
        const draft=await command('previewRoles',roleSet)
        await command('confirmRoles',{draftId:draft.draft.id},true)
        await assert.rejects(command('decidePlan',{runId:'must-not-bypass-roles',decision:'accepted'},true,true),/COORDINATED_PLAN_REQUIRED/)
        const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
        // Bind this synthetic pre-existing reservation explicitly; no real plan/source is granted here.
        reservation.legs[0].holdingId=mode==='apply'?null:'holding-1'
        reservation.legs[0].allocationSliceId=mode==='apply'?null:'slice-1'
        reservation.legSources=[{legId:reservation.legs[0].id,roleId:'swing',sourceLegId:'synthetic-swing-leg',
          sourceRef:'synthetic-role-fill',sourceSha256:hash('synthetic-role-fill'),ruleSha256:hash('synthetic-rule'),parentOrderId:null,lotRef:null}]
        await g.repository.db.$transaction(tx=>g.repository.put(tx,g.principal.principalId,accountId,'reservation',reservation.id,reservation))
        g.setClock(new Date('2026-11-22T11:00:04Z'))
        const fact={reservationId:reservation.id,legId:reservation.legs[0].id,brokerExecutionId:'role-fill',eventType:'fill',
          instrumentId:'asset-1',direction:'buy',quantity:'2',grossAmount:'12',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',
          evidenceRef:'synthetic-role-fill-fact',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
        if(mode==='apply'){
          const preview=await command('previewExecution',fact,false,true)
          await command('confirmExecution',{draftId:preview.draft.id},true,true)
        }else{
          const snapshot=structuredClone((await g.repository.read(g.principal.principalId,accountId)).snapshot!)
          snapshot.snapshotId='role-included';snapshot.sourceSetSha256=hash('role-included');snapshot.asOf='2026-11-22T11:00:02Z'
          snapshot.holdings[0].quantity='12';snapshot.holdings[0].frozenQuantity='2';snapshot.cash.availableAmount='88'
          const payload={snapshot,reconciliation:{rows:[{reservationId:reservation.id,legId:fact.legId,
            instanceId:reservation.instanceId,brokerOrderId:'synthetic-role-order',eventId:fact.brokerExecutionId,
            coverageKind:'included_fill',coveredGross:'12',coveredFee:'0',coveredQuantity:'2',occurredAt:fact.occurredAt,evidenceRef:fact.evidenceRef}]}}
          const preview=await command('previewFacts',payload)
          await command('confirmFacts',{draftId:preview.draft.id},true)
          const beforeReadback=await g.repository.read(g.principal.principalId,accountId)
          const replay=await command('previewFacts',payload)
          await command('confirmFacts',{draftId:replay.draft.id},true)
          assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),hash(beforeReadback))
        }
        const ctx=await g.repository.read(g.principal.principalId,accountId)
        assert.equal(ctx.snapshot!.holdings[0].quantity,'12')
        assert.deepEqual(ctx.roleAllocationSet!.input.rows.map(row=>[row.roleId,row.quantity]),[['core','6'],['swing','6']])
        assert.equal(ctx.roleVersion,2)
        assert.equal(ctx.roleAllocationSet!.effectiveAt,fact.occurredAt)
        assert.equal((await g.repository.entities(g.principal.principalId,accountId,'execution-fact')).length,1)
        assert.equal((await g.repository.entities(g.principal.principalId,accountId,'role-allocation-history')).length,2)
        assert.deepEqual((await g.service.getContextV2(g.principal,accountId) as any).roles.blockers,[])
        results.push({quantity:ctx.snapshot!.holdings[0].quantity,cash:ctx.snapshot!.cash,
          roles:ctx.roleAllocationSet!.input.rows.map(row=>[row.roleId,row.quantity]),effectiveAt:ctx.roleAllocationSet!.effectiveAt})
        await withFreshReadProcess(g.principal.principalId,accountId,async client=>{
          const read=await client.callTool({name:'platform_v2_context',arguments:{accountId}})
          assert.notEqual(read.isError,true,JSON.stringify(read))
          assert.deepEqual((read.structuredContent as any).context,ctx)
          assert.deepEqual((read.structuredContent as any).roles.rows,ctx.roleAllocationSet!.input.rows)
        },'2026-11-22T11:00:04Z')
        const live=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
        live.legSources[0].roleId='unknown-role'
        await g.repository.db.$transaction(tx=>g.repository.put(tx,g.principal.principalId,accountId,'reservation',live.id,live))
        const bad=await command('previewExecution',{...fact,brokerExecutionId:'bad-role-fill',evidenceRef:'synthetic-bad-role-fill',
          occurredAt:'2026-11-22T11:00:03Z'},false,true)
        await assert.rejects(command('confirmExecution',{draftId:bad.draft.id},true,true),/ROLE_RECONCILIATION_REQUIRED/)
        assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),hash(ctx))
        assert.equal((await g.repository.entities(g.principal.principalId,accountId,'execution-fact')).length,1)
      }finally{await g.close()}
    }
    assert.deepEqual(results[0],results[1])
    const sold=await makeCandidateFixture(`sb-role-fully-sold-${randomUUID()}`)
    try{
      const {command}=await acceptSyntheticInstance(sold,accountId,'sell')
      const before=await sold.repository.read(sold.principal.principalId,accountId)
      const roleSet={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:before.snapshot!.snapshotId,
        expectedRoleVersion:0,reason:'synthetic-full-role-sale',sourceRef:'synthetic-full-role-sale',sourceSha256:hash('synthetic-full-role-sale'),
        rows:[{roleId:'closing-swing',holdingId:'holding-1',expectedHoldingVersion:before.snapshot!.holdings[0].version,
          quantity:'10',role:'swing',budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',
          managedSliceId:'slice-1',policyRef:null,policySha256:null}]}
      const preview=await command('previewRoles',roleSet)
      await command('confirmRoles',{draftId:preview.draft.id},true)
      const reservation=(await sold.repository.entities<any>(sold.principal.principalId,accountId,'reservation'))[0]
      reservation.legSources=[{legId:reservation.legs[0].id,roleId:'closing-swing',sourceLegId:'synthetic-full-sell-leg',
        sourceRef:'synthetic-full-role-sale',sourceSha256:hash('synthetic-full-role-sale'),ruleSha256:hash('synthetic-rule'),
        parentOrderId:null,lotRef:null}]
      await sold.repository.db.$transaction(tx=>sold.repository.put(tx,sold.principal.principalId,accountId,'reservation',reservation.id,reservation))
      sold.setClock(new Date('2026-11-22T11:00:04Z'))
      const fill={reservationId:reservation.id,legId:reservation.legs[0].id,brokerExecutionId:'full-role-sale',eventType:'fill',
        instrumentId:'asset-1',direction:'sell',quantity:'10',grossAmount:'60',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',
        evidenceRef:'synthetic-full-role-sale-fill',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      const commit=async(payload:unknown)=>{
        const draft=await command('previewExecution',payload,false,true)
        return command('confirmExecution',{draftId:draft.draft.id},true,true)
      }
      await commit(fill)
      const closed=await sold.repository.read(sold.principal.principalId,accountId)
      assert.equal(closed.snapshot!.holdings[0].quantity,'0')
      assert.deepEqual(closed.roleAllocationSet!.input.rows,[]);assert.equal(closed.roleVersion,2)
      assert.equal(closed.snapshot!.cash.availableAmount,'100');assert.equal(closed.snapshot!.cash.inTransitAmount,'60')
      const histories=await sold.repository.entities<any>(sold.principal.principalId,accountId,'role-allocation-history')
      assert.equal(histories.length,2);assert.equal(histories.find(row=>row.version===1).input.rows[0].quantity,'10')
      await commit(fill)
      assert.equal(hash(await sold.repository.read(sold.principal.principalId,accountId)),hash(closed))
      const settlement={...fill,brokerExecutionId:'full-role-settlement',eventType:'settled',relatedFillId:fill.brokerExecutionId,
        evidenceRef:'synthetic-full-role-settlement',occurredAt:'2026-11-22T11:00:02Z'}
      await assert.rejects(commit({...settlement,quantity:'9'}),/SETTLEMENT_FILL_MISMATCH/)
      assert.equal(hash(await sold.repository.read(sold.principal.principalId,accountId)),hash(closed))
      await commit(settlement)
      const settled=await sold.repository.read(sold.principal.principalId,accountId)
      assert.equal(settled.snapshot!.cash.availableAmount,'160');assert.equal(settled.snapshot!.cash.inTransitAmount,'0')
      assert.equal(settled.roleVersion,2);assert.equal((await sold.repository.entities(sold.principal.principalId,accountId,'role-allocation-history')).length,2)
      const finalReservation=await sold.repository.entity<any>(sold.principal.principalId,accountId,'reservation',reservation.id)
      assert.equal(finalReservation.status,'settled')
      await withFreshReadProcess(sold.principal.principalId,accountId,async client=>{
        const result=await client.callTool({name:'platform_v2_context',arguments:{accountId}})
        assert.notEqual(result.isError,true,JSON.stringify(result));assert.deepEqual((result.structuredContent as any).context,settled)
      },'2026-11-22T11:00:04Z')
    }finally{await sold.close()}
  })
  await check('SB-08/11 confirmed series survives a new service, preserves account facts and matches REST/MCP reads',async()=>{
    const g=await makeCandidateFixture(`sb-series-application-${randomUUID()}`)
    const account='account-a',start='2026-11-21T00:00:00+08:00',mid='2026-11-21T12:00:00+08:00',end='2026-11-22T10:00:00Z'
    try{
      const before=await g.repository.read(g.principal.principalId,account)
      const source={sourceRef:'synthetic-series-fact',sourceSha256:hash('synthetic-series-fact')}
      const packet={schemaVersion:'fams.account-performance-series.v1',seriesId:'synthetic-series-1',accountId:account,currency:'CNY',
        sourceSnapshotId:before.snapshot!.snapshotId,sourceRoleVersion:null,expectedSeriesVersion:0,asOf:end,...source,
        coverage:{valuations:'complete',externalFlows:'complete',attribution:'partial',evidenceRef:'synthetic-complete-account-facts'},
        endpointMapping:{start:{instant:start,factId:'value-open'},end:{instant:end,factId:'value-close'}},
        valuations:[{id:'value-open',timestamp:start,sequence:0,currency:'CNY',kind:'post',value:'100',...source},
          {id:'value-mid',timestamp:mid,sequence:0,currency:'CNY',kind:'post',value:'110',...source},
          {id:'value-close',timestamp:end,sequence:0,currency:'CNY',kind:'post',value:'99',...source}],
        externalFlows:[],basketValuations:[],basketFlows:[],holdings:[],attributions:[],events:[],basketBindings:[]}
      const send=async(action:MutationV2['action'],payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(g.principal.principalId,account)
        return g.service.mutate(g.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
          payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
      }
      const preview=await send('previewPerformanceSeries',packet)
      assert.equal(hash(await g.repository.read(g.principal.principalId,account)),hash(before))
      await send('confirmPerformanceSeries',{draftId:preview.draft.id},true)
      const after=await g.repository.read(g.principal.principalId,account)
      assert.equal(after.seriesVersion,1);assert.equal(after.activeSeriesId,packet.seriesId)
      assert.deepEqual(after.snapshot,before.snapshot);assert.equal(after.sliceVersion,before.sliceVersion)
      assert.equal((await g.repository.entities(g.principal.principalId,account,'execution-fact')).length,0)
      const query={accountId:account,currency:'CNY',start:'2026-11-21',end:'2026-11-22'}
      const reopened=new TwoStrategyApplicationService(new AccountRepository(g.client as unknown as TransactionClient),
        ()=>new Date('2026-11-22T11:00:00Z'),g.sources,'synthetic_control')
      const direct=await reopened.getPerformanceV2(g.principal,query)
      assert.equal(direct.seriesVersion,1);assert.equal(direct.performance!.series.metrics.periodPnl.value,-1)
      assert.ok(Math.abs(direct.performance!.series.metrics.periodReturn.value!+0.01)<1e-10)
      await withFreshReadProcess(g.principal.principalId,account,async client=>{
        const result=await client.callTool({name:'platform_v2_performance',arguments:query})
        assert.notEqual(result.isError,true,JSON.stringify(result));assert.deepEqual(result.structuredContent,direct)
        const foreign=await client.callTool({name:'platform_v2_context',arguments:{accountId:'foreign'}})
        assert.equal(foreign.isError,true)
      })
      const app=Fastify();const server=createTwoStrategyMcpServer(g.principal,reopened),client=new Client({name:'sb-series-parity',version:'1'})
      try{
        await registerPlatformWorkflow(app,reopened,new Map([['synthetic-series-token',g.principal]]))
        const response=await app.inject({method:'GET',url:`/api/v1/platform-workflow/v2/performance?${new URLSearchParams(query)}`,
          headers:{authorization:'Bearer synthetic-series-token'}})
        assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json(),direct)
        const transports=InMemoryTransport.createLinkedPair();await server.connect(transports[0]);await client.connect(transports[1])
        const mcp=await client.callTool({name:'platform_v2_performance',arguments:query})
        assert.notEqual(mcp.isError,true,JSON.stringify(mcp));assert.deepEqual(mcp.structuredContent,direct)
      }finally{await client.close();await server.close();await app.close()}
      await assert.rejects(reopened.getPerformanceV2({...g.principal,scopes:new Set()},query),/MCP_SCOPE_REQUIRED/)
      await assert.rejects(reopened.getPerformanceV2(g.principal,{...query,accountId:'foreign'}),/ACCOUNT_MISMATCH/)
      await assert.rejects(reopened.getPerformanceV2(g.principal,{...query,currency:'USD'}),/CURRENCY_MISMATCH/)
      const unchanged=await send('previewPerformanceSeries',{...packet,expectedSeriesVersion:1})
      await send('confirmPerformanceSeries',{draftId:unchanged.draft.id},true)
      assert.equal((await g.repository.read(g.principal.principalId,account)).seriesVersion,1)
      await assert.rejects(send('previewPerformanceSeries',{...packet,expectedSeriesVersion:1,valuations:[{...packet.valuations[0],value:'101'},...packet.valuations.slice(1)]}),/IMMUTABLE_HISTORY_CONFLICT/)
    }finally{await g.close()}
  })
  await check('SB-06 coordinated transaction is atomic, source-deduplicated and shared by REST/MCP',async()=>{
    const g=await makeCandidateFixture(`sb-coordinated-application-${randomUUID()}`),account='account-a'
    try{
      await adoptSyntheticLegacySlices(g,accountId)
      const ruleRef='synthetic-coordination-rule',ruleSha256=hash(ruleRef)
      g.sources.verifiedArtifacts.set(ruleRef,ruleSha256)
      const qualification=g.sources.qualifications.get(`qualification-${account}`)!
      g.sources.qualifications.set(qualification.id,{...qualification,
        allowedCapabilities:[...qualification.allowedCapabilities,`legacy_volatility_overlay:${ruleSha256}`]})
      const {run,instance,command:instanceCommand}=await acceptSyntheticInstance(g,account,'buy',false)
      const sourceContext=await g.repository.read(g.principal.principalId,account)
      const legacyPayload=legacyManualPlanSchema.parse({sourcePlanId:'synthetic-coordination-legacy-plan',accountId:account,
        instanceId:instance.instanceId,roleId:'synthetic-legacy-role',holdingId:'holding-1',sourceSnapshotHash:hash(sourceContext.snapshot),
        ruleRef,ruleSha256,asOf:'2026-11-22T11:00:00Z',expiresAt:'2026-11-22T11:10:00Z',coreDirective:'pending',
        legs:[{id:'synthetic-legacy-sell',instrumentId:'asset-1',holdingId:'holding-1',allocationSliceId:'slice-1',direction:'sell',
          quantity:'2',price:'6',fee:'0',amount:'12',sourceRef:'synthetic-coordination-legacy',sourceLegId:'synthetic-legacy-sell',
          parentOrderId:null,lotRef:null}],sourceRef:'synthetic-coordination-legacy',sourceSha256:hash('synthetic-coordination-legacy')})
      const legacy={payload:legacyPayload,payloadHash:hash(legacyPayload),ownerRef:'synthetic-owner',allowedAccounts:[account],
        allowedInstances:[instance.instanceId],instrumentIds:['asset-1'],sourceSnapshotHash:hash(sourceContext.snapshot),roleVersion:0,
        ruleRef,ruleSha256,asOf:legacyPayload.asOf,expiresAt:legacyPayload.expiresAt,lots:new Map(),parentFills:new Map()}
      Object.assign(g.sources,{legacyManualPlans:new Map([['synthetic-legacy',legacy]])})
      const input=async(action:MutationV2['action'],payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(g.principal.principalId,account)
        return {schemaVersion:'fams.account-command.v2' as const,accountId:account,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true as const,confirmationSource:'agent_reported' as const,userEvidenceRef:null}:null}
      }
      const request={expectedRoleVersion:0,runRefs:[{instanceId:instance.instanceId,runId:run.id}],
        legacyPlanRefs:[{ref:'synthetic-legacy',sha256:legacy.payloadHash}],reason:'synthetic-complete-core-and-swing-plan'}
      const before=await g.repository.read(g.principal.principalId,account)
      const preview:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination))
      assert.equal(hash(await g.repository.read(g.principal.principalId,account)),hash(before))
      assert.equal((await g.repository.entities(g.principal.principalId,account,'reservation')).length,0)
      const altered=structuredClone(preview.coordination.legs);altered[0].sourceLegId='forged-source'
      await assert.rejects(g.service.mutate(g.principal,await input('confirmCoordinatedPlan',{
        draftId:preview.draft.id,decision:'modified',legs:altered,reason:'must-not-rebind'},true)),/MODIFICATION_IDENTITY_VIOLATION/)
      const confirmed=await input('confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,reason:'synthetic-accept'},true)
      await assert.rejects(g.service.mutate(g.principal,{...confirmed,confirmation:null}),/CONFIRMATION_REQUIRED/)
      const put=g.repository.put.bind(g.repository)
      g.repository.put=async(tx,principalId,accountId,kind,id,value)=>{
        if(kind==='reservation')throw Error('SYNTHETIC_CHILD_WRITE_FAILURE')
        return put(tx,principalId,accountId,kind,id,value)
      }
      try{await assert.rejects(g.service.mutate(g.principal,confirmed),/SYNTHETIC_CHILD_WRITE_FAILURE/)}finally{g.repository.put=put}
      assert.equal((await g.repository.entities(g.principal.principalId,account,'coordinated-plan')).length,0)
      assert.equal((await g.repository.entities(g.principal.principalId,account,'plan')).length,0)
      assert.equal((await g.repository.entities(g.principal.principalId,account,'reservation')).length,0)
      assert.equal(hash(await g.repository.read(g.principal.principalId,account)),hash(before))
      const accepted:any=await g.service.mutate(g.principal,confirmed)
      assert.deepEqual(await g.service.mutate(g.principal,confirmed),accepted)
      const children=await g.repository.entities<any>(g.principal.principalId,account,'reservation')
      const coreChild=children.find(child=>child.runId===run.id),swingChild=children.find(child=>child.runId===legacyPayload.sourcePlanId)
      assert.equal(children.length,2);assert.equal(coreChild.remainingCash,'60');assert.equal(swingChild.remainingCash,'0')
      assert.equal(coreChild.parentPlanId,preview.draft.id);assert.equal(swingChild.parentPlanId,preview.draft.id)
      assert.equal(coreChild.boundPolicy.policyHash,instance.policy.policyHash)
      assert.equal(coreChild.legSources[0].sourceLegId,'leg-1');assert.equal(swingChild.legSources[0].sourceLegId,'synthetic-legacy-sell')
      for(const child of children){
        const original=preview.coordination.legs.find((leg:any)=>leg.sourceLegId===child.legSources[0].sourceLegId)!
        assert.equal(child.legSources[0].sourceRef,original.sourceRef,'persist the original source ref without role prefixes')
      }
      assert.deepEqual(accepted.executionBoundary,executionBoundary)
      await withFreshReadProcess(g.principal.principalId,account,async client=>{
        const result=await client.callTool({name:'platform_v2_context',arguments:{accountId:account}})
        assert.notEqual(result.isError,true,JSON.stringify(result))
        const restored=(result.structuredContent as any).coordinatedPlans
        assert.equal(restored.length,1);assert.equal(restored[0].id,preview.draft.id)
        assert.deepEqual(restored[0].reservations,children)
        assert.equal((result.structuredContent as any).coordinationInputs.runs.some((row:any)=>row.runId===run.id),false)
      })
      const parents=await g.repository.entities<any>(g.principal.principalId,account,'coordinated-plan')
      assert.equal(parents.length,1)
      await assert.rejects(g.repository.db.$transaction(tx=>put(tx,g.principal.principalId,account,'coordinated-plan',parents[0].id,
        {...parents[0],decision:'rejected'})),/IMMUTABLE_HISTORY_CONFLICT/)
      await assert.rejects(instanceCommand('decidePlan',{runId:run.id,decision:'accepted'},true,true),/PLAN_ALREADY_DECIDED/)
      const replay:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.equal(replay.coordination.status,'insufficient');assert.ok(replay.coordination.blockers.includes('PLAN_ALREADY_DECIDED'))
      legacy.sourceSnapshotHash=hash('synthetic-stale-owner-snapshot')
      const stale:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',{
        ...request,runRefs:[],reason:'consumed-source-stays-consumed-even-when-blocked'}))
      assert.equal(stale.coordination.status,'insufficient')
      assert.ok(stale.coordination.blockers.includes('PLAN_ALREADY_DECIDED'),JSON.stringify(stale.coordination))
      assert.ok(stale.coordination.blockedLegs.length>0)
      const beforeBlockedConfirm=await g.repository.read(g.principal.principalId,account)
      await assert.rejects(g.service.mutate(g.principal,await input('confirmCoordinatedPlan',{
        draftId:stale.draft.id,decision:'accepted',legs:null,reason:'must-not-reuse-source'},true)))
      assert.equal(hash(await g.repository.read(g.principal.principalId,account)),hash(beforeBlockedConfirm))
      assert.equal((await g.repository.entities(g.principal.principalId,account,'reservation')).length,2)
      const blocked={expectedRoleVersion:0,runRefs:[],legacyPlanRefs:[{ref:'missing-owner-handoff',sha256:hash('missing')}],reason:'explicit-blocked-source'}
      const app=Fastify(),server=createTwoStrategyMcpServer(g.principal,g.service),client=new Client({name:'sb-coordinated-parity',version:'1'})
      try{
        await registerPlatformWorkflow(app,g.service,new Map([['synthetic-coordinated-token',g.principal]]))
        const rest=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',
          headers:{authorization:'Bearer synthetic-coordinated-token'},payload:await input('previewCoordinatedPlan',blocked)})
        assert.equal(rest.statusCode,200,rest.body)
        const pair=InMemoryTransport.createLinkedPair();await server.connect(pair[0]);await client.connect(pair[1])
        const mcp=await client.callTool({name:'platform_v2_action',arguments:{request:await input('previewCoordinatedPlan',blocked)}})
        assert.notEqual(mcp.isError,true,JSON.stringify(mcp))
        assert.deepEqual((mcp.structuredContent as any).coordination,rest.json().coordination)
        assert.equal(rest.json().coordination.status,'blocked_external')
        const rejected:any=await g.service.mutate(g.principal,await input('confirmCoordinatedPlan',{
          draftId:rest.json().draft.id,decision:'rejected',legs:null,reason:'honest-source-missing'},true))
        assert.equal(rejected.parentPlan.decision,'rejected');assert.deepEqual(rejected.reservations,[])
        assert.equal((await g.repository.entities(g.principal.principalId,account,'reservation')).length,2)
      }finally{await client.close();await server.close();await app.close()}
    }finally{await g.close()}
  })
  await check('SB-INTERNAL-01 the preview and the confirmation of a legacy source share one eligibility predicate',async()=>{
    const g=await makeCandidateFixture(`sb-legacy-overlay-${randomUUID()}`),account='account-a'
    try{
      await adoptSyntheticLegacySlices(g,account)
      const {instance}=await acceptSyntheticInstance(g,account,'buy',false)
      const legacy=await installSyntheticLegacySource(g,{accountId:account,instanceId:instance.instanceId,
        asOf:'2026-11-22T11:00:00Z',expiresAt:'2026-11-22T12:00:00Z',
        legs:[{id:'synthetic-legacy-sell',direction:'sell',quantity:'2',price:'6',amount:'12',
          sourceLegId:'synthetic-legacy-source-leg-1'}]})
      const request={expectedRoleVersion:0,runRefs:[],legacyPlanRefs:[{ref:legacy.ref,sha256:legacy.source.payloadHash}],
        reason:'synthetic-legacy-overlay-control'}
      const input=async(action:MutationV2['action'],payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(g.principal.principalId,account)
        return {schemaVersion:'fams.account-command.v2' as const,accountId:account,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true as const,confirmationSource:'agent_reported' as const,userEvidenceRef:null}:null}
      }
      const preview:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination))
      // The same source, read after the current planning evidence expired. The preview
      // may not claim that the plan is confirmable any more.
      g.setClock(new Date('2026-11-22T11:11:00Z'))
      const stale:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.notEqual(stale.coordination.status,'ready',JSON.stringify(stale.coordination))
      assert.ok(stale.coordination.blockers.includes('STALE_INPUT'),JSON.stringify(stale.coordination.blockers))
      // The reason is the current state of the account, not the qualification of the
      // source. The two reasons stay distinguishable.
      assert.equal(stale.coordination.blockers.includes('QUALIFICATION_REQUIRED'),false,JSON.stringify(stale.coordination.blockers))
      // The confirmation of the first preview is refused and writes no child record.
      await assert.rejects(g.service.mutate(g.principal,await input('confirmCoordinatedPlan',
        {draftId:preview.draft.id,decision:'accepted',legs:null,reason:'must-not-confirm-a-stale-plan'},true)))
      assert.equal((await g.repository.entities(g.principal.principalId,account,'reservation')).length,0)
      assert.equal((await g.repository.entities(g.principal.principalId,account,'coordinated-plan')).length,0)
      // A source that is not current any more is refused with its own reason.
      g.setClock(new Date('2026-11-22T11:00:30Z'))
      const qualification=g.sources.qualifications.get(`qualification-${account}`)!
      const overlay=`legacy_volatility_overlay:${legacy.source.ruleSha256}`
      g.sources.qualifications.set(qualification.id,{...qualification,
        allowedCapabilities:qualification.allowedCapabilities.filter(capability=>capability!==overlay)})
      const withdrawn:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.notEqual(withdrawn.coordination.status,'ready',JSON.stringify(withdrawn.coordination))
      assert.ok(withdrawn.coordination.blockers.includes('OVERLAY_QUALIFICATION_REQUIRED'),JSON.stringify(withdrawn.coordination.blockers))
    }finally{await g.close()}
  })
  await check('SB-INTERNAL-02 an accepted external fact is still recorded after the instance was retired',async()=>{
    const g=await makeCandidateFixture(`sb-retired-instance-${randomUUID()}`),account='account-a'
    try{
      await adoptSyntheticLegacySlices(g,account)
      const ruleRef='synthetic-retired-rule',ruleSha256=hash(ruleRef)
      g.sources.verifiedArtifacts.set(ruleRef,ruleSha256)
      const qualification=g.sources.qualifications.get(`qualification-${account}`)!
      g.sources.qualifications.set(qualification.id,{...qualification,
        allowedCapabilities:[...qualification.allowedCapabilities,`legacy_volatility_overlay:${ruleSha256}`]})
      const {run,instance}=await acceptSyntheticInstance(g,account,'buy',false)
      const sourceContext=await g.repository.read(g.principal.principalId,account)
      const legacyPayload=legacyManualPlanSchema.parse({sourcePlanId:'synthetic-retired-legacy-plan',accountId:account,
        instanceId:instance.instanceId,roleId:'synthetic-legacy-role',holdingId:'holding-1',
        sourceSnapshotHash:hash(sourceContext.snapshot),ruleRef,ruleSha256,asOf:'2026-11-22T11:00:00Z',
        expiresAt:'2026-11-22T12:00:00Z',coreDirective:'pending',
        legs:[{id:'synthetic-legacy-sell',instrumentId:'asset-1',holdingId:'holding-1',allocationSliceId:'slice-1',direction:'sell',
          quantity:'2',price:'6',fee:'0',amount:'12',sourceRef:'synthetic-retired-legacy',sourceLegId:'synthetic-legacy-sell',
          parentOrderId:null,lotRef:null}],sourceRef:'synthetic-retired-legacy',sourceSha256:hash('synthetic-retired-legacy')})
      const legacy={payload:legacyPayload,payloadHash:hash(legacyPayload),ownerRef:'synthetic-owner',allowedAccounts:[account],
        allowedInstances:[instance.instanceId],instrumentIds:['asset-1'],sourceSnapshotHash:hash(sourceContext.snapshot),roleVersion:0,
        ruleRef,ruleSha256,asOf:legacyPayload.asOf,expiresAt:legacyPayload.expiresAt,lots:new Map(),parentFills:new Map()}
      Object.assign(g.sources,{legacyManualPlans:new Map([['synthetic-retired-legacy',legacy]])})
      const input=async(action:MutationV2['action'],payload:unknown,confirmed=false,instanceId?:string)=>{
        const ctx=await g.repository.read(g.principal.principalId,account)
        const row=instanceId?listInstances(ctx,g.principal.principalId,account).find(i=>i.instanceId===instanceId):null
        return {schemaVersion:'fams.account-command.v2' as const,accountId:account,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          ...(instanceId?{instanceId,expectedInstancePolicyVersion:row?.policyVersion??0}:{}),
          confirmation:confirmed?{confirmed:true as const,confirmationSource:'agent_reported' as const,userEvidenceRef:null}:null}
      }
      const request={expectedRoleVersion:0,runRefs:[{instanceId:instance.instanceId,runId:run.id}],
        legacyPlanRefs:[{ref:'synthetic-retired-legacy',sha256:legacy.payloadHash}],reason:'synthetic-retired-instance-plan'}
      const preview:any=await g.service.mutate(g.principal,await input('previewCoordinatedPlan',request))
      assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination))
      const accepted:any=await g.service.mutate(g.principal,await input('confirmCoordinatedPlan',
        {draftId:preview.draft.id,decision:'accepted',legs:null,reason:'synthetic-accept'},true))
      const children=accepted.reservations as any[]
      assert.equal(children.length,2)
      const coreChild=children.find(child=>child.runId===run.id)!
      // The instance owner retires the instance. No platform command retires an
      // instance, so the owner writes the account context itself.
      const retired=structuredClone(await g.repository.read(g.principal.principalId,account))
      retired.instances![instance.instanceId]={...retired.instances![instance.instanceId],retired:true}
      retired.revision=retired.revision+1
      await g.client.$executeRawUnsafe('UPDATE PlatformAccountContext SET revision=?,dataJson=? WHERE principalId=? AND accountId=?',
        retired.revision,JSON.stringify(retired),g.principal.principalId,account)
      // A retired instance grants no new plan. A new run is refused for it.
      await assert.rejects(g.service.mutate(g.principal,await input('startRun',{strategyKey:instance.strategyKey},false,instance.instanceId)),
        /INSTANCE_POLICY_VERSION_CONFLICT|INSTANCE_NOT_FOUND/)
      // The fact that already happened is still recorded against its own reservation.
      g.setClock(new Date('2026-11-22T11:00:06Z'))
      const fact={reservationId:coreChild.id,legId:coreChild.legs[0].id,brokerExecutionId:'synthetic-retired-fill',
        eventType:'fill',instrumentId:'asset-1',direction:'buy',quantity:'2',grossAmount:'12',feeAmount:'0',
        occurredAt:'2026-11-22T11:00:05Z',evidenceRef:'synthetic-retired-fill',relatedFillId:null,
        positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      const executionPreview:any=await g.service.mutate(g.principal,await input('previewExecution',fact,false,instance.instanceId))
      const applied:any=await g.service.mutate(g.principal,await input('confirmExecution',{draftId:executionPreview.draft.id},true,instance.instanceId))
      assert.equal(applied.status,'succeeded',JSON.stringify(applied))
      const after=await g.repository.read(g.principal.principalId,account)
      assert.equal(after.snapshot!.holdings[0].quantity,'12')
      assert.equal((await g.repository.entities(g.principal.principalId,account,'execution-fact')).length,1)
      const recorded=await g.repository.entity<any>(g.principal.principalId,account,'execution-fact',hash(['synthetic-retired-fill','fill']))
      assert.ok(recorded,JSON.stringify(await g.repository.entities(g.principal.principalId,account,'execution-fact')))
      // The wrong instance is still refused.
      await assert.rejects(g.service.mutate(g.principal,await input('previewExecution',{...fact,brokerExecutionId:'synthetic-wrong-instance'},
        false,'another-instance')),/INSTANCE_NOT_FOUND|INSTANCE_POLICY_VERSION_CONFLICT/)
    }finally{await g.close()}
  })
  await check('SB-INTERNAL-03 the strategy filter accepts the canonical budget keys and refuses every other value',async()=>{
    const g=await makeCandidateFixture(`sb-strategy-filter-${randomUUID()}`),account='account-b'
    const app=Fastify(),server=createTwoStrategyMcpServer(g.principal,g.service),client=new Client({name:'sb-strategy-filter',version:'1'})
    try{
      await registerPlatformWorkflow(app,g.service,new Map([['synthetic-strategy-token',g.principal]]))
      const query='accountId=account-b&currency=CNY&start=2026-11-22&end=2026-11-22'
      const rest=await app.inject({method:'GET',url:`/api/v1/platform-workflow/v2/performance?${query}&strategyKey=not-a-strategy`,
        headers:{authorization:'Bearer synthetic-strategy-token'}})
      assert.equal(rest.json().code,'PLATFORM_REQUEST_INVALID',rest.body)
      const pair=InMemoryTransport.createLinkedPair();await server.connect(pair[0]);await client.connect(pair[1])
      const mcp=await client.callTool({name:'platform_v2_performance',arguments:{accountId:account,currency:'CNY',
        start:'2026-11-22',end:'2026-11-22',strategyKey:'not-a-strategy'}})
      assert.equal(mcp.isError,true,JSON.stringify(mcp))
      assert.equal((mcp.structuredContent as any).code,'PLATFORM_REQUEST_INVALID',JSON.stringify(mcp))
      // A canonical budget key is accepted and the request continues past the filter.
      const accepted=await app.inject({method:'GET',url:`/api/v1/platform-workflow/v2/performance?${query}&strategyKey=industry_etf_rotation_cn`,
        headers:{authorization:'Bearer synthetic-strategy-token'}})
      assert.notEqual(accepted.json().code,'PLATFORM_REQUEST_INVALID',accepted.body)
      const alias=await app.inject({method:'GET',url:`/api/v1/platform-workflow/v2/performance?${query}&strategyKey=dividend_low_vol`,
        headers:{authorization:'Bearer synthetic-strategy-token'}})
      assert.notEqual(alias.json().code,'PLATFORM_REQUEST_INVALID',alias.body)
    }finally{await client.close();await server.close();await app.close();await g.close()}
  })
  await check('SB-INTERNAL-04 the role history source identity covers only the fills of its own interval',async()=>{
    const g=await makeCandidateFixture(`sb-role-source-identity-${randomUUID()}`)
    try{
      await adoptSyntheticLegacySlices(g,'account-a')
      const {command}=await acceptSyntheticInstance(g,accountId)
      const base=await g.repository.read(g.principal.principalId,accountId)
      const roleSet={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:base.snapshot!.snapshotId,
        expectedRoleVersion:0,reason:'synthetic-role-source-identity',sourceRef:'synthetic-role-source-identity',
        sourceSha256:hash('synthetic-role-source-identity'),
        rows:[{roleId:'core',holdingId:'holding-1',expectedHoldingVersion:base.snapshot!.holdings[0].version,quantity:'6',role:'core',
          budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null},
          {roleId:'swing',holdingId:'holding-1',expectedHoldingVersion:base.snapshot!.holdings[0].version,quantity:'4',role:'swing',
            budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null}]}
      const draft=await command('previewRoles',roleSet)
      await command('confirmRoles',{draftId:draft.draft.id},true)
      const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
      reservation.legs[0].holdingId='holding-1';reservation.legs[0].allocationSliceId='slice-1'
      reservation.legSources=[{legId:reservation.legs[0].id,roleId:'swing',sourceLegId:'synthetic-swing-leg',
        sourceRef:'synthetic-role-source-identity',sourceSha256:hash('synthetic-role-source-identity'),
        ruleSha256:hash('synthetic-rule'),parentOrderId:null,lotRef:null}]
      await g.repository.db.$transaction(tx=>g.repository.put(tx,g.principal.principalId,accountId,'reservation',reservation.id,reservation))
      g.setClock(new Date('2026-11-22T11:00:04Z'))
      // One confirmed snapshot carries two fills of the same leg at two different
      // instants. Every effective interval of the role history is its own version.
      const beforeSnapshot=await g.repository.read(g.principal.principalId,accountId)
      const snapshot=structuredClone(beforeSnapshot.snapshot!)
      snapshot.snapshotId='role-source-identity';snapshot.sourceSetSha256=hash('role-source-identity')
      snapshot.asOf='2026-11-22T11:00:03Z'
      snapshot.holdings[0].quantity='13';snapshot.holdings[0].frozenQuantity='3';snapshot.cash.availableAmount='82'
      const coverage=(eventId:string,orderId:string,quantity:string,gross:string,at:string,evidenceRef:string)=>({
        reservationId:reservation.id,legId:reservation.legs[0].id,instanceId:reservation.instanceId,
        brokerOrderId:orderId,eventId,coverageKind:'included_fill' as const,coveredGross:gross,coveredFee:'0',
        coveredQuantity:quantity,occurredAt:at,evidenceRef})
      const payload={snapshot,reconciliation:{rows:[
        coverage('synthetic-role-fill-1','synthetic-role-order-1','2','12','2026-11-22T11:00:01Z','synthetic-role-source-fill-1'),
        coverage('synthetic-role-fill-2','synthetic-role-order-2','1','6','2026-11-22T11:00:02Z','synthetic-role-source-fill-2')]}}
      const facts=await command('previewFacts',payload)
      await command('confirmFacts',{draftId:facts.draft.id},true)
      const histories=await g.repository.entities<any>(g.principal.principalId,accountId,'role-allocation-history')
      assert.ok(histories.length>=3,JSON.stringify(histories.map(row=>row.version)))
      const shas=histories.map(row=>row.input.sourceSha256)
      assert.equal(new Set(shas).size,shas.length,`every role history version needs its own source identity: ${JSON.stringify(shas)}`)
      const ctx=await g.repository.read(g.principal.principalId,accountId)
      // The source identity of the last version is the evidence set of that interval
      // only: the first fill and the second fill, nothing before and nothing after.
      const last=histories.find(row=>row.version===3)!
      const first=histories.find(row=>row.version===1)!
      const expected=hash({snapshot:ctx.snapshot!.sourceSetSha256,previous:first.contentHash,
        fills:[{reservationId:reservation.id,legId:reservation.legs[0].id,quantity:'2',
          occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-role-source-fill-1'},
          {reservationId:reservation.id,legId:reservation.legs[0].id,quantity:'1',
          occurredAt:'2026-11-22T11:00:02Z',evidenceRef:'synthetic-role-source-fill-2'}]})
      assert.equal(last.input.sourceSha256,expected,'the source identity of a role history version covers exactly its own fills')
      const earlier=histories.find(row=>row.version===2)!
      const earlierExpected=hash({snapshot:ctx.snapshot!.sourceSetSha256,previous:first.contentHash,
        fills:[{reservationId:reservation.id,legId:reservation.legs[0].id,quantity:'2',
          occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-role-source-fill-1'}]})
      assert.equal(earlier.input.sourceSha256,earlierExpected,'the source identity of the earlier interval never covers a later fill')
      assert.deepEqual(ctx.roleAllocationSet!.input.rows.map(row=>[row.roleId,row.quantity]),[['core','6'],['swing','7']])
    }finally{await g.close()}
  })
  await check('SB-INTERNAL-05 a fully sold role leaves no current row, keeps its history and is re-attributed after the confirmed fact',async()=>{
    const sold=await makeCandidateFixture(`sb-role-reattribution-${randomUUID()}`)
    try{
      const {command}=await acceptSyntheticInstance(sold,accountId,'sell')
      const before=await sold.repository.read(sold.principal.principalId,accountId)
      const roleSet={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:before.snapshot!.snapshotId,
        expectedRoleVersion:0,reason:'synthetic-full-role-sale',sourceRef:'synthetic-full-role-sale',
        sourceSha256:hash('synthetic-full-role-sale'),
        rows:[{roleId:'closing-swing',holdingId:'holding-1',expectedHoldingVersion:before.snapshot!.holdings[0].version,
          quantity:'10',role:'swing',budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',
          managedSliceId:'slice-1',policyRef:null,policySha256:null}]}
      const preview=await command('previewRoles',roleSet)
      await command('confirmRoles',{draftId:preview.draft.id},true)
      const reservation=(await sold.repository.entities<any>(sold.principal.principalId,accountId,'reservation'))[0]
      reservation.legSources=[{legId:reservation.legs[0].id,roleId:'closing-swing',sourceLegId:'synthetic-full-sell-leg',
        sourceRef:'synthetic-full-role-sale',sourceSha256:hash('synthetic-full-role-sale'),
        ruleSha256:hash('synthetic-rule'),parentOrderId:null,lotRef:null}]
      await sold.repository.db.$transaction(tx=>sold.repository.put(tx,sold.principal.principalId,accountId,'reservation',reservation.id,reservation))
      sold.setClock(new Date('2026-11-22T11:00:04Z'))
      const commit=async(payload:unknown)=>{
        const draft=await command('previewExecution',payload,false,true)
        return command('confirmExecution',{draftId:draft.draft.id},true,true)
      }
      await commit({reservationId:reservation.id,legId:reservation.legs[0].id,brokerExecutionId:'full-role-sale',eventType:'fill',
        instrumentId:'asset-1',direction:'sell',quantity:'10',grossAmount:'60',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',
        evidenceRef:'synthetic-full-role-sale-fill',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false})
      await commit({reservationId:reservation.id,legId:reservation.legs[0].id,brokerExecutionId:'full-role-settlement',eventType:'settled',
        instrumentId:'asset-1',direction:'sell',quantity:'10',grossAmount:'60',feeAmount:'0',occurredAt:'2026-11-22T11:00:02Z',
        evidenceRef:'synthetic-full-role-settlement',relatedFillId:'full-role-sale',positionEffectPolicy:'apply',snapshotIncludesExecution:false})
      const closed=await sold.repository.read(sold.principal.principalId,accountId)
      assert.equal(closed.snapshot!.holdings[0].quantity,'0')
      // The live row is gone and the history keeps it. No placeholder role is created.
      assert.deepEqual(closed.roleAllocationSet!.input.rows,[])
      const histories=await sold.repository.entities<any>(sold.principal.principalId,accountId,'role-allocation-history')
      assert.equal(histories.find(row=>row.version===1).input.rows[0].quantity,'10')
      // Zero is not a sellable quantity and it grants no management eligibility.
      await assert.rejects(command('previewRoles',{...roleSet,expectedRoleVersion:closed.roleVersion,
        rows:[{...roleSet.rows[0],roleId:'reopened-swing',quantity:'1',managementState:'transition',managedSliceId:null,
          expectedHoldingVersion:closed.snapshot!.holdings[0].version}]}),/ROLE_QUANTITY_EXCEEDED/)
      // The external buy that really happened creates a verifiable current holding.
      sold.setClock(new Date('2026-11-22T11:00:06Z'))
      const snapshot=structuredClone(closed.snapshot!)
      snapshot.snapshotId='synthetic-reattribution';snapshot.sourceSetSha256=hash('synthetic-reattribution')
      snapshot.asOf='2026-11-22T11:00:05Z';snapshot.holdings[0].quantity='4';snapshot.holdings[0].sellableQuantity='4'
      snapshot.holdings[0].frozenQuantity='0'
      const facts=await command('previewFacts',snapshot)
      await command('confirmFacts',{draftId:facts.draft.id},true)
      const after=await sold.repository.read(sold.principal.principalId,accountId)
      assert.equal(after.snapshot!.holdings[0].quantity,'4')
      // Now the user adds a new role for the current real quantity. The closed role id
      // is not reused and its history is not rewritten.
      const reopened={schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:after.snapshot!.snapshotId,
        expectedRoleVersion:after.roleVersion,reason:'synthetic re-attribution after the confirmed buy',
        sourceRef:'synthetic-reattribution-role',sourceSha256:hash('synthetic-reattribution-role'),
        rows:[{roleId:'reopened-swing',holdingId:'holding-1',expectedHoldingVersion:after.snapshot!.holdings[0].version,
          quantity:'4',role:'swing',budgetStrategyKey:'industry_etf_rotation_cn',managementState:'transition',
          managedSliceId:null,policyRef:null,policySha256:null}]}
      const reopenedPreview=await command('previewRoles',reopened)
      await command('confirmRoles',{draftId:reopenedPreview.draft.id},true)
      const final=await sold.repository.read(sold.principal.principalId,accountId)
      assert.deepEqual(final.roleAllocationSet!.input.rows.map(row=>[row.roleId,row.quantity]),[['reopened-swing','4']])
      const finalHistory=await sold.repository.entities<any>(sold.principal.principalId,accountId,'role-allocation-history')
      assert.equal(finalHistory.find(row=>row.version===1).input.rows[0].roleId,'closing-swing')
    }finally{await sold.close()}
  })
  await check('F2 covered partial fills support upfront or split fees within the confirmed remaining fee budget',async()=>{
    for(const fees of [['2','0'],['0.5','1.5']]){
    const g=await makeCandidateFixture(`sb-partial-upfront-fee-${randomUUID()}`)
    try{
      const base=await g.repository.read(g.principal.principalId,accountId)
      const original=g.sources.evidence.get(`${g.principal.principalId}:${accountId}:${base.policy!.releaseId}`)!
      original.engineOutput.legs[0].fee='2';original.executionTerms[0].feeAmount='2'
      const {instance,command}=await acceptSyntheticInstance(g,accountId)
      const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
      const snapshot=structuredClone((await g.repository.read(g.principal.principalId,accountId)).snapshot!)
      snapshot.snapshotId='upfront-fee-snapshot';snapshot.sourceSetSha256=hash('upfront-fee-snapshot')
      snapshot.cash.availableAmount='38';snapshot.cash.frozenAmount='62'
      snapshot.pendingOrders=[{orderId:'upfront-fee-order',holdingId:'holding-1',direction:'buy',quantity:'10',amount:'62',status:'submitted'}]
      const row={reservationId:reservation.id,legId:'leg-1',instanceId:instance.instanceId,brokerOrderId:'upfront-fee-order',eventId:'upfront-fee-open',
        coverageKind:'open_order',coveredGross:'60',coveredFee:'2',coveredQuantity:'10',occurredAt:snapshot.asOf,evidenceRef:'synthetic-upfront-fee'}
      const commit=async(preview:string,done:string,payload:unknown,isInstance=false)=>{
        const draft=await command(preview,payload,false,isInstance);return command(done,{draftId:draft.draft.id},true,isInstance)
      }
      await commit('previewFacts','confirmFacts',{snapshot,reconciliation:{rows:[row]}})
      g.setClock(new Date('2026-11-22T11:00:04Z'))
      for(const [index,value]of [{quantity:'2',grossAmount:'12',feeAmount:fees[0]},{quantity:'8',grossAmount:'48',feeAmount:fees[1]}].entries()){
        await commit('previewExecution','confirmExecution',{reservationId:reservation.id,legId:'leg-1',brokerExecutionId:`upfront-fill-${index}`,
          eventType:'fill',instrumentId:'asset-1',direction:'buy',...value,occurredAt:`2026-11-22T11:00:0${index+1}Z`,
          evidenceRef:`synthetic-upfront-${index}`,relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false},true)
        const read=await g.repository.read(g.principal.principalId,accountId)
        assert.equal(read.snapshot!.cash.availableAmount,'38')
        assert.equal(read.snapshot!.cash.frozenAmount,index===0?(fees[0]==='2'?'48':'49.5'):'0')
      }
      const state:any=await g.service.getContextV2(g.principal,accountId,instance.instanceId)
      assert.equal(state.sharedCash.usableAmount,'38');assert.equal(state.sharedCash.reservedAmount,'0')
      assert.equal(state.context.snapshot.holdings[0].quantity,'20');assert.equal(state.pendingFrozenReleases.length,0)
    }finally{await g.close()}
    }
  })
  for(const sameTime of [false,true])await check(`F5 out-of-order included fills preserve effective allocation intervals (${sameTime?'same timestamp':'distinct timestamps'})`,async()=>{
    const timelines:unknown[]=[]
    for(const mode of ['apply','included']){
      const g=await makeCandidateFixture(`sb-interval-equivalence-${mode}-${randomUUID()}`)
      try{
        const {instance,command}=await acceptSyntheticInstance(g,accountId)
        const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
        g.setClock(new Date('2026-11-22T11:00:04Z'))
        const fills=[{quantity:'2',gross:'12',at:'2026-11-22T11:00:01Z'},{quantity:'3',gross:'18',at:sameTime?'2026-11-22T11:00:01Z':'2026-11-22T11:00:02Z'}]
        if(mode==='apply')for(const [index,fill]of fills.entries()){
          const fact={reservationId:reservation.id,legId:'leg-1',brokerExecutionId:`interval-fill-${index}`,eventType:'fill',instrumentId:'asset-1',
            direction:'buy',quantity:fill.quantity,grossAmount:fill.gross,feeAmount:'0',occurredAt:fill.at,evidenceRef:`synthetic-interval-${index}`,
            relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
          const draft=await command('previewExecution',fact,false,true)
          await command('confirmExecution',{draftId:draft.draft.id},true,true)
        }
        else{
          const snapshot=structuredClone((await g.repository.read(g.principal.principalId,accountId)).snapshot!)
          snapshot.snapshotId='interval-batch';snapshot.sourceSetSha256=hash('interval-batch');snapshot.asOf='2026-11-22T11:00:03Z'
          snapshot.holdings[0].quantity='15';snapshot.holdings[0].frozenQuantity='5';snapshot.cash.availableAmount='70'
          const rows=fills.map((fill,index)=>({reservationId:reservation.id,legId:'leg-1',instanceId:instance.instanceId,
            brokerOrderId:'interval-order',eventId:`interval-fill-${index}`,coverageKind:'included_fill',coveredGross:fill.gross,
            coveredFee:'0',coveredQuantity:fill.quantity,occurredAt:fill.at,evidenceRef:`synthetic-interval-${index}`})).reverse()
          const draft=await command('previewFacts',{snapshot,reconciliation:{rows}})
          await command('confirmFacts',{draftId:draft.draft.id},true)
        }
        const ctx=await g.repository.read(g.principal.principalId,accountId)
        const closed=await g.repository.entities<any>(g.principal.principalId,accountId,'managed-slice-interval')
        const rawIntervals=[...closed.map(row=>({from:row.intervalFrom,to:row.effectiveTo,quantity:row.allocatedQuantity})),
          ...ctx.managedSlices!.map(row=>({from:row.intervalFrom??row.managedEffectiveFrom,to:null,quantity:row.allocatedQuantity}))]
          .sort((a,b)=>a.from.localeCompare(b.from))
        const zeroLength=rawIntervals.filter(row=>row.to!==null&&Date.parse(row.from)===Date.parse(row.to))
        assert.equal(zeroLength.length,sameTime&&mode==='apply'?1:0)
        const intervals=rawIntervals.filter(row=>row.to===null||Date.parse(row.from)<Date.parse(row.to))
        timelines.push(intervals)
        assert.deepEqual(intervals,sameTime?[
          {from:'2026-11-22T11:00:00.000Z',to:'2026-11-22T11:00:01Z',quantity:'10'},
          {from:'2026-11-22T11:00:01Z',to:null,quantity:'15'}
        ]:[{from:'2026-11-22T11:00:00.000Z',to:'2026-11-22T11:00:01Z',quantity:'10'},
          {from:'2026-11-22T11:00:01Z',to:'2026-11-22T11:00:02Z',quantity:'12'},
          {from:'2026-11-22T11:00:02Z',to:null,quantity:'15'}])
      }finally{await g.close()}
    }
    assert.deepEqual(timelines[0],timelines[1])
  })
  await check('F4 V2 position limits use all holdings plus available frozen and in-transit cash, with missing valuation blocked',async()=>{
    const g=await makeCandidateFixture(`sb-risk-denominator-${randomUUID()}`)
    try{
      const {instance}=await acceptSyntheticInstance(g,accountId)
      const ctx=structuredClone(await g.repository.read(g.principal.principalId,accountId))
      ctx.snapshot!.cash.availableAmount='30';ctx.snapshot!.cash.frozenAmount='50';ctx.snapshot!.cash.inTransitAmount='20'
      const policy=structuredClone(instance.policy)
      policy.constraints.instrumentCaps[0].maxWeightPercent=80
      const {policyHash:_hash,activatedAt:_at,humanReceiptRef:_receipt,...core}=policy
      policy.policyHash=hash(core)
      const view=instanceView(ctx,{...instance,policy})
      const original=g.sources.evidence.get(planningEvidenceKey(instanceView(await g.repository.read(g.principal.principalId,accountId),instance)))!
      const evidence=structuredClone(original)
      evidence.policyHash=policy.policyHash;evidence.snapshotHash=hash(ctx.snapshot);evidence.engineOutput.inputHash=evidence.snapshotHash
      evidence.instanceScope={instanceId:instance.instanceId,basketId:instance.basketId,policyHash:policy.policyHash,
        snapshotHash:evidence.snapshotHash,assignmentHash:hash(view.assignment),basketTotal:'160'}
      const sources={...g.sources,evidence:new Map(g.sources.evidence).set(planningEvidenceKey(view),evidence)}
      const risk=projectAccountRisk(ctx,new Date('2026-11-22T11:00:00Z'))
      assert.equal(risk.totalAssetsCny,'160')
      assert.ok(!evaluatePlanning(view,sources,new Date('2026-11-22T11:00:00Z'),risk).blockers.includes('INSTRUMENT_POSITION_LIMIT'))
      const oldDenominator={...risk,totalAssetsCny:'90',knownAssetsCny:'90'}
      assert.ok(evaluatePlanning(view,sources,new Date('2026-11-22T11:00:00Z'),oldDenominator).blockers.includes('INSTRUMENT_POSITION_LIMIT'))
      const missing=structuredClone(ctx);missing.valuation=null
      const blocked=evaluatePlanning(view,sources,new Date('2026-11-22T11:00:00Z'),projectAccountRisk(missing,new Date('2026-11-22T11:00:00Z')))
      assert.ok(blocked.blockers.includes('ACCOUNT_HOLDING_VALUE_UNKNOWN'))
    }finally{await g.close()}
  })
  await check('F2 covered orders cannot exceed frozen cash; price improvement and cancellation retain cash until explicit release reconciliation',async()=>{
    for(const mode of ['improved_fill','cancel']){
      const g=await makeCandidateFixture(`sb-frozen-release-${mode}-${randomUUID()}`)
      try{
        const {instance,command}=await acceptSyntheticInstance(g,accountId)
        const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
        const before=await g.repository.read(g.principal.principalId,accountId),snapshot=structuredClone(before.snapshot!)
        snapshot.snapshotId='frozen-observed';snapshot.sourceSetSha256=hash('frozen-observed')
        snapshot.cash.availableAmount='40';snapshot.cash.frozenAmount='60'
        snapshot.pendingOrders=[{orderId:'frozen-order',holdingId:'holding-1',direction:'buy',quantity:'10',amount:'60',status:'submitted'}]
        const open={reservationId:reservation.id,legId:'leg-1',instanceId:instance.instanceId,brokerOrderId:'frozen-order',eventId:'frozen-open',
          coverageKind:'open_order',coveredGross:'60',coveredFee:'0',coveredQuantity:'10',occurredAt:snapshot.asOf,evidenceRef:'synthetic-frozen-open'}
        const commit=async(preview:string,done:string,payload:unknown,isInstance=false)=>{
          const draft=await command(preview,payload,false,isInstance)
          const request={draftId:draft.draft.id}
          return command(done,request,true,isInstance)
        }
        const invalid=structuredClone(snapshot);invalid.cash.frozenAmount='59';invalid.cash.availableAmount='41'
        invalid.pendingOrders=['one','two'].map(order=>({orderId:order,holdingId:'holding-1',direction:'buy' as const,quantity:'5',amount:'30',status:'submitted' as const}))
        const split=['one','two'].map(order=>({...open,brokerOrderId:order,eventId:order,coveredGross:'30',coveredQuantity:'5'}))
        await assert.rejects(command('previewFacts',{snapshot:invalid,reconciliation:{rows:split}}),/CASH_FROZEN_COVERAGE_MISMATCH/)
        assert.deepEqual(await g.repository.read(g.principal.principalId,accountId),before)
        await commit('previewFacts','confirmFacts',{snapshot,reconciliation:{rows:[open]}})
        g.setClock(new Date('2026-11-22T11:00:04Z'))
        const fact={reservationId:reservation.id,legId:'leg-1',brokerExecutionId:'frozen-action',eventType:mode==='cancel'?'cancel':'fill',
          instrumentId:'asset-1',direction:'buy',quantity:mode==='cancel'?null:'10',grossAmount:mode==='cancel'?null:'54',feeAmount:'0',
          occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-frozen-action',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
        await commit('previewExecution','confirmExecution',fact,true)
        if(mode==='improved_fill')await commit('previewExecution','confirmExecution',{...fact,eventType:'settled',brokerExecutionId:'frozen-settled',
          occurredAt:'2026-11-22T11:00:02Z',evidenceRef:'synthetic-frozen-settled',relatedFillId:'frozen-action'},true)
        const held=await g.repository.read(g.principal.principalId,accountId),expected=mode==='cancel'?'60':'6'
        assert.equal(held.snapshot!.cash.availableAmount,'40');assert.equal(held.snapshot!.cash.frozenAmount,expected)
        assert.equal(held.snapshot!.pendingOrders.length,0);assert.equal(held.cashCoverage!.pendingReleases![0].amount,expected)
        const state:any=await g.service.getContextV2(g.principal,accountId,instance.instanceId)
        assert.equal(state.sharedCash.usableAmount,'40');assert.equal(state.sharedCash.reservedAmount,expected)
        assert.equal(state.pendingCoverageLegs.length,1);assert.equal(state.reservationMaintenance.externalObligationIds.includes(reservation.id),true)
        await assert.rejects(command('cancelRun',{runId:reservation.runId},true,true),/EXTERNAL_RECONCILIATION_REQUIRED/)
        const fresh=structuredClone(held.snapshot!);fresh.snapshotId='cash-release';fresh.sourceSetSha256=hash('cash-release')
        fresh.asOf='2026-11-22T11:00:03Z';fresh.cash.availableAmount=mode==='cancel'?'100':'46';fresh.cash.frozenAmount='0'
        await assert.rejects(command('previewFacts',{snapshot:fresh,reconciliation:{rows:[]}}),/FROZEN_RELEASE_RECONCILIATION_REQUIRED/)
        const release={...open,eventId:'explicit-release',coverageKind:'uncovered',coveredGross:'0',coveredFee:'0',coveredQuantity:'0',
          occurredAt:fresh.asOf,evidenceRef:'synthetic-cash-release-snapshot'}
        await commit('previewFacts','confirmFacts',{snapshot:fresh,reconciliation:{rows:[release]}})
        const final:any=await g.service.getContextV2(g.principal,accountId,instance.instanceId)
        assert.equal(final.sharedCash.reservedAmount,'0');assert.equal(final.sharedCash.usableAmount,fresh.cash.availableAmount)
        assert.equal(final.pendingFrozenReleases.length,0)
      }finally{await g.close()}
    }
  })
  await check('F1 confirmed fill and settlement watermark rejects an intermediate new-source snapshot without losing account facts',async()=>{
    const g=await makeCandidateFixture(`sb-watermark-${randomUUID()}`)
    try{
      const {command,instance,run}=await acceptSyntheticInstance(g,accountId,'sell')
      const original=structuredClone((await g.repository.read(g.principal.principalId,accountId)).snapshot!)
      const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
      g.setClock(new Date('2026-11-22T11:00:04Z'))
      const fill={reservationId:reservation.id,legId:'leg-1',brokerExecutionId:'watermark-fill',eventType:'fill',instrumentId:'asset-1',
        direction:'sell',quantity:'10',grossAmount:'60',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-watermark-fill',
        relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      const apply=async(fact:unknown)=>{const draft=await command('previewExecution',fact,false,true);return command('confirmExecution',{draftId:draft.draft.id},true,true)}
      await apply(fill)
      await apply({...fill,brokerExecutionId:'watermark-settled',eventType:'settled',occurredAt:'2026-11-22T11:00:02Z',
        evidenceRef:'synthetic-watermark-settled',relatedFillId:'watermark-fill'})
      const after=await g.repository.read(g.principal.principalId,accountId)
      assert.equal(after.snapshot!.holdings[0].quantity,'0');assert.equal(after.snapshot!.cash.availableAmount,'160')
      for(const at of ['2026-11-22T11:00:00.500Z','2026-11-22T11:00:01.500Z']){
        const stale={...original,snapshotId:'watermark-stale',sourceSetSha256:hash(at),asOf:at}
        await assert.rejects(command('previewFacts',stale),/SNAPSHOT_BEFORE_CONFIRMED_FACT/)
        assert.deepEqual(await g.repository.read(g.principal.principalId,accountId),after)
      }
      const fresh={...structuredClone(after.snapshot!),snapshotId:'watermark-fresh',sourceSetSha256:hash('watermark-fresh'),asOf:'2026-11-22T11:00:03Z'}
      const preview=await command('previewFacts',fresh)
      await command('confirmFacts',{draftId:preview.draft.id},true)
      const read=await g.repository.read(g.principal.principalId,accountId)
      assert.equal(read.snapshot!.holdings[0].quantity,'0');assert.equal(read.snapshot!.cash.availableAmount,'160')
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'execution-fact')).length,2)
      const historical:any=await g.service.getRunV2(g.principal,accountId,instance.instanceId,run.id)
      assert.equal(historical.snapshotId,original.snapshotId);assert.equal(historical.inputHash,hash(original))
      assert.equal(historical.dataAsOf,original.asOf);assert.equal(historical.currentInputContext.snapshotId,'watermark-fresh')
      assert.equal(historical.stale,true)
    }finally{await g.close()}
  })
  await check('F2 an included discounted fill retires unused internal budget without turning observed bank frozen cash into available cash',async()=>{
    const g=await makeCandidateFixture(`sb-included-discount-${randomUUID()}`)
    try{
      const {instance,command}=await acceptSyntheticInstance(g,accountId)
      const reservation=(await g.repository.entities<any>(g.principal.principalId,accountId,'reservation'))[0]
      const snapshot=structuredClone((await g.repository.read(g.principal.principalId,accountId)).snapshot!)
      snapshot.snapshotId='included-discount';snapshot.sourceSetSha256=hash('included-discount');snapshot.asOf='2026-11-22T11:00:01Z'
      snapshot.holdings[0].quantity='20';snapshot.holdings[0].frozenQuantity='10';snapshot.holdings[0].costAmount='114'
      snapshot.cash.availableAmount='40';snapshot.cash.frozenAmount='6'
      g.setClock(new Date('2026-11-22T11:00:02Z'))
      const row={reservationId:reservation.id,legId:'leg-1',instanceId:instance.instanceId,brokerOrderId:'included-discount-order',
        eventId:'included-discount-fill',coverageKind:'included_fill',coveredGross:'54',coveredFee:'0',coveredQuantity:'10',
        occurredAt:snapshot.asOf,evidenceRef:'synthetic-included-discount'}
      const draft=await command('previewFacts',{snapshot,reconciliation:{rows:[row]}})
      await command('confirmFacts',{draftId:draft.draft.id},true)
      const state:any=await g.service.getContextV2(g.principal,accountId,instance.instanceId)
      assert.equal(state.sharedCash.reservedAmount,'0');assert.equal(state.sharedCash.usableAmount,'40')
      assert.equal(state.context.snapshot.cash.frozenAmount,'6');assert.equal(state.context.snapshot.holdings[0].quantity,'20')
      assert.equal(state.context.snapshot.holdings[0].costAmount,'114')
    }finally{await g.close()}
  })
  await check('F3 valuation drafts bind current valuation identity; newer confirmation rejects an older draft and preserves retry',async()=>{
    const g=await makeCandidateFixture(`sb-valuation-cas-${randomUUID()}`)
    try{
      g.setClock(new Date('2026-11-22T11:00:10Z'))
      const ctx=await g.repository.read(g.principal.principalId,accountId),holding=ctx.snapshot!.holdings[0]
      const request=async(action:string,payload:unknown,confirmed=false)=>{
        const current=await g.repository.read(g.principal.principalId,accountId)
        return {schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:current.snapshotVersion,expectedSliceVersion:current.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const value=(at:string)=>({snapshotId:ctx.snapshot!.snapshotId,asOf:at,sourceRef:'synthetic-valuation-cas',sourceSha256:hash(at),rows:[{
        holdingId:holding.holdingId,expectedHoldingVersion:holding.version,assetId:holding.assetId,market:holding.market,currency:holding.currency,
        marketValue:'60',cnyValue:'60',fxSourceRef:null,observedAt:at,publishedAt:at,sourceSha256:hash(at)}]})
      const older=value('2026-11-22T11:00:05Z'),newer=value('2026-11-22T11:00:06Z')
      const a:any=await g.service.mutate(g.principal,await request('previewValuation',older))
      const b:any=await g.service.mutate(g.principal,await request('previewValuation',newer))
      const confirmNew=await request('confirmValuation',{draftId:b.draft.id},true)
      const accepted=await g.service.mutate(g.principal,confirmNew)
      const after=await g.repository.read(g.principal.principalId,accountId)
      await assert.rejects(g.service.mutate(g.principal,await request('confirmValuation',{draftId:a.draft.id},true)),/VERSION_CONFLICT/)
      assert.deepEqual(await g.service.mutate(g.principal,confirmNew),accepted)
      await assert.rejects(g.service.mutate(g.principal,await request('previewValuation',older)),/STALE_ACCOUNT_VALUATION/)
      assert.deepEqual(await g.repository.read(g.principal.principalId,accountId),after)
    }finally{await g.close()}
  })
  await check('F6 cancelled and timed-out extraction retain ownership until actual delayed work ends and close cannot finish early',async()=>{
    const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII=','base64'),sha=imageDigest(image)
    const input=captureSchema.parse({accountId,accountGroup:'tonghuashun',currency:'CNY',asOf:'2026-11-22T11:00:00Z',
      sourceRef:'synthetic-delayed.png',sourceSha256:sha,mimeType:'image/png',imageBase64:image.toString('base64'),extractorId:'delayed-owned-extractor',
      consent:{granted:true,imageSha256:sha,extractorId:'delayed-owned-extractor'}})
    for(const mode of ['cancel','timeout']){
      let finish:(value:unknown)=>void=()=>{},entered:()=>void=()=>{},bytes:Uint8Array|null=null,calls=0,closed=false
      const started=new Promise<void>(resolve=>{entered=resolve})
      const reader=new ScopedCaptureReader({id:input.extractorId,label:'合成延迟退出控制',kind:'synthetic_control',extract:async value=>{
        bytes=value.image;calls++;entered();return new Promise(resolve=>{finish=resolve})
      }},mode==='timeout'?5:1000)
      const controller=new AbortController(),pending=reader.read('synthetic-principal',input,'api',controller.signal)
      const refused=assert.rejects(pending,mode==='timeout'?/CAPTURE_TIMEOUT/:/CAPTURE_CANCELLED/)
      await started;if(mode==='cancel')controller.abort();await refused
      await assert.rejects(reader.read('synthetic-principal',input,'api'),/CAPTURE_BUSY/)
      assert.equal(calls,1);assert.equal(imageDigest(bytes!),sha)
      const closing=reader.close().then(()=>{closed=true})
      await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(closed,false)
      finish({accountGroup:'tonghuashun',currency:'CNY',factsRows:[{section:'cash',sheet:'图片',rowIndex:1,fields:{availableAmount:'1'}}]})
      await closing;assert.equal(closed,true);assert.ok([...bytes!].every(value=>value===0))
      await assert.rejects(reader.read('synthetic-principal',input,'api'),/CAPTURE_READER_CLOSED/)
    }
  })
  await check('SB-12 raw image preparation binds consent, source, principal and provider; HTTP/MCP parity remains read-only',async()=>{
    const g=await makeCandidateFixture(`sb-image-${randomUUID()}`)
    const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII=','base64')
    const imageSha=imageDigest(image)
    const extractorId='synthetic-capture-reader'
    const ctx=await g.repository.read(g.principal.principalId,accountId),h=ctx.snapshot!.holdings[0]
    const input={accountId,accountGroup:ctx.snapshot!.accountGroup,currency:ctx.snapshot!.currency,asOf:ctx.snapshot!.asOf,
      sourceRef:'synthetic-pixel.png',sourceSha256:imageSha,mimeType:'image/png',imageBase64:image.toString('base64'),extractorId,
      consent:{granted:true,imageSha256:imageSha,extractorId}}
    let calls=0,receivedImage:Uint8Array|null=null
    const extractor:CaptureExtractor={id:extractorId,label:'合成工程提取器，不是真实OCR',kind:'synthetic_control',extract:async value=>{
      calls++;receivedImage=value.image
      assert.equal(value.principalId,g.principal.principalId);assert.equal(value.accountId,accountId);assert.equal(imageDigest(value.image),imageSha)
      return {accountGroup:value.accountGroup,currency:value.currency,factsRows:[{section:'holdings',sheet:'图片',rowIndex:3,fields:{
        symbol:h.symbol,market:h.market,currency:h.currency,quantity:h.quantity,
      }},{section:'orders',sheet:'图片',rowIndex:4,fields:{orderId:'synthetic-pending-order',holdingId:h.holdingId,direction:'buy',status:'submitted',quantity:'1',amount:'6'}}],executionRows:[{rowIndex:7,fields:{brokerExecutionId:'synthetic-observed-order',eventType:'submitted',symbol:h.symbol,market:h.market,
        direction:'buy',quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:value.asOf,snapshotIncludesExecution:true,positionEffectPolicy:'record_only'}}]}
    }}
    try{
      await assert.rejects(g.service.prepareCapture(g.principal,input),/CAPTURE_NOT_CONFIGURED/)
      g.service.configureCaptureExtractor(extractor)
      assert.throws(()=>g.service.configureCaptureExtractor(extractor),/CAPTURE_EXTRACTOR_ALREADY_FIXED/)
      extractor.id='tampered-after-configuration'
      assert.equal(g.service.captureStatus().extractorId,extractorId)
      const before=hash(await g.repository.read(g.principal.principalId,accountId))
      const priorDraftCount=(await g.repository.entities(g.principal.principalId,accountId,'draft')).length
      const direct=await g.service.prepareCapture(g.principal,input)
      assert.equal(direct.readOnly,true);assert.equal(direct.planningQualificationGranted,false)
      assert.equal(direct.snapshotDraft!.holdings[0].quantity,h.quantity)
      assert.equal(direct.snapshotDraft!.pendingOrders[0].orderId,'synthetic-pending-order')
      assert.equal(direct.executionDrafts[0].initialValues.instrumentId,h.assetId)
      assert.equal(direct.executionDrafts[0].initialValues.eventType,'submitted')
      assert.ok(!('snapshotIncludesExecution' in direct.executionDrafts[0].initialValues))
      assert.ok(!('positionEffectPolicy' in direct.executionDrafts[0].initialValues))
      assert.ok((receivedImage as Uint8Array|null)?.every(byte=>byte===0))
      for(const bad of [
        {...input,consent:{...input.consent,granted:false}},
        {...input,sourceSha256:'0'.repeat(64)},
        {...input,consent:{...input.consent,imageSha256:'0'.repeat(64)}},
        {...input,extractorId:'other-provider'},
        {...input,mimeType:'image/jpeg'},
        {...input,imageBase64:'AAAA=AAA'},
        {...input,accountId:'foreign-account'},
      ]){
        const count=calls;await assert.rejects(g.service.prepareCapture(g.principal,bad));assert.equal(calls,count)
      }
      const oversized=Buffer.concat([image,Buffer.alloc(512*1024)])
      const oversizedHash=imageDigest(oversized),beforeOversize=calls
      await assert.rejects(g.service.prepareCapture(g.principal,{...input,imageBase64:oversized.toString('base64'),sourceSha256:oversizedHash,
        consent:{...input.consent,imageSha256:oversizedHash}},'mcp'),/CAPTURE_SIZE_LIMIT/)
      assert.equal(calls,beforeOversize)
      const readOnly={...g.principal,scopes:new Set(['platform:read'])}
      assert.equal((await g.service.prepareCapture(readOnly,input)).readOnly,true)
      const app=Fastify(),token='synthetic-capture-token'
      await registerPlatformWorkflow(app,g.service,new Map([[token,g.principal]]))
      const server=createTwoStrategyMcpServer(g.principal,g.service),client=new Client({name:'capture-parity',version:'1'})
      const [ct,st]=InMemoryTransport.createLinkedPair()
      try{
        const headers={authorization:`Bearer ${token}`,'content-type':'application/json'}
        const payload=JSON.stringify(input)+' '.repeat(1048576)
        const accepted=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/capture/prepare',headers,payload})
        assert.equal(accepted.statusCode,200,accepted.body);assert.deepEqual(accepted.json(),direct)
        const count=calls
        for(const url of ['/api/v1/platform-workflow/v2/actions','/mcp'])assert.notEqual((await app.inject({method:'POST',url,headers,payload})).statusCode,200)
        assert.equal(calls,count)
        await server.connect(st);await client.connect(ct)
        const viaMcp=await client.callTool({name:'platform_v2_prepare_capture',arguments:{input}})
        assert.deepEqual(viaMcp.structuredContent,direct)
      }finally{await client.close();await server.close();await app.close()}
      assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),before)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'execution-fact')).length,0)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'draft')).length,priorDraftCount)
      writeFileSync('/work/results/capture-readback.json',JSON.stringify({inputKind:'synthetic_control',imageSha256:imageSha,
        actualImageBytes:true,realOcr:false,provider:'injected_synthetic_control',httpMcpParity:true,confirmedStateUnchanged:true,
        noExecutionFactCreated:true,privateImagePersisted:false,transportLimitExpansionOnlyDedicatedCaptureRoute:true,executionEffectNeverAutoConfirmed:true},null,2))
    }finally{await g.close()}
  })
  await check('SB-13 capture cancellation, timeout, host-close, concurrent refusal and wrong-source output clear only owned work',async()=>{
    const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII=','base64'),sha=imageDigest(image)
    const input=captureSchema.parse({accountId:'account-b',accountGroup:'tonghuashun',currency:'CNY',asOf:'2026-11-22T11:00:00Z',
      sourceRef:'synthetic.png',sourceSha256:sha,mimeType:'image/png',imageBase64:image.toString('base64'),extractorId:'synthetic-blocking',
      consent:{granted:true,imageSha256:sha,extractorId:'synthetic-blocking'}})
    let started:()=>void=()=>{},aborts=0
    const entered=new Promise<void>(resolve=>{started=resolve})
    const reader=new ScopedCaptureReader({id:input.extractorId,label:'合成阻塞控制',kind:'synthetic_control',extract:async({signal})=>new Promise((_resolve,reject)=>{
      started();signal.addEventListener('abort',()=>{aborts++;reject(Error('ABORTED_SYNTHETIC'))},{once:true})
    })},500)
    const controller=new AbortController(),first=reader.read('synthetic-principal',input,'api',controller.signal)
    const cancellation=assert.rejects(first,/CAPTURE_CANCELLED/)
    await entered;await assert.rejects(reader.read('synthetic-principal',input,'api'),/CAPTURE_BUSY/)
    controller.abort();await cancellation;assert.equal(aborts,1);await reader.close()
    await assert.rejects(reader.read('synthetic-principal',input,'api'),/CAPTURE_READER_CLOSED/)
    const timeout=new ScopedCaptureReader({id:input.extractorId,label:'合成超时控制',kind:'synthetic_control',extract:async({signal})=>new Promise((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(Error('ABORTED_SYNTHETIC')),{once:true})
    })},5)
    try{await assert.rejects(timeout.read('synthetic-principal',input,'api'),/CAPTURE_TIMEOUT/)}finally{await timeout.close()}
    for(const output of [
      {accountGroup:'alipay',currency:'CNY',factsRows:[{section:'cash',sheet:'图片',rowIndex:1,fields:{availableAmount:'1'}}]},
      {accountGroup:'tonghuashun',currency:'CNY',executionRows:[{rowIndex:1,fields:{arbitrarySecret:'not-returned'}}]},
    ]){
      const bad=new ScopedCaptureReader({id:input.extractorId,label:'合成错误输出',kind:'synthetic_control',extract:async()=>output})
      try{await assert.rejects(bad.read('synthetic-principal',input,'api'))}finally{await bad.close()}
    }
    const privateError=new ScopedCaptureReader({id:input.extractorId,label:'合成异常脱敏',kind:'synthetic_control',extract:async()=>{throw Error('UPPERCASE_PRIVATE_CREDENTIAL')}})
    try{await assert.rejects(privateError.read('synthetic-principal',input,'api'),/^Error: CAPTURE_EXTRACTION_FAILED$/)}finally{await privateError.close()}
    let hostStarted:()=>void=()=>{}
    const hostEntered=new Promise<void>(resolve=>{hostStarted=resolve})
    const g=await makeCandidateFixture(`sb-capture-close-${randomUUID()}`)
    try{
      g.service.configureCaptureExtractor({id:input.extractorId,label:'合成关闭控制',kind:'synthetic_control',extract:async({signal})=>new Promise((_resolve,reject)=>{
        hostStarted();signal.addEventListener('abort',()=>reject(Error('ABORTED_SYNTHETIC')),{once:true})
      })})
      const pending=assert.rejects(g.service.prepareCapture(g.principal,input),/CAPTURE_CANCELLED/)
      await hostEntered;await g.service.close();await pending
    }finally{await g.close()}
  })
  await check('SB-PLATFORM-01 order sheets resolve after all holdings without cross-market guessing',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId),before=hash(ctx)
    const source={accountId,sourceKind:'excel' as const,sourceRef:'synthetic-sheet-order.xlsx',sourceSha256:hash('synthetic-sheet-order'),
      accountGroup:ctx.snapshot!.accountGroup,currency:ctx.snapshot!.currency,asOf:ctx.snapshot!.asOf,
      rows:[
        {section:'orders' as const,sheet:'orders',rowIndex:2,fields:{orderId:'order-new',symbol:'SYNTHETIC-NEW',direction:'sell',status:'submitted',quantity:'1',amount:'1'}},
        {section:'holdings' as const,sheet:'holdings',rowIndex:2,fields:{holdingId:'new-holding',assetId:'new-asset',symbol:'SYNTHETIC-NEW',market:'CN',currency:'CNY',quantity:'2',sellableQuantity:'2',frozenQuantity:'0',costAmount:'2'}},
      ]}
    const first=prepareFactsIntake(ctx,f.principal.principalId,source,f.service.clock())
    const reordered=prepareFactsIntake(ctx,f.principal.principalId,{...source,rows:[...source.rows].reverse()},f.service.clock())
    assert.deepEqual(first.snapshotDraft.holdings,reordered.snapshotDraft.holdings)
    assert.deepEqual(first.snapshotDraft.pendingOrders,reordered.snapshotDraft.pendingOrders)
    assert.equal(first.snapshotDraft.pendingOrders[0].holdingId,'new-holding')
    assert.ok(!first.issues.some(issue=>issue.field==='pendingOrders'))
    const ambiguous={...source,rows:[...source.rows,{...source.rows[1],rowIndex:3,fields:{...source.rows[1].fields,holdingId:'other-market',assetId:'other-market-asset',market:'HK'}}]}
    assert.throws(()=>prepareFactsIntake(ctx,f.principal.principalId,ambiguous,f.service.clock()),/AMBIGUOUS_HOLDING_IDENTITY/)
    const exact={...ambiguous,rows:ambiguous.rows.map((row,index)=>index===0?{...row,fields:{...row.fields,market:'HK'}}:row)}
    assert.equal(prepareFactsIntake(ctx,f.principal.principalId,exact,f.service.clock()).snapshotDraft.pendingOrders[0].holdingId,'other-market')
    const wrong={...source,rows:source.rows.map((row,index)=>index===0?{...row,fields:{...row.fields,holdingId:'new-holding',market:'HK'}}:row)}
    const refused=prepareFactsIntake(ctx,f.principal.principalId,wrong,f.service.clock())
    assert.ok(refused.issues.some(issue=>issue.field==='pendingOrders'&&issue.code==='EXPLICIT_FACT_REQUIRED'))
    assert.equal(refused.snapshotDraft.pendingOrders[0].holdingId,'')
    assert.equal(hash(ctx),before)
  })
  await check('SB-PLATFORM-02 local SDK rejects same-account wrong-instance responses on every scoped endpoint',async()=>{
    const {verifyNormalStdioControls}=await import('./verify-sb-normal-transport.js')
    const result=await verifyNormalStdioControls()
    for(const endpoint of ['context','history','history/synthetic-run','actions','account-history'])
      assert.ok(result.checks.includes('synthetic-stdio-reject-wrong-instance-'+endpoint))
  })
  await check('SB-PLATFORM-03 configured account coverage never turns missing holdings into free global capacity',async()=>{
    const g=await makeCandidateFixture(`sb-coverage-${randomUUID()}`)
    try{
      g.service.sources.knownAccounts=new Map([[g.principal.principalId,new Set(['account-a','account-b','missing-account'])]])
      const before=await g.repository.read(g.principal.principalId,accountId)
      const result=await g.service.getContextV2(g.principal,accountId) as any
      assert.equal(result.platformState.accountState,'coverage_unverified')
      assert.equal(result.platformState.policyConfigurationAvailable,true)
      assert.equal(result.strategyStates.length,5)
      for(const budget of result.transition.budgets){
        assert.equal(budget.globalHeadroomCny,null)
        assert.ok(budget.globalBlockers.includes('GLOBAL_ACCOUNT_COVERAGE_REQUIRED'))
      }
      assert.equal(hash(before),hash(await g.repository.read(g.principal.principalId,accountId)))
      const snapshot={...before.snapshot!,snapshotId:'coverage-snapshot',sourceSetSha256:hash('synthetic-coverage-snapshot'),confirmedInputReceiptRef:null}
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const state=await g.repository.read(g.principal.principalId,accountId)
        return g.service.mutate(g.principal,{schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:state.snapshotVersion,expectedSliceVersion:state.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
      }
      await assert.rejects(send('previewFacts',snapshot),/ACCOUNT_COVERAGE_REQUIRED/)
      const body={snapshot,reconciliation:{rows:[]},coverage:{holdingsComplete:false,ordersComplete:true,sourceRef:'synthetic-coverage'}}
      await assert.rejects(send('previewFacts',body),/ACCOUNT_COVERAGE_INCOMPLETE/)
      body.coverage.holdingsComplete=true
      const draft=await send('previewFacts',body) as any
      await send('confirmFacts',{draftId:draft.draft.id},true)
      const read=await g.service.getContextV2(g.principal,accountId) as any
      assert.equal(read.platformState.accountState,'recorded')
      assert.equal(read.context.factCoverage.holdingsComplete,true)
      assert.equal(read.context.factCoverage.sourceSetSha256,snapshot.sourceSetSha256)
      assert.ok(read.transition.budgets.every((row:any)=>row.globalHeadroomCny===null))
      assert.deepEqual(read.context.snapshot.holdings,before.snapshot!.holdings.map(row=>({...row,version:row.version+1})))
      assert.equal(read.context.snapshotVersion,before.snapshotVersion+1)
      const narrow={...g.principal,accountIds:new Set([accountId])}
      const limited=await g.service.getContextV2(narrow,accountId) as any
      assert.ok(limited.transition.budgets.every((row:any)=>row.globalHeadroomCny===null))
    }finally{await g.close()}
  })
  await check('SB-PLATFORM-07 unavailable configured source accounts without grants remain in read and locked acceptance budgets',async()=>{
    const g=await makeCandidateFixture(`sb-source-inventory-${randomUUID()}`,'10',hash('synthetic-fixed-registry'),true)
    try{
      const ready=await acceptSyntheticInstance(g,accountId,'buy',false)
      const positive=await g.service.getContextV2(g.principal,accountId,ready.instance.instanceId) as any
      assert.equal(positive.currentManualPlanningEligible,true)
      assert.equal(positive.strategyStates.find((row:any)=>row.strategyKey===ready.instance.strategyKey).instances[0].accountApplicability.status,'applicable')
      const pins=['expired-observation-account','unreadable-facts-account','missing-planning-account'].map(id=>({
        expectedPrincipalId:g.principal.principalId,expectedAccountIds:[id]}))
      g.service.sources.knownAccounts=configuredAccountInventory([g.principal],pins)
      assert.equal(g.service.sources.knownAccounts.get(g.principal.principalId)!.size,5)
      const before=await g.repository.read(g.principal.principalId,accountId)
      const read=await g.service.getContextV2(g.principal,accountId,ready.instance.instanceId) as any
      assert.ok(read.transition.budgets.every((row:any)=>row.globalHeadroomCny===null&&row.globalBlockers.includes('GLOBAL_ACCOUNT_COVERAGE_REQUIRED')))
      assert.equal(read.strategyStates.find((row:any)=>row.strategyKey===ready.instance.strategyKey).instances[0].accountApplicability.status,'not_ready')
      assert.ok(read.blockers.includes('GLOBAL_ACCOUNT_COVERAGE_REQUIRED'))
      await assert.rejects(ready.command('decidePlan',{runId:ready.run.id,decision:'accepted'},true,true),/GLOBAL_ACCOUNT_COVERAGE_REQUIRED/)
      assert.deepEqual(await g.repository.read(g.principal.principalId,accountId),before)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'reservation')).length,0)
    }finally{await g.close()}
  })
  await check('SB-PLATFORM-04 independent evidenced included fills record without an instance and never rebook economics',async()=>{
    const g=await makeCandidateFixture(`sb-independent-fact-${randomUUID()}`)
    try{
      const original=await g.repository.read(g.principal.principalId,accountId)
      const context={...original,policy:null,policyVersion:0,instances:{},assignment:null}
      await g.repository.db.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',JSON.stringify(context),g.principal.principalId,accountId)
      const fact={reservationId:null,legId:null,brokerExecutionId:'synthetic-independent-fill',eventType:'fill',instrumentId:original.snapshot!.holdings[0].assetId,
        direction:'buy',quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:original.snapshot!.asOf,
        evidenceRef:'synthetic-independent-fill-source',relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
      const metadata=g.sources.instruments.get(fact.instrumentId)!
      g.service.sources.normalMode=true
      g.service.sources.factSources=[{principalId:g.principal.principalId,accountId,target:null,
        effectiveFrom:new Date(g.service.clock().getTime()-86400000).toISOString(),validUntil:g.service.clock().getTime()+86400000,
        instruments:[metadata],executionRefs:[{ref:fact.evidenceRef,sha256:hash(fact)}],rolePolicyRefs:[]}]
      g.sources.qualifications.clear()
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const state=await g.repository.read(g.principal.principalId,accountId)
        return g.service.mutate(g.principal,{schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:state.snapshotVersion,expectedSliceVersion:state.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
      }
      await assert.rejects(send('previewExecution',{...fact,snapshotIncludesExecution:false,positionEffectPolicy:'apply'}),/INDEPENDENT_FACT_SCOPE_REQUIRED/)
      await assert.rejects(send('previewExecution',{...fact,grossAmount:'7'}),/EXECUTION_FACT_SOURCE_REQUIRED/)
      const pending=await send('previewExecution',fact) as any
      await assert.rejects(send('confirmExecution',{draftId:pending.draft.id}),/CONFIRMATION_REQUIRED/)
      const accepted=await send('confirmExecution',{draftId:pending.draft.id},true) as any
      assert.equal(accepted.instanceId,null)
      assert.equal(accepted.fact.sourceHash,hash(fact))
      const again=await send('previewExecution',fact) as any
      assert.equal((await send('confirmExecution',{draftId:again.draft.id},true)).reused,true)
      await assert.rejects(send('previewExecution',{...fact,brokerExecutionId:'synthetic-renamed-fill'}),/ECONOMIC_FACT_ALREADY_RECORDED/)
      const oldFact=await g.repository.entities(g.principal.principalId,accountId,'execution-fact')
      await g.repository.db.$executeRawUnsafe("DELETE FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='execution-source-row'",g.principal.principalId,accountId)
      const renamed={...fact,brokerExecutionId:'synthetic-old-row-with-new-broker-id'}
      g.service.sources.factSources![0].executionRefs=[{ref:fact.evidenceRef,sha256:hash(renamed)}]
      await assert.rejects(send('previewExecution',renamed),/ECONOMIC_FACT_ALREADY_RECORDED/)
      assert.deepEqual(await g.repository.entities(g.principal.principalId,accountId,'execution-fact'),oldFact)
      const replayOld=await send('previewExecution',fact) as any
      assert.equal((await send('confirmExecution',{draftId:replayOld.draft.id},true)).reused,true)
      const read=await g.service.getContextV2(g.principal,accountId) as any
      assert.equal(read.executionFacts.length,1)
      assert.equal(read.executionFacts[0].sourceHash,hash(fact))
      assert.equal(hash(read.context.snapshot),hash(original.snapshot))
      assert.equal(read.context.snapshotVersion,original.snapshotVersion)
      assert.equal((await g.repository.entities(g.principal.principalId,accountId,'reservation')).length,0)
    }finally{await g.close()}
  })
  await check('SB-PLATFORM-06 fixed material preparation requires independent purpose and never invents units costs or legacy identities',async()=>{
    const f=await makeCandidateFixture('material-intake-projection')
    try{
      const now=new Date('2026-11-22T11:00:00Z'),basis={ref:'synthetic-material',sourceSha256:hash('synthetic-material'),sourceKind:'account_capture' as const,
        factAt:now.toISOString(),recordedAt:null,extractedAt:null}
      const fact=(value:string|null)=>({value,reason:value===null?'NOT_RECORDED' as const:null,basis})
      const row={sourceRowRef:'synthetic-row-1',displayName:'synthetic-security',symbol:'601318',marketLabel:'上海A股',
        priceSemantics:'display_price_only' as const,marketValue:fact('60'),costAmount:fact(null),total:fact('10'),sellable:fact('10'),frozen:fact('0'),
        unitCost:fact(null),lastPrice:fact('6'),displayFacts:{}}
      const observation:AccountObservation={principalId:f.principal.principalId,accountId:'account-a',accountGroup:'tonghuashun',currency:'CNY',
        sourceSetSha256:hash('synthetic-material-set'),basis,holdings:[],cash:{available:fact('100'),balance:fact('100'),withdrawable:fact('100'),frozen:fact(null)},
        attachment:{schemaVersion:'fams.sb-account-attachment.v1',factAtBasis:basis,rows:[row],summary:{},userAvailability:null,pnlConflict:null,
          userDeclaredFee:{rate:fact(null),rateUnit:'fraction_of_amount',chargeBasis:null,minimumFee:null,taxesAndOtherFeesIncluded:null,executionQualified:false,sourceLimits:[]}},
        obligations:{userStatement:null,historicalOrders:null,reconciliation:'unverified'},policies:[],historicalFeeCoverage:null,currentFee:fact(null),blockers:[]}
      const sources={observations:new Map(),blocked:new Map(),planning:{...emptyPlanningSources(),normalMode:true,
        factSources:[{principalId:f.principal.principalId,accountId:'account-a',target:null,effectiveFrom:'2026-11-22T10:00:00Z',
          validUntil:now.getTime()+3600000,instruments:[],executionRefs:[],rolePolicyRefs:[]}]}}
      const runtime={application:f.service,sources},before=await f.repository.read(f.principal.principalId,'account-a')
      const draft=projectMaterialIntake(runtime,f.principal,observation,now)!
      assert.ok(draft);assert.equal(draft.rows[0].fields.market,'SSE');assert.equal(draft.rows[0].fields.quantity,'10')
      sources.observations.set(JSON.stringify([f.principal.principalId,'account-a']),{value:observation,validUntil:now.getTime()+7200000})
      let projectionTime=now
      const useCases=bindPlatformUseCases({...runtime,clock:()=>projectionTime},f.principal)
      const distinctDeadlines=await useCases.getObservations('account-a')
      assert.ok(distinctDeadlines.factsIntakeDraft)
      assert.equal(distinctDeadlines.factsIntakeValidUntil,new Date(now.getTime()+3600000).toISOString())
      assert.equal(distinctDeadlines.validUntil,new Date(now.getTime()+7200000).toISOString())
      projectionTime=new Date(now.getTime()+3600000)
      const factsExpired=await useCases.getObservations('account-a')
      assert.ok(factsExpired.observation);assert.equal(factsExpired.factsIntakeDraft,null);assert.equal(factsExpired.factsIntakeValidUntil,null)
      assert.equal(draft.rows[0].fields.costAmount,null);assert.equal(draft.rows[0].fields.holdingId,undefined);assert.equal(draft.rows[0].fields.assetId,undefined)
      assert.equal(draft.rows[1].fields.frozenAmount,null);assert.equal(draft.rows[1].fields.inTransitAmount,null)
      assert.equal(projectMaterialIntake({...runtime,application:null},f.principal,observation,now),null)
      assert.equal(projectMaterialIntake({...runtime,sources:{...sources,planning:emptyPlanningSources()}},f.principal,observation,now),null)
      assert.equal(projectMaterialIntake(runtime,{...f.principal,scopes:new Set(['platform:read'])},observation,now),null)
      assert.equal(projectMaterialIntake(runtime,f.principal,{...observation,principalId:'different-principal'},now),null)
      assert.equal(projectMaterialIntake(runtime,f.principal,{...observation,accountGroup:'alipay'},now),null)
      assert.equal(projectMaterialIntake(runtime,f.principal,observation,new Date(now.getTime()+3600000)),null)
      for(const bad of [{...row,total:fact(null)},{...row,marketLabel:null}])assert.equal(projectMaterialIntake(runtime,f.principal,
        {...observation,attachment:{...observation.attachment!,rows:[bad]}},now),null)
      assert.equal(projectMaterialIntake(runtime,f.principal,{...observation,attachment:{...observation.attachment!,rows:[row,row]}},now),null)
      const existing=structuredClone(before);existing.snapshot!.accountGroup='tonghuashun';existing.snapshot!.holdings[0].symbol='601318';existing.snapshot!.holdings[0].market='SSE'
      const prepared=prepareFactsIntake(existing,f.principal.principalId,draft,now)
      assert.equal(prepared.snapshotDraft.holdings.length,1);assert.equal(prepared.snapshotDraft.holdings[0].holdingId,'holding-1')
      assert.deepEqual(await f.repository.read(f.principal.principalId,'account-a'),before)
    }finally{await f.close()}
  })
  await check('SB-PLATFORM-05 configured local browser sessions enforce origin scope expiry and logout without account-password resets',async()=>{
    const {createPlatformBrowserSessions}=await import('../../src/platform/account-context/entryGuard.js')
    const origin='http://127.0.0.1:4173',cookieName='fams_platform_synthetic'
    let now=f.service.clock()
    const sessions=createPlatformBrowserSessions({cookieName,trustedOrigins:[origin],users:new Map(),localGrant:f.principal,clock:()=>now})
    const app=Fastify()
    try{
      await registerPlatformWorkflow(app,null,new Map([['synthetic-api-bearer',f.principal]]),{
        trustedOrigins:[origin],sessionCookieName:cookieName,resolveSession:sessions.resolveSession,
        startLocalSession:sessions.startLocalSession,logoutSession:sessions.logoutSession,
      },{runtime:{application:null},candidateMcp:false})
      const endpoint='/api/v1/platform-workflow/v2/session/local'
      for(const scenario of [
        {headers:{'x-fams-local-session':'1'}},
        {headers:{origin}},
        {headers:{origin:'http://untrusted.invalid','x-fams-local-session':'1'}},
        {headers:{origin,'x-fams-local-session':'1'},remoteAddress:'203.0.113.1'},
      ]){
        const response=await app.inject({method:'POST',url:endpoint,payload:{},...scenario})
        assert.equal(response.statusCode,403)
        assert.equal(response.headers['set-cookie'],undefined)
      }
      assert.equal((await app.inject({method:'POST',url:endpoint,headers:{origin,'x-fams-local-session':'1'},payload:{accountIds:['foreign-account']}})).statusCode,409)
      const connect=async()=>{
        const response=await app.inject({method:'POST',url:endpoint,headers:{origin,'x-fams-local-session':'1'},payload:{}})
        assert.equal(response.statusCode,200)
        assert.deepEqual(response.json().executionBoundary,executionBoundary)
        const cookie=String(response.headers['set-cookie'])
        assert.ok(cookie.includes('HttpOnly')&&cookie.includes('SameSite=Strict')&&cookie.includes('Path=/api/v1/platform-workflow'))
        assert.ok(!cookie.includes('Domain='))
        return cookie.split(';')[0]
      }
      const capabilityUrl='/api/v1/platform-workflow/v2/capabilities'
      const cookie=await connect()
      const granted=await app.inject({method:'GET',url:capabilityUrl,headers:{cookie}})
      assert.equal(granted.statusCode,200)
      assert.equal(granted.json().principalId,f.principal.principalId)
      assert.deepEqual(granted.json().allowedAccounts,[...f.principal.accountIds].sort())
      assert.equal(granted.json().writeEnabled,false)
      assert.equal(granted.headers['cache-control'],'no-store')
      assert.equal((await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/context?accountId=foreign-account',headers:{cookie}})).statusCode,403)
      assert.equal((await app.inject({method:'GET',url:capabilityUrl,headers:{cookie:`${cookieName}=synthetic-api-bearer`}})).statusCode,401)
      assert.equal((await app.inject({method:'GET',url:capabilityUrl,headers:{cookie,origin:'http://untrusted.invalid'}})).statusCode,403)
      now=new Date(now.getTime()+1800000)
      assert.equal((await app.inject({method:'GET',url:capabilityUrl,headers:{cookie}})).statusCode,401)
      const replacement=await connect()
      const logout=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/session/logout',headers:{cookie:replacement,origin},payload:{}})
      assert.equal(logout.statusCode,200)
      assert.ok(String(logout.headers['set-cookie']).includes('Max-Age=0'))
      assert.equal((await app.inject({method:'GET',url:capabilityUrl,headers:{cookie:replacement}})).statusCode,401)
    }finally{sessions.close();await app.close()}
  })
  await check('SB-12 source preparation is scoped read-only, no inferred shares, cost/cash continuity, API and MCP parity',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId),snapshot=ctx.snapshot!,holding=snapshot.holdings[0]
    const source={accountId,sourceKind:'excel' as const,sourceRef:'synthetic-account.xlsx',sourceSha256:hash('synthetic-workbook-bytes'),
      accountGroup:snapshot.accountGroup,currency:snapshot.currency,asOf:snapshot.asOf,
      rows:[{section:'holdings' as const,sheet:'持仓',rowIndex:2,fields:{'代码':holding.symbol,'市场':holding.market,'币种':holding.currency,'持有份额':holding.quantity}}]}
    const before=hash(ctx),entities=await f.repository.entities(f.principal.principalId,accountId,'draft')
    const direct=await f.service.prepareIntake(f.principal,source)
    assert.equal(direct.readOnly,true);assert.equal(direct.planningQualificationGranted,false)
    assert.equal(direct.snapshotDraft.holdings[0].holdingId,holding.holdingId)
    assert.equal(direct.snapshotDraft.holdings[0].version,holding.version)
    assert.equal(direct.snapshotDraft.holdings[0].costAmount,holding.costAmount)
    assert.deepEqual(direct.snapshotDraft.cash,snapshot.cash)
    assert.ok(direct.snapshotDraft.holdings[0].sourceRef?.toString().includes('持仓:2'))
    assert.ok(direct.issues.some(row=>row.code==='PRIOR_CASH_RETAINED_WITH_ORIGINAL_TIME'))
    const missing=structuredClone(source);delete (missing.rows[0].fields as Record<string,unknown>)['持有份额']
    Object.assign(missing.rows[0].fields,{'市值':'600','净值':'2'})
    const noGuess=await f.service.prepareIntake(f.principal,missing)
    assert.equal(noGuess.snapshotDraft.holdings[0].quantity,null);assert.equal(noGuess.snapshotDraft.holdings[0].costAmount,null)
    const cash={...source,rows:[...source.rows,{section:'cash' as const,sheet:'现金',rowIndex:2,fields:{'可用金额':'1,200.00','冻结金额':null,'在途金额':'0'}}]}
    const ready=await f.service.prepareIntake(f.principal,cash)
    assert.equal(ready.snapshotDraft.cash.availableAmount,'1200');assert.equal(ready.snapshotDraft.cash.frozenAmount,null)
    const legacyCash={...source,rows:[{section:'cash',sheet:'图片',rowIndex:1,fields:{availableCash:'12'}}]}
    assert.equal((await f.service.prepareIntake(f.principal,legacyCash)).snapshotDraft.cash.availableAmount,'12')
    for(const amount of ['1,2','12,34','1,,000','0,100','10,0000','1,200,00']){
      const malformed=structuredClone(cash)
      const fields=malformed.rows[1].fields
      if(!('可用金额' in fields))throw Error('SYNTHETIC_CASH_ROW_REQUIRED')
      fields['可用金额']=amount
      const rejected=await f.service.prepareIntake(f.principal,malformed)
      assert.equal(rejected.snapshotDraft.cash.availableAmount,null,amount)
      assert.ok(rejected.issues.some(row=>row.field==='availableAmount'&&row.code==='INVALID_DECIMAL'),amount)
    }
    await assert.rejects(f.service.prepareIntake(f.principal,{...source,accountId:'foreign-account'}),/ACCOUNT_MISMATCH/)
    assert.throws(()=>prepareFactsIntake(ctx,f.principal.principalId,{...source,rows:[...source.rows,...source.rows]},f.service.clock()),/DUPLICATE_INTAKE_ROW/)
    const conflict={...source,rows:[{...source.rows[0],fields:{holdingId:holding.holdingId,symbol:'wrong',market:holding.market}}]}
    await assert.rejects(f.service.prepareIntake(f.principal,conflict),/INTAKE_HOLDING_IDENTITY_MISMATCH/)
    const capture=await f.service.prepareIntake(f.principal,{...source,sourceKind:'capture_extraction'})
    assert.deepEqual(capture.snapshotDraft.holdings,direct.snapshotDraft.holdings)
    const app=Fastify(),token='synthetic-intake'
    await registerPlatformWorkflow(app,f.service,new Map([[token,f.principal]]))
    const server=createTwoStrategyMcpServer(f.principal,f.service),client=new Client({name:'intake-parity',version:'1'})
    const [ct,st]=InMemoryTransport.createLinkedPair()
    try{
      const response=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/intake/prepare',headers:{authorization:`Bearer ${token}`},payload:source})
      assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json(),direct)
      assert.equal((await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/intake/prepare',headers:{authorization:`Bearer ${token}`,origin:'http://untrusted.invalid'},payload:source})).statusCode,403)
      await server.connect(st);await client.connect(ct)
      const result=await client.callTool({name:'platform_v2_prepare_facts',arguments:{input:source}})
      assert.deepEqual(result.structuredContent,direct)
    }finally{await client.close();await server.close();await app.close()}
    assert.equal(hash(await f.repository.read(f.principal.principalId,accountId)),before)
    assert.deepEqual(await f.repository.entities(f.principal.principalId,accountId,'draft'),entities)
  })
  await check('SB-01 prepared source uses current holding CAS and increments only in the existing confirmed transaction',async()=>{
    const g=await makeCandidateFixture(`sb-intake-${randomUUID()}`)
    try{
      const old=await g.repository.read(g.principal.principalId,accountId),snapshot=old.snapshot!,holding=snapshot.holdings[0]
      const source={accountId,sourceKind:'excel',sourceRef:'synthetic-source.xlsx',sourceSha256:hash('synthetic-confirmed-source'),
        accountGroup:snapshot.accountGroup,currency:snapshot.currency,asOf:snapshot.asOf,rows:[{section:'holdings',sheet:'持仓',rowIndex:2,fields:{
          holdingId:holding.holdingId,symbol:holding.symbol,market:holding.market,quantity:holding.quantity,sellableQuantity:holding.sellableQuantity,frozenQuantity:holding.frozenQuantity,
        }}]}
      const prepared=await g.service.prepareIntake(g.principal,source)
      const command=(action:string,payload:unknown,confirmed=false)=>({schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:old.snapshotVersion,expectedSliceVersion:old.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
      const preview:any=await g.service.mutate(g.principal,command('previewFacts',prepared.snapshotDraft))
      assert.equal(hash(await g.repository.read(g.principal.principalId,accountId)),hash(old))
      await g.service.mutate(g.principal,command('confirmFacts',{draftId:preview.draft.id},true))
      const next=await g.repository.read(g.principal.principalId,accountId)
      assert.equal(next.snapshotVersion,old.snapshotVersion+1);assert.equal(next.snapshot!.holdings[0].version,holding.version+1)
      assert.equal(next.snapshot!.holdings[0].quantity,holding.quantity);assert.equal(next.snapshot!.holdings[0].costAmount,holding.costAmount)
      assert.deepEqual(next.snapshot!.cash,snapshot.cash)
      const readonly={...g.principal,scopes:new Set(['platform:read'])}
      assert.equal((await g.service.prepareIntake(readonly,source)).readOnly,true)
      await assert.rejects(g.service.mutate(readonly,command('previewFacts',prepared.snapshotDraft)),/MCP_SCOPE_REQUIRED/)
    }finally{await g.close()}
  })
  await check('SB-PLATFORM-CSV prepare four categories through application, REST and read-only MCP with exact provenance and rejection', async () => {
    const g = await makeCandidateFixture(`sb-csv-prepare-${randomUUID()}`)
    try {
      await seedCsvFacts(g)
      const before = await csvReadState(g), other = await csvReadState(g, 'account-a')
      const snapshot = before.context.snapshot!, holding = snapshot.holdings[0]
      const readonly = { ...g.principal, scopes: new Set(['platform:read']) }
      const token = 'synthetic-csv-read'
      const app = Fastify()
      try {
        await registerPlatformWorkflow(app, g.service, new Map([[token, readonly]]))
        const prepare = (payload: object | string) => app.inject({
          method: 'POST', url: '/api/v1/platform-workflow/v2/intake/prepare',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload,
        })
        const server = createTwoStrategyMcpServer(readonly, g.service)
        try {
          const client = new Client({ name: 'synthetic-csv-prepare', version: '1' })
          try {
            const [ct, st] = InMemoryTransport.createLinkedPair()
            await server.connect(st)
            await client.connect(ct)
            const common = { '账户ID': accountId, '账户渠道': 'tonghuashun', '币种': 'CNY' }
            const rows: CsvRow[] = [
              { section: 'holdings', rowIndex: 2, fields: { ...common, '代码': '510300', '市场': 'CN',
                '持有份额': '10', '可卖数量': '7', '冻结份额': '3', '总成本': '123.4500' } },
              { section: 'cash', rowIndex: 8, fields: { ...common, '可用金额': '1,234.50', '冻结金额': null, '在途金额': '17.25' } },
              { section: 'account', rowIndex: 9, fields: common },
              { section: 'orders', rowIndex: 10, fields: { ...common, '委托编号': 'synthetic-csv-order', '持仓ID': 'holding-1',
                '方向': 'sell', '数量': '1', '委托金额': '12.50', '委托状态': 'submitted' } },
            ]
            for (const row of rows) {
              const csv = csvSource(row), excel = csvSource(row, 'excel')
              for (const input of [csv, excel]) {
                const sourceRef = `${input.sourceRef}#sha256=${input.sourceSha256};合成事实:${row.rowIndex}`
                const expected = {
                  schemaVersion: 'fams.facts-intake.v1', principalId: g.principal.principalId, accountId,
                  sourceKind: input.sourceKind, sourceRef: input.sourceRef, sourceSha256: input.sourceSha256,
                  readOnly: true, planningQualificationGranted: false,
                  snapshotDraft: {
                    schemaVersion: 'fams.account-snapshot.v1', snapshotId: `intake-${hash(input).slice(0, 32)}`,
                    principalId: g.principal.principalId, accountId, accountGroup: 'tonghuashun', currency: 'CNY',
                    asOf: csvAsOf, recordedAt: csvClock, sourceSetSha256: input.sourceSha256, confirmedInputReceiptRef: null,
                    holdings: row.section === 'holdings'
                      ? [{ ...holding, quantity: '10', sellableQuantity: '7', frozenQuantity: '3', costAmount: '123.45', asOf: csvAsOf, sourceRef }]
                      : snapshot.holdings,
                    cash: row.section === 'cash'
                      ? { availableAmount: '1234.5', frozenAmount: null, inTransitAmount: '17.25', asOf: csvAsOf, sourceRef }
                      : snapshot.cash,
                    pendingOrders: row.section === 'orders'
                      ? [...snapshot.pendingOrders, { orderId: 'synthetic-csv-order', holdingId: 'holding-1',
                        direction: 'sell', quantity: '1', amount: '12.5', status: 'submitted' }]
                      : snapshot.pendingOrders,
                  },
                  issues: [
                    ...(row.section === 'cash' ? [] : [{ row: '-', field: 'cash', code: 'PRIOR_CASH_RETAINED_WITH_ORIGINAL_TIME' }]),
                    ...(row.section === 'holdings' ? [] : [{ row: 'holding-1', field: 'holdings', code: 'PRIOR_HOLDING_RETAINED_NOT_ZERO_CLOSED' }]),
                    { row: '-', field: 'pendingOrders', code: 'PRIOR_ORDERS_RETAINED_RECONCILIATION_REQUIRED' },
                  ],
                }
                assert.deepEqual(await g.service.prepareIntake(readonly, input), expected)
                if (input.sourceKind === 'csv') {
                  const rest = await prepare(input)
                  assert.equal(rest.statusCode, 200, rest.body)
                  assert.deepEqual(rest.json(), expected)
                  const mcp = await client.callTool({ name: 'platform_v2_prepare_facts', arguments: { input } })
                  assert.notEqual(mcp.isError, true, JSON.stringify(mcp))
                  assert.deepEqual(mcp.structuredContent, expected)
                }
              }
            }

            const missing = csvSource({ section: 'holdings', rowIndex: 4,
              fields: { ...common, '代码': '000001', '市场': 'CN', '市值': '500', '净值': '2' } })
            const unknown = await prepare(missing)
            assert.equal(unknown.statusCode, 200, unknown.body)
            const unknownDraft = unknown.json()
            const unknownId = `intake-${hash([missing.sourceSha256, '合成事实:4']).slice(0, 24)}`
            assert.deepEqual(unknownDraft.snapshotDraft.holdings, [holding, {
              holdingId: unknownId, version: 1, assetId: unknownId, symbol: '000001', market: 'CN', currency: 'CNY',
              quantity: null, sellableQuantity: null, frozenQuantity: null, costAmount: null, asOf: csvAsOf,
              sourceRef: `${missing.sourceRef}#sha256=${missing.sourceSha256};合成事实:4`,
            }])
            assert.deepEqual(unknownDraft.issues[0], { row: '合成事实:4', field: 'quantity', code: 'EXPLICIT_FACT_REQUIRED' })
            assert.deepEqual(unknownDraft.snapshotDraft.cash, snapshot.cash)
            assert.deepEqual(unknownDraft.snapshotDraft.pendingOrders, snapshot.pendingOrders)

            const retained = await prepare(csvSource({ section: 'holdings', rowIndex: 5, fields: {
              ...common, '代码': '510300', '市场': 'CN', '持有份额': '10', '可卖数量': '8', '冻结份额': '2',
            } }))
            assert.equal(retained.statusCode, 200, retained.body)
            const retainedDraft = retained.json()
            assert.deepEqual(retainedDraft.snapshotDraft.holdings.map((row: typeof holding) =>
              [row.holdingId, row.quantity, row.sellableQuantity, row.frozenQuantity, row.costAmount]),
            [['holding-1', '10', '8', '2', '120.25']])
            assert.deepEqual(retainedDraft.issues[0], { row: '合成事实:5', field: 'costAmount', code: 'PRIOR_COST_RETAINED' })
            assert.deepEqual(await csvReadState(g), before)

            const source = csvSource(rows[0])
            const withFields = (fields: CsvRow['fields']) => ({ ...source, rows: [{ ...source.rows[0], fields }] })
            const rejections = [
              [csvSource({ ...rows[0], section: 'cash' }), 409, 'CSV_SECTION_MISMATCH'],
              [{ ...source, accountId: 'synthetic-ungranted' }, 403, 'ACCOUNT_MISMATCH'],
              [withFields({ ...rows[0].fields, '账户ID': 'account-a' }), 403, 'ACCOUNT_MISMATCH'],
              [{ ...source, currency: 'USD' }, 409, 'INTAKE_ACCOUNT_IDENTITY_MISMATCH'],
              [withFields({ ...rows[0].fields, holdingId: holding.holdingId, '币种': 'HKD' }), 409, 'INTAKE_HOLDING_IDENTITY_MISMATCH'],
              [{ ...source, asOf: '2026-11-22T11:03:00Z' }, 409, 'FUTURE_SNAPSHOT'],
              [withFields({ ...rows[0].fields, symbol: '510300' }), 409, 'AMBIGUOUS_INTAKE_COLUMN'],
              [csvSource({ ...rows[0], rowIndex: 1 }), 409, 'INVALID_CSV_RECORD'],
              [csvSource({ ...rows[0], rowIndex: 1002 }), 409, 'INVALID_CSV_RECORD'],
              [{ ...source, rows: [source.rows[0], source.rows[0]] }, 409, 'DUPLICATE_INTAKE_ROW'],
            ] as const
            for (const [input, status, code] of rejections) {
              const rest = await prepare(input)
              assert.equal(rest.statusCode, status, `${code}: ${rest.body}`)
              assert.deepEqual(rest.json(), { code, message: code, retryable: false })
              assert.deepEqual(await csvReadState(g), before, code)
            }

            const bulk = csvSource(rows[2])
            bulk.rows = Array.from({ length: 8 }, (_, index) => ({ ...bulk.rows[0], rowIndex: index + 2,
              fields: { ...common, ...Object.fromEntries(Array.from({ length: 32 }, (_, col) => [`备注${col}`, 'x'.repeat(4075)])) } }))
            const lastFields = bulk.rows[7].fields
            lastFields['尾注'] = ''
            const remaining = 1048576 - Buffer.byteLength(JSON.stringify(bulk))
            // Adjust a valid ignored text cell across the HTTP limit, keeping row and cell constraints valid.
            assert.ok(remaining > 1 && remaining < 4096, String(remaining))
            lastFields['尾注'] = 'x'.repeat(remaining - 1)
            const below = JSON.stringify(bulk)
            assert.equal(Buffer.byteLength(below), 1048575)
            const allowed = await prepare(below)
            assert.equal(allowed.statusCode, 200, allowed.body)
            lastFields['尾注'] += 'xx'
            const above = JSON.stringify(bulk)
            assert.equal(Buffer.byteLength(above), 1048577)
            assert.equal((await g.service.prepareIntake(readonly, bulk)).readOnly, true)
            const tooLarge = await prepare(above)
            // The route's error handler maps Fastify's body-limit message to its public invalid-request envelope.
            assert.equal(tooLarge.statusCode, 409, tooLarge.body)
            assert.deepEqual(tooLarge.json(), { code: 'PLATFORM_REQUEST_INVALID', message: 'PLATFORM_REQUEST_INVALID', retryable: false })
          } finally { await client.close() }
        } finally { await server.close() }
      } finally { await app.close() }
      assert.deepEqual(await csvReadState(g), before)
      assert.deepEqual(await csvReadState(g, 'account-a'), other)
    } finally { await g.close() }
  })
  await check('SB-PLATFORM-CSV preview abandonment, scoped confirmation, idempotency, CAS and fresh stdio readback', async () => {
    const g = await makeCandidateFixture(`sb-csv-confirm-${randomUUID()}`)
    const confirmAndRead = async () => {
      await seedCsvFacts(g)
      const before = await csvReadState(g), other = await csvReadState(g, 'account-a')
      const input = csvSource({ section: 'cash', rowIndex: 2, fields: { '账户ID': accountId, '账户渠道': 'tonghuashun',
        '可用金额': '110.25', '冻结金额': '60', '在途金额': '5' } })
      const preview = async () => {
        const prepared = await g.service.prepareIntake(g.principal, input)
        const request = csvCommand(before.context, 'previewFacts', prepared.snapshotDraft)
        const result = await g.service.mutate(g.principal, request)
        const draft = result.draft as { id: string; payload: unknown }
        assert.equal(result.status, 'confirmation_required')
        assert.deepEqual(draft.payload, prepared.snapshotDraft)
        return draft.id
      }
      const cancelled = await preview()
      // Cancellation discards the client's preview. The existing preview ledger remains, with no confirm command.
      const abandoned = await csvReadState(g)
      assert.deepEqual(abandoned.context, before.context)
      assert.deepEqual(abandoned.snapshots, before.snapshots)
      assert.deepEqual(abandoned.sources, before.sources)
      assert.deepEqual(abandoned.history, before.history)
      assert.deepEqual(abandoned.drafts.slice(1), before.drafts)
      assert.equal(abandoned.drafts[0].id, cancelled)
      assert.deepEqual(abandoned.audits.slice(1), before.audits)
      assert.equal(abandoned.audits[0].action, 'previewFacts')
      assert.equal(abandoned.commands.length, before.commands.length + 1)

      const draftId = await preview()
      assert.notEqual(draftId, cancelled)
      const request = csvCommand(before.context, 'confirmFacts', { draftId })
      const pending = await csvReadState(g)
      assert.deepEqual(pending.context, before.context)
      const readonly = { ...g.principal, scopes: new Set(['platform:read']) }
      const server = createTwoStrategyMcpServer(readonly, g.service)
      try {
        const client = new Client({ name: 'synthetic-csv-confirm-refusal', version: '1' })
        try {
          const [ct, st] = InMemoryTransport.createLinkedPair()
          await server.connect(st)
          await client.connect(ct)
          const denied = await client.callTool({ name: 'platform_v2_action', arguments: { request } })
          assert.equal(denied.isError, true)
          assert.equal(denied.structuredContent?.code, 'MCP_SCOPE_REQUIRED')
        } finally { await client.close() }
      } finally { await server.close() }
      await assert.rejects(g.service.mutate(g.principal, csvCommand(other.context, 'confirmFacts', { draftId }, 'account-a')), /^Error: DRAFT_MISMATCH$/)
      assert.deepEqual(await csvReadState(g), pending)
      assert.deepEqual(await csvReadState(g, 'account-a'), other)

      const result = await g.service.mutate(g.principal, request)
      assert.equal(result.status, 'succeeded')
      const confirmed = await csvReadState(g)
      const previous = before.context.snapshot!, next = confirmed.context.snapshot!
      assert.equal(confirmed.context.snapshotVersion, before.context.snapshotVersion + 1)
      assert.equal(confirmed.context.revision, before.context.revision + 1)
      assert.equal(next.accountId, accountId)
      assert.equal(next.sourceSetSha256, input.sourceSha256)
      assert.equal(next.asOf, csvAsOf)
      assert.equal(next.confirmedInputReceiptRef, `local-confirmation:${request.idempotencyKey}`)
      assert.deepEqual(next.cash, { availableAmount: '110.25', frozenAmount: '60', inTransitAmount: '5', asOf: csvAsOf,
        sourceRef: `${input.sourceRef}#sha256=${input.sourceSha256};合成事实:2` })
      assert.deepEqual(next.holdings, previous.holdings.map(holding => ({ ...holding, version: holding.version + 1 })))
      assert.deepEqual(next.pendingOrders, previous.pendingOrders)
      assert.deepEqual(confirmed.drafts, pending.drafts)
      assert.deepEqual(confirmed.snapshots.slice(1), pending.snapshots)
      assert.deepEqual(confirmed.sources.slice(1), pending.sources)
      assert.deepEqual(confirmed.history.slice(1), pending.history)
      assert.equal(confirmed.history[0].id, request.idempotencyKey)
      assert.deepEqual(confirmed.commands, [{ commandKey: request.idempotencyKey }, ...pending.commands])
      assert.deepEqual(confirmed.audits.slice(1), pending.audits)
      assert.equal(confirmed.audits[0].action, 'confirmFacts')
      assert.equal(confirmed.audits[0].payloadHash, request.payloadSha256)
      assert.equal(confirmed.audits[0].beforeHash, hash(before.context))
      assert.equal(confirmed.audits[0].afterHash, hash(confirmed.context))

      assert.deepEqual(await g.service.mutate(g.principal, request), result)
      await assert.rejects(g.service.mutate(g.principal, { ...request, idempotencyKey: randomUUID() }), /^Error: VERSION_CONFLICT$/)
      assert.deepEqual(await csvReadState(g), confirmed)
      assert.deepEqual(await csvReadState(g, 'account-a'), other)
      const prepared = await g.service.prepareIntake(readonly, input)
      return { confirmed, input, prepared }
    }
    const reopened = await (async () => {
      try { return await confirmAndRead() } finally { await g.close() }
    })()
    await withFreshReadProcess(g.principal.principalId, accountId, async client => {
      const result = await client.callTool({ name: 'platform_v2_context', arguments: { accountId } })
      assert.notEqual(result.isError, true, JSON.stringify(result))
      assert.deepEqual(result.structuredContent?.context, reopened.confirmed.context)
      const prepared = await client.callTool({ name: 'platform_v2_prepare_facts', arguments: { input: reopened.input } })
      assert.notEqual(prepared.isError, true, JSON.stringify(prepared))
      assert.deepEqual(prepared.structuredContent, reopened.prepared)
    }, csvClock)
  })
  await check('SB-06 all-account assets include unassigned, frozen and transit once; missing or stale facts and FX never imply a complete total',async()=>{
    const ctx=structuredClone(await f.repository.read(f.principal.principalId,accountId)),snapshot=ctx.snapshot!,h=snapshot.holdings[0]
    snapshot.cash={...snapshot.cash,availableAmount:'100',frozenAmount:'20',inTransitAmount:'30'}
    ctx.managedSlices=[]
    ctx.valuation={snapshotId:snapshot.snapshotId,asOf:snapshot.asOf,sourceRef:'synthetic-risk',sourceSha256:hash('risk'),rows:[{
      holdingId:h.holdingId,expectedHoldingVersion:h.version,assetId:h.assetId,market:h.market,currency:h.currency,
      marketValue:'60',cnyValue:'60',observedAt:snapshot.asOf,publishedAt:snapshot.asOf,sourceSha256:hash('risk'),fxSourceRef:null,
    }]}
    const risk=projectAccountRisk(ctx,new Date(snapshot.asOf))
    assert.equal(risk.totalAssetsCny,'210');assert.equal(risk.knownCashCny,'150');assert.equal(risk.holdingsWeightPercent,'28.57')
    assert.equal(risk.internalReservationsCountedAsAdditionalAsset,false);assert.equal(risk.targetCeilingsUsedAsAssets,false)
    const missing=structuredClone(ctx);missing.snapshot!.cash.frozenAmount=null
    assert.equal(projectAccountRisk(missing,new Date(snapshot.asOf)).totalAssetsCny,null)
    const noPrice=structuredClone(ctx);noPrice.valuation!.rows=[]
    assert.equal(projectAccountRisk(noPrice,new Date(snapshot.asOf)).totalAssetsCny,null)
    assert.equal(projectAccountRisk(ctx,new Date(Date.parse(snapshot.asOf)+86400001)).totalAssetsCny,null)
    const foreign=structuredClone(ctx);foreign.snapshot!.currency='USD'
    assert.ok(projectAccountRisk(foreign,new Date(snapshot.asOf)).blockers.includes('ACCOUNT_CASH_FX_REQUIRED'))
    foreign.valuation!.cashFx={baseCurrency:'USD',quoteCurrency:'CNY',direction:'quote_per_base',rate:'7',observedAt:snapshot.asOf,publishedAt:snapshot.asOf,sourceRef:'synthetic-fx',sourceSha256:hash('fx')}
    assert.equal(projectAccountRisk(foreign,new Date(snapshot.asOf)).totalAssetsCny,'1110')
    foreign.valuation!.cashFx.baseCurrency='HKD'
    assert.equal(projectAccountRisk(foreign,new Date(snapshot.asOf)).totalAssetsCny,null)
  })
  await check('SB-05 exact loss, over-ceiling and unassigned residue conservation', async () => {
    const ctx = structuredClone(await f.repository.read(f.principal.principalId, accountId))
    ctx.snapshot!.holdings[0].costAmount = '30000'
    const instanceId = legacyInstanceId(f.principal.principalId, accountId, ctx.policy!)
    ctx.managedSlices = [{ ...ctx.assignment!.allocations[0], instanceId, managedEffectiveFrom: ctx.snapshot!.asOf }]
    ctx.valuation = { snapshotId: ctx.snapshot!.snapshotId, asOf: ctx.snapshot!.asOf, sourceRef: 'synthetic', sourceSha256: hash('synthetic'), rows: [{
      holdingId: 'holding-1', expectedHoldingVersion: 1, assetId: 'asset-1', market: 'CN', currency: 'CNY', marketValue: '25000',
      cnyValue: '25000', fxSourceRef: null, observedAt: ctx.snapshot!.asOf, publishedAt: ctx.snapshot!.asOf, sourceSha256: hash('synthetic') }] }
    const p = projectTransition(ctx, f.principal.principalId, accountId)
    assert.equal(p.holdings[0].cumulativeUnrealizedPnl, '-5000')
    assert.equal(p.budgets.find(b => b.strategyKey === 'industry_etf_rotation_cn')!.excessCny, '5000')
    assert.equal(p.budgets.find(b => b.strategyKey === 'industry_etf_rotation_cn')!.accountObservedHeadroomCny, '0')
    assert.equal(p.holdings[0].postHandoffPnl, null)
    ctx.snapshot!.holdings[0].quantity = '3'; ctx.managedSlices[0].allocatedQuantity = '1'
    ctx.valuation.rows[0].marketValue = '0.01'; ctx.valuation.rows[0].cnyValue = '0.01'
    const r = projectTransition(ctx, f.principal.principalId, accountId)
    assert.equal(r.holdings[0].allocations[0].cnyValue, '0'); assert.equal(r.roundingResidueCny, '0.01')
    assert.equal(attributedProfit('90', '100', '-5'), '-5')
    assert.equal(attributedProfit('90', null, '0'), null)
  })
  await check('SB-06 unknown valuation/cash stays null, frozen and transit not spendable', async () => {
    const ctx = await f.repository.read(f.principal.principalId, accountId)
    assert.equal(projectTransition(ctx, f.principal.principalId, accountId).holdings[0].cnyValue, null)
    const cash = sharedCash({ ...ctx.snapshot!, cash: { ...ctx.snapshot!.cash, availableAmount: '100', frozenAmount: '30', inTransitAmount: '40' } }, [{ id: 'x', status: 'active', remainingCash: '60', instanceId: 'a' }], { instanceId: 'b', capacity: '100' })
    assert.equal(cash.usableAmount, '40'); assert.equal(cash.instanceRemainingCapacity, '100')
    assert.equal(sharedCash({ ...ctx.snapshot!, cash: { ...ctx.snapshot!.cash, availableAmount: null } }, []).usableAmount, null)
  })
  await check('SB-01 candidate preview/cancel/batch confirm preserves quantity/cost and slice version', async () => {
    const before = await f.repository.read(f.principal.principalId, accountId)
    const payload = { expectedCandidateVersion: 0, rows: [{ holdingId: 'holding-1', expectedHoldingVersion: 1,
      researchCandidates: ['dividend_low_vol', 'a_share_leader_grid'], candidateState: 'pending_validation', reason: 'synthetic transition control', sourceLabel: 'unverified name', securityIdentityStatus: 'unverified' }] }
    await act('previewCandidates', payload)
    const afterPreview=await f.repository.read(f.principal.principalId,accountId)
    assert.equal(afterPreview.candidateVersion ?? 0, 0)
    assert.deepEqual(afterPreview,before)
    const p = await act('previewCandidates', payload)
    const request = await command('confirmCandidates', { draftId: p.draft.id }, undefined, true)
    await f.service.mutate(f.principal, request); await f.service.mutate(f.principal, request)
    const after = await f.repository.read(f.principal.principalId, accountId)
    assert.equal(after.candidateVersion, 1); assert.equal(hash(after.snapshot), hash(before.snapshot)); assert.equal(after.sliceVersion, before.sliceVersion)
    await assert.rejects(act('confirmCandidates', { draftId: p.draft.id }, undefined, true), /VERSION_CONFLICT/)
    const bad = structuredClone(payload); bad.expectedCandidateVersion = 1; bad.rows[0].holdingId = 'foreign'
    await assert.rejects(act('previewCandidates', bad), /HOLDING_NOT_FOUND/)
    const noConfirm = await command('confirmCandidates', { draftId: p.draft.id })
    await assert.rejects(f.service.mutate(f.principal, noConfirm), /CONFIRMATION_REQUIRED/)
    assert.equal((await f.repository.read(f.principal.principalId, accountId)).candidateVersion, 1)
  })
  await check('SB-02 independent same-release policy instances and strict old-client ambiguity', async () => {
    const before = await f.repository.read(f.principal.principalId, accountId)
    const { policyHash: _h, activatedAt: _a, humanReceiptRef: _r, ...core } = before.policy!
    const policy = { ...core, policyId: 'policy-second', basketId: 'basket-second', policyVersion: 1 }
    await confirm('previewPolicy', 'activatePolicy', { ...policy, policyHash: hash(policy), activatedAt: null, humanReceiptRef: null }, 'instance-second')
    const after = await f.repository.read(f.principal.principalId, accountId)
    assert.equal(listInstances(after, f.principal.principalId, accountId).length, 2)
    assert.equal(hash(after.policy), hash(before.policy))
    await assert.rejects(f.service.getContext(f.principal, accountId), /AMBIGUOUS_INSTANCE/)
    const selected = await f.service.getContextV2(f.principal, accountId, 'instance-second')
    assert.equal(selected.instanceId, 'instance-second')
    await assert.rejects(f.service.getContextV2(f.principal, 'not-granted'), /ACCOUNT_MISMATCH/)
    const wrong = await command('previewPolicy', { ...policy, policyHash: hash(policy), activatedAt: null, humanReceiptRef: null }, 'instance-second')
    wrong.expectedInstancePolicyVersion = 0
    await assert.rejects(f.service.mutate(f.principal, wrong), /INSTANCE_POLICY_VERSION_CONFLICT/)
  })
  await check('SB-10 five research choices do not grant production or reuse release-only evidence', async () => {
    const r = await f.service.getContextV2(f.principal, accountId, 'instance-second')
    assert.equal(r.currentManualPlanningEligible, false)
    assert.ok((r.blockers as string[]).includes('QUALIFICATION_REQUIRED'))
    const bad = await command('startRun', { strategyKey: 'dividend_low_vol' }, 'instance-second')
    await assert.rejects(f.service.mutate(f.principal, bad))
    const ctx = await f.repository.read(f.principal.principalId, accountId)
    const old = `${f.principal.principalId}:${accountId}:${ctx.policy!.releaseId}`
    assert.notEqual(planningEvidenceKey(instanceView(ctx, ctx.instances!['instance-second'])), old)
    assert.deepEqual(r.executionBoundary, executionBoundary)
  })
  await check('SB-11 scoped Fastify parser/guard does not intercept sibling routes', async () => {
    const app = Fastify()
    app.get('/api/legacy-health', () => ({ healthy: true }))
    app.post('/api/legacy-echo', request => request.body)
    await registerPlatformWorkflow(app, f.service, new Map([['synthetic-token', f.principal]]))
    try {
      assert.equal((await app.inject('/api/legacy-health')).statusCode, 200)
      assert.equal((await app.inject({ method: 'POST', url: '/api/legacy-echo', payload: { unchanged: true } })).statusCode, 200)
      assert.equal((await app.inject('/api/v1/platform-workflow/v2/capabilities')).statusCode, 401)
      const p = await app.inject({ url: `/api/v1/platform-workflow/v2/context?accountId=${accountId}`, headers: { authorization: 'Bearer synthetic-token' } })
      assert.equal(p.statusCode, 200); assert.equal(p.json().schemaVersion, 'fams.two-strategy.result.v2')
      const v2=await command('previewCandidates',{expectedCandidateVersion:1,rows:[]})
      assert.equal((await app.inject({method:'POST',url:'/api/v1/platform-workflow/actions',headers:{authorization:'Bearer synthetic-token'},payload:v2})).statusCode,409)
    } finally { await app.close() }
  })
  await check('SB-07 cross-instance two-connection 60+60 against 100, no duplicate reservation', async () => {
    await adoptSyntheticLegacySlices(f,'account-a')
    const ctx = await f.repository.read(f.principal.principalId, accountId)
    const rows = listInstances(ctx, f.principal.principalId, accountId)
    const oldEvidence = f.sources.evidence.get(`${f.principal.principalId}:${accountId}:${ctx.policy!.releaseId}`)!
    // This explicit synthetic setup is not a real qualification or current account input.
    const value = { snapshotId: ctx.snapshot!.snapshotId, asOf: ctx.snapshot!.asOf, sourceRef: 'synthetic-value', sourceSha256: hash('synthetic-value'), rows: [{
      holdingId: 'holding-1', expectedHoldingVersion: 1, assetId: 'asset-1', market: 'CN', currency: 'CNY', marketValue: '60', cnyValue: '60', fxSourceRef: null,
      observedAt: ctx.snapshot!.asOf, publishedAt: ctx.snapshot!.asOf, sourceSha256: hash('synthetic-value') }] }
    await confirm('previewValuation', 'confirmValuation', value)
    await adoptSyntheticLegacySlices(f,accountId)
    const current = await f.repository.read(f.principal.principalId, accountId)
    const runs: any[] = []
    for (const instance of rows) {
      const view = instanceView(current, instance)
      f.sources.evidence.set(planningEvidenceKey(view), { ...structuredClone(oldEvidence), policyHash: instance.policy.policyHash,
        instanceScope: { instanceId: instance.instanceId, basketId: instance.basketId, policyHash: instance.policy.policyHash,
          snapshotHash: hash(view.snapshot), assignmentHash: hash(view.assignment), basketTotal: '160' } })
      const r: any = await act('startRun', { strategyKey: instance.strategyKey }, instance.instanceId)
      for (let i = 0; i < 100; i++) {
        const result: any = await f.service.getRunV2(f.principal, accountId, instance.instanceId, r.runId)
        if (!['queued', 'running'].includes(result.run.status)) { runs.push(result.run); break }
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    assert.equal(runs.length, 2)
    for (const r of runs) assert.equal(r.status, 'succeeded', JSON.stringify(r.blockers))
    const other = new PrismaClient({ datasources: { db: { url: 'file:/work/candidate/test.db' } } })
    const application = new TwoStrategyApplicationService(new AccountRepository(other as unknown as TransactionClient), () => new Date('2026-11-22T11:00:00Z'), f.sources, 'synthetic_control')
    try {
      const requests = await Promise.all(runs.map(r => command('decidePlan', { runId: r.id, decision: 'accepted' }, r.instanceId, true)))
      const outcomes = await Promise.allSettled([f.service.mutate(f.principal, requests[0]), application.mutate(f.principal, requests[1])])
      assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1, JSON.stringify(outcomes.map(o => o.status === 'rejected' ? String(o.reason) : 'fulfilled')))
      const failed = outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult
      assert.match(String(failed.reason), /INSUFFICIENT_UNRESERVED_CASH/)
      const succeeded = outcomes.findIndex(o => o.status === 'fulfilled')
      await f.service.mutate(f.principal, requests[succeeded])
      assert.equal((await f.repository.entities(f.principal.principalId, accountId, 'reservation')).length, 1)
      assert.equal((await f.repository.entities(f.principal.principalId, accountId, 'plan')).length, 1)
    } finally { await application.close(); await other.$disconnect() }
  })
  await check('SB-13 reads do not initialize or mutate confirmed storage', async () => {
    const before = await f.client.$queryRawUnsafe('SELECT * FROM PlatformAccountContext ORDER BY principalId,accountId')
    await f.service.getContextV2(f.principal, accountId)
    await f.service.getHistoryV2(f.principal, accountId, 'instance-second')
    const after = await f.client.$queryRawUnsafe('SELECT * FROM PlatformAccountContext ORDER BY principalId,accountId')
    assert.deepEqual(after, before)
  })
  await check('SB-08 complete snapshot coverage and exact record_only fill retire obligation once, no second debit', async()=>{
    if(transitionFactsOnly)await acceptSyntheticInstance(f,accountId)
    const before=await f.repository.read(f.principal.principalId,accountId)
    const reservation=(await f.repository.entities<any>(f.principal.principalId,accountId,'reservation'))[0]
    const snapshot=structuredClone(before.snapshot!)
    snapshot.snapshotId='synthetic-after-partial-fill';snapshot.sourceSetSha256=hash('synthetic-new-snapshot-after-fill')
    snapshot.holdings[0].quantity='12';snapshot.holdings[0].frozenQuantity='2';snapshot.cash.availableAmount='88'
    const coverage={reservationId:reservation.id,legId:'leg-1',instanceId:reservation.instanceId,brokerOrderId:'synthetic-order',eventId:'synthetic-partial-fill',
      coverageKind:'included_fill',coveredGross:'12',coveredFee:'0',coveredQuantity:'2',occurredAt:snapshot.asOf,evidenceRef:'synthetic-confirmed-fill'}
    await assert.rejects(act('previewFacts',{snapshot,reconciliation:{rows:[]}}),/CASH_COVERAGE_INCOMPLETE/)
    await confirm('previewFacts','confirmFacts',{snapshot,reconciliation:{rows:[coverage]}})
    const covered:any=await f.service.getContextV2(f.principal,accountId,reservation.instanceId)
    assert.equal(covered.sharedCash.usableAmount,'40')
    assert.equal(covered.sharedCash.coveredReservedAmount,'0')
    assert.equal(covered.sharedCash.reservedAmount,'48')
    const atomicReservation=await f.repository.entity<any>(f.principal.principalId,accountId,'reservation',reservation.id)
    assert.equal(atomicReservation.filledQuantities['leg-1'],'2')
    assert.ok(atomicReservation.snapshotIncludedFillIds.includes(hash([coverage.eventId,'fill'])))
    const beforeRepeat=await f.repository.read(f.principal.principalId,accountId)
    await confirm('previewFacts','confirmFacts',{snapshot,reconciliation:{rows:[coverage]}})
    assert.deepEqual(await f.repository.read(f.principal.principalId,accountId),beforeRepeat)
    // A later policy version must never reattribute this reservation or fill.
    const current=await f.repository.read(f.principal.principalId,accountId)
    const policy=current.instances![reservation.instanceId].policy
    const {policyHash:_h,activatedAt:_a,humanReceiptRef:_r,...core}=policy
    const changed={...core,policyVersion:2,constraints:{...core.constraints,cashCapacity:'90'}}
    await confirm('previewPolicy','activatePolicy',{...changed,policyHash:hash(changed),activatedAt:null,humanReceiptRef:null},reservation.instanceId)
    const fact={reservationId:reservation.id,legId:'leg-1',brokerExecutionId:coverage.eventId,eventType:'fill',instrumentId:'asset-1',direction:'buy',
      quantity:'2',grossAmount:'12',feeAmount:'0',occurredAt:snapshot.asOf,evidenceRef:coverage.evidenceRef,relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
    const beforeFill=await f.repository.read(f.principal.principalId,accountId)
    await assert.rejects(confirm('previewExecution','confirmExecution',{...fact,quantity:'3'},reservation.instanceId),/IDEMPOTENCY_CONFLICT/)
    await confirm('previewExecution','confirmExecution',fact,reservation.instanceId)
    const after=await f.repository.read(f.principal.principalId,accountId)
    assert.equal(hash(after.snapshot),hash(beforeFill.snapshot))
    const remaining=await f.repository.entity<any>(f.principal.principalId,accountId,'reservation',reservation.id)
    assert.equal(remaining.remainingCash,'48');assert.equal(remaining.filledQuantities['leg-1'],'2')
    assert.equal(remaining.boundPolicy.policyVersion,1)
    const cash:any=await f.service.getContextV2(f.principal,accountId,reservation.instanceId)
    assert.equal(cash.sharedCash.usableAmount,'40')
    await confirm('previewExecution','confirmExecution',fact,reservation.instanceId)
    assert.equal((await f.repository.entity<any>(f.principal.principalId,accountId,'reservation',reservation.id)).remainingCash,'48')
  })
  await check('SB-08 coverage rejects cross-leg duplicate orders and aggregate over-coverage',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId)
    const snapshot=structuredClone(ctx.snapshot!)
    snapshot.cash.frozenAmount='12'
    snapshot.pendingOrders=[{orderId:'shared-order',holdingId:'holding-1',direction:'buy',quantity:'2',amount:'12',status:'partial'}]
    const reservation={id:'r',instanceId:'i',status:'active',createdAt:snapshot.asOf,
      legs:[{id:'a',instrumentId:'asset-1',direction:'buy',quantity:'10'},{id:'b',instrumentId:'asset-1',direction:'buy',quantity:'10'}],
      remainingCashByLeg:{a:'60',b:'60'},filledQuantities:{},cancelledLegs:[]}
    const row={reservationId:'r',instanceId:'i',legId:'a',brokerOrderId:'shared-order',eventId:'open-a',coverageKind:'open_order' as const,
      coveredGross:'12',coveredFee:'0',coveredQuantity:'2',occurredAt:snapshot.asOf,evidenceRef:'synthetic-order'}
    assert.throws(()=>validateCashCoverage(snapshot,[row,{...row,legId:'b',eventId:'open-b'}],[reservation]),/DUPLICATE_ORDER_COVERAGE/)
    const fill={...row,coverageKind:'included_fill' as const,eventId:'partial',coveredGross:'12',coveredQuantity:'2'}
    const uncovered={...row,legId:'b',brokerOrderId:'b-order',eventId:'uncovered',coverageKind:'uncovered' as const,coveredGross:'0',coveredQuantity:'0'}
    validateCashCoverage(snapshot,[fill,row,uncovered],[reservation])
    assert.throws(()=>validateCashCoverage(snapshot,[fill,row,uncovered],[reservation],new Map([['shared-order',{brokerOrderId:'shared-order',reservationId:'another-reservation',legId:'a',instanceId:'i'}]])),/BROKER_ORDER_IDENTITY_CONFLICT/)
    assert.throws(()=>validateCashCoverage(snapshot,[{...fill,coveredGross:'54',coveredQuantity:'9'},row,uncovered],[reservation]),/CASH_COVERAGE_EXCEEDED/)
  })
  await check('SB-08 same-basket instances, atomic included fill, open-order continuation and durable settlement after refresh',async()=>{
    const g=await makeCandidateFixture(`sb-atomic-${randomUUID()}`)
    const a='account-b',p=g.principal.principalId
    const request=async(action:string,payload:unknown,iid?:string,confirmed=false)=>{
      const ctx=await g.repository.read(p,a),instance=listInstances(ctx,p,a).find(i=>i.instanceId===iid)
      return {schemaVersion:'fams.account-command.v2',accountId:a,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
        ...(iid?{instanceId:iid,expectedInstancePolicyVersion:instance?.policyVersion??0}:{}),
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
    }
    const action=async(name:string,payload:unknown,iid?:string,confirmed=false):Promise<any>=>g.service.mutate(g.principal,await request(name,payload,iid,confirmed))
    const commit=async(preview:string,done:string,payload:unknown,iid?:string)=>{
      const d=await action(preview,payload,iid);return action(done,{draftId:d.draft.id},iid,true)
    }
    try{
      await adoptSyntheticLegacySlices(g,'account-a')
      const base=await g.repository.read(p,a),first=listInstances(base,p,a)[0]
      const {policyHash:_h,activatedAt:_a,humanReceiptRef:_r,...core}=base.policy!
      await commit('previewCandidates','confirmCandidates',{expectedCandidateVersion:0,rows:[]})
      const changedIdentity={...core,basketId:'wrong-basket',policyVersion:2}
      await assert.rejects(g.act(a,'previewPolicy',{...changedIdentity,policyHash:hash(changedIdentity),activatedAt:null,humanReceiptRef:null}),/INSTANCE_SCOPE_MISMATCH/)
      const second={...core,policyId:'second-same-basket'}
      await commit('previewPolicy','activatePolicy',{...second,policyHash:hash(second),activatedAt:null,humanReceiptRef:null},'same-basket-second')
      const ctx=await g.repository.read(p,a),instances=listInstances(ctx,p,a)
      const slices=instances.map((instance,index)=>({...base.assignment!.allocations[0],sliceId:`same-basket-slice-${index}`,
        allocatedQuantity:'5',instanceId:instance.instanceId,managedEffectiveFrom:base.snapshot!.asOf}))
      const projection={...ctx,managedSlices:slices,assignment:{...base.assignment!,reason:'synthetic separate instances',allocations:slices.map(({instanceId:_i,managedEffectiveFrom:_m,...s})=>s)}}
      const original=g.sources.evidence.get(`${p}:${a}:${base.policy!.releaseId}`)!
      for(const instance of instances){
        const view=instanceView(projection,instance)
        g.sources.evidence.set(planningEvidenceKey(view),{...structuredClone(original),policyHash:instance.policy.policyHash,
          instanceScope:{instanceId:instance.instanceId,basketId:instance.basketId,policyHash:instance.policy.policyHash,
            snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:'160'}})
      }
      await commit('previewAssignment','confirmAssignment',{sourceSnapshotId:base.snapshot!.snapshotId,reason:'synthetic separate instances',allocations:slices})
      await commit('previewValuation','confirmValuation',{snapshotId:base.snapshot!.snapshotId,asOf:base.snapshot!.asOf,sourceRef:'synthetic',sourceSha256:hash('synthetic'),rows:[{
        holdingId:'holding-1',expectedHoldingVersion:1,assetId:'asset-1',market:'CN',currency:'CNY',marketValue:'60',cnyValue:'60',fxSourceRef:null,
        observedAt:base.snapshot!.asOf,publishedAt:base.snapshot!.asOf,sourceSha256:hash('synthetic')}]})
      const started=await action('startRun',{strategyKey:'industry_etf_rotation_cn'},'same-basket-second')
      let run:any
      for(let i=0;i<100;i++){
        run=(await g.service.getRunV2(g.principal,a,'same-basket-second',started.runId)).run
        if(!['queued','running'].includes(run.status))break
        await new Promise(resolve=>setTimeout(resolve,25))
      }
      assert.equal(run.status,'succeeded',JSON.stringify(run.blockers))
      await action('decidePlan',{runId:run.id,decision:'accepted'},'same-basket-second',true)
      const reservation=(await g.repository.entities<any>(p,a,'reservation'))[0]
      const before=await g.repository.read(p,a),snapshot=structuredClone(before.snapshot!)
      snapshot.snapshotId='atomic-included';snapshot.sourceSetSha256=hash('atomic-included')
      snapshot.holdings[0].quantity='12';snapshot.holdings[0].frozenQuantity='2'
      snapshot.cash.availableAmount='40';snapshot.cash.frozenAmount='48'
      snapshot.pendingOrders=[{orderId:'atomic-order',holdingId:'holding-1',direction:'buy',quantity:'8',amount:'48',status:'partial'}]
      const included={reservationId:reservation.id,legId:'leg-1',instanceId:'same-basket-second',brokerOrderId:'atomic-order',eventId:'atomic-fill-1',
        coverageKind:'included_fill',coveredGross:'12',coveredFee:'0',coveredQuantity:'2',occurredAt:snapshot.asOf,evidenceRef:'synthetic-atomic-fill-1'}
      const open={...included,eventId:'atomic-open',coverageKind:'open_order',coveredGross:'48',coveredQuantity:'8',evidenceRef:'synthetic-open-order'}
      const bundle={snapshot,reconciliation:{rows:[included,open]}}
      const draft=await action('previewFacts',bundle)
      const req=await request('confirmFacts',{draftId:draft.draft.id},undefined,true)
      // Exercise both an early entity write and the final audit write in the same transaction.
      const rowsBefore=await g.client.$queryRawUnsafe<any[]>('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',p)
      for(const failure of ['source-snapshot','audit']){
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(g.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(g.client.$executeRawUnsafe as any)(...args),
          $transaction:work=>g.client.$transaction(tx=>work({$queryRawUnsafe:(q,...args)=>tx.$queryRawUnsafe(q,...args),
            $executeRawUnsafe:(q,...args)=>{
              if((failure==='audit'&&q.startsWith('INSERT INTO PlatformAccountAudit'))
                ||(failure==='source-snapshot'&&q.startsWith('INSERT INTO PlatformAccountEntity')&&args[2]==='source-snapshot'))throw Error('SYNTHETIC_ATOMIC_FAILURE')
              return tx.$executeRawUnsafe(q,...args)
            }})),
        }
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),()=>new Date('2026-11-22T11:00:00Z'),g.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(g.principal,req),/SYNTHETIC_ATOMIC_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await g.repository.read(p,a),before)
        assert.deepEqual(await g.client.$queryRawUnsafe<any[]>('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',p),rowsBefore)
      }
      await g.service.mutate(g.principal,req)
      const after=await g.repository.read(p,a),managed=after.managedSlices!
      assert.equal(managed.find(s=>s.instanceId===first.instanceId)!.allocatedQuantity,'5')
      assert.equal(managed.find(s=>s.instanceId==='same-basket-second')!.allocatedQuantity,'7')
      const saved=await g.repository.entity<any>(p,a,'reservation',reservation.id)
      assert.equal(saved.remainingCash,'48');assert.equal(saved.filledQuantities['leg-1'],'2')
      assert.ok(await g.repository.entity(p,a,'execution-fact',hash(['atomic-fill-1','fill'])))
      const orderOwner:any=await g.repository.entity(p,a,'broker-order-owner',hash('atomic-order'))
      assert.equal(orderOwner.instanceId,'same-basket-second');assert.equal(orderOwner.reservationId,reservation.id)
      const cashRead:any=await g.service.getContextV2(g.principal,a)
      assert.equal(cashRead.sharedCash.usableAmount,'40')
      await g.service.mutate(g.principal,req);assert.deepEqual(await g.repository.read(p,a),after)
      await assert.rejects(action('previewFacts',{...bundle,reconciliation:{rows:[{...included,evidenceRef:'changed'},open]}}),/RECONCILIATION_IDENTITY_CONFLICT/)
      const older={...snapshot,snapshotId:'older',sourceSetSha256:hash('older'),asOf:'2026-11-22T10:59:59Z'}
      await assert.rejects(action('previewFacts',{snapshot:older,reconciliation:{rows:[included,open]}}),/STALE_ACCOUNT_SNAPSHOT/)
      g.setClock(new Date('2026-11-22T11:00:03Z'))
      const fill={reservationId:reservation.id,legId:'leg-1',brokerExecutionId:'atomic-fill-2',eventType:'fill',instrumentId:'asset-1',direction:'buy',
        quantity:'2',grossAmount:'12',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-atomic-fill-2',
        relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      await commit('previewExecution','confirmExecution',fill,'same-basket-second')
      const continued=await g.repository.read(p,a)
      assert.equal(continued.snapshot!.cash.availableAmount,'40');assert.equal(continued.snapshot!.cash.frozenAmount,'36')
      assert.equal(continued.snapshot!.holdings[0].quantity,'14')
      assert.equal(continued.managedSlices!.find(s=>s.instanceId===first.instanceId)!.allocatedQuantity,'5')
      assert.equal(continued.managedSlices!.find(s=>s.instanceId==='same-basket-second')!.allocatedQuantity,'9')
      const next=structuredClone(continued.snapshot!)
      next.snapshotId='atomic-next';next.sourceSetSha256=hash('atomic-next');next.asOf='2026-11-22T11:00:02Z'
      const nextOpen={...continued.cashCoverage!.rows.find(r=>r.coverageKind==='open_order')!,occurredAt:next.asOf,eventId:'next-open'}
      await commit('previewFacts','confirmFacts',{snapshot:next,reconciliation:{rows:[nextOpen]}})
      const afterRefresh=await g.repository.read(p,a)
      assert.deepEqual(afterRefresh.cashCoverage!.consumedFillIds,[])
      const restored=new TwoStrategyApplicationService(new AccountRepository(g.client as unknown as TransactionClient),()=>new Date('2026-11-22T11:00:03Z'),g.sources,'synthetic_control')
      const settled={...fill,brokerExecutionId:'atomic-settle-1',eventType:'settled',occurredAt:'2026-11-22T11:00:03Z',evidenceRef:'synthetic-atomic-settle-1',relatedFillId:'atomic-fill-1'}
      try{
        const d:any=await restored.mutate(g.principal,await request('previewExecution',settled,'same-basket-second'))
        await restored.mutate(g.principal,await request('confirmExecution',{draftId:d.draft.id},'same-basket-second',true))
      }finally{await restored.close()}
      const final=await g.repository.read(p,a)
      assert.equal(final.snapshot!.holdings[0].sellableQuantity,'12');assert.equal(final.snapshot!.holdings[0].frozenQuantity,'2')
      assert.equal(final.snapshot!.cash.availableAmount,'40')
      const retained=await g.repository.entity<any>(p,a,'reservation',reservation.id)
      assert.equal(retained.remainingCash,'36');assert.equal(retained.settledQuantities['leg-1'],'2')
    }finally{await g.close()}
  })
  await check('SB-11 real MCP SDK invokes identical V2 context and enforces account scope',async()=>{
    const server=createTwoStrategyMcpServer(f.principal,f.service)
    const client=new Client({name:'sb-synthetic-sdk',version:'1.0.0'})
    const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair()
    try{
      await server.connect(serverTransport);await client.connect(clientTransport)
      const tools=await client.listTools();assert.ok(tools.tools.some(t=>t.name==='platform_v2_action'))
      const result=await client.callTool({name:'platform_v2_context',arguments:{accountId}})
      const direct=await f.service.getContextV2(f.principal,accountId)
      assert.deepEqual(result.structuredContent,direct)
      const blocked=await client.callTool({name:'platform_v2_context',arguments:{accountId:'foreign-account'}})
      assert.equal(blocked.isError,true)
    }finally{await client.close();await server.close()}
  })
  await check('SB-02 immutable run policy, V1/V2 history separation and stable pagination under new inserts',async()=>{
    const reservation=(await f.repository.entities<any>(f.principal.principalId,accountId,'reservation'))[0]
    const iid=reservation.instanceId
    const archived=await f.service.getRunV2(f.principal,accountId,iid,reservation.runId)
    assert.equal(archived.policyVersion,1);assert.equal(archived.stale,true)
    await assert.rejects(f.service.getRun(f.principal,accountId,reservation.runId),/INSTANCE_CONTEXT_REQUIRES_V2/)
    const legacy:any=await f.service.getHistory(f.principal,accountId)
    assert.ok(legacy.runs.every((run:any)=>!run.instanceId))
    const makeRun=async()=>{
      const result=await act('startRun',{strategyKey:'industry_etf_rotation_cn'},iid)
      for(let i=0;i<100;i++){
        const detail:any=await f.service.getRunV2(f.principal,accountId,iid,result.runId)
        if(!['queued','running'].includes(detail.run.status))return result.runId
        await new Promise(resolve=>setTimeout(resolve,25))
      }
      throw Error('SYNTHETIC_HISTORY_TIMEOUT')
    }
    await makeRun();await makeRun()
    const before:any=await f.service.getHistoryV2(f.principal,accountId,iid,100)
    const first:any=await f.service.getHistoryV2(f.principal,accountId,iid,1)
    assert.ok(first.nextCursor)
    const newer=await makeRun()
    const next:any=await f.service.getHistoryV2(f.principal,accountId,iid,1,first.nextCursor)
    assert.equal(next.runs[0].id,before.runs[1].id)
    assert.notEqual(next.runs[0].id,newer)
    await assert.rejects(f.service.getHistoryV2(f.principal,accountId,iid,2,first.nextCursor),/INVALID_CURSOR/)
  })
  await check('SB-08 matching settlement and partial cancellation never release unsettled fills',async()=>{
    const reservation=(await f.repository.entities<any>(f.principal.principalId,accountId,'reservation'))[0]
    const base={reservationId:reservation.id,legId:'leg-1',instrumentId:'asset-1',direction:'buy',occurredAt:'2026-11-22T11:00:00Z',
      evidenceRef:'synthetic-external-settlement',positionEffectPolicy:'apply',snapshotIncludesExecution:false}
    await confirm('previewExecution','confirmExecution',{...base,brokerExecutionId:'synthetic-cancel',eventType:'cancel',quantity:null,grossAmount:null,feeAmount:null,relatedFillId:null},reservation.instanceId)
    const partial=await f.repository.entity<any>(f.principal.principalId,accountId,'reservation',reservation.id)
    assert.equal(partial.status,'partial');assert.equal(partial.remainingCash,'0')
    const fact={...base,brokerExecutionId:'synthetic-settlement',eventType:'settled',quantity:'2',grossAmount:'12',feeAmount:'0',relatedFillId:'synthetic-partial-fill'}
    await assert.rejects(confirm('previewExecution','confirmExecution',{...fact,relatedFillId:'unrelated'},reservation.instanceId),/SETTLEMENT_FILL_MISMATCH/)
    await confirm('previewExecution','confirmExecution',fact,reservation.instanceId)
    const settled=await f.repository.entity<any>(f.principal.principalId,accountId,'reservation',reservation.id)
    const account=await f.repository.read(f.principal.principalId,accountId)
    assert.equal(settled.status,'settled');assert.equal(account.snapshot!.holdings[0].quantity,'12')
    assert.equal(account.snapshot!.holdings[0].sellableQuantity,'12');assert.equal(account.snapshot!.holdings[0].frozenQuantity,'0')
    assert.equal(account.snapshot!.cash.availableAmount,'88')
    const beforeDuplicate=await f.repository.read(f.principal.principalId,accountId)
    await assert.rejects(confirm('previewExecution','confirmExecution',{...fact,brokerExecutionId:'duplicate-settlement'},reservation.instanceId),/ECONOMIC_FACT_ALREADY_RECORDED/)
    assert.deepEqual(await f.repository.read(f.principal.principalId,accountId),beforeDuplicate)
  })
  await check('SB-01 transaction interruption rolls back confirmed batch and all audit/idempotency rows',async()=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId)
    const {effectiveAt:_oldTime,...candidate}=ctx.candidates!['holding-1']
    const payload={expectedCandidateVersion:ctx.candidateVersion,rows:[{...candidate,reason:'synthetic interrupted edit'}]}
    const draft:any=await act('previewCandidates',payload)
    const request=await command('confirmCandidates',{draftId:draft.draft.id},undefined,true)
    const rawBefore=await f.repository.read(f.principal.principalId,accountId)
    const auditsBefore=await f.client.$queryRawUnsafe<any[]>('SELECT id FROM PlatformAccountAudit WHERE principalId=?',f.principal.principalId)
    const wrapped:TransactionClient={
      $queryRawUnsafe:(...args:any[])=> (f.client.$queryRawUnsafe as any)(...args),
      $executeRawUnsafe:(...args:any[])=> (f.client.$executeRawUnsafe as any)(...args),
      $transaction:work=>f.client.$transaction(tx=>work({
        $queryRawUnsafe:(query,...args)=>tx.$queryRawUnsafe(query,...args),
        $executeRawUnsafe:(query,...args)=>{if(query.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_INJECTED_WRITE_FAILURE');return tx.$executeRawUnsafe(query,...args)},
      })),
    }
    const failing=new TwoStrategyApplicationService(new AccountRepository(wrapped),()=>new Date('2026-11-22T11:00:00Z'),f.sources,'synthetic_control')
    try{await assert.rejects(failing.mutate(f.principal,request),/SYNTHETIC_INJECTED_WRITE_FAILURE/)}finally{await failing.close()}
    assert.deepEqual(await f.repository.read(f.principal.principalId,accountId),rawBefore)
    const auditsAfter=await f.client.$queryRawUnsafe<any[]>('SELECT id FROM PlatformAccountAudit WHERE principalId=?',f.principal.principalId)
    assert.deepEqual(auditsAfter,auditsBefore)
    const commands=await f.client.$queryRawUnsafe<any[]>('SELECT commandKey FROM PlatformAccountCommand WHERE principalId=? AND commandKey=?',f.principal.principalId,request.idempotencyKey)
    assert.equal(commands.length,0)
  })
  await check('SB-02 upgraded single-instance account cannot execute through a stale V1 policy',async()=>{
    await adoptSyntheticLegacySlices(f,'account-a')
    const legacy=await f.service.getReadiness(f.principal,'account-a')
    assert.equal(legacy.currentManualPlanningEligible,false)
    assert.ok(legacy.blockers.includes('INSTANCE_CONTEXT_REQUIRES_V2'))
    await assert.rejects(f.act('account-a','startRun',{strategyKey:'permanent_portfolio'}),/INSTANCE_CONTEXT_REQUIRES_V2/)
    const before=await f.repository.read(f.principal.principalId,'account-a')
    assert.equal(before.snapshot!.holdings[0].quantity,'10')
  })
  await check('SB-13 injected host owns its disposable connection and rejects synthetic normal wiring outside isolation',async()=>{
    const db=new PrismaClient({datasources:{db:{url:'file:/work/candidate/migration.db'}}})
    let closed=false
    const host=await createAccountApplicationHost({database:db as unknown as TransactionClient,closeDatabase:async()=>{await db.$disconnect();closed=true},principals:[],inputKind:'synthetic_control'})
    const app=Fastify()
    try{
      await registerAccountApplication(app,{host,authenticatedGrants:new Map([['synthetic-normal',f.principal]]),entryPolicy:{trustedOrigins:['http://127.0.0.1:4173'],sessionCookieName:'fams_local'}})
      const missing=await app.inject('/api/v1/platform-workflow/v2/capabilities');assert.equal(missing.statusCode,401)
      const tables=await db.$queryRawUnsafe<any[]>('SELECT name FROM sqlite_master WHERE type=\'table\' AND name LIKE \'Platform%\'')
      assert.equal(tables.length,5)
      assert.equal((await app.inject({url:'/api/v1/platform-workflow/v2/capabilities',headers:{origin:'http://127.0.0.1:4173',cookie:'fams_local=synthetic-normal'}})).statusCode,200)
      assert.equal((await app.inject({url:'/api/v1/platform-workflow/v2/capabilities',headers:{origin:'http://evil.invalid',authorization:'Bearer synthetic-normal'}})).statusCode,403)
      assert.equal((await app.inject({url:'/api/v1/platform-workflow/v2/capabilities',headers:{cookie:'fams_candidate=synthetic-normal'}})).statusCode,401)
    }finally{await app.close()}
    assert.equal(closed,true)
    await host.close()
    let registrationClosed=false
    const invalid=Fastify()
    try{await assert.rejects(registerAccountApplication(invalid,{host:{application:f.service,close:async()=>{registrationClosed=true}},authenticatedGrants:new Map(),entryPolicy:{trustedOrigins:['not-an-origin'],sessionCookieName:null}}))}
    finally{await invalid.close()}
    assert.equal(registrationClosed,true)
    let startupClosed=false
    const badDb:TransactionClient={$executeRawUnsafe:async()=>{throw Error('SYNTHETIC_INITIALIZATION_FAILURE')},$queryRawUnsafe:async()=>[] as any,$transaction:async()=>{throw Error('SHOULD_NOT_START_TRANSACTION')}}
    await assert.rejects(createAccountApplicationHost({database:badDb,closeDatabase:async()=>{startupClosed=true},principals:[],inputKind:'synthetic_control'}),/SYNTHETIC_INITIALIZATION_FAILURE/)
    assert.equal(startupClosed,true)
    const original=process.env.FAMS_PLATFORM_CANDIDATE
    process.env.FAMS_PLATFORM_CANDIDATE='0'
    let writes=0
    try{
      const forbidden:TransactionClient={$executeRawUnsafe:async()=>{writes++;return 0},$queryRawUnsafe:async()=>[] as any,$transaction:async()=>{throw Error('SHOULD_NOT_START_TRANSACTION')}}
      await assert.rejects(createAccountApplicationHost({database:forbidden,closeDatabase:async()=>{},principals:[],inputKind:'synthetic_control'}),/SYNTHETIC_SOURCE_REQUIRES_ISOLATION/)
      assert.equal(writes,0)
      const wrong=Fastify()
      try{await assert.rejects(registerAccountApplication(wrong,{host:{application:f.service,close:async()=>{}},authenticatedGrants:new Map(),entryPolicy:{trustedOrigins:[],sessionCookieName:null}}),/SYNTHETIC_SOURCE_REQUIRES_ISOLATION/)}finally{await wrong.close()}
    }finally{process.env.FAMS_PLATFORM_CANDIDATE=original}
  })
  await check('SB contract unknown version, arbitrary fields and instance mismatch rejected', async () => {
    const valid = await command('previewCandidates', {})
    assert.equal(mutationV2Schema.safeParse({ ...valid, schemaVersion: 'fams.account-command.v3' }).success, false)
    assert.equal(mutationV2Schema.safeParse({ ...valid, instanceId: 'illegal-account-instance' }).success, false)
    assert.equal(mutationV2Schema.safeParse({ ...valid, arbitrary: 'unexpected' }).success, false)
    const reservation=(await f.repository.entities<any>(f.principal.principalId,accountId,'reservation'))[0]
    const cancel=await command('cancelRun',{runId:reservation.runId},reservation.instanceId,true)
    cancel.expectedSnapshotVersion=null
    await assert.rejects(f.service.mutate(f.principal,cancel),/VERSION_REQUIRED/)
  })
  await check('SB-07 lock contention is retryable and preserves the original idempotency key',async()=>{
    const current=await f.repository.read(f.principal.principalId,accountId)
    const request=await command('previewCandidates',{expectedCandidateVersion:current.candidateVersion,rows:[]})
    const busy:TransactionClient={
      $queryRawUnsafe:async()=>{throw Error('SHOULD_NOT_READ')},$executeRawUnsafe:async()=>{throw Error('SHOULD_NOT_WRITE')},
      $transaction:async()=>{throw Object.assign(Error('database is locked'),{code:'P2034'})},
    }
    const app=new TwoStrategyApplicationService(new AccountRepository(busy),f.service.clock,f.sources,'synthetic_control')
    const server=Fastify()
    try{
      await registerPlatformWorkflow(server,app,new Map([['busy-token',f.principal]]))
      const failed=await server.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer busy-token'},payload:request})
      assert.equal(failed.statusCode,409);assert.equal(failed.json().code,'ACCOUNT_WRITE_CONFLICT');assert.equal(failed.json().retryable,true)
      const succeeded=await f.service.mutate(f.principal,request),repeated=await f.service.mutate(f.principal,request)
      assert.deepEqual(succeeded,repeated)
    }finally{await server.close();await app.close()}
  })
  await check('SB-03 versioned assignment intervals, atomic correction, owner handoff and zero-quantity closure preserve history',async()=>{
    const g=await makeCandidateFixture(`sb-interval-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    const request=async(action:string,payload:unknown,iid?:string,confirmed=false)=>{
      const ctx=await g.repository.read(p,a),instance=listInstances(ctx,p,a).find(row=>row.instanceId===iid)
      return {schemaVersion:'fams.account-command.v2',accountId:a,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
        ...(iid?{instanceId:iid,expectedInstancePolicyVersion:instance?.policyVersion??0}:{}),
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
    }
    const act=async(action:string,payload:unknown,iid?:string,confirmed=false):Promise<any>=>g.service.mutate(g.principal,await request(action,payload,iid,confirmed))
    const commit=async(preview:string,done:string,payload:unknown,iid?:string)=>{
      const draft=await act(preview,payload,iid);return act(done,{draftId:draft.draft.id},iid,true)
    }
    try{
      const initial=await g.repository.read(p,a),snapshot=structuredClone(initial.snapshot!)
      snapshot.sourceSetSha256=hash('synthetic-cost-facts');snapshot.snapshotId='synthetic-cost-facts';snapshot.holdings[0].costAmount='100'
      await g.previewConfirm(a,'previewFacts','confirmFacts',snapshot)
      const costContext=await g.repository.read(p,a)
      await g.previewConfirm(a,'previewAssignment','confirmAssignment',{...initial.assignment!,sourceSnapshotId:snapshot.snapshotId,
        allocations:initial.assignment!.allocations.map(row=>({...row,expectedHoldingVersion:costContext.snapshot!.holdings[0].version}))})
      const sourceKey=`${p}:${a}:${initial.policy!.releaseId}`,original=g.sources.evidence.get(sourceKey)!
      g.sources.evidence.set(sourceKey,{...original,snapshotHash:hash(costContext.snapshot),risk:{...original.risk,snapshotId:snapshot.snapshotId},
        engineOutput:{...original.engineOutput,inputHash:hash(costContext.snapshot)}})
      await commit('previewCandidates','confirmCandidates',{expectedCandidateVersion:0,rows:[{holdingId:'holding-1',expectedHoldingVersion:2,
        researchCandidates:['dividend_low_vol'],candidateState:'pending_validation',reason:'synthetic original label',sourceLabel:'original holding',securityIdentityStatus:'confirmed'}]})
      await adoptSyntheticLegacySlices(g,a)
      let ctx=await g.repository.read(p,a)
      const economic=hash({snapshot:ctx.snapshot,candidates:ctx.candidates,candidateVersion:ctx.candidateVersion})
      const originalSlice=ctx.managedSlices![0]
      const inputSlice=(quantity:string)=>({...allocationOf(originalSlice),instanceId:originalSlice.instanceId,
        managedEffectiveFrom:originalSlice.managedEffectiveFrom,allocatedQuantity:quantity})
      const assignment=(quantity:string,time:string,reason:string)=>({sourceSnapshotId:ctx.snapshot!.snapshotId,effectiveAt:time,reason,allocations:[inputSlice(quantity)]})
      g.setClock(new Date('2026-11-22T11:00:01Z'))
      const qualifications=new Map(g.sources.qualifications);g.sources.qualifications.clear()
      const draft=await act('previewAssignment',assignment('5','2026-11-22T11:00:01Z','synthetic reduction'))
      assert.deepEqual(await g.repository.read(p,a),ctx)
      const accepted=await request('confirmAssignment',{draftId:draft.draft.id},undefined,true)
      const historyBefore=await g.repository.entities(p,a,'managed-slice-interval')
      const wrapped:TransactionClient={
        $queryRawUnsafe:(...args:any[])=>(g.client.$queryRawUnsafe as any)(...args),$executeRawUnsafe:(...args:any[])=>(g.client.$executeRawUnsafe as any)(...args),
        $transaction:work=>g.client.$transaction(tx=>work({$queryRawUnsafe:(q,...args)=>tx.$queryRawUnsafe(q,...args),$executeRawUnsafe:(q,...args)=>{
          if(q.startsWith('UPDATE PlatformAccountContext'))throw Error('SYNTHETIC_ASSIGNMENT_FAILURE')
          return tx.$executeRawUnsafe(q,...args)
        }})),
      }
      const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),g.service.clock,g.sources,'synthetic_control')
      try{await assert.rejects(broken.mutate(g.principal,accepted),/SYNTHETIC_ASSIGNMENT_FAILURE/)}finally{await broken.close()}
      assert.deepEqual(await g.repository.read(p,a),ctx);assert.deepEqual(await g.repository.entities(p,a,'managed-slice-interval'),historyBefore)
      await g.service.mutate(g.principal,accepted);await g.service.mutate(g.principal,accepted)
      ctx=await g.repository.read(p,a)
      assert.equal(ctx.managedSlices![0].allocatedQuantity,'5')
      assert.equal(hash({snapshot:ctx.snapshot,candidates:ctx.candidates,candidateVersion:ctx.candidateVersion}),economic)
      const intervals:any[]=await g.repository.entities(p,a,'managed-slice-interval')
      assert.equal(intervals.length,1);assert.equal(intervals[0].allocatedQuantity,'10');assert.equal(intervals[0].effectiveTo,'2026-11-22T11:00:01Z')
      const firstInterval=structuredClone(intervals[0])
      await assert.rejects(act('previewAssignment',assignment('4','2026-11-22T11:00:00Z','overlap')),/ASSIGNMENT_INTERVAL_OVERLAP/)
      await assert.rejects(act('previewAssignment',assignment('6','2026-11-22T11:00:01Z','increase without qualification')),/QUALIFICATION_REQUIRED/)
      const stale=await act('previewAssignment',assignment('4','2026-11-22T11:00:01Z','stale draft'))
      const staleRequest=await request('confirmAssignment',{draftId:stale.draft.id},undefined,true)
      g.setClock(new Date('2026-11-22T11:00:02Z'))
      await commit('previewAssignment','confirmAssignment',assignment('3','2026-11-22T11:00:02Z','second reduction'))
      await assert.rejects(g.service.mutate(g.principal,staleRequest),/VERSION_CONFLICT/)
      assert.deepEqual(await g.repository.entity(p,a,'managed-slice-interval',firstInterval.id),firstInterval)
      await assert.rejects(g.client.$transaction(tx=>g.repository.put(tx,p,a,'managed-slice-interval',firstInterval.id,{...firstInterval,allocatedQuantity:'99'})),/IMMUTABLE_HISTORY_CONFLICT/)
      for(const [key,value]of qualifications)g.sources.qualifications.set(key,value)
      const {policyHash:_h,activatedAt:_at,humanReceiptRef:_r,...core}=initial.policy!
      const newCore={...core,policyId:'alternate-same-basket'}
      await commit('previewPolicy','activatePolicy',{...newCore,policyHash:hash(newCore),activatedAt:null,humanReceiptRef:null},'alternate')
      g.setClock(new Date('2026-11-22T11:00:03Z'))
      ctx=await g.repository.read(p,a)
      const moved={...inputSlice('3'),instanceId:'alternate',managedEffectiveFrom:'2026-11-22T11:00:03Z'}
      const proposed={...ctx,managedSlices:[moved],assignment:{sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'owner handoff',allocations:[allocationOf(moved)]}}
      const view=instanceView(proposed,ctx.instances!.alternate),baseEvidence=g.sources.evidence.get(sourceKey)!
      g.sources.evidence.set(planningEvidenceKey(view),{...structuredClone(baseEvidence),policyHash:view.policy!.policyHash,
        instanceScope:{instanceId:'alternate',basketId:view.policy!.basketId,policyHash:view.policy!.policyHash,
          snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:'160'}})
      const beforeOwner=hash(ctx.snapshot)
      await commit('previewAssignment','confirmAssignment',{...proposed.assignment,allocations:[moved],effectiveAt:'2026-11-22T11:00:03Z'})
      ctx=await g.repository.read(p,a)
      assert.equal(ctx.managedSlices![0].instanceId,'alternate');assert.equal(hash(ctx.snapshot),beforeOwner)
      g.setClock(new Date('2026-11-22T11:00:04Z'))
      await commit('previewAssignment','confirmAssignment',{sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'return to unassigned',allocations:[],effectiveAt:'2026-11-22T11:00:04Z'})
      ctx=await g.repository.read(p,a);assert.deepEqual(ctx.managedSlices,[]);assert.equal(ctx.snapshot!.holdings[0].quantity,'10')
      await assert.rejects(act('previewAssignment',{sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'new id cannot overwrite past attribution',
        effectiveAt:'2026-11-22T11:00:04Z',allocations:[{...moved,sliceId:'new-id-backdate',managedEffectiveFrom:'2026-11-22T11:00:00Z'}]}),/ASSIGNMENT_CANNOT_BACKDATE_NEW_OWNER/)
      const missing={...structuredClone(ctx.snapshot!),snapshotId:'missing-positive',sourceSetSha256:hash('missing-positive'),holdings:[]}
      await assert.rejects(act('previewFacts',missing),/HOLDING_CLOSE_RECONCILIATION_REQUIRED/)
      g.setClock(new Date('2026-11-22T11:00:05Z'))
      const closed=structuredClone(ctx.snapshot!)
      closed.snapshotId='closed-authoritative';closed.sourceSetSha256=hash('closed-authoritative');closed.asOf='2026-11-22T11:00:05Z'
      Object.assign(closed.holdings[0],{quantity:'0',sellableQuantity:'0',frozenQuantity:'0',costAmount:null})
      await commit('previewFacts','confirmFacts',closed)
      const closedContext:any=await g.service.getContextV2(g.principal,a)
      assert.equal(closedContext.closedHoldings.length,1);assert.equal(closedContext.closedHoldings[0].holding.costAmount,'100')
      assert.equal(closedContext.closedHoldings[0].holding.quantity,'10')
      assert.deepEqual(closedContext.closedHoldings[0].candidate.researchCandidates,['dividend_low_vol'])
      const sameClosed=await g.repository.read(p,a)
      await commit('previewFacts','confirmFacts',closed)
      assert.deepEqual(await g.repository.read(p,a),sameClosed)
      const afterClosed=await g.repository.read(p,a),removed=structuredClone(afterClosed.snapshot!)
      removed.snapshotId='closed-no-longer-current';removed.sourceSetSha256=hash('closed-no-longer-current');removed.holdings=[]
      await commit('previewFacts','confirmFacts',removed)
      const current:any=await g.service.getContextV2(g.principal,a)
      assert.deepEqual(current.context.snapshot.holdings,[]);assert.equal(current.closedHoldings[0].holding.costAmount,'100')
      const page1:any=await g.service.getAccountHistoryV2(g.principal,a,'assignment',1)
      const page2:any=await g.service.getAccountHistoryV2(g.principal,a,'assignment',1,page1.nextCursor)
      assert.notEqual(page1.rows[0].id,page2.rows[0].id)
      await assert.rejects(g.service.getAccountHistoryV2(g.principal,'foreign','holding'),/ACCOUNT_MISMATCH/)
      const server=Fastify()
      const sdk=createTwoStrategyMcpServer(g.principal,g.service),client=new Client({name:'sb-history-sdk',version:'1'})
      const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair()
      try{
        await registerPlatformWorkflow(server,g.service,new Map([['history-token',g.principal]]))
        const http=await server.inject({url:'/api/v1/platform-workflow/v2/account-history?accountId=account-b&kind=holding',headers:{authorization:'Bearer history-token'}})
        const direct=await g.service.getAccountHistoryV2(g.principal,a,'holding')
        assert.deepEqual(http.json(),direct)
        await sdk.connect(serverTransport);await client.connect(clientTransport)
        const result=await client.callTool({name:'platform_v2_account_history',arguments:{accountId:a,kind:'holding'}})
        assert.deepEqual(result.structuredContent,direct)
        const dto=await server.inject({url:'/api/v1/platform-workflow/accounts',headers:{authorization:'Bearer history-token'}})
        const account=dto.json().accounts.find((row:any)=>row.accountId===a)
        assert.equal(account.v2Required,true);assert.equal(account.context.policy,null)
        assert.deepEqual(Object.keys(account.context).sort(),['revision','snapshotVersion','sliceVersion','policyVersion','snapshot','policy','assignment'].sort())
      }finally{await client.close();await sdk.close();await server.close()}
    }finally{await g.close()}
  })
  await check('SB-07 expiry maintenance is atomic and read-only queries never release submitted, partial or covered obligations',async()=>{
    for(const state of ['manual','startup','next_run','submitted','partial','covered']){
      const g=await makeCandidateFixture(`sb-expiry-${state}-${randomUUID()}`),p=g.principal.principalId,a='account-b'
      try{
        const ready=await acceptSyntheticInstance(g,a)
        const factBase={reservationId:ready.run.id,legId:'leg-1',instrumentId:'asset-1',direction:'buy',
          relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false,occurredAt:'2026-11-22T11:00:00Z'}
        if(state==='submitted'||state==='partial'){
          if(state==='partial')g.setClock(new Date('2026-11-22T11:00:01Z'))
          const fact={...factBase,brokerExecutionId:`expiry-${state}`,eventType:state==='submitted'?'submitted':'fill',
            quantity:state==='partial'?'2':null,grossAmount:state==='partial'?'12':null,feeAmount:state==='partial'?'0':null,
            occurredAt:state==='partial'?'2026-11-22T11:00:01Z':factBase.occurredAt,evidenceRef:`synthetic-expiry-${state}`}
          const d=await ready.command('previewExecution',fact,false,true)
          await ready.command('confirmExecution',{draftId:d.draft.id},true,true)
        }
        if(state==='covered'){
          const ctx=await g.repository.read(p,a),snapshot=structuredClone(ctx.snapshot!)
          snapshot.snapshotId='covered-open';snapshot.sourceSetSha256=hash('covered-open');snapshot.cash.availableAmount='40';snapshot.cash.frozenAmount='60'
          snapshot.pendingOrders=[{orderId:'covered-order',holdingId:'holding-1',direction:'buy',quantity:'10',amount:'60',status:'submitted'}]
          const row={reservationId:ready.run.id,legId:'leg-1',instanceId:ready.instance.instanceId,brokerOrderId:'covered-order',eventId:'covered-order-proof',
            coverageKind:'open_order',coveredGross:'60',coveredFee:'0',coveredQuantity:'10',occurredAt:snapshot.asOf,evidenceRef:'synthetic-covered-order'}
          const d=await ready.command('previewFacts',{snapshot,reconciliation:{rows:[row]}})
          await ready.command('confirmFacts',{draftId:d.draft.id},true)
          assert.equal((await g.repository.entity<any>(p,a,'reservation',ready.run.id)).status,'submitted')
        }
        g.setClock(new Date(Date.parse(ready.run.expiresAt)+1000))
        const before=await g.repository.read(p,a),reservationsBefore=await g.repository.entities(p,a,'reservation')
        const read:any=await g.service.getContextV2(g.principal,a)
        assert.deepEqual(await g.repository.read(p,a),before)
        assert.deepEqual(await g.repository.entities(p,a,'reservation'),reservationsBefore)
        const external=['submitted','partial','covered'].includes(state)
        assert.equal(read.reservationMaintenance.expiredUnsubmittedCount,external?0:1)
        if(external)assert.deepEqual(read.reservationMaintenance.externalObligationIds,[ready.run.id])
        const request={schemaVersion:'fams.account-command.v2',accountId:a,action:'expireReservations',payload:{},payloadSha256:hash({}),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:before.snapshotVersion,expectedSliceVersion:before.sliceVersion,confirmation:null}
        if(state==='manual'){
          await assert.rejects(g.service.mutate({...g.principal,scopes:new Set(['platform:read'])},request),/MCP_SCOPE_REQUIRED/)
          await assert.rejects(g.service.mutate(g.principal,{...request,expectedSnapshotVersion:null}),/VERSION_REQUIRED/)
          const failing:TransactionClient={
            $queryRawUnsafe:(...args:any[])=>(g.client.$queryRawUnsafe as any)(...args),$executeRawUnsafe:(...args:any[])=>(g.client.$executeRawUnsafe as any)(...args),
            $transaction:work=>g.client.$transaction(tx=>work({$queryRawUnsafe:(q,...args)=>tx.$queryRawUnsafe(q,...args),$executeRawUnsafe:(q,...args)=>{
              if(q.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_EXPIRY_FAILURE')
              return tx.$executeRawUnsafe(q,...args)
            }})),
          }
          const broken=new TwoStrategyApplicationService(new AccountRepository(failing),g.service.clock,g.sources,'synthetic_control')
          try{await assert.rejects(broken.mutate(g.principal,request),/SYNTHETIC_EXPIRY_FAILURE/)}finally{await broken.close()}
          assert.deepEqual(await g.repository.entities(p,a,'reservation'),reservationsBefore)
          const result=await g.service.mutate(g.principal,request)
          assert.deepEqual(result.releasedReservationIds,[ready.run.id]);assert.deepEqual(await g.service.mutate(g.principal,request),result)
        }else if(state==='startup')await g.service.recoverInterrupted(g.principal)
        else if(state==='next_run')await ready.command('startRun',{strategyKey:ready.instance.strategyKey},false,true)
        else{
          const result=await g.service.mutate(g.principal,request)
          assert.deepEqual(result.releasedReservationIds,[])
        }
        const after=await g.repository.read(p,a),reservation=await g.repository.entity<any>(p,a,'reservation',ready.run.id)
        assert.equal(hash(after.snapshot),hash(before.snapshot))
        assert.equal(reservation.status,external?(reservationsBefore[0] as any).status:'released')
        const cash:any=await g.service.getContextV2(g.principal,a)
        if(!external){assert.equal(reservation.remainingCash,'0');assert.equal(cash.sharedCash.usableAmount,'100')}
        else{assert.equal(reservation.remainingCash,(reservationsBefore[0] as any).remainingCash);assert.equal(cash.sharedCash.usableAmount,read.sharedCash.usableAmount)}
      }finally{await g.close()}
    }
  })
  await check('SB-08 full V2 sell archives original holding at actual fill time and preserves pending settlement',async()=>{
    const g=await makeCandidateFixture(`sb-close-fill-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    try{
      const ready=await acceptSyntheticInstance(g,a,'sell')
      g.setClock(new Date('2026-11-22T11:00:01Z'))
      const fill={reservationId:ready.run.id,legId:'leg-1',brokerExecutionId:'complete-sale',eventType:'fill',instrumentId:'asset-1',direction:'sell',
        quantity:'10',grossAmount:'60',feeAmount:'1',occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-complete-sale',relatedFillId:null,
        positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      const preview=await ready.command('previewExecution',fill,false,true)
      await ready.command('confirmExecution',{draftId:preview.draft.id},true,true)
      const state:any=await g.service.getContextV2(g.principal,a)
      assert.equal(state.context.snapshot.holdings[0].quantity,'0');assert.deepEqual(state.context.managedSlices,[])
      assert.equal(state.context.snapshot.cash.availableAmount,'100');assert.equal(state.context.snapshot.cash.inTransitAmount,'59')
      assert.equal(state.closedHoldings[0].closedAt,fill.occurredAt);assert.equal(state.closedHoldings[0].holding.quantity,'10')
      assert.equal(state.assignmentHistory[0].allocatedQuantity,'10');assert.equal(state.assignmentHistory[0].effectiveTo,fill.occurredAt)
      g.setClock(new Date('2026-11-22T11:00:02Z'))
      const settled={...fill,brokerExecutionId:'sale-arrived',eventType:'settled',occurredAt:'2026-11-22T11:00:02Z',evidenceRef:'synthetic-sale-arrived',relatedFillId:fill.brokerExecutionId}
      const settlement=await ready.command('previewExecution',settled,false,true)
      await ready.command('confirmExecution',{draftId:settlement.draft.id},true,true)
      const final:any=await g.service.getContextV2(g.principal,a)
      assert.equal(final.context.snapshot.cash.availableAmount,'159');assert.equal(final.context.snapshot.cash.inTransitAmount,'0')
      assert.deepEqual(final.closedHoldings,state.closedHoldings)
      assert.equal((await g.repository.entity<any>(p,a,'reservation',ready.run.id)).status,'settled')
    }finally{await g.close()}
  })
  await check('SB-04 confirmed interval ledger preserves original losses and counts capital, dividends and fees exactly once',async()=>{
    const g=await makeCandidateFixture(`sb-performance-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    const start='2026-11-22T11:00:00Z',end='2026-11-22T11:00:10Z',closeAt='2026-11-22T11:00:20Z',later='2026-11-22T11:00:30Z'
    const source=(name:string)=>({sourceRef:`synthetic-${name}`,sourceSha256:hash(`synthetic-${name}`)})
    const request=async(action:string,payload:unknown,confirmed=false)=>{
      const ctx=await g.repository.read(p,a)
      return {schemaVersion:'fams.account-command.v2',accountId:a,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
    }
    const act=async(action:string,payload:unknown,confirmed=false)=>g.service.mutate(g.principal,await request(action,payload,confirmed)) as Promise<any>
    const commit=async(value:unknown)=>{const draft=await act('previewValuation',value);return act('confirmValuation',{draftId:draft.draft.id},true)}
    try{
      const initial=await g.repository.read(p,a),originalAssignment=structuredClone(initial.assignment!)
      const original=structuredClone(initial.snapshot!)
      original.snapshotId='performance-cost-basis';original.sourceSetSha256=hash('synthetic-cost-basis');original.holdings[0].costAmount='100'
      await g.previewConfirm(a,'previewFacts','confirmFacts',original)
      const imported=await g.repository.read(p,a)
      originalAssignment.sourceSnapshotId=imported.snapshot!.snapshotId
      originalAssignment.allocations.forEach(row=>{row.expectedHoldingVersion=imported.snapshot!.holdings[0].version})
      await g.previewConfirm(a,'previewAssignment','confirmAssignment',originalAssignment)
      const bound=await g.repository.read(p,a),key=`${p}:${a}:${bound.policy!.releaseId}`
      const evidence=structuredClone(g.sources.evidence.get(key)!)
      evidence.snapshotHash=hash(bound.snapshot);evidence.engineOutput.inputHash=hash(bound.snapshot)
      evidence.risk.snapshotId=bound.snapshot!.snapshotId
      g.sources.evidence.set(key,evidence)
      await adoptSyntheticLegacySlices(g,a)
      const ctx=await g.repository.read(p,a),slice=ctx.managedSlices![0],intervalKey=managedIntervalKey(slice,ctx.sliceVersion)
      const endpoint=(at:string,holding:string,cash:string)=>({asOf:at,holdingsValueCny:holding,attributedCashCny:cash,...source(`endpoint-${at}-${holding}-${cash}`)})
      const value=(at:string,amount:string,id:string)=>({snapshotId:ctx.snapshot!.snapshotId,asOf:at,...source(id),rows:[{
        holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY' as const,marketValue:amount,cnyValue:amount,
        observedAt:at,publishedAt:at,sourceSha256:source(`price-${id}`).sourceSha256,fxSourceRef:null}]})
      const period=(to:string,closingHolding:string,closingCash:string)=>({intervalKey,from:slice.intervalFrom??slice.managedEffectiveFrom,to,
        opening:endpoint(start,'60','0'),closing:endpoint(to,closingHolding,closingCash),allAllocationFlowsIncluded:true,
        allocationFlows:[] as Array<{flowId:string;occurredAt:string;direction:'in'|'out';amountCny:string;sourceRef:string;sourceSha256:string}>,
        realizedPnlCny:null,dividendsCny:'0',feesCny:'0'})
      const ledger=(v:ReturnType<typeof value>,id:string,intervals:Array<ReturnType<typeof period>>)=>({ledgerId:id,accountId:a,snapshotId:ctx.snapshot!.snapshotId,
        asOf:v.asOf,valuationSourceSha256:v.sourceSha256,...source(`ledger-${id}`),
        cumulative:{realizedPnlCny:'-12',dividendsCny:'5',feesCny:'1',netExternalFlowsCny:'0'},intervals})
      const opening=value(start,'60','performance-opening')
      await commit({...opening,ledger:ledger(opening,'performance-opening',[period(start,'60','0')])})
      let read:any=await g.service.getContextV2(g.principal,a)
      assert.equal(read.performance.intervals[0].status,'not_applicable')
      assert.equal(read.performance.intervals[0].pnlCny,null)
      assert.equal(read.transition.holdings[0].cumulativeUnrealizedPnl,'-40')
      const capital={flowId:'capital-in-10',occurredAt:'2026-11-22T11:00:05Z',direction:'in' as const,amountCny:'10',...source('capital-in-10')}
      g.setClock(new Date(end))
      const closing=value(end,'50','performance-end'),completed=period(end,'50','14')
      completed.allocationFlows=[capital];completed.dividendsCny='5';completed.feesCny='1'
      const payload={...closing,ledger:ledger(closing,'performance-end',[completed])}
      const before=await g.repository.read(p,a),preview=await act('previewValuation',payload)
      assert.deepEqual(await g.repository.read(p,a),before)
      const confirmation=await request('confirmValuation',{draftId:preview.draft.id},true)
      await g.service.mutate(g.principal,confirmation);await g.service.mutate(g.principal,confirmation)
      read=await g.service.getContextV2(g.principal,a)
      assert.deepEqual(read.context.snapshot,before.snapshot);assert.deepEqual(read.context.managedSlices,before.managedSlices)
      assert.equal(read.context.snapshot.holdings[0].costAmount,'100');assert.equal(read.context.snapshot.cash.availableAmount,'100')
      assert.equal(read.transition.holdings[0].cumulativeUnrealizedPnl,'-50')
      // 50 holdings + 14 attributed cash - 60 opening - 10 capital = -6; do not add 5 or subtract 1 again.
      assert.equal(read.transition.holdings[0].postHandoffPnl,'-6');assert.equal(read.performance.intervals[0].netAllocationCny,'10')
      assert.equal(read.performance.cumulative.realizedPnlCny,'-12');assert.equal(read.performance.twr,null);assert.equal(read.performance.maximumDrawdown,null)
      assert.equal((await g.repository.entities(p,a,'performance-flow')).length,1)
      for(const variant of ['account','interval','opening','closing','duplicate-flow','flow-time','cash','source']as const){
        const bad=structuredClone(payload)
        if(variant==='account')bad.ledger.accountId='account-a'
        if(variant==='interval')bad.ledger.intervals[0].intervalKey=hash('wrong-interval')
        if(variant==='opening')bad.ledger.intervals[0].opening!.asOf='2026-11-21T11:00:00Z'
        if(variant==='closing')bad.ledger.intervals[0].closing!.holdingsValueCny='51'
        if(variant==='duplicate-flow')bad.ledger.intervals[0].allocationFlows.push(capital)
        if(variant==='flow-time')bad.ledger.intervals[0].allocationFlows[0].occurredAt='2026-11-23T11:00:00Z'
        if(variant==='cash')bad.ledger.intervals[0].closing!.attributedCashCny='101'
        if(variant==='source')bad.ledger.valuationSourceSha256=hash('wrong-price-source')
        await assert.rejects(act('previewValuation',bad),/PERFORMANCE_ACCOUNT_MISMATCH|PERFORMANCE_INTERVAL_UNKNOWN|PERFORMANCE_ENDPOINT_MISMATCH|PERFORMANCE_CLOSING_VALUE_MISMATCH|DUPLICATE_PERFORMANCE_FLOW|PERFORMANCE_FLOW_OUTSIDE_INTERVAL|PERFORMANCE_CASH_OVERALLOCATED|PERFORMANCE_SNAPSHOT_MISMATCH/)
      }
      const conflict=structuredClone(payload);conflict.ledger.cumulative.realizedPnlCny='-13'
      const conflicted=await act('previewValuation',conflict)
      await assert.rejects(act('confirmValuation',{draftId:conflicted.draft.id},true),/IMMUTABLE_HISTORY_CONFLICT/)
      assert.equal((await g.service.getContextV2(g.principal,a) as any).performance.cumulative.realizedPnlCny,'-12')
      const retryPayload=structuredClone(payload);retryPayload.ledger.ledgerId='performance-atomic-retry'
      const retryDraft=await act('previewValuation',retryPayload),retryRequest=await request('confirmValuation',{draftId:retryDraft.draft.id},true)
      const beforeFault=await g.repository.read(p,a)
      const faultDb:TransactionClient={
        $queryRawUnsafe:g.client.$queryRawUnsafe.bind(g.client),$executeRawUnsafe:g.client.$executeRawUnsafe.bind(g.client),
        $transaction:work=>g.client.$transaction(async tx=>work({$queryRawUnsafe:tx.$queryRawUnsafe.bind(tx),
          $executeRawUnsafe:async(query:string,...values:any[])=>{
            if(query.startsWith('INSERT INTO PlatformAccountEntity')&&values[2]==='performance-ledger'){
              await tx.$executeRawUnsafe(query,...values);throw Error('INJECTED_PERFORMANCE_AFTER_LEDGER')
            }
            return tx.$executeRawUnsafe(query,...values)
          }})),
      }
      const faulty=new TwoStrategyApplicationService(new AccountRepository(faultDb),()=>new Date(end),g.sources,'synthetic_control')
      try{await assert.rejects(faulty.mutate(g.principal,retryRequest),/INJECTED_PERFORMANCE_AFTER_LEDGER/)}finally{await faulty.close()}
      assert.deepEqual(await g.repository.read(p,a),beforeFault)
      assert.equal(await g.repository.entity(p,a,'performance-ledger','performance-atomic-retry'),null)
      await g.service.mutate(g.principal,retryRequest)
      const changedFlow=structuredClone(payload);changedFlow.ledger.ledgerId='performance-conflicting-flow';changedFlow.ledger.intervals[0].allocationFlows[0].amountCny='11'
      const flowDraft=await act('previewValuation',changedFlow)
      await assert.rejects(act('confirmValuation',{draftId:flowDraft.draft.id},true),/IMMUTABLE_HISTORY_CONFLICT/)
      assert.equal(await g.repository.entity(p,a,'performance-ledger','performance-conflicting-flow'),null)
      const incomplete=structuredClone(payload);incomplete.ledger.ledgerId='performance-missing-flow';incomplete.ledger.intervals[0].allAllocationFlowsIncluded=false
      await commit(incomplete)
      assert.equal((await g.service.getContextV2(g.principal,a) as any).transition.holdings[0].postHandoffPnl,null)
      const missingStart=structuredClone(payload);missingStart.ledger.ledgerId='performance-missing-opening';missingStart.ledger.intervals[0].opening=null as any
      await commit(missingStart)
      assert.equal((await g.service.getContextV2(g.principal,a) as any).transition.holdings[0].postHandoffPnl,null)
      await commit(payload)
      g.setClock(new Date(closeAt))
      const assignment={sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'synthetic reduction without cash or cost mutation',
        effectiveAt:closeAt,allocations:[{...allocationOf(slice),allocatedQuantity:'5',instanceId:slice.instanceId,managedEffectiveFrom:slice.managedEffectiveFrom}]}
      const reduced=await act('previewAssignment',assignment);await act('confirmAssignment',{draftId:reduced.draft.id},true)
      const changed=await g.repository.read(p,a),next=changed.managedSlices![0],newKey=managedIntervalKey(next,changed.sliceVersion)
      g.setClock(new Date(later))
      const last=value(later,'60','performance-later'),closed=structuredClone(completed)
      closed.to=closeAt;closed.closing=endpoint(closeAt,'0','0')
      closed.allocationFlows.push({flowId:'old-interval-exit-64',occurredAt:closeAt,direction:'out',amountCny:'64',...source('old-exit-64')})
      const current={...period(later,'30','7'),intervalKey:newKey,from:next.intervalFrom!,opening:endpoint(closeAt,'25','7'),
        allocationFlows:[{flowId:'new-opening-32',occurredAt:closeAt,direction:'in' as const,amountCny:'32',...source('new-opening-32')}]}
      await commit({...last,ledger:ledger(last,'performance-later',[closed,current])})
      read=await g.service.getContextV2(g.principal,a)
      assert.equal(read.performance.intervals.find((row:any)=>row.intervalKey===intervalKey).pnlCny,'-6')
      assert.equal(read.performance.intervals.find((row:any)=>row.intervalKey===newKey).netAllocationCny,'0')
      assert.equal(read.performance.intervals.find((row:any)=>row.intervalKey===newKey).pnlCny,'5')
      assert.equal(read.transition.holdings[0].postHandoffPnl,'-1');assert.equal(read.transition.holdings[0].cumulativeUnrealizedPnl,'-40')
      assert.deepEqual(read.context.snapshot,before.snapshot)
      const unbound=structuredClone(last);unbound.sourceSha256=hash('different-current-price-source')
      await commit(unbound)
      assert.equal((await g.service.getContextV2(g.principal,a) as any).transition.holdings[0].postHandoffPnl,null)
      const isolated=performanceProjection({...read.context,valuation:{...last,ledger:null}},read.assignmentHistory,
        await g.repository.entities<any>(p,a,'performance-ledger'))
      assert.equal(isolated.holdings[0].pnlCny,'-1')
      // A different source identity at the same instant cannot reuse an old current performance row.
      const drift=performanceProjection({...read.context,valuation:{...unbound,ledger:null}},read.assignmentHistory,
        await g.repository.entities<any>(p,a,'performance-ledger'))
      assert.equal(drift.holdings[0].pnlCny,null)
      assert.equal(performanceProjection({...read.context,valuation:null},read.assignmentHistory,
        await g.repository.entities<any>(p,a,'performance-ledger')).holdings[0].pnlCny,null)
      const twoSlices=structuredClone(read.context),secondSlice={...next,sliceId:'another-managed-slice'}
      twoSlices.managedSlices=[next,secondSlice]
      const secondKey=managedIntervalKey(secondSlice,twoSlices.sliceVersion)
      const oneCash={...structuredClone(current),closing:endpoint(later,'30','70')}
      const otherCash={...structuredClone(oneCash),intervalKey:secondKey,allocationFlows:[]}
      const doubleCash=ledger(last,'performance-double-cash',[oneCash,otherCash])
      assert.throws(()=>validatePerformanceLedger(twoSlices,last,doubleCash,[],new Date(later)),/PERFORMANCE_CASH_OVERALLOCATED/)
      const partial=ledger(last,'performance-partial-cash',[oneCash])
      validatePerformanceLedger(twoSlices,last,partial,[],new Date(later))
      const mixed=performanceProjection({...twoSlices,valuation:{...last,ledger:partial}},[],[ledger(last,'performance-older-cash',[otherCash])])
      assert.equal(mixed.intervals.find(row=>row.intervalKey===secondKey)!.pnlCny,null)
      assert.equal(mixed.holdings[0].pnlCny,null)
      await commit({...last,ledger:ledger(last,'performance-later',[closed,current])})
      const independent=new PrismaClient({datasources:{db:{url:'file:/work/candidate/test.db'}}})
      const application=new TwoStrategyApplicationService(new AccountRepository(independent as unknown as TransactionClient),()=>new Date(later),g.sources,'synthetic_control')
      try{
        const persisted:any=await application.getContextV2(g.principal,a)
        assert.equal(persisted.transition.holdings[0].postHandoffPnl,'-1');assert.equal(persisted.context.snapshot.holdings[0].costAmount,'100')
      }finally{await application.close();await independent.$disconnect()}
      writeFileSync('/work/results/performance-readback.json',JSON.stringify({inputKind:'synthetic_control',snapshotUnchanged:true,originalCost:'100',
        originalUnrealizedPnl:'-40',firstIntervalPnl:'-6',nextIntervalPnl:'5',combinedPostHandoffPnl:'-1',capitalNotProfit:true,
        dividendsAndFeesCountedOnce:true,incompleteReturnsNull:true,sourceDriftReturnsNull:true,independentConnectionReadback:true,executionBoundary},null,2))
    }finally{await g.close()}
  })
  await check('SB-06 source-bound FX validates pair, direction, clock and exact minor-unit conversion',async()=>{
    const ctx=structuredClone(await f.repository.read(f.principal.principalId,accountId)),at=ctx.snapshot!.asOf
    ctx.snapshot!.holdings=ctx.snapshot!.holdings.slice(0,1)
    Object.assign(ctx.snapshot!.holdings[0],{currency:'HKD',market:'HK'})
    const holding=ctx.snapshot!.holdings[0]
    const value=valuationSchema.parse({snapshotId:ctx.snapshot!.snapshotId,asOf:at,sourceRef:'synthetic-hkd-price',sourceSha256:hash('synthetic-hkd-price'),
      rows:[{holdingId:holding.holdingId,expectedHoldingVersion:holding.version,assetId:holding.assetId,market:'HK',currency:'HKD',
        marketValue:'100.27',cnyValue:'91.24',observedAt:at,publishedAt:at,sourceSha256:hash('synthetic-hkd-price'),fxSourceRef:'synthetic-hkd-fx',
        fx:{baseCurrency:'HKD',quoteCurrency:'CNY',direction:'quote_per_base',rate:'0.91',observedAt:at,publishedAt:at,sourceRef:'synthetic-hkd-fx',sourceSha256:hash('synthetic-hkd-fx')}}]})
    validateValuation(ctx,value,new Date(at))
    ctx.valuation=value;ctx.managedSlices=[]
    assert.equal(projectTransition(ctx,f.principal.principalId,accountId).holdings[0].cnyValue,'91.24')
    for(const variant of ['missing','pair','rate','calculation','future','reference']as const){
      const bad=structuredClone(value)
      if(variant==='missing')delete bad.rows[0].fx
      if(variant==='pair')bad.rows[0].fx!.baseCurrency='USD'
      if(variant==='rate')bad.rows[0].fx!.rate='0'
      if(variant==='calculation')bad.rows[0].cnyValue='91.25'
      if(variant==='future')bad.rows[0].fx!.publishedAt='2026-11-23T12:00:00Z'
      if(variant==='reference')bad.rows[0].fxSourceRef='different-fx'
      assert.throws(()=>validateValuation(ctx,bad,new Date(at)),/FX_SOURCE_REQUIRED|VALUATION_FX_MISMATCH|FX_RATE_INVALID|FUTURE_FX/)
    }
    const unknown=structuredClone(value);unknown.rows[0].cnyValue=null;unknown.rows[0].fx=null;unknown.rows[0].fxSourceRef=null
    validateValuation(ctx,unknown,new Date(at));ctx.valuation=unknown
    assert.equal(projectTransition(ctx,f.principal.principalId,accountId).holdings[0].cnyValue,null)
  })
  await check('SB-05 one principal-wide budget counts managed holdings and pending buys without multiplying account ceilings',async()=>{
    const g=await makeCandidateFixture(`sb-global-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    try{
      const ready=await acceptSyntheticInstance(g,a),ctx=await g.repository.read(p,a)
      const live:any=await g.service.getContextV2(g.principal,a,ready.instance.instanceId)
      const budget=live.transition.budgets.find((row:any)=>row.strategyKey==='industry_etf_rotation_cn')
      assert.equal(budget.globalKnownOccupiedCny,'120');assert.equal(budget.globalPendingBuyCny,'60');assert.equal(budget.globalHeadroomCny,'19880')
      const make=(id:string,value:string)=>{
        const copy=structuredClone(ctx)
        copy.snapshot!.accountId=id;copy.valuation!.rows[0].marketValue=value;copy.valuation!.rows[0].cnyValue=value
        copy.managedSlices=copy.managedSlices!.map(row=>({...row,accountId:id}))
        return {accountId:id,context:copy,reservations:[] as Array<{id:string;status:string;remainingCash:string;boundPolicy:{strategyKey:string}}>}
      }
      const first=make('one','12500'),second=make('two','7000')
      first.reservations.push({id:'pending',status:'active',remainingCash:'600',boundPolicy:{strategyKey:'industry_etf_rotation_cn'}})
      let global=projectStrategyBudgets([first,second],p,new Date('2026-11-22T11:00:00Z')).find(row=>row.strategyKey==='industry_etf_rotation_cn')!
      assert.equal(global.globalKnownOccupiedCny,'20100');assert.equal(global.globalExcessCny,'100');assert.equal(global.globalHeadroomCny,'0')
      first.reservations[0].status='settled'
      global=projectStrategyBudgets([first,second],p,new Date('2026-11-22T11:00:00Z')).find(row=>row.strategyKey==='industry_etf_rotation_cn')!
      assert.equal(global.globalKnownOccupiedCny,'19500');assert.equal(global.globalHeadroomCny,'500')
      second.context.valuation=null
      global=projectStrategyBudgets([first,second],p,new Date('2026-11-22T11:00:00Z')).find(row=>row.strategyKey==='industry_etf_rotation_cn')!
      assert.equal(global.globalHeadroomCny,null);assert.ok(global.globalBlockers.includes('GLOBAL_BUDGET_VALUATION_REQUIRED'))
      second.context=structuredClone(first.context);second.context.valuation!.asOf='2026-11-20T11:00:00Z'
      global=projectStrategyBudgets([second],p,new Date('2026-11-22T11:00:00Z')).find(row=>row.strategyKey==='industry_etf_rotation_cn')!
      assert.equal(global.globalHeadroomCny,null)
      const before=await g.repository.read(p,a)
      const readonly={...g.principal,scopes:new Set(['platform:read'])}
      await g.service.getContextV2(readonly,a)
      assert.deepEqual(await g.repository.read(p,a),before)
      await ready.command('cancelRun',{runId:ready.run.id},true,true)
      const high=structuredClone(ctx.valuation!)
      high.rows[0].marketValue='19950';high.rows[0].cnyValue='19950'
      const draft=await ready.command('previewValuation',high)
      await ready.command('confirmValuation',{draftId:draft.draft.id},true)
      const visible:any=await g.service.getContextV2(g.principal,a,ready.instance.instanceId)
      assert.equal(visible.transition.budgets.find((row:any)=>row.strategyKey==='industry_etf_rotation_cn').globalHeadroomCny,'50')
      const next=await ready.command('startRun',{strategyKey:ready.instance.strategyKey},false,true)
      let run:any
      for(let i=0;i<100;i++){
        run=(await g.service.getRunV2(g.principal,a,ready.instance.instanceId,next.runId)).run
        if(!['running','queued'].includes(run.status))break
        await new Promise(resolve=>setTimeout(resolve,20))
      }
      assert.equal(visible.currentManualPlanningEligible,false)
      assert.ok(visible.blockers.includes('STRATEGY_TARGET_CAP_EXCEEDED'))
      assert.equal(run.status,'blocked_external',JSON.stringify(run.blockers));assert.equal(run.advice,null)
      assert.ok(run.blockers.includes('STRATEGY_TARGET_CAP_EXCEEDED'))
      await assert.rejects(ready.command('decidePlan',{runId:run.id,decision:'accepted'},true,true),/PLAN_NOT_ELIGIBLE/)
      assert.equal((await g.repository.entities<any>(p,a,'reservation')).filter(row=>row.status!=='released').length,0)
    }finally{await g.close()}
  })
  await check('SB-10 unknown security can be confirmed as observed holding but never qualifies by its candidate label',async()=>{
    const g=await makeCandidateFixture(`sb-unknown-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    try{
      const before=await g.repository.read(p,a),snapshot=structuredClone(before.snapshot!)
      snapshot.snapshotId='unknown-observation';snapshot.sourceSetSha256=hash('synthetic-unknown-observation')
      snapshot.holdings.push({...snapshot.holdings[0],holdingId:'unknown-security',assetId:'source-unresolved',symbol:'未核证券',
        version:1,quantity:'3',sellableQuantity:null,frozenQuantity:null,costAmount:'50',sourceRef:'synthetic-unknown-holding'})
      const execute=async(action:string,payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(p,a)
        return g.service.mutate(g.principal,{schemaVersion:'fams.account-command.v2',accountId:a,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
      }
      const preview=await execute('previewFacts',snapshot)
      assert.deepEqual(await g.repository.read(p,a),before)
      await execute('confirmFacts',{draftId:preview.draft.id},true)
      const state:any=await g.service.getContextV2(g.principal,a)
      assert.equal(state.context.snapshot.holdings[0].quantity,before.snapshot!.holdings[0].quantity)
      assert.equal(state.context.snapshot.holdings[1].costAmount,'50');assert.equal(state.context.snapshot.cash.availableAmount,before.snapshot!.cash.availableAmount)
      assert.deepEqual(state.observationOnlyHoldings,[{holdingId:'unknown-security',symbol:'未核证券',status:'unverified_security_identity',planningEligible:false}])
      const candidates=await execute('previewCandidates',{expectedCandidateVersion:state.context.candidateVersion??0,rows:[{
        holdingId:'unknown-security',expectedHoldingVersion:1,researchCandidates:['industry_etf_rotation_cn'],candidateState:'candidate',reason:'synthetic observation only',sourceLabel:'未核证券',securityIdentityStatus:'unverified'}]})
      await execute('confirmCandidates',{draftId:candidates.draft.id},true)
      assert.equal((await g.repository.read(p,a)).managedSlices?.some(row=>row.holdingId==='unknown-security')??false,false)
      const instance=listInstances(await g.repository.read(p,a),p,a)[0]
      const observed:any=await g.service.getContextV2(g.principal,a,instance.instanceId)
      assert.equal(observed.currentManualPlanningEligible,false);assert.ok(observed.blockers.includes('INSTRUMENT_METADATA_REQUIRED'))
      assert.equal(observed.transition.holdings.find((row:any)=>row.holdingId==='unknown-security').cnyValue,null)
    }finally{await g.close()}
  })
  await check('SB-11 real loopback HTTP MCP SDK reads, writes, retries and enforces normal-host scope and origin',async()=>{
    const g=await makeCandidateFixture(`sb-http-${randomUUID()}`),p=g.principal.principalId,a='account-b'
    const ready=await acceptSyntheticInstance(g,a)
    const app=Fastify(),endpoint=new URL('http://127.0.0.1:4174/mcp')
    let closed=0
    const host={application:g.service,close:async()=>{closed++;await g.close()}}
    const writeClient=new Client({name:'sb-http-write',version:'1'}),readClient=new Client({name:'sb-http-read',version:'1'})
    const transport=(token:string,origin?:string)=>new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{Authorization:`Bearer ${token}`,...(origin?{Origin:origin}:{})}}})
    try{
      await registerAccountApplication(app,{host,authenticatedGrants:new Map([['http-write',g.principal],['http-read',{...g.principal,scopes:new Set(['platform:read'])}]]),
        entryPolicy:{trustedOrigins:[endpoint.origin],sessionCookieName:null}})
      await app.listen({host:'127.0.0.1',port:4174})
      await writeClient.connect(transport('http-write',endpoint.origin));await readClient.connect(transport('http-read'))
      const tools=await writeClient.listTools();assert.ok(tools.tools.some(row=>row.name==='platform_v2_account_history'))
      const context=await writeClient.callTool({name:'platform_v2_context',arguments:{accountId:a,instanceId:ready.instance.instanceId}})
      assert.deepEqual(context.structuredContent,await g.service.getContextV2(g.principal,a,ready.instance.instanceId))
      const run=await writeClient.callTool({name:'platform_v2_run',arguments:{accountId:a,instanceId:ready.instance.instanceId,runId:ready.run.id}})
      assert.deepEqual(run.structuredContent,await g.service.getRunV2(g.principal,a,ready.instance.instanceId,ready.run.id))
      const request=async(action:string,payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(p,a)
        return {schemaVersion:'fams.account-command.v2',accountId:a,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,instanceId:ready.instance.instanceId,expectedInstancePolicyVersion:1,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const action=async(body:unknown)=>{
        const result=await writeClient.callTool({name:'platform_v2_action',arguments:{request:body}})
        assert.notEqual(result.isError,true,JSON.stringify(result));return result.structuredContent as any
      }
      g.setClock(new Date('2026-11-22T11:00:01Z'))
      const fact={reservationId:ready.run.id,legId:'leg-1',brokerExecutionId:'http-fill',eventType:'fill',instrumentId:'asset-1',direction:'buy',
        quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:'2026-11-22T11:00:01Z',evidenceRef:'synthetic-http-fill',relatedFillId:null,
        positionEffectPolicy:'apply',snapshotIncludesExecution:false}
      const draft=await action(await request('previewExecution',fact))
      const confirmation=await request('confirmExecution',{draftId:draft.draft.id},true)
      const applied=await action(confirmation);assert.deepEqual(await action(confirmation),applied)
      const after=await g.repository.read(p,a)
      assert.equal(after.snapshot!.holdings[0].quantity,'11');assert.equal(after.snapshot!.cash.availableAmount,'94')
      assert.equal((await g.repository.entity<any>(p,a,'reservation',ready.run.id)).remainingCash,'54')
      assert.equal((await g.repository.entities(p,a,'execution-fact')).length,1)
      const read=await readClient.callTool({name:'platform_v2_context',arguments:{accountId:a}})
      const readonlyPrincipal={...g.principal,scopes:new Set(['platform:read'])}
      assert.deepEqual(read.structuredContent,await g.service.getContextV2(readonlyPrincipal,a))
      assert.equal((read.structuredContent as any).platformState.policyConfigurationAvailable,false)
      assert.equal((await g.service.getContextV2(g.principal,a) as any).platformState.policyConfigurationAvailable,true)
      const forbidden=await readClient.callTool({name:'platform_v2_action',arguments:{request:confirmation}})
      assert.equal(forbidden.isError,true);assert.equal((forbidden.structuredContent as Record<string,unknown>)?.code,'MCP_SCOPE_REQUIRED')
      const wrong=await writeClient.callTool({name:'platform_v2_context',arguments:{accountId:'not-granted'}})
      assert.equal(wrong.isError,true);assert.equal((wrong.structuredContent as Record<string,unknown>)?.code,'ACCOUNT_MISMATCH')
      const badAlias=await writeClient.callTool({name:'portfolio_plan_save_decision',arguments:{request:{accountId:a,action:'confirmFacts',payload:{},payloadSha256:hash({}),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:after.snapshotVersion,expectedPolicyVersion:after.policyVersion,expectedSliceVersion:after.sliceVersion,
        confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}}}})
      assert.equal(badAlias.isError,true);assert.equal((badAlias.structuredContent as Record<string,unknown>)?.code,'TOOL_ACTION_MISMATCH')
      for(const [name,headers,pattern,status]of [['missing',{Origin:endpoint.origin},/MCP_BEARER_TOKEN_INVALID/,401],['malicious',{Authorization:'Bearer http-write',Origin:'http://evil.invalid'},/ORIGIN_REFUSED/,403]] as const){
        const client=new Client({name:`sb-http-${name}`,version:'1'})
        try{await assert.rejects(client.connect(new StreamableHTTPClientTransport(endpoint,{requestInit:{headers}})),pattern)}finally{await client.close()}
        const rejected=await fetch(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{"jsonrpc":"2.0","id":1,"method":"ping"}'})
        assert.equal(rejected.status,status);await rejected.body?.cancel()
      }
      const invalid=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer http-write','Content-Type':'application/json',Accept:'application/json, text/event-stream'},
        body:'{"jsonrpc":"2.0","id":1,"method":"ping","method":"tools/list"}'})
      assert.equal(invalid.status,409);await invalid.body?.cancel()
      assert.deepEqual(await g.repository.read(p,a),after)
      writeFileSync('/work/results/http-protocol.json',JSON.stringify({transport:'actual_loopback_http_mcp_sdk',endpoint:endpoint.href,
        inputKind:'synthetic_control',actualFillQuantity:'1',cashAfter:'94',readScopeDenied:true,crossAccountDenied:true,maliciousOriginDenied:true,
        missingBearerDenied:true,duplicateJsonDenied:true,legacyAliasDenied:true,normalDeployment:false,executionBoundary},null,2))
    }finally{await writeClient.close();await readClient.close();await app.close()}
    assert.equal(closed,1)
  })
  await check('SB-11 actual stdio SDK write, persisted reopen, scope and strict framing with child cleanup',async()=>{
    const args=(mode:string)=>['--import','/repo/backend/node_modules/tsx/dist/loader.mjs',
      '/work/candidate/scripts/platform/verify-sb-transition.ts','--stdio-fixture',mode]
    const environment=Object.fromEntries(['PATH','HOME','TMPDIR','NODE_OPTIONS','UV_THREADPOOL_SIZE','RAYON_NUM_THREADS',
      'PRISMA_QUERY_ENGINE_LIBRARY','FAMS_RESEARCH_SANDBOX','FAMS_PLATFORM_CANDIDATE','DATABASE_URL',
      'FAMS_SQLITE_DATABASE_PATH'].flatMap(key=>process.env[key]===undefined?[]:[[key,process.env[key]!]]))
    const connect=async(mode:'write'|'read')=>{
      const transport=new StdioClientTransport({command:'/usr/bin/node',args:args(mode),cwd:'/work/candidate',env:environment,stderr:'pipe'})
      let stderr=''
      transport.stderr?.on('data',chunk=>{stderr+=String(chunk)})
      const client=new Client({name:`sb-stdio-${mode}`,version:'1'})
      const close=async()=>{
        const pid=transport.pid
        await client.close()
        writeFileSync(`/work/results/stdio-${mode}-stderr.log`,stderr)
        assert.ok(pid)
        assert.throws(()=>process.kill(pid!,0),(error:any)=>error.code==='ESRCH')
        const receipt=JSON.parse(readFileSync(`/work/results/stdio-${mode}-cleanup.json`,'utf8'))
        assert.equal(receipt.databaseClosed,true);assert.deepEqual(receipt.executionBoundary,executionBoundary)
      }
      try{await client.connect(transport)}catch(error){await close();throw error}
      return{client,close}
    }
    const account='stdio-account',principal='synthetic-stdio-protocol',at='2026-11-22T11:00:00Z'
    const write=await connect('write')
    let confirmed:any
    try{
      const tools=await write.client.listTools();assert.ok(tools.tools.some(row=>row.name==='platform_v2_action'))
      const before=await write.client.callTool({name:'platform_v2_context',arguments:{accountId:account}})
      assert.equal((before.structuredContent as any).context.snapshot,null)
      const snapshot={schemaVersion:'fams.account-snapshot.v1',snapshotId:'stdio-snapshot',principalId:principal,accountId:account,
        accountGroup:'tonghuashun',currency:'CNY',asOf:at,recordedAt:at,sourceSetSha256:hash('synthetic-stdio-source'),
        holdings:[{holdingId:'stdio-holding',version:1,assetId:'asset-1',symbol:'510300',market:'CN',currency:'CNY',quantity:'10',
          sellableQuantity:'10',frozenQuantity:'0',costAmount:null,sourceRef:'synthetic-stdio-holding',asOf:at}],
        cash:{availableAmount:'100',frozenAmount:'0',inTransitAmount:'0',asOf:at,sourceRef:'synthetic-stdio-cash'},
        pendingOrders:[],confirmedInputReceiptRef:null}
      const action=async(request:unknown)=>{
        const result=await write.client.callTool({name:'platform_v2_action',arguments:{request}})
        assert.notEqual(result.isError,true,JSON.stringify(result));return result.structuredContent as any
      }
      const envelope=(action:string,payload:unknown,confirm=false)=>({schemaVersion:'fams.account-command.v2',accountId:account,
        action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:0,expectedSliceVersion:0,
        confirmation:confirm?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
      const preview=await action(envelope('previewFacts',snapshot))
      confirmed=envelope('confirmFacts',{draftId:preview.draft.id},true)
      const applied=await action(confirmed);assert.deepEqual(await action(confirmed),applied)
      const context=await write.client.callTool({name:'platform_v2_context',arguments:{accountId:account}})
      assert.equal((context.structuredContent as any).context.snapshot.holdings[0].quantity,'10')
      const foreign=await write.client.callTool({name:'platform_v2_context',arguments:{accountId:'another-account'}})
      assert.equal(foreign.isError,true);assert.equal((foreign.structuredContent as Record<string,unknown>)?.code,'ACCOUNT_MISMATCH')
      const unknown=await write.client.callTool({name:'unregistered_order_tool',arguments:{}})
      assert.equal(unknown.isError,true)
    }finally{await write.close()}
    const readonly=await connect('read')
    try{
      const context=await readonly.client.callTool({name:'platform_v2_context',arguments:{accountId:account}})
      assert.equal((context.structuredContent as any).context.snapshot.holdings[0].quantity,'10')
      assert.equal((context.structuredContent as any).context.snapshot.cash.availableAmount,'100')
      const denied=await readonly.client.callTool({name:'platform_v2_action',arguments:{request:confirmed}})
      assert.equal(denied.isError,true);assert.equal((denied.structuredContent as Record<string,unknown>)?.code,'MCP_SCOPE_REQUIRED')
    }finally{await readonly.close()}
    const db=new PrismaClient({datasources:{db:{url:'file:/work/candidate/migration.db'}}})
    try{
      const repo=new AccountRepository(db as unknown as TransactionClient),persisted=await repo.read(principal,account)
      assert.equal(persisted.snapshot?.holdings[0].quantity,'10');assert.equal(persisted.snapshot?.cash.availableAmount,'100')
      assert.equal(persisted.snapshotVersion,1);assert.equal((await repo.entities(principal,account,'execution-fact')).length,0)
    }finally{await db.$disconnect()}
    const raw=spawn('/usr/bin/node',args('raw'),{cwd:'/work/candidate',env:environment,stdio:['pipe','pipe','pipe']})
    let stdout='',stderr=''
    const exited=new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{
      raw.once('error',reject);raw.once('exit',(code,signal)=>resolve({code,signal}))
    })
    const frame=new Promise<string>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('STDIO_FRAME_TIMEOUT')),15000)
      raw.stdout.on('data',chunk=>{stdout+=String(chunk);if(stdout.includes('\n')){clearTimeout(timer);resolve(stdout.split('\n')[0])}})
      raw.once('exit',()=>{clearTimeout(timer);if(!stdout.includes('\n'))reject(Error('STDIO_EXIT_BEFORE_FRAME'))})
      raw.stderr.on('data',chunk=>{stderr+=String(chunk)})
    })
    try{
      raw.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping","method":"tools/list"}\n')
      const reply=JSON.parse(await frame);assert.equal(reply.error.code,-32700)
    }finally{
      raw.stdin.end()
      const timer=setTimeout(()=>raw.kill('SIGTERM'),5000)
      try{const result=await exited;assert.equal(result.code,0)}finally{clearTimeout(timer);writeFileSync('/work/results/stdio-raw-stderr.log',stderr)}
    }
    assert.equal(JSON.parse(readFileSync('/work/results/stdio-raw-cleanup.json','utf8')).databaseClosed,true)
    writeFileSync('/work/results/stdio-protocol.json',JSON.stringify({transport:'actual_child_stdio_mcp_sdk',database:'/work/candidate/migration.db',
      inputKind:'synthetic_control',persistedReopen:true,independentConnectionReadback:true,readScopeDenied:true,crossAccountDenied:true,
      duplicateJsonDenied:true,unregisteredToolDenied:true,childCleanup:true,normalDeployment:false,executionBoundary},null,2))
  })
} finally {
  await f.close()
  mkdirSync('/work/results', { recursive: true })
  writeFileSync('/work/results/sb-component.json', JSON.stringify({ stage: 'S-B', candidate: 'original-C0-Codex-continuation',
    verificationScope:transitionFactsOnly?'transition-shared-kernel-legacy-facts-compatibility-only':platformDeltaOnly?'platform-exit-delta-only':qualificationOnly?'qualification-metadata-delta-only':integrationOnly?'v1.3-role-and-series-application-only':'complete-component-suite',
    completeAffectedRegression:!transitionFactsOnly&&!integrationOnly&&!qualificationOnly&&!platformDeltaOnly,skippedControls,
    inputKind: 'synthetic_engineering_controls_only', checks, realAccountPositive: 'BLOCKED_EXTERNAL',
    completeStageAccepted: false, executionBoundary, overallStatus: checks.some(c => c.status !== 'passed') ? 'failed' : 'passed' }, null, 2))
  if (checks.some(c => c.status !== 'passed')) process.exitCode = 1
}
