import { randomUUID } from 'node:crypto'
import { hash } from '../../src/platform/account-context/contracts.js'
import { transitionEventSchema,transitionPolicySchema } from '../../src/platform/account-context/transitionContracts.js'
import { transitionCashMaterialHash,transitionFillKey,transitionNodeKey } from '../../src/platform/account-context/transitionPlanning.js'
import type { TransitionObligation } from '../../src/platform/account-context/accountTransition.js'
import { listInstances, instanceView } from '../../src/platform/account-context/instances.js'
import { planningEvidenceKey } from '../../src/platform/account-context/industryEtfAdapter.js'
import type { makeCandidateFixture } from './verify-two-strategy-decisions.js'

// This only extends the already-labelled synthetic fixture. It grants no real release qualification.
export async function adoptSyntheticLegacySlices(f:Awaited<ReturnType<typeof makeCandidateFixture>>,accountId:string){
  if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED')
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  const instances=listInstances(ctx,f.principal.principalId,accountId)
  const original=f.sources.evidence.get(`${f.principal.principalId}:${accountId}:${ctx.policy!.releaseId}`)!
  for(const instance of instances){
    const view=instanceView(ctx,instance)
    f.sources.evidence.set(planningEvidenceKey(view),{...structuredClone(original),policyHash:instance.policy.policyHash,
      instanceScope:{instanceId:instance.instanceId,basketId:instance.basketId,policyHash:instance.policy.policyHash,
        snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:original.engineOutput.portfolio?.accountTotal??'160'}})
  }
  const payload={...ctx.assignment!,allocations:ctx.assignment!.allocations.map(s=>({...s,
    instanceId:instances.find(i=>i.basketId===s.basketId&&i.strategyKey===s.strategyKey)!.instanceId,
    managedEffectiveFrom:ctx.snapshot!.asOf}))}
  const command=(action:string,value:unknown,confirmed=false)=>({schemaVersion:'fams.account-command.v2',accountId,action,payload:value,
    payloadSha256:hash(value),idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
    confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
  const preview:any=await f.service.mutate(f.principal,command('previewAssignment',payload))
  await f.service.mutate(f.principal,command('confirmAssignment',{draftId:preview.draft.id},true))
  return instances
}

export async function acceptSyntheticInstance(f:Awaited<ReturnType<typeof makeCandidateFixture>>,accountId='account-b',direction:'buy'|'sell'='buy',accept=true){
  // A positive planning control explicitly confirms the other synthetic account's
  // budget attribution too; unknown attribution anywhere must still block new risk.
  for(const other of f.principal.accountIds)if(other!==accountId){
    const context=await f.repository.read(f.principal.principalId,other)
    if(context.managedSlices===undefined)await adoptSyntheticLegacySlices(f,other)
  }
  const instances=await adoptSyntheticLegacySlices(f,accountId),instance=instances[0]
  const command=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId)
    return f.service.mutate(f.principal,{schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
      expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
      ...(instanceAction?{instanceId:instance.instanceId,expectedInstancePolicyVersion:instance.policyVersion}:{}),
      confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
  }
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  if(direction==='sell'){
    const key=planningEvidenceKey(instanceView(ctx,instance)),evidence=structuredClone(f.sources.evidence.get(key)!)
    evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,direction:'sell',holdingId:'holding-1',allocationSliceId:'slice-1'}))
    evidence.sourceSha256=hash({syntheticControl:'full-sell',legs:evidence.engineOutput.legs})
    f.sources.evidence.set(key,evidence)
  }
  const value={snapshotId:ctx.snapshot!.snapshotId,asOf:ctx.snapshot!.asOf,sourceRef:'synthetic-valuation',sourceSha256:hash('synthetic-valuation'),rows:[{
    holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',marketValue:'60',cnyValue:'60',fxSourceRef:null,
    observedAt:ctx.snapshot!.asOf,publishedAt:ctx.snapshot!.asOf,sourceSha256:hash('synthetic-valuation')}]}
  const valuation=await command('previewValuation',value)
  await command('confirmValuation',{draftId:valuation.draft.id},true)
  const started=await command('startRun',{strategyKey:instance.strategyKey},false,true)
  let run:any
  for(let i=0;i<100;i++){
    run=(await f.service.getRunV2(f.principal,accountId,instance.instanceId,started.runId)).run
    if(!['queued','running'].includes(run.status))break
    await new Promise(resolve=>setTimeout(resolve,25))
  }
  if(run.status!=='succeeded')throw Error(`SYNTHETIC_READY_PLAN_REQUIRED:${run.blockers.join(',')}`)
  if(accept)await command('decidePlan',{runId:run.id,decision:'accepted'},true,true)
  return {instance,run,command}
}

export async function prepareSyntheticTransitionGroup(f:Awaited<ReturnType<typeof makeCandidateFixture>>){
  const accountId='account-b',seed=await acceptSyntheticInstance(f,accountId,'buy',false)
  const send=async(action:string,payload:unknown,confirmed=false,instanceId?:string)=>{
    const ctx=await f.repository.read(f.principal.principalId,accountId)
    return f.service.mutate(f.principal,{schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),
      idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
      ...(instanceId?{instanceId,expectedInstancePolicyVersion:ctx.instances?.[instanceId]?.policyVersion??0}:{}),
      confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
  }
  const secondId='synthetic-functional-second-instance'
  const {policyHash:_hash,activatedAt:_activated,humanReceiptRef:_receipt,...core}=seed.instance.policy
  const secondCore={...core,policyId:'synthetic-functional-second-policy',basketId:'synthetic-functional-second-basket'}
  const configured=await send('previewPolicy',{...secondCore,policyHash:hash(secondCore),activatedAt:null,humanReceiptRef:null},false,secondId)
  await send('activatePolicy',{draftId:configured.draft.id},true,secondId)
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  const instances=[ctx.instances![seed.instance.instanceId],ctx.instances![secondId]],runs:any[]=[]
  const baseline=structuredClone([...f.sources.evidence.values()].find(row=>row.accountId===accountId)!)
  for(const [index,instance] of instances.entries()){
    const view=instanceView(ctx,instance),evidence=structuredClone(baseline)
    evidence.policyHash=instance.policy.policyHash
    evidence.instanceScope={instanceId:instance.instanceId,basketId:instance.basketId,policyHash:instance.policy.policyHash,
      snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:'160'}
    evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,id:'functional-leg-'+index,
      quantity:'5',price:'6',amount:'30',sourceRef:'synthetic-functional-output-'+index}))
    evidence.sourceSha256=hash({syntheticGroup:instance.instanceId,output:evidence.engineOutput})
    f.sources.evidence.set(planningEvidenceKey(view),evidence)
    const started=await send('startRun',{strategyKey:instance.strategyKey},false,instance.instanceId)
    for(let attempt=0;attempt<100;attempt++){
      const run=await f.repository.entity<any>(f.principal.principalId,accountId,'run',started.runId)
      if(run&&!['queued','running'].includes(run.status)){
        if(run.status!=='succeeded')throw Error('SYNTHETIC_GROUP_RUN_REQUIRED:'+JSON.stringify(run.blockers))
        runs.push(run);break
      }
      await new Promise(resolve=>setTimeout(resolve,25))
    }
  }
  if(runs.length!==2)throw Error('SYNTHETIC_GROUP_TIMEOUT')
  const at='2026-11-22T10:00:00Z',source={sourceRef:'synthetic-functional-preconfirmed-funding',
    sourceSha256:hash('synthetic-functional-preconfirmed-funding'),rowId:'preconfirmed-history',asOf:at}
  const policy=transitionPolicySchema.parse({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:'synthetic-ui-implementation',
    templateRefs:[],scope:[{holdingId:'holding-1',roleId:null}],releaseRules:[{ruleId:'functional-release',reasonType:'user_selected_release',
      holdingIds:['holding-1'],maximumQuantity:'2',limitPrice:null,minimumNetProfit:null,...source}],
    fundingBatches:[{batchLocalId:'A',sourceAccountId:accountId,releaseRuleId:'functional-release',
      scope:{kind:'unmanaged_residual',quantity:'2'},purposeId:'synthetic-functional-funding',existingBatchRef:null}],
    runFundingBindings:runs.map((run,index)=>({bindingId:'functional-binding-'+index,instanceId:run.instanceId,
      runId:run.id,runSha256:hash(run),batchLocalId:'A'})),
    targets:[{layer:'implementation',budgetKey:'permanent_portfolio',currency:'CNY',amount:'10',weightPercent:null,priority:null},
      {layer:'implementation',budgetKey:'industry_etf_rotation_cn',currency:'CNY',amount:'100',weightPercent:null,priority:null}],
    cashBufferAmount:null,completionTolerance:null,rules:[],effectiveFrom:at,validUntil:'2026-11-23T00:00:00Z',...source})
  const draft=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
  const adopted=await send('confirmTransitionPolicy',{draftId:draft.draft.id},true),batchRef=adopted.policy.fundingBatches[0].batchRef
  const eventBase={obligationId:'functional-history',legId:'functional-history-leg',brokerNamespace:'synthetic-functional-broker',market:'CN',
    brokerOrderId:'functional-history-order',occurredAt:at,recordedAt:at,currency:'CNY',source}
  const submitted=transitionEventSchema.parse({...eventBase,eventId:'functional-history-submit',eventType:'submitted',quantity:'1'})
  const fill=transitionEventSchema.parse({...eventBase,eventId:'functional-history-fill',eventType:'fill',brokerExecutionId:'functional-history-fill',
    quantity:'1',gross:'81',fee:'1',tax:'0',net:'80'})
  const settled=transitionEventSchema.parse({...eventBase,eventId:'functional-history-settled',eventType:'settled',settlementId:'functional-history-settlement',
    parts:[{settlementPartId:'functional-history-part',fillId:'functional-history-fill',quantity:'1',gross:'81',fee:'1',tax:'0',net:'80'}]})
  if(settled.eventType!=='settled'||fill.eventType!=='fill')throw Error('SYNTHETIC_HISTORY_SHAPE')
  const obligation:TransitionObligation={id:'functional-history',version:1,releaseLegId:'functional-history-leg',planId:'synthetic-preconfirmed-plan',
    policyId:adopted.policy.id,policyVersion:adopted.policy.version,ruleId:'functional-release',expectedHoldingVersion:1,
    sourceRef:source.sourceRef,sourceSha256:source.sourceSha256,accountId,holdingId:'holding-1',assetId:'asset-1',market:'CN',currency:'CNY',
    scope:{kind:'unmanaged_residual',quantity:'1'},nodeKey:transitionNodeKey('holding','holding-1'),acceptedQuantity:'1',withdrawnQuantity:'0',
    createdAt:at,expiresAt:policy.validUntil,fundingBatchRef:batchRef,events:[submitted,fill,settled],
    includedFillIds:[transitionFillKey(fill)],settledFillIds:[transitionFillKey(fill)]}
  const funding=await f.repository.read(f.principal.principalId,accountId)
  const row={kind:'included_settlement' as const,obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:1,
    snapshotId:funding.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,cashLocation:'available' as const,source}
  funding.transitionFactCoverage={snapshotId:funding.snapshot!.snapshotId,sourceSetSha256:funding.snapshot!.sourceSetSha256,cashProof:null,rows:[row]}
  funding.transitionSettlementContinuations=[{row,originReconciliationId:'synthetic-preconfirmed-history',originSnapshotId:row.snapshotId,
    cashMaterialSha256:transitionCashMaterialHash(funding),bridgeSha256:hash(['synthetic-preconfirmed',row,at]),availableAt:at}]
  // Only the immutable past is seeded; previews, decisions and new fills use the actual candidate API.
  await f.client.$transaction(async tx=>{
    await f.repository.put(tx,f.principal.principalId,accountId,'transition-obligation',obligation.id,obligation)
    await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
      JSON.stringify(funding),f.principal.principalId,accountId)
  })
  return {accountId,runs,batchRef,policy:adopted.policy}
}
