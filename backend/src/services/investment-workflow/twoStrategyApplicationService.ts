import { randomUUID } from 'node:crypto'
import {OperationAuditReader,operationAuditQuerySchema} from '../../platform/account-context/operationAudit.js'
import {notifyValidatedOperation,type ValidatedOperation} from '../../platform/account-context/operationDiagnostics.js'
import { z } from 'zod'
import {
  snapshotSchema, assignmentSchema, policySchema, mutationSchema, mutationV2Schema, idSchema,
  hash, fail, executionBoundary, units, decimal, decimalSchema, transitionCashInstant, type Mutation, type MutationV2, type Snapshot, type Policy,
} from '../../platform/account-context/contracts.js'
import { projectAccount } from '../../platform/account-context/project.js'
import { AccountRepository, hasCompleteFactCoverage, type AccountContext, type SqlClient, type TransactionClient } from '../../platform/account-context/repository.js'
import { accountFactSources, evaluatePlanning, projectQualifiedAdvice, emptyPlanningSources, legSchema, planningIdentity, planningDeadline, planningEvidenceKey, validateSnapshotMetadata, type PlanningSources, type PlanningEvidence, type AdviceLeg } from '../../platform/account-context/industryEtfAdapter.js'
import { authorizePlatformAccount } from '../../platform/account-context/accountObservations.js'
import { saveAccountDecisionUsing, saveAccountExecutionFactUsing,findTransitionExecutionFactsUsing } from '../../platform/account-context/ledgerPersistence.js'
import { bridgeInstances, selectInstance, listInstances, instanceView, instanceInputHash,
  candidatesSchema, validateCandidateRows, valuationSchema, validateValuation, validateObservationSnapshot, parseInstancePolicy,
  managedAssignmentSchema, reconciledFactsSchema, factCoverageSchema, validateCashCoverage, researchKeys, type CoverageOrderOwner, type CashCoverage } from '../../platform/account-context/instances.js'
import { projectTransition,projectStrategyBudgets, sharedCash, validateManagedSlices,signedMoney } from '../../platform/account-context/transition.js'
import { allocationOf, planManagedReplacement, requiresManagedQualification, validateHoldingContinuity, closedHoldingRecords,
  type ManagedInterval, type HoldingArchive } from '../../platform/account-context/assignmentHistory.js'
import type { ManagedSlice } from '../../platform/account-context/instances.js'
import type { PerformanceLedger } from '../../platform/account-context/instances.js'
import { performanceProjection,validatePerformanceLedger,performanceFlowIdentity } from '../../platform/account-context/performance.js'
import { intakeSchema, prepareFactsIntake } from '../../platform/account-context/intake.js'
import { validatePpPurchases, type PpPurchaseRequest, type VerifiedPpStage } from '../../platform/account-context/ppStageEvidence.js'
import { projectAccountRisk } from '../../platform/account-context/accountRisk.js'
import { captureSchema,captureLimits,ScopedCaptureReader,type CaptureExtractor } from '../../platform/account-context/capture.js'
import { coordinatedPlanPreviewSchema, coordinatedPlanConfirmSchema, canonicalBudgetKey, roleAllocationSchema,
  type CoordinatedPlanPreview, type CoordinatedLeg, type CoordinationResult,
  type AccountDraft as Draft, type AccountReservation as Reservation, type PerformanceSeriesState,
  type RoleHistoryEntry, type RoleAllocationSet, type LegacyPairingEvidence } from '../../platform/account-context/coreSwingContracts.js'
import { prepareRoleAllocation, validateRoleAllocation, projectRoleAllocation, roleAllocationContentHash } from '../../platform/account-context/roleAllocation.js'
import { validatePerformanceSeries, performanceSeriesContentHash, buildPlatformPerformance } from '../../platform/account-context/performanceSeries.js'
import { ActualPerformanceError } from '../strategy/actualPerformanceContracts.js'
import { checkQuoteEvidence,ETF_QUOTE_MAX_AGE_MS } from '../market-data/quoteEvidence.js'
import { coordinateManualPlan } from '../../platform/account-context/planCoordination.js'
import { buildLegacyPairingLedger, evaluateLegacyOverlay } from '../../platform/account-context/volatilityAdapter.js'
import { projectAccountTransition, projectTransitionWorkspaces,
  type TransitionPolicyRecord, type TransitionManagement, type TransitionFundingBatch,
  type TransitionFundingBinding, type TransitionObligation, type TransitionPlanStep,
  type TransitionStoredPlan,type TransitionTransferRecord,type TransitionTransferLink,type TransitionRunProvenance,
  type TransitionDependencyRef, type IndependentFundingRelease, type IndependentFundingProvenance,type TransitionDirective,type LotAllocationProof,
  restrictAccountTransitionOutput,type TransitionProfitChoice,type TransitionRealizedCostChoice,type TransitionExternalSpendChoice,
  type TransitionExternalPaymentChoice,type TransitionContinuityChoice,type TransitionTransferChoice } from '../../platform/account-context/accountTransition.js'
import { transitionPayloadSchemas, transitionPolicySchema, transitionEventSchema,transitionFundingRefSchema,
  independentFundingSelectionSchema, independentFundingClaimSchema,externalSpendClaimSchema,externalPaymentSourceSchema,
  transferAvailabilityContinuitySchema,type TransferAvailabilityContinuity,
  type ExternalPaymentSource,type ExternalSpendClaim, type TransitionPolicy,
  type TransitionReconciliation, type TransitionScope,type TransitionEvent,type LotProfitClaim,type FundingBatchRef,type TransitionSelection,type IndependentFundingClaim } from '../../platform/account-context/transitionContracts.js'
import { fundingFamilyKey,resolveTransitionRunFunding,assertTransitionFundingPredecessor,
  foldTransitionDirectives,transitionDirectionBlockers,
  compileLotCatalog,selectLotParts,validateLotProfitClaim,validateSharedLotParts,heldLotParts,reservationLotSource,currentRealizedLotProofs,type LotAllocationUse,
  transferFundingSnapshotPin,validateTransferFundingOrigin,validateTransferFundingFragments,
  confirmedTransitionBatchSettlements,sliceFundingPartIntervals,allocateSourceFundingParts,type ConfirmedFundingSettlementPart,
  prepareTransitionPpBridges,validateTransitionPpAllocation,type TransitionPpBridgeInput,
  independentFundingOriginKey, projectIndependentFundingCapacity,
  transitionFundingSeedIdentity,assertTransitionFundingSeedIdentity,transitionFundingRulesDigest,projectTransitionBatchFunding,projectConfirmedTransitionFunding,
  transitionFundingRuleKeys,transitionFundingRulesOverlap,transitionLastInTransitAt,fundingLocalDate,
  type TransitionFundingUse, foldTransitionObligation, transitionObligationQuantity, transitionQuantityNodes,
  transitionNodeKey, releaseScopeNode, resolveReleaseFundingBatch, validateTransitionSellRequests,
  mergeTransitionEvents,transitionEventIdentity,transitionEventEconomicHash,transitionReconciliationMaterialHash,
  transitionTransferPartKey,activeTransitionTransferParts,projectTransitionCash,
  transitionFillKey,transitionFillCovered,transitionSettlementPartsConsistent,
  transitionCashMaterialHash,transitionCashConsumptionKey,compareTransitionCashInstants,transitionCashFactEligible,transitionCashProofRowKey,transitionTransferCoverage,transitionTransferCorrectionClaim,transitionAvailabilityClaim,projectTransitionConstraints,
  type QuantityObligation,type SellableCoverage } from '../../platform/account-context/transitionPlanning.js'

type CoordinatedParent={id:string;principalId:string;accountId:string;request:CoordinatedPlanPreview;
  coordination:CoordinationResult;decision:'accepted'|'rejected'|'modified';reason:string;
  confirmedAt:string;childReservationIds:string[];executionBoundary:typeof executionBoundary}
const publicReservation = ({ ppPurchases: _ppPurchases, ...reservation }: Reservation) => reservation
type LotAwareReservation=Reservation&{lotAllocationProofs?:Array<{legId:string;proof:LotAllocationProof}>;realizedLotProofs?:LotAllocationProof[]}
type LotLegSource=Pick<CoordinatedLeg,'roleId'|'sourceRef'|'sourceSha256'|'sourceLegId'|'lotRef'>
export const coordinatedLegIdentity=(leg:CoordinatedLeg)=>hash([leg.instanceId,leg.sourceKind,leg.roleId,
  leg.sourceSha256,leg.sourceLegId,leg.parentOrderId,leg.lotRef])

function platformPerformanceFailure(error:unknown):never{
  if(error instanceof ActualPerformanceError){
    const reason=error.details?.reason
    const code=typeof reason==='string'&&/^[A-Z][A-Z0-9_]+$/.test(reason)?reason:error.code
    throw new Error(code,{cause:error})
  }
  throw error
}
function validateSeriesInput(...args:Parameters<typeof validatePerformanceSeries>){
  try{return validatePerformanceSeries(...args)}catch(error){return platformPerformanceFailure(error)}
}

export type PlatformPrincipal = { principalId: string; accountIds: ReadonlySet<string>; scopes: ReadonlySet<string> }
export type PlatformResult = {
  schemaVersion: string; status: string; principalId: string; accountId: string;
  runId: string | null; operationId: string | null; blockers: string[];
  executionBoundary: typeof executionBoundary; [key: string]: unknown
}
const referenceSchema = z.object({ draftId: idSchema }).strict()
const economic = new Set(['confirmFacts', 'activatePolicy', 'confirmAssignment', 'decidePlan', 'confirmExecution'])
const runSchema = z.object({ strategyKey: z.enum(['permanent_portfolio', 'industry_etf_rotation_cn']),
  transitionFundingRef:transitionFundingRefSchema.optional(), independentFundingRef:independentFundingSelectionSchema.optional(),
}).strict().refine(value=>!(value.transitionFundingRef&&value.independentFundingRef),'FUNDING_SELECTION_CONFLICT')
type FundingBudgetInput=Parameters<typeof projectTransitionBatchFunding>[0]&{confirmedParts?:ReadonlyMap<string,ConfirmedFundingSettlementPart>}
const projectFundingBudget=(input:FundingBudgetInput)=>input.confirmedParts
  ?projectConfirmedTransitionFunding(input,input.confirmedParts):projectTransitionBatchFunding(input)
const fundingBudgetRules=(input:FundingBudgetInput)=>[...input.rules,...(input.additionalRuleScopes??[]).flatMap(scope=>scope.rules)]
const withFundingUses=(input:FundingBudgetInput,uses:readonly TransitionFundingUse[]):FundingBudgetInput=>({...input,uses,
  ...(input.additionalRuleScopes?{additionalRuleScopes:input.additionalRuleScopes.map(scope=>({...scope,
    uses:uses.filter(row=>row.accountId===input.context.snapshot?.accountId)}))}:{})})
type FundingDependency = { reference:TransitionDependencyRef; budgetInput:FundingBudgetInput|null;
  independentBudget?:{resourceKey:string;availableAmount:string;requiredAmount:string};ppBridgeInput?:TransitionPpBridgeInput }
const runRefSchema = z.object({ runId: idSchema }).strict()
const decisionSchema = z.object({ runId: idSchema, decision: z.enum(['accepted', 'rejected', 'modified']), legs: z.array(legSchema).optional() }).strict()
export type PlatformRun = {
  id: string; operationId: string; status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'blocked_external'
  contextHash: string; strategyKey: string; createdAt: string; completedAt: string | null; expiresAt: string | null
  progress: { phase: string; completedUnits: number; totalUnits: number }; blockers: string[]
  advice: ReturnType<typeof projectQualifiedAdvice> | null
  decisionStatus?: 'accepted' | 'rejected' | 'modified'
  planningIdentity: string | null
  instanceId?: string; basketId?: string; releaseId?: string; boundPolicy?: Policy
  sourceSnapshotId?:string|null;sourceSnapshotHash?:string|null;sourceDataAsOf?:string|null;sourceSliceHash?:string|null;sourceSnapshotVersion?:number;sourceSliceVersion?:number
  fundingProvenance?:TransitionRunProvenance
  independentFundingProvenance?:IndependentFundingProvenance
  transitionDependencyRef?:TransitionDependencyRef
}

const executionSchema = z.object({
  reservationId: idSchema.nullable(), legId: idSchema.nullable(), brokerExecutionId: idSchema,
  eventType: z.enum(['submitted', 'fill', 'cancel', 'settled']), instrumentId: idSchema,
  direction: z.enum(['buy', 'sell']), quantity: decimalSchema.nullable(),
  grossAmount: decimalSchema.nullable(), feeAmount: decimalSchema.nullable(),
  occurredAt: z.string().datetime({ offset: true }), evidenceRef: z.string().min(1).max(4096),
  relatedFillId: idSchema.nullable(),
  positionEffectPolicy: z.enum(['apply', 'record_only']), snapshotIncludesExecution: z.boolean(),
}).strict()
type ExecutionFact = z.infer<typeof executionSchema>
const storedExecutionHash=(fact:ExecutionFact&{id?:string})=>{
  const {id,...stored}=fact
  if(id!==undefined&&id!==hash([fact.brokerExecutionId,fact.eventType]))fail('EXTERNAL_SPEND_FACT_MISMATCH')
  return hash(stored)
}
type ExternalSpendAttribution={key:string;factId:string;ref:string;sha256:string;claim:ExternalSpendClaim;
  mappingSha256:string;use:TransitionFundingUse|null;independentResourceKey:string|null;confirmedAt:string}
type ExternalSpendAlias=NonNullable<ExternalSpendClaim['coverageAliases']>[number]
type ExternalSpendAliasContinuation={attributionKey:string;mappingSha256:string;ref:string;sha256:string;
  claim:ExternalSpendClaim;aliases:ExternalSpendAlias[];confirmedAt:string}
type ConfirmedExternalSpend=ExternalSpendAttribution&{receiptId:string;receiptIds:string[];effectiveCoverageAliases:ExternalSpendAlias[]}
type ExternalPaymentInclusion={factId:string;factSourceHash:string;storedFactSha256:string;economicFillKey:string;
  source:ExternalPaymentSource['source'];payment:ExternalPaymentSource['payment'];confirmedAt:string}
type ConfirmedPaymentInclusion=ExternalPaymentInclusion&{receiptId:string;economicCutAt:string}
type TransitionFactFill={obligationId:string;releaseLegId:string;holdingId:string;assetId:string;
  scope:TransitionScope;quantity:string;occurredAt:string;evidenceRef:string}
const snapshotMaterial=(value:Snapshot)=>hash({principalId:value.principalId,accountId:value.accountId,accountGroup:value.accountGroup,
  currency:value.currency,asOf:value.asOf,cash:value.cash,pendingOrders:value.pendingOrders,
  holdings:value.holdings.map(({version:_version,...holding})=>holding)})

function historyPage<T extends {id:string}>(runs:T[],scope:string,limit:number,cursor:string|null){
  if(!Number.isInteger(limit)||limit<1||limit>100)fail('INVALID_PAGE_SIZE')
  let offset=0,head=runs[0]?.id??null
  if(cursor){
    try{
      const value=JSON.parse(Buffer.from(cursor,'base64url').toString())
      if(value.scope!==scope||value.limit!==limit||!Number.isSafeInteger(value.offset)||value.offset<0||typeof value.head!=='string')fail('INVALID_CURSOR')
      const index=runs.findIndex(run=>run.id===value.head)
      if(index<0)fail('INVALID_CURSOR')
      runs=runs.slice(index);offset=value.offset;head=value.head
    }catch{fail('INVALID_CURSOR')}
  }
  return {runs:runs.slice(offset,offset+limit),nextCursor:runs.length>offset+limit
    ?Buffer.from(JSON.stringify({scope,limit,head,offset:offset+limit})).toString('base64url'):null}
}

function legacyContext(ctx:AccountContext,principalId:string,accountId:string){
  if(!ctx.instances)return {context:ctx,blockers:[] as string[]}
  const instance=selectInstance(ctx,principalId,accountId)
  const {instanceId:_id,cashCoverage:_coverage,...context}=instanceView(ctx,instance)
  const advanced=ctx.managedSlices!==undefined||instance.policyVersion!==ctx.policyVersion||instance.policy.policyHash!==ctx.policy?.policyHash
  return {context,blockers:advanced?['INSTANCE_CONTEXT_REQUIRES_V2']:[]}
}

export class TwoStrategyApplicationService {
  private operationAuditReader:OperationAuditReader
  private scheduled = new Map<string, ReturnType<typeof setTimeout>>()
  private inFlight = new Set<Promise<unknown>>()
  constructor(readonly repository: AccountRepository, readonly clock: () => Date = () => new Date(), readonly sources: PlanningSources = emptyPlanningSources(), readonly inputKind: 'unverified' | 'synthetic_control' | 'authorized_archive' = 'unverified') {
    this.operationAuditReader=new OperationAuditReader(repository,clock)
  }

  async getOperationAudit(principal:PlatformPrincipal,raw:unknown){
    const query=operationAuditQuerySchema.parse(raw)
    this.authorize(principal,query.accountId)
    return this.operationAuditReader.read(principal.principalId,query)
  }

  authorize(principal: PlatformPrincipal, accountId: string, write = false) {
    authorizePlatformAccount(principal, accountId, write)
  }

  private snapshotReader(tx:SqlClient){
    const db:TransactionClient={
      $queryRawUnsafe:tx.$queryRawUnsafe.bind(tx),$executeRawUnsafe:tx.$executeRawUnsafe.bind(tx),
      $transaction:work=>work(tx),
    }
    return new TwoStrategyApplicationService(new AccountRepository(db,this.clock),this.clock,this.sources,this.inputKind)
  }

  private async restrictOutputUsing<T extends Record<string,unknown>>(principal:PlatformPrincipal,value:T):Promise<T>{
    const links=new Set<string>(),parts=new Set<string>()
    const walk=(input:unknown)=>{
      if(Array.isArray(input)){for(const row of input)walk(row);return}
      if(!input||typeof input!=='object')return
      for(const [key,row]of Object.entries(input)){
        if((key==='transferLinkIds'||key==='transferPartKeys')&&Array.isArray(row))
          for(const id of row)if(typeof id==='string')(key==='transferLinkIds'?links:parts).add(id)
        if(key==='transitionTransferCoverage'&&Array.isArray(row))for(const item of row){
          if(typeof item?.partKey==='string')parts.add(item.partKey)
          if(typeof item?.linkId==='string')links.add(item.linkId)
        }
        if(key==='importedFunding'&&row&&typeof row==='object'&&'links'in row&&Array.isArray(row.links))
          for(const item of row.links)if(typeof item?.id==='string')links.add(item.id)
        walk(row)
      }
    }
    walk(value)
    if(links.size||parts.size){
      const state=await this.transitionTransferState(principal,this.repository.db)
      const unavailable=[...links].some(id=>{
        const row=state.links.find(link=>link.id===id)
        return !row||!principal.accountIds.has(row.sourceAccountId)||!principal.accountIds.has(row.targetAccountId)
      })||[...parts].some(id=>{
        const row=state.parts.find(part=>part.id===id)?.part
        return !row||!principal.accountIds.has(row.accountId)
          ||row.counterpartyAccountId!==null&&!principal.accountIds.has(row.counterpartyAccountId)
      })
      if(unavailable)return restrictAccountTransitionOutput({...value,
        redaction:{status:'source_unavailable',reason:'CURRENT_READ_SCOPE_REQUIRED',canonicalPayloadAvailable:false}},principal.accountIds)
    }
    return restrictAccountTransitionOutput(value,principal.accountIds)
  }

  async getTransitionWorkspaces(principal: PlatformPrincipal) {
    if (!principal.scopes.has('platform:read')) fail('MCP_SCOPE_REQUIRED')
    const accounts = await this.repository.accounts(principal.principalId)
    const known = new Set([...(this.sources.knownAccounts?.get(principal.principalId) ?? []),
      ...accounts.map(row => row.accountId), ...principal.accountIds])
    return { ...projectTransitionWorkspaces(principal.principalId, principal.accountIds,
      (this.sources.accountBindings ?? []).filter(row => row.validUntil > this.clock().getTime()), accounts, known),
      principalId: principal.principalId, executionBoundary }
  }

  async getTransition(principal: PlatformPrincipal, accountId: string) {
    this.authorize(principal, accountId)
    return this.restrictOutputUsing(principal,await this.repository.transaction(tx=>this.snapshotReader(tx).getTransitionUsing(principal,accountId)))
  }

  private transitionProjection(ctx:AccountContext,policy:TransitionPolicyRecord|null,accountId:string,at:Date){
    const stages=[...(this.sources.verifiedPlanning?.values()??[])].flatMap(value=>
      value.pp&&value.useValidUntil>at.getTime()&&value.scope.principalId===ctx.snapshot?.principalId
        &&value.scope.accountId===accountId?[value.pp]:[])
    return projectAccountTransition(ctx,policy,accountId,at,stages)
  }

  private async getTransitionUsing(principal: PlatformPrincipal, accountId: string) {
    const ctx = await this.repository.read(principal.principalId, accountId)
    const policy = ctx.transitionManagement?.activePolicyId
      ? await this.repository.entity<TransitionPolicyRecord>(principal.principalId, accountId, 'transition-policy', ctx.transitionManagement.activePolicyId)
      : null
    const currentPlan = ctx.transitionManagement?.planHeadId
      ? await this.repository.entity<TransitionStoredPlan>(principal.principalId, accountId, 'transition-plan', ctx.transitionManagement.planHeadId) : null
    const obligations = await this.repository.entities<TransitionObligation>(principal.principalId, accountId, 'transition-obligation')
    const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation')
    const projected=this.transitionProjection(ctx,policy,accountId,this.clock())
    const fundingChoices=await this.transitionProfitChoicesUsing(principal,accountId,ctx,policy,this.repository.db)
    const selections:Array<TransitionPlanStep['selection']>=fundingChoices.flatMap(choice=>choice.lockedInput?[choice.lockedInput]:[])
    for(const batch of policy?.policy.fundingBatches??[]){
      const rule=policy!.policy.releaseRules.find(row=>row.ruleId===batch.releaseRuleId)
      if(!rule||rule.reasonType==='profit_release'||rule.holdingIds.length!==1)continue
      const holding=ctx.snapshot?.holdings.find(row=>row.holdingId===rule.holdingIds[0])
      const ref=policy!.fundingBatches.find(row=>row.batchLocalId===batch.batchLocalId)?.batchRef
      if(!holding||!ref)continue
      selections.push({kind:'release',stepId:'next-'+hash([policy!.id,batch.batchLocalId,holding.holdingId]).slice(0,24),
        holdingId:holding.holdingId,expectedHoldingVersion:holding.version,scope:batch.scope,
        ruleId:rule.ruleId,quantity:batch.scope.quantity,limitPrice:rule.limitPrice,reasonType:rule.reasonType,fundingBatchRef:ref})
    }
    for(const row of projected.comparison?.rows??[]){
      if(row.layer==='implementation'&&policy?.policy.selectedStage&&row.direction==='increase'&&row.differenceAmount!==null)
        selections.push({kind:'funding_intent',stepId:'next-'+row.id,
        dependsOnStepIds:[],targetBudgetKey:row.budgetKey,amount:row.differenceAmount,currency:row.currency,
        comparisonRef:{rowId:row.id,basisSha256:hash(row)}})
    }
    const preparedSteps:TransitionPlanStep[]=[]
    if(policy)for(const selection of selections){
      try{preparedSteps.push(...(await this.prepareTransitionSteps(principal,accountId,this.repository.db,ctx,policy,[selection])).steps)}
      catch(error){preparedSteps.push({stepId:selection.stepId,selection,readiness:'blocked',
        blockers:[error instanceof Error?error.message:'TRANSITION_SELECTION_REQUIRED'],
        dependsOnStepIds:'dependsOnStepIds'in selection?selection.dependsOnStepIds:[],fundingBatchRef:null,evidenceSha256:null})}
    }
    const nextActions:Array<{id:string;label:string;readiness:string;blockers:string[];selection:TransitionPlanStep['selection']|null;
      source:{policyId:string|null;snapshotVersion:number;planHeadVersion:number}}>=preparedSteps.map(step=>({
      id:step.stepId,label:step.selection.kind==='release'?'核对已确认批次的存量释放':'核对目标差额的资金去向意向',
      readiness:step.readiness,blockers:step.blockers,selection:step.selection,
      source:{policyId:policy?.id??null,snapshotVersion:ctx.snapshotVersion,planHeadVersion:projected.planHeadVersion}}))
    for(const obligation of obligations){
      const progress=foldTransitionObligation(obligation.acceptedQuantity,obligation.withdrawnQuantity,obligation.events,
        new Set(obligation.includedFillIds),new Set(obligation.settledFillIds))
      if(!progress.closed)nextActions.push({id:'reconcile-'+obligation.id,
        label:`核对 ${obligation.holdingId}：未提交 ${progress.unsubmittedQuantity}、待成交 ${progress.openQuantity}、已成交 ${progress.filledQuantity}；继续核对净到账`,
        readiness:'conditional',blockers:progress.blockers.length?progress.blockers:['AUTHORITATIVE_EXECUTION_OR_SETTLEMENT_REQUIRED'],selection:null,
        source:{policyId:policy?.id??null,snapshotVersion:ctx.snapshotVersion,planHeadVersion:projected.planHeadVersion}})
    }
    if(!nextActions.length){
      const missing=[...new Set(projected.comparison?.rows.flatMap(row=>row.blockers)??[])]
      nextActions.push({id:'review-account',label:policy?'核对当前差额及所需持仓、费用和穿透资料':'先确认账户过渡政策',
        readiness:'conditional',blockers:!policy?['TRANSITION_POLICY_REQUIRED']:missing.length?missing:['TRANSITION_SELECTION_REQUIRED'],
        selection:null,source:{policyId:policy?.id??null,snapshotVersion:ctx.snapshotVersion,planHeadVersion:projected.planHeadVersion}})
    }
    return { ...projected, principalId: principal.principalId,nextActions,
      sharedCash:await this.transitionCashUsing(principal,accountId,ctx,reservations),
      directives:await this.transitionDirectivesUsing(principal,accountId,ctx),
      fundingChoices,
      realizedCostChoices:await this.transitionRealizedCostChoicesUsing(principal,accountId,ctx,obligations,reservations,this.repository.db),
      externalSpendChoices:await this.transitionExternalSpendChoicesUsing(principal,accountId,ctx,this.repository.db),
      externalPaymentChoices:await this.transitionExternalPaymentChoicesUsing(principal,accountId,ctx,this.repository.db),
      transferContinuityChoices:await this.transitionContinuityChoicesUsing(principal,accountId,ctx,this.repository.db),
      transferChoices:await this.transitionTransferChoicesUsing(principal,accountId,ctx,this.repository.db),
      fundingBindingChoices:await this.transitionFundingBindingChoicesUsing(principal,accountId,ctx,policy,this.repository.db),
      fundingChoicesEvaluatedAt:this.clock().toISOString(),
      plans: currentPlan ? [currentPlan] : [],
      obligations: obligations.map(row => ({ ...row,quantityProjection:transitionObligationQuantity(row), progress: foldTransitionObligation(row.acceptedQuantity,
        row.withdrawnQuantity, row.events, new Set(row.includedFillIds), new Set(row.settledFillIds)) })), executionBoundary }
  }

  private async transitionFundingBindingChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    policy:TransitionPolicyRecord|null,tx:SqlClient){
    type Choice={id:string;label:string;kind:'runFundingBindings'|'importedFundingBindings';validUntil:string;
      binding:TransitionPolicy['runFundingBindings'][number]|NonNullable<TransitionPolicy['importedFundingBindings']>[number]}
    const choices:Choice[]=[],now=this.clock().toISOString()
    const runs=await this.repository.entities<PlatformRun>(principal.principalId,accountId,'run',tx)
    const transfers=await this.transitionTransferState(principal,tx)
    for(const run of runs){
      const instance=run.instanceId?ctx.instances?.[run.instanceId]:undefined
      if(!instance||instance.retired||run.status!=='succeeded'||!run.expiresAt||compareTransitionCashInstants(run.expiresAt,now)<=0
        ||run.boundPolicy?.policyHash!==instance.policy.policyHash)continue
      const view=instanceView(ctx,instance)
      if(run.sourceSnapshotHash!==hash(view.snapshot)||run.sourceSliceHash!==hash(view.assignment))continue
      const label=`${instance.strategyKey==='permanent_portfolio'?'永久组合':'A股ETF轮动'} · ${run.completedAt??run.createdAt}`
      for(const batch of policy?.fundingBatches??[]){
        const binding={bindingId:'funding-'+hash([run.id,batch.batchRef]).slice(0,24),instanceId:instance.instanceId,
          runId:run.id,runSha256:hash(run),batchLocalId:batch.batchLocalId}
        choices.push({id:hash(binding),label:label+' · 本账户 '+batch.batchLocalId,kind:'runFundingBindings',binding,
          validUntil:compareTransitionCashInstants(run.expiresAt,policy!.policy.validUntil)<0?run.expiresAt:policy!.policy.validUntil})
      }
      const seen=new Set<string>()
      for(const link of transfers.links){
        const bridge=link.fundingBridge
        if(!bridge||link.targetAccountId!==accountId||!principal.accountIds.has(link.sourceAccountId))continue
        const source=await this.repository.read(principal.principalId,link.sourceAccountId,tx)
        const sourcePolicy=source.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(
          principal.principalId,link.sourceAccountId,'transition-policy',source.transitionManagement.activePolicyId,tx):null
        if(!sourcePolicy||compareTransitionCashInstants(sourcePolicy.policy.validUntil,now)<=0
          ||!sourcePolicy.fundingBatches.some(row=>hash(row.batchRef)===hash(bridge.claim.batchRef)))continue
        const key=hash(bridge.claim.batchRef)
        if(seen.has(key))continue
        seen.add(key)
        const binding={bindingId:'imported-'+hash([run.id,bridge.claim.batchRef]).slice(0,24),instanceId:instance.instanceId,
          runId:run.id,runSha256:hash(run),fundingBatchRef:bridge.claim.batchRef,sourcePolicyId:sourcePolicy.id,purposeId:bridge.claim.purposeId}
        choices.push({id:hash(binding),label:label+' · 已到账来源 '+link.sourceAccountId,kind:'importedFundingBindings',binding,
          validUntil:compareTransitionCashInstants(run.expiresAt,sourcePolicy.policy.validUntil)<0?run.expiresAt:sourcePolicy.policy.validUntil})
      }
    }
    return choices.slice(0,100)
  }

  private async transitionTransferChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient):Promise<TransitionTransferChoice[]>{
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
      obligationSetVersion:ctx.transitionManagement?.obligationSetVersion??0}
    const sources=accountFactSources(this.sources,principal.principalId,accountId,this.clock(),ctx.instanceId,ctx.policy?.policyHash),
      state=await this.transitionTransferState(principal,tx),choices:TransitionTransferChoice[]=[]
    const blank=(transferParts:TransitionReconciliation['transferParts'],transferLinks:TransitionReconciliation['transferLinks'])=>
      transitionPayloadSchemas.previewTransitionReconciliation.parse({expectedObligationVersions:[],snapshot:null,events:[],cashProof:null,
        transferParts,transferLinks,coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,
          originalRows:[],transitionRows:[],externalChanges:[]}})
    for(const [ref,part]of sources.transferPartSources){
      if(state.parts.some(row=>row.id===transitionTransferPartKey(part)))continue
      const deadline=sources.executionRefDeadlines.get(ref)
      if(!deadline||compareTransitionCashInstants(part.asOf,this.clock().toISOString())>0)continue
      const restricted=part.counterpartyAccountId!==null&&!principal.accountIds.has(part.counterpartyAccountId)
      const requiredSnapshot=part.snapshotId!==ctx.snapshot?.snapshotId||part.sourceSetSha256!==ctx.snapshot?.sourceSetSha256
        ?{snapshotId:part.snapshotId,sourceSetSha256:part.sourceSetSha256}:null
      const choice:TransitionTransferChoice={id:hash(['transfer-part',part,versions]),kind:'transfer_part',
        label:`${part.direction==='debit'?'本侧转出':'本侧到账'} · ${part.net} ${part.currency}${restricted?'':` · ${part.transferRef}`}`,
        status:'ready',blockers:[],validUntil:deadline,versions,requiredSnapshot,
        lockedInput:restricted?{transferParts:[],transferLinks:[],transferPartSelections:[hash(['transfer-part-source',part])]}:
          {transferParts:[part],transferLinks:[]},summary:{direction:part.direction,amount:part.net,fee:part.fee,
          currency:part.currency,occurredAt:part.occurredAt,counterpartyAccountId:restricted?null:part.counterpartyAccountId,
          counterpartyVisibility:restricted?'restricted':part.counterpartyAccountId===null?'unspecified':'readable'}}
      if(!requiredSnapshot)try{await this.prepareTransitionTransfers(principal,accountId,tx,ctx,blank([part],[]))}
      catch(error){choice.status='pending';choice.lockedInput=null;choice.blockers=[error instanceof Error?error.message:'TRANSFER_PART_SOURCE_REQUIRED']}
      choices.push(choice)
    }
    if(!ctx.snapshot)return choices.sort((a,b)=>Number(b.status==='ready')-Number(a.status==='ready')).slice(0,100)
    const visible=activeTransitionTransferParts(state.parts).filter(row=>principal.accountIds.has(row.part.accountId)
      &&row.part.counterpartyAccountId!==null&&principal.accountIds.has(row.part.counterpartyAccountId))
    for(const debit of visible.filter(row=>row.part.direction==='debit')){
      for(const credit of visible.filter(row=>row.part.direction==='credit'&&row.part.accountId===debit.part.counterpartyAccountId
        &&row.part.counterpartyAccountId===debit.part.accountId&&row.part.transferNamespace===debit.part.transferNamespace
        &&row.part.transferRef===debit.part.transferRef)){
        const d=debit.part,c=credit.part
        if(![d.accountId,c.accountId].includes(accountId)||state.links.some(row=>row.debitPartKey===debit.id&&row.creditPartKey===credit.id))continue
        const source=await this.repository.read(principal.principalId,d.accountId,tx),target=await this.repository.read(principal.principalId,c.accountId,tx)
        const plans=await this.repository.entities<TransitionStoredPlan>(principal.principalId,d.accountId,'transition-plan',tx)
        const intents=plans.flatMap(plan=>plan.steps.filter(step=>plan.selectedStepIds.includes(step.stepId)
          &&step.selection.kind==='transfer_intent'&&step.selection.targetAccountId===c.accountId&&step.selection.currency===d.currency)
          .map(step=>({plan,step})))
        const originSources=this.factSources(source),origins=[...originSources.transferFundingClaims].filter(([,claim])=>
          claim.debitPartKey===debit.id&&claim.creditPartKey===credit.id&&claim.debitPartSha256===hash(d)&&claim.creditPartSha256===hash(c))
        for(const {plan,step}of intents){
          const seenOrigins=new Set<string>()
          const matching=origins.filter(([,claim])=>{
            if(claim.intentPlanId!==plan.id||claim.intentStepId!==step.stepId)return false
            const identity=hash(claim)
            if(seenOrigins.has(identity))return false
            seenOrigins.add(identity);return true
          })
          const origin=matching.length===1?matching[0]:undefined
          const link={intentPlanId:plan.id,intentStepId:step.stepId,debit:d,credit:c,expectedSourceSnapshotVersion:source.snapshotVersion,
            expectedTargetSnapshotVersion:target.snapshotVersion,...(origin?{fundingProof:{ref:origin[0],sha256:hash(origin[1])}}:{})}
          const deadlines=[origin?originSources.executionRefDeadlines.get(origin[0])??origin[1].validUntil:undefined,
            c.withdrawableProofRef?this.factSources(target).executionRefDeadlines.get(c.withdrawableProofRef):undefined]
            .filter((value):value is string=>Boolean(value))
          if(!deadlines.length)continue
          const choice:TransitionTransferChoice={id:hash(['transfer-link',link,versions]),kind:'transfer_link',
            label:`关联转资 · ${d.accountId} → ${c.accountId} · ${c.net} ${c.currency}`,status:'pending',blockers:[],
            validUntil:deadlines.reduce((a,b)=>compareTransitionCashInstants(a,b)<0?a:b),versions,requiredSnapshot:null,lockedInput:null,
            summary:{direction:'pair',amount:c.net,fee:c.fee,currency:c.currency,occurredAt:c.occurredAt,
              counterpartyAccountId:accountId===d.accountId?c.accountId:d.accountId}}
          try{
            if(matching.length>1)fail('TRANSFER_FUNDING_SOURCE_AMBIGUOUS')
            await this.prepareTransitionTransfers(principal,accountId,tx,ctx,blank([],[link]))
            choice.status='ready';choice.lockedInput={transferParts:[],transferLinks:[link]}
          }catch(error){choice.blockers=[error instanceof Error?error.message:'TRANSFER_COVERAGE_REQUIRED']}
          choices.push(choice)
        }
      }
    }
    return choices.sort((a,b)=>Number(b.status==='ready')-Number(a.status==='ready')).slice(0,100)
  }

  private async transitionProfitChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    policy:TransitionPolicyRecord|null,tx:SqlClient):Promise<TransitionProfitChoice[]>{
    if(!policy||!ctx.snapshot)return []
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:policy.version,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0}
    const choices:TransitionProfitChoice[]=[]
    const claims=[...this.factSources(ctx).lotProfitClaims.entries()].filter(([,claim])=>claim.kind==='release'
      &&claim.principalId===principal.principalId&&claim.accountId===accountId).sort(([a],[b])=>a.localeCompare(b)).slice(0,100)
    for(const [ref,claim]of claims){
      const holding=ctx.snapshot.holdings.find(row=>row.holdingId===claim.holdingId)
      const rule=policy.policy.releaseRules.find(row=>row.reasonType==='profit_release'&&row.holdingIds.includes(claim.holdingId)
        &&hash(row)===claim.ruleSha256)
      if(!holding||!rule||claim.scope.kind==='managed_slice')continue
      const batches=policy.policy.fundingBatches.filter(row=>row.releaseRuleId===rule.ruleId&&row.scope.kind===claim.scope.kind
        &&units(row.scope.quantity)>=units(claim.execution.quantity)
        &&(row.scope.kind==='unmanaged_residual'||claim.scope.kind==='transition_role'&&row.scope.roleId===claim.scope.roleId))
        .map(row=>policy.fundingBatches.find(batch=>batch.batchLocalId===row.batchLocalId))
      for(const batch of batches.length?batches:[null]){
      if(choices.length===100)return choices
      const choice:TransitionProfitChoice={id:hash([ref,hash(claim),versions,batch??null]),kind:'profit_release',holdingId:holding.holdingId,
        ruleId:rule.ruleId,label:`${holding.symbol} · ${claim.execution.quantity} · ${rule.ruleId}${batch?' · '+batch.batchLocalId:''}`,status:'pending',blockers:[],
        validUntil:claim.validUntil,versions,lockedInput:null,summary:{quantity:claim.execution.quantity,currency:claim.currency,
          limitPrice:claim.execution.price,gross:claim.execution.gross,fee:claim.execution.fee,tax:claim.execution.tax,
          costAmount:null,buyFeeAmount:null,dividendAmount:null,netProfitLowerBound:null}}
      try{
        const selection:Extract<TransitionSelection,{kind:'release'}>={kind:'release',stepId:claim.targetId,holdingId:holding.holdingId,
          expectedHoldingVersion:holding.version,scope:claim.scope.kind==='unmanaged_residual'
            ?{kind:'unmanaged_residual',quantity:claim.execution.quantity}
            :{kind:'transition_role',roleId:claim.scope.roleId,roleVersion:ctx.roleVersion??0,quantity:claim.execution.quantity},
          ruleId:rule.ruleId,quantity:claim.execution.quantity,limitPrice:rule.limitPrice,reasonType:'profit_release',
          profitEvidence:{ref,sha256:hash(claim)},fundingBatchRef:batch?.batchRef??(batches.length?undefined:null)}
        const {steps}=await this.prepareTransitionSteps(principal,accountId,tx,ctx,policy,[selection])
        const step=steps[0]
        choice.blockers=step.blockers
        if(step.readiness==='ready'&&step.lotProfitProof){
          const evidence=[...this.sources.evidence.values()].find(row=>hash(row)===step.evidenceSha256)
          const expiry=[claim.validUntil,policy.policy.validUntil,evidence?.expiresAt,
            ...(evidence?.quotes.filter(row=>row.instrumentId===holding.assetId&&row.kind==='quote')
              .map(row=>new Date(Date.parse(row.observedAt)+ETF_QUOTE_MAX_AGE_MS).toISOString())??[])]
            .filter((value):value is string=>Boolean(value)).map(Date.parse)
          choice.validUntil=new Date(Math.min(...expiry)).toISOString()
          const catalog=compileLotCatalog(principal.principalId,accountId,claim.roots),parts=selectLotParts(catalog,claim.selectedParts)
          choice.status='ready';choice.lockedInput={...selection,fundingBatchRef:step.fundingBatchRef}
          choice.summary={...choice.summary,costAmount:decimal(parts.reduce((sum,row)=>sum+units(row.costAmount,2),0n),2),
            buyFeeAmount:decimal(parts.reduce((sum,row)=>sum+units(row.buyFeeAmount,2),0n),2),
            dividendAmount:decimal(parts.reduce((sum,row)=>sum+(row.dividendBasis==='additional'?units(row.dividendAmount,2):0n),0n),2),
            netProfitLowerBound:step.lotProfitProof.netProfit??null}
        }
      }catch(error){choice.blockers=[error instanceof Error?error.message:'TRANSITION_LOT_NET_PROFIT_REQUIRED']}
      choices.push(choice)
      }
    }
    return choices
  }

  private async transitionRealizedCostChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    obligations:TransitionObligation[],reservations:LotAwareReservation[],tx:SqlClient):Promise<TransitionRealizedCostChoice[]>{
    if(!ctx.snapshot)return []
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
      obligationSetVersion:ctx.transitionManagement?.obligationSetVersion??0}
    const choices:TransitionRealizedCostChoice[]=[]
    for(const [ref,claim]of [...this.factSources(ctx).lotProfitClaims].filter(([,claim])=>claim.kind==='realized'
      &&claim.principalId===principal.principalId&&claim.accountId===accountId).sort(([a],[b])=>a.localeCompare(b)).slice(0,100)){
      const identity=claim.realizedFill
      if(!identity)continue
      const sha256=hash(claim),owner=identity.ownerKind==='transition'?obligations.find(row=>row.id===identity.ownerId)
        :reservations.find(row=>row.id===identity.ownerId)
      if(owner?.realizedLotProofs?.some(proof=>proof.sha256===sha256))continue
      const input={ownerKind:identity.ownerKind,ownerId:identity.ownerId,eventId:identity.eventId,ref,sha256}
      const choice:TransitionRealizedCostChoice={id:hash([input,versions]),kind:'realized_cost',holdingId:claim.holdingId,
        label:`${ctx.snapshot.holdings.find(row=>row.holdingId===claim.holdingId)?.symbol??claim.holdingId} · ${identity.eventId}`,
        status:'pending',blockers:[],validUntil:claim.validUntil,versions,lockedInput:null,
        summary:{quantity:claim.execution.quantity,currency:claim.currency,gross:claim.execution.gross,fee:claim.execution.fee,tax:claim.execution.tax,
          costAmount:null,buyFeeAmount:null,dividendAmount:null,actualNetProfit:null}}
      try{
        const copies=structuredClone(obligations)
        const updated=await this.prepareLotRealizationsUsing(principal,accountId,ctx,tx,{snapshot:null,events:[],cashProof:null,
          expectedObligationVersions:[],transferParts:[],transferLinks:[],lotExecutionEvidence:[input],
          coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}},copies)
        const prepared=identity.ownerKind==='transition'?copies.find(row=>row.id===identity.ownerId):updated.find(row=>row.id===identity.ownerId)
        const proof=prepared?.realizedLotProofs?.find(row=>row.sha256===sha256)
        if(!proof)continue
        const catalog=compileLotCatalog(principal.principalId,accountId,claim.roots),parts=selectLotParts(catalog,claim.selectedParts)
        choice.status='ready';choice.lockedInput=input
        choice.summary={...choice.summary,costAmount:decimal(parts.reduce((sum,row)=>sum+units(row.costAmount,2),0n),2),
          buyFeeAmount:decimal(parts.reduce((sum,row)=>sum+units(row.buyFeeAmount,2),0n),2),
          dividendAmount:decimal(parts.reduce((sum,row)=>sum+(row.dividendBasis==='additional'?units(row.dividendAmount,2):0n),0n),2),
          actualNetProfit:proof.netProfit??null}
      }catch(error){choice.blockers=[error instanceof Error?error.message:'LOT_REALIZED_SOURCE_REQUIRED']}
      choices.push(choice)
    }
    return choices
  }

  private async transitionExternalSpendChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient):Promise<TransitionExternalSpendChoice[]>{
    if(!ctx.snapshot)return []
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
      obligationSetVersion:ctx.transitionManagement?.obligationSetVersion??0}
    const sources=this.factSources(ctx),prior=await this.confirmedExternalSpendsUsing(principal,accountId,tx)
    const choices:TransitionExternalSpendChoice[]=[]
    for(const [ref,claim]of [...sources.externalSpendClaims].filter(([,row])=>row.principalId===principal.principalId
      &&row.accountId===accountId).sort(([a],[b])=>a.localeCompare(b))){
      if(claim.attribution.kind==='batch'&&!principal.accountIds.has(claim.attribution.batchRef.sourceAccountId))continue
      const previous=prior.find(row=>row.factId===claim.fact.executionFactId&&this.externalSpendMapping(row.claim)===this.externalSpendMapping(claim))
      if(previous&&(claim.coverageAliases??[]).every(alias=>previous.effectiveCoverageAliases.some(old=>hash(old)===hash(alias))))continue
      const input={ref,sha256:hash(claim)},origin=claim.attribution.kind==='independent'
        ?sources.independentFundingSources.get(claim.attribution.originSource.ref):undefined
      const deadlines=[claim.validUntil,origin?.validUntil,sources.executionRefDeadlines.get(ref),
        sources.executionRefDeadlines.get(claim.debit.source.sourceRef),
        claim.attribution.kind==='independent'?sources.executionRefDeadlines.get(claim.attribution.originSource.ref):undefined]
        .filter((value):value is string=>Boolean(value))
      const choice:TransitionExternalSpendChoice={id:hash([input,versions]),kind:'external_spend',
        label:`${claim.fact.instrumentId} · ${claim.fact.brokerExecutionId}${previous?' · 已有支出补关联':''}`,status:'pending',blockers:[],versions,
        validUntil:deadlines.reduce((left,right)=>compareTransitionCashInstants(left,right)<=0?left:right),
        lockedInput:null,summary:{instrumentId:claim.fact.instrumentId,brokerExecutionId:claim.fact.brokerExecutionId,
          occurredAt:claim.fact.occurredAt,paidAmount:claim.fact.paidAmount,currency:claim.currency,fundingKind:claim.attribution.kind}}
      try{
        await this.prepareExternalSpendsUsing(principal,accountId,ctx,tx,[input])
        choice.status='ready';choice.lockedInput=input
      }catch(error){choice.blockers=[error instanceof Error?error.message:'EXTERNAL_SPEND_SOURCE_REQUIRED']}
      if(choices.filter(row=>row.status===choice.status).length<100)choices.push(choice)
    }
    return choices.sort((a,b)=>Number(b.status==='ready')-Number(a.status==='ready'))
  }

  private async transitionExternalPaymentChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient):Promise<TransitionExternalPaymentChoice[]>{
    if(!ctx.snapshot)return []
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
      obligationSetVersion:ctx.transitionManagement?.obligationSetVersion??0}
    const sources=this.factSources(ctx),prior=await this.confirmedPaymentInclusionsUsing(principal,accountId,tx)
    const choices:TransitionExternalPaymentChoice[]=[]
    for(const [ref,evidence]of [...sources.externalPaymentSources].sort(([a],[b])=>a.localeCompare(b))){
      const {payment}=evidence
      if(prior.some(row=>row.factId===payment.executionFactId&&this.paymentMeaning(row.payment,true)===this.paymentMeaning(payment,true)))continue
      const deadline=sources.executionRefDeadlines.get(ref)
      if(!deadline)continue
      const input={ref,sha256:hash(payment)},fact=await this.repository.entity<ExecutionFact>(principal.principalId,accountId,
        'execution-fact',payment.executionFactId,tx)
      const choice:TransitionExternalPaymentChoice={id:hash([input,versions]),kind:'historical_payment',label:`${fact?.instrumentId??'待核标的'} · ${payment.brokerExecutionId}`,
        status:'pending',blockers:[],validUntil:deadline,versions,lockedInput:null,
        summary:{instrumentId:fact?.instrumentId??'待核',brokerExecutionId:payment.brokerExecutionId,debitedAt:payment.debitedAt,
          includedCashAsOf:payment.includedSnapshotPin.cashAsOf,paidAmount:payment.paidAmount,currency:payment.currency}}
      try{await this.prepareExternalPaymentsUsing(principal,accountId,ctx,tx,[input]);choice.status='ready';choice.lockedInput=input}
      catch(error){choice.blockers=[error instanceof Error?error.message:'EXTERNAL_PAYMENT_SOURCE_REQUIRED']}
      if(choices.filter(row=>row.status===choice.status).length<100)choices.push(choice)
    }
    return choices.sort((a,b)=>Number(b.status==='ready')-Number(a.status==='ready'))
  }

  private async transitionContinuityChoicesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient):Promise<TransitionContinuityChoice[]>{
    if(!ctx.snapshot)return []
    const sources=this.factSources(ctx),state=await this.transitionTransferState(principal,tx),now=this.clock().toISOString()
    const refs=[...sources.executionRefs].filter(([ref])=>sources.executionRefDeadlines.has(ref))
    if(!refs.length)return []
    const deadline=[...sources.executionRefDeadlines.values()].sort(compareTransitionCashInstants).at(-1)!
    const superseded=new Set(state.links.flatMap(row=>row.supersedesLinkId?[row.supersedesLinkId]:[]))
    const active=new Set(activeTransitionTransferParts(state.parts).map(row=>row.id)),choices:TransitionContinuityChoice[]=[]
    const versions={snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
      policyVersion:ctx.transitionManagement?.transitionPolicyVersion??0,planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
      obligationSetVersion:ctx.transitionManagement?.obligationSetVersion??0}
    for(const prior of state.links){
      if(choices.length===100)break
      if(prior.targetAccountId!==accountId||!prior.fundingBridge||superseded.has(prior.id)
        ||!active.has(prior.debitPartKey)||!active.has(prior.creditPartKey)||!principal.accountIds.has(prior.sourceAccountId))continue
      const fragments=new Set(prior.fundingBridge.fragments.map(row=>row.key)),spendSelections:Array<{ref:string;sha256:string}>=[],
        paymentSelections:Array<{ref:string;sha256:string}>=[]
      let claim:TransferAvailabilityContinuity
      try{claim=await this.buildAvailabilityContinuityUsing(principal,accountId,ctx,prior,state,tx,deadline)}
      catch(error){
        if(!(error instanceof Error)||!['TRANSFER_CONTINUITY_BALANCE_REQUIRED','TRANSFER_CONTINUITY_PAYMENT_REQUIRED'].includes(error.message))continue
        const spends=[...sources.externalSpendClaims].filter(([,row])=>row.attribution.kind==='batch'
          &&hash(row.attribution.batchRef)===hash(prior.fundingBridge!.claim.batchRef)
          &&row.attribution.allocations.some(part=>fragments.has(part.partKey))).map(([ref,row])=>({ref,sha256:hash(row)}))
        const reservations=await this.repository.entities<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>(principal.principalId,accountId,'reservation',tx)
        const relevant=new Set(reservations.filter(row=>row.transitionDependencyRef?.kind==='batch'
          &&hash(row.transitionDependencyRef.batchRef)===hash(prior.fundingBridge!.claim.batchRef)
          &&row.transitionDependencyRef.sourcePartAllocations?.some(part=>fragments.has(part.partKey))).map(row=>row.id))
        const facts=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
        const ids=new Set(facts.filter(row=>row.reservationId!==null&&relevant.has(row.reservationId)&&row.eventType==='fill'&&row.direction==='buy')
          .map(row=>hash([row.brokerExecutionId,'fill'])))
        const payments=[...sources.externalPaymentSources].filter(([,row])=>ids.has(row.payment.executionFactId)).map(([ref,row])=>({ref,sha256:hash(row.payment)}))
        try{
          const prepared=await this.prepareExternalSpendsUsing(principal,accountId,ctx,tx,spends)
          const included=await this.prepareExternalPaymentsUsing(principal,accountId,ctx,tx,payments)
          claim=await this.buildAvailabilityContinuityUsing(principal,accountId,ctx,prior,state,tx,deadline,prepared.attributions,included.inclusions)
          for(const row of prepared.attributions)spendSelections.push({ref:row.ref,sha256:row.sha256})
          for(const row of included.inclusions)paymentSelections.push({ref:row.source.sourceRef,sha256:hash(row.payment)})
        }catch{continue}
      }
      const source=await this.repository.read(principal.principalId,prior.sourceAccountId,tx)
      const debit=state.parts.find(row=>row.id===prior.debitPartKey)!,credit=state.parts.find(row=>row.id===prior.creditPartKey)!
      if(transitionTransferCoverage(debit,source,this.clock())!=='included')continue
      for(const [ref,sha256]of refs){
        const ownDeadline=sources.executionRefDeadlines.get(ref)!,body={...claim,validUntil:ownDeadline}
        if(compareTransitionCashInstants(ownDeadline,now)<=0||compareTransitionCashInstants(body.asOf,ownDeadline)>=0
          ||hash(body)!==sha256||prior.validation?.availabilityContinuity?.sha256===sha256)continue
        const deadlines=[ownDeadline,...spendSelections.flatMap(row=>[sources.externalSpendClaims.get(row.ref)!.validUntil,
          sources.executionRefDeadlines.get(row.ref)!]),...paymentSelections.map(row=>sources.executionRefDeadlines.get(row.ref)!)]
        const transferLink={intentPlanId:prior.intentPlanId,intentStepId:prior.intentStepId,debit:debit.part,credit:credit.part,
          expectedSourceSnapshotVersion:source.snapshotVersion,expectedTargetSnapshotVersion:ctx.snapshotVersion,
          availabilityContinuityProof:{ref,sha256}}
        choices.push({id:hash([transferLink,spendSelections,paymentSelections,versions]),kind:'transfer_continuity',label:`${credit.part.transferRef} · 到账余款核对`,
          status:'ready',blockers:[],versions,validUntil:deadlines.sort(compareTransitionCashInstants)[0],
          lockedInput:{transferLink,externalSpendEvidence:spendSelections,externalPaymentEvidence:paymentSelections},
          summary:{originalNet:body.originalNet,includedSpent:body.includedSpent,remainingNet:body.remainingNet,
            bankAvailable:ctx.snapshot.cash.availableAmount,currency:body.currency}})
        break
      }
    }
    return choices
  }

  async getTransitionHistory(principal: PlatformPrincipal, accountId: string, kind: string, limit = 20,
    cursor: string | null = null, entityId?: string) {
    this.authorize(principal, accountId)
    const kinds = { policy: 'transition-policy', plan: 'transition-plan', decision: 'transition-decision',
      obligation: 'transition-obligation', reconciliation: 'transition-reconciliation' } as const
    if (!Object.hasOwn(kinds, kind)) fail('HISTORY_KIND_INVALID')
    const entityKind = kinds[kind as keyof typeof kinds]
    if (entityId !== undefined) {
      idSchema.parse(entityId)
      const row = await this.repository.entity(principal.principalId, accountId, entityKind, entityId)
      if (!row) fail('TRANSITION_HISTORY_NOT_FOUND')
      let confirmedInput: {status:'verified';payload:TransitionReconciliation;payloadSha256:string}
        |{status:'unavailable';reason:string}|undefined
      if(kind==='reconciliation'){
        const receipt=row as {draftId?:string;payloadSha256?:string}
        const draft=receipt.draftId?await this.repository.entity<{kind:string;payload:unknown;payloadHash:string}>(
          principal.principalId,accountId,'draft',receipt.draftId):null
        const parsed=transitionPayloadSchemas.previewTransitionReconciliation.safeParse(draft?.payload)
        confirmedInput=draft?.kind==='previewTransitionReconciliation'&&parsed.success
          &&hash(draft.payload)===draft.payloadHash&&draft.payloadHash===receipt.payloadSha256
          ?{status:'verified',payload:parsed.data,payloadSha256:draft.payloadHash}
          :{status:'unavailable',reason:draft?'CONFIRMED_INPUT_IDENTITY_MISMATCH':'CONFIRMED_INPUT_NOT_RETAINED'}
      }
      return this.restrictOutputUsing(principal,{ schemaVersion: 'fams.transition-history.v1', principalId: principal.principalId, accountId, kind, row,
        ...(confirmedInput?{confirmedInput}:{}),executionBoundary })
    }
    const all = await this.repository.entities(principal.principalId, accountId, entityKind)
    return this.restrictOutputUsing(principal,{ schemaVersion: 'fams.transition-history.v1', principalId: principal.principalId, accountId, kind,
      ...historyPage(all, hash(['transition-history', principal.principalId, accountId, kind]), limit, cursor), executionBoundary })
  }

  private transitionManagement(ctx: AccountContext): TransitionManagement {
    return ctx.transitionManagement ?? { mode: 'transition', modeVersion: 0, source: 'explicit',
      transitionPolicyVersion: 0, activePolicyId: null, planHeadId: null, planHeadVersion: 0,
      obligationSetVersion: 0, dataReadiness: !ctx.snapshot ? 'missing' : hasCompleteFactCoverage(ctx) ? 'confirmed' : 'partial' }
  }

  private transitionPolicyDependency(ctx: AccountContext, policy: TransitionPolicy, principalId: string, accountId: string) {
    const ids = new Set(policy.scope.map(row => row.holdingId))
    for (const rule of policy.releaseRules) for (const holdingId of rule.holdingIds) ids.add(holdingId)
    const state = this.transitionManagement(ctx)
    return hash({ snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion, roleVersion: ctx.roleVersion ?? 0,
      modeVersion: state.modeVersion, transitionPolicyVersion: state.transitionPolicyVersion,
      obligationSetVersion: state.obligationSetVersion,
      holdings: (ctx.snapshot?.holdings ?? []).filter(row => ids.has(row.holdingId)),
      independentSourceIdentities: (policy.fundingBindingReleases??[]).map(row=>{
        const claim=accountFactSources(this.sources,principalId,accountId,this.clock()).independentFundingSources.get(row.fundingSourceRef)
        return {ref:row.fundingSourceRef,sha256:claim?hash(claim):null}
      }).sort((a,b)=>a.ref.localeCompare(b.ref)),
      sourceIdentities: this.sources.normalMode ? [...accountFactSources(this.sources, principalId, accountId, this.clock()).transitionPolicyRefs.entries()].filter(([ref]) =>
        policy.sourceRef === ref || [...policy.templateRefs, ...policy.releaseRules, ...policy.rules].some(row => row.sourceRef === ref))
        .map(([ref, grant]) => ({ ref, sha256: grant.sha256, purposes: [...grant.purposes].sort() }))
        .sort((a, b) => a.ref.localeCompare(b.ref)) : [...this.factSources(ctx).verifiedArtifacts.entries()].filter(([ref]) =>
          policy.templateRefs.some(row => row.sourceRef === ref) || policy.releaseRules.some(row => row.sourceRef === ref)).sort() })
  }

  private assertTransitionPolicySources(principalId: string, accountId: string, policy: TransitionPolicy) {
    if (!this.sources.normalMode) return
    const refs = accountFactSources(this.sources, principalId, accountId, this.clock()).transitionPolicyRefs, now = this.clock().getTime()
    const requireSource = (row: { sourceRef: string; sourceSha256: string; asOf?: string },
      purpose: 'transition_policy' | 'transition_template' | 'transition_release_rule' | 'transition_funding_rule', error: string) => {
      const grant = refs.get(row.sourceRef)
      if (!grant || grant.sha256 !== row.sourceSha256 || !grant.purposes.has(purpose)
        || (row.asOf !== undefined && Date.parse(row.asOf) > now)) fail(error)
    }
    requireSource(policy, 'transition_policy', 'TRANSITION_POLICY_SOURCE_REQUIRED')
    for (const row of policy.templateRefs) requireSource(row, 'transition_template', 'TRANSITION_TEMPLATE_SOURCE_REQUIRED')
    for (const row of policy.releaseRules) requireSource(row, 'transition_release_rule', 'TRANSITION_RULE_SOURCE_REQUIRED')
    for (const row of policy.rules) requireSource(row, 'transition_funding_rule', 'TRANSITION_FUNDING_RULE_SOURCE_REQUIRED')
  }

  private transitionDirectiveSourceCurrent(principalId:string,accountId:string,_ctx:AccountContext,row:TransitionDirective){
    if(compareTransitionCashInstants(row.asOf,this.clock().toISOString())>0)return false
    const sources=accountFactSources(this.sources,principalId,accountId,this.clock())
    if(row.reasonType==='profit_release'&&(!row.lotProfitProof||hash(sources.lotProfitClaims.get(row.lotProfitProof.ref)??null)!==row.lotProfitProof.sha256))return false
    if(!this.sources.normalMode)return sources.verifiedArtifacts.get(row.sourceRef)===row.sourceSha256
    const grant=sources.transitionPolicyRefs.get(row.sourceRef)
    return grant?.sha256===row.sourceSha256&&grant.purposes.has('transition_release_rule')
  }

  private async transitionDirectivesUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx?:SqlClient){
    const records=await this.repository.entities<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',tx)
    const now=this.clock().toISOString()
    return foldTransitionDirectives(records).active.map(row=>{
      if(row.principalId!==principal.principalId||row.accountId!==accountId)fail('TRANSITION_DIRECTIVE_SCOPE_MISMATCH')
      const sourceCurrent=this.transitionDirectiveSourceCurrent(principal.principalId,accountId,ctx,row)
      const status=compareTransitionCashInstants(row.effectiveFrom,now)>0?'scheduled'
        :compareTransitionCashInstants(row.validUntil,now)<=0?'expired':!sourceCurrent?'source_unavailable':'active'
      return {...row,status,sourceCurrent}
    })
  }

  private lotOwnerScope(ctx:AccountContext,leg:AdviceLeg,source?:Pick<LotLegSource,'roleId'>):LotProfitClaim['scope']|null{
    if(leg.allocationSliceId)return {kind:'managed_slice',sliceId:leg.allocationSliceId,roleId:source?.roleId??null}
    if(source?.roleId){
      const role=ctx.roleAllocationSet?.input.rows.find(row=>row.roleId===source.roleId&&row.holdingId===leg.holdingId)
      if(!role)return null
      return role.managedSliceId?{kind:'managed_slice',sliceId:role.managedSliceId,roleId:role.roleId}:{kind:'transition_role',roleId:role.roleId}
    }
    return null
  }

  private lotScopesIntersect(a:LotProfitClaim['scope']|null,b:LotProfitClaim['scope']){
    if(a===null)return true
    if(a.kind!==b.kind)return false
    if(a.kind==='unmanaged_residual')return true
    if(a.kind==='transition_role')return b.kind==='transition_role'&&a.roleId===b.roleId
    return b.kind==='managed_slice'&&a.sliceId===b.sliceId&&(a.roleId===null||b.roleId===null||a.roleId===b.roleId)
  }

  private resolveMappedLotLeg(proofs:readonly LotAllocationProof[],ctx:AccountContext,leg:AdviceLeg,source:LotLegSource|undefined,
    pairing:ReturnType<typeof buildLegacyPairingLedger>,historicalSource?:NonNullable<Reservation['legSources']>[number]){
    if(!source)return null
    const found=new Map<string,LotAllocationProof>()
    for(const proof of proofs){
      const catalog=compileLotCatalog(proof.claim.principalId,proof.claim.accountId,proof.claim.roots)
      const refs=catalog.legAllocations.get(hash([source.sourceRef,source.sourceSha256,source.sourceLegId]))
      if(!refs?.length)continue
      const parts=selectLotParts(catalog,refs),scope=this.lotOwnerScope(ctx,leg,source)
      if(parts.some(part=>part.holdingId!==leg.holdingId||part.assetId!==leg.instrumentId||!this.lotScopesIntersect(scope,part.ownerScope))
        ||parts.reduce((sum,part)=>sum+units(part.quantity),0n)!==units(leg.quantity))fail('LOT_LEG_ALLOCATION_INVALID')
      if(source.lotRef){
        const lot=pairing.lotByRef.get(source.lotRef)
        const reference=historicalSource?.pairingEvidence?.lot
        if(!lot&&!reference)fail('LOT_LEGACY_ALIAS_REQUIRED')
        for(const ref of refs){
          const root=catalog.roots.get(ref.rootKey)!
          const origin=lot??reference!
          if(catalog.aliases.get(hash([source.lotRef,origin.sourceRef,origin.sourceSha256]))!==ref.rootKey
            ||units(root.quantity)!==units(origin.quantity))fail('LOT_LEGACY_ALIAS_REQUIRED')
          if(lot&&(units(root.costAmount,2)!==units(lot.costAmount,2)||units(root.buyFeeAmount,2)!==units(lot.feeAmount,2)
            ||units(root.requiredProfitAmount,2)!==units(lot.requiredProfitAmount,2)))fail('LOT_COST_IDENTITY_CHANGED')
        }
        const allocation=historicalSource?.pairingEvidence?.exitAllocation
          ??pairing.allocations.get(JSON.stringify([source.sourceRef,source.sourceSha256,source.sourceLegId]))
        if(!allocation||allocation.lotRef!==source.lotRef||units(allocation.quantity)!==units(leg.quantity)
          ||parts.reduce((sum,part)=>sum+units(part.costAmount,2),0n)!==units(allocation.costAmount,2)
          ||parts.reduce((sum,part)=>sum+units(part.buyFeeAmount,2),0n)!==units(allocation.buyFeeAmount,2)
          ||parts.reduce((sum,part)=>sum+units(part.requiredProfitAmount,2),0n)!==units(allocation.requiredProfitAmount,2))
          fail('LOT_LEG_ALLOCATION_INVALID')
      }
      found.set(hash([...refs].sort((a,b)=>hash(a).localeCompare(hash(b)))),{...proof,parts:refs})
    }
    if(found.size>1)fail('LOT_LEG_ALLOCATION_IDENTITY_CONFLICT')
    return [...found.values()][0]??null
  }

  private async lotUsageUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,holdingIds:ReadonlySet<string>){
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const reservations=await this.repository.entities<LotAwareReservation>(principal.principalId,accountId,'reservation',tx)
    const proofs:LotAllocationProof[]=[],uses:LotAllocationUse[]=[]
    const unresolved:Array<{holdingId:string;scope:LotProfitClaim['scope']|null}>=[]
    for(const [ref,claim]of this.factSources(ctx).lotProfitClaims)if(holdingIds.has(claim.holdingId)&&claim.kind!=='realized')
      proofs.push({ref,sha256:hash(claim),claim,parts:claim.selectedParts})
    for(const row of obligations)if(row.lotProfitProof&&holdingIds.has(row.holdingId))proofs.push(row.lotProfitProof)
    for(const row of reservations)for(const item of row.lotAllocationProofs??[])
      if(holdingIds.has(item.proof.claim.holdingId))proofs.push(item.proof)
    if(!proofs.length)return {uses,proofs,unresolved,pairing:buildLegacyPairingLedger({accountId,
      sources:this.sources.legacyManualPlans??new Map(),verifiedArtifacts:this.sources.verifiedArtifacts})}
    for(const proof of proofs)uses.push({ownerId:`catalog:${proof.sha256}`,proof:proof.claim,parts:[]})
    for(const row of obligations){
      if(!holdingIds.has(row.holdingId))continue
      const progress=foldTransitionObligation(row.acceptedQuantity,row.withdrawnQuantity,row.events,new Set(row.includedFillIds),new Set(row.settledFillIds))
      const active=decimal(units(progress.unsubmittedQuantity)+units(progress.openQuantity))
      if(row.lotProfitProof){
        const proof=row.lotProfitProof
        const realized=currentRealizedLotProofs(row.realizedLotProofs??[]).flatMap(item=>{
          const fill=row.events.find(event=>event.eventId===item.claim.realizedFill?.eventId)
          return fill?.eventType==='fill'?[{eventId:fill.eventId,quantity:fill.quantity,parts:item.parts}]:[]
        })
        uses.push({ownerId:`obligation:${row.id}`,proof:proof.claim,
          parts:heldLotParts(proof.claim,proof.parts,progress.filledQuantity,active,realized)})
      }else if(units(progress.filledQuantity)>0n||units(active)>0n)
        unresolved.push({holdingId:row.holdingId,scope:row.scope.kind==='unmanaged_residual'?{kind:'unmanaged_residual'}:{kind:'transition_role',roleId:row.scope.roleId}})
    }
    const pairing=buildLegacyPairingLedger({sources:this.sources.legacyManualPlans??new Map(),accountId,verifiedArtifacts:this.sources.verifiedArtifacts})
    for(const reservation of reservations)for(const leg of reservation.legs){
      if(leg.direction!=='sell'||!leg.holdingId||!holdingIds.has(leg.holdingId))continue
      const filled=reservation.filledQuantities[leg.id]??'0'
      const active=reservation.status==='released'||reservation.status==='settled'||reservation.cancelledLegs.includes(leg.id)?'0':decimal(units(leg.quantity)-units(filled))
      if(units(filled)===0n&&units(active)===0n)continue
      const storedSource=reservation.legSources?.find(row=>row.legId===leg.id),source=storedSource??reservationLotSource(reservation,leg.id)
      const proof=reservation.lotAllocationProofs?.find(row=>row.legId===leg.id)?.proof
        ??this.resolveMappedLotLeg(proofs,ctx,leg,source,pairing,storedSource)
      if(proof)uses.push({ownerId:`reservation:${reservation.id}:${leg.id}`,proof:proof.claim,
        parts:heldLotParts(proof.claim,proof.parts,filled,active,currentRealizedLotProofs(reservation.realizedLotProofs??[])
          .filter(item=>item.claim.realizedFill?.legId===leg.id).map(item=>({eventId:item.claim.realizedFill!.eventId,
            quantity:item.claim.execution.quantity,parts:item.parts})))})
      else unresolved.push({holdingId:leg.holdingId,scope:this.lotOwnerScope(ctx,leg,source)})
    }
    return {uses,proofs,unresolved,pairing}
  }

  private assertLotProposals(principal:PlatformPrincipal,accountId:string,state:Awaited<ReturnType<TwoStrategyApplicationService['lotUsageUsing']>>,
    proposals:readonly {ownerId:string;proof:LotAllocationProof}[]){
    for(const row of proposals){
      const catalog=compileLotCatalog(principal.principalId,accountId,row.proof.claim.roots)
      if(selectLotParts(catalog,row.proof.parts).some(part=>state.unresolved.some(item=>item.holdingId===part.holdingId
        &&this.lotScopesIntersect(item.scope,part.ownerScope))))fail('LOT_PRIOR_CONSUMPTION_UNRESOLVED')
    }
    return validateSharedLotParts(principal.principalId,accountId,[...state.uses,
      ...proposals.map(row=>({ownerId:row.ownerId,proof:row.proof.claim,parts:row.proof.parts}))])
  }

  private async prepareLotProfitUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,
    input:{kind:'release'|'directive';targetId:string;holdingId:string;scope:LotProfitClaim['scope'];quantity:string;
      rule:TransitionPolicy['releaseRules'][number];profitEvidence?:{ref:string;sha256:string};evidence:PlanningEvidence;leg:AdviceLeg},at:string){
    const selection=input.profitEvidence,claim=selection?this.factSources(ctx).lotProfitClaims.get(selection.ref):null
    if(!selection||!claim||hash(claim)!==selection.sha256)fail('TRANSITION_LOT_NET_PROFIT_REQUIRED')
    const quotes=input.evidence.quotes.filter(row=>row.instrumentId===input.leg.instrumentId)
    const instrument=input.evidence.instruments.find(row=>row.instrumentId===input.leg.instrumentId)
    const calendar=instrument?this.sources.calendars.get(instrument.market):null
    if(quotes.length!==1||!instrument)fail('QUOTE_REQUIRED')
    const quote=quotes[0]
    if(instrument.assetType==='fund'||instrument.assetType==='cash'||quote.kind==='nav')fail('LOT_PROFIT_PRICE_FLOOR_REQUIRED')
    if(!calendar||Date.parse(calendar.asOf)>Date.parse(at)||Date.parse(calendar.validUntil)<=Date.parse(at)
      ||this.sources.verifiedArtifacts.get(calendar.sourceRef)!==calendar.sourceSha256)fail('MARKET_CALENDAR_REQUIRED')
    if(quote.kind==='quote'){
      const current=checkQuoteEvidence(quote,calendar.tradingIntervals,Date.parse(at),ETF_QUOTE_MAX_AGE_MS)
      if(!current.ok)fail(current.code)
    }else if(quote.sessionId!==input.evidence.latestCompleteSession||quote.sessionId!==calendar.latestCompleteSession
      ||Date.parse(quote.observedAt)>Date.parse(quote.publishedAt)||Date.parse(quote.publishedAt)>Date.parse(at))fail('STALE_INPUT')
    const checked=validateLotProfitClaim(ctx,claim,{kind:input.kind,targetId:input.targetId,holdingId:input.holdingId,
      scope:input.scope,quantity:input.quantity,ruleSha256:hash(input.rule),minimumNetProfit:input.rule.minimumNetProfit,
      evidenceSha256:hash(input.evidence),legId:input.leg.id,price:input.rule.limitPrice,gross:input.leg.amount,fee:input.leg.fee},at)
    const proof:LotAllocationProof={ref:selection.ref,sha256:selection.sha256,claim,parts:claim.selectedParts,netProfit:checked.netProfit}
    const state=await this.lotUsageUsing(principal,accountId,ctx,tx,new Set([input.holdingId]))
    const catalog=compileLotCatalog(principal.principalId,accountId,claim.roots)
    for(const lot of state.pairing.lots.values())if(lot.holdingId===input.holdingId){
      const aliases=lot.lotRefs.map(lotRef=>({lotRef,sourceRef:lot.sourceRef,sourceSha256:lot.sourceSha256}))
      for(const alias of aliases){
        const mapped=catalog.aliases.has(hash([alias.lotRef,alias.sourceRef,alias.sourceSha256]))
        const disjoint=claim.disjointLegacyLots.some(row=>hash(row)===hash(alias))
        if(mapped===disjoint)fail('LOT_LEGACY_ALIAS_REQUIRED')
      }
    }
    if(input.kind==='directive')validateSharedLotParts(principal.principalId,accountId,[...state.uses,
      {ownerId:`directive:${input.targetId}`,proof:claim,parts:[]}])
    else this.assertLotProposals(principal,accountId,state,[{ownerId:`proposal:${input.kind}:${input.targetId}`,proof}])
    return proof
  }

  private async assertLotLegsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,
    legs:readonly AdviceLeg[],sources:ReadonlyMap<string,LotLegSource>=new Map()){
    const holdings=new Set(legs.filter(leg=>leg.direction==='sell'&&leg.holdingId).map(leg=>leg.holdingId!))
    if(!holdings.size)return new Map<string,LotAllocationProof>()
    const state=await this.lotUsageUsing(principal,accountId,ctx,tx,holdings),result=new Map<string,LotAllocationProof>()
    if(!state.proofs.length)return result
    for(const leg of legs){
      if(leg.direction!=='sell'||!leg.holdingId)continue
      const source=sources.get(leg.id),scope=this.lotOwnerScope(ctx,leg,source)
      const lot=source?.lotRef?state.pairing.lotByRef.get(source.lotRef):null
      const affected=state.proofs.some(proof=>{
        const catalog=compileLotCatalog(principal.principalId,accountId,proof.claim.roots)
        return [...catalog.parts.values()].some(part=>part.holdingId===leg.holdingId&&this.lotScopesIntersect(scope,part.ownerScope))
          ||!!(lot&&source?.lotRef&&catalog.aliases.has(hash([source.lotRef,lot.sourceRef,lot.sourceSha256])))
      })
      if(!affected)continue
      const proof=this.resolveMappedLotLeg(state.proofs,ctx,leg,source,state.pairing)
      if(!proof)fail('LOT_LEG_ALLOCATION_REQUIRED')
      result.set(leg.id,proof)
    }
    this.assertLotProposals(principal,accountId,state,[...result].map(([legId,proof])=>({ownerId:`candidate:${legId}`,proof})))
    return result
  }

  private async prepareLotRealizationsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,
    payload:TransitionReconciliation,obligations:TransitionObligation[]){
    const updated=new Map<string,LotAwareReservation>(),sources=this.factSources(ctx),now=this.clock().toISOString()
    for(const input of payload.lotExecutionEvidence??[]){
      const claim=sources.lotProfitClaims.get(input.ref),identity=claim?.realizedFill
      if(!claim||hash(claim)!==input.sha256||claim.kind!=='realized'||!identity||identity.ownerKind!==input.ownerKind
        ||identity.ownerId!==input.ownerId||identity.eventId!==input.eventId||claim.targetId!==input.eventId
        ||compareTransitionCashInstants(claim.asOf,now)>0||compareTransitionCashInstants(claim.validUntil,now)<=0)
        fail('LOT_REALIZED_SOURCE_REQUIRED')
      let parent:LotAllocationProof|undefined,prior:LotAllocationProof[]|undefined
      let event:TransitionEvent|undefined,fact:(ExecutionFact&{sourceHash:string;recordedAt:string})|undefined
      let obligation:TransitionObligation|undefined,reservation:LotAwareReservation|undefined
      if(input.ownerKind==='transition'){
        obligation=obligations.find(row=>row.id===input.ownerId)
        if(!obligation||obligation.accountId!==accountId||identity.legId!==obligation.releaseLegId)fail('LOT_REALIZED_SCOPE_MISMATCH')
        parent=obligation.lotProfitProof;prior=obligation.realizedLotProofs
        event=obligation.events.find(row=>row.eventId===input.eventId)
        if(event?.eventType!=='fill'||event.brokerExecutionId!==identity.brokerExecutionId||hash(event)!==identity.eventSha256)
          fail('LOT_REALIZED_EVENT_CONFLICT')
      }else{
        reservation=updated.get(input.ownerId)??await this.repository.entity<LotAwareReservation>(principal.principalId,accountId,'reservation',input.ownerId,tx)??undefined
        const leg=reservation?.legs.find(row=>row.id===identity.legId&&row.direction==='sell')
        if(!reservation||!leg||leg.holdingId!==claim.holdingId)fail('LOT_REALIZED_SCOPE_MISMATCH')
        parent=reservation.lotAllocationProofs?.find(row=>row.legId===leg.id)?.proof;prior=reservation.realizedLotProofs
        if(!parent){
          const costProofs=[...sources.lotProfitClaims].filter(([,claim])=>claim.kind!=='realized').map(([ref,claim])=>
            ({ref,sha256:hash(claim),claim,parts:claim.selectedParts}))
          const storedSource=reservation.legSources?.find(row=>row.legId===leg.id),source=storedSource??reservationLotSource(reservation,leg.id)
          parent=this.resolveMappedLotLeg(costProofs,ctx,leg,source,buildLegacyPairingLedger({accountId,
            sources:this.sources.legacyManualPlans??new Map(),verifiedArtifacts:this.sources.verifiedArtifacts}),storedSource)??undefined
          if(parent)reservation.lotAllocationProofs=[...(reservation.lotAllocationProofs??[]),{legId:leg.id,proof:parent}]
        }
        fact=await this.repository.entity<ExecutionFact&{sourceHash:string;recordedAt:string}>(principal.principalId,accountId,
          'execution-fact',hash([identity.brokerExecutionId,'fill']),tx)??undefined
        if(!fact||fact.reservationId!==reservation.id||fact.legId!==leg.id||fact.eventType!=='fill'||fact.direction!=='sell'
          ||fact.quantity===null||fact.grossAmount===null||fact.feeAmount===null
          ||fact.brokerExecutionId!==identity.brokerExecutionId||hash(fact)!==identity.eventSha256||input.eventId!==fact.brokerExecutionId)
          fail('LOT_REALIZED_EVENT_CONFLICT')
      }
      if(!parent||claim.parentEvidenceSha256!==parent.sha256||claim.principalId!==principal.principalId||claim.accountId!==accountId
        ||claim.holdingId!==parent.claim.holdingId||claim.assetId!==parent.claim.assetId||claim.market!==parent.claim.market
        ||claim.currency!==parent.claim.currency||claim.ruleSha256!==parent.claim.ruleSha256
        ||hash(claim.scope)!==hash(parent.claim.scope))fail('LOT_REALIZED_SCOPE_MISMATCH')
      const holding=ctx.snapshot?.holdings.find(row=>row.holdingId===claim.holdingId)
      if(!holding||claim.snapshotId!==ctx.snapshot!.snapshotId||claim.snapshotVersion!==ctx.snapshotVersion
        ||claim.sourceSetSha256!==ctx.snapshot!.sourceSetSha256||claim.holdingVersion!==holding.version
        ||claim.roleVersion!==(ctx.roleVersion??0)||claim.sliceVersion!==ctx.sliceVersion
        ||compareTransitionCashInstants(claim.asOf,event?.occurredAt??fact!.occurredAt)<0)fail('LOT_REALIZED_SCOPE_MISMATCH')
      validateSharedLotParts(principal.principalId,accountId,[{ownerId:'identity',proof:parent.claim,parts:[]},{ownerId:'identity',proof:claim,parts:[]}])
      const catalog=compileLotCatalog(principal.principalId,accountId,parent.claim.roots),selected=selectLotParts(catalog,claim.selectedParts)
      if(claim.selectedParts.some(part=>!parent!.parts.some(original=>hash(original)===hash(part))))fail('LOT_REALIZED_PART_CONFLICT')
      const execution=claim.execution,filledQuantity=event?.eventType==='fill'?event.quantity:fact!.quantity!
      const gross=event?.eventType==='fill'?event.gross:fact!.grossAmount!
      if(units(execution.quantity)!==units(filledQuantity)||selected.reduce((sum,part)=>sum+units(part.quantity),0n)!==units(filledQuantity)
        ||execution.evidenceSha256!==identity.eventSha256||execution.legId!==identity.legId||units(execution.gross,2)!==units(gross,2))
        fail('LOT_REALIZED_QUANTITY_CONFLICT')
      if(event?.eventType==='fill'){
        if(claim.settlementEvidence){
          const settlement=obligation!.events.find(row=>row.eventId===claim.settlementEvidence!.eventId)
          if(settlement?.eventType!=='settled'||hash(settlement)!==claim.settlementEvidence.sha256
            ||settlement.brokerNamespace!==event.brokerNamespace||settlement.market!==event.market
            ||settlement.brokerOrderId!==event.brokerOrderId
            ||compareTransitionCashInstants(settlement.occurredAt,event.occurredAt)<0
            ||compareTransitionCashInstants(claim.asOf,settlement.occurredAt)<0
            ||compareTransitionCashInstants(claim.asOf,settlement.recordedAt)<0)fail('LOT_REALIZED_SETTLEMENT_REQUIRED')
          const parts=settlement.parts.filter(part=>part.fillId===event.brokerExecutionId)
          if(!parts.length||parts.some(part=>part.fee===null||part.tax===null||part.net===null)
            ||parts.reduce((sum,part)=>sum+units(part.quantity),0n)!==units(event.quantity)
            ||parts.reduce((sum,part)=>sum+units(part.gross,2),0n)!==units(event.gross,2)
            ||execution.fee===null||execution.tax===null
            ||parts.reduce((sum,part)=>sum+units(part.fee!,2),0n)!==units(execution.fee,2)
            ||parts.reduce((sum,part)=>sum+units(part.tax!,2),0n)!==units(execution.tax,2))fail('LOT_REALIZED_SETTLEMENT_REQUIRED')
          if(event.fee!==null&&units(event.fee,2)!==units(execution.fee,2)
            ||event.tax!==null&&units(event.tax,2)!==units(execution.tax,2))fail('LOT_REALIZED_FEES_MISMATCH')
        }else if(execution.fee!==event.fee||execution.tax!==event.tax)fail('LOT_REALIZED_FEES_MISMATCH')
      }else if(execution.fee===null||execution.tax===null||units(execution.fee,2)+units(execution.tax,2)!==units(fact!.feeAmount!,2))
        fail('LOT_REALIZED_FEES_MISMATCH')
      let netProfit:string|undefined
      if(execution.fee!==null&&execution.tax!==null)netProfit=signedMoney(units(execution.gross,2)-units(execution.fee,2)-units(execution.tax,2)
        -selected.reduce((sum,part)=>sum+units(part.costAmount,2)+units(part.buyFeeAmount,2)
          -(part.dividendBasis==='additional'?units(part.dividendAmount,2):0n),0n))
      const proof:LotAllocationProof={ref:input.ref,sha256:input.sha256,claim,parts:claim.selectedParts,...(netProfit===undefined?{}:{netProfit})}
      const previous=currentRealizedLotProofs(prior??[]).find(item=>item.claim.realizedFill?.eventId===input.eventId&&item.claim.realizedFill.ownerKind===input.ownerKind
        &&item.claim.realizedFill.ownerId===input.ownerId)
      const unchanged=prior?.some(item=>item.sha256===proof.sha256)||previous&&!claim.supersedesRealizedSha256
        &&hash({fill:previous.claim.realizedFill,parts:previous.parts,netProfit:previous.netProfit??null})
          ===hash({fill:identity,parts:proof.parts,netProfit:proof.netProfit??null})
      const next=unchanged?prior!:[...(prior??[]),proof],current=currentRealizedLotProofs(next)
      if(obligation){
        const progress=foldTransitionObligation(obligation.acceptedQuantity,obligation.withdrawnQuantity,obligation.events,
          new Set(obligation.includedFillIds),new Set(obligation.settledFillIds))
        heldLotParts(parent.claim,parent.parts,progress.filledQuantity,decimal(units(progress.openQuantity)+units(progress.unsubmittedQuantity)),
          current.map(item=>({eventId:item.claim.realizedFill!.eventId,quantity:item.claim.execution.quantity,parts:item.parts})))
        obligation.realizedLotProofs=next
      }else{
        const owner=reservation!,leg=owner.legs.find(row=>row.id===identity.legId)!,filled=owner.filledQuantities[leg.id]??'0'
        const active=owner.status==='released'||owner.status==='settled'||owner.cancelledLegs.includes(leg.id)?'0':decimal(units(leg.quantity)-units(filled))
        heldLotParts(parent.claim,parent.parts,filled,active,current.filter(item=>item.claim.realizedFill?.legId===leg.id)
          .map(item=>({eventId:item.claim.realizedFill!.eventId,quantity:item.claim.execution.quantity,parts:item.parts})))
        owner.realizedLotProofs=next;updated.set(owner.id,owner)
      }
    }
    return [...updated.values()]
  }

  private async prepareTransitionDirectives(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    policy:TransitionPolicy,policyId:string,version:number,tx:SqlClient){
    if(!policy.directives?.length&&!policy.revokedDirectiveIds?.length)return []
    const history=foldTransitionDirectives(await this.repository.entities<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',tx))
    for(const id of policy.revokedDirectiveIds??[])if(!history.known.has(id))fail('TRANSITION_DIRECTIVE_NOT_FOUND')
    const result:TransitionDirective[]=[]
    for(const input of policy.directives??[]){
      const rule=policy.releaseRules.find(row=>row.ruleId===input.ruleRef),roleId=input.scope.kind==='transition_role'?input.scope.roleId:null
      const holding=ctx.snapshot?.holdings.find(row=>row.holdingId===input.holdingId)
      const role=roleId?ctx.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId&&row.holdingId===input.holdingId):null
      if(!holding||!policy.scope.some(row=>row.holdingId===input.holdingId&&row.roleId===roleId)
        ||roleId&&(!role||role.managedSliceId!==null))fail('TRANSITION_DIRECTIVE_SCOPE_MISMATCH')
      const scopeNode=transitionQuantityNodes(ctx).find(row=>row.holdingId===input.holdingId
        &&(roleId?row.kind==='role'&&row.referenceId===roleId:row.kind==='unmanaged_residual'))
      if(!scopeNode||units(scopeNode.quantity)<=0n)fail('TRANSITION_DIRECTIVE_SCOPE_MISMATCH')
      if(!rule||hash(rule)!==input.ruleSha256||rule.reasonType!==input.reasonType||!rule.holdingIds.includes(input.holdingId)
        ||rule.sourceRef!==input.sourceRef||rule.sourceSha256!==input.sourceSha256||rule.rowId!==input.rowId||rule.asOf!==input.asOf)
        fail('TRANSITION_DIRECTIVE_RULE_REQUIRED')
      if(compareTransitionCashInstants(input.effectiveFrom,policy.effectiveFrom)<0
        ||compareTransitionCashInstants(input.validUntil,policy.validUntil)>0
        ||compareTransitionCashInstants(input.asOf,input.effectiveFrom)>0)fail('TRANSITION_DIRECTIVE_INTERVAL_INVALID')
      const previous=history.known.get(input.directiveId)
      let lotProfitProof=previous?.lotProfitProof
      if(input.reasonType==='profit_release'&&!previous){
        const at=this.clock().toISOString()
        const evidence=[...this.sources.evidence.values()].find(row=>row.accountId===accountId&&row.snapshotHash===hash(ctx.snapshot)
          &&Date.parse(row.asOf)<=Date.parse(at)&&Date.parse(row.expiresAt)>Date.parse(at)
          &&row.engineOutput.legs.some(leg=>leg.direction==='sell'&&leg.instrumentId===holding.assetId
            &&units(leg.quantity)===units(scopeNode.quantity)&&rule.limitPrice!==null&&units(leg.price)===units(rule.limitPrice)))
        const leg=evidence?.engineOutput.legs.find(leg=>leg.direction==='sell'&&leg.instrumentId===holding.assetId
          &&units(leg.quantity)===units(scopeNode.quantity)&&rule.limitPrice!==null&&units(leg.price)===units(rule.limitPrice))
        const terms=evidence?.executionTerms.find(row=>row.instrumentId===holding.assetId)
        if(!leg||!evidence||!terms||terms.settlement!=='known'||terms.cooling==='unknown'||terms.feeAmount!==leg.fee)
          fail('EXECUTION_TERMS_REQUIRED')
        if(!evidence.quotes.some(row=>row.instrumentId===holding.assetId&&Date.parse(row.observedAt)<=Date.parse(at)
          &&Date.parse(row.publishedAt)<=Date.parse(at)))fail('QUOTE_REQUIRED')
        if(!evidence.risk.withinLimits||evidence.risk.snapshotId!==ctx.snapshot?.snapshotId||evidence.risk.missingDimensions.length)
          fail('HARD_RISK_EVIDENCE_REQUIRED')
        lotProfitProof=await this.prepareLotProfitUsing(principal,accountId,ctx,tx,{kind:'directive',targetId:input.directiveId,
          holdingId:holding.holdingId,scope:input.scope,quantity:scopeNode.quantity,rule,profitEvidence:input.profitEvidence,evidence,leg},at)
        if(compareTransitionCashInstants(input.validUntil,lotProfitProof.claim.validUntil)>0)fail('TRANSITION_DIRECTIVE_INTERVAL_INVALID')
      }
      const row:TransitionDirective=previous??{...input,principalId:principal.principalId,accountId,policyId,policyVersion:version,
        security:{assetId:holding.assetId,market:holding.market,currency:holding.currency},...(lotProfitProof?{lotProfitProof}:{})}
      const {principalId:_principal,accountId:_account,policyId:_policy,policyVersion:_version,security:_security,lotProfitProof:_profit,...priorInput}=row
      if(history.revoked.has(input.directiveId)||hash(priorInput)!==hash(input)
        ||row.security.assetId!==holding.assetId||row.security.market!==holding.market||row.security.currency!==holding.currency)
        fail('TRANSITION_DIRECTIVE_IDENTITY_CONFLICT')
      if(!this.transitionDirectiveSourceCurrent(principal.principalId,accountId,ctx,row))fail('TRANSITION_DIRECTIVE_SOURCE_REQUIRED')
      result.push(row)
    }
    return result
  }

  private async assertTransitionDirectionsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,
    legs:readonly AdviceLeg[],options:{sources?:ReadonlyMap<string,Pick<CoordinatedLeg,'roleId'|'parentOrderId'|'lotRef'>>;
      independentLegIds?:ReadonlySet<string>;instruments?:readonly PlanningEvidence['instruments'][number][]}={}){
    if(!legs.some(row=>row.direction==='buy'))return
    const directives=(await this.transitionDirectivesUsing(principal,accountId,ctx,tx)).filter(row=>row.status==='active')
    if(!directives.length)return
    const pairing=buildLegacyPairingLedger({sources:this.sources.legacyManualPlans??new Map(),accountId,verifiedArtifacts:this.sources.verifiedArtifacts})
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    for(const leg of legs.filter(row=>row.direction==='buy')){
      const instruments=(options.instruments??[...this.factSources(ctx).instruments.values()]).filter(row=>row.instrumentId===leg.instrumentId)
      const identities=new Map(instruments.map(row=>[hash([row.market,row.currency]),row]))
      const instrument=identities.size===1?[...identities.values()][0]:null
      const source=options.sources?.get(leg.id),order=source?.parentOrderId
      const parentFact=order?pairing.parentFillByOrderId.get(order):null
      const parent=parentFact?.instrumentId===leg.instrumentId?parentFact:null
      const parents=order?obligations.filter(row=>row.assetId===leg.instrumentId&&row.market===instrument?.market
        &&row.currency===instrument?.currency&&row.events.some(event=>event.eventType==='fill'&&event.brokerOrderId===order)):[]
      const lot=source?.lotRef?pairing.lotByRef.get(source.lotRef):null
      const parentRoles=new Set([parent?.roleId,...parents.map(row=>row.scope.kind==='transition_role'?row.scope.roleId:null)].filter((id):id is string=>!!id))
      const parentHoldings=new Set([lot?.holdingId,...parents.map(row=>row.holdingId)].filter((id):id is string=>!!id))
      if(parentRoles.size>1||parentHoldings.size>1)fail('TRANSITION_DIRECTION_SCOPE_UNRESOLVED')
      const blockers=transitionDirectionBlockers(ctx,directives,{legId:leg.id,instrumentId:leg.instrumentId,
        market:instrument?.market??null,currency:instrument?.currency??null,holdingId:leg.holdingId,roleId:source?.roleId??null,
        sliceId:leg.allocationSliceId,parentRoleId:[...parentRoles][0]??null,parentHoldingId:[...parentHoldings][0]??null,
        parentExpected:!!order||!!source?.lotRef,parentResidual:parents.some(row=>row.scope.kind==='unmanaged_residual'),
        independentPurposeProven:options.independentLegIds?.has(leg.id)??false})
      if(blockers.length)fail(blockers[0])
    }
  }

  private async independentFundingReleasesUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient){
    return (await this.repository.entities<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',tx))
      .flatMap(row=>row.fundingBindingReleases??[])
  }

  private async assertIndependentPhysicalOriginUsing(principal:PlatformPrincipal,accountId:string,
    claim:IndependentFundingClaim,tx:SqlClient){
    const origin=claim.economicOrigin,resourceKey=independentFundingOriginKey(claim)
    const same=(source:{sourceRef:string;sourceSha256:string;rowId:string})=>origin.rowId===source.rowId
      &&(origin.sourceRef===source.sourceRef||origin.sourceSha256===source.sourceSha256)
    const transfers=await this.transitionTransferState(principal,tx)
    if(transfers.parts.some(row=>row.part.accountId===accountId&&row.part.currency===claim.currency&&row.part.direction==='credit'
      &&same(row.part)&&(row.part.fundingBatchRef!==null&&row.part.fundingBatchRef!==undefined
        ||transfers.links.some(link=>link.creditPartKey===row.id&&link.fundingBridge))))
      fail('TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT')
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    if(obligations.some(row=>row.currency===claim.currency&&row.fundingBatchRef
      &&row.events.some(event=>event.eventType==='settled'&&same(event.source))))
      fail('TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT')
    const previous=(await this.independentFundingReleasesUsing(principal,accountId,tx)).map(row=>row.claim)
    const receipts=await this.repository.entities<{externalSpendAttributions?:ExternalSpendAttribution[]}>(
      principal.principalId,accountId,'transition-reconciliation',tx)
    for(const record of receipts.flatMap(row=>row.externalSpendAttributions??[]))
      if(record.claim.attribution.kind==='independent')previous.push(record.claim.attribution.originClaim)
    for(const other of previous)if(other.currency===claim.currency&&same(other.economicOrigin)){
      if(independentFundingOriginKey(other)===resourceKey
        &&(compareTransitionCashInstants(other.economicOrigin.firstAvailableAt,origin.firstAvailableAt)!==0
          ||units(other.economicOrigin.initialCapacity,2)!==units(origin.initialCapacity,2)))fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
      if(independentFundingOriginKey(other)!==resourceKey||hash(other.economicOrigin)!==hash(origin))
        fail('TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT')
    }
  }

  private async independentFundingClaimUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    binding:TransitionFundingBinding,purposeId:string,tx:SqlClient,selection?:{ref:string;sha256:string},originKey?:string){
    const snapshot=ctx.snapshot
    if(!snapshot||snapshot.cash.availableAmount===null||snapshot.cash.frozenAmount===null)fail('TRANSITION_INDEPENDENT_SOURCE_REQUIRED')
    const sources=accountFactSources(this.sources,principal.principalId,accountId,this.clock())
    const trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts
    const matches=[...sources.independentFundingSources.entries()].filter(([ref,claim])=>
      (!selection||(selection.ref===ref&&selection.sha256===hash(claim)))&&trusted.get(ref)===hash(claim)
      &&claim.bindingId===binding.id&&claim.bindingSha256===hash(binding)&&claim.familyKey===binding.familyKey
      &&claim.independentPurposeId===purposeId&&claim.principalId===principal.principalId&&claim.accountId===accountId
      &&claim.currency===snapshot.currency&&hash(claim.batchRef)===hash(binding.batchRef)
      &&claim.snapshotId===snapshot.snapshotId&&claim.sourceSetSha256===snapshot.sourceSetSha256
      &&claim.cashMaterialSha256===transitionCashMaterialHash(ctx)&&compareTransitionCashInstants(claim.asOf,this.clock().toISOString())<=0
      &&compareTransitionCashInstants(claim.asOf,snapshot.cash.asOf)>=0&&compareTransitionCashInstants(claim.validUntil,this.clock().toISOString())>0
      &&(!originKey||independentFundingOriginKey(claim)===originKey))
    if(matches.length!==1)fail('TRANSITION_INDEPENDENT_SOURCE_REQUIRED')
    const [ref,raw]=matches[0],claim=independentFundingClaimSchema.parse(raw),resourceKey=independentFundingOriginKey(claim)
    await this.assertIndependentPhysicalOriginUsing(principal,accountId,claim,tx)
    if(compareTransitionCashInstants(claim.economicOrigin.firstAvailableAt,claim.asOf)>0)fail('TRANSITION_INDEPENDENT_SOURCE_REQUIRED')
    if(units(claim.currentBalance,2)>units(snapshot.cash.availableAmount,2)+units(snapshot.cash.frozenAmount,2))
      fail('TRANSITION_INDEPENDENT_BALANCE_INVALID')
    const batches=await this.repository.entities<TransitionFundingBatch>(principal.principalId,accountId,'transition-funding-batch',tx)
    if(batches.some(row=>!claim.excludedBatchRefs.some(excluded=>hash(excluded)===hash(row.batchRef))))
      fail('TRANSITION_INDEPENDENT_DISJOINT_PROOF_REQUIRED')
    const prior=await this.independentFundingReleasesUsing(principal,accountId,tx)
    for(const release of prior){
      if(release.resourceKey===resourceKey){
        if(compareTransitionCashInstants(release.claim.economicOrigin.firstAvailableAt,claim.economicOrigin.firstAvailableAt)!==0
          ||units(release.claim.economicOrigin.initialCapacity,2)!==units(claim.economicOrigin.initialCapacity,2))
          fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
      }else if(!claim.disjointOriginKeys.includes(release.resourceKey))fail('TRANSITION_INDEPENDENT_DISJOINT_PROOF_REQUIRED')
    }
    const external=await this.confirmedExternalSpendsUsing(principal,accountId,tx)
    for(const record of external){
      if(record.independentResourceKey===resourceKey&&record.claim.attribution.kind==='independent'
        &&hash(record.claim.attribution.originClaim.economicOrigin)!==hash(claim.economicOrigin))
        fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
    }
    const facts=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    const reservations=await this.repository.entities<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>(
      principal.principalId,accountId,'reservation',tx)
    for(const id of claim.coveredExecutionIds){
      const fact=facts.find(row=>row.eventType==='fill'&&hash([row.brokerExecutionId,'fill'])===id)
      const reservation=fact&&reservations.find(row=>row.id===fact.reservationId)
      const recorded=external.find(row=>row.factId===id&&row.independentResourceKey===resourceKey)
      if(!fact||fact.direction!=='buy'||compareTransitionCashInstants(fact.occurredAt,claim.asOf)>0
        ||!(recorded&&storedExecutionHash(fact)===recorded.claim.fact.storedFactSha256
          &&compareTransitionCashInstants(recorded.claim.debit.payment.debitedAt,snapshot.cash.asOf)<=0)
          &&(reservation?.transitionDependencyRef?.kind!=='independent'
            ||reservation.transitionDependencyRef.independentFunding?.resourceKey!==resourceKey))
        fail('TRANSITION_INDEPENDENT_COVERAGE_INVALID')
    }
    return {ref,claim,resourceKey}
  }

  private async validateTransitionOperatingMode(principal: PlatformPrincipal, accountId: string,
    ctx: AccountContext, policy: TransitionPolicy, tx: SqlClient) {
    if (policy.mode !== 'target_operating') return
    if (!ctx.snapshot || !hasCompleteFactCoverage(ctx) || policy.completionTolerance === null) fail('TRANSITION_TARGET_NOT_PROVEN')
    const obligations = await this.repository.entities<TransitionObligation>(principal.principalId, accountId, 'transition-obligation', tx)
    if (obligations.some(row => !foldTransitionObligation(row.acceptedQuantity, row.withdrawnQuantity, row.events,
      new Set(row.includedFillIds), new Set(row.settledFillIds)).closed)) fail('TRANSITION_OBLIGATION_OPEN')
    const original = await this.repository.entities<Reservation>(principal.principalId, accountId, 'reservation', tx)
    if (original.some(row => !['released', 'settled'].includes(row.status)) || ctx.snapshot.pendingOrders.length)
      fail('TRANSITION_OBLIGATION_OPEN')
    const terminal = policy.targets.filter(row => row.layer === 'terminal')
    if (!terminal.length || ctx.snapshot.currency !== 'CNY') fail('TRANSITION_TARGET_NOT_PROVEN')
    const projection = projectTransition(ctx, principal.principalId, accountId)
    if (!projection.totalValuationComplete || projection.unconfirmedBudgetAttribution
      || projection.holdings.some(row => units(row.unallocatedQuantity) > 0n)) fail('TRANSITION_TARGET_NOT_PROVEN')
    const tolerance = units(policy.completionTolerance, 2)
    for (const target of terminal) {
      if (target.currency !== 'CNY') fail('TRANSITION_TARGET_NOT_PROVEN')
      let actual: bigint | null = null, expected: bigint | null = target.amount === null ? null : units(target.amount, 2)
      if (target.bucket) {
        const evidence = [...this.sources.evidence.values()].find(row => row.accountId === accountId
          && row.snapshotHash === hash(ctx.snapshot) && row.engineOutput.portfolio
          && Date.parse(row.expiresAt) > this.clock().getTime())
        const portfolio = evidence?.engineOutput.portfolio
        if (target.budgetKey !== 'permanent_portfolio' || !portfolio) fail('TRANSITION_TARGET_NOT_PROVEN')
        try {
          actual = units(portfolio.accountTotal, 2) * units(String(portfolio.currentWeights[target.bucket]), 2) / 10000n
          if (target.weightPercent !== null) expected = units(portfolio.accountTotal, 2) * units(String(target.weightPercent), 2) / 10000n
        } catch { fail('TRANSITION_TARGET_NOT_PROVEN') }
      } else {
        const budget = projection.budgets.find(row => canonicalBudgetKey(row.strategyKey) === target.budgetKey)
        if (budget && budget.accountObservedHeadroomCny !== null) actual = units(budget.knownOccupiedCny, 2)
      }
      if (actual === null || expected === null || (actual > expected ? actual - expected : expected - actual) > tolerance)
        fail('TRANSITION_TARGET_NOT_PROVEN')
    }
  }

  private async importedFundingSourceUsing(principal:PlatformPrincipal,accountId:string,target:AccountContext,
    selected:NonNullable<TransitionPolicy['importedFundingBindings']>[number],tx:SqlClient,retained=false){
    const batchRef=selected.fundingBatchRef,sourceId=batchRef.sourceAccountId,at=this.clock()
    // Check the source grant before reading its policy, snapshots or transfer identities.
    this.authorize(principal,sourceId)
    if(sourceId===accountId||batchRef.principalId!==principal.principalId)fail('ACCOUNT_MISMATCH')
    const source=await this.repository.read(principal.principalId,sourceId,tx)
    const root=await this.repository.entity<TransitionFundingBatch>(principal.principalId,sourceId,
      'transition-funding-batch',hash(batchRef),tx)
    const anchor=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,sourceId,
      'transition-policy',selected.sourcePolicyId,tx)
    const original=root?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,sourceId,
      'transition-policy',root.policyRootId,tx):null
    const current=source.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,sourceId,
      'transition-policy',source.transitionManagement.activePolicyId,tx):null
    if(!root||!anchor||!original||!current||hash(root.batchRef)!==hash(batchRef)||root.purposeId!==selected.purposeId
      ||!retained&&current.id!==anchor.id||anchor.version>current.version
      ||![anchor,current].every(row=>row.fundingBatches.some(item=>hash(item.batchRef)===hash(batchRef)))
      ||compareTransitionCashInstants(current.policy.effectiveFrom,at.toISOString())>0
      ||compareTransitionCashInstants(current.policy.validUntil,at.toISOString())<=0)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const rulesDigest=transitionFundingRulesDigest(original.policy.rules)
    if([anchor,current].some(row=>transitionFundingRulesDigest(row.policy.rules)!==rulesDigest))fail('TRANSITION_FUNDING_RULE_CHANGED')
    this.assertTransitionPolicySources(principal.principalId,sourceId,current.policy)
    const transfers=await this.transitionTransferState(principal,tx)
    const active=new Set(activeTransitionTransferParts(transfers.parts).map(row=>row.id))
    const superseded=new Set(transfers.links.flatMap(row=>row.supersedesLinkId?[row.supersedesLinkId]:[]))
    const bridges=transfers.links.filter(row=>!superseded.has(row.id)&&row.sourceAccountId===sourceId&&row.targetAccountId===accountId
      &&row.fundingBridge&&hash(row.fundingBridge.claim.batchRef)===hash(batchRef))
    if(!bridges.length)fail('TRANSITION_FUNDING_BRIDGE_REQUIRED')
    const eligiblePartKeys=new Set<string>()
    for(const link of bridges){
      const bridge=link.fundingBridge!,debit=transfers.parts.find(row=>row.id===link.debitPartKey),credit=transfers.parts.find(row=>row.id===link.creditPartKey)
      if(!debit||!credit||!active.has(debit.id)||!active.has(credit.id)||bridge.claim.policyRootId!==root.policyRootId
        ||bridge.claim.purposeId!==root.purposeId||bridge.claim.rulesDigest!==rulesDigest||bridge.sourceSha256!==hash(bridge.claim)
        ||bridge.claim.principalId!==principal.principalId||bridge.claim.targetAccountId!==accountId
        ||hash(credit.part)!==bridge.claim.creditPartSha256||hash(debit.part)!==bridge.claim.debitPartSha256)continue
      const available=transitionTransferCoverage(debit,source,at)==='included'&&transitionTransferCoverage(credit,target,at)==='included'
        &&Boolean(link.validation?.availabilityClaimSha256)
        &&(link.validation!.targetCashMaterialSha256===transitionCashMaterialHash(target)
          ||target.transitionTransferCoverage?.some(row=>row.partKey===credit.id
            &&['verified_legacy_delta','verified_source_availability','verified_spend_continuity'].includes(row.proofKind)
            &&row.cashMaterialSha256===transitionCashMaterialHash(target)))
      if(available)for(const fragment of bridge.fragments)eligiblePartKeys.add(fragment.key)
    }
    if(!eligiblePartKeys.size)fail('TRANSFER_FUNDING_AVAILABILITY_REQUIRED')
    validateTransferFundingFragments(bridges.map(row=>row.fundingBridge!))
    const history=await this.transferredSourceFundingUsing(principal,sourceId,source,batchRef,tx)
    return {root,original,current,bridges,eligiblePartKeys,source,pinDigest:hash({root,current,anchor,bridges,eligiblePartKeys:[...eligiblePartKeys].sort(),
      sourceSnapshot:source.snapshot,targetSnapshot:target.snapshot,sourceCoverage:source.transitionTransferCoverage??[],
      targetCoverage:target.transitionTransferCoverage??[],withdrawals:history.withdrawals})}
  }

  private async mutateTransitionPolicy(principal: PlatformPrincipal, input: MutationV2, tx: SqlClient, ctx: AccountContext) {
    type PreparedPolicy = { id: string; expectedModeVersion: number; expectedTransitionPolicyVersion: number;
      policy: TransitionPolicy; roots: TransitionFundingBatch[]; bindings: TransitionFundingBinding[]; releases:IndependentFundingRelease[];
      directives:TransitionDirective[]; importedPins?:Array<{bindingId:string;pinDigest:string}> }
    type PolicyDraft = { id: string; kind: string; payload: unknown; payloadHash: string; dependencyDigest: string;
      expiresAt: string; prepared: PreparedPolicy }
    const state = this.transitionManagement(ctx)
    if (input.action === 'previewTransitionPolicy') {
      const payload = transitionPayloadSchemas.previewTransitionPolicy.parse(input.payload)
      if (payload.expectedModeVersion !== state.modeVersion || payload.expectedTransitionPolicyVersion !== state.transitionPolicyVersion)
        fail('VERSION_CONFLICT')
      if (Date.parse(payload.policy.validUntil) <= this.clock().getTime()) fail('TRANSITION_POLICY_EXPIRED')
      this.assertTransitionPolicySources(principal.principalId, input.accountId, payload.policy)
      const id = randomUUID(), roots: TransitionFundingBatch[] = [], bindings: TransitionFundingBinding[] = []
      const directives=await this.prepareTransitionDirectives(principal,input.accountId,ctx,payload.policy,id,state.transitionPolicyVersion+1,tx)
      for (const batch of payload.policy.fundingBatches) {
        if (batch.sourceAccountId !== input.accountId) fail('ACCOUNT_MISMATCH')
        const rule = payload.policy.releaseRules.find(row => row.ruleId === batch.releaseRuleId)!
        let root: TransitionFundingBatch | null = null
        if (batch.existingBatchRef) {
          if (batch.existingBatchRef.principalId !== principal.principalId || batch.existingBatchRef.sourceAccountId !== input.accountId)
            fail('ACCOUNT_MISMATCH')
          root = await this.repository.entity<TransitionFundingBatch>(principal.principalId, input.accountId,
            'transition-funding-batch', hash(batch.existingBatchRef), tx)
          if (!root || root.releaseRuleId !== batch.releaseRuleId || root.purposeId !== batch.purposeId
            || hash(root.scope) !== hash(batch.scope) || hash(root.holdingIds) !== hash(rule.holdingIds))
            fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        }
        if (!root) {
          const batchRef = { principalId: principal.principalId, sourceAccountId: input.accountId, fundingBatchId: randomUUID() }
          root = { id: hash(batchRef), batchRef, policyRootId: id, sourceAccountId: input.accountId,
            releaseRuleId: batch.releaseRuleId, scope: batch.scope, holdingIds: rule.holdingIds,
            purposeId: batch.purposeId, createdAt: this.clock().toISOString() }
        }
        roots.push(root)
      }
      for (const binding of payload.policy.runFundingBindings) {
        if((await this.independentFundingReleasesUsing(principal,input.accountId,tx)).some(row=>row.bindingId===binding.bindingId))
          fail('TRANSITION_FUNDING_BINDING_RELEASED')
        const existing = await this.repository.entity<TransitionFundingBinding>(principal.principalId, input.accountId,
          'transition-funding-binding', binding.bindingId, tx)
        const batchIndex = payload.policy.fundingBatches.findIndex(row => row.batchLocalId === binding.batchLocalId)
        const root = roots[batchIndex]
        if (existing) {
          if (existing.importedSourcePolicyId || existing.seedRunId !== binding.runId || existing.seedRunSha256 !== binding.runSha256
            || existing.instanceId !== binding.instanceId || hash(existing.batchRef) !== hash(root.batchRef))
            fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
          bindings.push(existing); continue
        }
        const run = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', binding.runId, tx)
        if (!run || run.instanceId !== binding.instanceId || !run.boundPolicy || run.decisionStatus
          || run.independentFundingProvenance || hash(run) !== binding.runSha256) fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const source=this.transitionFundingSourceIdentity(principal,input.accountId,binding.instanceId,run.boundPolicy,
          run.sourceSnapshotHash,run.sourceSliceHash)
        if(!source)fail('FUNDING_BINDING_SOURCE_REQUIRED')
        const stable = { batchRef: root.batchRef, instanceId: binding.instanceId,
          strategyReleaseId: run.boundPolicy.releaseId, releaseArtifactSha256:source.releaseArtifactSha256,
          planningPurposeId: root.purposeId,sourceFamilyId:source.sourceFamilyId }
        const prepared={ ...stable, id: binding.bindingId, policyId: id, policyVersion: state.transitionPolicyVersion + 1,
          familyKey: fundingFamilyKey(stable), seedRunId: run.id, seedRunSha256: binding.runSha256,
          seedIdentitySha256:transitionFundingSeedIdentity(principal.principalId,input.accountId,run),createdAt: this.clock().toISOString() }
        assertTransitionFundingPredecessor(run,prepared)
        bindings.push(prepared)
      }
      const importedPins:Array<{bindingId:string;pinDigest:string}>=[]
      for(const selected of payload.policy.importedFundingBindings??[]){
        if((await this.independentFundingReleasesUsing(principal,input.accountId,tx)).some(row=>row.bindingId===selected.bindingId))
          fail('TRANSITION_FUNDING_BINDING_RELEASED')
        const existing=await this.repository.entity<TransitionFundingBinding>(principal.principalId,input.accountId,
          'transition-funding-binding',selected.bindingId,tx)
        if(existing&&(existing.importedSourcePolicyId!==selected.sourcePolicyId||hash(existing.batchRef)!==hash(selected.fundingBatchRef)
          ||existing.planningPurposeId!==selected.purposeId||existing.instanceId!==selected.instanceId
          ||existing.seedRunId!==selected.runId||existing.seedRunSha256!==selected.runSha256))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const origin=await this.importedFundingSourceUsing(principal,input.accountId,ctx,selected,tx,Boolean(existing))
        importedPins.push({bindingId:selected.bindingId,pinDigest:origin.pinDigest})
        if(existing){bindings.push(existing);continue}
        const run=await this.repository.entity<PlatformRun>(principal.principalId,input.accountId,'run',selected.runId,tx)
        if(!run||run.instanceId!==selected.instanceId||!run.boundPolicy||run.decisionStatus
          ||run.independentFundingProvenance||hash(run)!==selected.runSha256)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const source=this.transitionFundingSourceIdentity(principal,input.accountId,selected.instanceId,run.boundPolicy,
          run.sourceSnapshotHash,run.sourceSliceHash)
        if(!source)fail('FUNDING_BINDING_SOURCE_REQUIRED')
        const stable={batchRef:origin.root.batchRef,instanceId:selected.instanceId,strategyReleaseId:run.boundPolicy.releaseId,
          releaseArtifactSha256:source.releaseArtifactSha256,planningPurposeId:selected.purposeId,sourceFamilyId:source.sourceFamilyId}
        const prepared:TransitionFundingBinding={...stable,id:selected.bindingId,policyId:id,policyVersion:state.transitionPolicyVersion+1,
          familyKey:fundingFamilyKey(stable),seedRunId:run.id,seedRunSha256:selected.runSha256,
          seedIdentitySha256:transitionFundingSeedIdentity(principal.principalId,input.accountId,run),
          importedSourcePolicyId:selected.sourcePolicyId,createdAt:this.clock().toISOString()}
        assertTransitionFundingPredecessor(run,prepared);bindings.push(prepared)
      }
      const releases:IndependentFundingRelease[]=[]
      for(const selected of payload.policy.fundingBindingReleases??[]){
        if(!state.activeFundingBindingIds?.includes(selected.bindingId))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const binding=await this.repository.entity<TransitionFundingBinding>(principal.principalId,input.accountId,
          'transition-funding-binding',selected.bindingId,tx)
        if(!binding)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const source=await this.independentFundingClaimUsing(principal,input.accountId,ctx,binding,selected.independentPurposeId,tx,
          {ref:selected.fundingSourceRef,sha256:selected.fundingSourceSha256})
        const previous=(await this.independentFundingReleasesUsing(principal,input.accountId,tx)).filter(row=>row.resourceKey===source.resourceKey)
        const coveredExternal=(await this.confirmedExternalSpendsUsing(principal,input.accountId,tx))
          .filter(row=>row.independentResourceKey===source.resourceKey&&source.claim.coveredExecutionIds.includes(row.factId))
          .reduce((sum,row)=>sum+units(row.claim.fact.paidAmount,2),0n)
        const limits=previous.length?previous.map(row=>units(row.anchorCapacity,2)):
          [units(source.claim.economicOrigin.initialCapacity,2),units(source.claim.currentBalance,2)+coveredExternal]
        releases.push({id:randomUUID(),policyId:id,bindingId:binding.id,bindingSha256:hash(binding),instanceId:binding.instanceId,
          familyKey:binding.familyKey,independentPurposeId:selected.independentPurposeId,resourceKey:source.resourceKey,
          anchorCapacity:decimal(limits.reduce((a,b)=>a<b?a:b),2),
          sourceRef:source.ref,sourceSha256:hash(source.claim),claim:source.claim})
      }
      for(const release of releases)for(const other of releases)if(other.resourceKey===release.resourceKey
        &&(compareTransitionCashInstants(other.claim.economicOrigin.firstAvailableAt,release.claim.economicOrigin.firstAvailableAt)!==0
          ||units(other.claim.economicOrigin.initialCapacity,2)!==units(release.claim.economicOrigin.initialCapacity,2)))
        fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
      for(const release of releases)release.anchorCapacity=decimal(releases.filter(row=>row.resourceKey===release.resourceKey)
        .reduce((limit,row)=>units(row.anchorCapacity,2)<limit?units(row.anchorCapacity,2):limit,units(release.anchorCapacity,2)),2)
      for(const release of releases)if(releases.some(other=>other.resourceKey!==release.resourceKey
        &&!release.claim.disjointOriginKeys.includes(other.resourceKey)))fail('TRANSITION_INDEPENDENT_DISJOINT_PROOF_REQUIRED')
      await this.validateTransitionOperatingMode(principal, input.accountId, ctx, payload.policy, tx)
      const draft: PolicyDraft = { id: randomUUID(), kind: input.action, payload, payloadHash: hash(payload),
        dependencyDigest: this.transitionPolicyDependency(ctx, payload.policy, principal.principalId, input.accountId), expiresAt: payload.policy.validUntil,
        prepared: { id, ...payload, roots, bindings, releases, directives,importedPins } }
      await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draft.id, draft)
      return this.result(principal, input.accountId, ctx, { schemaVersion: 'fams.two-strategy.result.v2', instanceId: null,
        draft, before: projectAccountTransition(ctx, null, input.accountId),
        after: { mode: payload.policy.mode, policy: payload.policy, fundingBatches: roots, fundingBindingReleases:releases,directives },
        effects: { bankBalanceChange: '0', holdingQuantityChange: '0', obligationChange: '0' },
        requiredConfirmation: { draftId: draft.id, payloadHash: draft.payloadHash } }, 'confirmation_required')
    }
    const ref = transitionPayloadSchemas.confirmTransitionPolicy.parse(input.payload)
    const draft = await this.repository.entity<PolicyDraft>(principal.principalId, input.accountId, 'draft', ref.draftId, tx)
    if (!draft || draft.kind !== 'previewTransitionPolicy' || hash(draft.payload) !== draft.payloadHash) fail('DRAFT_MISMATCH')
    const payload = transitionPayloadSchemas.previewTransitionPolicy.parse(draft.payload)
    if (Date.parse(draft.expiresAt) <= this.clock().getTime()) fail('TRANSITION_POLICY_EXPIRED')
    this.assertTransitionPolicySources(principal.principalId, input.accountId, payload.policy)
    if (payload.expectedModeVersion !== state.modeVersion || payload.expectedTransitionPolicyVersion !== state.transitionPolicyVersion
      || draft.dependencyDigest !== this.transitionPolicyDependency(ctx, payload.policy, principal.principalId, input.accountId)) fail('VERSION_CONFLICT')
    await this.validateTransitionOperatingMode(principal, input.accountId, ctx, payload.policy, tx)
    const directives=await this.prepareTransitionDirectives(principal,input.accountId,ctx,payload.policy,draft.prepared.id,state.transitionPolicyVersion+1,tx)
    if(hash(directives)!==hash(draft.prepared.directives??[]))fail('VERSION_CONFLICT')
    for(const selected of payload.policy.importedFundingBindings??[]){
      const origin=await this.importedFundingSourceUsing(principal,input.accountId,ctx,selected,tx,true)
      if(draft.prepared.importedPins?.find(row=>row.bindingId===selected.bindingId)?.pinDigest!==origin.pinDigest)fail('VERSION_CONFLICT')
    }
    for (const binding of draft.prepared.bindings) {
      const existing = await this.repository.entity(principal.principalId, input.accountId, 'transition-funding-binding', binding.id, tx)
      if(existing&&hash(existing)!==hash(binding))fail('VERSION_CONFLICT')
      if (!existing) {
        const run = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', binding.seedRunId, tx)
        if (!run || run.decisionStatus || run.independentFundingProvenance || hash(run) !== binding.seedRunSha256) fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        assertTransitionFundingPredecessor(run,binding)
        assertTransitionFundingSeedIdentity(principal.principalId,input.accountId,run,binding)
        const source=run.boundPolicy?this.transitionFundingSourceIdentity(principal,input.accountId,binding.instanceId,
          run.boundPolicy,run.sourceSnapshotHash,run.sourceSliceHash):null
        if(!source||source.releaseArtifactSha256!==binding.releaseArtifactSha256||source.sourceFamilyId!==binding.sourceFamilyId)
          fail('FUNDING_BINDING_SOURCE_REQUIRED')
      }
    }
    const releases=draft.prepared.releases??[]
    if(releases.length!==(payload.policy.fundingBindingReleases??[]).length)fail('DRAFT_MISMATCH')
    for(const release of releases){
      const binding=await this.repository.entity<TransitionFundingBinding>(principal.principalId,input.accountId,'transition-funding-binding',release.bindingId,tx)
      if(!binding||hash(binding)!==release.bindingSha256||!state.activeFundingBindingIds?.includes(binding.id))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
      const source=await this.independentFundingClaimUsing(principal,input.accountId,ctx,binding,release.independentPurposeId,tx,
        {ref:release.sourceRef,sha256:release.sourceSha256})
      if(hash(source.claim)!==hash(release.claim)||source.resourceKey!==release.resourceKey)fail('VERSION_CONFLICT')
    }
    const retainedFundingBindingIds = [...new Set([...(state.activeFundingBindingIds ?? []), ...draft.prepared.bindings.map(row => row.id)])]
      .filter(id=>!releases.some(row=>row.bindingId===id))
    const record: TransitionPolicyRecord = { id: draft.prepared.id, version: state.transitionPolicyVersion + 1,
      policy: transitionPolicySchema.parse(payload.policy), payloadSha256: hash(payload.policy), confirmedAt: this.clock().toISOString(),
      fundingBatches: payload.policy.fundingBatches.map((row, index) => ({ batchLocalId: row.batchLocalId,
        batchRef: draft.prepared.roots[index].batchRef })), retainedFundingBindingIds, fundingBindingReleases:releases,
      ...(directives.length?{directives}:{}),...(payload.policy.revokedDirectiveIds?.length?{revokedDirectiveIds:payload.policy.revokedDirectiveIds}:{}) }
    for (const root of draft.prepared.roots) await this.repository.put(tx, principal.principalId, input.accountId, 'transition-funding-batch', root.id, root)
    for (const binding of draft.prepared.bindings) await this.repository.put(tx, principal.principalId, input.accountId, 'transition-funding-binding', binding.id, binding)
    await this.repository.put(tx, principal.principalId, input.accountId, 'transition-policy', record.id, record)
    ctx.transitionManagement = { ...state, mode: payload.policy.mode, source: 'explicit', modeVersion: state.modeVersion + 1,
      transitionPolicyVersion: record.version, activePolicyId: record.id, activeFundingBindingIds: retainedFundingBindingIds,
      activeIndependentFundingRefs:[...new Set([...(state.activeIndependentFundingRefs??[]),...releases.map(row=>row.id)])],
      dataReadiness: !ctx.snapshot ? 'missing' : hasCompleteFactCoverage(ctx) ? 'confirmed' : 'partial' }
    return this.result(principal, input.accountId, ctx, { schemaVersion: 'fams.two-strategy.result.v2', instanceId: null,
      context: ctx, transition: projectAccountTransition(ctx, record, input.accountId), policy: record,
      effects: { bankBalanceChange: '0', holdingQuantityChange: '0', obligationChange: '0' } })
  }

  private async transitionConstraintsUsing(principal: PlatformPrincipal, accountId: string, ctx: AccountContext, tx: SqlClient,
    reservationProjection?:Reservation[]) {
    const obligations = await this.repository.entities<TransitionObligation>(principal.principalId, accountId, 'transition-obligation', tx)
    const quantities: QuantityObligation[] = obligations.map(transitionObligationQuantity)
    const coverage:SellableCoverage[]=ctx.transitionFactCoverage&&ctx.snapshot&&ctx.transitionFactCoverage.snapshotId===ctx.snapshot.snapshotId
      ?ctx.transitionFactCoverage.rows.filter(row=>row.kind==='open_order').map(row=>{
        if(row.kind!=='open_order')fail('TRANSITION_COVERAGE_SCOPE_MISMATCH')
        const obligation=obligations.find(item=>item.id===row.obligationId)
        if(!obligation)fail('TRANSITION_OBLIGATION_NOT_FOUND')
        return {snapshotId:row.snapshotId,holdingId:obligation.holdingId,orderKey:row.orderKey,deductedQuantity:row.sellableDeductedQuantity}
      }):[]
    const reservations = reservationProjection??await this.repository.entities<Reservation>(principal.principalId, accountId, 'reservation', tx)
    const nodes = transitionQuantityNodes(ctx)
    const invalidCoverageHoldings=new Set<string>()
    for (const reservation of reservations) {
      if (['released','settled'].includes(reservation.status)) continue
      for (const leg of reservation.legs) {
        if (leg.direction !== 'sell' || reservation.cancelledLegs.includes(leg.id)) continue
        const remaining = units(leg.quantity) - units(reservation.filledQuantities[leg.id] ?? '0')
        if (remaining <= 0n) continue
        const holdings=ctx.snapshot?.holdings.filter(row=>row.assetId===leg.instrumentId
          &&(leg.holdingId===null||leg.holdingId===row.holdingId))??[]
        if(holdings.length!==1){
          for(const holding of holdings)quantities.push({id:hash(['original',reservation.id,leg.id,holding.holdingId]),
            holdingId:holding.holdingId,nodeKey:null,unsubmittedQuantity:decimal(remaining),openOrders:[],uncoveredFills:[]})
          continue
        }
        const holding=holdings[0]
        const source = reservation.legSources?.find(row => row.legId === leg.id)
        const slice = (ctx.managedSlices ?? ctx.assignment?.allocations ?? []).find(row => row.sliceId === leg.allocationSliceId && row.holdingId === holding.holdingId)
        const role = source?.roleId ? nodes.find(row => row.kind === 'role' && row.referenceId === source.roleId && row.holdingId === holding.holdingId) : null
        const rows=ctx.cashCoverage&&ctx.snapshot&&ctx.cashCoverage.snapshotId===ctx.snapshot.snapshotId?ctx.cashCoverage.rows.filter(row=>
          row.reservationId===reservation.id&&row.legId===leg.id&&row.coverageKind==='open_order'):[]
        const covered=rows.reduce((sum,row)=>sum+units(row.coveredQuantity),0n)
        if(covered>remaining)invalidCoverageHoldings.add(holding.holdingId)
        const openOrders=rows.map(row=>{
          const order=ctx.snapshot!.pendingOrders.find(item=>item.orderId===row.brokerOrderId)
          if(!order||order.holdingId!==holding.holdingId||order.direction!=='sell'||order.quantity===null
            ||units(order.quantity)!==units(row.coveredQuantity))invalidCoverageHoldings.add(holding.holdingId)
          const orderKey=hash(['original',reservation.id,leg.id,row.brokerOrderId])
          coverage.push({snapshotId:ctx.snapshot!.snapshotId,holdingId:holding.holdingId,orderKey,deductedQuantity:row.coveredQuantity})
          return {orderKey,quantity:row.coveredQuantity}
        })
        quantities.push({ id: hash(['original',reservation.id,leg.id]), holdingId: holding.holdingId,
          nodeKey: role?.key ?? (slice ? transitionNodeKey('managed_slice',holding.holdingId,slice.sliceId) : null),
          unsubmittedQuantity: decimal(remaining>covered?remaining-covered:0n), openOrders, uncoveredFills: [] })
      }
    }
    const deducted=new Map<string,bigint>()
    for(const row of coverage)deducted.set(row.holdingId,(deducted.get(row.holdingId)??0n)+units(row.deductedQuantity))
    for(const [holdingId,quantity]of deducted){
      const holding=ctx.snapshot!.holdings.find(row=>row.holdingId===holdingId)
      if(!holding||holding.frozenQuantity===null||quantity>units(holding.frozenQuantity))invalidCoverageHoldings.add(holdingId)
    }
    for(const row of quantities)if(invalidCoverageHoldings.has(row.holdingId))row.nodeKey=null
    return { obligations, quantities, reservations,coverage:coverage.filter(row=>!invalidCoverageHoldings.has(row.holdingId)) }
  }

  private transitionPlanDependency(ctx: AccountContext, policy: TransitionPolicyRecord | null,
    obligations: TransitionObligation[], reservations: Reservation[]) {
    const state = this.transitionManagement(ctx)
    return hash({ policyId: policy?.id ?? null, policyVersion: state.transitionPolicyVersion,
      modeVersion: state.modeVersion, snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion,
      roleVersion: ctx.roleVersion ?? 0, headId: state.planHeadId, headVersion: state.planHeadVersion,
      obligations: obligations.map(row => [row.id,row.version]).sort(), reservations: hash(reservations) })
  }

  private async assertTransitionOwnershipUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    before:AccountContext,after:AccountContext,factFills?:readonly TransitionFactFill[]){
    if(factFills===undefined&&before.snapshot?.sourceSetSha256===after.snapshot?.sourceSetSha256){
      const priorNodes=transitionQuantityNodes(before),nextNodes=transitionQuantityNodes(after)
      for(const directive of (await this.transitionDirectivesUsing(principal,accountId,before,tx)).filter(row=>row.status==='active')){
        if(directive.scope.kind==='transition_role'){
          const roleId=directive.scope.roleId
          const prior=before.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId&&row.holdingId===directive.holdingId)
          const next=after.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId&&row.holdingId===directive.holdingId)
          if(prior&&(!next||next.managedSliceId!==null||units(next.quantity)<units(prior.quantity)))
            fail('TRANSITION_DIRECTIVE_SCOPE_ACTIVE')
        }else{
          const prior=priorNodes.find(row=>row.kind==='unmanaged_residual'&&row.holdingId===directive.holdingId)
          const next=nextNodes.find(row=>row.kind==='unmanaged_residual'&&row.holdingId===directive.holdingId)
          if(prior&&(!next||units(next.quantity)<units(prior.quantity)))fail('TRANSITION_DIRECTIVE_SCOPE_ACTIVE')
        }
      }
    }
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    if(!obligations.length)return
    const nodes=new Map(transitionQuantityNodes(after).map(row=>[row.key,row]))
    const changedHoldings=new Set((after.snapshot?.holdings??[]).filter(holding=>{
      const beforeRows={quantity:before.snapshot?.holdings.find(row=>row.holdingId===holding.holdingId)?.quantity??null,
        managed:(before.managedSlices??before.assignment?.allocations??[]).filter(row=>row.holdingId===holding.holdingId),
        roles:before.roleAllocationSet?.input.rows.filter(row=>row.holdingId===holding.holdingId)??[]}
      const afterRows={quantity:holding.quantity,managed:(after.managedSlices??after.assignment?.allocations??[]).filter(row=>row.holdingId===holding.holdingId),
        roles:after.roleAllocationSet?.input.rows.filter(row=>row.holdingId===holding.holdingId)??[]}
      return hash(beforeRows)!==hash(afterRows)
    }).map(row=>row.holdingId))
    const projection=projectTransitionConstraints(after,obligations.map(transitionObligationQuantity),[])
    for(const node of projection.nodes)if(changedHoldings.has(node.holdingId)&&units(node.occupiedQuantity)>units(node.quantity))fail('TRANSITION_OBLIGATION_OPEN')
    for(const obligation of obligations){
      const progress=foldTransitionObligation(obligation.acceptedQuantity,obligation.withdrawnQuantity,obligation.events,
        new Set(obligation.includedFillIds),new Set(obligation.settledFillIds))
      if(progress.closed)continue
      const quantity=transitionObligationQuantity(obligation)
      const book=units(quantity.unsubmittedQuantity)+quantity.openOrders.reduce((sum,row)=>sum+units(row.quantity),0n)
        +quantity.uncoveredFills.reduce((sum,row)=>sum+units(row.quantity),0n)
      const node=nodes.get(obligation.nodeKey)
      if(!node||node.holdingId!==obligation.holdingId||units(node.quantity)<book)fail('TRANSITION_OBLIGATION_OPEN')
      if(obligation.scope.kind==='transition_role'){
        const roleId=obligation.scope.roleId
        const prior=before.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId)
        const current=after.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId)
        if(factFills!==undefined&&prior&&current){
          const {expectedHoldingVersion:_beforeVersion,quantity:beforeQuantity,...priorIdentity}=prior
          const {expectedHoldingVersion:currentVersion,quantity:currentQuantity,...currentIdentity}=current
          const released=factFills.filter(fill=>fill.holdingId===obligation.holdingId&&fill.scope.kind==='transition_role'
            &&fill.scope.roleId===roleId).reduce((sum,fill)=>sum+units(fill.quantity),0n)
          if(hash(priorIdentity)!==hash(currentIdentity)||units(currentQuantity)!==units(beforeQuantity)-released
            ||currentVersion!==after.snapshot?.holdings.find(row=>row.holdingId===obligation.holdingId)?.version)
            fail('TRANSITION_OBLIGATION_OPEN')
        }else if(hash(prior??null)!==hash(current??null))fail('TRANSITION_OBLIGATION_OPEN')
      }
    }
  }

  private async knownTransitionTransfersUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    ctx:AccountContext,snapshot:Snapshot){
    type Classification={ref:string;sha256:string;snapshotSourceSetSha256:string}
    const known=await this.repository.entities<Classification>(principal.principalId,accountId,'transition-transfer-source',tx)
    for(const row of this.factSources({...ctx,snapshot}).namedTransfers){
      const id=hash(row)
      if(!known.some(old=>old.id===id)){
        await this.repository.put(tx,principal.principalId,accountId,'transition-transfer-source',id,row)
        known.push({...row,id})
      }
    }
    return known.filter(row=>row.snapshotSourceSetSha256===snapshot.sourceSetSha256)
  }

  private async retainKnownTransitionSources(principal:PlatformPrincipal,accountId:string,action:string){
    if(!['previewFacts','confirmFacts','previewTransitionReconciliation','confirmTransitionReconciliation'].includes(action))return
    const rows=accountFactSources(this.sources,principal.principalId,accountId,this.clock()).namedTransfers
    if(!rows.length)return
    // This restriction comes from loaded trusted sources, not the proposed financial
    // change. A rejected command must not erase it and open an unprotected retry.
    await this.repository.transaction(async tx=>{
      await tx.$executeRawUnsafe('UPDATE PlatformCandidateMutex SET value=value WHERE id=1')
      for(const row of rows)await this.repository.put(tx,principal.principalId,accountId,'transition-transfer-source',hash(row),row)
    })
  }

  private async assertTransitionSnapshotUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    ctx:AccountContext,snapshot:Snapshot){
    if((await this.knownTransitionTransfersUsing(principal,accountId,tx,ctx,snapshot)).length)
      fail('TRANSITION_RECONCILIATION_REQUIRED')
    if(ctx.snapshot?.sourceSetSha256===snapshot.sourceSetSha256)return
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const open=obligations.filter(row=>!foldTransitionObligation(row.acceptedQuantity,row.withdrawnQuantity,row.events,
      new Set(row.includedFillIds),new Set(row.settledFillIds)).closed)
    const cashNumbers=(value:Snapshot)=>[value.currency,value.cash.availableAmount,value.cash.frozenAmount,value.cash.inTransitAmount]
    for(const obligation of open){
      const identity=(value:Snapshot|undefined)=>{
        const holding=value?.holdings.find(row=>row.holdingId===obligation.holdingId)
        return holding?{holdingId:holding.holdingId,assetId:holding.assetId,symbol:holding.symbol,market:holding.market,
          currency:holding.currency,quantity:holding.quantity,sellableQuantity:holding.sellableQuantity,frozenQuantity:holding.frozenQuantity}:null
      }
      const orders=(value:Snapshot|undefined)=>value?.pendingOrders.filter(row=>row.holdingId===obligation.holdingId)??[]
      if(!ctx.snapshot||hash(identity(ctx.snapshot))!==hash(identity(snapshot))||hash(orders(ctx.snapshot))!==hash(orders(snapshot))
        ||hash(cashNumbers(ctx.snapshot))!==hash(cashNumbers(snapshot)))fail('TRANSITION_RECONCILIATION_REQUIRED')
    }
    if(ctx.snapshot&&hash([ctx.snapshot.currency,ctx.snapshot.cash.availableAmount,ctx.snapshot.cash.frozenAmount,ctx.snapshot.cash.inTransitAmount])
      !==hash([snapshot.currency,snapshot.cash.availableAmount,snapshot.cash.frozenAmount,snapshot.cash.inTransitAmount])){
      const transfers=await this.transitionTransferState(principal,tx)
      if(ctx.transitionManagement||transfers.parts.some(row=>row.part.accountId===accountId||row.part.counterpartyAccountId===accountId))
        fail('TRANSITION_RECONCILIATION_REQUIRED')
    }
  }

  private async assertTransitionSellLegsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient,legs:readonly AdviceLeg[],roles:ReadonlyMap<string,string|null>=new Map(),reservationProjection?:Reservation[]){
    const state=await this.transitionConstraintsUsing(principal,accountId,ctx,tx,reservationProjection)
    const requests=legs.filter(leg=>leg.direction==='sell').map(leg=>{
      const candidates=ctx.snapshot?.holdings.filter(row=>row.assetId===leg.instrumentId&&(leg.holdingId===null||row.holdingId===leg.holdingId))??[]
      if(candidates.length!==1)fail('TRANSITION_SCOPE_UNRESOLVED')
      const holding=candidates[0],role=roles.get(leg.id)
      return {nodeKey:role?transitionNodeKey('role',holding.holdingId,role):leg.allocationSliceId
        ?transitionNodeKey('managed_slice',holding.holdingId,leg.allocationSliceId):transitionNodeKey('holding',holding.holdingId),quantity:leg.quantity}
    })
    if(requests.length)validateTransitionSellRequests(ctx,state.quantities,state.coverage,requests)
  }

  private async prepareTransitionSteps(principal: PlatformPrincipal, accountId: string, tx: SqlClient,
    ctx: AccountContext, policy: TransitionPolicyRecord,
    selection: Extract<ReturnType<typeof transitionPayloadSchemas.previewTransitionPlan.parse>,{intent:'propose'}>['selection'],
    at=this.clock().toISOString()) {
    const constraints = await this.transitionConstraintsUsing(principal,accountId,ctx,tx)
    const steps: TransitionPlanStep[] = []
    const fundingDependencies=new Map<string,FundingDependency>()
    const selectedRunIds=new Set<string>()
    const roots = await this.repository.entities<TransitionFundingBatch>(principal.principalId,accountId,'transition-funding-batch',tx)
    const sources = this.factSources(ctx), now = Date.parse(at)
    const freshPolicy = policy.id === ctx.transitionManagement?.activePolicyId
      && Date.parse(policy.policy.effectiveFrom) <= now && Date.parse(policy.policy.validUntil) > now
    for (const selected of selection) {
      const blockers: string[] = []
      let fundingBatchRef: TransitionPlanStep['fundingBatchRef'] = null
      let evidenceSha256: string | null = null
      let transferTarget:TransitionPlanStep['transferTarget']
      let transitionDependencyRef:TransitionDependencyRef|undefined
      let lotProfitProof:LotAllocationProof|undefined
      if (!freshPolicy) blockers.push('TRANSITION_POLICY_EXPIRED')
      if (selected.kind === 'release') {
        const holding = ctx.snapshot?.holdings.find(row => row.holdingId === selected.holdingId)
        const rule = policy.policy.releaseRules.find(row => row.ruleId === selected.ruleId)
        if (!holding || holding.version !== selected.expectedHoldingVersion) fail('HOLDING_VERSION_CONFLICT')
        if (!rule || !rule.holdingIds.includes(holding.holdingId) || rule.reasonType !== selected.reasonType
          || !policy.policy.scope.some(row => row.holdingId === holding.holdingId
            && (selected.scope.kind === 'unmanaged_residual' ? row.roleId === null : row.roleId === selected.scope.roleId))) fail('TRANSITION_RULE_SCOPE_MISMATCH')
        if (rule.maximumQuantity !== null && units(selected.quantity) > units(rule.maximumQuantity)) fail('TRANSITION_RULE_QUANTITY_LIMIT')
        if (selected.limitPrice !== rule.limitPrice) fail('TRANSITION_RULE_PRICE_MISMATCH')
        const nodeKey = releaseScopeNode(ctx,holding.holdingId,selected.scope)
        if (!hasCompleteFactCoverage(ctx)) blockers.push('FACT_COVERAGE_REQUIRED')
        if (this.sources.normalMode && (sources.transitionPolicyRefs.get(rule.sourceRef)?.sha256 !== rule.sourceSha256
          || !sources.transitionPolicyRefs.get(rule.sourceRef)?.purposes.has('transition_release_rule')
          || Date.parse(rule.asOf) > now))
          blockers.push('TRANSITION_RULE_SOURCE_REQUIRED')
        const batches = roots.filter(root => policy.fundingBatches.some(row => hash(row.batchRef) === hash(root.batchRef)))
          .flatMap(root => root.holdingIds.map(holdingId => ({ batchRef:root.batchRef, policyId:policy.id,
            policyVersion:policy.version, holdingId, scope:root.scope, ruleId:root.releaseRuleId, purposeId:root.purposeId })))
        fundingBatchRef = resolveReleaseFundingBatch({principalId:principal.principalId,accountId,policyId:policy.id,
          policyVersion:policy.version,holdingId:holding.holdingId,scope:selected.scope,ruleId:rule.ruleId,
          selected:selected.fundingBatchRef,standaloneAllowed:!policy.policy.runFundingBindings.length},batches)
        const metadata = sources.instruments.get(holding.assetId)
        if (!metadata || metadata.market !== holding.market || metadata.currency !== holding.currency
          || Date.parse(metadata.effectiveFrom) > now || metadata.effectiveUntil !== null && Date.parse(metadata.effectiveUntil) <= now)
          blockers.push('INSTRUMENT_METADATA_REQUIRED')
        else if (units(selected.quantity) % units(metadata.lotSize) !== 0n) blockers.push('TRADING_UNIT_MISMATCH')
        const evidence = [...this.sources.evidence.values()].find(row => row.accountId === accountId
          && row.snapshotHash === hash(ctx.snapshot) && Date.parse(row.asOf) <= now && Date.parse(row.expiresAt) > now
          && row.engineOutput.legs.some(leg => leg.instrumentId === holding.assetId && leg.direction === 'sell'
            && leg.quantity === selected.quantity && (selected.limitPrice === null || leg.price === selected.limitPrice)))
        const leg = evidence?.engineOutput.legs.find(leg => leg.instrumentId === holding.assetId && leg.direction === 'sell'
          && leg.quantity === selected.quantity && (selected.limitPrice === null || leg.price === selected.limitPrice))
        const terms = evidence?.executionTerms.find(row => row.instrumentId === holding.assetId)
        evidenceSha256 = evidence ? hash(evidence) : null
        if (!leg || !terms || terms.settlement !== 'known' || terms.cooling === 'unknown' || terms.feeAmount !== leg.fee)
          blockers.push('EXECUTION_TERMS_REQUIRED')
        if (!evidence?.quotes.some(row => row.instrumentId === holding.assetId && Date.parse(row.observedAt) <= now
          && Date.parse(row.publishedAt) <= now)) blockers.push('QUOTE_REQUIRED')
        if (!evidence?.risk.withinLimits || evidence.risk.snapshotId !== ctx.snapshot?.snapshotId || evidence.risk.missingDimensions.length)
          blockers.push('HARD_RISK_EVIDENCE_REQUIRED')
        if(selected.reasonType==='profit_release'){
          if(!leg||!evidence)blockers.push('TRANSITION_LOT_NET_PROFIT_REQUIRED')
          else try{
            lotProfitProof=await this.prepareLotProfitUsing(principal,accountId,ctx,tx,{kind:'release',targetId:selected.stepId,
              holdingId:holding.holdingId,scope:selected.scope.kind==='unmanaged_residual'?{kind:'unmanaged_residual'}:{kind:'transition_role',roleId:selected.scope.roleId},
              quantity:selected.quantity,rule,profitEvidence:selected.profitEvidence,evidence,leg},at)
          }catch(error){blockers.push(error instanceof Error?error.message:'TRANSITION_LOT_NET_PROFIT_REQUIRED')}
        }
        try { validateTransitionSellRequests(ctx,constraints.quantities,constraints.coverage,[{nodeKey,quantity:selected.quantity}]) }
        catch(error) { blockers.push(error instanceof Error ? error.message : 'TRANSITION_SCOPE_UNRESOLVED') }
      } else if (selected.kind === 'qualified_run') {
        if(selectedRunIds.has(selected.runId))fail('DUPLICATE_PLAN_SOURCE')
        selectedRunIds.add(selected.runId)
        try{
          const run=await this.repository.entity<PlatformRun>(principal.principalId,accountId,'run',selected.runId,tx)
          if(!run||run.instanceId!==selected.instanceId||hash(run)!==selected.runSha256)fail('TRANSITION_RUN_IDENTITY_CHANGED')
          const view=instanceView(ctx,selectInstance(ctx,principal.principalId,accountId,selected.instanceId))
          const preview=await this.acceptQualifiedRunUsing(principal,{accountId,payload:{runId:run.id,decision:'accepted'}},tx,view,true,at)
          const dependency=preview.fundingDependency as FundingDependency|null
          if(!dependency||dependency.reference.bindingId!==selected.bindingId
            ||hash(dependency.reference.batchRef)!==hash(selected.fundingBatchRef))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
          transitionDependencyRef=dependency.reference;fundingBatchRef=dependency.reference.batchRef
          fundingDependencies.set(run.id,dependency)
          evidenceSha256=hash({runSha256:selected.runSha256,transitionDependencyRef})
        }catch(error){blockers.push(error instanceof Error?error.message:'PLAN_NOT_ELIGIBLE')}
      } else if (selected.kind === 'funding_intent'&&selected.comparisonRef) {
        const row=this.transitionProjection(ctx,policy,accountId,new Date(at)).comparison?.rows.find(row=>row.id===selected.comparisonRef!.rowId)
        if(!row||hash(row)!==selected.comparisonRef.basisSha256||row.direction!=='increase'||row.layer!=='implementation'
          ||!policy.policy.selectedStage||row.budgetKey!==selected.targetBudgetKey||row.currency!==selected.currency
          ||row.differenceAmount!==selected.amount)blockers.push('TRANSITION_COMPARISON_CHANGED')
        evidenceSha256=hash({comparisonRef:selected.comparisonRef,currentBasis:row?hash(row):null})
      } else if (selected.kind === 'transfer_intent') {
        if (selected.targetAccountId === accountId) fail('TRANSFER_ACCOUNT_CONFLICT')
        if (selected.targetAccountId !== null && !principal.accountIds.has(selected.targetAccountId)) fail('ACCOUNT_MISMATCH')
        if (selected.targetAccountId === null) blockers.push('TRANSFER_TARGET_ACCOUNT_REQUIRED')
        else {
          const target = await this.repository.read(principal.principalId,selected.targetAccountId,tx)
          const directory = projectTransitionWorkspaces(principal.principalId,principal.accountIds,
            (this.sources.accountBindings??[]).filter(row=>row.validUntil>now),
            [{accountId:selected.targetAccountId,context:target}],new Set([selected.targetAccountId]))
          const binding = directory.workspaces.flatMap(group=>group.accounts)[0]
          if (!binding?.accountGroup || !binding.currency) blockers.push('TRANSFER_TARGET_BINDING_REQUIRED')
          else if (binding.accountGroup !== selected.targetWorkbench) fail('TRANSFER_WORKBENCH_MISMATCH')
          else {
            transferTarget={accountId:selected.targetAccountId,workbench:binding.accountGroup,currency:binding.currency}
            evidenceSha256=hash({transferTarget,sourceCurrency:selected.currency})
          }
        }
      }
      const conditionalOnly = blockers.length>0 && blockers.every(code=>code==='TRANSFER_TARGET_ACCOUNT_REQUIRED'||code==='TRANSFER_TARGET_BINDING_REQUIRED')
      steps.push({stepId:selected.stepId,selection:selected,readiness:conditionalOnly?'conditional':blockers.length?'blocked':'ready',
        blockers:[...new Set(blockers)],dependsOnStepIds:'dependsOnStepIds'in selected?selected.dependsOnStepIds:[],fundingBatchRef,evidenceSha256,
        ...(transitionDependencyRef?{transitionDependencyRef}:{}),...(lotProfitProof?{lotProfitProof}:{}),...(transferTarget?{transferTarget}:{})})
    }
    return {steps,fundingDependencies,evaluatedAt:at,...constraints}
  }

  private async mutateTransitionPlan(principal: PlatformPrincipal, input: MutationV2, tx: SqlClient, ctx: AccountContext) {
    type Preview = ReturnType<typeof transitionPayloadSchemas.previewTransitionPlan.parse>
    type PlanDraft = { id:string;kind:'previewTransitionPlan';payload:Preview;payloadHash:string;
      dependencyDigest:string;expiresAt:string|null;steps:TransitionPlanStep[] }
    const state = this.transitionManagement(ctx)
    const constraints = await this.transitionConstraintsUsing(principal,input.accountId,ctx,tx)
    const policy = state.activePolicyId ? await this.repository.entity<TransitionPolicyRecord>(principal.principalId,input.accountId,'transition-policy',state.activePolicyId,tx) : null
    const dependency = () => this.transitionPlanDependency(ctx,policy,constraints.obligations,constraints.reservations)
    const validateWithdrawals = (rows: Array<{obligationId:string;expectedVersion:number;quantity:string}>) => rows.map(row => {
      const obligation = constraints.obligations.find(item => item.id === row.obligationId)
      if (!obligation || obligation.accountId !== input.accountId) fail('TRANSITION_OBLIGATION_NOT_FOUND')
      if (obligation.version !== row.expectedVersion) fail('VERSION_CONFLICT')
      const progress = foldTransitionObligation(obligation.acceptedQuantity,obligation.withdrawnQuantity,obligation.events,
        new Set(obligation.includedFillIds),new Set(obligation.settledFillIds))
      if (progress.blockers.length || units(row.quantity) > units(progress.unsubmittedQuantity)) fail('TRANSITION_WITHDRAWAL_EXCEEDED')
      return {obligation,quantity:row.quantity}
    })
    if (input.action === 'previewTransitionPlan') {
      const payload = transitionPayloadSchemas.previewTransitionPlan.parse(input.payload)
      if (payload.expectedPlanHeadVersion !== state.planHeadVersion) fail('VERSION_CONFLICT')
      let steps:TransitionPlanStep[]=[], expiresAt:string|null=null
      if (payload.intent === 'propose') {
        if (!policy || payload.policyId !== policy.id || payload.policyVersion !== policy.version) fail('TRANSITION_POLICY_REQUIRED')
        if (payload.supersedesPlanId !== state.planHeadId) fail('VERSION_CONFLICT')
        steps = (await this.prepareTransitionSteps(principal,input.accountId,tx,ctx,policy,payload.selection)).steps
        expiresAt = policy.policy.validUntil
      } else validateWithdrawals(payload.withdrawals)
      const draft:PlanDraft={id:randomUUID(),kind:'previewTransitionPlan',payload,payloadHash:hash(payload),
        dependencyDigest:dependency(),expiresAt,steps}
      await this.repository.put(tx,principal.principalId,input.accountId,'draft',draft.id,draft)
      return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,draft,
        steps,comparison:this.transitionProjection(ctx,policy,input.accountId,this.clock()).comparison,
        requiredConfirmation:{draftId:draft.id,payloadHash:draft.payloadHash},
        effects:{bankBalanceChange:'0',holdingQuantityChange:'0',reservedQuantity:'0'}},'confirmation_required')
    }
    const decision = transitionPayloadSchemas.decideTransitionPlan.parse(input.payload)
    const draft = await this.repository.entity<PlanDraft>(principal.principalId,input.accountId,'draft',decision.draftId,tx)
    if (!draft || draft.kind !== 'previewTransitionPlan' || hash(draft.payload) !== draft.payloadHash) fail('DRAFT_MISMATCH')
    const payload = transitionPayloadSchemas.previewTransitionPlan.parse(draft.payload)
    const decisions = await this.repository.entities<{draftId:string}>(principal.principalId,input.accountId,'transition-decision',tx)
    if (decisions.some(row => row.draftId === draft.id)) fail('TRANSITION_DRAFT_ALREADY_DECIDED')
    if (payload.expectedPlanHeadVersion !== state.planHeadVersion) fail('VERSION_CONFLICT')
    const decisionId = randomUUID(), createdAt = this.clock().toISOString()
    let plan:TransitionStoredPlan|null=null
    if (decision.decision === 'withdraw_unsubmitted') {
      if (payload.intent !== 'withdraw_unsubmitted' || hash(payload.withdrawals) !== hash(decision.withdrawals)) fail('DRAFT_MISMATCH')
      for (const {obligation,quantity} of validateWithdrawals(decision.withdrawals)) {
        obligation.withdrawnQuantity=decimal(units(obligation.withdrawnQuantity)+units(quantity));obligation.version++
        await this.repository.put(tx,principal.principalId,input.accountId,'transition-obligation',obligation.id,obligation)
      }
      ctx.transitionManagement={...state,obligationSetVersion:state.obligationSetVersion+1}
    } else if (decision.decision === 'accept_subset') {
      if (payload.intent !== 'propose' || !policy || payload.policyId !== policy.id || payload.policyVersion !== policy.version
        || payload.supersedesPlanId !== state.planHeadId || dependency() !== draft.dependencyDigest) fail('VERSION_CONFLICT')
      const prepared=await this.prepareTransitionSteps(principal,input.accountId,tx,ctx,policy,payload.selection,createdAt)
      const selected=decision.selectedStepIds.map(id=>{
        const step=prepared.steps.find(row=>row.stepId===id)
        if(!step)fail('TRANSITION_STEP_NOT_FOUND')
        if(hash(step)!==hash(draft.steps.find(row=>row.stepId===id)))fail('VERSION_CONFLICT')
        if(step.readiness!=='ready')fail(step.blockers[0]??'TRANSITION_STEP_NOT_READY')
        if(step.dependsOnStepIds.some(id=>!decision.selectedStepIds.includes(id)))fail('TRANSITION_DEPENDENCY_PENDING')
        return step
      })
      const releases=selected.filter(row=>row.selection.kind==='release')
      const costReleases=releases.filter(row=>row.lotProfitProof)
      if(costReleases.length){
        const lotState=await this.lotUsageUsing(principal,input.accountId,ctx,tx,new Set(costReleases.map(row=>row.lotProfitProof!.claim.holdingId)))
        for(const row of costReleases)for(const other of releases)if(other!==row&&!other.lotProfitProof
          &&other.selection.kind==='release'&&other.selection.holdingId===row.lotProfitProof!.claim.holdingId
          &&this.lotScopesIntersect(other.selection.scope.kind==='unmanaged_residual'?{kind:'unmanaged_residual'}:{kind:'transition_role',roleId:other.selection.scope.roleId},row.lotProfitProof!.claim.scope))
          fail('LOT_PRIOR_CONSUMPTION_UNRESOLVED')
        this.assertLotProposals(principal,input.accountId,lotState,costReleases.map(row=>({ownerId:`release:${row.stepId}`,proof:row.lotProfitProof!})))
      }
      const selectedRunIds=new Set(selected.flatMap(row=>row.selection.kind==='qualified_run'?[row.selection.runId]:[]))
      this.assertTransitionFundingGroup(new Map([...prepared.fundingDependencies].filter(([id])=>selectedRunIds.has(id))))
      validateTransitionSellRequests(ctx,prepared.quantities,prepared.coverage,releases.map(row=>{
        const release=row.selection
        if(release.kind!=='release')fail('TRANSITION_STEP_NOT_FOUND')
        return {nodeKey:releaseScopeNode(ctx,release.holdingId,release.scope),quantity:release.quantity}
      }))
      const totals=new Map<string,bigint>()
      for(const row of releases){
        const release=row.selection
        if(release.kind!=='release')continue
        totals.set(release.ruleId,(totals.get(release.ruleId)??0n)+units(release.quantity))
      }
      for(const [ruleId,total]of totals){
        const maximum=policy.policy.releaseRules.find(row=>row.ruleId===ruleId)!.maximumQuantity
        const prior=prepared.obligations.filter(row=>row.policyId===policy.id&&row.ruleId===ruleId)
          .reduce((sum,row)=>sum+units(row.acceptedQuantity)-units(row.withdrawnQuantity),0n)
        if(maximum!==null&&prior+total>units(maximum))fail('TRANSITION_RULE_QUANTITY_LIMIT')
      }
      const id=randomUUID(),obligationIds:string[]=[]
      for(const row of releases){
        const release=row.selection
        if(release.kind!=='release')continue
        const holding=ctx.snapshot!.holdings.find(item=>item.holdingId===release.holdingId)!
        const rule=policy.policy.releaseRules.find(item=>item.ruleId===release.ruleId)!
        const obligation:TransitionObligation={id:randomUUID(),version:1,releaseLegId:randomUUID(),planId:id,
          policyId:policy.id,policyVersion:policy.version,accountId:input.accountId,holdingId:holding.holdingId,
          ruleId:rule.ruleId,expectedHoldingVersion:holding.version,sourceRef:rule.sourceRef,sourceSha256:rule.sourceSha256,
          assetId:holding.assetId,market:holding.market,currency:holding.currency,scope:release.scope,
          nodeKey:releaseScopeNode(ctx,holding.holdingId,release.scope),acceptedQuantity:release.quantity,withdrawnQuantity:'0',
          createdAt,expiresAt:policy.policy.validUntil,fundingBatchRef:row.fundingBatchRef,events:[],includedFillIds:[],settledFillIds:[],
          ...(row.lotProfitProof?{lotProfitProof:row.lotProfitProof}:{})}
        await this.repository.put(tx,principal.principalId,input.accountId,'transition-obligation',obligation.id,obligation)
        obligationIds.push(obligation.id)
      }
      for(const row of selected)if(row.selection.kind==='qualified_run'){
        const view=instanceView(ctx,selectInstance(ctx,principal.principalId,input.accountId,row.selection.instanceId))
        const accepted=await this.acceptQualifiedRunUsing(principal,{accountId:input.accountId,
          payload:{runId:row.selection.runId,decision:'accepted'}},tx,view,false,prepared.evaluatedAt)
        const actual=(accepted.plan as {transitionDependencyRef?:TransitionDependencyRef}).transitionDependencyRef
        if(!actual)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        row.previewTransitionDependencyRef=row.transitionDependencyRef
        row.transitionDependencyRef=actual
        row.evidenceSha256=hash({runSha256:row.selection.runSha256,transitionDependencyRef:actual})
      }
      plan={id,version:state.planHeadVersion+1,supersedesPlanId:state.planHeadId,policyId:policy.id,policyVersion:policy.version,
        createdAt,expiresAt:policy.policy.validUntil,steps:prepared.steps,selectedStepIds:decision.selectedStepIds,
        obligationIds,dependencyDigest:dependency()}
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-plan',plan.id,plan)
      ctx.transitionManagement={...state,planHeadId:plan.id,planHeadVersion:plan.version,
        obligationSetVersion:state.obligationSetVersion+(obligationIds.length?1:0)}
    } else if (payload.intent !== 'propose' && payload.intent !== 'withdraw_unsubmitted') fail('DRAFT_MISMATCH')
    const receipt={id:decisionId,draftId:draft.id,planId:plan?.id??null,decision:decision.decision,
      selectedStepIds:decision.selectedStepIds,withdrawals:decision.withdrawals,reason:decision.reason,createdAt}
    await this.repository.put(tx,principal.principalId,input.accountId,'transition-decision',receipt.id,receipt)
    return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
      decision:receipt,plan,context:ctx,effects:{bankBalanceChange:'0',holdingQuantityChange:'0'}})
  }

  private async transitionTransferState(principal:PlatformPrincipal,tx:SqlClient=this.repository.db){
    const rows=await tx.$queryRawUnsafe<Array<{kind:string;dataJson:string}>>(
      "SELECT kind,dataJson FROM PlatformAccountEntity WHERE principalId=? AND kind IN ('transition-transfer-part','transition-transfer-link') ORDER BY rowid",principal.principalId)
    return {parts:rows.filter(row=>row.kind==='transition-transfer-part').map(row=>JSON.parse(row.dataJson) as TransitionTransferRecord),
      links:rows.filter(row=>row.kind==='transition-transfer-link').map(row=>JSON.parse(row.dataJson) as TransitionTransferLink)}
  }

  private async retainTransitionSettlementsUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    before:AccountContext,after:AccountContext,proof:TransitionReconciliation['cashProof'],updated?:TransitionObligation[]){
    if(!before.snapshot||!after.snapshot)return
    type Continuation=NonNullable<AccountContext['transitionSettlementContinuations']>[number]
    const candidates=new Map<string,Continuation>()
    const all=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const obligations=[...new Map([...all,...(updated??[])].map(row=>[row.id,row])).values()]
    const history=await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)
    const priorContexts=[before,...history]
    const transitFloor=(row:Continuation['row'])=>{
      const obligation=obligations.find(item=>item.id===row.obligationId)
      const event=obligation?.events.find(event=>event.eventType==='settled'&&event.eventId===row.eventId)
      return obligation&&event?.eventType==='settled'?transitionLastInTransitAt(priorContexts,obligation,event):null
    }
    let discoverAvailabilityClock=false
    const key=(row:Continuation['row'])=>hash([row.obligationId,row.eventId,row.settlementId])
    for(const prior of before.transitionSettlementContinuations??[])candidates.set(key(prior.row),prior)
    const addOrigins=async(context:AccountContext)=>{
      const coverage=context.transitionFactCoverage
      if(!context.snapshot||context.snapshot.principalId!==principal.principalId||context.snapshot.accountId!==accountId
        ||coverage?.snapshotId!==context.snapshot.snapshotId||coverage.sourceSetSha256!==context.snapshot.sourceSetSha256)return
      const origin=await this.repository.entity<{reconciliationId?:string}>(principal.principalId,accountId,
        'transition-source-reconciliation',coverage.sourceSetSha256,tx)
      if(origin?.reconciliationId)for(const row of coverage.rows)if(row.kind==='included_settlement'&&row.cashLocation==='available'){
        const lastInTransit=transitFloor(row)
        if(lastInTransit&&compareTransitionCashInstants(context.snapshot.cash.asOf,lastInTransit)<=0)continue
        const receipt=await this.repository.entity<{sourceSnapshotId:string;obligationIds:string[]}>(principal.principalId,accountId,
          'transition-reconciliation',origin.reconciliationId,tx)
        if(!receipt||receipt.sourceSnapshotId!==row.snapshotId||!receipt.obligationIds.includes(row.obligationId))continue
        const existing=candidates.get(key(row))
        if(existing){
          if(hash(existing.row.parts)===hash(row.parts)&&(existing.availableAt===undefined
            ||compareTransitionCashInstants(context.snapshot.cash.asOf,existing.availableAt)<0))
            candidates.set(key(row),{...existing,row:structuredClone(row),originReconciliationId:origin.reconciliationId,
              originSnapshotId:row.snapshotId,availableAt:context.snapshot.cash.asOf,
              bridgeSha256:hash({previous:existing.bridgeSha256,clockOrigin:origin.reconciliationId,availableAt:context.snapshot.cash.asOf})})
          continue
        }
        discoverAvailabilityClock=true
        candidates.set(key(row),{row:structuredClone(row),originReconciliationId:origin.reconciliationId,originSnapshotId:row.snapshotId,
          cashMaterialSha256:transitionCashMaterialHash(context)!,availableAt:context.snapshot.cash.asOf,
          bridgeSha256:hash({origin:origin.reconciliationId,row,availableAt:context.snapshot.cash.asOf})})
      }
    }
    await addOrigins(before)
    const missingOrigin=obligations.some(obligation=>obligation.settledFillIds.length&&obligation.events.some(event=>event.eventType==='settled'
      &&!candidates.has(hash([obligation.id,event.eventId,event.settlementId]))))
    if(missingOrigin||discoverAvailabilityClock||[...candidates.values()].some(candidate=>candidate.availableAt===undefined))
      for(const historical of history)
      await addOrigins(historical)
    const retained:Continuation[]=[],oldCash=transitionCashMaterialHash(before),currentCash=transitionCashMaterialHash(after)!
    const usableProof=proof??(oldCash===currentCash?before.transitionFactCoverage?.cashProof:null)
    const proofSnapshot=proof?after.snapshot:before.snapshot
    for(const candidate of candidates.values()){
      const origin=await this.repository.entity<{sourceSnapshotId:string;obligationIds:string[]}>(principal.principalId,accountId,
        'transition-reconciliation',candidate.originReconciliationId,tx)
      if(!origin||origin.sourceSnapshotId!==candidate.originSnapshotId||!origin.obligationIds.includes(candidate.row.obligationId))continue
      const lastInTransit=transitFloor(candidate.row)
      const chronologyValid=Boolean(candidate.availableAt&&(!lastInTransit||compareTransitionCashInstants(candidate.availableAt,lastInTransit)>0))
      let continued=chronologyValid&&candidate.cashMaterialSha256===oldCash&&oldCash===currentCash
      const priorEvent=obligations.find(row=>row.id===candidate.row.obligationId)?.events
        .find(row=>row.eventType==='settled'&&row.eventId===candidate.row.eventId)
      const blockingProof=proof??(oldCash===currentCash?before.transitionFactCoverage?.cashProof:null)
      const explicit=priorEvent?.eventType==='settled'?blockingProof?.unsettledSales.find(row=>row.settlementId===priorEvent.settlementId
        &&row.source.sourceSha256===priorEvent.source.sourceSha256&&row.source.rowId===priorEvent.source.rowId):undefined
      if(explicit&&(proof||!explicit.includedInAvailable||explicit.net===null))continued=false
      if(!continued&&chronologyValid&&usableProof&&usableProof.availableBasis!=='unknown'&&usableProof.snapshotId===proofSnapshot.snapshotId
        &&usableProof.sourceSetSha256===proofSnapshot.sourceSetSha256
        &&compareTransitionCashInstants(candidate.availableAt!,usableProof.asOf)<=0
        &&compareTransitionCashInstants(usableProof.asOf,proofSnapshot.cash.asOf)<=0
        &&compareTransitionCashInstants(usableProof.validUntil,this.clock().toISOString())>0){
        const obligation=obligations.find(row=>row.id===candidate.row.obligationId)
        const event=obligation?.events.find(row=>row.eventType==='settled'&&row.eventId===candidate.row.eventId)
        if(event?.eventType==='settled'){
          const claim=usableProof.unsettledSales.find(row=>row.settlementId===event.settlementId&&row.includedInAvailable
            &&row.source.sourceSha256===event.source.sourceSha256&&row.source.rowId===event.source.rowId)
          const observations=obligations.flatMap(row=>row.events).filter(row=>row.eventType==='settled'
            &&row.settlementId===event.settlementId&&row.brokerNamespace===event.brokerNamespace&&row.market===event.market)
          const parts=new Map<string,string>(),owners=new Set<string>();let complete=true
          for(const row of observations)if(row.eventType==='settled'){
            owners.add(hash([row.brokerNamespace,row.market,row.settlementId]))
            for(const part of row.parts){
              const id=hash([row.settlementId,part.settlementPartId])
              if(part.net===null||parts.has(id)&&parts.get(id)!==part.net)complete=false
              else if(part.net!==null)parts.set(id,part.net)
            }
          }
          const aliased=obligations.flatMap(row=>row.events).some(row=>row.eventType==='settled'
            &&row.settlementId===event.settlementId&&row.source.sourceSha256===event.source.sourceSha256
            &&row.source.rowId===event.source.rowId&&(row.brokerNamespace!==event.brokerNamespace||row.market!==event.market))
          continued=Boolean(claim&&claim.net!==null&&!aliased&&owners.size===1&&complete
            &&observations.every(row=>compareTransitionCashInstants(row.occurredAt,usableProof.asOf)<=0)
            &&units(claim.net,2)===[...parts.values()].reduce((sum,net)=>sum+units(net,2),0n))
        }
      }
      // Unproven origin records survive for a later explicit proof, but are not
      // projected into current capacity and never replay the original settlement.
      retained.push(continued?{...candidate,cashMaterialSha256:currentCash,
        bridgeSha256:hash({origin:candidate.originReconciliationId,previous:candidate.bridgeSha256,
          before:oldCash,after:currentCash,proof:usableProof?hash(usableProof):null})}:{...candidate,cashMaterialSha256:null,
        bridgeSha256:hash({previous:candidate.bridgeSha256,before:oldCash,after:currentCash,proof:proof?hash(proof):null,unproven:true})})
    }
    if(retained.length||before.transitionSettlementContinuations!==undefined)after.transitionSettlementContinuations=retained
  }

  private async transitionCashUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    reservations:Reservation[],tx:SqlClient=this.repository.db,instance?:{instanceId:string;capacity:string}){
    const base=sharedCash(ctx.snapshot,reservations,instance,ctx.cashCoverage)
    const transfers=await this.transitionTransferState(principal,tx)
    const rows=await tx.$queryRawUnsafe<Array<{accountId:string;dataJson:string}>>(
      'SELECT accountId,dataJson FROM PlatformAccountContext WHERE principalId=?',principal.principalId)
    const contexts=new Map(rows.map(row=>[row.accountId,JSON.parse(row.dataJson) as AccountContext]));contexts.set(accountId,ctx)
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const projection=projectTransitionCash({accountId,context:ctx,baseUsableAmount:base.usableAmount,obligations,
      ...transfers,contexts,now:this.clock()})
    return {...base,usableForTransition:projection.usableAmount,transitionProtectedAmount:projection.protectedAmount,
      transitionGuards:projection.guards,transitionBlockers:projection.blockers}
  }

  private async retainTransferCoverageUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    before:AccountContext,after:AccountContext){
    if(!before.snapshot||!after.snapshot||before.snapshotVersion===after.snapshotVersion)return
    const material=transitionCashMaterialHash(after)!,state=await this.transitionTransferState(principal,tx)
    const inherited:NonNullable<AccountContext['transitionTransferCoverage']>=[]
    for(const record of activeTransitionTransferParts(state.parts).filter(row=>row.part.accountId===accountId)){
      const status=transitionTransferCoverage(record,before,this.clock())
      if(status==='unknown')continue
      inherited.push({partKey:record.id,snapshotId:after.snapshot.snapshotId,sourceSetSha256:after.snapshot.sourceSetSha256,
        cashMaterialSha256:material,included:status==='included',proofKind:'verified_legacy_delta',
        previousProofSha256:hash({record,beforeSnapshot:before.snapshot,prior:before.transitionTransferCoverage??[]})})
    }
    if(inherited.length)after.transitionTransferCoverage=inherited
  }

  private async buildAvailabilityContinuityUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    prior:TransitionTransferLink,state:{parts:TransitionTransferRecord[];links:TransitionTransferLink[]},tx:SqlClient,validUntil:string,
    pendingSpends:readonly ExternalSpendAttribution[]=[],pendingPayments:readonly ExternalPaymentInclusion[]=[]):Promise<TransferAvailabilityContinuity>{
    const bridge=prior.fundingBridge,credit=state.parts.find(row=>row.id===prior.creditPartKey),debit=state.parts.find(row=>row.id===prior.debitPartKey)
    if(!bridge||!credit||!debit||!ctx.snapshot||accountId!==prior.targetAccountId
      ||credit.part.currency!==ctx.snapshot.currency||credit.part.currency!==debit.part.currency
      ||hash(credit.part)!==bridge.claim.creditPartSha256||hash(debit.part)!==bridge.claim.debitPartSha256)
      fail('TRANSFER_CONTINUITY_SCOPE_REQUIRED')
    this.authorize(principal,prior.sourceAccountId);this.authorize(principal,prior.targetAccountId)
    const anchor=state.links.filter(row=>row.debitPartKey===debit.id&&row.creditPartKey===credit.id
      &&row.validation?.availabilityClaimSha256&&!row.validation.availabilityContinuity&&row.fundingBridge
      &&hash(row.fundingBridge)===hash(bridge)&&row.targetSnapshotVersion===bridge.claim.targetSnapshotPin.snapshotVersion
      &&row.validation.targetCashMaterialSha256===bridge.claim.targetSnapshotPin.cashMaterialSha256)
      .sort((a,b)=>compareTransitionCashInstants(a.confirmedAt,b.confirmedAt)||a.id.localeCompare(b.id))[0]
    const cuts=[ctx,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]
    const original=cuts.find(row=>row.snapshot&&hash(transferFundingSnapshotPin(row))===hash(bridge.claim.targetSnapshotPin))
    if(!anchor||!original?.snapshot||original.snapshot.cash.availableAmount===null
      ||units(original.snapshot.cash.availableAmount,2)<units(credit.part.net,2)
      ||anchor.validation!.availabilityClaimSha256!==hash(transitionAvailabilityClaim(credit.part,original))
      ||transitionTransferCoverage(credit,original,this.clock())!=='included')fail('TRANSFER_CONTINUITY_ANCHOR_REQUIRED')
    const fragments=new Map(bridge.fragments.map(row=>[row.key,row])),paid:TransferAvailabilityContinuity['paid']=[]
    const facts=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    const paymentInclusions=[...await this.confirmedPaymentInclusionsUsing(principal,accountId,tx),...pendingPayments,
      ...pendingSpends.map(row=>({factId:row.factId,storedFactSha256:row.claim.fact.storedFactSha256,
        source:row.claim.debit.source,payment:row.claim.debit.payment}))]
    const sourceTimes=[ctx.snapshot.asOf,ctx.snapshot.recordedAt]
    const append=async(fact:ExecutionFact,economicFillKey:string,allocations:NonNullable<TransitionFundingUse['partAllocations']>,
      direct?:ExternalSpendClaim['debit'])=>{
      const selected=allocations.filter(row=>fragments.has(row.partKey))
      if(!selected.length)return
      const factId=hash([fact.brokerExecutionId,'fill']),stored=storedExecutionHash(fact)
      if(fact.eventType!=='fill'||fact.direction!=='buy'||fact.grossAmount===null||fact.feeAmount===null)
        fail('TRANSFER_CONTINUITY_PAYMENT_REQUIRED')
      const candidates=direct?[{source:direct.source,payment:direct.payment}]:paymentInclusions.filter(row=>row.factId===factId&&row.storedFactSha256===stored)
      const payment=candidates.find(row=>compareTransitionCashInstants(row.payment.debitedAt,credit.part.occurredAt)>=0
        &&compareTransitionCashInstants(row.payment.includedSnapshotPin.cashAsOf,ctx.snapshot!.cash.asOf)<=0)
      let paymentSha256:string
      if(payment){
        const checked=await this.verifyPaymentInclusionUsing(principal,accountId,{ref:payment.source.sourceRef,...payment},tx)
        if(storedExecutionHash(checked.fact)!==stored||compareTransitionCashInstants(checked.economicCutAt,ctx.snapshot!.asOf)>0)
          fail('TRANSFER_CONTINUITY_PAYMENT_REQUIRED')
        paymentSha256=hash(payment.payment);sourceTimes.push(payment.source.asOf)
      }else{
        const coverage=ctx.cashCoverage,rows=coverage?.snapshotId===ctx.snapshot!.snapshotId
          &&coverage.consumedFillIds.includes(fact.brokerExecutionId)?coverage.rows.filter(row=>row.coverageKind==='included_fill'
            &&row.reservationId===fact.reservationId&&row.legId===fact.legId&&row.eventId===fact.brokerExecutionId
            &&compareTransitionCashInstants(row.occurredAt,fact.occurredAt)===0&&units(row.coveredGross,2)===units(fact.grossAmount!,2)
            &&units(row.coveredFee,2)===units(fact.feeAmount!,2)&&fact.quantity!==null&&units(row.coveredQuantity)===units(fact.quantity)):[]
        if(rows.length!==1||compareTransitionCashInstants(fact.occurredAt,credit.part.occurredAt)<0)
          fail('TRANSFER_CONTINUITY_PAYMENT_REQUIRED')
        paymentSha256=hash({kind:'original_cash_coverage',factId,storedFactSha256:stored,
          targetPin:transferFundingSnapshotPin(ctx),row:rows[0]})
      }
      if(selected.reduce((sum,row)=>sum+units(row.toNet,2)-units(row.fromNet,2),0n)>units(fact.grossAmount,2)+units(fact.feeAmount,2))
        fail('TRANSFER_CONTINUITY_RANGE_CONFLICT')
      for(const row of selected){
        const fragment=fragments.get(row.partKey)!,from=units(row.fromNet,2),to=units(row.toNet,2)
        if(fragment.targetCurrency!==credit.part.currency||fragment.sourceCurrency!==credit.part.currency||from<0n||to<=from
          ||to>units(fragment.targetNet,2)||compareTransitionCashInstants(fact.occurredAt,fragment.targetAvailableAt)<0)
          fail('TRANSFER_CONTINUITY_RANGE_CONFLICT')
        const item={economicFillKey,paymentSha256,fragmentKey:row.partKey,fromNet:decimal(from,2),toNet:decimal(to,2)}
        if(paid.some(old=>hash(old)===hash(item)))continue
        if(paid.some(old=>old.fragmentKey===row.partKey&&units(old.fromNet,2)<to&&from<units(old.toNet,2)))
          fail('TRANSFER_CONTINUITY_RANGE_CONFLICT')
        paid.push(item)
      }
    }
    const records=[...await this.confirmedExternalSpendsUsing(principal,accountId,tx),...pendingSpends]
    for(const record of records){
      if(!record.use||record.claim.attribution.kind!=='batch'||hash(record.claim.attribution.batchRef)!==hash(bridge.claim.batchRef))continue
      if(record.use.capacityKey!==this.importedFundingCapacityKey(principal.principalId,accountId,bridge.claim.batchRef))continue
      const fact=facts.find(row=>hash([row.brokerExecutionId,'fill'])===record.factId)
      if(!fact||storedExecutionHash(fact)!==record.claim.fact.storedFactSha256)fail('TRANSFER_CONTINUITY_PAYMENT_REQUIRED')
      await append(fact,record.key,record.use.partAllocations??[],record.claim.debit)
    }
    const reservations=await this.repository.entities<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>(principal.principalId,accountId,'reservation',tx)
    for(const reservation of reservations){
      const dependency=reservation.transitionDependencyRef
      if(dependency?.kind!=='batch'||hash(dependency.batchRef)!==hash(bridge.claim.batchRef)
        ||dependency.importedFunding?.capacityKey!==this.importedFundingCapacityKey(principal.principalId,accountId,bridge.claim.batchRef))continue
      const history=await this.fundedReservationUsesUsing(principal,accountId,reservation,facts,tx,this.clock().toISOString())
      for(const use of history.uses.filter(row=>row.kind==='fill')){
        const fact=facts.find(row=>row.reservationId===reservation.id&&row.legId!==null
          &&hash([accountId,'fill',reservation.id,row.legId,row.brokerExecutionId])===use.key)
        if(!fact||!reservation.appliedFillIds.includes(hash([fact.brokerExecutionId,'fill'])))fail('TRANSFER_CONTINUITY_PAYMENT_REQUIRED')
        await append(fact,use.key,use.partAllocations??[])
      }
    }
    paid.sort((a,b)=>a.fragmentKey.localeCompare(b.fragmentKey)
      ||(units(a.fromNet,2)<units(b.fromNet,2)?-1:units(a.fromNet,2)>units(b.fromNet,2)?1:a.economicFillKey.localeCompare(b.economicFillKey)))
    const spent=paid.reduce((sum,row)=>sum+units(row.toNet,2)-units(row.fromNet,2),0n),remaining=units(credit.part.net,2)-spent
    const asOf=sourceTimes.sort(compareTransitionCashInstants).at(-1)!,now=this.clock().toISOString()
    if(remaining<0n||ctx.snapshot.cash.availableAmount===null||units(ctx.snapshot.cash.availableAmount,2)<remaining
      ||compareTransitionCashInstants(asOf,now)>0||compareTransitionCashInstants(validUntil,now)<=0
      ||compareTransitionCashInstants(asOf,validUntil)>=0||!transitionCashFactEligible(ctx.snapshot,now))
      fail('TRANSFER_CONTINUITY_BALANCE_REQUIRED')
    return transferAvailabilityContinuitySchema.parse({schemaVersion:'fams.transfer-availability-continuity.v1',principalId:principal.principalId,
      sourceAccountId:debit.part.accountId,targetAccountId:accountId,currency:credit.part.currency,
      debitPartKey:debit.id,debitPartSha256:hash(debit.part),creditPartKey:credit.id,creditPartSha256:hash(credit.part),
      anchorLinkId:anchor.id,anchorLinkSha256:hash(anchor),originalTargetPin:transferFundingSnapshotPin(original),targetPin:transferFundingSnapshotPin(ctx),
      originalNet:credit.part.net,immutableBridgeSha256:hash(bridge),originalAvailableAt:bridge.claim.availableEvidenceAt,
      paid,includedSpent:decimal(spent,2),remainingNet:decimal(remaining,2),asOf,validUntil})
  }

  private async prepareTransitionTransfers(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    ctx:AccountContext,payload:TransitionReconciliation,pendingSpends:readonly ExternalSpendAttribution[]=[],
    pendingPayments:readonly ExternalPaymentInclusion[]=[]){
    const state=await this.transitionTransferState(principal,tx),parts:TransitionTransferRecord[]=[],links:TransitionTransferLink[]=[]
    const refreshedCoverage:NonNullable<AccountContext['transitionTransferCoverage']>=[]
    const effective=payload.snapshot??ctx.snapshot,now=this.clock(),sources=this.factSources({...ctx,snapshot:effective})
    const effectiveContext={...ctx,snapshot:effective,snapshotVersion:ctx.snapshotVersion
      +(payload.snapshot&&payload.snapshot.sourceSetSha256!==ctx.snapshot?.sourceSetSha256?1:0)}
    const physicalKey=(row:TransitionTransferRecord['part'])=>hash([row.principalId,row.accountId,row.direction,row.sourceSha256,row.rowId])
    for(const part of payload.transferParts){
      if(part.principalId!==principal.principalId||part.accountId!==accountId)fail('ACCOUNT_MISMATCH')
      const id=transitionTransferPartKey(part),previous=state.parts.find(row=>row.id===id)
      if(previous){if(hash(previous.part)!==hash(part))fail('SOURCE_IDENTITY_CONFLICT');parts.push(previous);continue}
      if(!effective||part.snapshotId!==effective.snapshotId||part.sourceSetSha256!==effective.sourceSetSha256
        ||part.currency!==effective.currency)fail('TRANSFER_SNAPSHOT_MISMATCH')
      if(compareTransitionCashInstants(part.occurredAt,now.toISOString())>0||compareTransitionCashInstants(part.asOf,now.toISOString())>0
        ||compareTransitionCashInstants(part.asOf,part.occurredAt)<0
        ||part.includedInBalance&&compareTransitionCashInstants(part.occurredAt,effective.cash.asOf)>0)fail('TRANSFER_TIME_MISMATCH')
      let correctionCashProof:TransitionTransferRecord['correctionCashProof']
      const duplicate=[...state.parts,...parts].find(row=>physicalKey(row.part)===physicalKey(part))
      if(duplicate)fail('SOURCE_IDENTITY_CONFLICT')
      if(part.supersedesPartId!==null){
        const parent=activeTransitionTransferParts([...state.parts,...parts]).find(row=>row.part.partId===part.supersedesPartId
          &&row.part.accountId===accountId&&row.part.direction===part.direction&&row.part.transferNamespace===part.transferNamespace
          &&row.part.transferRef===part.transferRef)
        if(!parent||compareTransitionCashInstants(part.asOf,parent.part.asOf)<0||part.currency!==parent.part.currency
          ||part.counterpartyAccountId!==parent.part.counterpartyAccountId||hash(part.fundingBatchRef)!==hash(parent.part.fundingBatchRef))
          fail('TRANSFER_SUPERSESSION_CONFLICT')
        const previousProtected=parent.part.direction==='credit'
          ?transitionTransferCoverage(parent,ctx,now)==='excluded'?0n:units(parent.part.net,2)
          :transitionTransferCoverage(parent,ctx,now)==='included'?0n:units(parent.part.gross,2)
        const nextProtected=part.direction==='credit'?part.includedInBalance?units(part.net,2):0n
          :part.includedInBalance?0n:units(part.gross,2)
        if(nextProtected<previousProtected){
          const fresh=payload.snapshot&&payload.snapshot.sourceSetSha256!==ctx.snapshot?.sourceSetSha256
          const before=ctx.snapshot?.cash.availableAmount,after=effective.cash.availableAmount
          if(!fresh||before===null||before===undefined||after===null
            ||!ctx.snapshot||!transitionCashFactEligible(ctx.snapshot,now.toISOString())
            ||!transitionCashFactEligible(effective,now.toISOString())
            ||compareTransitionCashInstants(effective.cash.asOf,ctx.snapshot.cash.asOf)<0
            ||units(before,2)-units(after,2)<previousProtected-nextProtected)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
          const claim=transitionTransferCorrectionClaim(parent,part,ctx,effectiveContext),claimSha256=hash(claim)
          const trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts
          if(trusted.get(part.sourceRef)!==claimSha256)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
          const historicalCash=await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)
          const observedCash=historicalCash.filter(history=>history.snapshot&&transitionCashFactEligible(history.snapshot,now.toISOString()))
          const cashWatermark=observedCash.reduce((latest,history)=>history.snapshot?.currency===effective.currency
            &&compareTransitionCashInstants(history.snapshot.cash.asOf,latest)>0?history.snapshot.cash.asOf:latest,ctx.snapshot.cash.asOf)
          if(compareTransitionCashInstants(ctx.snapshot.cash.asOf,cashWatermark)<0
            ||compareTransitionCashInstants(effective.cash.asOf,cashWatermark)<0)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
          const cashMaterialSha256=transitionCashMaterialHash(effectiveContext)!
          const cashSourceKey=transitionCashConsumptionKey(effectiveContext)
          const uniqueParts=[...new Map([...state.parts,...parts].map(row=>[row.id,row])).values()]
          const previousClaims:TransitionTransferRecord[]=[]
          for(const row of uniqueParts.filter(item=>item.part.accountId===accountId&&item.correctionCashProof)){
            let priorKey:string
            if(row.correctionCashProof!.cashSourceKeyVersion==='economic-v1')priorKey=row.correctionCashProof!.cashSourceKey
            else if(row.cashMaterialSha256===cashMaterialSha256)priorKey=cashSourceKey
            else{
              const keys=new Set(historicalCash.filter(history=>history.snapshot?.snapshotId===row.part.snapshotId
                &&history.snapshot.sourceSetSha256===row.part.sourceSetSha256
                &&transitionCashMaterialHash(history)===row.cashMaterialSha256).map(transitionCashConsumptionKey))
              if(keys.size!==1)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
              priorKey=[...keys][0]
            }
            if(priorKey===cashSourceKey)previousClaims.push(row)
          }
          if(previousClaims.some(row=>row.correctionCashProof!.cashSourceCapacity===undefined
            ||!row.correctionCashProof!.baselineCashMaterialSha256))fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
          const observedCapacity=units(before,2)-units(after,2)
          const capacity=previousClaims.reduce((limit,row)=>{
            const anchored=units(row.correctionCashProof!.cashSourceCapacity!,2)
            return limit===null||anchored<limit?anchored:limit
          },null as bigint|null)??observedCapacity
          const alreadyReleased=previousClaims.reduce((sum,row)=>sum+units(row.correctionCashProof!.releasedProtection,2),0n)
          const released=previousProtected-nextProtected
          if(alreadyReleased+released>capacity||alreadyReleased+released>observedCapacity)
            fail('TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED')
          correctionCashProof={claimSha256,cashSourceKey,cashSourceKeyVersion:'economic-v1',releasedProtection:decimal(released,2),cashSourceCapacity:decimal(capacity,2),
            baselineCashMaterialSha256:previousClaims[0]?.correctionCashProof!.baselineCashMaterialSha256??transitionCashMaterialHash(ctx)!}
        }
      }
      if(this.sources.normalMode&&sources.executionRefs.get(part.sourceRef)!==(correctionCashProof?.claimSha256??hash(part)))
        fail('TRANSFER_PART_SOURCE_REQUIRED')
      if(part.counterpartyAccountId!==null&&!this.sources.knownAccounts?.get(principal.principalId)?.has(part.counterpartyAccountId)
        &&(await this.repository.read(principal.principalId,part.counterpartyAccountId,tx)).revision===0)fail('ACCOUNT_BINDING_UNRESOLVED')
      if(part.fundingBatchRef){
        if(part.fundingBatchRef.principalId!==principal.principalId)fail('ACCOUNT_MISMATCH')
        const root=await this.repository.entity(principal.principalId,part.fundingBatchRef.sourceAccountId,'transition-funding-batch',hash(part.fundingBatchRef),tx)
        if(!root)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
      }
      const record={id,part,confirmedSnapshotVersion:effectiveContext.snapshotVersion,
        cashMaterialSha256:transitionCashMaterialHash(effectiveContext)!,confirmedAt:now.toISOString(),
        ...(correctionCashProof?{correctionCashProof}:{})}
      parts.push(record)
    }
    const proposed=[...state.parts,...parts.filter(row=>!state.parts.some(old=>old.id===row.id))]
    const active=new Set(activeTransitionTransferParts(proposed).map(row=>row.id))
    const lineage=(key:string):string=>{
      const row=proposed.find(item=>item.id===key)
      if(!row)fail('TRANSFER_CONFIRMED_PART_REQUIRED')
      if(row.part.supersedesPartId===null)return row.id
      const parent=proposed.find(item=>item.part.partId===row.part.supersedesPartId&&item.part.accountId===row.part.accountId
        &&item.part.direction===row.part.direction&&item.part.transferNamespace===row.part.transferNamespace&&item.part.transferRef===row.part.transferRef)
      if(!parent)fail('TRANSFER_SUPERSESSION_CONFLICT')
      return lineage(parent.id)
    }
    for(const link of payload.transferLinks){
      const debitKey=transitionTransferPartKey(link.debit),creditKey=transitionTransferPartKey(link.credit)
      const debit=state.parts.find(row=>row.id===debitKey),credit=state.parts.find(row=>row.id===creditKey)
      if(!debit||!credit||hash(debit.part)!==hash(link.debit)||hash(credit.part)!==hash(link.credit))fail('TRANSFER_CONFIRMED_PART_REQUIRED')
      if(!active.has(debitKey)||!active.has(creditKey))fail('TRANSFER_SUPERSESSION_CONFLICT')
      const d=debit.part,c=credit.part
      if(d.direction!=='debit'||c.direction!=='credit'||d.principalId!==principal.principalId||c.principalId!==principal.principalId
        ||d.accountId===c.accountId||![d.accountId,c.accountId].includes(accountId)
        ||d.counterpartyAccountId!==c.accountId||c.counterpartyAccountId!==d.accountId
        ||d.transferRef!==c.transferRef||d.transferNamespace!==c.transferNamespace)fail('TRANSFER_LINK_SCOPE_MISMATCH')
      if(hash(d.fundingBatchRef)!==hash(c.fundingBatchRef))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
      this.authorize(principal,d.accountId);this.authorize(principal,c.accountId)
      if(links.some(row=>row.debitPartKey===debitKey&&row.creditPartKey===creditKey))fail('DUPLICATE_TRANSFER_LINK')
      const prior=[...state.links].reverse().find(row=>row.debitPartKey===debitKey&&row.creditPartKey===creditKey)
      const source=await this.repository.read(principal.principalId,d.accountId,tx)
      let target=await this.repository.read(principal.principalId,c.accountId,tx)
      const availability=target.snapshot?hash(transitionAvailabilityClaim(c,target)):null,trusted=this.sources.normalMode
        ?this.factSources(target).executionRefs:this.sources.verifiedArtifacts
      let availabilityClaimSha256=c.withdrawableProofRef&&availability&&trusted.get(c.withdrawableProofRef)===availability?availability:null
      let availabilityContinuity:NonNullable<TransitionTransferLink['validation']>['availabilityContinuity']
      if(prior){
        if(prior.intentPlanId!==link.intentPlanId||prior.intentStepId!==link.intentStepId)fail('TRANSFER_INTENT_CONFLICT')
        if(!link.availabilityContinuityProof&&(!availabilityClaimSha256||availabilityClaimSha256===prior.validation?.availabilityClaimSha256)
          &&(!link.fundingProof||prior.fundingBridge?.sourceSha256===link.fundingProof.sha256))continue
      }
      if(source.snapshotVersion!==link.expectedSourceSnapshotVersion||target.snapshotVersion!==link.expectedTargetSnapshotVersion)fail('VERSION_CONFLICT')
      if(link.availabilityContinuityProof){
        if(payload.snapshot||!prior?.fundingBridge||accountId!==c.accountId
          ||link.fundingProof&&link.fundingProof.sha256!==prior.fundingBridge.sourceSha256)fail('TRANSFER_CONTINUITY_SCOPE_REQUIRED')
        const selected=link.availabilityContinuityProof,targetSources=this.factSources(target)
        const deadline=targetSources.executionRefDeadlines.get(selected.ref)
          ??(!this.sources.normalMode?prior.fundingBridge.claim.validUntil:undefined)
        if(!deadline||trusted.get(selected.ref)!==selected.sha256)fail('TRANSFER_CONTINUITY_SOURCE_REQUIRED')
        const claim=await this.buildAvailabilityContinuityUsing(principal,accountId,target,prior,state,tx,deadline,pendingSpends,pendingPayments)
        if(hash(claim)!==selected.sha256)fail('TRANSFER_CONTINUITY_SOURCE_REQUIRED')
        availabilityContinuity={...selected,claim};availabilityClaimSha256=selected.sha256
        const coverage={partKey:credit.id,snapshotId:target.snapshot!.snapshotId,sourceSetSha256:target.snapshot!.sourceSetSha256,
          cashMaterialSha256:transitionCashMaterialHash(target)!,included:true,proofKind:'verified_spend_continuity' as const,
          previousProofSha256:hash(availabilityContinuity)}
        refreshedCoverage.push(coverage)
        target={...target,transitionTransferCoverage:[...(target.transitionTransferCoverage??[]).filter(row=>row.partKey!==credit.id),coverage]}
      }
      if(prior?.fundingBridge&&accountId===c.accountId&&availabilityClaimSha256&&target.snapshot&&c.includedInBalance
        &&transitionTransferCoverage(credit,target,now)==='unknown'&&target.snapshot.currency===c.currency
        &&transitionCashFactEligible(target.snapshot,now.toISOString())&&target.snapshot.cash.availableAmount!==null
        &&units(target.snapshot.cash.availableAmount,2)>=units(c.net,2)
        &&compareTransitionCashInstants(c.occurredAt,target.snapshot.cash.asOf)<=0){
        const coverage={partKey:credit.id,snapshotId:target.snapshot.snapshotId,sourceSetSha256:target.snapshot.sourceSetSha256,
          cashMaterialSha256:transitionCashMaterialHash(target)!,included:true,proofKind:'verified_source_availability' as const,
          previousProofSha256:hash({priorLinkId:prior.id,creditSha256:hash(c),availabilityClaimSha256})}
        refreshedCoverage.push(coverage)
        target={...target,transitionTransferCoverage:[...(target.transitionTransferCoverage??[]).filter(row=>row.partKey!==credit.id),coverage]}
      }
      if(!source.snapshot||!target.snapshot||transitionTransferCoverage(debit,source,now)==='unknown'
        ||transitionTransferCoverage(credit,target,now)==='unknown'||d.fee===null||c.fee===null)fail('TRANSFER_COVERAGE_REQUIRED')
      if(availabilityContinuity&&prior?.validation?.availabilityContinuity?.sha256===availabilityContinuity.sha256
        &&prior.validation.sourceCashMaterialSha256===transitionCashMaterialHash(source)
        &&prior.validation.targetCashMaterialSha256===transitionCashMaterialHash(target)){
        refreshedCoverage.splice(refreshedCoverage.length-1,1);continue
      }
      let fxClaimSha256:string|null=null
      if(d.currency===c.currency){if(units(d.net,2)!==units(c.gross,2))fail('TRANSFER_NET_MISMATCH')}
      else{
        const fx=d.fx??c.fx
        if(!fx||fx.baseCurrency!==d.currency||fx.quoteCurrency!==c.currency
          ||d.fx&&c.fx&&hash(d.fx)!==hash(c.fx)||units(d.net,2)*units(fx.rate)/100000000n!==units(c.gross,2))fail('TRANSFER_FX_REQUIRED')
        const fxSources=this.sources.normalMode?this.factSources(source).executionRefs:this.sources.verifiedArtifacts
        if(Date.parse(fx.asOf)>Date.parse(d.occurredAt)||Date.parse(fx.asOf)>Date.parse(c.occurredAt)
          ||fxSources.get(fx.sourceRef)!==hash(fx))fail('TRANSFER_FX_REQUIRED')
        fxClaimSha256=hash(fx)
      }
      const plan=await this.repository.entity<TransitionStoredPlan>(principal.principalId,d.accountId,'transition-plan',link.intentPlanId,tx)
      const acceptedStep=plan?.steps.find(row=>row.stepId===link.intentStepId&&plan.selectedStepIds.includes(row.stepId))
      const step=acceptedStep?.selection
      if(!step||step.kind!=='transfer_intent'||step.targetAccountId!==c.accountId||step.currency!==d.currency
        ||step.amount!==null&&units(d.gross,2)>units(step.amount,2))fail('TRANSFER_INTENT_REQUIRED')
      if(acceptedStep?.transferTarget&&(acceptedStep.transferTarget.accountId!==c.accountId
        ||acceptedStep.transferTarget.currency!==c.currency||acceptedStep.transferTarget.workbench!==target.snapshot.accountGroup))
        fail('TRANSFER_INTENT_TARGET_CHANGED')
      const previousLinks=[...state.links,...links],sameLineage=previousLinks.filter(row=>lineage(row.debitPartKey)===lineage(debitKey)
        ||lineage(row.creditPartKey)===lineage(creditKey))
      if(sameLineage.some(row=>lineage(row.debitPartKey)!==lineage(debitKey)||lineage(row.creditPartKey)!==lineage(creditKey)))
        fail('TRANSFER_PART_ALREADY_LINKED')
      if(sameLineage.some(row=>row.intentPlanId!==link.intentPlanId||row.intentStepId!==link.intentStepId))fail('TRANSFER_INTENT_CONFLICT')
      const consumed=new Map<string,bigint>()
      for(const row of previousLinks.filter(row=>row.intentPlanId===link.intentPlanId&&row.intentStepId===link.intentStepId)){
        const old=proposed.find(part=>part.id===row.debitPartKey)!,key=lineage(old.id),amount=units(old.part.gross,2)
        if(amount>(consumed.get(key)??0n))consumed.set(key,amount)
      }
      const root=lineage(debitKey),gross=units(d.gross,2)
      if(gross>(consumed.get(root)??0n))consumed.set(root,gross)
      if(step.amount!==null&&[...consumed.values()].reduce((sum,amount)=>sum+amount,0n)>units(step.amount,2))fail('TRANSFER_INTENT_EXCEEDED')
      let fundingBridge:TransitionTransferLink['fundingBridge']
      const priorBridge=sameLineage.map(row=>row.fundingBridge).find(row=>row!==undefined)
      if(link.fundingProof){
        if(!availabilityClaimSha256||!d.fundingBatchRef)fail('TRANSFER_FUNDING_AVAILABILITY_REQUIRED')
        const claim=this.factSources(source).transferFundingClaims.get(link.fundingProof.ref)
        if(!claim||hash(claim)!==link.fundingProof.sha256||claim.intentPlanId!==link.intentPlanId
          ||claim.intentStepId!==link.intentStepId)fail('TRANSFER_FUNDING_SOURCE_REQUIRED')
        const batch=await this.repository.entity<TransitionFundingBatch>(principal.principalId,d.accountId,
          'transition-funding-batch',hash(d.fundingBatchRef),tx)
        const rootPolicy=batch?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,d.accountId,
          'transition-policy',batch.policyRootId,tx):null
        const currentPolicy=source.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,d.accountId,
          'transition-policy',source.transitionManagement.activePolicyId,tx):null
        if(!batch||!rootPolicy||!currentPolicy||!currentPolicy.fundingBatches.some(row=>hash(row.batchRef)===hash(batch.batchRef))
          ||compareTransitionCashInstants(currentPolicy.policy.effectiveFrom,now.toISOString())>0
          ||compareTransitionCashInstants(currentPolicy.policy.validUntil,now.toISOString())<=0
          ||transitionFundingRulesDigest(rootPolicy.policy.rules)!==transitionFundingRulesDigest(currentPolicy.policy.rules))
          fail('TRANSFER_FUNDING_SOURCE_POLICY_REQUIRED')
        const sourceFacts=this.factSources(source)
        if(this.sources.normalMode&&rootPolicy.policy.rules.some(rule=>sourceFacts.transitionPolicyRefs.get(rule.sourceRef)?.sha256!==rule.sourceSha256
          ||!sourceFacts.transitionPolicyRefs.get(rule.sourceRef)?.purposes.has('transition_funding_rule')
          ||compareTransitionCashInstants(rule.asOf,now.toISOString())>0))fail('TRANSITION_FUNDING_RULE_SOURCE_REQUIRED')
        const findCut=async(account:string,current:AccountContext,pin:ReturnType<typeof transferFundingSnapshotPin>)=>{
          const histories=[current,...await this.repository.entities<AccountContext>(principal.principalId,account,'snapshot-history',tx)]
          const found=histories.find(row=>row.snapshot&&hash(transferFundingSnapshotPin(row))===hash(pin))
          if(!found)fail('TRANSFER_FUNDING_SNAPSHOT_REQUIRED')
          return found
        }
        const sourceCut=await findCut(d.accountId,source,claim.sourceSnapshotPin),targetCut=await findCut(c.accountId,target,claim.targetSnapshotPin)
        const currentTarget=hash(transferFundingSnapshotPin(target))===hash(claim.targetSnapshotPin)
        if(!currentTarget&&!sameLineage.some(row=>row.targetSnapshotVersion===claim.targetSnapshotPin.snapshotVersion
          &&row.validation?.availabilityClaimSha256&&row.validation.targetCashMaterialSha256===claim.targetSnapshotPin.cashMaterialSha256))
          fail('TRANSFER_FUNDING_AVAILABILITY_REQUIRED')
        const debitLineageKey=lineage(debitKey),creditLineageKey=lineage(creditKey)
        const fragments=validateTransferFundingOrigin({claim,sourceContext:sourceCut,targetContext:targetCut,
          obligations:await this.repository.entities<TransitionObligation>(principal.principalId,d.accountId,'transition-obligation',tx),
          debit,credit,root:batch,rootRules:rootPolicy.policy.rules,debitLineageKey,creditLineageKey,now:now.toISOString()})
        fundingBridge={sourceRef:link.fundingProof.ref,sourceSha256:link.fundingProof.sha256,claim,fragments,debitLineageKey,creditLineageKey,
          ownerKey:hash([principal.principalId,d.accountId,c.accountId,debitLineageKey,creditLineageKey])}
        validateTransferFundingFragments([...previousLinks.flatMap(row=>row.fundingBridge?[row.fundingBridge]:[]),fundingBridge])
      }else if(priorBridge){
        if(priorBridge.claim.debitPartSha256!==hash(d)||priorBridge.claim.creditPartSha256!==hash(c))fail('TRANSFER_FUNDING_SOURCE_REQUIRED')
        fundingBridge=priorBridge
      }
      links.push({id:hash(fundingBridge?[principal.principalId,debitKey,creditKey,availabilityClaimSha256,fundingBridge.sourceSha256]
        :[principal.principalId,debitKey,creditKey,availabilityClaimSha256]),principalId:principal.principalId,debitPartKey:debitKey,creditPartKey:creditKey,
        sourceAccountId:d.accountId,targetAccountId:c.accountId,intentPlanId:link.intentPlanId,intentStepId:link.intentStepId,
        sourceSnapshotVersion:source.snapshotVersion,targetSnapshotVersion:target.snapshotVersion,confirmedAt:now.toISOString(),
        ...(sameLineage.length?{supersedesLinkId:sameLineage[sameLineage.length-1].id}:{}),
        ...(fundingBridge?{fundingBridge}:{}),
        validation:{availabilityClaimSha256,fxClaimSha256,sourceCashMaterialSha256:transitionCashMaterialHash(source)!,
          targetCashMaterialSha256:transitionCashMaterialHash(target)!,...(availabilityContinuity?{availabilityContinuity}:{})}})
    }
    return {parts,links,refreshedCoverage}
  }

  private externalSpendMapping(claim:ExternalSpendClaim){
    return this.externalSpendMappingHash(claim,true)
  }

  private externalSpendMappingHash(claim:ExternalSpendClaim,semantic:boolean){
    const {includedSnapshotPin:_cut,...payment}=claim.debit.payment
    const attribution=claim.attribution.kind==='batch'?claim.attribution:{kind:'independent',
      resourceKey:independentFundingOriginKey(claim.attribution.originClaim),
      economicOrigin:claim.attribution.originClaim.economicOrigin,allocations:claim.attribution.allocations}
    return hash({fact:claim.fact,currency:claim.currency,payment:semantic?this.paymentMeaning(claim.debit.payment):payment,attribution})
  }

  private paymentMeaning(payment:ExternalPaymentSource['payment'],includeCut=false){
    const {includedSnapshotPin,...meaning}=payment
    return hash({...meaning,paidAmount:decimal(units(payment.paidAmount,2),2),debitedAt:transitionCashInstant(payment.debitedAt),
      ...(includeCut?{includedSnapshotPin}:{})})
  }

  private async verifyPaymentInclusionUsing(principal:PlatformPrincipal,accountId:string,evidence:ExternalPaymentSource,tx:SqlClient){
    const {source,payment}=externalPaymentSourceSchema.parse(evidence),now=this.clock().toISOString()
    if(evidence.ref!==source.sourceRef||source.sourceSha256!==hash(payment)||payment.principalId!==principal.principalId
      ||payment.accountId!==accountId||compareTransitionCashInstants(source.asOf,now)>0)fail('EXTERNAL_PAYMENT_SOURCE_REQUIRED')
    const fact=await this.repository.entity<ExecutionFact&{sourceHash:string}>(principal.principalId,accountId,
      'execution-fact',payment.executionFactId,tx)
    if(!fact||hash(fact)!==payment.storedFactSha256||fact.eventType!=='fill'||fact.direction!=='buy'
      ||payment.executionFactId!==hash([fact.brokerExecutionId,'fill'])||fact.brokerExecutionId!==payment.brokerExecutionId
      ||!fact.sourceHash||fact.grossAmount===null||fact.feeAmount===null
      ||units(fact.grossAmount,2)+units(fact.feeAmount,2)!==units(payment.paidAmount,2)||units(payment.paidAmount,2)<=0n
      ||compareTransitionCashInstants(fact.occurredAt,payment.debitedAt)>0
      ||compareTransitionCashInstants(payment.debitedAt,payment.includedSnapshotPin.cashAsOf)>0
      ||compareTransitionCashInstants(payment.includedSnapshotPin.cashAsOf,source.asOf)>0)
      fail('EXTERNAL_PAYMENT_FACT_MISMATCH')
    const ctx=await this.repository.read(principal.principalId,accountId,tx)
    const cuts=[ctx,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]
    const cut=cuts.find(row=>row.snapshot&&hash(transferFundingSnapshotPin(row))===hash(payment.includedSnapshotPin))
    if(!cut?.snapshot||cut.snapshot.currency!==payment.currency||!transitionCashFactEligible(cut.snapshot,source.asOf)
      ||!cut.snapshot.holdings.some(row=>row.assetId===fact.instrumentId&&row.currency===payment.currency&&row.market===payment.market))
      fail('EXTERNAL_PAYMENT_SNAPSHOT_REQUIRED')
    return {fact,cut,economicCutAt:compareTransitionCashInstants(cut.snapshot.asOf,cut.snapshot.cash.asOf)>0
      ?cut.snapshot.asOf:cut.snapshot.cash.asOf}
  }

  private async confirmedPaymentInclusionsUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient){
    const receipts=await this.repository.entities<{id:string;externalPaymentInclusions?:ExternalPaymentInclusion[];
      externalSpendAttributions?:ExternalSpendAttribution[]}>(principal.principalId,accountId,'transition-reconciliation',tx)
    const result:ConfirmedPaymentInclusion[]=[]
    for(const receipt of receipts){
      const rows=[...(receipt.externalPaymentInclusions??[]),...(receipt.externalSpendAttributions??[]).map(row=>({
        factId:row.factId,factSourceHash:row.claim.fact.sourceFactSha256,storedFactSha256:row.claim.fact.storedFactSha256,
        economicFillKey:row.key,source:row.claim.debit.source,payment:row.claim.debit.payment,confirmedAt:row.confirmedAt}))]
      for(const row of rows){
        const checked=await this.verifyPaymentInclusionUsing(principal,accountId,{ref:row.source.sourceRef,source:row.source,payment:row.payment},tx)
        const key=hash(['external-spend.v1',principal.principalId,accountId,row.payment.brokerNamespace,row.payment.market,row.payment.brokerExecutionId])
        if(row.factId!==row.payment.executionFactId||row.factSourceHash!==checked.fact.sourceHash
          ||row.storedFactSha256!==row.payment.storedFactSha256||row.economicFillKey!==key
          ||compareTransitionCashInstants(row.source.asOf,row.confirmedAt)>0
          ||compareTransitionCashInstants(row.confirmedAt,this.clock().toISOString())>0)fail('EXTERNAL_PAYMENT_HISTORY_REQUIRED')
        for(const old of result){
          const sameRow=old.source.rowId===row.source.rowId&&(old.source.sourceRef===row.source.sourceRef||old.source.sourceSha256===row.source.sourceSha256)
          if((old.factId===row.factId||old.economicFillKey===key||sameRow)&&this.paymentMeaning(old.payment)!==this.paymentMeaning(row.payment))
            fail('EXTERNAL_PAYMENT_IDENTITY_CONFLICT')
        }
        result.push({...row,receiptId:receipt.id,economicCutAt:checked.economicCutAt})
      }
    }
    return result
  }

  private paymentBeforePool(fact:ExecutionFact,payments:readonly ConfirmedPaymentInclusion[],formedAt:string,
    rules:TransitionPolicy['rules'],at:string){
    const included=payments.some(row=>row.factId===hash([fact.brokerExecutionId,'fill'])&&row.storedFactSha256===storedExecutionHash(fact)
      &&compareTransitionCashInstants(row.payment.debitedAt,formedAt)<0&&compareTransitionCashInstants(row.economicCutAt,formedAt)<0)
    if(!included)return false
    // Use the same trade-date periods as the funding kernel, only after payment
    // inclusion is proved. Lifetime instrument limits never get this exemption.
    return rules.every(rule=>{
      if(rule.instrumentCap!==null)return false
      const traded=fundingLocalDate(fact.occurredAt,rule.timezone),today=fundingLocalDate(at,rule.timezone)
      return (rule.monthCap===null||traded.slice(0,7)!==today.slice(0,7))&&(rule.dailyCap===null||traded!==today)
    })
  }

  private async prepareExternalPaymentsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,tx:SqlClient,
    selection:TransitionReconciliation['externalPaymentEvidence']){
    const prior=await this.confirmedPaymentInclusionsUsing(principal,accountId,tx),inclusions:ExternalPaymentInclusion[]=[],reusedReceiptIds=new Set<string>()
    const sources=this.factSources(ctx),trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts
    for(const selected of selection??[]){
      const evidence=sources.externalPaymentSources.get(selected.ref)
      if(!evidence||hash(evidence.payment)!==selected.sha256||trusted.get(selected.ref)!==selected.sha256)
        fail('EXTERNAL_PAYMENT_SOURCE_REQUIRED')
      const checked=await this.verifyPaymentInclusionUsing(principal,accountId,evidence,tx),payment=evidence.payment
      const record:ExternalPaymentInclusion={factId:payment.executionFactId,factSourceHash:checked.fact.sourceHash,
        storedFactSha256:payment.storedFactSha256,economicFillKey:hash(['external-spend.v1',principal.principalId,accountId,
          payment.brokerNamespace,payment.market,payment.brokerExecutionId]),source:evidence.source,payment,confirmedAt:this.clock().toISOString()}
      for(const old of [...prior,...inclusions]){
        const sameRow=old.source.rowId===record.source.rowId&&(old.source.sourceRef===record.source.sourceRef||old.source.sourceSha256===record.source.sourceSha256)
        if((old.factId===record.factId||old.economicFillKey===record.economicFillKey||sameRow)&&this.paymentMeaning(old.payment)!==this.paymentMeaning(payment))
          fail('EXTERNAL_PAYMENT_IDENTITY_CONFLICT')
      }
      const old=prior.find(row=>row.factId===record.factId&&this.paymentMeaning(row.payment,true)===this.paymentMeaning(payment,true))
      if(old){reusedReceiptIds.add(old.receiptId);continue}
      if(!inclusions.some(row=>row.factId===record.factId&&this.paymentMeaning(row.payment,true)===this.paymentMeaning(payment,true)))inclusions.push(record)
    }
    return {inclusions,reusedReceiptIds:[...reusedReceiptIds]}
  }

  private async externalSpendUseUsing(principal:PlatformPrincipal,accountId:string,claim:ExternalSpendClaim,tx:SqlClient){
    const attribution=claim.attribution
    if(attribution.kind!=='batch')return null
    const root=await this.repository.entity<TransitionFundingBatch>(principal.principalId,attribution.batchRef.sourceAccountId,
      'transition-funding-batch',hash(attribution.batchRef),tx)
    const policy=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,attribution.batchRef.sourceAccountId,
      'transition-policy',attribution.rootPolicyId,tx)
    const local=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,
      'transition-policy',attribution.executionLocalPolicyId,tx)
    if(!root||root.policyRootId!==attribution.rootPolicyId||!policy||policy.payloadSha256!==hash(policy.policy)
      ||!local||local.payloadSha256!==hash(local.policy)||transitionFundingRulesDigest(policy.policy.rules)!==attribution.rootRulesDigest)
      fail('EXTERNAL_SPEND_HISTORY_REQUIRED')
    return {key:hash(['external-spend.v1',principal.principalId,accountId,claim.fact.brokerNamespace,claim.fact.market,claim.fact.brokerExecutionId]),
      accountId,batchKey:hash(root.batchRef),...(accountId!==root.sourceAccountId
        ?{capacityKey:this.importedFundingCapacityKey(principal.principalId,accountId,root.batchRef)}:{}),
      instrumentId:claim.fact.instrumentId,amount:claim.fact.paidAmount,occurredAt:claim.fact.occurredAt,kind:'fill' as const,
      ruleIds:policy.policy.rules.map(rule=>rule.ruleId),ruleResourceKeys:transitionFundingRuleKeys(policy.policy.rules),
      localRuleIds:local.policy.rules.map(rule=>rule.ruleId),localRuleResourceKeys:transitionFundingRuleKeys(local.policy.rules),
      partAllocations:attribution.allocations.map(({partKey,fromNet,toNet})=>({partKey,fromNet,toNet}))}
  }

  private async confirmedExternalSpendsUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient){
    const receipts=await this.repository.entities<{id:string;externalSpendAttributions?:ExternalSpendAttribution[];
      externalSpendAliasContinuations?:ExternalSpendAliasContinuation[]}>(
      principal.principalId,accountId,'transition-reconciliation',tx)
    const byFact=new Map<string,ConfirmedExternalSpend>(),keys=new Map<string,string>()
    for(const {row,receiptId}of receipts.flatMap(receipt=>(receipt.externalSpendAttributions??[]).map(row=>({row,receiptId:receipt.id})))){
      const claim=externalSpendClaimSchema.parse(row.claim),key=hash(['external-spend.v1',principal.principalId,accountId,
        claim.fact.brokerNamespace,claim.fact.market,claim.fact.brokerExecutionId])
      if(claim.principalId!==principal.principalId||claim.accountId!==accountId||hash(claim)!==row.sha256
        ||row.factId!==claim.fact.executionFactId||row.key!==key
        ||![this.externalSpendMapping(claim),this.externalSpendMappingHash(claim,false)].includes(row.mappingSha256))
        fail('EXTERNAL_SPEND_HISTORY_REQUIRED')
      const fact=await this.repository.entity(principal.principalId,accountId,'execution-fact',row.factId,tx)
      const use=await this.externalSpendUseUsing(principal,accountId,claim,tx)
      const independent=claim.attribution.kind==='independent'?independentFundingOriginKey(claim.attribution.originClaim):null
      if(claim.attribution.kind==='independent')await this.assertIndependentPhysicalOriginUsing(principal,accountId,claim.attribution.originClaim,tx)
      if(!fact||hash(fact)!==claim.fact.storedFactSha256||hash(use)!==hash(row.use)||row.independentResourceKey!==independent
        ||compareTransitionCashInstants(claim.asOf,row.confirmedAt)>0||compareTransitionCashInstants(row.confirmedAt,this.clock().toISOString())>0)
        fail('EXTERNAL_SPEND_HISTORY_REQUIRED')
      const prior=byFact.get(row.factId),other=keys.get(key)
      if(prior&&(prior.key!==key||this.externalSpendMapping(prior.claim)!==this.externalSpendMapping(claim))||other&&other!==row.factId)
        fail('EXTERNAL_SPEND_ATTRIBUTION_CONFLICT')
      byFact.set(row.factId,{...row,receiptId,receiptIds:[receiptId],effectiveCoverageAliases:row.claim.coverageAliases??[]});keys.set(key,row.factId)
    }
    for(const {continuation,receiptId}of receipts.flatMap(receipt=>(receipt.externalSpendAliasContinuations??[])
      .map(continuation=>({continuation,receiptId:receipt.id})))){
      const claim=externalSpendClaimSchema.parse(continuation.claim),record=byFact.get(claim.fact.executionFactId)
      if(!record||continuation.sha256!==hash(claim)||record.key!==continuation.attributionKey
        ||continuation.mappingSha256!==record.mappingSha256||this.externalSpendMapping(claim)!==this.externalSpendMapping(record.claim)
        ||compareTransitionCashInstants(claim.asOf,continuation.confirmedAt)>0
        ||compareTransitionCashInstants(continuation.confirmedAt,this.clock().toISOString())>0)
        fail('EXTERNAL_SPEND_HISTORY_REQUIRED')
      for(const alias of continuation.aliases){
        if(!claim.coverageAliases?.some(row=>hash(row)===hash(alias)))fail('EXTERNAL_SPEND_ALIAS_REQUIRED')
        await this.assertExternalSpendAliasUsing(principal,accountId,claim,alias,tx)
        if(!record.effectiveCoverageAliases.some(row=>hash(row)===hash(alias)))record.effectiveCoverageAliases.push(alias)
      }
      if(!record.receiptIds.includes(receiptId))record.receiptIds.push(receiptId)
    }
    return [...byFact.values()]
  }

  private async assertExternalSpendAliasUsing(principal:PlatformPrincipal,accountId:string,claim:ExternalSpendClaim,
    alias:ExternalSpendAlias,tx:SqlClient){
    const fact=await this.repository.entity<ExecutionFact&{sourceHash:string}>(principal.principalId,accountId,'execution-fact',claim.fact.executionFactId,tx)
    const material=await this.externalChangeReceiptUsing(principal,accountId,alias.reconciliationId,tx)
    const change=material?.changes.find(row=>hash(row)===alias.changeSha256)
    const holding=material?.cut?.snapshot?.holdings.find(row=>row.holdingId===change?.holdingId)
    if(!fact||hash(fact)!==claim.fact.storedFactSha256||!change||change.kind!=='external_trade'
      ||change.eventId!==fact.brokerExecutionId||holding?.assetId!==fact.instrumentId
      ||change.source.sourceSha256!==fact.sourceHash||holding.market!==claim.fact.market||holding.currency!==claim.currency
      ||!material?.cut?.snapshot||compareTransitionCashInstants(fact.occurredAt,material.cut.snapshot.asOf)>0
      ||compareTransitionCashInstants(material.receipt.recordedAt,claim.asOf)>0)fail('EXTERNAL_SPEND_ALIAS_REQUIRED')
  }

  private async externalChangeReceiptUsing(principal:PlatformPrincipal,accountId:string,id:string,tx:SqlClient){
    const receipt=await this.repository.entity<{id:string;draftId?:string;payloadSha256:string;sourceSnapshotId:string|null;
      baselineSnapshotVersion:number;resultSnapshotVersion:number;recordedAt:string;externalChangesSummary?:TransitionReconciliation['coverage']['externalChanges']}>(
      principal.principalId,accountId,'transition-reconciliation',id,tx)
    if(!receipt)return null
    let changes=receipt.externalChangesSummary
    const draft=receipt.draftId?await this.repository.entity<{kind:string;payload:TransitionReconciliation;payloadHash:string}>(
      principal.principalId,accountId,'draft',receipt.draftId,tx):null
    if(draft){
      if(draft.kind!=='previewTransitionReconciliation'||hash(draft.payload)!==draft.payloadHash
        ||draft.payloadHash!==receipt.payloadSha256
        ||changes&&hash(changes)!==hash(draft.payload.coverage.externalChanges))return null
      changes=draft.payload.coverage.externalChanges
    }
    if(receipt.sourceSnapshotId===null){
      if(receipt.baselineSnapshotVersion!==receipt.resultSnapshotVersion||draft?.payload.snapshot
        ||changes&&changes.length)return null
      changes=[]
    }
    if(!changes)return null
    const current=await this.repository.read(principal.principalId,accountId,tx)
    const cuts=[current,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]
    const cut=cuts.find(row=>row.snapshotVersion===receipt.resultSnapshotVersion&&row.snapshot?.snapshotId===receipt.sourceSnapshotId
      &&(!draft||row.snapshot.sourceSetSha256===draft.payload.snapshot?.sourceSetSha256))??null
    return {receipt,changes,cut}
  }

  private async assertExternalCoverageHistoryUsing(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    facts:Array<ExecutionFact&{sourceHash?:string}>,records:ExternalSpendAttribution[],error:string,
    paymentScope?:{payments:readonly ConfirmedPaymentInclusion[];formedAt:string;rules:TransitionPolicy['rules'];at:string}){
    const receipts=await this.repository.entities<{id:string}>(principal.principalId,accountId,'transition-reconciliation',tx)
    for(const receipt of receipts){
      const material=await this.externalChangeReceiptUsing(principal,accountId,receipt.id,tx)
      if(!material)fail(error)
      for(const change of material.changes.filter(row=>row.kind==='external_trade')){
        const holding=material.cut?.snapshot?.holdings.find(row=>row.holdingId===change.holdingId)
        if(!holding)fail(error)
        const matched=facts.filter(row=>row.eventType==='fill'&&row.brokerExecutionId===change.eventId
          &&row.instrumentId===holding.assetId&&row.sourceHash===change.source.sourceSha256
          &&compareTransitionCashInstants(row.occurredAt,material.cut!.snapshot!.asOf)<=0)
        if(matched.length!==1)fail(error)
        const fact=matched[0]
        if(fact.direction==='buy'&&fact.reservationId===null&&!records.some(row=>row.factId===hash([fact.brokerExecutionId,'fill'])
          &&row.claim.fact.storedFactSha256===storedExecutionHash(fact))
          &&!(paymentScope&&this.paymentBeforePool(fact,paymentScope.payments,paymentScope.formedAt,paymentScope.rules,paymentScope.at)))fail(error)
      }
    }
  }

  private async externalSpendBatchPartsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    claim:ExternalSpendClaim,tx:SqlClient){
    const attribution=claim.attribution
    if(attribution.kind!=='batch')fail('EXTERNAL_SPEND_SCOPE_MISMATCH')
    this.authorize(principal,attribution.batchRef.sourceAccountId)
    const root=await this.repository.entity<TransitionFundingBatch>(principal.principalId,attribution.batchRef.sourceAccountId,
      'transition-funding-batch',hash(attribution.batchRef),tx)
    const policy=root?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,root.sourceAccountId,
      'transition-policy',root.policyRootId,tx):null
    const local=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,
      'transition-policy',attribution.executionLocalPolicyId,tx)
    if(!root||!policy||root.policyRootId!==attribution.rootPolicyId||policy.payloadSha256!==hash(policy.policy))
      fail('EXTERNAL_SPEND_POLICY_REQUIRED')
    const policies=await this.repository.entities<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',tx)
    const effective=policies.filter(row=>compareTransitionCashInstants(row.confirmedAt,claim.fact.occurredAt)<=0)
      .sort((a,b)=>b.version-a.version)[0]
    const bindings=await this.repository.entities<TransitionFundingBinding>(principal.principalId,accountId,'transition-funding-binding',tx)
    if(transitionFundingRulesDigest(policy.policy.rules)!==attribution.rootRulesDigest||!local
      ||compareTransitionCashInstants(local.policy.effectiveFrom,claim.fact.occurredAt)>0
      ||compareTransitionCashInstants(local.policy.validUntil,claim.fact.occurredAt)<=0
      ||effective?.id!==local.id||local.payloadSha256!==hash(local.policy)
      ||!local.fundingBatches.some(batch=>hash(batch.batchRef)===hash(root.batchRef))&&root.sourceAccountId===accountId
      ||root.sourceAccountId!==accountId&&!bindings.some(binding=>local.retainedFundingBindingIds?.includes(binding.id)
        &&hash(binding.batchRef)===hash(root.batchRef)))
      fail('EXTERNAL_SPEND_POLICY_REQUIRED')
    const parts=new Map<string,ConfirmedFundingSettlementPart>()
    let withdrawals:Array<{key:string;partKey:string;fromNet:string;toNet:string}>=[]
    if(accountId===root.sourceAccountId){
      const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
      const current=await this.repository.read(principal.principalId,accountId,tx)
      const history=await this.transferredSourceFundingUsing(principal,accountId,current,root.batchRef,tx)
      const result=confirmedTransitionBatchSettlements({batchRef:root.batchRef,context:ctx,obligations,
        now:claim.debit.payment.debitedAt,historicalSettlementParts:history.historicalSettlementParts})
      if(result.blockers.size)fail('EXTERNAL_SPEND_PART_REQUIRED')
      for(const [key,value]of result.parts)parts.set(key,value)
      withdrawals=history.withdrawals
    }else{
      const state=await this.transitionTransferState(principal,tx)
      const bridges=state.links.filter(link=>link.targetAccountId===accountId&&link.fundingBridge
        &&hash(link.fundingBridge.claim.batchRef)===hash(root.batchRef))
      for(const {fragment}of validateTransferFundingFragments(bridges.map(link=>link.fundingBridge!))){
        if(fragment.sourceCurrency!==claim.currency||fragment.targetCurrency!==claim.currency)fail('EXTERNAL_SPEND_CURRENCY_REQUIRED')
        parts.set(fragment.key,{net:units(fragment.targetNet,2),at:fragment.sourceAvailableAt,availableAt:fragment.targetAvailableAt,
          batchKey:hash(root.batchRef),sourceObligationId:fragment.obligationId,releaseLegId:'external-spend-physical-part',
          settlementEvidenceSha256:hash(bridges.map(link=>link.fundingBridge!.sourceSha256)),settlementPartSha256:hash(fragment)})
      }
    }
    for(const allocation of attribution.allocations){
      const part=parts.get(allocation.partKey)
      if(!part||part.settlementPartSha256!==allocation.partSha256||units(allocation.toNet,2)>part.net
        ||compareTransitionCashInstants(part.availableAt??part.at,claim.debit.payment.debitedAt)>0
        ||withdrawals.some(row=>row.partKey===allocation.partKey&&units(row.fromNet,2)<units(allocation.toNet,2)
          &&units(allocation.fromNet,2)<units(row.toNet,2)))fail('EXTERNAL_SPEND_PART_REQUIRED')
    }
    return this.externalSpendUseUsing(principal,accountId,claim,tx)
  }

  private async prepareExternalSpendsUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    tx:SqlClient,selection:TransitionReconciliation['externalSpendEvidence']){
    const result:ExternalSpendAttribution[]=[],prior=await this.confirmedExternalSpendsUsing(principal,accountId,tx)
    const aliasContinuations:ExternalSpendAliasContinuation[]=[],reusedReceiptIds=new Set<string>()
    const prepared=()=>({attributions:result,aliasContinuations,reusedReceiptIds:[...reusedReceiptIds]})
    const knownAliases=new Map(prior.map(row=>[row.key,[...row.effectiveCoverageAliases]]))
    if(!selection?.length)return prepared()
    const sources=this.factSources(ctx),trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts,now=this.clock().toISOString()
    const cuts=[ctx,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]
    for(const selected of selection){
      const raw=sources.externalSpendClaims.get(selected.ref)
      if(!raw||hash(raw)!==selected.sha256)fail('EXTERNAL_SPEND_SOURCE_REQUIRED')
      const claim=externalSpendClaimSchema.parse(raw),fact=await this.repository.entity<ExecutionFact&{sourceHash:string}>(
        principal.principalId,accountId,'execution-fact',claim.fact.executionFactId,tx)
      if(claim.principalId!==principal.principalId||claim.accountId!==accountId||compareTransitionCashInstants(claim.asOf,now)>0
        ||compareTransitionCashInstants(claim.validUntil,now)<=0||trusted.get(claim.debit.source.sourceRef)!==hash(claim.debit.payment)
        ||claim.debit.source.sourceSha256!==hash(claim.debit.payment))fail('EXTERNAL_SPEND_SOURCE_REQUIRED')
      if(!fact||fact.reservationId!==null||fact.eventType!=='fill'||fact.direction!=='buy'||fact.quantity===null
        ||fact.sourceHash!==claim.fact.sourceFactSha256||hash(fact)!==claim.fact.storedFactSha256
        ||hash([fact.brokerExecutionId,'fill'])!==claim.fact.executionFactId||fact.brokerExecutionId!==claim.fact.brokerExecutionId
        ||fact.instrumentId!==claim.fact.instrumentId||fact.occurredAt!==claim.fact.occurredAt||fact.grossAmount!==claim.fact.grossAmount
        ||fact.feeAmount!==claim.fact.feeAmount)fail('EXTERNAL_SPEND_FACT_MISMATCH')
      const cut=cuts.find(row=>row.snapshot&&hash(transferFundingSnapshotPin(row))===hash(claim.debit.payment.includedSnapshotPin))
      if(!cut?.snapshot||cut.snapshot.currency!==claim.currency||compareTransitionCashInstants(cut.snapshot.asOf,claim.fact.occurredAt)<0
        ||compareTransitionCashInstants(cut.snapshot.cash.asOf,claim.debit.payment.debitedAt)<0
        ||compareTransitionCashInstants(cut.snapshot.cash.asOf,claim.asOf)>0)fail('EXTERNAL_SPEND_SNAPSHOT_REQUIRED')
      const metadata=this.factSources(cut).instruments.get(claim.fact.instrumentId)
      if(!metadata||metadata.market!==claim.fact.market||metadata.currency!==claim.currency)fail('EXTERNAL_SPEND_SCOPE_MISMATCH')
      await this.verifyPaymentInclusionUsing(principal,accountId,{ref:claim.debit.source.sourceRef,...claim.debit},tx)
      for(const alias of claim.coverageAliases??[]){
        await this.assertExternalSpendAliasUsing(principal,accountId,claim,alias,tx)
      }
      const attribution=claim.attribution
      const origin=attribution.kind==='independent'?sources.independentFundingSources.get(attribution.originSource.ref):undefined
      if(attribution.kind==='independent'&&(!origin||hash(origin)!==attribution.originSource.sha256||hash(origin)!==hash(attribution.originClaim)
        ||trusted.get(attribution.originSource.ref)!==hash(origin)||compareTransitionCashInstants(origin.validUntil,now)<=0
        ||origin.snapshotId!==cut.snapshot.snapshotId||origin.sourceSetSha256!==cut.snapshot.sourceSetSha256
        ||origin.cashMaterialSha256!==transitionCashMaterialHash(cut)
        ||units(origin.currentBalance,2)>units(cut.snapshot.cash.availableAmount??'0',2)+units(cut.snapshot.cash.frozenAmount??'0',2)
        ||compareTransitionCashInstants(origin.asOf,claim.asOf)>0||compareTransitionCashInstants(origin.economicOrigin.firstAvailableAt,claim.debit.payment.debitedAt)>0
        ||attribution.allocations.some(part=>units(part.toNet,2)>units(origin.economicOrigin.initialCapacity,2))))
        fail('EXTERNAL_SPEND_ORIGIN_REQUIRED')
      if(attribution.kind==='independent')await this.assertIndependentPhysicalOriginUsing(principal,accountId,attribution.originClaim,tx)
      const key=hash(['external-spend.v1',principal.principalId,accountId,claim.fact.brokerNamespace,claim.fact.market,claim.fact.brokerExecutionId])
      const mappingSha256=this.externalSpendMapping(claim)
      if(claim.attribution.kind==='batch')this.authorize(principal,claim.attribution.batchRef.sourceAccountId)
      if([...sources.externalSpendClaims.values()].some(other=>other.fact.executionFactId===claim.fact.executionFactId
        &&this.externalSpendMapping(other)!==mappingSha256))fail('EXTERNAL_SPEND_ATTRIBUTION_CONFLICT')
      const existing=[...prior,...result].find(row=>row.factId===claim.fact.executionFactId||row.key===key)
      if(existing){
        if(existing.key!==key||this.externalSpendMapping(existing.claim)!==mappingSha256)fail('EXTERNAL_SPEND_ATTRIBUTION_CONFLICT')
        const seen=knownAliases.get(key)??existing.claim.coverageAliases??[]
        const added=(claim.coverageAliases??[]).filter(alias=>!seen.some(old=>hash(old)===hash(alias)))
        if(added.length)aliasContinuations.push({attributionKey:key,mappingSha256:existing.mappingSha256,ref:selected.ref,sha256:selected.sha256,
          claim,aliases:added,confirmedAt:now})
        knownAliases.set(key,[...seen,...added])
        const accepted=prior.find(row=>row.key===key)
        if(accepted)for(const id of accepted.receiptIds)reusedReceiptIds.add(id)
        continue
      }
      let use:TransitionFundingUse|null=null,independentResourceKey:string|null=null
      if(attribution.kind==='batch')use=await this.externalSpendBatchPartsUsing(principal,accountId,cut,claim,tx)
      else{
        if(!origin)fail('EXTERNAL_SPEND_ORIGIN_REQUIRED')
        independentResourceKey=independentFundingOriginKey(origin)
        for(const release of await this.independentFundingReleasesUsing(principal,accountId,tx)){
          if(release.resourceKey===independentResourceKey&&(hash(release.claim.economicOrigin)!==hash(origin.economicOrigin)))
            fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
          if(release.resourceKey!==independentResourceKey&&!origin.disjointOriginKeys.includes(release.resourceKey))
            fail('TRANSITION_INDEPENDENT_DISJOINT_PROOF_REQUIRED')
        }
      }
      const record={key,factId:claim.fact.executionFactId,ref:selected.ref,sha256:selected.sha256,claim,mappingSha256,use,
        independentResourceKey,confirmedAt:now}
      for(const other of [...prior,...result]){
        if(other.independentResourceKey&&other.independentResourceKey===independentResourceKey){
          if(other.claim.attribution.kind!=='independent'||attribution.kind!=='independent'
            ||hash(other.claim.attribution.originClaim.economicOrigin)!==hash(attribution.originClaim.economicOrigin)
            ||attribution.allocations.some(part=>other.claim.attribution.kind==='independent'&&other.claim.attribution.allocations
              .some(old=>units(old.fromNet,2)<units(part.toNet,2)&&units(part.fromNet,2)<units(old.toNet,2))))
            fail('EXTERNAL_SPEND_RANGE_CONFLICT')
        }
        if(use&&other.use&&use.accountId===other.use.accountId
          &&use.partAllocations?.some(part=>other.use!.partAllocations?.some(old=>old.partKey===part.partKey
            &&units(old.fromNet,2)<units(part.toNet,2)&&units(part.fromNet,2)<units(old.toNet,2))))fail('EXTERNAL_SPEND_RANGE_CONFLICT')
      }
      if(use){
        const rows=await tx.$queryRawUnsafe<Array<{accountId:string;dataJson:string}>>(
          "SELECT accountId,dataJson FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='reservation' ORDER BY rowid",principal.principalId,use.accountId)
        for(const row of rows){
          const reservation=JSON.parse(row.dataJson) as Reservation&{transitionDependencyRef?:TransitionDependencyRef}
          if(reservation.transitionDependencyRef?.kind!=='batch')continue
          const history=await this.fundedReservationUsesUsing(principal,row.accountId,reservation,
            await this.repository.entities<ExecutionFact>(principal.principalId,row.accountId,'execution-fact',tx),tx,now)
          for(const consumed of history.uses){
            if(consumed.accountId!==use.accountId)continue
            if((consumed.capacityKey??consumed.batchKey)!==(use.capacityKey??use.batchKey)&&!consumed.partAllocations)continue
            if(units(consumed.amount,2)>0n&&!consumed.partAllocations)fail('EXTERNAL_SPEND_RANGE_CONFLICT')
            if(use.partAllocations?.some(part=>consumed.partAllocations?.some(old=>old.partKey===part.partKey
              &&units(old.fromNet,2)<units(part.toNet,2)&&units(part.fromNet,2)<units(old.toNet,2))))fail('EXTERNAL_SPEND_RANGE_CONFLICT')
          }
        }
      }
      result.push(record)
      knownAliases.set(key,claim.coverageAliases??[])
    }
    return prepared()
  }

  private async legacySelectedReconciliationMatches(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    prior:{rowsHash:string;reconciliationId?:string},snapshot:Snapshot,expectedMaterialHash:string){
    if(!prior.reconciliationId)return false
    const receipt=await this.repository.entity<{id:string;draftId:string;payloadSha256:string;sourceSnapshotId:string;
      transferPartKeys:string[]}>(principal.principalId,accountId,'transition-reconciliation',prior.reconciliationId,tx)
    if(!receipt||receipt.id!==prior.reconciliationId||!Array.isArray(receipt.transferPartKeys))return false
    const draft=await this.repository.entity<{kind:string;payload:unknown;payloadHash:string}>(principal.principalId,accountId,'draft',receipt.draftId,tx)
    if(!draft||draft.kind!=='previewTransitionReconciliation'||hash(draft.payload)!==draft.payloadHash
      ||receipt.payloadSha256!==draft.payloadHash)return false
    const parsed=transitionPayloadSchemas.previewTransitionReconciliation.safeParse(draft.payload)
    if(!parsed.success||!parsed.data.transferPartSelections?.length||!parsed.data.snapshot
      ||parsed.data.snapshot.sourceSetSha256!==snapshot.sourceSetSha256||parsed.data.snapshot.snapshotId!==receipt.sourceSnapshotId
      ||snapshotMaterial(parsed.data.snapshot)!==snapshotMaterial(snapshot)
      ||transitionReconciliationMaterialHash(parsed.data)!==prior.rowsHash)return false
    const records=await Promise.all(receipt.transferPartKeys.map(id=>this.repository.entity<TransitionTransferRecord>(
      principal.principalId,accountId,'transition-transfer-part',id,tx)))
    if(records.some((record,index)=>!record||record.id!==receipt.transferPartKeys[index]
      ||record.id!==transitionTransferPartKey(record.part)||record.part.accountId!==accountId
      ||record.part.principalId!==principal.principalId))return false
    const selected=[]
    for(const id of parsed.data.transferPartSelections){
      const matches=records.filter(record=>record&&hash(['transfer-part-source',record.part])===id)
      if(matches.length!==1)return false
      selected.push(matches[0]!.part)
    }
    const canonical={...parsed.data,transferParts:[...parsed.data.transferParts,...selected]}
    if(hash([...receipt.transferPartKeys].sort())!==hash(canonical.transferParts.map(transitionTransferPartKey).sort()))return false
    return transitionReconciliationMaterialHash(canonical)===expectedMaterialHash
  }

  private async prepareTransitionReconciliation(principal: PlatformPrincipal, accountId:string,tx:SqlClient,
    ctx:AccountContext,payload:TransitionReconciliation) {
    if(payload.transferPartSelections?.length){
      const sources=this.factSources({...ctx,snapshot:payload.snapshot??ctx.snapshot}),now=this.clock().toISOString()
      const selected=payload.transferPartSelections.map(id=>{
        const matches=[...sources.transferPartSources].filter(([,part])=>hash(['transfer-part-source',part])===id)
        const match=matches[0]
        if(!match||matches.some(([,part])=>hash(part)!==hash(match[1])))fail('TRANSFER_PART_SOURCE_REQUIRED')
        const [ref,part]=match,deadline=sources.executionRefDeadlines.get(ref)
        if(part.principalId!==principal.principalId||part.accountId!==accountId||this.sources.normalMode&&sources.executionRefs.get(ref)!==hash(part)
          ||!deadline||compareTransitionCashInstants(deadline,now)<=0)fail('TRANSFER_PART_SOURCE_REQUIRED')
        return part
      })
      const {transferPartSelections:_selections,...rest}=payload
      payload=transitionPayloadSchemas.previewTransitionReconciliation.parse({...rest,transferParts:[...payload.transferParts,...selected]})
    }
    const sourceRowsHash=transitionReconciliationMaterialHash(payload)
    if(payload.coverage.baselineSnapshotVersion!==ctx.snapshotVersion)fail('VERSION_CONFLICT')
    const named=payload.snapshot?await this.knownTransitionTransfersUsing(principal,accountId,tx,ctx,payload.snapshot):[]
    for(const row of named){
      if(!payload.transferParts.some(part=>part.sourceRef===row.ref))fail('TRANSFER_PART_REQUIRED')
    }
    const external=await this.prepareExternalSpendsUsing(principal,accountId,ctx,tx,payload.externalSpendEvidence)
    const paymentEvidence=await this.prepareExternalPaymentsUsing(principal,accountId,ctx,tx,payload.externalPaymentEvidence)
    const externalPaymentInclusions=paymentEvidence.inclusions,reusedPaymentReceiptIds=paymentEvidence.reusedReceiptIds
    const externalSpendAttributions=external.attributions,externalSpendAliasContinuations=external.aliasContinuations,
      reusedExternalSpendReceiptIds=external.reusedReceiptIds
    const transfers=await this.prepareTransitionTransfers(principal,accountId,tx,ctx,payload,externalSpendAttributions,externalPaymentInclusions)
    for(const row of named)if(!transfers.parts.some(record=>record.part.sourceRef===row.ref
      &&(hash(record.part)===row.sha256||record.correctionCashProof?.claimSha256===row.sha256)))fail('TRANSFER_PART_SOURCE_REQUIRED')
    const all=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const cashHistory=payload.snapshot&&payload.coverage.transitionRows.some(row=>row.kind==='included_settlement'&&row.cashLocation==='available')
      ?[ctx,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]:[]
    if(!transitionSettlementPartsConsistent([...all.flatMap(row=>row.events),...payload.events],payload.events))
      fail('SETTLEMENT_PART_IDENTITY_CONFLICT')
    const affected=new Set([...payload.events.map(row=>row.obligationId),...payload.coverage.transitionRows.map(row=>row.obligationId),
      ...(payload.lotExecutionEvidence??[]).filter(row=>row.ownerKind==='transition').map(row=>row.ownerId)])
    if(payload.expectedObligationVersions.length!==affected.size)fail('TRANSITION_OBLIGATION_VERSION_REQUIRED')
    const prepared:TransitionObligation[]=[],sources=this.factSources(ctx),now=this.clock()
    const originalFills=payload.coverage.originalRows.filter(row=>row.coverageKind==='included_fill')
    const newFills=[...all.flatMap(row=>row.events),...payload.events].filter(event=>event.eventType==='fill')
    const originalExecutionIds=new Set<string>()
    for(const row of originalFills){
      if(originalExecutionIds.has(row.eventId)||newFills.some(event=>event.eventType==='fill'
        &&(event.brokerExecutionId===row.eventId||event.source.sourceRef===row.evidenceRef)))fail('EVENT_IDENTITY_AMBIGUOUS')
      originalExecutionIds.add(row.eventId)
    }
    const prove=(source:{sourceRef:string;sourceSha256:string;asOf:string},body:unknown)=>{
      if(Date.parse(source.asOf)>now.getTime())fail('FUTURE_ACCOUNT_FACT')
      if(this.sources.normalMode&&sources.executionRefs.get(source.sourceRef)!==hash(body))fail('EXECUTION_SOURCE_REQUIRED')
    }
    for(const row of payload.coverage.externalChanges){
      prove(row.source,row)
      if(row.kind==='cash_transfer'&&!payload.transferParts.some(part=>part.principalId===principal.principalId
        &&part.accountId===accountId&&part.sourceSha256===row.source.sourceSha256&&part.rowId===row.source.rowId))
        fail('TRANSFER_PART_REQUIRED')
    }
    for(const id of affected){
      const original=all.find(row=>row.id===id),expected=payload.expectedObligationVersions.find(row=>row.obligationId===id)
      if(!original||original.accountId!==accountId)fail('TRANSITION_OBLIGATION_NOT_FOUND')
      if(!expected||expected.expectedVersion!==original.version)fail('VERSION_CONFLICT')
      const incoming=payload.events.filter(row=>row.obligationId===id)
      for(const event of incoming){
        prove(event.source,event)
        if(payload.coverage.originalRows.some(row=>row.coverageKind!=='uncovered'&&row.brokerOrderId===event.brokerOrderId))
          fail('DUPLICATE_ORDER_COVERAGE')
        if(await this.repository.entity(principal.principalId,accountId,'broker-order-owner',hash(event.brokerOrderId),tx))
          fail('BROKER_ORDER_IDENTITY_CONFLICT')
        const orderKey=hash([event.brokerNamespace,event.market,event.brokerOrderId])
        if(payload.events.some(other=>other.obligationId!==id&&hash([other.brokerNamespace,other.market,other.brokerOrderId])===orderKey)
          ||all.some(other=>other.id!==id&&other.events.some(old=>hash([old.brokerNamespace,old.market,old.brokerOrderId])===orderKey)))
          fail('BROKER_ORDER_IDENTITY_CONFLICT')
        const alias=await this.repository.entity<{economicHash:string;obligationId:string}>(principal.principalId,accountId,
          'transition-event-alias',transitionEventIdentity(principal.principalId,accountId,event),tx)
        if(alias&&(alias.obligationId!==id||alias.economicHash!==transitionEventEconomicHash(event)))fail('SOURCE_IDENTITY_CONFLICT')
        const orderAlias=await this.repository.entity<{obligationId:string;orderKey:string}>(principal.principalId,accountId,
          'transition-event-alias',hash(['broker-order-v2',orderKey]),tx)
        const oldAlias=await this.repository.entity<{obligationId:string;orderKey?:string}>(principal.principalId,accountId,
          'transition-event-alias',hash(['broker-order',event.brokerOrderId]),tx)
        if(orderAlias&&orderAlias.obligationId!==id
          ||oldAlias&&(!oldAlias.orderKey||oldAlias.orderKey===orderKey)&&oldAlias.obligationId!==id)
          fail('BROKER_ORDER_IDENTITY_CONFLICT')
        const physical=hash(['event-source',event.eventType,event.source.sourceSha256,event.source.rowId])
        const sourceAlias=await this.repository.entity<{factId:string}>(principal.principalId,accountId,'transition-event-alias',physical,tx)
        if(sourceAlias&&sourceAlias.factId!==transitionEventIdentity(principal.principalId,accountId,event))fail('SOURCE_IDENTITY_CONFLICT')
        if(payload.events.some(other=>other!==event&&other.eventType===event.eventType&&other.source.sourceSha256===event.source.sourceSha256
          &&other.source.rowId===event.source.rowId&&transitionEventIdentity(principal.principalId,accountId,other)
            !==transitionEventIdentity(principal.principalId,accountId,event)))fail('SOURCE_IDENTITY_CONFLICT')
        if(event.eventType==='fill'&&(await this.repository.entity(principal.principalId,accountId,'execution-fact',hash([event.brokerExecutionId,'fill']),tx)
          ||await this.repository.entity(principal.principalId,accountId,'execution-source-row',hash([event.source.sourceRef,'fill']),tx)
          ||await this.repository.hasExecutionSourceRow(principal.principalId,accountId,event.source.sourceRef,'fill',tx)))
          fail('EVENT_IDENTITY_AMBIGUOUS')
      }
      prepared.push(mergeTransitionEvents(original,incoming,now).obligation)
    }
    const lotReservations=await this.prepareLotRealizationsUsing(principal,accountId,ctx,tx,payload,prepared)
    if(!payload.snapshot){
      if(payload.coverage.sourceSetSha256!==null||payload.coverage.factCoverage!==null||payload.coverage.originalRows.length
        ||payload.coverage.transitionRows.length||payload.coverage.externalChanges.length||payload.cashProof!==null)fail('SNAPSHOT_REQUIRED')
      return {all,prepared,sourceRowsHash,transitionFills:[] as TransitionFactFill[],sourceReused:false,transfers,lotReservations,externalSpendAttributions,
        externalSpendAliasContinuations,reusedExternalSpendReceiptIds,externalPaymentInclusions,reusedPaymentReceiptIds}
    }
    const snapshot=payload.snapshot
    if(snapshot.accountId!==accountId||snapshot.principalId!==principal.principalId)fail('ACCOUNT_MISMATCH')
    validateObservationSnapshot(snapshot,{...this.sources,...this.factSources({...ctx,snapshot})},now)
    this.validateFactCoverage(principal,ctx,snapshot,payload.coverage.factCoverage??undefined)
    if(compareTransitionCashInstants(snapshot.asOf,now.toISOString())>0)fail('FUTURE_ACCOUNT_FACT')
    if(ctx.transitionFactWatermarks?.economicAppliedThrough
      &&compareTransitionCashInstants(ctx.transitionFactWatermarks.economicAppliedThrough,snapshot.asOf)>0)fail('SNAPSHOT_BEFORE_CONFIRMED_FACT')
    const prior=await this.repository.entity<{rowsHash:string;reconciliationId?:string}>(principal.principalId,accountId,
      'transition-source-reconciliation',snapshot.sourceSetSha256,tx)
    if(ctx.snapshot?.sourceSetSha256===snapshot.sourceSetSha256){
      if(!prior||snapshotMaterial(snapshot)!==snapshotMaterial(ctx.snapshot)
        ||prior.rowsHash!==sourceRowsHash&&!await this.legacySelectedReconciliationMatches(principal,accountId,tx,prior,
          snapshot,sourceRowsHash))fail('RECONCILIATION_IDENTITY_CONFLICT')
      return {all,prepared,sourceRowsHash,transitionFills:[] as TransitionFactFill[],sourceReused:true,transfers,lotReservations,externalSpendAttributions,
        externalSpendAliasContinuations,reusedExternalSpendReceiptIds,externalPaymentInclusions,reusedPaymentReceiptIds}
    }
    const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)
    await this.validateCoverage(principal,snapshot,payload.coverage.originalRows,reservations,tx)
    const transitionFills:TransitionFactFill[]=[],coveredOrders=new Set<string>(),deducted=new Map<string,bigint>()
    const brokerOrders=new Set<string>(),originalOrders=new Set(payload.coverage.originalRows.filter(row=>row.coverageKind!=='uncovered').map(row=>row.brokerOrderId))
    const included=new Set<string>(),settlements=new Set<string>()
    const coverageRank={uncovered:0,open_order:1,included_fill:2,included_settlement:3}
    for(const row of [...payload.coverage.transitionRows].sort((a,b)=>coverageRank[a.kind]-coverageRank[b.kind])){
      const obligation=prepared.find(item=>item.id===row.obligationId)
      if(!obligation||row.legId!==obligation.releaseLegId||row.expectedVersion!==obligation.version||row.snapshotId!==snapshot.snapshotId)
        fail('TRANSITION_COVERAGE_SCOPE_MISMATCH')
      const progress=foldTransitionObligation(obligation.acceptedQuantity,obligation.withdrawnQuantity,obligation.events,
        new Set(obligation.includedFillIds),new Set(obligation.settledFillIds))
      if(row.kind==='uncovered'){
        const key=hash([row.obligationId,'uncovered'])
        if(coveredOrders.has(key))fail('DUPLICATE_CASH_COVERAGE')
        coveredOrders.add(key)
        if(units(row.unsubmittedQuantity)!==units(progress.unsubmittedQuantity))fail('TRANSITION_COVERAGE_EXCEEDED')
        const quantity=transitionObligationQuantity(obligation)
        const openCovered=new Set(payload.coverage.transitionRows.filter(item=>item.obligationId===row.obligationId&&item.kind==='open_order')
          .map(item=>item.kind==='open_order'?item.orderKey:''))
        const fillCovered=new Set(payload.coverage.transitionRows.filter(item=>item.obligationId===row.obligationId&&item.kind==='included_fill')
          .map(item=>{
            const event=item.kind==='included_fill'?obligation.events.find(event=>event.eventId===item.eventId&&event.eventType==='fill'):null
            return event?.eventType==='fill'?transitionFillKey(event):''
          }))
        const uncoveredOrders=quantity.openOrders.filter(item=>!openCovered.has(item.orderKey))
        const uncoveredFillIds=quantity.uncoveredFills.filter(item=>!fillCovered.has(item.fillId)).map(item=>item.fillId).sort()
        if(hash([...row.uncoveredOrders].sort((a,b)=>a.orderKey.localeCompare(b.orderKey)))!==hash(uncoveredOrders.sort((a,b)=>a.orderKey.localeCompare(b.orderKey)))
          ||hash([...row.uncoveredFillIds].sort())!==hash(uncoveredFillIds))fail('TRANSITION_COVERAGE_INCOMPLETE')
        continue
      }
      prove(row.source,row)
      if(row.kind==='open_order'){
        if(originalOrders.has(row.brokerOrderId)||brokerOrders.has(row.orderKey))fail('DUPLICATE_ORDER_COVERAGE')
        brokerOrders.add(row.orderKey)
        const key=hash([obligation.holdingId,row.orderKey])
        if(coveredOrders.has(key))fail('DUPLICATE_ORDER_COVERAGE')
        coveredOrders.add(key)
        const matchingEvents=obligation.events.filter(event=>event.brokerOrderId===row.brokerOrderId
          &&hash([event.brokerNamespace,event.market,event.brokerOrderId])===row.orderKey)
        if(!matchingEvents.length||payload.coverage.originalRows.some(item=>item.brokerOrderId===row.brokerOrderId))
          fail('CASH_COVERAGE_ORDER_MISMATCH')
        const oldOwner=await this.repository.entity(principal.principalId,accountId,'broker-order-owner',hash(row.brokerOrderId),tx)
        if(oldOwner)fail('CASH_COVERAGE_ORDER_MISMATCH')
        const current=transitionObligationQuantity({...obligation,events:obligation.events.filter(event=>Date.parse(event.occurredAt)<=Date.parse(snapshot.asOf))})
          .openOrders.find(item=>item.orderKey===row.orderKey)
        const order=snapshot.pendingOrders.find(item=>item.orderId===row.brokerOrderId)
        if(!current||units(current.quantity)!==units(row.openQuantity)||!order||order.holdingId!==obligation.holdingId
          ||order.direction!=='sell'||order.quantity===null||units(order.quantity)!==units(row.openQuantity)
          ||units(row.sellableDeductedQuantity)>units(row.openQuantity))fail('CASH_COVERAGE_ORDER_MISMATCH')
        deducted.set(obligation.holdingId,(deducted.get(obligation.holdingId)??0n)+units(row.sellableDeductedQuantity))
      }else if(row.kind==='included_fill'){
        const fill=obligation.events.find(event=>event.eventType==='fill'&&event.eventId===row.eventId&&event.brokerExecutionId===row.fillId)
        if(!fill||fill.eventType!=='fill'||fill.eventId!==row.eventId
          ||hash([fill.brokerNamespace,fill.market,fill.brokerOrderId])!==row.orderKey
          ||Date.parse(fill.occurredAt)>Date.parse(snapshot.asOf)||fill.quantity!==row.quantity||fill.gross!==row.gross
          ||fill.fee!==row.fee||fill.tax!==row.tax||fill.net!==row.net)fail('TRANSITION_FILL_COVERAGE_MISMATCH')
        if(payload.coverage.originalRows.some(item=>item.coverageKind!=='uncovered'&&item.brokerOrderId===fill.brokerOrderId))
          fail('DUPLICATE_ORDER_COVERAGE')
        if(await this.repository.entity(principal.principalId,accountId,'broker-order-owner',hash(fill.brokerOrderId),tx))
          fail('BROKER_ORDER_IDENTITY_CONFLICT')
        const key=transitionEventIdentity(principal.principalId,accountId,fill)
        if(included.has(key)||transitionFillCovered(fill,new Set(obligation.includedFillIds),obligation.events))fail('EXECUTION_ALREADY_COVERED')
        included.add(key);obligation.includedFillIds.push(transitionFillKey(fill))
        transitionFills.push({obligationId:obligation.id,releaseLegId:obligation.releaseLegId,holdingId:obligation.holdingId,
          assetId:obligation.assetId,scope:obligation.scope,quantity:fill.quantity,occurredAt:fill.occurredAt,evidenceRef:row.source.sourceRef})
      }else{
        const settled=obligation.events.find(event=>event.eventType==='settled'&&event.settlementId===row.settlementId)
        if(!settled||settled.eventType!=='settled'||settled.eventId!==row.eventId||hash(settled.parts)!==hash(row.parts)
          ||compareTransitionCashInstants(settled.occurredAt,snapshot.asOf)>0
          ||row.cashLocation==='available'&&compareTransitionCashInstants(settled.occurredAt,snapshot.cash.asOf)>0)
          fail('TRANSITION_SETTLEMENT_COVERAGE_MISMATCH')
        const lastInTransit=row.cashLocation==='available'?transitionLastInTransitAt(cashHistory,obligation,settled):null
        if(lastInTransit&&compareTransitionCashInstants(snapshot.cash.asOf,lastInTransit)<=0)
          fail('TRANSITION_AVAILABILITY_CHRONOLOGY_CONFLICT')
        for(const part of row.parts){
          const fill=obligation.events.find(event=>event.eventType==='fill'&&event.brokerNamespace===settled.brokerNamespace
            &&event.market===settled.market&&event.brokerExecutionId===part.fillId)
          const key=hash([obligation.id,settled.brokerNamespace,settled.market,part.fillId])
          if(!fill||fill.eventType!=='fill'||!transitionFillCovered(fill,new Set(obligation.includedFillIds),obligation.events)||fill.quantity!==part.quantity
            ||fill.gross!==part.gross||part.fee===null||part.tax===null||part.net===null
            ||compareTransitionCashInstants(fill.occurredAt,settled.occurredAt)>0
            ||settlements.has(key)||transitionFillCovered(fill,new Set(obligation.settledFillIds),obligation.events))fail('TRANSITION_SETTLEMENT_COVERAGE_MISMATCH')
          if(fill.fee!==null&&fill.fee!==part.fee||fill.tax!==null&&fill.tax!==part.tax||fill.net!==null&&fill.net!==part.net)
            fail('SETTLEMENT_NET_MISMATCH')
          settlements.add(key)
          if(row.cashLocation==='available')obligation.settledFillIds.push(transitionFillKey(fill))
        }
      }
    }
    for(const obligation of all){
      const row=prepared.find(item=>item.id===obligation.id)??obligation
      const progress=foldTransitionObligation(row.acceptedQuantity,row.withdrawnQuantity,row.events,new Set(row.includedFillIds),new Set(row.settledFillIds))
      if(!progress.closed&&!payload.coverage.transitionRows.some(item=>item.obligationId===row.id))fail('TRANSITION_COVERAGE_INCOMPLETE')
      const rows=payload.coverage.transitionRows.filter(item=>item.obligationId===row.id)
      const remaining=transitionObligationQuantity(row),uncovered=rows.find(item=>item.kind==='uncovered')
      if((units(remaining.unsubmittedQuantity)>0n||remaining.openOrders.some(order=>!rows.some(item=>item.kind==='open_order'&&item.orderKey===order.orderKey))
        ||remaining.uncoveredFills.length)&&!uncovered)fail('TRANSITION_COVERAGE_INCOMPLETE')
    }
    for(const [holdingId,total]of deducted){
      const holding=snapshot.holdings.find(row=>row.holdingId===holdingId)
      if(!holding||holding.frozenQuantity===null||total>units(holding.frozenQuantity))fail('CASH_FROZEN_COVERAGE_MISMATCH')
    }
    for(const old of ctx.snapshot?.holdings??[]){
      const next=snapshot.holdings.find(row=>row.holdingId===old.holdingId)
      const originalDelta=payload.coverage.originalRows.filter(row=>row.coverageKind==='included_fill').reduce((sum,row)=>{
        const leg=reservations.find(item=>item.id===row.reservationId)?.legs.find(item=>item.id===row.legId)
        return !leg||leg.instrumentId!==old.assetId?sum:sum+(leg.direction==='buy'?1n:-1n)*units(row.coveredQuantity)
      },0n)
      const released=transitionFills.filter(row=>row.holdingId===old.holdingId).reduce((sum,row)=>sum+units(row.quantity),0n)
      const delta=units(next?.quantity??'0')-units(old.quantity)
      if(delta!==originalDelta-released){
        const external=payload.coverage.externalChanges.filter(row=>row.holdingId===old.holdingId)
        if(!external.length)fail('UNEXPLAINED_HOLDING_CHANGE')
        for(const row of external)prove(row.source,row)
      }
    }
    if(payload.cashProof){
      if(payload.cashProof.snapshotId!==snapshot.snapshotId||payload.cashProof.sourceSetSha256!==snapshot.sourceSetSha256
        ||compareTransitionCashInstants(payload.cashProof.asOf,snapshot.cash.asOf)>0
        ||compareTransitionCashInstants(payload.cashProof.validUntil,now.toISOString())<=0
        ||new Set(payload.cashProof.unsettledSales.map(transitionCashProofRowKey)).size!==payload.cashProof.unsettledSales.length
        ||new Set(payload.cashProof.excludedSettlementIds).size!==payload.cashProof.excludedSettlementIds.length)
        fail('TRANSITION_CASH_PROOF_REQUIRED')
      prove(payload.cashProof,payload.cashProof)
    }
    return {all,prepared,sourceRowsHash,transitionFills,sourceReused:false,transfers,lotReservations,externalSpendAttributions,
      externalSpendAliasContinuations,reusedExternalSpendReceiptIds,externalPaymentInclusions,reusedPaymentReceiptIds}
  }

  private async mutateTransitionReconciliation(principal:PlatformPrincipal,input:MutationV2,tx:SqlClient,ctx:AccountContext){
    type ReconciliationDraft={id:string;kind:'previewTransitionReconciliation';payload:TransitionReconciliation;
      payloadHash:string;contextDigest:string}
    const currentDigest=()=>hash({snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,
      roleVersion:ctx.roleVersion??0,transitionManagement:ctx.transitionManagement??null})
    if(input.action==='previewTransitionReconciliation'){
      const payload=transitionPayloadSchemas.previewTransitionReconciliation.parse(input.payload)
      const prepared=await this.prepareTransitionReconciliation(principal,input.accountId,tx,ctx,payload)
      const draft:ReconciliationDraft={id:randomUUID(),kind:'previewTransitionReconciliation',payload,
        payloadHash:hash(payload),contextDigest:currentDigest()}
      await this.repository.put(tx,principal.principalId,input.accountId,'draft',draft.id,draft)
      return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
        draft,progress:prepared.prepared.map(row=>({id:row.id,...foldTransitionObligation(row.acceptedQuantity,row.withdrawnQuantity,
          row.events,new Set(row.includedFillIds),new Set(row.settledFillIds))})),
        requiredConfirmation:{draftId:draft.id,payloadHash:draft.payloadHash},economicEffect:payload.snapshot?'snapshot_once':'none'},'confirmation_required')
    }
    const ref=transitionPayloadSchemas.confirmTransitionReconciliation.parse(input.payload)
    const draft=await this.repository.entity<ReconciliationDraft>(principal.principalId,input.accountId,'draft',ref.draftId,tx)
    if(!draft||draft.kind!=='previewTransitionReconciliation'||hash(draft.payload)!==draft.payloadHash)fail('DRAFT_MISMATCH')
    if(draft.contextDigest!==currentDigest())fail('VERSION_CONFLICT')
    const payload=transitionPayloadSchemas.previewTransitionReconciliation.parse(draft.payload)
    const prepared=await this.prepareTransitionReconciliation(principal,input.accountId,tx,ctx,payload)
    if((payload.externalSpendEvidence?.length||payload.externalPaymentEvidence?.length)&&!payload.snapshot&&!payload.events.length&&!payload.transferParts.length&&!payload.transferPartSelections?.length
      &&!payload.transferLinks.length&&!payload.lotExecutionEvidence?.length&&!payload.expectedObligationVersions.length
      &&payload.cashProof===null&&payload.coverage.factCoverage===null&&!payload.coverage.originalRows.length
      &&!payload.coverage.transitionRows.length&&!payload.coverage.externalChanges.length
      &&!prepared.externalSpendAttributions.length&&!prepared.externalSpendAliasContinuations.length&&!prepared.externalPaymentInclusions.length
      &&(prepared.reusedExternalSpendReceiptIds.length||prepared.reusedPaymentReceiptIds.length)){
      const reusedIds=[...new Set([...prepared.reusedExternalSpendReceiptIds,...prepared.reusedPaymentReceiptIds])]
      const receipts=await Promise.all(reusedIds.map(id=>this.repository.entity<Record<string,unknown>>(
        principal.principalId,input.accountId,'transition-reconciliation',id,tx)))
      if(receipts.some(row=>!row))fail('EXTERNAL_SPEND_HISTORY_REQUIRED')
      return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
        context:ctx,reconciliation:receipts.at(-1),reconciliations:receipts,reused:true,
        reusedReconciliationIds:reusedIds,economicEffect:'none'})
    }
    const storedTransfers=await this.transitionTransferState(principal,tx)
    const existingLinks=payload.transferLinks.map(link=>[...storedTransfers.links].reverse().find(row=>row.debitPartKey===transitionTransferPartKey(link.debit)
      &&row.creditPartKey===transitionTransferPartKey(link.credit)))
    const eventsUnchanged=(await Promise.all(payload.events.map(event=>this.repository.entity(principal.principalId,input.accountId,
      'transition-event-evidence',hash(event),tx)))).every(Boolean)
    const sourceReceipt=payload.snapshot?await this.repository.entity<{reconciliationId?:string}>(principal.principalId,input.accountId,
      'transition-source-reconciliation',payload.snapshot.sourceSetSha256,tx):null
    const replayIds=new Map([...(sourceReceipt?.reconciliationId?[[sourceReceipt.reconciliationId,input.accountId] as const]:[]),
      ...[...prepared.reusedExternalSpendReceiptIds,...prepared.reusedPaymentReceiptIds].map(id=>[id,input.accountId] as const),
      ...prepared.transfers.parts.flatMap(row=>row.reconciliationId?[[row.reconciliationId,row.part.accountId] as const]:[]),
      ...existingLinks.flatMap(row=>row?.reconciliationId?[[row.reconciliationId,row.reconciliationAccountId??row.sourceAccountId] as const]:[])])
    if(!payload.lotExecutionEvidence?.length&&!prepared.externalSpendAttributions.length&&!prepared.externalSpendAliasContinuations.length
      &&!prepared.externalPaymentInclusions.length&&(!payload.snapshot||prepared.sourceReused)&&eventsUnchanged&&prepared.transfers.parts.every(row=>row.reconciliationId)
      &&existingLinks.every(row=>row?.reconciliationId)&&!prepared.transfers.links.length&&replayIds.size){
      const receipts=await Promise.all([...replayIds].map(([id,account])=>this.repository.entity(principal.principalId,account,
        'transition-reconciliation',id,tx)))
      if(receipts.every(Boolean))return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
        reused:true,context:ctx,reconciliation:receipts.length===1?receipts[0]:null,reconciliations:receipts,economicEffect:'none'})
    }
    const before=structuredClone(ctx),receiptId=randomUUID()
    if(payload.snapshot&&!prepared.sourceReused){
      await this.reconcileAccountFactsUsing(principal,input,tx,ctx,{snapshot:payload.snapshot,
        reconciliation:{rows:payload.coverage.originalRows},...(payload.coverage.factCoverage?{coverage:payload.coverage.factCoverage}:{})},prepared.transitionFills,true,true)
      const proofs=[...(before.transitionUnresolvedCashProofs??[]),...(before.transitionFactCoverage?.cashProof?[before.transitionFactCoverage.cashProof]:[])]
      ctx.transitionUnresolvedCashProofs=[...new Map(proofs.filter(old=>old.unsettledSales.some(row=>{
        const next=payload.cashProof?.unsettledSales.find(item=>transitionCashProofRowKey(item)===transitionCashProofRowKey(row))
        return !payload.cashProof||payload.cashProof.availableBasis!=='settled_exclusive'
          &&(!next||next.includedInAvailable&&next.net!==row.net)
      })).map(proof=>[hash(proof),proof])).values()]
      ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
        rows:payload.coverage.transitionRows,cashProof:payload.cashProof}
      await this.retainTransitionSettlementsUsing(principal,input.accountId,tx,before,ctx,payload.cashProof,prepared.prepared)
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-source-reconciliation',payload.snapshot.sourceSetSha256,
        {rowsHash:prepared.sourceRowsHash,reconciliationId:receiptId,
          baselineSnapshotVersion:before.snapshotVersion,resultSnapshotVersion:ctx.snapshotVersion})
    }
    let changed=false
    for(const part of prepared.transfers.parts)if(!storedTransfers.parts.some(row=>row.id===part.id))
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-transfer-part',part.id,{...part,reconciliationId:receiptId})
    for(const link of prepared.transfers.links)await this.repository.put(tx,principal.principalId,input.accountId,'transition-transfer-link',link.id,
      {...link,reconciliationId:receiptId,reconciliationAccountId:input.accountId})
    if(prepared.transfers.refreshedCoverage.length)ctx.transitionTransferCoverage=[...(ctx.transitionTransferCoverage??[])
      .filter(row=>!prepared.transfers.refreshedCoverage.some(next=>next.partKey===row.partKey)),...prepared.transfers.refreshedCoverage]
    for(const row of prepared.prepared){
      const original=prepared.all.find(item=>item.id===row.id)!
      if(hash(row)===hash(original))continue
      row.version++;changed=true
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-obligation',row.id,row)
    }
    for(const reservation of prepared.lotReservations)await this.repository.put(tx,principal.principalId,input.accountId,'reservation',reservation.id,reservation)
    await this.assertTransitionOwnershipUsing(principal,input.accountId,tx,before,ctx,prepared.transitionFills)
    for(const event of payload.events){
      const key=transitionEventIdentity(principal.principalId,input.accountId,event)
      const alias=await this.repository.entity(principal.principalId,input.accountId,'transition-event-alias',key,tx)
      if(!alias)await this.repository.put(tx,principal.principalId,input.accountId,'transition-event-alias',key,
        {obligationId:event.obligationId,legId:event.legId,economicHash:transitionEventEconomicHash(event),eventId:event.eventId})
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-event-evidence',hash(event),event)
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-event-alias',
        hash(['event-source',event.eventType,event.source.sourceSha256,event.source.rowId]),{factId:key})
      await this.repository.put(tx,principal.principalId,input.accountId,'transition-event-alias',
        hash(['broker-order-v2',hash([event.brokerNamespace,event.market,event.brokerOrderId])]),{obligationId:event.obligationId,
          brokerOrderId:event.brokerOrderId,brokerNamespace:event.brokerNamespace,market:event.market,
          orderKey:hash([event.brokerNamespace,event.market,event.brokerOrderId])})
    }
    const state=this.transitionManagement(ctx)
    if(changed)ctx.transitionManagement={...state,obligationSetVersion:state.obligationSetVersion+1}
    const latest=(values:Array<string|null|undefined>)=>values.filter((value):value is string=>Boolean(value))
      .sort((a,b)=>compareTransitionCashInstants(b,a))[0]??null
    ctx.transitionFactWatermarks={observedThrough:latest([ctx.transitionFactWatermarks?.observedThrough,...payload.events.map(row=>row.occurredAt)]),
      economicAppliedThrough:latest([ctx.transitionFactWatermarks?.economicAppliedThrough,...payload.coverage.transitionRows.flatMap(row=>{
        if(row.kind!=='included_fill'&&row.kind!=='included_settlement')return []
        const obligation=prepared.prepared.find(item=>item.id===row.obligationId)
        return obligation?.events.filter(event=>event.eventId===row.eventId).map(event=>event.occurredAt)??[]
      })])}
    const receipt={id:receiptId,draftId:draft.id,sourceSnapshotId:payload.snapshot?.snapshotId??null,
      baselineSnapshotVersion:before.snapshotVersion,resultSnapshotVersion:ctx.snapshotVersion,
      transferPartKeys:prepared.transfers.parts.map(row=>row.id),transferLinkIds:prepared.transfers.links.map(row=>row.id),
      payloadSha256:hash(payload),obligationIds:prepared.prepared.map(row=>row.id),recordedAt:this.clock().toISOString(),
      ...(prepared.externalSpendAttributions.length?{externalSpendAttributions:prepared.externalSpendAttributions}:{}),
      ...(prepared.externalSpendAliasContinuations.length?{externalSpendAliasContinuations:prepared.externalSpendAliasContinuations}:{}),
      ...(prepared.externalPaymentInclusions.length?{externalPaymentInclusions:prepared.externalPaymentInclusions}:{}),
      ...(prepared.transfers.links.some(row=>row.validation?.availabilityContinuity)?{
        transferAvailabilityContinuities:prepared.transfers.links.flatMap(row=>row.validation?.availabilityContinuity
          ?[{...row.validation.availabilityContinuity,bankAvailable:ctx.snapshot?.cash.availableAmount??null}]:[])}:{}),
      externalChangesSummary:payload.coverage.externalChanges}
    await this.repository.put(tx,principal.principalId,input.accountId,'transition-reconciliation',receipt.id,receipt)
    if(payload.snapshot)await this.repository.put(tx,principal.principalId,input.accountId,'snapshot-history',
      `${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`,{...structuredClone(ctx),revision:ctx.revision+1})
    return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
      context:ctx,reconciliation:receipt,economicEffect:payload.snapshot?'snapshot_once':'none'})
  }

  private result(principal: PlatformPrincipal, accountId: string, ctx: AccountContext, data: Record<string, unknown>, status = 'succeeded'): PlatformResult {
    return restrictAccountTransitionOutput({
      schemaVersion: 'fams.two-strategy.result.v1', status, inputKind: this.inputKind,
      principalId: principal.principalId, accountId, basketId: ctx.policy?.basketId ?? null,
      strategyKey: ctx.policy?.strategyKey ?? null, releaseId: ctx.policy?.releaseId ?? null,
      policyVersion: ctx.policyVersion, snapshotId: ctx.snapshot?.snapshotId ?? null,
      inputHash: ctx.snapshot ? hash(ctx.snapshot) : null, runId: null, operationId: null,
      dataAsOf: ctx.snapshot?.asOf ?? null, evidenceRefs: [], blockers: [], nextActions: [],
      requiredConfirmation: null, executionBoundary, ...data,
    },principal.accountIds)
  }

  async getContext(principal: PlatformPrincipal, accountId: string) {
    this.authorize(principal, accountId)
    const raw = await this.repository.read(principal.principalId, accountId)
    const {context:ctx,blockers:compatibility}=legacyContext(raw,principal.principalId,accountId)
    const evaluation = evaluatePlanning(ctx, { ...this.sources, currentAccount: raw }, this.clock())
    evaluation.blockers.push(...compatibility)
    const currentReadiness = this.result(principal, accountId, ctx, { blockers: evaluation.blockers,
      currentManualPlanningEligible: evaluation.blockers.length === 0 }, evaluation.blockers.length ? 'insufficient' : 'succeeded')
    return this.result(principal, accountId, ctx, { context: ctx, currentReadiness,
      planningSourceIdentity: evaluation.evidence ? planningIdentity(evaluation.evidence, this.sources) : null,
      projection: ctx.snapshot ? projectAccount(ctx.snapshot, ctx.assignment) : null,
      blockers: ctx.snapshot ? [] : ['NOT_INITIALIZED'] }, ctx.snapshot ? 'succeeded' : 'insufficient')
  }

  async getAccountsV1(principal:PlatformPrincipal){
    if(!principal.scopes.has('platform:read'))fail('MCP_SCOPE_REQUIRED')
    const accounts=(await this.repository.accounts(principal.principalId)).filter(row=>principal.accountIds.has(row.accountId)).map(row=>{
      const ctx=row.context,multiple=listInstances(ctx,principal.principalId,row.accountId).filter(instance=>!instance.retired).length>1
      let compatible:ReturnType<typeof legacyContext>|null=null
      let unavailable:string|null=multiple?'AMBIGUOUS_INSTANCE':null
      if(!multiple)try{compatible=legacyContext(ctx,principal.principalId,row.accountId)}catch(error){
        const code=error instanceof Error?error.message:''
        if(!['INSTANCE_NOT_FOUND','INSTANCE_SCOPE_MISMATCH'].includes(code))throw error
        unavailable=code
      }
      const view=compatible?.context??ctx
      return {accountId:row.accountId,context:{revision:view.revision,snapshotVersion:view.snapshotVersion,sliceVersion:view.sliceVersion,
        policyVersion:unavailable?0:view.policyVersion,snapshot:view.snapshot,policy:unavailable?null:view.policy,assignment:unavailable?null:view.assignment},
        compatibilityBlockers:unavailable?[unavailable]:compatible?.blockers??[],v2Required:Boolean(unavailable)||Boolean(compatible?.blockers.length)}
    })
    return {accounts,allowedAccounts:[...principal.accountIds],principalId:principal.principalId,scopes:[...principal.scopes],inputKind:this.inputKind}
  }

  async getReadiness(principal: PlatformPrincipal, accountId: string) {
    this.authorize(principal, accountId)
    const raw = await this.repository.read(principal.principalId, accountId)
    const {context:ctx,blockers:compatibility}=legacyContext(raw,principal.principalId,accountId)
    const evaluated = evaluatePlanning(ctx, { ...this.sources, currentAccount: raw }, this.clock())
    evaluated.blockers.push(...compatibility)
    const blockers = evaluated.blockers
    return this.result(principal, accountId, ctx, { context: ctx, blockers, currentManualPlanningEligible: blockers.length === 0,
      planningSourceIdentity: evaluated.evidence ? planningIdentity(evaluated.evidence, this.sources) : null,
      nextActions: blockers.map(code => ({ code, action: code === 'ACCOUNT_INPUT_REQUIRED' ? 'import_facts' : code === 'POLICY_NOT_CONFIRMED' ? 'confirm_policy' : 'provide_evidence' })) }, blockers.length ? 'insufficient' : 'succeeded')
  }

  async getRun(principal: PlatformPrincipal, accountId: string, runId: string) {
    this.authorize(principal, accountId); idSchema.parse(runId)
    const ctx = await this.repository.read(principal.principalId, accountId)
    const run = await this.repository.entity<PlatformRun>(principal.principalId, accountId, 'run', runId)
    if (!run) fail('RUN_NOT_FOUND')
    if(run.instanceId)fail('INSTANCE_CONTEXT_REQUIRES_V2')
    const evaluation = evaluatePlanning(ctx, this.sources, this.clock())
    return this.result(principal, accountId, ctx, { run, runId, operationId: run.operationId, blockers: run.blockers,
      stale: run.contextHash !== hash(ctx) || Boolean(run.expiresAt && Date.parse(run.expiresAt) <= this.clock().getTime())
        || Boolean(run.planningIdentity && (!evaluation.evidence || evaluation.blockers.length || run.planningIdentity !== planningIdentity(evaluation.evidence, this.sources))), pollAfterMs: 2000 }, run.status)
  }

  async getHistory(principal: PlatformPrincipal, accountId: string, limit = 20, cursor: string | null = null) {
    this.authorize(principal, accountId)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_PAGE_SIZE')
    const ctx = await this.repository.read(principal.principalId, accountId)
    const all = (await this.repository.entities<PlatformRun>(principal.principalId, accountId, 'run')).filter(run=>!run.instanceId)
    return this.result(principal, accountId, ctx, historyPage(all,hash(['v1',principal.principalId,accountId]),limit,cursor))
  }

  async mutate(principal: PlatformPrincipal, raw: unknown,diagnostic?:((value:ValidatedOperation)=>void)):Promise<PlatformResult> {
    if (raw && typeof raw === 'object' && 'schemaVersion' in raw)
      return this.restrictOutputUsing(principal,await this.mutateV2(principal, raw,diagnostic))
    const input = mutationSchema.parse(raw)
    this.authorize(principal, input.accountId, true)
    if (hash(input.payload) !== input.payloadSha256) fail('PAYLOAD_HASH_MISMATCH')
    notifyValidatedOperation(diagnostic,{action:input.action,payloadSha256:input.payloadSha256})
    if (economic.has(input.action)) {
      if (!input.confirmation?.confirmed) fail('CONFIRMATION_REQUIRED')
      if ([input.expectedSnapshotVersion, input.expectedPolicyVersion, input.expectedSliceVersion].includes(null)) fail('VERSION_REQUIRED')
    }
    await this.retainKnownTransitionSources(principal,input.accountId,input.action)
    const result = await this.repository.command(principal.principalId, input, async (tx, ctx) => {
      if(ctx.transitionManagement&&['startRun','decidePlan','previewAssignment','confirmAssignment','activatePolicy','confirmFacts','confirmExecution'].includes(input.action))
        fail('V2_REQUIRED_TRANSITION_CONTEXT')
      if (ctx.roleAllocationSet && ['startRun','decidePlan','previewAssignment','confirmAssignment','activatePolicy','confirmFacts','confirmExecution'].includes(input.action))
        fail('V2_REQUIRED_ROLE_CONTEXT')
      if (ctx.instances&&legacyContext(ctx,principal.principalId,input.accountId).blockers.length)fail('INSTANCE_CONTEXT_REQUIRES_V2')
      if (input.action.startsWith('preview')) return this.preview(principal, input, tx, ctx)
      if (['confirmFacts', 'activatePolicy', 'confirmAssignment'].includes(input.action)) return this.confirm(principal, input, tx, ctx)
      if (input.action === 'startRun') return this.startRun(principal, input, tx, ctx)
      if (input.action === 'cancelRun') return this.cancelRun(principal, input, tx, ctx)
      if (input.action === 'decidePlan') return this.decidePlan(principal, input, tx, ctx)
      if (input.action === 'confirmExecution') return this.confirmExecution(principal, input, tx, ctx)
      fail('ACTION_NOT_IMPLEMENTED')
    })
    const savedRun = input.action === 'startRun' && typeof result.runId === 'string'
      ? await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', result.runId) : null
    if (input.action === 'startRun' && typeof result.runId === 'string' && savedRun?.status === 'queued' && !this.scheduled.has(result.runId)) {
      const runId = result.runId
      const timer = setTimeout(() => {
        this.scheduled.delete(runId)
        const work = this.executeRun(principal, input.accountId, runId).catch(async () => {
          await this.internalRunChange(principal, input.accountId, runId, 'failed', run => {
            run.status = 'failed'; run.completedAt = this.clock().toISOString(); run.blockers = ['RUN_EXECUTION_FAILED']; run.progress.phase = 'failed'
          })
        }).catch(() => undefined).finally(() => this.inFlight.delete(work))
        this.inFlight.add(work)
      }, 25)
      timer.unref(); this.scheduled.set(runId, timer)
    }
    if (input.action === 'cancelRun') {
      const { runId } = runRefSchema.parse(input.payload)
      const timer = this.scheduled.get(runId)
      if (timer) { clearTimeout(timer); this.scheduled.delete(runId) }
    }
    return this.restrictOutputUsing(principal,savedRun ? { ...result, status: savedRun.status === 'queued' ? 'running' : savedRun.status, run: savedRun } : result)
  }

  private async preview(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext) {
    let payload: unknown
    switch (input.action) {
      case 'previewFacts': {
        const snapshot = snapshotSchema.parse(input.payload)
        if (snapshot.accountId !== input.accountId || snapshot.principalId !== principal.principalId) fail('ACCOUNT_MISMATCH')
        projectAccount(snapshot, null)
        if (Date.parse(snapshot.asOf) > this.clock().getTime()) fail('FUTURE_ACCOUNT_FACT')
      if(ctx.instances)validateHoldingContinuity(ctx.snapshot,snapshot)
        payload = { ...snapshot, confirmedInputReceiptRef: null }
        await this.knownTransitionTransfersUsing(principal,input.accountId,tx,ctx,snapshot)
        break
      }
      case 'previewAssignment': {
        if (!ctx.snapshot) fail('ACCOUNT_INPUT_REQUIRED')
        const assignment = assignmentSchema.parse(input.payload)
        projectAccount(ctx.snapshot, assignment)
        payload = assignment
        break
      }
      case 'previewPolicy': {
        const policy = policySchema.parse(input.payload)
        if (policy.accountId !== input.accountId) fail('ACCOUNT_MISMATCH')
        if(ctx.instances&&(policy.basketId!==ctx.policy?.basketId||policy.strategyKey!==ctx.policy?.strategyKey))fail('INSTANCE_SCOPE_MISMATCH')
        if (policy.policyVersion !== ctx.policyVersion + 1) fail('VERSION_CONFLICT')
        const { policyHash, activatedAt: _activatedAt, humanReceiptRef: _receipt, ...core } = policy
        if (policyHash !== hash(core)) fail('POLICY_HASH_MISMATCH')
        payload = { ...policy, activatedAt: null, humanReceiptRef: null }
        break
      }
      case 'previewExecution': {
        payload = executionSchema.parse(input.payload)
        await this.assertTransitionExecutionDirectionsUsing(principal,input.accountId,payload as ExecutionFact,tx)
        break
      }
      default: fail('ACTION_NOT_IMPLEMENTED')
    }
    const draft: Draft = { id: randomUUID(), kind: input.action, payload, payloadHash: hash(payload), contextHash: hash(ctx) }
    await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draft.id, draft)
    return this.result(principal, input.accountId, ctx, { draft, requiredConfirmation: { draftId: draft.id, payloadHash: draft.payloadHash } }, 'confirmation_required')
  }

  private async applyAccountSnapshotUsing(principal: PlatformPrincipal, input: Pick<Mutation, 'accountId' | 'idempotencyKey'>,
    tx: SqlClient, ctx: AccountContext, snapshot: Snapshot, allowReconciledFacts: boolean, observation: boolean,transitionAuthorized=false) {
    const settlementBefore=!transitionAuthorized?structuredClone(ctx):null
    if (snapshot.principalId !== principal.principalId || snapshot.accountId !== input.accountId) fail('ACCOUNT_MISMATCH')
    if(ctx.snapshot&&ctx.snapshot.currency!==snapshot.currency)fail('ACCOUNT_CURRENCY_MISMATCH')
    const snapshotConfirmedAt=this.clock().toISOString()
    if (compareTransitionCashInstants(snapshot.asOf,snapshotConfirmedAt)>0
      ||compareTransitionCashInstants(snapshot.cash.asOf,snapshotConfirmedAt)>0
      ||compareTransitionCashInstants(snapshot.recordedAt,snapshotConfirmedAt)>0)fail('FUTURE_ACCOUNT_FACT')
    if(!transitionAuthorized)await this.assertTransitionSnapshotUsing(principal,input.accountId,tx,ctx,snapshot)
    validateHoldingContinuity(ctx.snapshot, snapshot)
    const factSources = { ...this.sources, ...this.factSources({ ...ctx, snapshot }) }
    if (observation) validateObservationSnapshot(snapshot, factSources, this.clock())
    else validateSnapshotMetadata(snapshot, factSources, this.clock())
    const previous = ctx.snapshot
    const reservations = await this.repository.entities<Reservation>(principal.principalId, input.accountId, 'reservation', tx)
    if (!allowReconciledFacts && reservations.some(row => row.status !== 'released' && row.status !== 'settled')) fail('UNRECONCILED_RESERVATION')
    const materialHash = snapshotMaterial(snapshot)
    const priorSource = await this.repository.entity<{ materialHash: string }>(principal.principalId, input.accountId, 'source-snapshot', snapshot.sourceSetSha256, tx)
    if (priorSource && priorSource.materialHash !== materialHash) fail('SOURCE_IDENTITY_CONFLICT')
    if (previous?.sourceSetSha256 === snapshot.sourceSetSha256) {
      if (snapshotMaterial(previous) !== materialHash) fail('SOURCE_IDENTITY_CONFLICT')
      return { reused: true }
    }
    if (priorSource) fail('STALE_SOURCE_REPLAY')
    if (previous && compareTransitionCashInstants(snapshot.asOf,previous.asOf)<0) fail('STALE_ACCOUNT_SNAPSHOT')
    if (observation) await this.assertSnapshotWatermark(principal, input.accountId, ctx, snapshot, tx)
    const holdings = snapshot.holdings.map(holding => {
      const old = previous?.holdings.find(row => row.holdingId === holding.holdingId)
      if (holding.version !== (old?.version ?? 1)) fail('VERSION_CONFLICT')
      return { ...holding, version: old ? old.version + 1 : 1 }
    })
    ctx.snapshot = { ...snapshot, holdings, confirmedInputReceiptRef: `local-confirmation:${input.idempotencyKey}` } as Snapshot
    ctx.snapshotVersion++
    const priorCoverage=ctx.transitionFactCoverage
    if(!transitionAuthorized&&previous&&priorCoverage?.snapshotId===previous.snapshotId
      &&priorCoverage.sourceSetSha256===previous.sourceSetSha256){
      ctx.transitionFactCoverage={...priorCoverage,snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
        rows:priorCoverage.rows.filter(row=>row.kind==='open_order'||row.kind==='uncovered').map(row=>({...row,snapshotId:snapshot.snapshotId})),
        inheritedFrom:{snapshotId:previous.snapshotId,sourceSetSha256:previous.sourceSetSha256,coverageSha256:hash(priorCoverage)}}
    }
    if(settlementBefore)await this.retainTransitionSettlementsUsing(principal,input.accountId,tx,settlementBefore,ctx,null)
    if (ctx.candidates && previous) {
      for (const candidate of Object.values(ctx.candidates)) {
        const current = ctx.snapshot.holdings.find(row => row.holdingId === candidate.holdingId)
        const old = previous.holdings.find(row => row.holdingId === candidate.holdingId)
        if (current && old && current.assetId === old.assetId && current.market === old.market && current.currency === old.currency)
          candidate.expectedHoldingVersion = current.version
        else { candidate.securityIdentityStatus = 'unverified'; candidate.candidateState = 'pending_validation' }
      }
      ctx.candidateVersion = (ctx.candidateVersion ?? 0) + 1
    }
    ctx.assignment = null
    ctx.sliceVersion++
    await this.repository.put(tx, principal.principalId, input.accountId, 'source-snapshot', snapshot.sourceSetSha256, { materialHash })
    return { reused: false }
  }

  private async confirm(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext, allowReconciledFacts = false, deferHistory = false) {
    const { draftId } = referenceSchema.parse(input.payload)
    const draft = await this.repository.entity<Draft>(principal.principalId, input.accountId, 'draft', draftId, tx)
    if (!draft) fail('DRAFT_NOT_FOUND')
    if (draft.contextHash !== hash(ctx)) fail('VERSION_CONFLICT')
    const expectedKind = ({ confirmFacts: 'previewFacts', activatePolicy: 'previewPolicy', confirmAssignment: 'previewAssignment' } as Record<string, string>)[input.action]
    if (draft.kind !== expectedKind || hash(draft.payload) !== draft.payloadHash) fail('DRAFT_MISMATCH')
    if (input.action === 'activatePolicy' || input.action === 'confirmAssignment') {
      const reservations = await this.repository.entities<Reservation>(principal.principalId, input.accountId, 'reservation', tx)
      if (!allowReconciledFacts && reservations.some(row => row.status !== 'released' && row.status !== 'settled')) fail('UNRECONCILED_RESERVATION')
    }
    if (input.action === 'confirmFacts') {
      const snapshot = snapshotSchema.parse(draft.payload)
      const confirmed = await this.applyAccountSnapshotUsing(principal, input, tx, ctx, snapshot, allowReconciledFacts, deferHistory)
      if (confirmed.reused) return this.result(principal, input.accountId, ctx, { context: ctx, reused: true })
    } else if (input.action === 'confirmAssignment') {
      if (!ctx.snapshot) fail('ACCOUNT_INPUT_REQUIRED')
      ctx.assignment = assignmentSchema.parse(draft.payload)
      projectAccount(ctx.snapshot, ctx.assignment)
      for (const slice of ctx.assignment.allocations) {
        const holding = ctx.snapshot.holdings.find(row => row.holdingId === slice.holdingId)!
        const instrument = this.factSources(ctx).instruments.get(holding.assetId)
        if (!instrument) fail('INSTRUMENT_METADATA_REQUIRED')
        units(slice.allocatedQuantity, instrument.quantityScale)
      }
      ctx.sliceVersion++
    } else {
      const policy = policySchema.parse(draft.payload)
      if(ctx.instances&&(policy.basketId!==ctx.policy?.basketId||policy.strategyKey!==ctx.policy?.strategyKey))fail('INSTANCE_SCOPE_MISMATCH')
      if (!policy.activeStageId) fail('POLICY_STAGE_REQUIRED')
      ctx.policy = { ...policy, activatedAt: this.clock().toISOString(), humanReceiptRef: `local-confirmation:${input.idempotencyKey}` } as Policy
      ctx.policyVersion++
      if(ctx.instances){
        const instance=selectInstance(ctx,principal.principalId,input.accountId)
        instance.policy=ctx.policy;instance.policyVersion=ctx.policyVersion
      }
    }
    if(!deferHistory)await this.repository.put(tx, principal.principalId, input.accountId, 'snapshot-history', `${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`, { ...structuredClone(ctx), revision: ctx.revision + 1 })
    return this.result(principal, input.accountId, ctx, { context: ctx })
  }

  private transitionFundingSourceIdentity(principal:PlatformPrincipal,accountId:string,instanceId:string,policy:Policy,
    snapshotHash:string|null|undefined,sliceHash:string|null|undefined){
    const related=[...(this.sources.verifiedPlanning?.values()??[])].filter(row=>row.scope.principalId===principal.principalId
      &&row.scope.accountId===accountId&&row.scope.instanceId===instanceId&&row.scope.releaseId===policy.releaseId)
    const exact=related.filter(row=>row.scope.policyHash===policy.policyHash&&row.scope.ruleSha256===policy.constraints.ruleSha256
      &&row.scope.snapshotHash===snapshotHash&&row.scope.assignmentHash===sliceHash)
    const artifact=exact.length===1?exact[0].releaseArtifactSha256:undefined
    const producer=exact.length===1?exact[0].engineProducerRef:undefined
    if(artifact&&producer)return {releaseArtifactSha256:artifact,
      sourceFamilyId:hash([policy.strategyKey,policy.releaseId,artifact,producer,policy.constraints.ruleSha256])}
    if(related.length||this.inputKind!=='synthetic_control'||this.sources.normalMode)return null
    const syntheticArtifact=hash(['synthetic-release-artifact',policy.releaseId])
    return {releaseArtifactSha256:syntheticArtifact,
      sourceFamilyId:hash([policy.strategyKey,policy.releaseId,syntheticArtifact,'synthetic-control-producer',policy.constraints.ruleSha256])}
  }

  private transitionFundingLookthrough(ctx:AccountContext,projection:ReturnType<typeof projectTransitionBatchFunding>,at:string){
    const valuation=ctx.valuation,settledAt=projection.settledAt
    if(!settledAt||!valuation||valuation.snapshotId!==ctx.snapshot?.snapshotId
      ||compareTransitionCashInstants(valuation.asOf,settledAt)<=0||compareTransitionCashInstants(valuation.asOf,at)>0
      ||(ctx.snapshot?.holdings??[]).filter(holding=>units(holding.quantity)>0n).some(holding=>{
        const row=valuation.rows.find(item=>item.holdingId===holding.holdingId&&item.assetId===holding.assetId
          &&item.expectedHoldingVersion===holding.version&&item.market===holding.market&&item.currency===holding.currency)
        return !row||compareTransitionCashInstants(row.observedAt,settledAt)<=0||compareTransitionCashInstants(row.publishedAt,settledAt)<=0
          ||compareTransitionCashInstants(row.observedAt,at)>0||compareTransitionCashInstants(row.publishedAt,at)>0
      }))fail('TRANSITION_LOOKTHROUGH_REQUIRED')
    return hash({valuation,snapshotId:ctx.snapshot?.snapshotId,snapshotHash:hash(ctx.snapshot),
      cashMaterial:transitionCashMaterialHash(ctx),settlementParts:projection.settlementPartKeys})
  }

  private ppFundingMetadataForRun(principal:PlatformPrincipal,accountId:string,run:PlatformRun,evidence:PlanningEvidence){
    const pp=(evidence as PlanningEvidence&{verifiedPpStage?:VerifiedPpStage}).verifiedPpStage
    const candidates=[...(this.sources.verifiedPlanning?.values()??[])].filter(row=>row.scope.principalId===principal.principalId
      &&row.scope.accountId===accountId&&row.scope.instanceId===run.instanceId&&row.scope.releaseId===run.boundPolicy?.releaseId
      &&row.scope.policyHash===run.boundPolicy?.policyHash&&row.scope.snapshotHash===run.sourceSnapshotHash
      &&row.scope.assignmentHash===run.sourceSliceHash)
    const verified=candidates.length===1?candidates[0]:null
    if(!pp||!verified?.pp||!verified.ppFunding||hash(pp)!==hash(verified.pp)
      ||verified.ppFunding.scopeSha256!==hash(verified.scope)||verified.ppFunding.stageInputSha256!==pp.stageInputSha256)
      fail('TRANSITION_PP_FUNDING_METADATA_REQUIRED')
    return {metadata:verified.ppFunding,pp}
  }

  private assertTransitionFundingGroup(dependencies:ReadonlyMap<string,FundingDependency>){
    for(const row of dependencies.values())if(!['batch','independent'].includes(row.reference.kind)
      ||(row.reference.kind==='batch'&&!row.budgetInput)
      ||(row.reference.kind==='independent'&&(row.budgetInput!==null||!row.independentBudget)))
      fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const independent=[...dependencies].filter(([,row])=>row.reference.kind==='independent')
    for(const [,dependency]of independent){
      const budget=dependency.independentBudget
      if(!budget)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
      const peers=independent.filter(([,row])=>row.independentBudget?.resourceKey===budget.resourceKey)
      const required=peers.reduce((sum,[,row])=>sum+units(row.independentBudget!.requiredAmount,2),0n)
      if(required>units(budget.availableAmount,2))fail('TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED')
      dependency.reference={...dependency.reference,pinDigest:hash({individualPin:dependency.reference.pinDigest,
        group:peers.map(([id,row])=>({id,requiredAmount:row.independentBudget!.requiredAmount})).sort((a,b)=>a.id.localeCompare(b.id))})}
    }
    const ordered=[...dependencies].filter((entry):entry is [string,FundingDependency&{budgetInput:NonNullable<FundingDependency['budgetInput']>}]=>
      entry[1].reference.kind==='batch'&&entry[1].budgetInput!==null).sort(([a],[b])=>a<b?-1:a>b?1:0)
    for(const [position,[runId,dependency]]of ordered.entries()){
      const uses=[...dependency.budgetInput.uses],allocatedUses=[...dependency.budgetInput.uses]
      for(const [otherPosition,[otherId,other]]of ordered.entries())if(otherId!==runId
        &&(transitionFundingRulesOverlap(fundingBudgetRules(other.budgetInput),fundingBudgetRules(dependency.budgetInput))
          ||hash(other.reference.batchRef)===hash(dependency.reference.batchRef)))
        for(const [index,row]of other.budgetInput.requests.entries()){
          const use:TransitionFundingUse={key:hash(['coordinated-request',otherId,index]),
          batchKey:hash(other.reference.batchRef),instrumentId:row.instrumentId,amount:row.amount,
          occurredAt:dependency.budgetInput.now,kind:'commitment',candidate:true,ruleIds:other.budgetInput.rules.map(rule=>rule.ruleId),
          ruleResourceKeys:transitionFundingRuleKeys(other.budgetInput.rules),
          localRuleIds:(other.budgetInput.additionalRuleScopes??[]).flatMap(scope=>scope.rules.map(rule=>rule.ruleId)),
          localRuleResourceKeys:transitionFundingRuleKeys((other.budgetInput.additionalRuleScopes??[]).flatMap(scope=>scope.rules)),
          ...(other.budgetInput.capacityKey?{capacityKey:other.budgetInput.capacityKey}:{}),accountId:other.budgetInput.context.snapshot?.accountId}
          uses.push(use)
          if(otherPosition<position)allocatedUses.push(use)
        }
      const combined=projectFundingBudget(withFundingUses(dependency.budgetInput,uses))
      if(combined.blockers.length)fail(combined.blockers[0])
      const allocation=projectFundingBudget(withFundingUses(dependency.budgetInput,allocatedUses))
      if(allocation.blockers.length)fail(allocation.blockers[0])
      if(dependency.reference.legAllocations?.length)dependency.reference={...dependency.reference,
        sourcePartAllocations:allocateSourceFundingParts([...allocation.settlementAllocations].sort((a,b)=>
          compareTransitionCashInstants(a.availableAt,b.availableAt)||a.partKey.localeCompare(b.partKey)
          ||(units(a.fromNet,2)<units(b.fromNet,2)?-1:1)),dependency.reference.legAllocations)}
      if(dependency.ppBridgeInput)dependency.reference={...dependency.reference,
        ppFundingBridges:validateTransitionPpAllocation(dependency.ppBridgeInput,allocation),runFundingPartAllocations:allocation.settlementAllocations}
      if(allocatedUses.length===dependency.budgetInput.uses.length)continue
      const lookthroughSha256=this.transitionFundingLookthrough(dependency.budgetInput.context,allocation,dependency.budgetInput.now)
      dependency.reference={...dependency.reference,lookthroughSha256,pinDigest:hash({individualPin:dependency.reference.pinDigest,
        preceding:allocatedUses.filter(use=>!dependency.budgetInput.uses.includes(use)).map(({occurredAt:_at,...use})=>use),
        settlementParts:allocation.settlementPartKeys,ppFundingBridges:dependency.reference.ppFundingBridges??null,lookthroughSha256}),
        runFundingPartAllocations:allocation.settlementAllocations}
    }
  }

  private async provenPreBindingIndependentHistoryUsing(principal:PlatformPrincipal,accountId:string,reservation:Reservation,
    original:PlatformRun|undefined,binding:TransitionFundingBinding,root:TransitionFundingBatch,executions:ExecutionFact[],tx:SqlClient){
    if(reservation.status!=='settled'||units(reservation.remainingCash,2)!==0n||!original||original.fundingProvenance||original.transitionDependencyRef
      ||!['accepted','modified'].includes(original.decisionStatus??'')||original.instanceId!==reservation.instanceId)return false
    for(const leg of reservation.legs.filter(leg=>leg.direction==='buy')){
      const fills=executions.filter(fact=>fact.reservationId===reservation.id&&fact.legId===leg.id&&fact.eventType==='fill')
      if(fills.some(fact=>fact.direction!=='buy'||fact.quantity===null||fact.grossAmount===null||fact.feeAmount===null)
        ||fills.reduce((sum,fact)=>sum+units(fact.quantity!),0n)!==units(reservation.filledQuantities[leg.id]??'0')
        ||units(reservation.filledQuantities[leg.id]??'0')!==units(reservation.settledQuantities[leg.id]??'0')
        ||units(reservation.remainingCashByLeg[leg.id]??'0',2)!==0n)return false
      for(const fill of fills){
        const fillId=hash([fill.brokerExecutionId,'fill'])
        if(!reservation.appliedFillIds.includes(fillId))return false
        const marker=await this.repository.entity<{settlementId:string}>(principal.principalId,accountId,'settled-fill',fillId,tx)
        const settlement=executions.find(fact=>fact.eventType==='settled'&&fact.brokerExecutionId===marker?.settlementId
          &&fact.relatedFillId===fill.brokerExecutionId&&fact.reservationId===reservation.id&&fact.legId===leg.id)
        if(!settlement||settlement.direction!==fill.direction||settlement.instrumentId!==fill.instrumentId
          ||settlement.quantity!==fill.quantity||settlement.grossAmount!==fill.grossAmount||settlement.feeAmount!==fill.feeAmount
          ||compareTransitionCashInstants(fill.occurredAt,settlement.occurredAt)>0)return false
      }
    }
    const plans=await tx.$queryRawUnsafe<Array<{dataJson:string}>>(
      "SELECT p.dataJson FROM PlatformAccountEntity p JOIN PlatformAccountEntity b ON b.principalId=p.principalId AND b.accountId=p.accountId AND b.kind='transition-funding-binding' AND b.entityId=? JOIN PlatformAccountEntity r ON r.principalId=p.principalId AND r.accountId=p.accountId AND r.kind='transition-funding-batch' AND r.entityId=? WHERE p.principalId=? AND p.accountId=? AND p.kind='plan' AND p.entityId=? AND p.rowid<b.rowid AND p.rowid<r.rowid",
      binding.id,root.id,principal.principalId,accountId,reservation.parentPlanId??reservation.runId)
    if(plans.length!==1)return false
    const rawPlan=JSON.parse(plans[0].dataJson)
    if(reservation.parentPlanId){
      const parent=rawPlan as CoordinatedParent&{transitionDependencyRefs?:Record<string,unknown>}
      const immutable=await this.repository.entity<CoordinatedParent>(principal.principalId,accountId,'coordinated-plan',reservation.parentPlanId,tx)
      if(!immutable||hash(immutable)!==hash(parent)||parent.id!==reservation.parentPlanId||parent.principalId!==principal.principalId
        ||parent.accountId!==accountId||!['accepted','modified'].includes(parent.decision)
        ||parent.transitionDependencyRefs?.[original.id]||parent.childReservationIds.filter(id=>id===reservation.id).length!==1
        ||parent.request.runRefs.filter(ref=>ref.runId===original.id&&ref.instanceId===reservation.instanceId).length!==1)return false
      for(const leg of reservation.legs){
        const source=reservation.legSources?.find(row=>row.legId===leg.id)
        if(!source)return false
        const matches=parent.coordination.legs.filter(row=>row.sourceKind==='core'&&row.instanceId===reservation.instanceId
          &&row.sourceLegId===source.sourceLegId&&row.sourceRef===source.sourceRef&&row.sourceSha256===source.sourceSha256
          &&row.roleId===source.roleId&&hash(row.leg)===hash(leg))
        if(matches.length!==1||!original.advice?.legs.some(row=>row.id===matches[0].sourceLegId))return false
      }
      const receipts=await tx.$queryRawUnsafe<Array<{resultJson:string}>>(
        'SELECT resultJson FROM PlatformAccountCommand WHERE principalId=? AND accountId=?',principal.principalId,accountId)
      return receipts.some(receipt=>{
        const value=JSON.parse(receipt.resultJson) as {principalId:string;accountId:string;parentPlan?:CoordinatedParent;
          reservations?:Array<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>;inputHash?:string;snapshotId?:string}
        const child=value.reservations?.find(row=>row.id===reservation.id)
        return value.principalId===principal.principalId&&value.accountId===accountId&&value.parentPlan
          &&hash(value.parentPlan)===hash(parent)&&value.inputHash===original.sourceSnapshotHash&&value.snapshotId===original.sourceSnapshotId
          &&child?.runId===original.id&&child.instanceId===reservation.instanceId&&child.parentPlanId===parent.id
          &&hash(child.legs)===hash(reservation.legs)&&hash(child.legSources)===hash(reservation.legSources)
          &&hash(child.boundPolicy)===hash(reservation.boundPolicy)&&!child.transitionDependencyRef
      })
    }
    const plan=rawPlan as {principalId:string;accountId:string;decision:string;legs:AdviceLeg[];transitionDependencyRef?:unknown}
    if(plan.principalId!==principal.principalId||plan.accountId!==accountId||plan.transitionDependencyRef
      ||!['accepted','modified'].includes(plan.decision)||hash(plan.legs)!==hash(reservation.legs))return false
    const receipts=await tx.$queryRawUnsafe<Array<{resultJson:string}>>(
      'SELECT resultJson FROM PlatformAccountCommand WHERE principalId=? AND accountId=?',principal.principalId,accountId)
    return receipts.some(receipt=>{
      const value=JSON.parse(receipt.resultJson) as {principalId:string;accountId:string;plan?:unknown;context?:AccountContext;inputHash?:string;snapshotId?:string}
      const context=value.context
      return value.principalId===principal.principalId&&value.accountId===accountId&&value.plan!==undefined&&hash(value.plan)===hash(plan)
        &&value.inputHash===original.sourceSnapshotHash&&value.snapshotId===original.sourceSnapshotId
        &&(!context||context.snapshot?.principalId===principal.principalId&&context.snapshot.accountId===accountId
          &&!context.transitionManagement?.activeFundingBindingIds?.includes(binding.id))
    })
  }

  private async resolveIndependentFundingUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    instanceId:string,policy:Policy,snapshotHash:string|null|undefined,sliceHash:string|null|undefined,tx:SqlClient,
    selection?:{independentPurposeId:string;releaseId:string}){
    const all=await this.independentFundingReleasesUsing(principal,accountId,tx)
    const ids=ctx.transitionManagement?.activeIndependentFundingRefs??[]
    if(ids.some(id=>all.filter(row=>row.id===id).length!==1))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const candidates=all.filter(row=>ids.includes(row.id)&&row.instanceId===instanceId
      &&(!selection||(row.id===selection.releaseId&&row.independentPurposeId===selection.independentPurposeId)))
    if(!candidates.length&&!selection)return null
    if(candidates.length!==1)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const release=candidates[0],binding=await this.repository.entity<TransitionFundingBinding>(principal.principalId,accountId,
      'transition-funding-binding',release.bindingId,tx)
    const source=this.transitionFundingSourceIdentity(principal,accountId,instanceId,policy,snapshotHash,sliceHash)
    if(!binding||hash(binding)!==release.bindingSha256||binding.instanceId!==instanceId||binding.strategyReleaseId!==policy.releaseId
      ||!source||source.sourceFamilyId!==binding.sourceFamilyId||source.releaseArtifactSha256!==binding.releaseArtifactSha256
      ||release.familyKey!==binding.familyKey)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const current=ctx.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,
      'transition-policy',ctx.transitionManagement.activePolicyId,tx):null
    if(!current||Date.parse(current.policy.effectiveFrom)>this.clock().getTime()||Date.parse(current.policy.validUntil)<=this.clock().getTime())
      fail('TRANSITION_POLICY_EXPIRED')
    const proof=await this.independentFundingClaimUsing(principal,accountId,ctx,binding,release.independentPurposeId,tx,undefined,release.resourceKey)
    return {release,binding,current,proof}
  }

  private async loadIndependentRunDependencyUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    run:PlatformRun,legs:readonly AdviceLeg[],evidence:PlanningEvidence,tx:SqlClient,reservationProjection:Reservation[]|undefined,at:string):Promise<FundingDependency>{
    const provenance=run.independentFundingProvenance
    if(!provenance||!run.instanceId||!run.boundPolicy)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const resolved=await this.resolveIndependentFundingUsing(principal,accountId,ctx,run.instanceId,run.boundPolicy,
      run.sourceSnapshotHash,run.sourceSliceHash,tx,provenance)
    if(!resolved||resolved.release.bindingId!==provenance.bindingId||resolved.release.resourceKey!==provenance.resourceKey
      ||resolved.release.familyKey!==provenance.familyKey)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const {release,binding,current,proof}=resolved,claim=proof.claim
    if(run.strategyKey==='permanent_portfolio'){
      const {metadata,pp}=this.ppFundingMetadataForRun(principal,accountId,run,evidence),cash=metadata.independentCash
      if(!cash||cash.sourceRef!==claim.economicOrigin.sourceRef||cash.sourceRef!==ctx.snapshot?.cash.sourceRef
        ||units(claim.currentBalance,2)>units(cash.amount,2)
        ||legs.filter(row=>row.direction==='buy').some(leg=>pp.purchases.find(row=>row.legId===leg.id)?.fundingKey!==hash(['pp-free-cash',cash.cashRef])))
        fail('TRANSITION_PP_INDEPENDENT_SOURCE_MISMATCH')
    }
    const reservations=(reservationProjection??await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)) as
      Array<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>
    const facts=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    let spent=0n,uncovered=0n,commitments=0n
    const seen=new Set<string>()
    for(const reservation of reservations){
      const dependency=reservation.transitionDependencyRef
      if(dependency?.kind!=='independent'||dependency.independentFunding?.resourceKey!==release.resourceKey)continue
      for(const leg of reservation.legs.filter(row=>row.direction==='buy')){
        const fills=facts.filter(row=>row.reservationId===reservation.id&&row.legId===leg.id&&row.eventType==='fill')
        if(fills.some(row=>row.direction!=='buy'||row.quantity===null||row.grossAmount===null||row.feeAmount===null
          ||compareTransitionCashInstants(row.occurredAt,claim.economicOrigin.firstAvailableAt)<0||compareTransitionCashInstants(row.occurredAt,at)>0)
          ||fills.reduce((sum,row)=>sum+units(row.quantity!),0n)!==units(reservation.filledQuantities[leg.id]??'0'))
          fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
        for(const fill of fills){
          const id=hash([fill.brokerExecutionId,'fill'])
          if(seen.has(id))fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
          seen.add(id)
          const amount=units(fill.grossAmount!,2)+units(fill.feeAmount!,2)
          if(amount<0n)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
          spent+=amount
          if(!claim.coveredExecutionIds.includes(id))uncovered+=amount
        }
        const remaining=reservation.remainingCashByLeg[leg.id]
        if(remaining===undefined||units(remaining,2)<0n)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
        if(['released','settled'].includes(reservation.status)){
          if(units(remaining,2)!==0n)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
        }else commitments+=units(remaining,2)
      }
    }
    const external=await this.confirmedExternalSpendsUsing(principal,accountId,tx)
    const payments=await this.confirmedPaymentInclusionsUsing(principal,accountId,tx)
    for(const fact of facts.filter(row=>row.reservationId===null&&row.eventType==='fill'&&row.direction==='buy')){
      const id=hash([fact.brokerExecutionId,'fill']),record=external.find(row=>row.factId===id)
      if(!record&&this.paymentBeforePool(fact,payments,claim.economicOrigin.firstAvailableAt,current.policy.rules,at))continue
      if(!record||storedExecutionHash(fact)!==record.claim.fact.storedFactSha256)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
      if(record.claim.currency!==claim.currency)continue
      if(record.independentResourceKey!==release.resourceKey){
        if(record.claim.attribution.kind==='batch'&&claim.excludedBatchRefs.some(batch=>hash(batch)===hash(record.claim.attribution.kind==='batch'
          ?record.claim.attribution.batchRef:null)))continue
        if(record.independentResourceKey&&claim.disjointOriginKeys.includes(record.independentResourceKey))continue
        fail('TRANSITION_INDEPENDENT_DISJOINT_PROOF_REQUIRED')
      }
      if(record.claim.attribution.kind!=='independent'||hash(record.claim.attribution.originClaim.economicOrigin)!==hash(claim.economicOrigin)
        ||seen.has(id))fail('TRANSITION_INDEPENDENT_ANCHOR_CHANGED')
      seen.add(id);const amount=units(record.claim.fact.paidAmount,2);spent+=amount
      if(!claim.coveredExecutionIds.includes(id))uncovered+=amount
    }
    if(claim.coveredExecutionIds.some(id=>!seen.has(id)))fail('TRANSITION_INDEPENDENT_COVERAGE_INVALID')
    await this.assertExternalCoverageHistoryUsing(principal,accountId,tx,facts,external,'TRANSITION_INDEPENDENT_HISTORY_REQUIRED',
      {payments,formedAt:claim.economicOrigin.firstAvailableAt,rules:current.policy.rules,at})
    const cash=await this.transitionCashUsing(principal,accountId,ctx,reservations,tx)
    if(cash.usableForTransition===null||cash.transitionBlockers.length)fail(cash.transitionBlockers[0]??'INSUFFICIENT_UNRESERVED_CASH')
    const requested=legs.filter(row=>row.direction==='buy').reduce((sum,row)=>sum+units(row.amount,2)+units(row.fee,2),0n)
    const projection=projectIndependentFundingCapacity({initialCapacity:release.anchorCapacity,
      currentBalance:claim.currentBalance,spent:decimal(spent,2),uncoveredSpent:decimal(uncovered,2),commitments:decimal(commitments,2),
      sharedAvailable:cash.usableForTransition,requested:decimal(requested,2)})
    if(projection.blockers.length)fail(projection.blockers[0])
    const independentFunding={...provenance,sourceRef:proof.ref,sourceSha256:hash(claim),
      initialCapacity:release.anchorCapacity,firstAvailableAt:release.claim.economicOrigin.firstAvailableAt}
    return {budgetInput:null,independentBudget:{resourceKey:release.resourceKey,...projection},reference:{
      schemaVersion:'fams.transition-dependency.v1',kind:'independent',batchRef:binding.batchRef,bindingId:binding.id,
      familyKey:binding.familyKey,rootPolicyId:release.policyId,policyId:current.id,policyVersion:current.version,
      rulesDigest:hash({resourceKey:release.resourceKey,initialCapacity:independentFunding.initialCapacity,
        firstAvailableAt:independentFunding.firstAvailableAt}),independentFunding,
      pinDigest:hash({independentFunding,claim,currentPolicyHash:current.payloadSha256,snapshot:hash(ctx.snapshot),
        spent:decimal(spent,2),uncovered:decimal(uncovered,2),commitments:decimal(commitments,2),legs}),
      legAllocations:legs.filter(row=>row.direction==='buy').map(row=>({legId:row.id,instrumentId:row.instrumentId,
        amount:decimal(units(row.amount,2)+units(row.fee,2),2)})),
    }}
  }

  private async transferredSourceFundingUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    batchRef:FundingBatchRef,tx:SqlClient){
    const state=await this.transitionTransferState(principal,tx)
    const bridges=state.links.filter(link=>link.sourceAccountId===accountId&&link.fundingBridge
      &&hash(link.fundingBridge.claim.batchRef)===hash(batchRef))
    const historicalSettlementParts=new Map<string,ConfirmedFundingSettlementPart>()
    if(!bridges.length)return {historicalSettlementParts,withdrawals:[]}
    const cuts=[ctx,...await this.repository.entities<AccountContext>(principal.principalId,accountId,'snapshot-history',tx)]
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    for(const link of bridges){
      const bridge=link.fundingBridge!,claim=bridge.claim,debit=state.parts.find(row=>row.id===link.debitPartKey)
      if(claim.principalId!==principal.principalId||claim.sourceAccountId!==accountId||claim.targetAccountId!==link.targetAccountId
        ||bridge.sourceSha256!==hash(claim)||claim.debitPartKey!==link.debitPartKey||claim.creditPartKey!==link.creditPartKey
        ||!debit||hash(debit.part)!==claim.debitPartSha256||compareTransitionCashInstants(link.confirmedAt,this.clock().toISOString())>0
        ||bridge.ownerKey!==hash([principal.principalId,accountId,link.targetAccountId,bridge.debitLineageKey,bridge.creditLineageKey]))
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const cut=cuts.find(row=>row.snapshot&&hash(transferFundingSnapshotPin(row))===hash(claim.sourceSnapshotPin))
      if(!cut)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const confirmed=confirmedTransitionBatchSettlements({batchRef,context:cut,obligations,now:link.confirmedAt})
      if(confirmed.blockers.size)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      for(const fragment of bridge.fragments){
        const part=confirmed.parts.get(fragment.sourcePartKey),row=claim.parts.find(row=>row.settlementPartKey===fragment.sourcePartKey
          &&units(row.fromNet,2)===units(fragment.fromNet,2)&&units(row.toNet,2)===units(fragment.toNet,2))
        if(!part||!row||part.sourceObligationId!==row.obligationId||part.releaseLegId!==row.releaseLegId
          ||part.settlementEvidenceSha256!==row.settlementEvidenceSha256||part.settlementPartSha256!==row.settlementPartSha256
          ||fragment.sourceResourceKey!==hash([principal.principalId,accountId,fragment.sourcePartKey])
          ||fragment.key!==hash([principal.principalId,link.targetAccountId,bridge.debitLineageKey,bridge.creditLineageKey,
            fragment.sourceResourceKey,fragment.fromNet,fragment.toNet])
          ||units(fragment.fromNet,2)<0n||units(fragment.toNet,2)>part.net||fragment.sourceAvailableAt!==part.at
          ||units(fragment.sourceGross,2)!==units(row.debitNet,2)+units(row.debitFee,2)
          ||units(fragment.targetNet,2)!==units(row.creditNet,2))fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      }
      for(const [key,part]of confirmed.parts){
        const prior=historicalSettlementParts.get(key)
        if(prior&&(prior.net!==part.net||prior.settlementEvidenceSha256!==part.settlementEvidenceSha256
          ||prior.settlementPartSha256!==part.settlementPartSha256))fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
        historicalSettlementParts.set(key,prior&&compareTransitionCashInstants(prior.at,part.at)<0?prior:part)
      }
    }
    // Accepted debit history remains spent even when its source declaration later expires.
    const consumed=validateTransferFundingFragments(bridges.map(row=>row.fundingBridge!))
    return {historicalSettlementParts,withdrawals:consumed.map(({fragment})=>({key:fragment.key,partKey:fragment.sourcePartKey,
      fromNet:fragment.fromNet,toNet:fragment.toNet}))}
  }

  private importedFundingCapacityKey(principalId:string,accountId:string,batchRef:FundingBatchRef){
    return hash(['transition-imported-capacity',principalId,accountId,batchRef])
  }

  private async fundedReservationUsesUsing(principal:PlatformPrincipal,accountId:string,reservation:Reservation&{
    transitionDependencyRef?:TransitionDependencyRef},executions:readonly ExecutionFact[],tx:SqlClient,at:string){
    const ref=reservation.transitionDependencyRef
    if(!ref||ref.kind!=='batch'||ref.batchRef.principalId!==principal.principalId)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
    const rootPolicy=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,ref.batchRef.sourceAccountId,
      'transition-policy',ref.rootPolicyId,tx)
    if(!rootPolicy||transitionFundingRulesDigest(rootPolicy.policy.rules)!==ref.rulesDigest)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
    const imported=ref.importedFunding
    const rules=rootPolicy.policy.rules
    let localRules:TransitionPolicy['rules']=[]
    if(ref.batchRef.sourceAccountId!==accountId){
      if(!imported||imported.sourceAccountId!==ref.batchRef.sourceAccountId||imported.targetAccountId!==accountId
        ||imported.capacityKey!==this.importedFundingCapacityKey(principal.principalId,accountId,ref.batchRef))
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const targetPolicy=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',ref.policyId,tx)
      if(!targetPolicy||targetPolicy.version!==ref.policyVersion||transitionFundingRulesDigest(targetPolicy.policy.rules)!==imported.targetRulesDigest)
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      localRules=targetPolicy.policy.rules
    }else if(imported)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
    const ruleIds=rules.map(row=>row.ruleId),ruleResourceKeys=transitionFundingRuleKeys(rules),uses:TransitionFundingUse[]=[]
    for(const leg of reservation.legs.filter(row=>row.direction==='buy')){
      const allocation=ref.legAllocations.find(row=>row.legId===leg.id&&row.instrumentId===leg.instrumentId)
      if(!allocation)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const fills=executions.filter(row=>row.reservationId===reservation.id&&row.legId===leg.id&&row.eventType==='fill')
      if(fills.some(row=>row.direction!=='buy'||row.quantity===null||row.grossAmount===null||row.feeAmount===null)
        ||fills.reduce((sum,row)=>sum+units(row.quantity!),0n)!==units(reservation.filledQuantities[leg.id]??'0'))
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const sourceParts=ref.sourcePartAllocations?.filter(row=>row.legId===leg.id)
      if(imported&&!sourceParts?.length&&units(allocation.amount,2)>0n)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const common={accountId,batchKey:hash(ref.batchRef),instrumentId:leg.instrumentId,ruleIds,ruleResourceKeys,
        localRuleIds:localRules.map(rule=>rule.ruleId),localRuleResourceKeys:transitionFundingRuleKeys(localRules),
        ...(imported?{capacityKey:imported.capacityKey}:{})}
      let offset=0n
      for(const fill of [...fills].sort((a,b)=>compareTransitionCashInstants(a.occurredAt,b.occurredAt)
        ||a.brokerExecutionId.localeCompare(b.brokerExecutionId))){
        const amount=decimal(units(fill.grossAmount!,2)+units(fill.feeAmount!,2),2)
        uses.push({...common,key:hash([accountId,'fill',reservation.id,leg.id,fill.brokerExecutionId]),amount,
          occurredAt:fill.occurredAt,kind:'fill',...(sourceParts?{partAllocations:sliceFundingPartIntervals(sourceParts,decimal(offset,2),amount)}:{})})
        offset+=units(amount,2)
      }
      const amount=reservation.remainingCashByLeg[leg.id]
      if(amount===undefined||units(amount,2)<0n||['released','settled'].includes(reservation.status)&&units(amount,2)!==0n)
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      if(!['released','settled'].includes(reservation.status))uses.push({...common,
        key:hash([accountId,'commitment',reservation.id,leg.id]),amount,occurredAt:at,kind:'commitment',
        ...(sourceParts?{partAllocations:sliceFundingPartIntervals(sourceParts,decimal(offset,2),amount)}:{})})
      if(offset+units(amount,2)>units(allocation.amount,2))fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
    }
    return {uses,rules,localRules}
  }

  private async externalBatchFundingUsesUsing(principal:PlatformPrincipal,accountId:string,root:TransitionFundingBatch,
    rootPolicy:TransitionPolicyRecord,tx:SqlClient,at:string,includeOwn?:readonly Reservation[],additionalRules:TransitionPolicy['rules']=[]){
    const externalUses=await this.assertUnreservedFundingHistoryUsing(principal,root,tx,at,rootPolicy.policy.rules,accountId,additionalRules)
    const rows=await tx.$queryRawUnsafe<Array<{accountId:string;dataJson:string}>>(
      "SELECT accountId,dataJson FROM PlatformAccountEntity WHERE principalId=? AND kind='reservation' AND accountId<>? ORDER BY rowid",
      principal.principalId,accountId)
    const reservations=[...rows.map(row=>({accountId:row.accountId,reservation:JSON.parse(row.dataJson) as Reservation&{transitionDependencyRef?:TransitionDependencyRef}})),
      ...(includeOwn??[]).map(reservation=>({accountId,reservation:reservation as Reservation&{transitionDependencyRef?:TransitionDependencyRef}}))]
    const uses:TransitionFundingUse[]=[...externalUses],executionCache=new Map<string,ExecutionFact[]>()
    const transfers=await this.transitionTransferState(principal,tx)
    for(const row of reservations){
      const {reservation,accountId:owner}=row
      if(!reservation.legs.some(leg=>leg.direction==='buy'))continue
      let executions=executionCache.get(owner)
      if(!executions){executions=await this.repository.entities<ExecutionFact>(principal.principalId,owner,'execution-fact',tx);executionCache.set(owner,executions)}
      if(['released','settled'].includes(reservation.status)&&units(reservation.remainingCash,2)===0n
        &&Object.values(reservation.filledQuantities).every(quantity=>units(quantity)===0n)
        &&!executions.some(fact=>fact.reservationId===reservation.id&&fact.eventType==='fill'))continue
      const ref=reservation.transitionDependencyRef
      if(ref?.kind==='batch'&&hash(ref.batchRef)!==hash(root.batchRef)&&!rootPolicy.policy.rules.length
        &&(owner!==accountId||!additionalRules.length))continue
      const relatedCredits=transfers.links.filter(link=>link.targetAccountId===owner&&link.fundingBridge
        &&hash(link.fundingBridge.claim.batchRef)===hash(root.batchRef)).map(link=>link.fundingBridge!.claim.availableEvidenceAt)
      if(!ref||ref.kind==='independent'){
        if(!ref&&owner===root.sourceAccountId){
          const original=await this.repository.entity<PlatformRun>(principal.principalId,owner,'run',reservation.runId,tx)
          const bindings=await this.repository.entities<TransitionFundingBinding>(principal.principalId,owner,'transition-funding-binding',tx)
          const related=bindings.filter(binding=>hash(binding.batchRef)===hash(root.batchRef)
            &&(binding.instanceId===reservation.instanceId||binding.seedRunId===reservation.runId))
          if(related.length){
            const periodCap=rootPolicy.policy.rules.some(rule=>rule.monthCap!==null||rule.dailyCap!==null||rule.instrumentCap!==null)
            if(periodCap||!(await Promise.all(related.map(binding=>this.provenPreBindingIndependentHistoryUsing(principal,owner,
              reservation,original??undefined,binding,root,executions!,tx)))).every(Boolean))fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
          }
        }
        if(!relatedCredits.length)continue
        const earliest=[...relatedCredits].sort(compareTransitionCashInstants)[0]
        const active= !['released','settled'].includes(reservation.status)&&units(reservation.remainingCash,2)>0n
        const after=executions.some(fact=>fact.reservationId===reservation.id&&fact.eventType==='fill'
          &&compareTransitionCashInstants(fact.occurredAt,earliest)>=0)
        if(!active&&!after)continue
        if(ref?.kind==='independent'&&ref.independentFunding){
          const policy=await this.repository.entity<TransitionPolicyRecord>(principal.principalId,owner,
            'transition-policy',ref.rootPolicyId,tx)
          // The immutable release is stored on the original policy, not a new funds ledger.
          const proof=policy?.fundingBindingReleases?.find(item=>item.id===ref.independentFunding!.releaseId)
          if(proof?.claim.excludedBatchRefs.some(batch=>hash(batch)===hash(root.batchRef)))continue
        }
        const sharedLimits=[...rootPolicy.policy.rules,...(owner===accountId?additionalRules:[])].some(rule=>rule.batchCap!==null||rule.monthCap!==null||rule.dailyCap!==null||rule.instrumentCap!==null)
        if(owner===accountId||sharedLimits)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
        continue
      }
      const history=await this.fundedReservationUsesUsing(principal,owner,reservation,executions,tx,at)
      if(hash(ref.batchRef)!==hash(root.batchRef)&&!transitionFundingRulesOverlap(history.rules,rootPolicy.policy.rules)
        &&!(owner===accountId&&transitionFundingRulesOverlap([...history.rules,...history.localRules],additionalRules)))continue
      const context=await this.repository.read(principal.principalId,owner,tx)
      const source=await this.repository.read(principal.principalId,root.sourceAccountId,tx)
      if(!context.snapshot||!source.snapshot||context.snapshot.currency!==source.snapshot.currency)fail('TRANSITION_FUNDING_CURRENCY_RULE_REQUIRED')
      uses.push(...history.uses)
    }
    return uses
  }

  private async assertUnreservedFundingHistoryUsing(principal:PlatformPrincipal,root:TransitionFundingBatch,tx:SqlClient,at:string,
    rootRules:TransitionPolicy['rules']=[],localAccountId?:string,localRules:TransitionPolicy['rules']=[]){
    const source=await this.repository.read(principal.principalId,root.sourceAccountId,tx)
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,root.sourceAccountId,'transition-obligation',tx)
    const historical=await this.transferredSourceFundingUsing(principal,root.sourceAccountId,source,root.batchRef,tx)
    const settled=confirmedTransitionBatchSettlements({batchRef:root.batchRef,context:source,obligations,now:at,
      historicalSettlementParts:historical.historicalSettlementParts})
    const starts=new Map<string,string>()
    for(const part of settled.parts.values()){
      const old=starts.get(root.sourceAccountId)
      const formedAt=part.availableAt??part.at
      if(!old||compareTransitionCashInstants(formedAt,old)<0)starts.set(root.sourceAccountId,formedAt)
    }
    const transfers=await this.transitionTransferState(principal,tx)
    for(const link of transfers.links.filter(link=>link.fundingBridge&&hash(link.fundingBridge.claim.batchRef)===hash(root.batchRef))){
      const credit=transfers.parts.find(part=>part.id===link.creditPartKey)
      if(!credit)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      const old=starts.get(link.targetAccountId)
      if(!old||compareTransitionCashInstants(credit.part.occurredAt,old)<0)starts.set(link.targetAccountId,credit.part.occurredAt)
    }
    const accountRows=await tx.$queryRawUnsafe<Array<{accountId:string}>>(
      "SELECT DISTINCT accountId FROM PlatformAccountEntity WHERE principalId=? AND kind='transition-reconciliation'",principal.principalId)
    const confirmed=new Map<string,ExternalSpendAttribution[]>(),uses:TransitionFundingUse[]=[]
    for(const {accountId:owner}of accountRows){
      const records=await this.confirmedExternalSpendsUsing(principal,owner,tx);confirmed.set(owner,records)
      for(const record of records)if(record.use)uses.push(record.use)
    }
    for(const [owner,start]of starts){
      const facts=await this.repository.entities<ExecutionFact&{sourceHash?:string}>(principal.principalId,owner,'execution-fact',tx)
      const records=confirmed.get(owner)??[]
      const payments=await this.confirmedPaymentInclusionsUsing(principal,owner,tx),rules=[...rootRules,...(owner===localAccountId?localRules:[])]
      for(const fact of facts.filter(row=>row.reservationId===null&&row.eventType==='fill'&&row.direction==='buy')){
        const record=records.find(row=>row.factId===hash([fact.brokerExecutionId,'fill']))
        if(!record&&this.paymentBeforePool(fact,payments,start,rules,at))continue
        if(!record||storedExecutionHash(fact)!==record.claim.fact.storedFactSha256)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
        if(record.claim.attribution.kind==='batch')continue
        if(compareTransitionCashInstants(record.claim.debit.payment.debitedAt,start)<0)continue
        if(record.claim.attribution.originClaim.excludedBatchRefs.some(batch=>hash(batch)===hash(root.batchRef)))continue
        fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      }
      await this.assertExternalCoverageHistoryUsing(principal,owner,tx,facts,records,'TRANSITION_FUNDING_HISTORY_REQUIRED',{payments,formedAt:start,rules,at})
    }
    return uses
  }

  private async loadImportedRunDependencyUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    run:PlatformRun,binding:TransitionFundingBinding,legs:readonly AdviceLeg[],evidence:PlanningEvidence,tx:SqlClient,
    reservationProjection:Reservation[]|undefined,at:string):Promise<FundingDependency>{
    if(!binding.importedSourcePolicyId)fail('TRANSITION_FUNDING_BRIDGE_REQUIRED')
    const origin=await this.importedFundingSourceUsing(principal,accountId,ctx,{bindingId:binding.id,instanceId:binding.instanceId,
      runId:binding.seedRunId,runSha256:binding.seedRunSha256,fundingBatchRef:binding.batchRef,
      sourcePolicyId:binding.importedSourcePolicyId,purposeId:binding.planningPurposeId},tx,true)
    const current=ctx.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,
      accountId,'transition-policy',ctx.transitionManagement.activePolicyId,tx):null
    if(!current||!ctx.transitionManagement?.activeFundingBindingIds?.includes(binding.id)
      ||compareTransitionCashInstants(current.policy.effectiveFrom,at)>0||compareTransitionCashInstants(current.policy.validUntil,at)<=0)
      fail('TRANSITION_POLICY_EXPIRED')
    this.assertTransitionPolicySources(principal.principalId,accountId,current.policy)
    if(!ctx.snapshot||!origin.source.snapshot||ctx.snapshot.currency!==origin.source.snapshot.currency)
      fail('TRANSITION_FUNDING_CURRENCY_RULE_REQUIRED')
    // Original PP redemption keys cannot be invented from an external cash transfer.
    if(run.strategyKey==='permanent_portfolio')fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
    const capacityKey=this.importedFundingCapacityKey(principal.principalId,accountId,binding.batchRef)
    const sourceObligations=await this.repository.entities<TransitionObligation>(principal.principalId,origin.root.sourceAccountId,'transition-obligation',tx)
    const parts=new Map<string,ConfirmedFundingSettlementPart>()
    const fragments=validateTransferFundingFragments(origin.bridges.map(row=>row.fundingBridge!))
    for(const {fragment}of fragments){
      if(fragment.sourceCurrency!==ctx.snapshot.currency||fragment.targetCurrency!==ctx.snapshot.currency)
        fail('TRANSITION_FUNDING_CURRENCY_RULE_REQUIRED')
      const obligation=sourceObligations.find(row=>row.id===fragment.obligationId)
      if(!obligation)fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
      parts.set(fragment.key,{net:units(fragment.targetNet,2),at:fragment.sourceAvailableAt,availableAt:fragment.targetAvailableAt,
        batchKey:hash(binding.batchRef),sourceObligationId:fragment.obligationId,releaseLegId:obligation.releaseLegId,
        settlementEvidenceSha256:hash(origin.bridges.map(link=>link.fundingBridge!.sourceSha256)),settlementPartSha256:hash(fragment)})
    }
    const reservations=reservationProjection??await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)
    const uses=await this.externalBatchFundingUsesUsing(principal,accountId,origin.root,origin.original,tx,at,reservations,current.policy.rules)
    const calendars=new Map(this.sources.calendars)
    for(const row of this.sources.verifiedPlanning?.values()??[])if(row.scope.principalId===principal.principalId
      &&row.scope.accountId===accountId&&row.scope.instanceId===run.instanceId&&row.scope.snapshotHash===run.sourceSnapshotHash
      &&row.scope.assignmentHash===run.sourceSliceHash&&row.scope.policyHash===run.boundPolicy?.policyHash)
      for(const calendar of row.calendars??[]){calendars.set(calendar.market,calendar);calendars.set(calendar.sourceRef,calendar)}
    const sourceMetadata=this.factSources(origin.source),sourceCalendars=new Map<string,NonNullable<FundingBudgetInput['requiredCalendars']>[number]|null>()
    for(const obligation of sourceObligations){
      const metadata=sourceMetadata.instruments.get(obligation.assetId)
      sourceCalendars.set(obligation.id,metadata&&metadata.market===obligation.market&&metadata.currency===obligation.currency
        &&metadata.assetType!=='fund'?calendars.get(obligation.market)??null:null)
    }
    const requiredCalendars:NonNullable<FundingBudgetInput['requiredCalendars']>[number][]=[]
    for(const instrument of evidence.instruments.filter(row=>legs.some(leg=>leg.direction==='buy'&&leg.instrumentId===row.instrumentId))){
      const calendar=calendars.get(instrument.market)
      if(calendar&&!requiredCalendars.includes(calendar))requiredCalendars.push(calendar)
      else if(!calendar&&[...origin.original.policy.rules,...current.policy.rules].some(rule=>(rule.minimumCommonTradingDays??0)>0))
        fail('TRANSITION_COMMON_CALENDAR_REQUIRED')
    }
    const budgetInput:FundingBudgetInput={batchRef:binding.batchRef,context:ctx,obligations:[],rules:origin.original.policy.rules,
      uses,capacityKey,calendars,requiredCalendars,sourceCalendars,confirmedParts:parts,eligiblePartKeys:origin.eligiblePartKeys,now:at,
      additionalRuleScopes:[{rules:current.policy.rules,uses:uses.filter(row=>row.accountId===accountId),clock:'available'}],
      requests:legs.filter(row=>row.direction==='buy').map(row=>({instrumentId:row.instrumentId,amount:decimal(units(row.amount,2)+units(row.fee,2),2)}))}
    const sourceHistory=await this.transferredSourceFundingUsing(principal,origin.root.sourceAccountId,origin.source,binding.batchRef,tx)
    const sourceProjection=projectTransitionBatchFunding({...budgetInput,context:origin.source,obligations:sourceObligations,
      uses,capacityKey:undefined,eligiblePartKeys:undefined,additionalRuleScopes:undefined,requests:[],...sourceHistory})
    if(sourceProjection.blockers.length)fail(sourceProjection.blockers[0])
    const projection=projectFundingBudget(budgetInput)
    if(projection.blockers.length)fail(projection.blockers[0])
    const lookthroughSha256=this.transitionFundingLookthrough(ctx,projection,at)
    const importedFunding={capacityKey,sourceAccountId:origin.root.sourceAccountId,targetAccountId:accountId,
      sourcePolicyId:origin.current.id,sourcePolicyVersion:origin.current.version,targetRulesDigest:transitionFundingRulesDigest(current.policy.rules),
      links:origin.bridges.map(link=>({id:link.id,sha256:hash(link)})).sort((a,b)=>a.id.localeCompare(b.id))}
    const legAllocations=legs.filter(row=>row.direction==='buy').map(row=>({legId:row.id,instrumentId:row.instrumentId,
      amount:decimal(units(row.amount,2)+units(row.fee,2),2)}))
    const reference:TransitionDependencyRef={schemaVersion:'fams.transition-dependency.v1',kind:'batch',batchRef:binding.batchRef,
      bindingId:binding.id,familyKey:binding.familyKey,rootPolicyId:origin.root.policyRootId,policyId:current.id,policyVersion:current.version,
      rulesDigest:transitionFundingRulesDigest(origin.original.policy.rules),lookthroughSha256,importedFunding,legAllocations,
      runFundingPartAllocations:projection.settlementAllocations,
      sourcePartAllocations:allocateSourceFundingParts([...projection.settlementAllocations].sort((a,b)=>compareTransitionCashInstants(a.availableAt,b.availableAt)
        ||a.partKey.localeCompare(b.partKey)||(units(a.fromNet,2)<units(b.fromNet,2)?-1:1)),legAllocations),
      pinDigest:hash({origin:origin.pinDigest,binding,current,importedFunding,uses,legs,evidence:hash(evidence),lookthroughSha256})}
    return {reference,budgetInput}
  }

  private async loadTransitionRunDependencyUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    run:PlatformRun,legs:readonly AdviceLeg[],evidence:PlanningEvidence,tx:SqlClient,reservationProjection?:Reservation[],
    at=this.clock().toISOString()):Promise<FundingDependency|null>{
    const requests=legs.filter(row=>row.direction==='buy').map(row=>({instrumentId:row.instrumentId,
      amount:decimal(units(row.amount,2)+units(row.fee,2),2)}))
    if(!requests.length)return null
    if(run.independentFundingProvenance){
      if(run.fundingProvenance)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
      return this.loadIndependentRunDependencyUsing(principal,accountId,ctx,run,legs,evidence,tx,reservationProjection,at)
    }
    const bindings=await this.repository.entities<TransitionFundingBinding>(principal.principalId,accountId,'transition-funding-binding',tx)
    const active=bindings.filter(row=>ctx.transitionManagement?.activeFundingBindingIds?.includes(row.id))
    if(ctx.transitionManagement?.activeFundingBindingIds?.some(id=>!active.some(row=>row.id===id)))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const related=bindings.filter(row=>row.instanceId===run.instanceId)
    if(!run.fundingProvenance&&!related.length)return null
    const candidates=run.fundingProvenance?bindings.filter(row=>row.id===run.fundingProvenance!.bindingId)
      :related.filter(row=>row.seedRunId===run.id)
    if(candidates.length!==1)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    const binding=candidates[0]
    if(!run.boundPolicy||!run.instanceId||binding.familyKey!==fundingFamilyKey(binding))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    assertTransitionFundingPredecessor(run,binding)
    if(run.fundingProvenance&&(run.fundingProvenance.policyId!==binding.policyId
      ||run.fundingProvenance.policyVersion!==binding.policyVersion))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    if(!run.fundingProvenance)assertTransitionFundingSeedIdentity(principal.principalId,accountId,run,binding)
    const source=this.transitionFundingSourceIdentity(principal,accountId,run.instanceId,run.boundPolicy,
      run.sourceSnapshotHash,run.sourceSliceHash)
    if(!source||source.releaseArtifactSha256!==binding.releaseArtifactSha256||source.sourceFamilyId!==binding.sourceFamilyId)
      fail('FUNDING_BINDING_SOURCE_REQUIRED')
    // Cross-account/PP claims need their physical bridge, not an amount/date coincidence.
    if(binding.batchRef.principalId!==principal.principalId)fail('ACCOUNT_MISMATCH')
    if(binding.batchRef.sourceAccountId!==accountId)return this.loadImportedRunDependencyUsing(principal,accountId,ctx,run,binding,
      legs,evidence,tx,reservationProjection,at)
    const root=await this.repository.entity<TransitionFundingBatch>(principal.principalId,accountId,'transition-funding-batch',hash(binding.batchRef),tx)
    const rootPolicy=root?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,'transition-policy',root.policyRootId,tx):null
    const current=ctx.transitionManagement?.activePolicyId?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,
      accountId,'transition-policy',ctx.transitionManagement.activePolicyId,tx):null
    if(!root||!rootPolicy||!current||root.purposeId!==binding.planningPurposeId||hash(root.batchRef)!==hash(binding.batchRef)
      ||!current.fundingBatches.some(row=>hash(row.batchRef)===hash(root.batchRef))
      ||Date.parse(current.policy.effectiveFrom)>Date.parse(at)||Date.parse(current.policy.validUntil)<=Date.parse(at))
      fail('TRANSITION_POLICY_EXPIRED')
    const rulesDigest=transitionFundingRulesDigest(rootPolicy.policy.rules)
    if(rulesDigest!==transitionFundingRulesDigest(current.policy.rules))fail('TRANSITION_FUNDING_RULE_CHANGED')
    const sources=this.factSources(ctx)
    if(this.sources.normalMode&&rootPolicy.policy.rules.some(rule=>sources.transitionPolicyRefs.get(rule.sourceRef)?.sha256!==rule.sourceSha256
      ||!sources.transitionPolicyRefs.get(rule.sourceRef)?.purposes.has('transition_funding_rule')||Date.parse(rule.asOf)>Date.parse(at)))
      fail('TRANSITION_FUNDING_RULE_SOURCE_REQUIRED')
    const reservations=(reservationProjection??await this.repository.entities<Reservation>(principal.principalId,
      accountId,'reservation',tx)) as Array<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>
    const executions=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    const runs=await this.repository.entities<PlatformRun>(principal.principalId,accountId,'run',tx)
    const uses:TransitionFundingUse[]=[]
    for(const reservation of reservations){
      if(!reservation.legs.some(row=>row.direction==='buy'))continue
      const confirmedNoUse=['released','settled'].includes(reservation.status)&&units(reservation.remainingCash,2)===0n
        &&Object.values(reservation.remainingCashByLeg).every(amount=>units(amount,2)===0n)
        &&Object.values(reservation.filledQuantities).every(quantity=>units(quantity)===0n)
        &&Object.values(reservation.settledQuantities).every(quantity=>units(quantity)===0n)
        &&Array.isArray(reservation.submittedLegs)&&reservation.submittedLegs.length===0
        &&reservation.appliedFillIds.length===0&&!executions.some(row=>row.reservationId===reservation.id&&row.eventType==='fill')
        &&!ctx.cashCoverage?.pendingReleases?.some(row=>row.reservationId===reservation.id)
      if(confirmedNoUse)continue
      const ref=reservation.transitionDependencyRef
      if(ref?.kind==='independent')continue
      const original=runs.find(row=>row.id===reservation.runId)
      if(!ref){
        const periodOrInstrumentCap=rootPolicy.policy.rules.some(rule=>rule.monthCap!==null||rule.dailyCap!==null||rule.instrumentCap!==null)
        if(!periodOrInstrumentCap&&await this.provenPreBindingIndependentHistoryUsing(principal,accountId,reservation,original,binding,root,executions,tx))continue
        const candidates=original?.fundingProvenance?bindings.filter(row=>row.id===original.fundingProvenance!.bindingId)
          :active.filter(row=>row.seedRunId===reservation.runId||row.instanceId===reservation.instanceId)
        for(const candidate of candidates){
          if(hash(candidate.batchRef)===hash(binding.batchRef))fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
          if(rootPolicy.policy.rules.length){
            const priorRoot=await this.repository.entity<TransitionFundingBatch>(principal.principalId,accountId,
              'transition-funding-batch',hash(candidate.batchRef),tx)
            const priorPolicy=priorRoot?await this.repository.entity<TransitionPolicyRecord>(principal.principalId,accountId,
              'transition-policy',priorRoot.policyRootId,tx):null
            if(!priorPolicy||transitionFundingRulesOverlap(priorPolicy.policy.rules,rootPolicy.policy.rules))
              fail('TRANSITION_FUNDING_HISTORY_REQUIRED')
          }
        }
        continue
      }
      const history=await this.fundedReservationUsesUsing(principal,accountId,reservation,executions,tx,at)
      if(!transitionFundingRulesOverlap(history.rules,rootPolicy.policy.rules)&&hash(ref.batchRef)!==hash(binding.batchRef))continue
      uses.push(...history.uses)
    }
    uses.push(...await this.externalBatchFundingUsesUsing(principal,accountId,root,rootPolicy,tx,at))
    const obligations=await this.repository.entities<TransitionObligation>(principal.principalId,accountId,'transition-obligation',tx)
    const calendars=new Map(this.sources.calendars)
    for(const row of this.sources.verifiedPlanning?.values()??[])if(row.scope.principalId===principal.principalId
      &&row.scope.accountId===accountId&&row.scope.instanceId===run.instanceId&&row.scope.snapshotHash===run.sourceSnapshotHash
      &&row.scope.assignmentHash===run.sourceSliceHash&&row.scope.policyHash===run.boundPolicy.policyHash)
      for(const calendar of row.calendars??[]){calendars.set(calendar.market,calendar);calendars.set(calendar.sourceRef,calendar)}
    const markets=new Set(evidence.instruments.filter(row=>requests.some(leg=>leg.instrumentId===row.instrumentId)).map(row=>row.market))
    const batchObligations=obligations.filter(row=>row.fundingBatchRef&&hash(row.fundingBatchRef)===hash(binding.batchRef))
    const sourceCalendars=new Map<string,NonNullable<Parameters<typeof projectTransitionBatchFunding>[0]['requiredCalendars']>[number]|null>()
    for(const obligation of batchObligations){
      const metadata=sources.instruments.get(obligation.assetId)
      sourceCalendars.set(obligation.id,metadata&&metadata.market===obligation.market&&metadata.currency===obligation.currency
        &&metadata.assetType!=='fund'?calendars.get(obligation.market)??null:null)
    }
    let ppBridgeInput:TransitionPpBridgeInput|undefined
    let sourcePartCalendars:Parameters<typeof projectTransitionBatchFunding>[0]['sourcePartCalendars']
    if(run.strategyKey==='permanent_portfolio'){
      const {metadata,pp}=this.ppFundingMetadataForRun(principal,accountId,run,evidence)
      const trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts
      ppBridgeInput={principalId:principal.principalId,accountId,batchRef:binding.batchRef,metadata,obligations,now:at,
        claims:[...sources.ppFundingBridges].filter(([ref,claim])=>trusted.get(ref)===hash(claim))
          .map(([ref,claim])=>({ref,claim,sha256:hash(claim)})),
        purchases:legs.filter(row=>row.direction==='buy').map(leg=>{
          const source=pp.purchases.find(row=>row.legId===leg.id)
          if(!source)fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
          return {legId:leg.id,fundingKey:source.fundingKey,amount:decimal(units(leg.amount,2)+units(leg.fee,2),2)}
        }),priorMappings:reservations.flatMap(row=>row.transitionDependencyRef?.ppFundingBridges?.map(bridge=>({
          fundingKey:bridge.fundingKey,partKeys:bridge.partKeys,batchKey:hash(row.transitionDependencyRef!.batchRef),
        }))??[])}
      sourcePartCalendars=prepareTransitionPpBridges(ppBridgeInput).sourcePartCalendars
    }
    const requiredCalendars:NonNullable<Parameters<typeof projectTransitionBatchFunding>[0]['requiredCalendars']>[number][]=[]
    for(const rule of rootPolicy.policy.rules)if((rule.minimumCommonTradingDays??0)>0){
      const calendar=rule.calendarId?calendars.get(rule.calendarId):undefined
      if(!calendar)fail('TRANSITION_COMMON_CALENDAR_REQUIRED')
      for(const market of markets){
        const item=calendars.get(market)
        if(!item)fail('TRANSITION_COMMON_CALENDAR_REQUIRED')
        if(!requiredCalendars.includes(item))requiredCalendars.push(item)
      }
    }
    const transferred=await this.transferredSourceFundingUsing(principal,accountId,ctx,binding.batchRef,tx)
    const budgetInput={batchRef:binding.batchRef,context:ctx,obligations,rules:rootPolicy.policy.rules,uses,requests,...transferred,
      calendars,requiredCalendars,sourceCalendars,...(sourcePartCalendars?{sourcePartCalendars}:{}),now:at}
    const projection=projectTransitionBatchFunding(budgetInput)
    if(projection.blockers.length)fail(projection.blockers[0])
    const lookthroughSha256=this.transitionFundingLookthrough(ctx,projection,at)
    const ppFundingBridges=ppBridgeInput?validateTransitionPpAllocation(ppBridgeInput,projection):undefined
    const reference:TransitionDependencyRef={schemaVersion:'fams.transition-dependency.v1',kind:'batch',batchRef:binding.batchRef,
      bindingId:binding.id,familyKey:binding.familyKey,rootPolicyId:root.policyRootId,policyId:current.id,policyVersion:current.version,
      rulesDigest,lookthroughSha256,runFundingPartAllocations:projection.settlementAllocations,
      sourcePartAllocations:allocateSourceFundingParts([...projection.settlementAllocations].sort((a,b)=>
        compareTransitionCashInstants(a.availableAt,b.availableAt)||a.partKey.localeCompare(b.partKey)
        ||(units(a.fromNet,2)<units(b.fromNet,2)?-1:1)),legs.filter(row=>row.direction==='buy').map(row=>({legId:row.id,
          amount:decimal(units(row.amount,2)+units(row.fee,2),2)}))),
      ...(ppFundingBridges?{ppFundingBridges}:{}),pinDigest:hash({binding,root,currentPolicyHash:current.payloadSha256,snapshot:hash(ctx.snapshot),lookthroughSha256,
        ppFundingBridges:ppFundingBridges??null,transferredOut:transferred.withdrawals,
        sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,settlements:projection.settlementPartKeys,
        uses:uses.filter(row=>row.kind==='fill'||units(row.amount,2)>0n).map(({occurredAt, ...row})=>
          row.kind==='commitment'?row:{...row,occurredAt}),evidence:hash(evidence),legs}),
      legAllocations:legs.filter(row=>row.direction==='buy').map(row=>({legId:row.id,instrumentId:row.instrumentId,
        amount:decimal(units(row.amount,2)+units(row.fee,2),2)}))}
    return {reference,budgetInput,...(ppBridgeInput?{ppBridgeInput}:{})}
  }

  private async startRun(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext) {
    const { strategyKey,transitionFundingRef,independentFundingRef } = runSchema.parse(input.payload)
    if (ctx.policy && ctx.policy.strategyKey !== strategyKey) fail('STRATEGY_CONTEXT_MISMATCH')
    if((transitionFundingRef||independentFundingRef)&&!ctx.instanceId)fail('INSTANCE_SCOPE_MISMATCH')
    let fundingProvenance:TransitionRunProvenance|undefined
    let independentFundingProvenance:IndependentFundingProvenance|undefined
    if(ctx.instanceId&&ctx.policy){
      const account=await this.repository.read(principal.principalId,input.accountId,tx)
      const bindings=await this.repository.entities<TransitionFundingBinding>(principal.principalId,input.accountId,'transition-funding-binding',tx)
      const related=bindings.some(row=>row.instanceId===ctx.instanceId&&account.transitionManagement?.activeFundingBindingIds?.includes(row.id))
      const source=this.transitionFundingSourceIdentity(principal,input.accountId,ctx.instanceId,ctx.policy,hash(ctx.snapshot),hash(ctx.assignment))
      const independent=independentFundingRef||(!transitionFundingRef&&!related)
        ?await this.resolveIndependentFundingUsing(principal,input.accountId,account,ctx.instanceId,ctx.policy,
          hash(ctx.snapshot),hash(ctx.assignment),tx,independentFundingRef):null
      if(independent){
        const release=independent.release
        independentFundingProvenance={releaseId:release.id,bindingId:release.bindingId,familyKey:release.familyKey,
          independentPurposeId:release.independentPurposeId,resourceKey:release.resourceKey}
      }
      const binding=independent?null:resolveTransitionRunFunding({principalId:principal.principalId,instanceId:ctx.instanceId,
        strategyReleaseId:ctx.policy.releaseId,releaseArtifactSha256:source?.releaseArtifactSha256??null,
        sourceFamilyId:source?.sourceFamilyId??null,
        activeBindingIds:account.transitionManagement?.activeFundingBindingIds??[],selection:transitionFundingRef??null},bindings)
      if(related&&!binding&&!independent)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
      if(binding){
        if(!principal.accountIds.has(binding.batchRef.sourceAccountId))fail('ACCOUNT_MISMATCH')
        const root=await this.repository.entity<TransitionFundingBatch>(principal.principalId,binding.batchRef.sourceAccountId,
          'transition-funding-batch',hash(binding.batchRef),tx)
        if(!root||hash(root.batchRef)!==hash(binding.batchRef)||root.purposeId!==binding.planningPurposeId)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        const runs=await this.repository.entities<PlatformRun>(principal.principalId,input.accountId,'run',tx)
        const predecessor=runs.find(row=>row.instanceId===ctx.instanceId&&row.fundingProvenance?.familyKey===binding.familyKey)
          ??runs.find(row=>row.id===binding.seedRunId)
        if(!predecessor||predecessor.instanceId!==ctx.instanceId)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
        assertTransitionFundingPredecessor(predecessor,binding)
        if(!predecessor.fundingProvenance)assertTransitionFundingSeedIdentity(principal.principalId,input.accountId,predecessor,binding)
        fundingProvenance={bindingId:binding.id,policyId:binding.policyId,policyVersion:binding.policyVersion,
          batchRef:structuredClone(binding.batchRef),familyKey:binding.familyKey,predecessorRunId:predecessor.id}
      }
    }
    const id = randomUUID()
    const run: PlatformRun = { id, operationId: id, status: 'queued', contextHash: ctx.instanceId ? instanceInputHash(ctx) : hash(ctx), strategyKey,
      createdAt: this.clock().toISOString(), completedAt: null, expiresAt: null,
      progress: { phase: 'queued', completedUnits: 0, totalUnits: 3 }, blockers: [], advice: null, planningIdentity: null }
    if(fundingProvenance)run.fundingProvenance=fundingProvenance
    if(independentFundingProvenance)run.independentFundingProvenance=independentFundingProvenance
    if (ctx.instanceId) Object.assign(run, { instanceId: ctx.instanceId, basketId: ctx.policy!.basketId,
      releaseId: ctx.policy!.releaseId, boundPolicy: structuredClone(ctx.policy),sourceSnapshotId:ctx.snapshot?.snapshotId??null,
      sourceSnapshotHash:ctx.snapshot?hash(ctx.snapshot):null,sourceSliceHash:ctx.assignment?hash(ctx.assignment):null,sourceSnapshotVersion:ctx.snapshotVersion,sourceSliceVersion:ctx.sliceVersion })
    if(ctx.instanceId)run.sourceDataAsOf=ctx.snapshot?.asOf??null
    await this.repository.put(tx, principal.principalId, input.accountId, 'run', id, run)
    return this.result(principal, input.accountId, ctx, { run, runId: id, operationId: id, pollAfterMs: 2000 }, 'running')
  }

  private async internalRunChange(principal: PlatformPrincipal, accountId: string, runId: string, phase: string,
    work: (run: PlatformRun, ctx: AccountContext, account:AccountContext, tx:SqlClient) => void|Promise<void>) {
    const payload = { runId, phase }
    const input = { accountId, action: 'startRun', payload, payloadSha256: hash(payload), idempotencyKey: hash(payload),
      expectedSnapshotVersion: null, expectedPolicyVersion: null, expectedSliceVersion: null, confirmation: null } as Mutation
    return this.repository.command(principal.principalId, input, async (tx, ctx) => {
      const run = await this.repository.entity<PlatformRun>(principal.principalId, accountId, 'run', runId, tx)
      if (!run || ['succeeded', 'failed', 'cancelled', 'blocked_external'].includes(run.status)) return null
      await work(run, run.instanceId ? instanceView(ctx, selectInstance(ctx, principal.principalId, accountId, run.instanceId)) : ctx,ctx,tx)
      await this.repository.put(tx, principal.principalId, accountId, 'run', runId, run)
      return run
    })
  }

  private async executeRun(principal: PlatformPrincipal, accountId: string, runId: string) {
    await this.internalRunChange(principal, accountId, runId, 'running', run => {
      run.status = 'running'; run.progress = { phase: 'readiness', completedUnits: 1, totalUnits: 3 }
    })
    await this.internalRunChange(principal, accountId, runId, 'complete', async(run, ctx, account,tx) => {
      const evaluation = run.instanceId?await this.evaluateInstancePlanning(principal,ctx,account,tx):evaluatePlanning(ctx, this.sources, this.clock())
      // Funding reads may cross a quote/session boundary. Publish against one fresh cut.
      const publishedAt = this.clock()
      const publication = run.instanceId
        ? evaluatePlanning(ctx, { ...this.sources, currentAccount: account }, publishedAt, projectAccountRisk(account, publishedAt,this.sources.knownAccounts?.get(principal.principalId)?.has(accountId)))
        : evaluatePlanning(ctx, this.sources, publishedAt)
      evaluation.blockers.push(...publication.blockers)
      if (run.contextHash !== (run.instanceId ? instanceInputHash(ctx) : hash(ctx))) evaluation.blockers.push('INPUT_BINDING_MISMATCH')
      run.advice = null; run.planningIdentity = null; run.expiresAt = null
      if (evaluation.blockers.length || !publication.evidence) {
        run.status = 'blocked_external'; run.blockers = [...new Set(evaluation.blockers)]
      } else {
        try {
          const qualification = this.sources.qualifications.get(publication.evidence.qualificationId)!
          const deadline = planningDeadline(ctx, publication.evidence, qualification, publishedAt, this.sources)
          if (!Number.isFinite(deadline) || deadline <= publishedAt.getTime()) {
            run.status = 'blocked_external'; run.blockers = ['STALE_INPUT']
          } else {
            const advice = projectQualifiedAdvice(ctx, publication.evidence)
            const identity = planningIdentity(publication.evidence, this.sources)
            run.advice = advice; run.planningIdentity = identity
            run.status = 'succeeded'; run.expiresAt = new Date(deadline).toISOString()
          }
        } catch (error) { run.status = 'failed'; run.blockers = [error instanceof Error ? error.message : 'PLAN_FAILED'] }
      }
      run.completedAt = publishedAt.toISOString(); run.progress = { phase: run.status, completedUnits: 3, totalUnits: 3 }
    })
  }

  async recoverInterrupted(principal: PlatformPrincipal) {
    // Called explicitly at candidate startup; never from get/history/readiness.
    for (const accountId of principal.accountIds) {
      const runs = await this.repository.entities<PlatformRun>(principal.principalId, accountId, 'run')
      for (const run of runs.filter(row => row.status === 'queued' || row.status === 'running')) {
        await this.internalRunChange(principal, accountId, run.id, 'startup-recovery', current => {
          current.status = 'failed'; current.blockers = ['RUN_INTERRUPTED_NO_REPLAY']; current.completedAt = this.clock().toISOString(); current.progress.phase = 'failed'
        })
      }
      if(principal.scopes.has('platform:write')){
        const ctx=await this.repository.read(principal.principalId,accountId)
        const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation')
        const maintenance=await this.reservationMaintenance(principal,accountId,ctx,reservations)
        if(maintenance.expiredUnsubmittedIds.length){
          const payload={}
          await this.mutate(principal,{schemaVersion:'fams.account-command.v2',accountId,action:'expireReservations',payload,payloadSha256:hash(payload),
            idempotencyKey:hash(['startup-expiry',principal.principalId,accountId,ctx.snapshotVersion,ctx.sliceVersion,maintenance.expiredUnsubmittedIds]),
            expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,confirmation:null})
        }
      }
    }
  }

  private async cancelRun(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext) {
    const { runId } = runRefSchema.parse(input.payload)
    const run = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', runId, tx)
    if (!run) fail('RUN_NOT_FOUND')
    if(ctx.instanceId&&run.status==='succeeded'&&run.decisionStatus&&run.decisionStatus!=='rejected'){
      if(!input.confirmation)fail('CONFIRMATION_REQUIRED')
      const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',run.id,tx)
      if(!reservation||reservation.instanceId!==ctx.instanceId)fail('INSTANCE_SCOPE_MISMATCH')
      if(reservation.status!=='active'||reservation.submittedLegs?.length||Object.values(reservation.filledQuantities).some(q=>units(q)>0n)
        ||ctx.cashCoverage?.pendingReleases?.some(row=>row.reservationId===reservation.id))fail('EXTERNAL_RECONCILIATION_REQUIRED')
      reservation.status='released';reservation.remainingCash='0';reservation.releasedReason='user_cancelled_unsubmitted'
      for(const key of Object.keys(reservation.remainingCashByLeg))reservation.remainingCashByLeg[key]='0'
      await this.repository.put(tx,principal.principalId,input.accountId,'reservation',reservation.id,reservation)
      run.status='cancelled';run.completedAt=this.clock().toISOString();run.progress.phase='cancelled'
      await this.repository.put(tx,principal.principalId,input.accountId,'run',run.id,run)
    }
    if (run.status === 'queued' || run.status === 'running') {
      run.status = 'cancelled'; run.completedAt = this.clock().toISOString(); run.progress.phase = 'cancelled'
      await this.repository.put(tx, principal.principalId, input.accountId, 'run', runId, run)
    }
    return this.result(principal, input.accountId, ctx, { run, runId, operationId: runId }, run.status)
  }

  private async decidePlan(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext) {
    return this.acceptQualifiedRunUsing(principal,input,tx,ctx)
  }

  // The transition adapter reuses this transaction, never a nested repository.command.
  private async acceptQualifiedRunUsing(principal:PlatformPrincipal,input:Pick<Mutation,'accountId'|'payload'>,
    tx:SqlClient,ctx:AccountContext,previewOnly=false,at=this.clock().toISOString()){
    const decision = decisionSchema.parse(input.payload)
    const run = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', decision.runId, tx)
    if (!run) fail('RUN_NOT_FOUND')
    if (await this.repository.entity(principal.principalId, input.accountId, 'plan', run.id, tx)) fail('PLAN_ALREADY_DECIDED')
    const coordinated=await this.repository.entities<CoordinatedParent>(principal.principalId,input.accountId,'coordinated-plan',tx)
    if(coordinated.some(parent=>parent.decision!=='rejected'&&parent.request.runRefs.some(ref=>ref.runId===run.id)))
      fail('PLAN_ALREADY_DECIDED')
    let legs = run.advice?.legs ?? []
    let transitionDependencyRef:TransitionDependencyRef|undefined
    let fundingDependency:Awaited<ReturnType<TwoStrategyApplicationService['loadTransitionRunDependencyUsing']>>=null
    if (decision.decision !== 'rejected') {
      const fullAccount=await this.repository.read(principal.principalId,input.accountId,tx)
      if(fullAccount.roleAllocationSet)fail('COORDINATED_PLAN_REQUIRED')
      if (run.status !== 'succeeded' || !run.advice || run.contextHash !== (run.instanceId ? instanceInputHash(ctx) : hash(ctx))) fail('PLAN_NOT_ELIGIBLE')
      if (!run.expiresAt || Date.parse(run.expiresAt) <= this.clock().getTime()) fail('PLAN_EXPIRED')
      const financial=ctx.instanceId?await this.evaluateInstancePlanning(principal,ctx,await this.repository.read(principal.principalId,input.accountId,tx),tx):null
      const evaluation = financial??evaluatePlanning(ctx, this.sources, this.clock())
      if(financial?.financialBlockers.length)fail(financial.financialBlockers[0])
      if (evaluation.blockers.length || !evaluation.evidence)
        fail(evaluation.blockers.find(code => code.startsWith('PP_')) ?? 'PLAN_NOT_ELIGIBLE')
      if (run.planningIdentity !== planningIdentity(evaluation.evidence, this.sources)
          || hash(run.advice) !== hash(projectQualifiedAdvice(ctx, evaluation.evidence))) fail('PLANNING_INPUT_CHANGED')
      if (decision.decision === 'modified') {
        if (!decision.legs) fail('MODIFIED_LEGS_REQUIRED')
        if (!this.sources.recalculateModified) fail('MODIFICATION_RECALCULATION_REQUIRED')
        const amended = this.sources.recalculateModified(ctx, structuredClone(evaluation.evidence), decision.legs)
        if (hash(amended.engineOutput.legs) !== hash(decision.legs)) fail('MODIFIED_CONTENT_MISMATCH')
        const sourceKey = this.evidenceKey(ctx)
        const sources = { ...this.sources, evidence: new Map(this.sources.evidence).set(sourceKey, amended) }
        if (evaluatePlanning(ctx, sources, this.clock(),financial?.accountRisk).blockers.length) fail('MODIFIED_PLAN_INVALID')
        legs = projectQualifiedAdvice(ctx, amended).legs
      } else if (decision.legs) fail('UNEXPECTED_MODIFIED_LEGS')
      const reservations = await this.repository.entities<Reservation>(principal.principalId, input.accountId, 'reservation', tx)
      await this.expireUnsubmitted(principal,input.accountId,ctx,reservations,tx,!previewOnly,at)
      const active = reservations.filter(row => row.status !== 'released' && row.status !== 'settled')
      const reserved = active.reduce((sum, row) => sum + units(row.remainingCash, 2), 0n)
      const available = units(ctx.snapshot!.cash.availableAmount!, 2)
      const capacity = units(ctx.policy!.constraints.cashCapacity, 2)
      const cash = available < capacity ? available : capacity
      const required = legs.filter(leg => leg.direction === 'buy').reduce((sum, leg) => sum + units(leg.amount, 2) + units(leg.fee, 2), 0n)
      if(required>0n){
        const full=await this.repository.read(principal.principalId,input.accountId,tx)
        const transition=await this.transitionCashUsing(principal,input.accountId,full,active,tx,
          ctx.instanceId?{instanceId:ctx.instanceId,capacity:ctx.policy!.constraints.cashCapacity}:undefined)
        if(transition.transitionBlockers.length)fail(transition.transitionBlockers[0])
        if(transition.usableForTransition===null||required>units(transition.usableForTransition,2))fail('INSUFFICIENT_UNRESERVED_CASH')
      }
      if (ctx.instanceId) {
        const shared = sharedCash(ctx.snapshot, active, { instanceId: ctx.instanceId, capacity: ctx.policy!.constraints.cashCapacity },ctx.cashCoverage)
        if (shared.blockers.length) fail(shared.blockers[0])
        if (required > units(shared.usableAmount!, 2) || required > units(shared.instanceRemainingCapacity!, 2)) fail('INSUFFICIENT_UNRESERVED_CASH')
        if (required > 0n) await this.assertStrategyHeadroom(principal, ctx, required, tx)
      } else {
        if (required > cash - reserved) fail('INSUFFICIENT_UNRESERVED_CASH')
        if (this.sources.normalMode && required > 0n) await this.assertStrategyHeadroom(principal, ctx, required, tx)
      }
      for (const leg of legs.filter(row => row.direction === 'sell')) {
        const held = active.reduce((sum, row) => sum + row.legs.filter(item => item.direction === 'sell' && item.allocationSliceId === leg.allocationSliceId && !row.cancelledLegs.includes(item.id))
          .reduce((n, item) => n + units(item.quantity) - units(row.filledQuantities[item.id] ?? '0'), 0n), 0n)
        const slice = ctx.assignment!.allocations.find(row => row.sliceId === leg.allocationSliceId)!
        const requested = legs.filter(item => item.direction === 'sell' && item.allocationSliceId === leg.allocationSliceId).reduce((sum, item) => sum + units(item.quantity), 0n)
        if (!slice || held + requested > units(slice.allocatedQuantity)) fail('INSUFFICIENT_UNRESERVED_SHARES')
      }
      await this.assertTransitionSellLegsUsing(principal,input.accountId,
        await this.repository.read(principal.principalId,input.accountId,tx),tx,legs,new Map(),reservations)
      const pp = evaluation.evidence.verifiedPpStage
      const ppPurchases = pp?.purchases.filter(source => legs.some(leg => leg.id === source.legId))
      if (pp && ppPurchases?.length) {
        const requests = ppPurchases.map(source => {
          const leg = legs.find(leg => leg.id === source.legId)!
          return { source, gross: leg.amount, fee: leg.fee }
        })
        const code = await this.ppCapacity(principal, input.accountId, ctx, pp, requests, reservations, tx)
        if (code) fail(code)
      }
      const full=await this.repository.read(principal.principalId,input.accountId,tx)
      fundingDependency=await this.loadTransitionRunDependencyUsing(principal,input.accountId,full,run,legs,evaluation.evidence,tx,reservations,at)
      transitionDependencyRef=fundingDependency?.reference
      await this.assertTransitionDirectionsUsing(principal,input.accountId,full,tx,legs,{instruments:evaluation.evidence.instruments,
        ...(fundingDependency?.reference.kind==='independent'?{independentLegIds:new Set(legs.map(row=>row.id))}:{})})
      const lotProofs=await this.assertLotLegsUsing(principal,input.accountId,full,tx,legs,new Map(legs.map(leg=>[leg.id,
        {roleId:null,sourceRef:leg.sourceRef,sourceSha256:evaluation.evidence!.sourceSha256,sourceLegId:leg.id,lotRef:null}])))
      const reservation: Reservation = { id: run.id, runId: run.id, status: 'active', remainingCash: decimal(required, 2), legs,
        submittedLegs:[],expiresAt:run.expiresAt,
        filledQuantities: {}, settledQuantities: {}, cancelledLegs: [], appliedFillIds: [],
        remainingCashByLeg: Object.fromEntries(legs.map(leg => [leg.id, leg.direction === 'buy' ? decimal(units(leg.amount, 2) + units(leg.fee, 2), 2) : '0'])),
        createdAt: this.clock().toISOString(), ...(ppPurchases ? { ppPurchases } : {}) }
      if (run.instanceId) Object.assign(reservation, { instanceId: run.instanceId, boundPolicy: run.boundPolicy,
        instruments:structuredClone(evaluation.evidence.instruments) })
      else if (this.sources.normalMode) reservation.instruments=structuredClone(evaluation.evidence.instruments)
      if(transitionDependencyRef)Object.assign(reservation,{transitionDependencyRef})
      if(lotProofs.size)Object.assign(reservation,{lotAllocationProofs:[...lotProofs].map(([legId,proof])=>({legId,proof}))})
      if(!previewOnly)await this.repository.put(tx, principal.principalId, input.accountId, 'reservation', reservation.id, reservation)
    }
    const plan = { id: run.id, principalId: principal.principalId, accountId: input.accountId, runId: run.id,
      decision: decision.decision, legs, ...(run.instanceId ? { instanceId: run.instanceId, boundPolicy: run.boundPolicy } : {}),
      ...(transitionDependencyRef?{transitionDependencyRef}:{}),contentHash: hash(legs), confirmedAt: this.clock().toISOString(), executionBoundary }
    if(previewOnly)return this.result(principal,input.accountId,ctx,{plan,run,fundingDependency,
      effects:{bankBalanceChange:'0',holdingQuantityChange:'0',reservationChange:'0'}},'ready')
    await saveAccountDecisionUsing(tx, { principalId: principal.principalId, accountId: input.accountId, planId: run.id, value: plan })
    run.decisionStatus = decision.decision
    if(transitionDependencyRef)run.transitionDependencyRef=transitionDependencyRef
    await this.repository.put(tx, principal.principalId, input.accountId, 'run', run.id, run)
    return this.result(principal, input.accountId, ctx, { plan, run, runId: run.id, operationId: run.operationId })
  }

  private async confirmExecution(principal: PlatformPrincipal, input: Mutation, tx: SqlClient, ctx: AccountContext) {
    const { draftId } = referenceSchema.parse(input.payload)
    const draft = await this.repository.entity<Draft>(principal.principalId, input.accountId, 'draft', draftId, tx)
    if (!draft || draft.kind !== 'previewExecution' || draft.payloadHash !== hash(draft.payload)) fail('DRAFT_MISMATCH')
    if (draft.contextHash !== hash(ctx)) fail('VERSION_CONFLICT')
    const fact = executionSchema.parse(draft.payload)
    return this.applyExecution(principal, input.accountId, fact, tx, ctx)
  }

  private async assertTransitionExecutionDirectionsUsing(principal:PlatformPrincipal,accountId:string,fact:ExecutionFact,tx:SqlClient){
    if(fact.positionEffectPolicy!=='apply'||fact.direction!=='buy'||!['submitted','fill'].includes(fact.eventType)
      ||!fact.reservationId||!fact.legId)return
    const reservation=await this.repository.entity<Reservation&{transitionDependencyRef?:TransitionDependencyRef}>(
      principal.principalId,accountId,'reservation',fact.reservationId,tx)
    const leg=reservation?.legs.find(row=>row.id===fact.legId&&row.instrumentId===fact.instrumentId&&row.direction==='buy')
    if(!reservation||!leg)return
    const source=reservation.legSources?.find(row=>row.legId===leg.id)
    const full=await this.repository.read(principal.principalId,accountId,tx)
    try{
      await this.assertTransitionDirectionsUsing(principal,accountId,full,tx,[leg],{
        instruments:reservation.instruments,
        ...(source?{sources:new Map([[leg.id,source]])}:{}),
        ...(reservation.transitionDependencyRef?.kind==='independent'?{independentLegIds:new Set([leg.id])}:{}),
      })
    }catch(error){
      if(error instanceof Error&&/^TRANSITION_DIRECTION_/.test(error.message))fail('TRANSITION_RECONCILIATION_REQUIRED')
      throw error
    }
  }

  private async transitionLegacyFactUsing(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,
    fact:ExecutionFact,tx:SqlClient,commit=false){
    type Alias={sourceHash:string;canonicalFactId:string;event:ReturnType<typeof transitionEventSchema.parse>;obligationId:string}
    const executionKey=hash(['legacy-execution',fact.brokerExecutionId,fact.eventType])
    const sourceKey=hash(['legacy-source',fact.evidenceRef,fact.eventType])
    const aliases=await Promise.all([executionKey,sourceKey].map(key=>this.repository.entity<Alias>(principal.principalId,
      accountId,'transition-event-alias',key,tx)))
    for(const alias of aliases)if(alias&&alias.sourceHash!==hash(fact))fail('IDEMPOTENCY_CONFLICT')
    if(aliases[0]||aliases[1])return aliases[0]??aliases[1]
    const matches=await findTransitionExecutionFactsUsing(tx,{principalId:principal.principalId,accountId,
      eventType:fact.eventType,externalId:fact.brokerExecutionId,evidenceRef:fact.evidenceRef})
    if(!matches.length)return null
    if(matches.length!==1)fail('EVENT_IDENTITY_AMBIGUOUS')
    const {event,factId}=matches[0]
    if(event.eventType!=='fill'||fact.reservationId!==null||fact.legId!==null||fact.relatedFillId!==null
      ||fact.direction!=='sell'||fact.positionEffectPolicy!=='record_only'||!fact.snapshotIncludesExecution)
      fail('TRANSITION_RECONCILIATION_REQUIRED')
    const obligation=await this.repository.entity<TransitionObligation>(principal.principalId,accountId,'transition-obligation',event.obligationId,tx)
    if(!obligation||!transitionFillCovered(event,new Set(obligation.includedFillIds),obligation.events))fail('TRANSITION_RECONCILIATION_REQUIRED')
    if(obligation.assetId!==fact.instrumentId||event.quantity!==fact.quantity||event.gross!==fact.grossAmount
      ||event.fee===null||event.fee!==fact.feeAmount||event.tax!=='0'||event.occurredAt!==fact.occurredAt
      ||!ctx.snapshot||event.currency!==ctx.snapshot.currency||Date.parse(event.occurredAt)>Date.parse(ctx.snapshot.asOf))
      fail('SOURCE_IDENTITY_CONFLICT')
    const sources=this.factSources(ctx),trusted=this.sources.normalMode?sources.executionRefs:this.sources.verifiedArtifacts
    if(trusted.get(fact.evidenceRef)!==hash(fact))fail('EXECUTION_FACT_SOURCE_REQUIRED')
    const metadata=sources.instruments.get(fact.instrumentId)
    if(!metadata||metadata.market!==event.market||metadata.currency!==event.currency)fail('INSTRUMENT_METADATA_REQUIRED')
    const alias:Alias={sourceHash:hash(fact),canonicalFactId:factId,event,obligationId:obligation.id}
    if(commit)for(const key of [executionKey,sourceKey])await this.repository.put(tx,principal.principalId,accountId,'transition-event-alias',key,alias)
    return alias
  }

  private async validateIndependentFact(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,fact:ExecutionFact,tx:SqlClient){
    if(fact.eventType!=='fill'||fact.positionEffectPolicy!=='record_only'||!fact.snapshotIncludesExecution
      ||fact.reservationId!==null||fact.legId!==null||fact.relatedFillId!==null)fail('INDEPENDENT_FACT_SCOPE_REQUIRED')
    if(!ctx.snapshot)fail('ACCOUNT_INPUT_REQUIRED')
    const factId=hash([fact.brokerExecutionId,fact.eventType])
    const previous=await this.repository.entity<{sourceHash:string}>(principal.principalId,accountId,'execution-fact',factId,tx)
    if(previous){if(previous.sourceHash!==hash(fact))fail('IDEMPOTENCY_CONFLICT');return}
    if(await this.repository.entity(principal.principalId,accountId,'execution-source-row',hash([fact.evidenceRef,fact.eventType]),tx)
      ||await this.repository.hasExecutionSourceRow(principal.principalId,accountId,fact.evidenceRef,fact.eventType,tx))
      fail('ECONOMIC_FACT_ALREADY_RECORDED')
    if(await this.transitionLegacyFactUsing(principal,accountId,ctx,fact,tx))return
    if(Date.parse(fact.occurredAt)>Date.parse(ctx.snapshot.asOf)||Date.parse(fact.occurredAt)>this.clock().getTime())fail('EXECUTION_SNAPSHOT_RECONCILIATION_REQUIRED')
    const sources=accountFactSources(this.sources,principal.principalId,accountId,this.clock())
    if(sources.executionRefs.get(fact.evidenceRef)!==hash(fact))fail('EXECUTION_FACT_SOURCE_REQUIRED')
    const metadata=sources.instruments.get(fact.instrumentId)
    const holding=ctx.snapshot.holdings.find(row=>row.assetId===fact.instrumentId)
    if(!metadata||!holding||metadata.currency!==ctx.snapshot.currency||holding.currency!==metadata.currency
      ||holding.symbol!==metadata.symbol||holding.market!==metadata.market)fail('INSTRUMENT_METADATA_REQUIRED')
    if(fact.quantity===null||fact.grossAmount===null||fact.feeAmount===null
      ||units(fact.quantity,metadata.quantityScale)<=0n||units(fact.grossAmount,2)<=0n)fail('EXECUTION_INPUT_REQUIRED')
    units(fact.feeAmount,2)
    const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)
    if(reservations.some(row=>!['released','settled'].includes(row.status)&&row.legs.some(leg=>
      leg.instrumentId===fact.instrumentId&&leg.direction===fact.direction&&!row.cancelledLegs.includes(leg.id)
      &&units(row.filledQuantities[leg.id]??'0')<units(leg.quantity))))fail('RESERVATION_LINK_REQUIRED')
    if(ctx.cashCoverage?.rows.some(row=>row.coverageKind==='included_fill'&&row.eventId===fact.brokerExecutionId))fail('EXECUTION_ALREADY_COVERED')
  }

  private async applyExecution(principal: PlatformPrincipal, accountId: string, fact: ExecutionFact, tx: SqlClient, ctx: AccountContext) {
    if (!ctx.snapshot) fail('ACCOUNT_INPUT_REQUIRED')
    const beforeExecution=structuredClone(ctx)
    const factId = hash([fact.brokerExecutionId, fact.eventType])
    const previous = await this.repository.entity<{ sourceHash: string }>(principal.principalId, accountId, 'execution-fact', factId, tx)
    if (previous) {
      if (previous.sourceHash !== hash(fact)) fail('IDEMPOTENCY_CONFLICT')
      return this.result(principal, accountId, ctx, { fact: previous, reused: true })
    }
    const sourceRowKey=hash([fact.evidenceRef,fact.eventType])
    if(await this.repository.entity(principal.principalId,accountId,'execution-source-row',sourceRowKey,tx)
      ||await this.repository.hasExecutionSourceRow(principal.principalId,accountId,fact.evidenceRef,fact.eventType,tx))fail('ECONOMIC_FACT_ALREADY_RECORDED')
    if (Date.parse(fact.occurredAt) > this.clock().getTime()) fail('FUTURE_EXECUTION_FACT')
    if (fact.snapshotIncludesExecution !== (fact.positionEffectPolicy === 'record_only')) fail('POSITION_EFFECT_POLICY_MISMATCH')
    const transitionFact=await this.transitionLegacyFactUsing(principal,accountId,ctx,fact,tx,true)
    if(transitionFact)return this.result(principal,accountId,ctx,{fact:transitionFact,reused:true,sourceKind:'transition'})
    const boundReservation = fact.reservationId
      ? await this.repository.entity<Reservation>(principal.principalId, accountId, 'reservation', fact.reservationId, tx)
      : null
    await this.assertTransitionExecutionDirectionsUsing(principal,accountId,fact,tx)
    const boundInstrument = boundReservation?.instanceId === ctx.instanceId && boundReservation?.legs.some(leg =>
      leg.id === fact.legId && leg.instrumentId === fact.instrumentId && leg.direction === fact.direction)
      ? boundReservation.instruments?.find(instrument => instrument.instrumentId === fact.instrumentId) : undefined
    const factSources = this.factSources(ctx)
    if (this.sources.normalMode && !boundInstrument && factSources.executionRefs.get(fact.evidenceRef) !== hash(fact))
      fail('EXECUTION_FACT_SOURCE_REQUIRED')
    const metadata = boundInstrument ?? factSources.instruments.get(fact.instrumentId)
    if (!metadata || metadata.currency !== ctx.snapshot.currency) fail('INSTRUMENT_METADATA_REQUIRED')
    if (fact.quantity !== null) units(fact.quantity, metadata.quantityScale)
    if (fact.positionEffectPolicy === 'record_only') {
      if (fact.eventType !== 'fill') fail('RECORD_ONLY_REQUIRES_FILL')
      if(ctx.instanceId&&fact.reservationId){
        const reservation=boundReservation
        if(!reservation||reservation.instanceId!==ctx.instanceId||!fact.legId)fail('INSTANCE_SCOPE_MISMATCH')
        const row=ctx.cashCoverage?.snapshotId===ctx.snapshot.snapshotId?ctx.cashCoverage.rows.find(r=>r.reservationId===reservation.id&&r.legId===fact.legId&&r.coverageKind==='included_fill'&&r.eventId===fact.brokerExecutionId):null
        const leg=reservation.legs.find(l=>l.id===fact.legId)
        if(!row||!leg||leg.instrumentId!==fact.instrumentId||leg.direction!==fact.direction||row.coveredQuantity!==fact.quantity
          ||row.coveredGross!==fact.grossAmount||row.coveredFee!==fact.feeAmount||row.occurredAt!==fact.occurredAt)fail('EXECUTION_COVERAGE_REQUIRED')
        if(ctx.cashCoverage!.consumedFillIds.includes(row.eventId))fail('EXECUTION_ALREADY_COVERED')
        const filled=units(reservation.filledQuantities[leg.id]??'0')+units(row.coveredQuantity)
        if(filled>units(leg.quantity))fail('EXECUTION_QUANTITY_EXCEEDED')
        if(leg.direction==='buy'){
          const used=units(row.coveredGross,2)+units(row.coveredFee,2)
          if(used>units(reservation.remainingCashByLeg[leg.id],2))fail('EXECUTION_AMOUNT_EXCEEDED')
          reservation.remainingCashByLeg[leg.id]=decimal(units(reservation.remainingCashByLeg[leg.id],2)-used,2)
          reservation.remainingCash=decimal(units(reservation.remainingCash,2)-used,2)
        }
        reservation.filledQuantities[leg.id]=decimal(filled)
        if(leg.direction==='buy'&&filled===units(leg.quantity)&&ctx.instanceId)this.releaseUnusedBuyBudget(ctx,reservation,leg.id)
        reservation.appliedFillIds.push(factId)
        reservation.snapshotIncludedFillIds??=[];reservation.snapshotIncludedFillIds.push(factId)
        reservation.status='partial';ctx.cashCoverage!.consumedFillIds.push(row.eventId)
        await this.repository.put(tx,principal.principalId,accountId,'reservation',reservation.id,reservation)
      }
    } else {
      if (!fact.reservationId || !fact.legId) fail('RESERVATION_REQUIRED')
      const reservation = boundReservation
      if (!reservation || ['released', 'settled'].includes(reservation.status)) fail('RESERVATION_NOT_ACTIVE')
      const leg = reservation.legs.find(row => row.id === fact.legId)
      if (!leg || leg.instrumentId !== fact.instrumentId || leg.direction !== fact.direction) fail('EXECUTION_LEG_MISMATCH')
      if (Date.parse(fact.occurredAt) < Date.parse(reservation.createdAt)) fail('EXECUTION_BEFORE_PLAN')
      if (reservation.cancelledLegs.includes(leg.id) && (fact.eventType === 'submitted' || fact.eventType === 'fill')) fail('LEG_ALREADY_CANCELLED')
      if(ctx.instanceId&&fact.eventType==='fill'&&ctx.cashCoverage?.rows.some(r=>r.reservationId===reservation.id&&r.legId===leg.id&&r.coverageKind==='included_fill'&&r.eventId===fact.brokerExecutionId))fail('SNAPSHOT_ALREADY_COVERS_EXECUTION')
      if(ctx.instanceId&&fact.eventType==='fill'&&Date.parse(fact.occurredAt)<=Date.parse(ctx.snapshot.asOf))fail('EXECUTION_SNAPSHOT_RECONCILIATION_REQUIRED')
      if (fact.eventType === 'submitted') {reservation.status = 'submitted';reservation.submittedLegs??=[];if(!reservation.submittedLegs.includes(leg.id))reservation.submittedLegs.push(leg.id)}
      else if (fact.eventType === 'cancel') {
        if (!reservation.cancelledLegs.includes(leg.id)) reservation.cancelledLegs.push(leg.id)
        const coverage=ctx.instanceId?ctx.cashCoverage?.rows.find(row=>row.reservationId===reservation.id&&row.legId===leg.id&&row.coverageKind==='open_order'):undefined
        if(coverage){
          if(leg.direction==='buy')this.retainFrozenRelease(ctx,reservation,leg.id,coverage.brokerOrderId,units(coverage.coveredGross,2)+units(coverage.coveredFee,2),fact)
          ctx.cashCoverage!.rows=ctx.cashCoverage!.rows.filter(row=>row!==coverage)
          ctx.snapshot.pendingOrders=ctx.snapshot.pendingOrders.filter(order=>order.orderId!==coverage.brokerOrderId)
        }
        const pending=(ctx.cashCoverage?.pendingReleases??[]).filter(row=>row.reservationId===reservation.id&&row.legId===leg.id)
          .reduce((sum,row)=>sum+units(row.amount,2),0n)
        const remaining=units(reservation.remainingCashByLeg[leg.id],2)
        if(pending>remaining)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
        reservation.remainingCash = decimal(units(reservation.remainingCash, 2)-remaining+pending,2)
        reservation.remainingCashByLeg[leg.id] = decimal(pending,2)
        reservation.submittedLegs=reservation.submittedLegs?.filter(id=>id!==leg.id)
        reservation.status = Object.keys(reservation.filledQuantities).length ? 'partial' : reservation.submittedLegs?.length?'submitted':'active'
      }
      else if (fact.eventType === 'fill') {
        if (fact.quantity === null || fact.grossAmount === null || fact.feeAmount === null) fail('EXECUTION_INPUT_INSUFFICIENT')
        const quantity = units(fact.quantity), gross = units(fact.grossAmount, 2), fee = units(fact.feeAmount, 2)
        if (quantity <= 0n || gross <= 0n) fail('EXECUTION_AMOUNT_INVALID')
        const filled = units(reservation.filledQuantities[leg.id] ?? '0') + quantity
        if (filled > units(leg.quantity)) fail('EXECUTION_QUANTITY_EXCEEDED')
        const openCoverage=ctx.instanceId&&ctx.cashCoverage?.snapshotId===ctx.snapshot.snapshotId
          ?ctx.cashCoverage.rows.find(r=>r.reservationId===reservation.id&&r.legId===leg.id&&r.coverageKind==='open_order'):undefined
        let coveredGrossUse=gross,coveredFeeUse=fee
        let holding = ctx.snapshot.holdings.find(row => row.assetId === fact.instrumentId && (!leg.holdingId || row.holdingId === leg.holdingId))
        if (fact.direction === 'buy') {
          if (gross + fee > units(reservation.remainingCashByLeg[leg.id], 2)) fail('EXECUTION_AMOUNT_EXCEEDED')
          if(openCoverage){
            const coveredQuantity=units(openCoverage.coveredQuantity)
            if(quantity>coveredQuantity||coveredQuantity===0n)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
            coveredGrossUse=units(openCoverage.coveredGross,2)*quantity/coveredQuantity
            coveredFeeUse=quantity===coveredQuantity?units(openCoverage.coveredFee,2):fee
            if(coveredFeeUse>units(openCoverage.coveredFee,2))fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
            if(gross+fee>coveredGrossUse+coveredFeeUse)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
            if(ctx.snapshot.cash.frozenAmount===null||units(ctx.snapshot.cash.frozenAmount,2)<gross+fee)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
            ctx.snapshot.cash.frozenAmount=decimal(units(ctx.snapshot.cash.frozenAmount,2)-gross-fee,2)
            this.retainFrozenRelease(ctx,reservation,leg.id,openCoverage.brokerOrderId,coveredGrossUse+coveredFeeUse-gross-fee,fact)
          }else{
            if(ctx.snapshot.cash.availableAmount===null||gross+fee>units(ctx.snapshot.cash.availableAmount,2))fail('EXECUTION_AMOUNT_EXCEEDED')
            ctx.snapshot.cash.availableAmount=decimal(units(ctx.snapshot.cash.availableAmount,2)-gross-fee,2)
          }
          reservation.remainingCash = decimal(units(reservation.remainingCash, 2) - gross - fee, 2)
          reservation.remainingCashByLeg[leg.id] = decimal(units(reservation.remainingCashByLeg[leg.id], 2) - gross - fee, 2)
          if (!holding) {
            const evidence = this.sources.evidence.get(this.evidenceKey(ctx))
            const instrument = reservation.instruments?.find(row=>row.instrumentId===fact.instrumentId)??evidence?.instruments.find(row => row.instrumentId === fact.instrumentId)
            if (!instrument) fail('BUY_HOLDING_IDENTITY_REQUIRED')
            holding = { holdingId: randomUUID(), version: 0, assetId: instrument.instrumentId, symbol: instrument.symbol,
              market: instrument.market, currency: instrument.currency, quantity: '0', sellableQuantity: '0', frozenQuantity: '0',
              costAmount: null, sourceRef: fact.evidenceRef, asOf: fact.occurredAt }
            ctx.snapshot.holdings.push(holding)
          }
          holding.quantity = decimal(units(holding.quantity) + quantity)
          if(ctx.instanceId&&holding.costAmount!==null)holding.costAmount=decimal(units(holding.costAmount,2)+gross+fee,2)
          holding.frozenQuantity = holding.frozenQuantity === null ? null : decimal(units(holding.frozenQuantity) + quantity)
          if (!ctx.assignment) fail('ASSIGNMENT_REQUIRED')
          let slice = ctx.assignment.allocations.find(row => row.holdingId === holding!.holdingId && row.strategyKey === ctx.policy!.strategyKey && row.basketId === ctx.policy!.basketId)
          if (!slice) {
            slice = { sliceId: randomUUID(), holdingId: holding.holdingId, accountId, basketId: ctx.policy!.basketId,
              strategyKey: ctx.policy!.strategyKey, allocatedQuantity: '0', expectedHoldingVersion: holding.version, sourceRef: fact.evidenceRef }
            ctx.assignment.allocations.push(slice)
          }
          slice.allocatedQuantity = decimal(units(slice.allocatedQuantity) + quantity)
        } else {
          if (!holding || holding.sellableQuantity === null || quantity > units(holding.sellableQuantity) || gross < fee) fail('EXECUTION_SHARE_LIMIT')
          holding.quantity = decimal(units(holding.quantity) - quantity)
          if(ctx.instanceId)holding.costAmount=null // Cost-lot method is not inferred from a sell observation.
          holding.sellableQuantity = decimal(units(holding.sellableQuantity) - quantity)
          if (ctx.snapshot.cash.inTransitAmount === null) fail('SETTLEMENT_INPUT_REQUIRED')
          ctx.snapshot.cash.inTransitAmount = decimal(units(ctx.snapshot.cash.inTransitAmount, 2) + gross - fee, 2)
          const slice = ctx.assignment?.allocations.find(row => row.sliceId === leg.allocationSliceId && row.holdingId === holding!.holdingId
            && row.strategyKey === ctx.policy!.strategyKey && row.basketId === ctx.policy!.basketId)
          if (!slice || units(slice.allocatedQuantity) < quantity) fail('EXECUTION_SLICE_LIMIT')
          slice.allocatedQuantity = decimal(units(slice.allocatedQuantity) - quantity)
        }
        if (holding) { holding.version++; if (ctx.assignment) for (const slice of ctx.assignment.allocations.filter(row => row.holdingId === holding!.holdingId)) slice.expectedHoldingVersion = holding.version }
        if(openCoverage){
          if(quantity>units(openCoverage.coveredQuantity)||coveredGrossUse>units(openCoverage.coveredGross,2)||coveredFeeUse>units(openCoverage.coveredFee,2))fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
          openCoverage.coveredQuantity=decimal(units(openCoverage.coveredQuantity)-quantity)
          openCoverage.coveredGross=decimal(units(openCoverage.coveredGross,2)-coveredGrossUse,2)
          openCoverage.coveredFee=decimal(units(openCoverage.coveredFee,2)-coveredFeeUse,2)
          const order=ctx.snapshot.pendingOrders.find(o=>o.orderId===openCoverage.brokerOrderId)
          if(!order)fail('CASH_COVERAGE_ORDER_MISMATCH')
          order.quantity=openCoverage.coveredQuantity
          order.amount=decimal(units(openCoverage.coveredGross,2)+units(openCoverage.coveredFee,2),2)
          if(units(openCoverage.coveredQuantity)===0n){
            if(units(order.amount,2)!==0n)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
            ctx.snapshot.pendingOrders=ctx.snapshot.pendingOrders.filter(o=>o.orderId!==order.orderId)
            ctx.cashCoverage!.rows=ctx.cashCoverage!.rows.filter(r=>r!==openCoverage)
          }
        }
        reservation.filledQuantities[leg.id] = decimal(filled)
        if(leg.direction==='buy'&&filled===units(leg.quantity)&&ctx.instanceId)this.releaseUnusedBuyBudget(ctx,reservation,leg.id)
        reservation.appliedFillIds.push(factId)
        reservation.status = 'partial'; ctx.sliceVersion++
      } else {
        // Settlement needs an explicit matching fill; never infer it from a timeout.
        if (!fact.quantity || !fact.grossAmount || fact.feeAmount === null || !fact.relatedFillId) fail('SETTLEMENT_INPUT_REQUIRED')
        const fillId = hash([fact.relatedFillId, 'fill'])
        const fill = await this.repository.entity<ExecutionFact>(principal.principalId, accountId, 'execution-fact', fillId, tx)
        const coveredRecordOnly=Boolean(ctx.instanceId&&fill?.positionEffectPolicy==='record_only'&&fill.snapshotIncludesExecution
          &&reservation.snapshotIncludedFillIds?.includes(fillId))
        if (!fill || (!coveredRecordOnly&&(fill.positionEffectPolicy !== 'apply' || fill.snapshotIncludesExecution)) || !reservation.appliedFillIds.includes(fillId)
            || fill.eventType !== 'fill' || fill.reservationId !== reservation.id || fill.legId !== leg.id
            || fill.quantity !== fact.quantity || fill.grossAmount !== fact.grossAmount || fill.feeAmount !== fact.feeAmount
            || Date.parse(fill.occurredAt) > Date.parse(fact.occurredAt)) fail('SETTLEMENT_FILL_MISMATCH')
        if (await this.repository.entity(principal.principalId, accountId, 'settled-fill', fillId, tx)) fail('SETTLEMENT_ALREADY_RECORDED')
        if (units(reservation.filledQuantities[leg.id] ?? '0') < units(fact.quantity)) fail('SETTLEMENT_WITHOUT_FILL')
        if (units(reservation.settledQuantities[leg.id] ?? '0') + units(fact.quantity) > units(reservation.filledQuantities[leg.id] ?? '0')) fail('SETTLEMENT_QUANTITY_EXCEEDED')
        const gross = units(fact.grossAmount, 2), fee = units(fact.feeAmount, 2)
        if (gross < fee || ctx.snapshot.cash.availableAmount === null || ctx.snapshot.cash.inTransitAmount === null) fail('SETTLEMENT_INPUT_REQUIRED')
        if (fact.direction === 'sell') {
          if (units(ctx.snapshot.cash.inTransitAmount, 2) < gross - fee) fail('SETTLEMENT_AMOUNT_EXCEEDED')
          ctx.snapshot.cash.inTransitAmount = decimal(units(ctx.snapshot.cash.inTransitAmount, 2) - gross + fee, 2)
          ctx.snapshot.cash.availableAmount = decimal(units(ctx.snapshot.cash.availableAmount, 2) + gross - fee, 2)
        } else {
          const holding = ctx.snapshot.holdings.find(row => row.assetId === fact.instrumentId)!
          if (holding.sellableQuantity === null || holding.frozenQuantity === null || units(holding.frozenQuantity) < units(fact.quantity)) fail('SETTLEMENT_SHARE_LIMIT')
          holding.frozenQuantity = decimal(units(holding.frozenQuantity) - units(fact.quantity))
          holding.sellableQuantity = decimal(units(holding.sellableQuantity) + units(fact.quantity))
        }
        reservation.settledQuantities[leg.id] = decimal(units(reservation.settledQuantities[leg.id] ?? '0') + units(fact.quantity))
        await this.repository.put(tx, principal.principalId, accountId, 'settled-fill', fillId, { settlementId: fact.brokerExecutionId })
      }
      if (reservation.legs.every(row => (reservation.cancelledLegs.includes(row.id) || units(reservation.filledQuantities[row.id] ?? '0') === units(row.quantity))
          && units(reservation.settledQuantities[row.id] ?? '0') === units(reservation.filledQuantities[row.id] ?? '0'))
          &&!ctx.cashCoverage?.pendingReleases?.some(row=>row.reservationId===reservation.id)) {
        reservation.status = Object.keys(reservation.filledQuantities).length ? 'settled' : 'released'; reservation.remainingCash = '0'
      }
      await this.repository.put(tx, principal.principalId, accountId, 'reservation', reservation.id, reservation)
      ctx.snapshotVersion++
      ctx.snapshot.sourceSetSha256 = hash([ctx.snapshot.sourceSetSha256, hash(fact)])
      if(ctx.factCoverage)ctx.factCoverage={...ctx.factCoverage,sourceSetSha256:ctx.snapshot.sourceSetSha256}
      if(!ctx.instanceId)await this.retainTransferCoverageUsing(principal,accountId,tx,beforeExecution,ctx)
      if(!ctx.instanceId)await this.repository.put(tx, principal.principalId, accountId, 'snapshot-history', `${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`, { ...structuredClone(ctx), revision: ctx.revision + 1 })
    }
    const value = { ...fact, principalId: principal.principalId, accountId, sourceHash: hash(fact), recordedAt: this.clock().toISOString() }
    await saveAccountExecutionFactUsing(tx, { principalId: principal.principalId, accountId, executionId: factId, value })
    await this.repository.put(tx,principal.principalId,accountId,'execution-source-row',sourceRowKey,{factId,sourceHash:hash(fact)})
    return this.result(principal, accountId, ctx, { fact: value, context: ctx })
  }

  private releaseUnusedBuyBudget(ctx:AccountContext,reservation:Reservation,legId:string){
    const pending=(ctx.cashCoverage?.pendingReleases??[]).filter(row=>row.reservationId===reservation.id&&row.legId===legId)
      .reduce((sum,row)=>sum+units(row.amount,2),0n)
    const remaining=units(reservation.remainingCashByLeg[legId],2)
    if(pending>remaining)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
    reservation.remainingCash=decimal(units(reservation.remainingCash,2)-remaining+pending,2)
    reservation.remainingCashByLeg[legId]=decimal(pending,2)
  }

  private retainFrozenRelease(ctx:AccountContext,reservation:Reservation,legId:string,brokerOrderId:string,amount:bigint,fact:ExecutionFact){
    if(amount===0n)return
    if(!ctx.cashCoverage||!reservation.instanceId)fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
    ctx.cashCoverage.pendingReleases??=[]
    ctx.cashCoverage.pendingReleases.push({reservationId:reservation.id,legId,instanceId:reservation.instanceId,brokerOrderId,
      amount:decimal(amount,2),occurredAt:fact.occurredAt,evidenceRef:fact.evidenceRef})
  }

  private async assertSnapshotWatermark(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,snapshot:Snapshot,tx:SqlClient){
    if(!ctx.snapshot||ctx.snapshot.sourceSetSha256===snapshot.sourceSetSha256)return
    const facts=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    if(facts.some(fact=>compareTransitionCashInstants(fact.occurredAt,snapshot.asOf)>0))fail('SNAPSHOT_BEFORE_CONFIRMED_FACT')
  }

  async close() { for (const timer of this.scheduled.values()) clearTimeout(timer); this.scheduled.clear(); await this.captureReader?.close();await Promise.allSettled(this.inFlight) }
  private captureReader:ScopedCaptureReader|null=null
  configureCaptureExtractor(extractor:CaptureExtractor,timeoutMs:number=captureLimits.timeoutMs){
    if(this.captureReader)fail('CAPTURE_EXTRACTOR_ALREADY_FIXED')
    if(extractor.kind==='synthetic_control'&&(this.inputKind!=='synthetic_control'||process.env.FAMS_PLATFORM_CANDIDATE!=='1'
      ||process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1'))fail('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
    this.captureReader=new ScopedCaptureReader(extractor,timeoutMs)
  }
  captureStatus(){
    const extractor=this.captureReader?.extractor
    return {configured:Boolean(extractor),extractorId:extractor?.id??null,label:extractor?.label??null,kind:extractor?.kind??null,
      consentRequiredPerFile:true,apiMaxBytes:captureLimits.apiBytes,mcpMaxBytes:captureLimits.mcpBytes,timeoutMs:this.captureReader?.timeoutMs??captureLimits.timeoutMs,
      privateImagePersistence:false}
  }
  async prepareCapture(principal:PlatformPrincipal,raw:unknown,transport:'api'|'mcp'='api',signal?:AbortSignal){
    const input=captureSchema.parse(raw)
    this.authorize(principal,input.accountId)
    if(!this.captureReader)fail('CAPTURE_NOT_CONFIGURED')
    const ctx=await this.repository.read(principal.principalId,input.accountId)
    if(Date.parse(input.asOf)>this.clock().getTime())fail('FUTURE_ACCOUNT_FACT')
    if(ctx.snapshot&&(ctx.snapshot.accountGroup!==input.accountGroup||ctx.snapshot.currency!==input.currency))fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
    if(ctx.snapshot&&Date.parse(input.asOf)<Date.parse(ctx.snapshot.asOf))fail('STALE_ACCOUNT_SNAPSHOT')
    const output=await this.captureReader.read(principal.principalId,input,transport,signal)
    if((await this.repository.read(principal.principalId,input.accountId)).revision!==ctx.revision)fail('VERSION_CONFLICT')
    const prepared=output.factsRows.length?prepareFactsIntake(ctx,principal.principalId,{
      accountId:input.accountId,accountGroup:input.accountGroup,currency:input.currency,asOf:input.asOf,
      sourceKind:'capture_extraction',sourceRef:input.sourceRef,sourceSha256:input.sourceSha256,rows:output.factsRows,
    },this.clock()):null
    const executionDrafts=output.executionRows.map(row=>{
      const text=(key:string)=>typeof row.fields[key]==='string'||typeof row.fields[key]==='number'?String(row.fields[key]):undefined
      const matching=(ctx.snapshot?.holdings??[]).filter(h=>h.symbol===text('symbol')&&(text('market')===undefined||h.market===text('market')))
      const instrumentId=text('instrumentId')??(matching.length===1?matching[0].assetId:undefined)
      const eventType=text('eventType'),direction=text('direction')
      return {rowIndex:row.rowIndex,initialValues:{reservationId:text('reservationId')??null,legId:text('legId')??null,
        brokerExecutionId:text('brokerExecutionId'),instrumentId,eventType:['submitted','fill','cancel','settled'].includes(eventType??'')?eventType:undefined,
        direction:['buy','sell'].includes(direction??'')?direction:undefined,quantity:text('quantity')??null,grossAmount:text('grossAmount')??null,
        feeAmount:text('feeAmount')??null,occurredAt:text('occurredAt'),relatedFillId:text('relatedFillId')??null,
        evidenceRef:`${input.sourceRef}#sha256=${input.sourceSha256};execution:${row.rowIndex}`},
        requiresExplicitEffectConfirmation:true}
    })
    return {schemaVersion:'fams.capture-preparation.v1',readOnly:true,principalId:principal.principalId,accountId:input.accountId,
      preparationKey:hash({principalId:principal.principalId,accountId:input.accountId,revision:ctx.revision,sourceSha256:input.sourceSha256,
        sourceRef:input.sourceRef,asOf:input.asOf,extractorId:input.extractorId,output}),
      sourceKind:'capture_extraction',sourceRef:input.sourceRef,sourceSha256:input.sourceSha256,snapshotDraft:prepared?.snapshotDraft??null,
      issues:prepared?.issues??[],executionDrafts,extractor:this.captureStatus(),baseRevision:ctx.revision,planningQualificationGranted:false}
  }

  private async ppCapacity(principal: PlatformPrincipal, accountId: string,
    ctx: AccountContext, pp: VerifiedPpStage, requests: PpPurchaseRequest[], reservations: Reservation[],
    tx: SqlClient, knownFacts?: ExecutionFact[]) {
    const maintenance = await this.reservationMaintenance(principal, accountId, ctx, reservations, tx)
    const expired = new Set(maintenance.expiredUnsubmittedIds)
    const active = reservations.filter(row => !expired.has(row.id))
    const cash = sharedCash(ctx.snapshot, active, undefined, ctx.cashCoverage)
    const rawRunIds = [...new Set(active.filter(row => !row.ppPurchases && !row.boundPolicy).map(row => row.runId))]
    const historicalPp = new Set<string>()
    for (const id of rawRunIds) {
      const run = await this.repository.entity<PlatformRun>(principal.principalId, accountId, 'run', id, tx)
      if (run?.strategyKey === 'permanent_portfolio') historicalPp.add(id)
    }
    const facts = knownFacts ?? await this.repository.entities<ExecutionFact>(principal.principalId, accountId, 'execution-fact', tx)
    return validatePpPurchases(ctx, pp, requests, active, facts, this.clock(),
      units(cash.reservedAmount, 2) - units(cash.coveredReservedAmount, 2), historicalPp)
  }

  private factSources(ctx: AccountContext) {
    return accountFactSources(this.sources, ctx.snapshot?.principalId ?? '', ctx.snapshot?.accountId ?? '', this.clock(),
      ctx.instanceId, ctx.policy?.policyHash)
  }

  private rolePolicySources(ctx: AccountContext, raw: unknown) {
    if (!this.sources.normalMode) return this.sources.verifiedArtifacts
    const input = roleAllocationSchema.parse(raw)
    const verified = new Map<string, string>(), refused = new Set<string>()
    for (const row of input.rows) {
      if (!row.policyRef) continue
      const slice = ctx.managedSlices?.find(slice => slice.sliceId === row.managedSliceId && slice.holdingId === row.holdingId)
      const owner = slice && ctx.instances?.[slice.instanceId]
      const scoped = owner ? this.factSources({ ...ctx, instanceId: owner.instanceId, policy: owner.policy }) : this.factSources(ctx)
      const digest = scoped.verifiedArtifacts.get(row.policyRef)
      if (digest !== row.policySha256) refused.add(row.policyRef)
      else verified.set(row.policyRef, digest)
    }
    for (const ref of refused) verified.delete(ref)
    return verified
  }

  private evidenceKey(ctx: AccountContext) { return planningEvidenceKey(ctx) }

  private async reservationMaintenance(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,reservations:Reservation[],tx:SqlClient=this.repository.db,
    at=this.clock().toISOString()){
    const expiredUnsubmittedIds:string[]=[],externalObligationIds:string[]=[]
    for(const reservation of reservations){
      if(['released','settled'].includes(reservation.status))continue
      const external=reservation.status!=='active'||!Array.isArray(reservation.submittedLegs)||reservation.submittedLegs.length>0
        ||Object.values(reservation.filledQuantities).some(q=>units(q)>0n)
        ||Boolean(ctx.cashCoverage?.pendingReleases?.some(row=>row.reservationId===reservation.id))
        ||Boolean(ctx.cashCoverage?.rows.some(row=>row.reservationId===reservation.id&&row.coverageKind==='open_order'
          &&(units(row.coveredQuantity)>0n||units(row.coveredGross,2)+units(row.coveredFee,2)>0n)))
      if(external){externalObligationIds.push(reservation.id);continue}
      if(!reservation.instanceId)continue
      const deadline=reservation.expiresAt??(await this.repository.entity<PlatformRun>(principal.principalId,accountId,'run',reservation.runId,tx))?.expiresAt
      if(deadline&&Date.parse(deadline)<=Date.parse(at))expiredUnsubmittedIds.push(reservation.id)
    }
    return {expiredUnsubmittedIds,externalObligationIds,expiredUnsubmittedCount:expiredUnsubmittedIds.length,
      status:expiredUnsubmittedIds.length?'expired_waiting_for_maintenance':'no_expired_unsubmitted',readOnly:true}
  }

  private async expireUnsubmitted(principal:PlatformPrincipal,accountId:string,ctx:AccountContext,reservations:Reservation[],tx:SqlClient,persist=true,
    at=this.clock().toISOString()){
    const summary=await this.reservationMaintenance(principal,accountId,ctx,reservations,tx,at)
    for(const id of summary.expiredUnsubmittedIds){
      const reservation=reservations.find(row=>row.id===id)!
      reservation.status='released';reservation.remainingCash='0';reservation.releasedReason='expired_unsubmitted'
      for(const legId of Object.keys(reservation.remainingCashByLeg))reservation.remainingCashByLeg[legId]='0'
      if(persist)await this.repository.put(tx,principal.principalId,accountId,'reservation',id,reservation)
    }
    return summary.expiredUnsubmittedIds
  }

  private async managedChange(principal:PlatformPrincipal,accountId:string,tx:SqlClient,before:AccountContext,
    next:ManagedSlice[],at:string,reason:string){
    const history=await this.repository.entities<ManagedInterval>(principal.principalId,accountId,'managed-slice-interval',tx)
    const change=planManagedReplacement(before,next,at,reason,history)
    for(const interval of change.closed)await this.repository.put(tx,principal.principalId,accountId,'managed-slice-interval',interval.id,interval)
    return change.next
  }

  async getAccountHistoryV2(principal:PlatformPrincipal,accountId:string,kind:'assignment'|'holding',limit=20,cursor:string|null=null,instanceId?:string){
    this.authorize(principal,accountId)
    if(!['assignment','holding'].includes(kind))fail('HISTORY_KIND_INVALID')
    const rows=kind==='assignment'
      ?(await this.repository.entities<ManagedInterval>(principal.principalId,accountId,'managed-slice-interval')).filter(row=>!instanceId||row.instanceId===instanceId)
      :await this.repository.entities<HoldingArchive>(principal.principalId,accountId,'holding-archive')
    const page=historyPage<ManagedInterval|HoldingArchive>(rows,hash(['account-history-v2',principal.principalId,accountId,kind,instanceId??null]),limit,cursor)
    const ctx=await this.repository.read(principal.principalId,accountId)
    return this.result(principal,accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:instanceId??null,
      basketId:null,strategyKey:null,releaseId:null,policyVersion:null,historyKind:kind,rows:page.runs,nextCursor:page.nextCursor})
  }

  private async validateCoverage(principal:PlatformPrincipal,snapshot:Snapshot,rows:CashCoverage['rows'],reservations:Reservation[],tx:SqlClient){
    const aliases=await this.repository.entities<{brokerOrderId?:string}>(principal.principalId,snapshot.accountId,'transition-event-alias',tx)
    for(const row of rows)if(row.brokerOrderId&&await this.repository.entity(principal.principalId,snapshot.accountId,
      'transition-event-alias',hash(['broker-order',row.brokerOrderId]),tx)
      ||row.brokerOrderId&&aliases.some(alias=>alias.brokerOrderId===row.brokerOrderId))fail('BROKER_ORDER_IDENTITY_CONFLICT')
    const owners=await this.repository.entities<CoverageOrderOwner>(principal.principalId,snapshot.accountId,'broker-order-owner',tx)
    validateCashCoverage(snapshot,rows,reservations,new Map(owners.map(owner=>[owner.brokerOrderId,owner])))
    const previous=await this.repository.read(principal.principalId,snapshot.accountId,tx)
    for(const pending of previous.cashCoverage?.pendingReleases??[]){
      if(!rows.some(row=>row.coverageKind==='uncovered'&&row.reservationId===pending.reservationId&&row.legId===pending.legId
        &&row.instanceId===pending.instanceId&&row.brokerOrderId===pending.brokerOrderId&&Date.parse(row.occurredAt)>=Date.parse(pending.occurredAt)))
        fail('FROZEN_RELEASE_RECONCILIATION_REQUIRED')
    }
  }

  async prepareIntake(principal: PlatformPrincipal, raw: unknown) {
    const input = intakeSchema.parse(raw)
    this.authorize(principal, input.accountId)
    const ctx = await this.repository.read(principal.principalId, input.accountId)
    return prepareFactsIntake(ctx, principal.principalId, input, this.clock())
  }

  async getContextV2(principal: PlatformPrincipal, accountId: string, instanceId?: string) {
    this.authorize(principal, accountId)
    return this.restrictOutputUsing(principal,await this.repository.transaction(tx=>this.snapshotReader(tx).getContextV2Using(principal,accountId,instanceId)))
  }

  private async getContextV2Using(principal: PlatformPrincipal, accountId: string, instanceId?: string) {
    const ctx = await this.repository.read(principal.principalId, accountId)
    const reservations = await this.repository.entities<Reservation>(principal.principalId, accountId, 'reservation')
    const reservationMaintenance=await this.reservationMaintenance(principal,accountId,ctx,reservations)
    // A retired instance stays readable: the facts that were accepted under it are
    // still recorded against it. Only a live instance may plan.
    const instanceRows = instanceId === undefined ? [] : listInstances(ctx, principal.principalId, accountId)
      .filter(row => row.instanceId === instanceId)
    const instance = instanceId === undefined ? null
      : (instanceRows.find(row => !row.retired) ?? instanceRows[0] ?? null)
    if (instanceId !== undefined && !instance) fail('INSTANCE_NOT_FOUND')
    const view = instance ? instanceView(ctx, instance) : ctx
    const assignmentHistory=await this.getAccountHistoryV2(principal,accountId,'assignment',20,null,instanceId)
    const holdingHistory=await this.getAccountHistoryV2(principal,accountId,'holding')
    const intervals=await this.repository.entities<ManagedInterval>(principal.principalId,accountId,'managed-slice-interval')
    const ledgers=await this.repository.entities<PerformanceLedger>(principal.principalId,accountId,'performance-ledger')
    const performance=performanceProjection(ctx,intervals,ledgers)
    const series=ctx.activeSeriesId?await this.repository.entity<PerformanceSeriesState>(principal.principalId,accountId,'performance-series',ctx.activeSeriesId):null
    const seriesDay=(instant:string|undefined)=>{
      if(!instant||!Number.isFinite(Date.parse(instant)))return null
      const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'})
        .formatToParts(new Date(instant))
      const value=Object.fromEntries(parts.map(part=>[part.type,part.value]))
      return `${value.year}-${value.month}-${value.day}`
    }
    const observed=series?.packet.valuations.map(row=>row.timestamp).sort((a,b)=>Date.parse(a)-Date.parse(b))??[]
    const seriesStart=seriesDay(series?.packet.endpointMapping.start?.instant??observed[0])
    const seriesEnd=seriesDay(series?.packet.endpointMapping.end?.instant??observed[observed.length-1])
    const parentPlans=await this.repository.entities<CoordinatedParent>(principal.principalId,accountId,'coordinated-plan')
    const coordinatedPlans=parentPlans.filter(parent=>!instanceId||parent.request.runRefs.some(ref=>ref.instanceId===instanceId)
      ||parent.coordination.legs.some(leg=>leg.instanceId===instanceId)).slice(0,20)
      .map(parent=>({...parent,reservations:reservations.filter(row=>row.parentPlanId===parent.id&&(!instanceId||row.instanceId===instanceId)).map(publicReservation)}))
    const consumedRuns=new Set(parentPlans.filter(parent=>parent.decision!=='rejected').flatMap(parent=>parent.request.runRefs.map(ref=>ref.runId)))
    const coordinationRuns=(await this.repository.entities<PlatformRun>(principal.principalId,accountId,'run'))
      .filter(run=>run.instanceId&&run.status==='succeeded'&&!run.decisionStatus&&!consumedRuns.has(run.id))
      .slice(0,20).map(run=>({runId:run.id,instanceId:run.instanceId!,strategyKey:run.strategyKey,
        completedAt:run.completedAt,expiresAt:run.expiresAt}))
    const coordinationLegacy=[...(this.sources.legacyManualPlans??new Map()).entries()]
      .filter(([,source])=>source.allowedAccounts.includes(accountId)&&source.payload.accountId===accountId)
      .map(([ref,source])=>({ref,sha256:source.payloadHash,instanceId:source.payload.instanceId,
        sourcePlanId:source.payload.sourcePlanId,roleId:source.payload.roleId,expiresAt:source.expiresAt}))
    const globalBudgets=await this.strategyBudgets(principal)
    const evaluation=instance?await this.evaluateInstancePlanning(principal,view,ctx,this.repository.db,globalBudgets):null
    const requiredCoverage=this.sources.knownAccounts?.get(principal.principalId)?.has(accountId)??false
    const accountRisk=projectAccountRisk(ctx,this.clock(),requiredCoverage)
    const coverageComplete=hasCompleteFactCoverage(ctx)
    const allInstances=listInstances(ctx,principal.principalId,accountId)
    const strategyStates=researchKeys.map(strategyKey=>({strategyKey,
      implementation:strategyKey==='permanent_portfolio'||strategyKey==='industry_etf_rotation_cn'?'supported':'research_only',
      instances:allInstances.filter(row=>row.strategyKey===strategyKey).map(row=>({instanceId:row.instanceId,basketId:row.basketId,
        releaseId:row.policy.releaseId,policyVersion:row.policyVersion,policyState:row.retired?'retired':'configured',
        qualification:row.instanceId===instanceId?(evaluation?.evidence?'fixed_evidence_loaded':'unverified'):'not_evaluated',
        accountApplicability:{status:row.instanceId!==instanceId?'not_evaluated':row.retired?'not_ready':!evaluation?.evidence?'unverified':evaluation.blockers.length?'not_ready':'applicable',
          blockers:row.instanceId===instanceId?[...new Set([...(row.retired?['INSTANCE_RETIRED']:[]),...(evaluation?.blockers??[])])]:[],
          financialBlockers:row.instanceId===instanceId?evaluation?.financialBlockers??[]:[],evaluatedAt:this.clock().toISOString()},
        adviceEnabled:row.instanceId===instanceId&&!row.retired&&evaluation!==null&&evaluation.blockers.length===0,
        blockers:row.instanceId===instanceId?evaluation?.blockers??[]:[],
      })),
    }))
    const platformState={evaluatedAt:this.clock().toISOString(),inputKind:this.inputKind,
      accountState:!ctx.snapshot?'not_recorded':requiredCoverage&&!coverageComplete?'coverage_unverified':'recorded',
      coverageRequired:requiredCoverage,coverageComplete,accountBlockers:[...new Set([...accountRisk.blockers,
        ...(requiredCoverage&&!coverageComplete?['ACCOUNT_COVERAGE_REQUIRED']:[])])],
      policyConfigurationAvailable:principal.scopes.has('platform:write'),strategyActivationSeparate:true,
      legacyPlanState:coordinationLegacy.length?'registered':'not_registered',
    }
    const executionFacts=(await this.repository.entities<ExecutionFact&{sourceHash:string;recordedAt:string}>(principal.principalId,accountId,'execution-fact'))
      .sort((a,b)=>Date.parse(b.recordedAt)-Date.parse(a.recordedAt)).slice(0,20).map(fact=>({
        factId:hash([fact.brokerExecutionId,fact.eventType]),brokerExecutionId:fact.brokerExecutionId,eventType:fact.eventType,
        instrumentId:fact.instrumentId,direction:fact.direction,quantity:fact.quantity,grossAmount:fact.grossAmount,feeAmount:fact.feeAmount,
        occurredAt:fact.occurredAt,recordedAt:fact.recordedAt,positionEffectPolicy:fact.positionEffectPolicy,
        reservationId:fact.reservationId,legId:fact.legId,evidenceRef:fact.evidenceRef,sourceHash:fact.sourceHash,
        relatedFillId:fact.relatedFillId,snapshotIncludesExecution:fact.snapshotIncludesExecution,
      }))
    const localTransition=projectTransition(ctx,principal.principalId,accountId)
    const transition={...localTransition,budgets:localTransition.budgets.map(local=>({...local,...globalBudgets.find(row=>row.strategyKey===local.strategyKey)!})),
      holdings:localTransition.holdings.map(holding=>{
        const contribution=performance.holdings.find(row=>row.id===holding.holdingId)
        return {...holding,postHandoffPnl:contribution?.pnlCny??null,performanceStatus:contribution?.status??'insufficient_missing_handoff_valuation_and_flows'}
      })}
    return this.result(principal, accountId, view, { schemaVersion: 'fams.two-strategy.result.v2', context: ctx,
      instanceId: instance?.instanceId ?? null, transition,performance,roles:projectRoleAllocation(ctx),platformState,strategyStates,executionFacts,
      seriesVersion:ctx.seriesVersion??0,activeSeriesId:ctx.activeSeriesId??null,seriesAsOf:series?.packet.asOf??null,
      seriesRange:seriesStart&&seriesEnd?{start:seriesStart,end:seriesEnd}:null,
      coordinationInputs:{runs:coordinationRuns,legacyPlans:coordinationLegacy},coordinatedPlans,
      accountRisk,
      observationOnlyHoldings:(ctx.snapshot?.holdings??[]).filter(holding=>!this.factSources(ctx).instruments.has(holding.assetId))
        .map(holding=>({holdingId:holding.holdingId,symbol:holding.symbol,status:'unverified_security_identity',planningEligible:false})),
      reservationMaintenance,
      pendingFrozenReleases:ctx.cashCoverage?.pendingReleases??[],
      pendingCoverageLegs: reservations.filter(row=>row.status!=='released'&&row.status!=='settled').flatMap(row=>row.legs.filter(leg=>(!row.cancelledLegs.includes(leg.id)&&units(row.filledQuantities[leg.id]??'0')<units(leg.quantity))
        ||ctx.cashCoverage?.pendingReleases?.some(pending=>pending.reservationId===row.id&&pending.legId===leg.id)).map(leg=>({
        reservationId:row.id,instanceId:row.instanceId??'',legId:leg.id,instrumentId:leg.instrumentId,direction:leg.direction,quantity:leg.quantity,
      }))),
      assignmentHistory:assignmentHistory.rows,assignmentHistoryCursor:assignmentHistory.nextCursor,
      closedHoldings:holdingHistory.rows,closedHoldingsCursor:holdingHistory.nextCursor,
      ...(instance?{}:{basketId:null,strategyKey:null,releaseId:null,policyVersion:null}),
      sharedCash: await this.transitionCashUsing(principal,accountId,ctx,reservations,this.repository.db,
        instance ? { instanceId: instance.instanceId, capacity: instance.policy.constraints.cashCapacity } : undefined),
      ...(this.sources.normalMode && evaluation ? { currentReadiness: {
        currentManualPlanningEligible: evaluation.blockers.length === 0,
        blockers: evaluation.blockers,
        planningSourceIdentity: evaluation.evidence && !evaluation.blockers.length ? planningIdentity(evaluation.evidence, this.sources) : null,
      } } : {}),
      blockers: evaluation?.blockers ?? (ctx.snapshot ? [] : ['ACCOUNT_INPUT_REQUIRED']),
      currentManualPlanningEligible: evaluation ? evaluation.blockers.length === 0 : false },
    evaluation?.blockers.length || !ctx.snapshot ? 'insufficient' : 'succeeded')
  }

  async getPerformanceV2(principal:PlatformPrincipal,raw:unknown){
    const query=z.object({accountId:idSchema,currency:z.enum(['CNY','HKD','USD']),
      start:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),end:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      basketId:idSchema.nullable().optional(),strategyKey:z.string().min(1).max(64).nullable().optional()}).strict().parse(raw)
    this.authorize(principal,query.accountId)
    // The strategy filter is one of the five canonical budget keys. A value that is
    // not one of them is an invalid request, not an empty result. REST and MCP report
    // the same business code for it.
    const strategyKey=query.strategyKey===undefined||query.strategyKey===null?null:canonicalBudgetKey(query.strategyKey)
    if(query.strategyKey!==undefined&&query.strategyKey!==null&&strategyKey===null)fail('PLATFORM_REQUEST_INVALID')
    return this.repository.transaction(async tx=>{
      const context=await this.repository.read(principal.principalId,query.accountId,tx)
      const state=context.activeSeriesId?await this.repository.entity<PerformanceSeriesState>(principal.principalId,query.accountId,
        'performance-series',context.activeSeriesId,tx):null
      const roleHistory=await this.repository.entities<RoleHistoryEntry>(principal.principalId,query.accountId,'role-allocation-history',tx)
      const performance=buildPlatformPerformance({principalId:principal.principalId,inputKind:this.inputKind,context,state,roleHistory,
        scope:{...query,basketId:query.basketId??null,strategyKey},now:this.clock()})
      return {...performance,roleLabels:performance.basketBindings.map(binding=>{
        const history=roleHistory.find(entry=>entry.version===binding.roleVersion)
        const row=history?.input.rows.find(row=>row.roleId===binding.roleId&&row.holdingId===binding.holdingId)
        return {basketId:binding.basketId,roleId:binding.roleId,roleVersion:binding.roleVersion,
          role:row?.role??null,effectiveFrom:binding.effectiveFrom,effectiveTo:binding.effectiveTo}
      })}
    },{maxWait:10000,timeout:10000}).catch(platformPerformanceFailure)
  }

  async getHistoryV2(principal: PlatformPrincipal, accountId: string, instanceId: string, limit = 20, cursor: string | null = null) {
    this.authorize(principal, accountId)
    const ctx = await this.repository.read(principal.principalId, accountId)
    const selected=listInstances(ctx,principal.principalId,accountId).find(i=>i.instanceId===instanceId)
    if(!selected)fail('INSTANCE_NOT_FOUND')
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_PAGE_SIZE')
    const scope = hash(['v2', principal.principalId, accountId, instanceId,selected.policyVersion])
    const runs = (await this.repository.entities<PlatformRun>(principal.principalId, accountId, 'run')).filter(r => r.instanceId === instanceId)
    return this.result(principal, accountId, instanceView(ctx,selected), { schemaVersion: 'fams.two-strategy.result.v2', instanceId,
      ...historyPage(runs,scope,limit,cursor) })
  }

  async getRunV2(principal: PlatformPrincipal, accountId: string, instanceId: string, runId: string) {
    this.authorize(principal, accountId); idSchema.parse(runId)
    const ctx = await this.repository.read(principal.principalId, accountId)
    const run = await this.repository.entity<PlatformRun>(principal.principalId, accountId, 'run', runId)
    if (!run) fail('RUN_NOT_FOUND')
    if (run.instanceId !== instanceId) fail('INSTANCE_SCOPE_MISMATCH')
    if(!run.boundPolicy)fail('HISTORY_IDENTITY_UNVERIFIED')
    const current=listInstances(ctx,principal.principalId,accountId).find(i=>i.instanceId===instanceId)
    const original={instanceId,basketId:run.boundPolicy.basketId,strategyKey:run.boundPolicy.strategyKey,policyVersion:run.boundPolicy.policyVersion,policy:run.boundPolicy,retired:false}
    const archived=instanceView(ctx,original),view=current?instanceView(ctx,current):archived
    const evaluated=current&&!current.retired?await this.evaluateInstancePlanning(principal,view,ctx):evaluatePlanning(view,this.sources,this.clock())
    return this.result(principal, accountId, archived, { schemaVersion: 'fams.two-strategy.result.v2', instanceId, run, runId,
      snapshotId:run.sourceSnapshotId??null,inputHash:run.sourceSnapshotHash??null,dataAsOf:run.sourceDataAsOf??null,
      currentInputContext:{snapshotId:ctx.snapshot?.snapshotId??null,inputHash:ctx.snapshot?hash(ctx.snapshot):null,dataAsOf:ctx.snapshot?.asOf??null},
      operationId: run.operationId, stale: !current||current.retired||run.contextHash !== instanceInputHash(view)
        || Boolean(run.expiresAt && Date.parse(run.expiresAt) <= this.clock().getTime())
        ||Boolean(run.planningIdentity&&(!evaluated.evidence||evaluated.blockers.length||run.planningIdentity!==planningIdentity(evaluated.evidence,this.sources))), blockers: run.blockers }, run.status)
  }

  private async strategyBudgets(principal:PlatformPrincipal,tx:SqlClient=this.repository.db){
    const rows = await tx.$queryRawUnsafe<Array<{ accountId: string; dataJson: string }>>(
      'SELECT accountId,dataJson FROM PlatformAccountContext WHERE principalId=?', principal.principalId)
    const accounts=[]
    for(const row of rows)accounts.push({accountId:row.accountId,context:JSON.parse(row.dataJson) as AccountContext,
      reservations:await this.repository.entities<Reservation>(principal.principalId,row.accountId,'reservation',tx)})
    return projectStrategyBudgets(accounts,principal.principalId,this.clock(),this.sources.knownAccounts?.get(principal.principalId))
  }

  private validateFactCoverage(principal:PlatformPrincipal,ctx:AccountContext,snapshot:Snapshot,raw:unknown){
    const coverage=raw===undefined?undefined:factCoverageSchema.parse(raw)
    if(coverage&&(!coverage.holdingsComplete||!coverage.ordersComplete))fail('ACCOUNT_COVERAGE_INCOMPLETE')
    const previous=ctx.factCoverage
    const inherited=ctx.snapshot?.sourceSetSha256===snapshot.sourceSetSha256&&previous?.snapshotId===ctx.snapshot.snapshotId
      &&previous.sourceSetSha256===snapshot.sourceSetSha256&&previous.holdingsComplete&&previous.ordersComplete
    if(this.sources.knownAccounts?.get(principal.principalId)?.has(snapshot.accountId)&&!coverage&&!inherited)fail('ACCOUNT_COVERAGE_REQUIRED')
    return coverage
  }

  private async evaluateInstancePlanning(principal:PlatformPrincipal,view:AccountContext,account:AccountContext,
    tx:SqlClient=this.repository.db,budgets?:ReturnType<typeof projectStrategyBudgets>){
    const accountRisk=projectAccountRisk(account,this.clock(),view.snapshot?this.sources.knownAccounts?.get(principal.principalId)?.has(view.snapshot.accountId):false)
    const evaluation=evaluatePlanning(view,{ ...this.sources, currentAccount: account },this.clock(),accountRisk)
    const financialBlockers=[...accountRisk.blockers]
    const required=evaluation.evidence?.engineOutput.legs.filter(leg=>leg.direction==='buy')
      .reduce((sum,leg)=>sum+units(leg.amount,2)+units(leg.fee,2),0n)??0n
    if(required>0n&&view.policy&&view.instanceId&&view.snapshot){
      const reservations=await this.repository.entities<Reservation>(principal.principalId,view.snapshot.accountId,'reservation',tx)
      const pp = evaluation.evidence?.verifiedPpStage
      if (pp) {
        const requests = pp.purchases.map(source => {
          const leg = evaluation.evidence!.engineOutput.legs.find(leg => leg.id === source.legId)!
          return { source, gross: leg.amount, fee: leg.fee }
        })
        const code = await this.ppCapacity(principal, view.snapshot.accountId, view, pp, requests, reservations, tx)
        if (code) financialBlockers.push(code)
      }
      const cash=sharedCash(view.snapshot,reservations,{instanceId:view.instanceId,capacity:view.policy.constraints.cashCapacity},view.cashCoverage)
      const transition=await this.transitionCashUsing(principal,view.snapshot.accountId,account,reservations,tx,
        {instanceId:view.instanceId,capacity:view.policy.constraints.cashCapacity})
      financialBlockers.push(...transition.transitionBlockers)
      if(transition.usableForTransition!==null&&required>units(transition.usableForTransition,2))financialBlockers.push('INSUFFICIENT_UNRESERVED_CASH')
      financialBlockers.push(...cash.blockers)
      if(cash.usableAmount!==null&&cash.instanceRemainingCapacity!==null
        &&(required>units(cash.usableAmount,2)||required>units(cash.instanceRemainingCapacity,2)))financialBlockers.push('INSUFFICIENT_UNRESERVED_CASH')
      const budget=(budgets??await this.strategyBudgets(principal,tx)).find(row=>row.strategyKey===view.policy!.strategyKey)!
      financialBlockers.push(...budget.globalBlockers)
      if(view.snapshot.currency!=='CNY')financialBlockers.push('GLOBAL_BUDGET_FX_REQUIRED')
      else if(budget.globalHeadroomCny!==null&&required>units(budget.globalHeadroomCny,2))financialBlockers.push('STRATEGY_TARGET_CAP_EXCEEDED')
    }
    return {...evaluation,accountRisk,financialBlockers:[...new Set(financialBlockers)],blockers:[...new Set([...evaluation.blockers,...financialBlockers])]}
  }

  private async assertStrategyHeadroom(principal: PlatformPrincipal, view: AccountContext, required: bigint, tx: SqlClient) {
    if (!view.policy || !view.snapshot || view.snapshot.currency !== 'CNY') fail('GLOBAL_BUDGET_FX_REQUIRED')
    // The read projection and write guard share one definition; the SQLite writer lock protects this aggregate.
    const budget=(await this.strategyBudgets(principal,tx)).find(row=>row.strategyKey===view.policy!.strategyKey)!
    if(budget.globalBlockers.length)fail(budget.globalBlockers[0])
    if(budget.globalHeadroomCny===null||required>units(budget.globalHeadroomCny,2))fail('STRATEGY_TARGET_CAP_EXCEEDED')
  }

  private async assertRoleHistoryIdentity(principal:PlatformPrincipal,accountId:string,set:RoleAllocationSet,tx:SqlClient){
    const history=await this.repository.entities<RoleHistoryEntry>(principal.principalId,accountId,'role-allocation-history',tx)
    const owners=new Map<string,string>()
    for(const entry of history)for(const row of entry.input.rows){
      const previous=owners.get(row.roleId)
      if(previous!==undefined&&previous!==row.holdingId)fail('ROLE_HISTORY_IDENTITY_CONFLICT')
      owners.set(row.roleId,row.holdingId)
    }
    for(const row of set.rows)if(owners.has(row.roleId)&&owners.get(row.roleId)!==row.holdingId)
      fail('ROLE_ID_REUSED_ACROSS_HOLDING')
  }

  private async reconcileRoleFacts(principal:PlatformPrincipal,accountId:string,tx:SqlClient,
    before:AccountContext,ctx:AccountContext,
    fills:Array<{reservation:Reservation;leg:AdviceLeg;quantity:string;occurredAt:string;evidenceRef:string}>,
    transitionFills:readonly TransitionFactFill[]=[]){
    const previous=before.roleAllocationSet
    if(!previous)return
    if(!before.snapshot||!ctx.snapshot)fail('ROLE_RECONCILIATION_REQUIRED')
    const rows=structuredClone(previous.input.rows)
    // A new snapshot is not evidence for assigning an unexplained quantity change to a role.
    for(const holdingId of new Set(rows.map(row=>row.holdingId))){
      const old=before.snapshot.holdings.find(h=>h.holdingId===holdingId)
      const next=ctx.snapshot.holdings.find(h=>h.holdingId===holdingId)
      if(!old||(next&&(next.assetId!==old.assetId||next.market!==old.market||next.currency!==old.currency)))fail('ROLE_RECONCILIATION_REQUIRED')
      const delta=fills.filter(fill=>fill.leg.holdingId===holdingId||(!fill.leg.holdingId&&fill.leg.instrumentId===old.assetId)).reduce((sum,fill)=>
        sum+(fill.leg.direction==='buy'?1n:-1n)*units(fill.quantity),0n)
        -transitionFills.filter(fill=>fill.holdingId===holdingId&&fill.assetId===old.assetId)
          .reduce((sum,fill)=>sum+units(fill.quantity),0n)
      if(units(next?.quantity??'0')!==units(old.quantity)+delta)fail('ROLE_RECONCILIATION_REQUIRED')
    }
    const attributed=[...fills.map(fill=>({kind:'original' as const,original:fill,transition:null,
      sourceId:fill.reservation.id,legId:fill.leg.id,occurredAt:fill.occurredAt})),
      ...transitionFills.map(fill=>({kind:'transition' as const,original:null,transition:fill,
        sourceId:fill.obligationId,legId:fill.releaseLegId,occurredAt:fill.occurredAt}))]
    const sorted=attributed.sort((a,b)=>compareTransitionCashInstants(a.occurredAt,b.occurredAt)
      ||a.sourceId.localeCompare(b.sourceId)||a.legId.localeCompare(b.legId))
    let effectiveAt=previous.effectiveAt
    const save=async(at:string,upto:number,factRefreshOnly=false)=>{
      // The source identity of one role history version covers the fills that had
      // happened at that instant. It never claims a later fill that was not part of
      // the version it belongs to.
      const input:RoleAllocationSet={...previous.input,sourceSnapshotId:ctx.snapshot!.snapshotId,
        expectedRoleVersion:ctx.roleVersion??0,reason:'confirmed_account_facts',
        sourceRef:`account-role-facts:${ctx.snapshot!.snapshotId}`,
        sourceSha256:hash({snapshot:ctx.snapshot!.sourceSetSha256,previous:previous.contentHash,
          fills:sorted.slice(0,upto).map(entry=>entry.original?{reservationId:entry.original.reservation.id,
            legId:entry.original.leg.id,quantity:entry.original.quantity,occurredAt:entry.occurredAt,evidenceRef:entry.original.evidenceRef}
            :{sourceKind:'transition',obligationId:entry.transition!.obligationId,legId:entry.transition!.releaseLegId,
              quantity:entry.transition!.quantity,occurredAt:entry.occurredAt,evidenceRef:entry.transition!.evidenceRef})}),
        rows:rows.filter(row=>units(row.quantity)>0n).map(row=>{
          const holding=ctx.snapshot!.holdings.find(h=>h.holdingId===row.holdingId)
          if(!holding)fail('ROLE_RECONCILIATION_REQUIRED')
          return {...row,expectedHoldingVersion:holding.version}
        })}
      const contentHash=roleAllocationContentHash(input)
      if(ctx.roleAllocationSet?.contentHash===contentHash)return
      if(factRefreshOnly){
        // Snapshot references and holding versions are facts, not a new economic
        // role interval. Keep old role-history bindings and their accepted dates.
        ctx.roleAllocationSet={...ctx.roleAllocationSet!,input,contentHash}
        return
      }
      if(compareTransitionCashInstants(at,effectiveAt)<0)fail('ROLE_RECONCILIATION_REQUIRED')
      const version=(ctx.roleVersion??0)+1
      const state={input,contentHash,version,effectiveAt:at}
      const id=hash(['role-allocation-history',accountId,version,contentHash,at])
      await this.repository.put(tx,principal.principalId,accountId,'role-allocation-history',id,{...state,id})
      ctx.roleAllocationSet=state;ctx.roleVersion=version;ctx.sliceVersion++;effectiveAt=at
    }
    let roleChanged=false
    for(const [index,entry]of sorted.entries()){
      const fill=entry.original,transition=entry.transition
      const source=fill?.reservation.legSources?.find(source=>source.legId===fill.leg.id)
      const roleId=source?.roleId??(transition?.scope.kind==='transition_role'?transition.scope.roleId:null)
      if(roleId){
        const row=rows.find(row=>row.roleId===roleId)
        const holding=row?before.snapshot.holdings.find(holding=>holding.holdingId===row.holdingId):null
        if(!row||!holding||(fill&&(holding.assetId!==fill.leg.instrumentId
          ||(fill.leg.holdingId!==null&&row.holdingId!==fill.leg.holdingId)
          ||(fill.leg.allocationSliceId!==null&&row.managedSliceId!==fill.leg.allocationSliceId)))
          ||(transition&&(holding.assetId!==transition.assetId||row.holdingId!==transition.holdingId||row.managedSliceId!==null)))
          fail('ROLE_RECONCILIATION_REQUIRED')
        // A core signal can originate from a transition role; the actual buy joins
        // the reservation's formal slice, not those existing transition shares.
        const destination=fill?.leg.direction==='buy'?ctx.managedSlices?.find(slice=>slice.sliceId===row.managedSliceId):null
        if(fill?.leg.direction!=='buy'||destination?.instanceId===fill.reservation.instanceId){
          if(compareTransitionCashInstants(entry.occurredAt,effectiveAt)<0)fail('ROLE_RECONCILIATION_REQUIRED')
          const quantity=units(row.quantity)+(fill?.leg.direction==='buy'?1n:-1n)*units(fill?.quantity??transition!.quantity)
          if(quantity<0n)fail('ROLE_RESERVED_QUANTITY')
          row.quantity=decimal(quantity);roleChanged=true
        }
      }
      if(roleChanged&&(!sorted[index+1]||compareTransitionCashInstants(sorted[index+1].occurredAt,entry.occurredAt)!==0)){
        await save(entry.occurredAt,index+1);roleChanged=false
      }
    }
    if(ctx.snapshot.snapshotId!==previous.input.sourceSnapshotId||rows.some(row=>
      ctx.snapshot!.holdings.find(h=>h.holdingId===row.holdingId)?.version!==row.expectedHoldingVersion)){
      await save(effectiveAt,sorted.length,true)
    }
    const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)
    const active=ctx.roleAllocationSet!
    // The historical identity of a role that an accepted reservation already fixed may
    // survive a retired instance or a withdrawn policy source. A role without such an
    // accepted fact never receives that exemption.
    const historicalRoleIds=new Set<string>()
    for(const fill of transitionFills)if(fill.scope.kind==='transition_role')historicalRoleIds.add(fill.scope.roleId)
    for(const reservation of reservations){
      const confirmed=Object.values(reservation.filledQuantities??{}).some(quantity=>units(quantity)>0n)
      if(reservation.status==='released'&&!confirmed)continue
      for(const source of reservation.legSources??[])if(source.roleId)historicalRoleIds.add(source.roleId)
    }
    validateRoleAllocation({...active.input,expectedRoleVersion:ctx.roleVersion??0},ctx,
      {reservations,verifiedPolicies:this.rolePolicySources(ctx,active.input),historicalRoleIds})
  }

  private async coordinate(principal:PlatformPrincipal,accountId:string,tx:SqlClient,ctx:AccountContext,
    request:CoordinatedPlanPreview,amendedLegs?:CoordinatedLeg[]){
    const at=this.clock().toISOString()
    const runs=await this.repository.entities<PlatformRun>(principal.principalId,accountId,'run',tx)
    const reservations=await this.repository.entities<Reservation>(principal.principalId,accountId,'reservation',tx)
    await this.expireUnsubmitted(principal,accountId,ctx,reservations,tx,false,at)
    const confirmedExecutions=await this.repository.entities<ExecutionFact>(principal.principalId,accountId,'execution-fact',tx)
    const rows=await tx.$queryRawUnsafe<Array<{accountId:string;dataJson:string}>>(
      'SELECT accountId,dataJson FROM PlatformAccountContext WHERE principalId=?',principal.principalId)
    const budgetAccounts=[]
    for(const row of rows)budgetAccounts.push({accountId:row.accountId,
      context:row.accountId===accountId?ctx:JSON.parse(row.dataJson) as AccountContext,
      reservations:row.accountId===accountId?reservations:
        await this.repository.entities<Reservation>(principal.principalId,row.accountId,'reservation',tx)})
    const coordination=coordinateManualPlan({context:ctx,principalId:principal.principalId,accountId,request,runs,
      sources:{ ...this.sources, currentAccount: ctx },legacySources:this.sources.legacyManualPlans??new Map(),reservations,budgetAccounts,confirmedExecutions,
      now:new Date(at),...(amendedLegs?{amendedLegs}:{})})
    const ambiguous=request.runRefs.some((ref,index)=>request.runRefs.slice(index+1).some(other=>other.instanceId===ref.instanceId
      &&runs.find(run=>run.id===ref.runId)?.advice?.legs.some(leg=>runs.find(run=>run.id===other.runId)?.advice?.legs
        .some(otherLeg=>otherLeg.id===leg.id))))
    if(ambiguous){coordination.status='insufficient';coordination.blockers=[...new Set([...coordination.blockers,'PLAN_SOURCE_IDENTITY_AMBIGUOUS'])]}
    const purchases: PpPurchaseRequest[] = []
    let pp: VerifiedPpStage | undefined
    let ppCode: string | null = null
    if (coordination.status === 'ready') for (const wrapped of coordination.legs) {
      if (!this.sources.normalMode || wrapped.sourceKind !== 'core' || wrapped.leg.direction !== 'buy') continue
      const instance = selectInstance(ctx, principal.principalId, accountId, wrapped.instanceId)
      if (instance.strategyKey !== 'permanent_portfolio') continue
      const evaluation = evaluatePlanning(instanceView(ctx, instance), { ...this.sources, currentAccount: ctx }, new Date(at))
      const stage = evaluation.evidence?.verifiedPpStage
      const source = stage?.purchases.find(row => row.legId === wrapped.sourceLegId)
      if (!stage || !source || (pp && hash(pp.capacity) !== hash(stage.capacity))) {
        ppCode = 'PP_BATCH_HISTORY_INSUFFICIENT'
        break
      }
      pp = stage
      purchases.push({ source, gross: wrapped.leg.amount, fee: wrapped.leg.fee })
    }
    if (!ppCode && pp) ppCode = await this.ppCapacity(principal, accountId, ctx, pp, purchases, reservations, tx, confirmedExecutions)
    if (ppCode) {
      coordination.status = 'insufficient'
      coordination.blockers = [...new Set([...coordination.blockers, ppCode])]
    }
    const prior=await this.repository.entities<CoordinatedParent>(principal.principalId,accountId,'coordinated-plan',tx)
    const consumedRuns=new Set(prior.filter(parent=>parent.decision!=='rejected').flatMap(parent=>parent.request.runRefs.map(ref=>ref.runId)))
    const consumedLegs=new Set(prior.filter(parent=>parent.decision!=='rejected').flatMap(parent=>parent.coordination.legs.map(coordinatedLegIdentity)))
    let consumed=request.runRefs.some(ref=>consumedRuns.has(ref.runId))
      ||[...coordination.legs,...coordination.blockedLegs.map(row=>row.candidate)]
        .some(leg=>consumedLegs.has(coordinatedLegIdentity(leg)))
    for(const ref of request.runRefs)if(await this.repository.entity(principal.principalId,accountId,'plan',ref.runId,tx))consumed=true
    if(consumed){
      coordination.status='insufficient'
      coordination.blockers=[...new Set([...coordination.blockers,'PLAN_ALREADY_DECIDED'])]
    }
    const required=coordination.legs.filter(row=>row.leg.direction==='buy')
      .reduce((sum,row)=>sum+units(row.leg.amount,2)+units(row.leg.fee,2),0n)
    if(required>0n){
      const transition=await this.transitionCashUsing(principal,accountId,ctx,reservations,tx)
      const blockers=[...transition.transitionBlockers]
      if(transition.usableForTransition===null||required>units(transition.usableForTransition,2))blockers.push('INSUFFICIENT_UNRESERVED_CASH')
      if(blockers.length){coordination.status='insufficient';coordination.blockers=[...new Set([...coordination.blockers,...blockers])]}
    }
    try{
      await this.assertTransitionSellLegsUsing(principal,accountId,ctx,tx,coordination.legs.map(row=>row.leg),
        new Map(coordination.legs.map(row=>[row.leg.id,row.roleId])))
    }catch(error){coordination.status='insufficient';coordination.blockers=[...new Set([...coordination.blockers,
      error instanceof Error?error.message:'TRANSITION_SCOPE_UNRESOLVED'])]}
    const dependencies=new Map<string,NonNullable<Awaited<ReturnType<TwoStrategyApplicationService['loadTransitionRunDependencyUsing']>>>>()
    if(coordination.status==='ready')try{
      for(const ref of request.runRefs){
        const run=runs.find(row=>row.id===ref.runId&&row.instanceId===ref.instanceId)
        if(!run)fail('RUN_NOT_FOUND')
        const view=instanceView(ctx,selectInstance(ctx,principal.principalId,accountId,ref.instanceId))
        const evaluation=evaluatePlanning(view,{...this.sources,currentAccount:ctx},new Date(at))
        if(!evaluation.evidence||evaluation.blockers.length)fail(evaluation.blockers[0]??'PLAN_NOT_ELIGIBLE')
        const legs=coordination.legs.filter(row=>row.sourceKind==='core'&&row.instanceId===ref.instanceId
          &&run.advice?.legs.some(leg=>leg.id===row.sourceLegId)).map(row=>row.leg)
        const dependency=await this.loadTransitionRunDependencyUsing(principal,accountId,ctx,run,legs,evaluation.evidence,tx,reservations,at)
        if(dependency)dependencies.set(run.id,dependency)
      }
      this.assertTransitionFundingGroup(dependencies)
      const independentLegIds=new Set(coordination.legs.filter(wrapped=>wrapped.sourceKind==='core'&&request.runRefs.some(ref=>
        ref.instanceId===wrapped.instanceId&&dependencies.get(ref.runId)?.reference.kind==='independent'
        &&runs.find(run=>run.id===ref.runId)?.advice?.legs.some(leg=>leg.id===wrapped.sourceLegId))).map(row=>row.leg.id))
      await this.assertTransitionDirectionsUsing(principal,accountId,ctx,tx,coordination.legs.map(row=>row.leg),{
        sources:new Map(coordination.legs.map(row=>[row.leg.id,row])),independentLegIds,
        instruments:[...this.sources.instruments.values()],
      })
    }catch(error){coordination.status='insufficient';coordination.blockers=[...new Set([...coordination.blockers,
      error instanceof Error?error.message:'TRANSITION_FUNDING_SCOPE_UNRESOLVED'])]}
    let lotAllocationProofs=new Map<string,LotAllocationProof>()
    try{
      lotAllocationProofs=await this.assertLotLegsUsing(principal,accountId,ctx,tx,coordination.legs.map(row=>row.leg),
        new Map(coordination.legs.map(row=>[row.leg.id,row])))
      if(lotAllocationProofs.size)Object.assign(coordination,{lotAllocationDigest:hash([...lotAllocationProofs])})
    }catch(error){coordination.status='insufficient';coordination.blockers=[...new Set([...coordination.blockers,
      error instanceof Error?error.message:'LOT_PRIOR_CONSUMPTION_UNRESOLVED'])]}
    const dependencyRefs=Object.fromEntries([...dependencies].map(([id,row])=>[id,row.reference]))
    if(dependencies.size)Object.assign(coordination,{transitionDependencyDigest:hash(dependencyRefs)})
    return {coordination,runs,dependencyRefs,lotAllocationProofs,evaluatedAt:at}
  }

  private async confirmCoordinated(principal:PlatformPrincipal,input:MutationV2,tx:SqlClient,ctx:AccountContext,binding:string){
    const decision=coordinatedPlanConfirmSchema.parse(input.payload)
    const draft=await this.repository.entity<Draft>(principal.principalId,input.accountId,'draft',decision.draftId,tx)
    if(!draft?.v2||draft.kind!=='previewCoordinatedPlan'||draft.instanceId!==null||draft.payloadHash!==hash(draft.payload))fail('DRAFT_MISMATCH')
    if(draft.contextHash!==binding)fail('VERSION_CONFLICT')
    const request=coordinatedPlanPreviewSchema.parse(draft.payload.request)
    if(await this.repository.entity(principal.principalId,input.accountId,'coordinated-plan',draft.id,tx))fail('PLAN_ALREADY_DECIDED')
    const current=await this.coordinate(principal,input.accountId,tx,ctx,request)
    if (decision.decision !== 'rejected') {
      const ppBlocker = current.coordination.blockers.find(code => code.startsWith('PP_'))
      if (ppBlocker) fail(ppBlocker)
    }
    if(hash(current.coordination)!==hash(draft.payload.coordination))fail('PLANNING_INPUT_CHANGED')
    const resolved=decision.decision==='modified'
      ?await this.coordinate(principal,input.accountId,tx,ctx,request,decision.legs!):current
    if(decision.decision!=='rejected'&&resolved.coordination.status!=='ready')
      fail(resolved.coordination.blockers[0]??'COORDINATED_PLAN_NOT_ELIGIBLE')
    const createdAt=this.clock().toISOString(),children:Reservation[]=[]
    if(decision.decision!=='rejected')await this.expireUnsubmitted(principal,input.accountId,ctx,
      await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx),tx,true,resolved.evaluatedAt)
    // The fixed parent fills and cost lots of the account are counted once, inside the
    // same writer transaction that creates the child reservations.
    const pairing=buildLegacyPairingLedger({sources:this.sources.legacyManualPlans??new Map(),
      accountId:input.accountId,verifiedArtifacts:this.sources.verifiedArtifacts})
    if(decision.decision!=='rejected')for(const [index,wrapped]of resolved.coordination.legs.entries()){
      const instance=selectInstance(ctx,principal.principalId,input.accountId,wrapped.instanceId)
      const coreRuns=current.runs.filter(run=>request.runRefs.some(ref=>ref.runId===run.id&&ref.instanceId===instance.instanceId))
      const legacy=request.legacyPlanRefs.map(ref=>this.sources.legacyManualPlans?.get(ref.ref))
        .filter(source=>source&&source.payload.instanceId===instance.instanceId
          &&source.payload.sourceSha256===wrapped.sourceSha256
          // The role is part of the source identity: the same leg id under another role
          // is another source and may never be used for this leg.
          &&(wrapped.roleId===null||source.payload.roleId===wrapped.roleId)
          &&source.payload.legs.some(leg=>leg.sourceLegId===wrapped.sourceLegId))
      const sourceRun=wrapped.sourceKind==='core'?coreRuns.find(run=>run.advice?.legs.some(leg=>leg.id===wrapped.sourceLegId)):null
      const sourceLegacy=wrapped.sourceKind==='swing'?legacy[0]:null
      if(wrapped.sourceKind==='core'?!sourceRun:!sourceLegacy)fail('PLAN_SOURCE_IDENTITY_REQUIRED')
      // The preview and the confirmation share one eligibility predicate, so a preview
      // never promises a confirmation that the same predicate would refuse.
      let evidence: PlanningEvidence & { verifiedPpStage?: VerifiedPpStage }
      if(wrapped.sourceKind==='core'){
        const evaluation=evaluatePlanning(instanceView(ctx,instance),{ ...this.sources, currentAccount: ctx },this.clock())
        if(evaluation.blockers.length||!evaluation.evidence)fail(evaluation.blockers[0]??'QUALIFICATION_REQUIRED')
        evidence=evaluation.evidence
      }else{
        const overlay=evaluateLegacyOverlay({context:ctx,sources:this.sources,now:this.clock(),instance,ruleSha256:sourceLegacy!.ruleSha256})
        if(overlay.blockers.length||!overlay.evidence)fail(overlay.blockers[0]??'LEGACY_OVERLAY_NOT_CURRENT')
        evidence=overlay.evidence
      }
      const expiresAt=wrapped.sourceKind==='core'?sourceRun!.expiresAt:sourceLegacy!.expiresAt
      if(!expiresAt||Date.parse(expiresAt)<=this.clock().getTime())fail('PLAN_EXPIRED')
      const leg=legSchema.parse(wrapped.leg),required=leg.direction==='buy'?units(leg.amount,2)+units(leg.fee,2):0n
      const id=hash([draft.id,'coordinated-reservation',index,wrapped])
      // The confirmed parent fill and the confirmed lot of this leg are recorded with
      // the leg, so the next plan counts this one against the same fixed facts.
      const pairingEvidence:LegacyPairingEvidence={}
      if(wrapped.sourceKind==='swing'){
        if(wrapped.parentOrderId){
          const fact=pairing.parentFillByOrderId.get(wrapped.parentOrderId)
          if(fact)pairingEvidence.parentFill={parentOrderId:wrapped.parentOrderId,quantity:fact.quantity,
            sourceRef:fact.sourceRef,sourceSha256:fact.sourceSha256}
        }
        if(wrapped.lotRef){
          const lot=pairing.lotByRef.get(wrapped.lotRef)
          if(lot)pairingEvidence.lot={lotRef:wrapped.lotRef,quantity:lot.quantity,sourceRef:lot.sourceRef,sourceSha256:lot.sourceSha256}
        }
        const allocation=sourceLegacy?.exitAllocations?.get(wrapped.sourceLegId)
        if(allocation)pairingEvidence.exitAllocation=allocation
      }
      const ppSource = evidence.verifiedPpStage?.purchases.find(row => row.legId === wrapped.sourceLegId)
      children.push({id,runId:sourceRun?.id??sourceLegacy!.payload.sourcePlanId,instanceId:instance.instanceId,
        boundPolicy:instance.policy,status:'active',instruments:structuredClone(evidence.instruments),
        submittedLegs:[],expiresAt,remainingCash:decimal(required,2),legs:[leg],filledQuantities:{},settledQuantities:{},
        remainingCashByLeg:{[leg.id]:decimal(required,2)},cancelledLegs:[],appliedFillIds:[],createdAt,
        ...(ppSource ? { ppPurchases: [{ ...ppSource, legId: leg.id }] } : {}),
        parentPlanId:draft.id,roleVersion:ctx.roleVersion??0,
        legSources:[{legId:leg.id,roleId:wrapped.roleId,sourceLegId:wrapped.sourceLegId,
          sourceRef:wrapped.sourceRef,
          sourceSha256:wrapped.sourceSha256,ruleSha256:sourceLegacy?.ruleSha256??instance.policy.constraints.ruleSha256,
          parentOrderId:wrapped.parentOrderId,lotRef:wrapped.lotRef,...(Object.keys(pairingEvidence).length?{pairingEvidence}:{})}]})
      const dependency=sourceRun?resolved.dependencyRefs[sourceRun.id]:undefined
      if(dependency)Object.assign(children[children.length-1],{transitionDependencyRef:{...dependency,
        legAllocations:dependency.legAllocations.filter(row=>row.legId===leg.id),
        ...(dependency.sourcePartAllocations?{sourcePartAllocations:dependency.sourcePartAllocations.filter(row=>row.legId===leg.id)}:{})}})
      const lotProof=resolved.lotAllocationProofs.get(leg.id)
      if(lotProof)Object.assign(children[children.length-1],{lotAllocationProofs:[{legId:leg.id,proof:lotProof}]})
    }
    const parent:CoordinatedParent={id:draft.id,principalId:principal.principalId,accountId:input.accountId,request,
      coordination:resolved.coordination,decision:decision.decision,reason:decision.reason,confirmedAt:createdAt,
      childReservationIds:children.map(child=>child.id),executionBoundary}
    if(Object.keys(resolved.dependencyRefs).length)Object.assign(parent,{transitionDependencyRefs:resolved.dependencyRefs})
    // All children and their immutable parent share the existing account writer transaction.
    await this.repository.put(tx,principal.principalId,input.accountId,'coordinated-plan',parent.id,parent)
    await saveAccountDecisionUsing(tx,{principalId:principal.principalId,accountId:input.accountId,planId:parent.id,value:parent})
    for(const child of children)await this.repository.put(tx,principal.principalId,input.accountId,'reservation',child.id,child)
    if(decision.decision!=='rejected')for(const ref of request.runRefs){
      const run=current.runs.find(run=>run.id===ref.runId&&run.instanceId===ref.instanceId)!
      run.decisionStatus=decision.decision
      if(resolved.dependencyRefs[run.id])run.transitionDependencyRef=resolved.dependencyRefs[run.id]
      await this.repository.put(tx,principal.principalId,input.accountId,'run',run.id,run)
    }
    return this.result(principal,input.accountId,ctx,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
      basketId:null,strategyKey:null,releaseId:null,policyVersion:null,context:ctx,parentPlan:parent,
      coordination:resolved.coordination,reservations:children.map(publicReservation)})
  }

  private async reconcileAccountFactsUsing(principal: PlatformPrincipal,
    input: Pick<Mutation, 'accountId' | 'idempotencyKey'>, tx: SqlClient, ctx: AccountContext, request: unknown,
    transitionFills:readonly TransitionFactFill[]=[],deferHistory=false,transitionAuthorized=false) {
    const before = structuredClone(ctx)
    const reconciled=reconciledFactsSchema.safeParse(request)
    const confirmedCoverage=this.validateFactCoverage(principal,ctx,reconciled.success?reconciled.data.snapshot:snapshotSchema.parse(request),reconciled.success?reconciled.data.coverage:undefined)
    if(reconciled.success){
      const reservations=await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx)
      const sameSource=ctx.snapshot?.sourceSetSha256===reconciled.data.snapshot.sourceSetSha256
      if(sameSource&&snapshotMaterial(ctx.snapshot!)!==snapshotMaterial(reconciled.data.snapshot))fail('SOURCE_IDENTITY_CONFLICT')
      const identity=await this.repository.entity<{rowsHash:string}>(principal.principalId,input.accountId,'source-reconciliation',reconciled.data.snapshot.sourceSetSha256,tx)
      if(sameSource&&(!identity||identity.rowsHash!==hash(reconciled.data.reconciliation.rows)))fail('RECONCILIATION_IDENTITY_CONFLICT')
      if(!sameSource)await this.validateCoverage(principal,reconciled.data.snapshot,reconciled.data.reconciliation.rows,reservations,tx)
      const payload=reconciled.data.snapshot
      const confirmed=await this.applyAccountSnapshotUsing(principal,input,tx,ctx,payload,true,true,transitionAuthorized)
      if(confirmed.reused)return {reused:true}
      if(confirmedCoverage)ctx.factCoverage={...confirmedCoverage,snapshotId:ctx.snapshot!.snapshotId,
        sourceSetSha256:ctx.snapshot!.sourceSetSha256,confirmedAt:this.clock().toISOString()}
      ctx.cashCoverage={snapshotId:ctx.snapshot!.snapshotId,asOf:ctx.snapshot!.asOf,rows:reconciled.data.reconciliation.rows,consumedFillIds:[]}
      // Only the explicitly reconciled new cash snapshot can confirm a broker's release.
      for(const pending of before.cashCoverage?.pendingReleases??[]){
        const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',pending.reservationId,tx)
        if(!reservation)fail('RESERVATION_REQUIRED')
        const amount=units(pending.amount,2),remaining=units(reservation.remainingCashByLeg[pending.legId]??'0',2)
        if(amount>remaining||amount>units(reservation.remainingCash,2))fail('CASH_COVERAGE_RECONCILIATION_REQUIRED')
        reservation.remainingCashByLeg[pending.legId]=decimal(remaining-amount,2)
        reservation.remainingCash=decimal(units(reservation.remainingCash,2)-amount,2)
        if(units(reservation.remainingCash,2)===0n&&reservation.legs.every(leg=>(reservation.cancelledLegs.includes(leg.id)
          ||units(reservation.filledQuantities[leg.id]??'0')===units(leg.quantity))
          &&units(reservation.settledQuantities[leg.id]??'0')===units(reservation.filledQuantities[leg.id]??'0')))
          reservation.status=Object.values(reservation.filledQuantities).some(q=>units(q)>0n)?'settled':'released'
        await this.repository.put(tx,principal.principalId,input.accountId,'reservation',reservation.id,reservation)
      }
      await this.repository.put(tx,principal.principalId,input.accountId,'source-reconciliation',payload.sourceSetSha256,{rowsHash:hash(reconciled.data.reconciliation.rows)})
      for(const row of reconciled.data.reconciliation.rows.filter(r=>r.coverageKind!=='uncovered'))
        await this.repository.put(tx,principal.principalId,input.accountId,'broker-order-owner',hash(row.brokerOrderId),
          {brokerOrderId:row.brokerOrderId,reservationId:row.reservationId,legId:row.legId,instanceId:row.instanceId})
      for(const row of reconciled.data.reconciliation.rows.filter(r=>r.coverageKind==='open_order')){
        const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',row.reservationId,tx)
        if(!reservation)fail('RESERVATION_REQUIRED')
        reservation.submittedLegs??=[]
        if(!reservation.submittedLegs.includes(row.legId))reservation.submittedLegs.push(row.legId)
        reservation.status=Object.values(reservation.filledQuantities).some(q=>units(q)>0n)?'partial':'submitted'
        await this.repository.put(tx,principal.principalId,input.accountId,'reservation',reservation.id,reservation)
      }
    }else{
      const confirmed=await this.applyAccountSnapshotUsing(principal,input,tx,ctx,snapshotSchema.parse(request),false,true,transitionAuthorized)
      if(confirmed.reused)return {reused:true}
      delete ctx.cashCoverage
    }
    if (ctx.snapshot && before.snapshot && before.assignment) {
      const assignment = structuredClone(before.assignment)
      const included=reconciled.success?reconciled.data.reconciliation.rows.filter(row=>row.coverageKind==='included_fill')
        .sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt)||a.eventId.localeCompare(b.eventId)):[]
      const attributed=structuredClone(before)
      const managedFor=(previous:ManagedSlice[])=>assignment.allocations.filter(slice=>units(slice.allocatedQuantity)>0n).map(slice=>{
        const old=previous.find(row=>row.sliceId===slice.sliceId)
        if(old)return {...old,...slice}
        const coverage=included.find(row=>hash([row.reservationId,row.legId,'included-fill'])===slice.sliceId)
        if(!coverage)fail('ASSIGNMENT_RECONCILIATION_REQUIRED')
        return {...slice,instanceId:coverage.instanceId,managedEffectiveFrom:coverage.occurredAt}
      })
      if(reconciled.success){
        for(const [index,coverage] of included.entries()){
          if(before.cashCoverage?.consumedFillIds.includes(coverage.eventId))fail('EXECUTION_ALREADY_COVERED')
          if(await this.repository.entity(principal.principalId,input.accountId,'execution-fact',hash([coverage.eventId,'fill']),tx))fail('EXECUTION_ALREADY_COVERED')
          const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',coverage.reservationId,tx)
          const leg=reservation?.legs.find(l=>l.id===coverage.legId)
          if(!reservation?.boundPolicy||!leg)fail('RESERVATION_REQUIRED')
          if(leg.direction==='sell'){
            const slice=assignment.allocations.find(s=>s.sliceId===leg.allocationSliceId&&s.holdingId===leg.holdingId)
            if(!slice||units(slice.allocatedQuantity)<units(coverage.coveredQuantity))fail('EXECUTION_SLICE_LIMIT')
            slice.allocatedQuantity=decimal(units(slice.allocatedQuantity)-units(coverage.coveredQuantity))
          }else{
            const h=ctx.snapshot.holdings.find(h=>h.assetId===leg.instrumentId)
            if(!h)fail('HOLDING_NOT_FOUND')
            const owned=new Set(before.managedSlices?.filter(s=>s.instanceId===reservation.instanceId).map(s=>s.sliceId)??[])
            let slice=assignment.allocations.find(s=>owned.has(s.sliceId)&&s.holdingId===h.holdingId&&s.basketId===reservation.boundPolicy!.basketId&&s.strategyKey===reservation.boundPolicy!.strategyKey)
            if(!slice){slice={sliceId:hash([reservation.id,leg.id,'included-fill']),holdingId:h.holdingId,accountId:input.accountId,
              basketId:reservation.boundPolicy.basketId,strategyKey:reservation.boundPolicy.strategyKey,allocatedQuantity:'0',expectedHoldingVersion:h.version,sourceRef:coverage.evidenceRef};assignment.allocations.push(slice)}
            slice.allocatedQuantity=decimal(units(slice.allocatedQuantity)+units(coverage.coveredQuantity))
          }
          if(before.managedSlices&&(!included[index+1]||Date.parse(included[index+1].occurredAt)!==Date.parse(coverage.occurredAt))){
            attributed.managedSlices=await this.managedChange(principal,input.accountId,tx,attributed,
              managedFor(attributed.managedSlices??[]),coverage.occurredAt,'confirmed_external_execution')
            attributed.sliceVersion++
          }
        }
      }
      for (const slice of assignment.allocations) {
        const h = ctx.snapshot.holdings.find(r => r.holdingId === slice.holdingId)
        const old = before.snapshot.holdings.find(r => r.holdingId === slice.holdingId)
        if(!h&&old&&units(old.quantity)===0n&&units(slice.allocatedQuantity)===0n)continue
        if (!h || (old&&(h.assetId !== old.assetId || h.market !== old.market || h.currency !== old.currency))) fail('ASSIGNMENT_RECONCILIATION_REQUIRED')
        if(!old&&!reconciled.success)fail('ASSIGNMENT_RECONCILIATION_REQUIRED')
        slice.expectedHoldingVersion = h.version
      }
      assignment.allocations=assignment.allocations.filter(slice=>units(slice.allocatedQuantity)>0n)
      assignment.sourceSnapshotId = ctx.snapshot.snapshotId; projectAccount(ctx.snapshot, assignment); ctx.assignment = assignment
      if(before.managedSlices){
        ctx.managedSlices=await this.managedChange(principal,input.accountId,tx,attributed,
          managedFor(attributed.managedSlices??[]),ctx.snapshot.asOf,'confirmed_snapshot_reconciliation')
        ctx.sliceVersion=Math.max(ctx.sliceVersion,attributed.sliceVersion)
      }else if(reconciled.success&&reconciled.data.reconciliation.rows.some(row=>row.coverageKind==='included_fill'))fail('LEGACY_ASSIGNMENT_RECONCILIATION_REQUIRED')
    }
    // A confirmed snapshot and its included fills are one economic transaction.
    // Retire obligations now; later record_only is an idempotent readback, not a second step.
    if(reconciled.success)for(const row of reconciled.data.reconciliation.rows.filter(r=>r.coverageKind==='included_fill')){
      const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',row.reservationId,tx)
      const leg=reservation?.legs.find(l=>l.id===row.legId)
      if(!reservation?.boundPolicy||!leg||!reservation.instanceId)fail('RESERVATION_REQUIRED')
      const original={instanceId:reservation.instanceId,basketId:reservation.boundPolicy.basketId,strategyKey:reservation.boundPolicy.strategyKey,
        policyVersion:reservation.boundPolicy.policyVersion,policy:reservation.boundPolicy,retired:false}
      const originalView=instanceView(ctx,original)
      await this.applyExecution(principal,input.accountId,{reservationId:reservation.id,legId:leg.id,brokerExecutionId:row.eventId,
        eventType:'fill',instrumentId:leg.instrumentId,direction:leg.direction,quantity:row.coveredQuantity,
        grossAmount:row.coveredGross,feeAmount:row.coveredFee,occurredAt:row.occurredAt,evidenceRef:row.evidenceRef,
        relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true},tx,
        ctx.instances?.[reservation.instanceId]?.retired?{...originalView,assignment:ctx.assignment??null}:originalView)
    }
    if(before.roleAllocationSet){
      const fills=[]
      if(reconciled.success)for(const row of reconciled.data.reconciliation.rows.filter(r=>r.coverageKind==='included_fill')){
        const reservation=await this.repository.entity<Reservation>(principal.principalId,input.accountId,'reservation',row.reservationId,tx)
        const leg=reservation?.legs.find(leg=>leg.id===row.legId)
        if(!reservation||!leg)fail('RESERVATION_REQUIRED')
        fills.push({reservation,leg,quantity:row.coveredQuantity,occurredAt:row.occurredAt,evidenceRef:row.evidenceRef})
      }
      await this.reconcileRoleFacts(principal,input.accountId,tx,before,ctx,fills,transitionFills)
    }
    for (const row of Object.values(ctx.candidates ?? {})) {
      const h = ctx.snapshot?.holdings.find(h => h.holdingId === row.holdingId)
      const old = before.snapshot?.holdings.find(h => h.holdingId === row.holdingId)
      if (h && old && h.assetId === old.assetId && h.market === old.market && h.currency === old.currency) row.expectedHoldingVersion = h.version
      else row.securityIdentityStatus = 'unverified'
    }
    ctx.valuation = null
    for(const closed of closedHoldingRecords(before,ctx))await this.repository.put(tx,principal.principalId,input.accountId,'holding-archive',closed.id,closed)
    if(!deferHistory)await this.repository.put(tx,principal.principalId,input.accountId,'snapshot-history',`${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`,
      {...structuredClone(ctx),revision:ctx.revision+1})
    return {reused:false}
  }

  private async mutateV2(principal: PlatformPrincipal, raw: unknown,diagnostic?:((value:ValidatedOperation)=>void)):Promise<PlatformResult> {
    const input = mutationV2Schema.parse(raw)
    this.authorize(principal, input.accountId, true)
    if (hash(input.payload) !== input.payloadSha256) fail('PAYLOAD_HASH_MISMATCH')
    notifyValidatedOperation(diagnostic,{action:input.action,payloadSha256:input.payloadSha256})
    if(input.action==='expireReservations'&&(input.expectedSnapshotVersion===null||input.expectedSliceVersion===null))fail('VERSION_REQUIRED')
    if(input.action==='cancelRun'&&(input.expectedSnapshotVersion===null||input.expectedSliceVersion===null))fail('VERSION_REQUIRED')
    if (input.action.startsWith('confirm') || input.action === 'activatePolicy' || input.action === 'decidePlan' || input.action === 'decideTransitionPlan') {
      if (!input.confirmation) fail('CONFIRMATION_REQUIRED')
      if (input.expectedSnapshotVersion === null || input.expectedSliceVersion === null) fail('VERSION_REQUIRED')
    }
    await this.retainKnownTransitionSources(principal,input.accountId,input.action)
    const result = await this.repository.command(principal.principalId, input, async (tx, stored) => {
      if (input.action === 'previewTransitionPolicy' || input.action === 'confirmTransitionPolicy')
        return this.mutateTransitionPolicy(principal, input, tx, stored)
      if (input.action === 'previewTransitionPlan' || input.action === 'decideTransitionPlan')
        return this.mutateTransitionPlan(principal, input, tx, stored)
      if (input.action === 'previewTransitionReconciliation' || input.action === 'confirmTransitionReconciliation')
        return this.mutateTransitionReconciliation(principal,input,tx,stored)
      if(input.action==='expireReservations'){
        z.object({}).strict().parse(input.payload)
        const reservations=await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx)
        const releasedReservationIds=await this.expireUnsubmitted(principal,input.accountId,stored,reservations,tx)
        return this.result(principal,input.accountId,stored,{schemaVersion:'fams.two-strategy.result.v2',instanceId:null,
          basketId:null,strategyKey:null,releaseId:null,policyVersion:null,context:stored,releasedReservationIds,
          sharedCash:sharedCash(stored.snapshot,reservations,undefined,stored.cashCoverage)})
      }
      // Previews may persist drafts, never a first implicit account/instance migration.
      const ctx=input.action.startsWith('preview')?structuredClone(stored):stored
      const independentExecution=['previewExecution','confirmExecution'].includes(input.action)&&!('instanceId' in input)
      const dataAction=independentExecution||['previewRoles','confirmRoles','previewPerformanceSeries','confirmPerformanceSeries',
        'previewCoordinatedPlan','confirmCoordinatedPlan'].includes(input.action)
      if(!dataAction)bridgeInstances(ctx, principal.principalId, input.accountId)
      const iid = 'instanceId' in input ? input.instanceId : undefined
      // A fact that already happened is recorded against its own reservation. The
      // instance of that reservation may have been retired later; the original identity
      // of the reservation is used and a retired instance never blocks the fact.
      const factAction = input.action === 'confirmFacts' || input.action === 'confirmExecution'
        || input.action === 'previewExecution'
      const instanceRows = iid ? listInstances(ctx, principal.principalId, input.accountId).filter(i => i.instanceId === iid) : []
      const instance = instanceRows.find(i => !i.retired) ?? null
      const historicalInstance = instanceRows[0] ?? null
      const scopedInstance = instance ?? (factAction ? historicalInstance : null)
      if (iid && (scopedInstance?.policyVersion ?? 0) !== ('expectedInstancePolicyVersion' in input ? input.expectedInstancePolicyVersion : -1)) fail('INSTANCE_POLICY_VERSION_CONFLICT')
      if (iid && !scopedInstance && input.action !== 'previewPolicy' && input.action !== 'activatePolicy') fail('INSTANCE_NOT_FOUND')
      const view = !instance && historicalInstance
        // A retired instance keeps its own identity, but its formal share is read from
        // the confirmed account assignment: the fact is booked against the slice that
        // the reservation named, not against a slice that was handed over later.
        ? { ...instanceView(ctx, { ...historicalInstance, retired: false }), assignment: ctx.assignment ?? null }
        : scopedInstance ? instanceView(ctx, scopedInstance) : ctx
      const oldInput = { accountId: input.accountId, action: input.action, payload: input.payload, payloadSha256: input.payloadSha256,
        idempotencyKey: input.idempotencyKey, expectedSnapshotVersion: input.expectedSnapshotVersion,
        expectedPolicyVersion: view.policyVersion, expectedSliceVersion: input.expectedSliceVersion, confirmation: input.confirmation } as Mutation
      const dataReservations=dataAction?await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx):[]
      const binding = () => hash({ snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion,
        instanceId: iid ?? null, instancePolicyVersion: instance?.policyVersion ?? null,
        valuationIdentity:input.action.includes('Valuation')?hash(ctx.valuation??null):null,
        assignmentPolicies:input.action.includes('Assignment')?Object.values(ctx.instances!).map(i=>[i.instanceId,i.policyVersion,i.policy.policyHash]).sort():null,
        candidateVersion: input.action.includes('Candidates') ? ctx.candidateVersion ?? 0 : null,
        ...(dataAction?{roleVersion:ctx.roleVersion??0,seriesVersion:ctx.seriesVersion??0,
          roleIdentity:hash(ctx.roleAllocationSet??null),valuationIdentity:hash(ctx.valuation??null),
          policies:Object.values(ctx.instances??{}).map(i=>[i.instanceId,i.policyVersion,i.policy.policyHash]).sort(),
          reservationsIdentity:hash(dataReservations),verifiedSources:[...this.factSources(ctx).verifiedArtifacts.entries()].sort()}:{}),
      })
      const response = (data: Record<string, unknown>, status = 'succeeded') => this.result(principal, input.accountId, view,
        { schemaVersion: 'fams.two-strategy.result.v2', instanceId: iid ?? null,...(iid?{}:{basketId:null,strategyKey:null,releaseId:null,policyVersion:null}), ...data }, status)
      if(independentExecution){
        if(input.action==='previewExecution'){
          const fact=executionSchema.parse(input.payload)
          await this.validateIndependentFact(principal,input.accountId,ctx,fact,tx)
          const draft={id:randomUUID(),kind:input.action,payload:fact,payloadHash:hash(fact),contextHash:binding(),instanceId:null,v2:true}
          await this.repository.put(tx,principal.principalId,input.accountId,'draft',draft.id,draft)
          return response({draft,requiredConfirmation:{draftId:draft.id}},'confirmation_required')
        }
        const {draftId}=referenceSchema.parse(input.payload)
        const draft=await this.repository.entity<Draft&{v2?:boolean;instanceId?:string|null}>(principal.principalId,input.accountId,'draft',draftId,tx)
        if(!draft?.v2||draft.instanceId!==null||draft.kind!=='previewExecution'||draft.payloadHash!==hash(draft.payload))fail('DRAFT_MISMATCH')
        if(draft.contextHash!==binding())fail('VERSION_CONFLICT')
        const fact=executionSchema.parse(draft.payload)
        await this.validateIndependentFact(principal,input.accountId,ctx,fact,tx)
        const applied=await this.applyExecution(principal,input.accountId,fact,tx,{...ctx,instanceId:undefined})
        if(!applied.reused)await this.repository.put(tx,principal.principalId,input.accountId,'execution-source-row',
          hash([fact.evidenceRef,fact.eventType]),{factId:hash([fact.brokerExecutionId,fact.eventType]),sourceHash:hash(fact)})
        return response({context:ctx,fact:applied.fact,reused:applied.reused===true})
      }
      if(input.action==='previewCoordinatedPlan'){
        const request=coordinatedPlanPreviewSchema.parse(input.payload)
        const {coordination}=await this.coordinate(principal,input.accountId,tx,ctx,request)
        const payload={request,coordination}
        const draft={id:randomUUID(),kind:input.action,payload,payloadHash:hash(payload),contextHash:binding(),instanceId:null,v2:true}
        await this.repository.put(tx,principal.principalId,input.accountId,'draft',draft.id,draft)
        return response({draft,coordination,requiredConfirmation:{draftId:draft.id}},'confirmation_required')
      }
      if(input.action==='confirmCoordinatedPlan')return this.confirmCoordinated(principal,input,tx,ctx,binding())
      if (input.action.startsWith('preview')) {
        let payload: unknown
        if(input.action==='previewFacts'&&input.payload&&typeof input.payload==='object'&&'reconciliation' in input.payload){
          const reconciled=reconciledFactsSchema.parse(input.payload)
          if(reconciled.snapshot.accountId!==input.accountId||reconciled.snapshot.principalId!==principal.principalId)fail('ACCOUNT_MISMATCH')
          this.validateFactCoverage(principal,ctx,reconciled.snapshot,reconciled.coverage)
          validateObservationSnapshot(reconciled.snapshot,{ ...this.sources, ...this.factSources({ ...ctx, snapshot: reconciled.snapshot }) },this.clock())
          validateHoldingContinuity(ctx.snapshot,reconciled.snapshot)
          if(Date.parse(reconciled.snapshot.asOf)>this.clock().getTime())fail('FUTURE_ACCOUNT_FACT')
          const reservations=await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx)
          const sameSource=ctx.snapshot?.sourceSetSha256===reconciled.snapshot.sourceSetSha256
          if(sameSource&&snapshotMaterial(ctx.snapshot!)!==snapshotMaterial(reconciled.snapshot))fail('SOURCE_IDENTITY_CONFLICT')
          if(ctx.snapshot&&Date.parse(reconciled.snapshot.asOf)<Date.parse(ctx.snapshot.asOf))fail('STALE_ACCOUNT_SNAPSHOT')
          await this.assertSnapshotWatermark(principal,input.accountId,ctx,reconciled.snapshot,tx)
          const identity=await this.repository.entity<{rowsHash:string}>(principal.principalId,input.accountId,'source-reconciliation',reconciled.snapshot.sourceSetSha256,tx)
          if(sameSource&&(!identity||identity.rowsHash!==hash(reconciled.reconciliation.rows)))fail('RECONCILIATION_IDENTITY_CONFLICT')
          if(!sameSource)await this.validateCoverage(principal,reconciled.snapshot,reconciled.reconciliation.rows,reservations,tx)
          await this.knownTransitionTransfersUsing(principal,input.accountId,tx,ctx,reconciled.snapshot)
          payload=reconciled
        } else if(input.action==='previewRoles'){
          payload=validateRoleAllocation(input.payload,ctx,{reservations:dataReservations,verifiedPolicies:this.rolePolicySources(ctx,input.payload)})
          await this.assertRoleHistoryIdentity(principal,input.accountId,payload as RoleAllocationSet,tx)
          await this.assertTransitionOwnershipUsing(principal,input.accountId,tx,ctx,{...ctx,roleAllocationSet:{input:payload as RoleAllocationSet,
            version:(ctx.roleVersion??0)+1,contentHash:roleAllocationContentHash(payload as RoleAllocationSet),effectiveAt:this.clock().toISOString()}})
        } else if(input.action==='previewPerformanceSeries'){
          const series=validateSeriesInput(input.payload,ctx,this.clock())
          if(series.expectedSeriesVersion!==(ctx.seriesVersion??0))fail('SERIES_VERSION_CONFLICT')
          const previous=await this.repository.entity<PerformanceSeriesState>(principal.principalId,input.accountId,'performance-series',series.seriesId,tx)
          if(previous&&previous.contentHash!==performanceSeriesContentHash(series))fail('IMMUTABLE_HISTORY_CONFLICT')
          payload=series
        } else if (input.action === 'previewCandidates') {
          payload = candidatesSchema.parse(input.payload); validateCandidateRows(ctx, payload as z.infer<typeof candidatesSchema>)
        } else if (input.action === 'previewValuation') {
          payload = valuationSchema.parse(input.payload); validateValuation(ctx, payload as z.infer<typeof valuationSchema>, this.clock())
          const value=payload as z.infer<typeof valuationSchema>
          if(value.ledger)validatePerformanceLedger(ctx,value,value.ledger,
            await this.repository.entities<ManagedInterval>(principal.principalId,input.accountId,'managed-slice-interval',tx),this.clock())
        } else if (input.action === 'previewAssignment') {
          const assignment = managedAssignmentSchema.parse(input.payload)
          assignment.effectiveAt??=this.clock().toISOString()
          if(Date.parse(assignment.effectiveAt)>this.clock().getTime())fail('FUTURE_ASSIGNMENT')
          if (assignment.sourceSnapshotId !== ctx.snapshot?.snapshotId) fail('SNAPSHOT_MISMATCH')
          validateManagedSlices(ctx, assignment.allocations, principal.principalId, input.accountId)
          const history=await this.repository.entities<ManagedInterval>(principal.principalId,input.accountId,'managed-slice-interval',tx)
          planManagedReplacement(ctx,assignment.allocations,assignment.effectiveAt,assignment.reason,history)
          const projection={...ctx,managedSlices:assignment.allocations,assignment:{sourceSnapshotId:assignment.sourceSnapshotId,reason:assignment.reason,
            allocations:assignment.allocations.filter(slice=>units(slice.allocatedQuantity)>0n).map(allocationOf)}}
          await this.assertTransitionOwnershipUsing(principal,input.accountId,tx,ctx,projection)
          for (const slice of assignment.allocations) {
            if (Date.parse(slice.managedEffectiveFrom) > this.clock().getTime()) fail('FUTURE_ASSIGNMENT')
            const selected = selectInstance(ctx, principal.principalId, input.accountId, slice.instanceId)
            const metadata=this.factSources(ctx).instruments.get(ctx.snapshot!.holdings.find(h=>h.holdingId===slice.holdingId)!.assetId)
            if(!metadata)fail('INSTRUMENT_METADATA_REQUIRED')
            units(slice.allocatedQuantity,metadata.quantityScale)
            if(units(slice.allocatedQuantity)>0n&&requiresManagedQualification(ctx,slice)){
              const ready = evaluatePlanning(instanceView(projection, selected), this.sources, this.clock())
              if (ready.blockers.length) fail('QUALIFICATION_REQUIRED')
            }
          }
          payload = assignment
        } else if (input.action === 'previewPolicy') payload = parseInstancePolicy(input.payload, input.accountId, instance)
        else {
          if(input.action==='previewFacts'){
            const incoming=snapshotSchema.parse(input.payload)
            this.validateFactCoverage(principal,ctx,incoming,undefined)
            validateObservationSnapshot(incoming,{ ...this.sources, ...this.factSources({ ...ctx, snapshot: incoming }) },this.clock())
            if(ctx.snapshot&&Date.parse(incoming.asOf)<Date.parse(ctx.snapshot.asOf))fail('STALE_ACCOUNT_SNAPSHOT')
            await this.assertSnapshotWatermark(principal,input.accountId,ctx,incoming,tx)
            validateHoldingContinuity(ctx.snapshot,incoming)
          }
          const legacy = await this.preview(principal, oldInput, tx, view)
          const draft = legacy.draft as Draft
          Object.assign(draft, { contextHash: binding(), instanceId: iid ?? null, v2: true })
          await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draft.id, draft)
          return response({ draft, requiredConfirmation: { draftId: draft.id } }, 'confirmation_required')
        }
        const draft = { id: randomUUID(), kind: input.action, payload, payloadHash: hash(payload), contextHash: binding(), instanceId: iid ?? null, v2: true }
        await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draft.id, draft)
        return response({ draft, requiredConfirmation: { draftId: draft.id } }, 'confirmation_required')
      }
      if (input.action.startsWith('confirm') || input.action === 'activatePolicy') {
        const { draftId } = referenceSchema.parse(input.payload)
        const draft = await this.repository.entity<Draft & { instanceId: string | null; v2: boolean }>(principal.principalId, input.accountId, 'draft', draftId, tx)
        const kind = input.action === 'activatePolicy' ? 'previewPolicy' : input.action.replace(/^confirm/, 'preview')
        if (!draft?.v2 || draft.kind !== kind || hash(draft.payload) !== draft.payloadHash || draft.instanceId !== (iid ?? null)) fail('DRAFT_MISMATCH')
        if (draft.contextHash !== binding()) fail('VERSION_CONFLICT')
        if(input.action==='confirmRoles'){
          const prepared=prepareRoleAllocation(draft.payload,ctx,this.clock(),{reservations:dataReservations,verifiedPolicies:this.rolePolicySources(ctx,draft.payload)})
          await this.assertRoleHistoryIdentity(principal,input.accountId,prepared.state.input,tx)
          await this.assertTransitionOwnershipUsing(principal,input.accountId,tx,ctx,{...ctx,roleAllocationSet:prepared.state})
          if(!prepared.reused){
            ctx.roleVersion=prepared.state.version;ctx.roleAllocationSet=prepared.state;ctx.sliceVersion++
            if(!prepared.history)fail('ROLE_HISTORY_REQUIRED')
            await this.repository.put(tx,principal.principalId,input.accountId,'role-allocation-history',prepared.history.id,prepared.history)
          }
          return response({context:ctx,roles:projectRoleAllocation(ctx),reused:prepared.reused})
        } else if(input.action==='confirmPerformanceSeries'){
          const packet=validateSeriesInput(draft.payload,ctx,this.clock())
          if(packet.expectedSeriesVersion!==(ctx.seriesVersion??0))fail('SERIES_VERSION_CONFLICT')
          const contentHash=performanceSeriesContentHash(packet)
          const previous=await this.repository.entity<PerformanceSeriesState>(principal.principalId,input.accountId,'performance-series',packet.seriesId,tx)
          if(previous){
            if(previous.contentHash!==contentHash)fail('IMMUTABLE_HISTORY_CONFLICT')
            return response({context:ctx,series:previous,reused:true})
          }
          const series:PerformanceSeriesState={id:packet.seriesId,packet,version:(ctx.seriesVersion??0)+1,
            confirmedAt:this.clock().toISOString(),contentHash}
          await this.repository.put(tx,principal.principalId,input.accountId,'performance-series',series.id,series)
          ctx.seriesVersion=series.version;ctx.activeSeriesId=series.id
          return response({context:ctx,series,reused:false})
        } else if (input.action === 'confirmCandidates') {
          const payload = candidatesSchema.parse(draft.payload); validateCandidateRows(ctx, payload)
          ctx.candidates ??= {}
          for (const row of payload.rows) ctx.candidates[row.holdingId] = { ...row, effectiveAt: this.clock().toISOString() }
          ctx.candidateVersion = (ctx.candidateVersion ?? 0) + 1
        } else if (input.action === 'confirmValuation') {
          const payload = valuationSchema.parse(draft.payload); validateValuation(ctx, payload, this.clock())
          if(payload.ledger){
            validatePerformanceLedger(ctx,payload,payload.ledger,
              await this.repository.entities<ManagedInterval>(principal.principalId,input.accountId,'managed-slice-interval',tx),this.clock())
            await this.repository.put(tx,principal.principalId,input.accountId,'performance-ledger',payload.ledger.ledgerId,payload.ledger)
            for(const interval of payload.ledger.intervals)for(const flow of interval.allocationFlows)
              await this.repository.put(tx,principal.principalId,input.accountId,'performance-flow',flow.flowId,performanceFlowIdentity(interval.intervalKey,flow))
          }
          ctx.valuation = payload
        } else if (input.action === 'activatePolicy') {
          const policy = parseInstancePolicy(draft.payload, input.accountId, instance)
          if (!policy.activeStageId) fail('POLICY_STAGE_REQUIRED')
          const activePolicy = { ...policy, activatedAt: this.clock().toISOString(), humanReceiptRef: `local-confirmation:${input.idempotencyKey}` }
          ctx.instances![iid!] = { instanceId: iid!, basketId: policy.basketId, strategyKey: policy.strategyKey,
            policyVersion: policy.policyVersion, policy: activePolicy, retired: false }
        } else if (input.action === 'confirmAssignment') {
          const payload = managedAssignmentSchema.parse(draft.payload)
          if(payload.sourceSnapshotId!==ctx.snapshot?.snapshotId)fail('SNAPSHOT_MISMATCH')
          validateManagedSlices(ctx, payload.allocations, principal.principalId, input.accountId)
          const active = await this.repository.entities<Reservation>(principal.principalId, input.accountId, 'reservation', tx)
          if (active.some(r => r.status !== 'released' && r.status !== 'settled')) fail('UNRECONCILED_RESERVATION')
          const projection={...ctx,managedSlices:payload.allocations,assignment:{sourceSnapshotId:payload.sourceSnapshotId,reason:payload.reason,
            allocations:payload.allocations.filter(slice=>units(slice.allocatedQuantity)>0n).map(allocationOf)}}
          await this.assertTransitionOwnershipUsing(principal,input.accountId,tx,ctx,projection)
          if(ctx.roleAllocationSet)validateRoleAllocation({...ctx.roleAllocationSet.input,expectedRoleVersion:ctx.roleVersion??0},projection,
            {reservations:active,verifiedPolicies:this.factSources(ctx).verifiedArtifacts})
          for (const slice of payload.allocations) {
            const selected = selectInstance(ctx, principal.principalId, input.accountId, slice.instanceId)
            if(units(slice.allocatedQuantity)>0n&&requiresManagedQualification(ctx,slice)
              &&evaluatePlanning(instanceView(projection, selected), this.sources, this.clock()).blockers.length)fail('QUALIFICATION_REQUIRED')
          }
          ctx.managedSlices = await this.managedChange(principal,input.accountId,tx,ctx,payload.allocations,payload.effectiveAt??this.clock().toISOString(),payload.reason)
          ctx.assignment = { sourceSnapshotId: payload.sourceSnapshotId, reason: payload.reason,
            allocations: ctx.managedSlices.map(allocationOf) }
          ctx.sliceVersion++
        } else {
          // Reuse the existing fact/ledger kernel with a V2-bound draft and the original instance policy.
          const oldDraft = { ...draft, contextHash: hash(view) }
          if (input.action !== 'confirmFacts') await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draftId, oldDraft)
          if (input.action === 'confirmFacts') {
            const reconciled = await this.reconcileAccountFactsUsing(principal, input, tx, ctx, draft.payload)
            if (reconciled.reused) return response({context:ctx,reused:true,transition:projectTransition(ctx,principal.principalId,input.accountId)})
          } else {
            const beforeExecution=structuredClone(ctx)
            const fact = executionSchema.parse(draft.payload)
            const reservation = fact.reservationId ? await this.repository.entity<Reservation>(principal.principalId, input.accountId, 'reservation', fact.reservationId, tx) : null
            if (reservation && reservation.instanceId !== iid) fail('INSTANCE_SCOPE_MISMATCH')
            const executionView = reservation?.boundPolicy ? { ...view, policy: reservation.boundPolicy, policyVersion: reservation.boundPolicy.policyVersion } : view
            await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draftId, { ...oldDraft, contextHash: hash(executionView) })
            const applied=await this.confirmExecution(principal, oldInput, tx, executionView)
            if(applied.reused){
              await this.repository.put(tx,principal.principalId,input.accountId,'draft',draftId,draft)
              return response({context:ctx,reused:true,transition:projectTransition(ctx,principal.principalId,input.accountId)})
            }
            if (fact.positionEffectPolicy === 'record_only' && !reservation) {
              await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draftId, draft)
              return response({ context: ctx, fact: applied.fact, transition: projectTransition(ctx, principal.principalId, input.accountId) })
            }
            ctx.snapshot = executionView.snapshot; ctx.snapshotVersion = executionView.snapshotVersion
            await this.retainTransferCoverageUsing(principal,input.accountId,tx,beforeExecution,ctx)
            if(ctx.factCoverage&&ctx.snapshot)ctx.factCoverage={...ctx.factCoverage,sourceSetSha256:ctx.snapshot.sourceSetSha256}
            if(executionView.assignment){
              const ownedBefore=new Set((view.assignment?.allocations??[]).map(s=>s.sliceId))
              const ownedAfter=new Set(executionView.assignment.allocations.map(s=>s.sliceId))
              const other=(ctx.assignment?.allocations??[]).filter(s=>!ownedBefore.has(s.sliceId)&&!ownedAfter.has(s.sliceId))
              ctx.assignment={...executionView.assignment,allocations:[...other,...executionView.assignment.allocations]}
              for(const slice of ctx.assignment.allocations){
                const h=ctx.snapshot!.holdings.find(h=>h.holdingId===slice.holdingId)
                if(!h)fail('HOLDING_NOT_FOUND')
                slice.expectedHoldingVersion=h.version
              }
              projectAccount(ctx.snapshot!,ctx.assignment)
            }else ctx.assignment=null
            ctx.sliceVersion = executionView.sliceVersion
            if(executionView.cashCoverage)ctx.cashCoverage=executionView.cashCoverage
            if (ctx.assignment) {
              const nextManaged = ctx.assignment.allocations.filter(slice=>units(slice.allocatedQuantity)>0n).map(slice => {
              const old = ctx.managedSlices?.find(s => s.sliceId === slice.sliceId)
              if (old) return { ...old, ...slice }
              if (!reservation?.instanceId || !reservation.boundPolicy || slice.basketId !== reservation.boundPolicy.basketId) fail('ASSIGNMENT_RECONCILIATION_REQUIRED')
              return { ...slice, instanceId: reservation.instanceId, managedEffectiveFrom: fact.occurredAt }
              })
              ctx.managedSlices=await this.managedChange(principal,input.accountId,tx,beforeExecution,nextManaged,fact.occurredAt,'confirmed_external_execution')
              ctx.assignment.allocations=ctx.managedSlices.map(allocationOf)
            }
            if(beforeExecution.roleAllocationSet)await this.reconcileRoleFacts(principal,input.accountId,tx,beforeExecution,ctx,
              fact.eventType==='fill'&&fact.positionEffectPolicy==='apply'&&reservation&&fact.quantity!==null
                ?[{reservation,leg:reservation.legs.find(leg=>leg.id===fact.legId)!,quantity:fact.quantity,
                  occurredAt:fact.occurredAt,evidenceRef:fact.evidenceRef}]:[])
            for(const row of Object.values(ctx.candidates??{})){
              const h=ctx.snapshot?.holdings.find(h=>h.holdingId===row.holdingId)
              if(h)row.expectedHoldingVersion=h.version
            }
            ctx.valuation = null
            for(const closed of closedHoldingRecords(beforeExecution,ctx,fact.occurredAt))await this.repository.put(tx,principal.principalId,input.accountId,'holding-archive',closed.id,closed)
            if(ctx.snapshotVersion!==beforeExecution.snapshotVersion)await this.repository.put(tx,principal.principalId,input.accountId,'snapshot-history',
              `${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`,{...structuredClone(ctx),revision:ctx.revision+1})
          }
          // Retain the original V2 preview bytes; no old caller may consume this draft.
          await this.repository.put(tx, principal.principalId, input.accountId, 'draft', draftId, draft)
        }
        await this.repository.put(tx, principal.principalId, input.accountId, 'transition-history', input.idempotencyKey,
          { action: input.action, at: this.clock().toISOString(), context: structuredClone(ctx) })
        return response({ context: ctx, transition: projectTransition(ctx, principal.principalId, input.accountId) })
      }
      if (!instance) fail('INSTANCE_NOT_FOUND')
      if (input.action === 'startRun') {
        const reservations=await this.repository.entities<Reservation>(principal.principalId,input.accountId,'reservation',tx)
        await this.expireUnsubmitted(principal,input.accountId,ctx,reservations,tx)
        return this.startRun(principal, oldInput, tx, view)
      }
      if (input.action === 'cancelRun' || input.action === 'decidePlan') {
        if(input.action==='decidePlan'&&ctx.roleAllocationSet)fail('COORDINATED_PLAN_REQUIRED')
        const runId = (input.payload as { runId?: string })?.runId
        if (!runId) fail('RUN_NOT_FOUND')
        const run = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', runId, tx)
        if (!run || run.instanceId !== iid) fail('INSTANCE_SCOPE_MISMATCH')
        return input.action === 'cancelRun' ? this.cancelRun(principal, oldInput, tx, view) : this.decidePlan(principal, oldInput, tx, view)
      }
      fail('ACTION_NOT_IMPLEMENTED')
    })
    if (input.action === 'startRun' && typeof result.runId === 'string' && !this.scheduled.has(result.runId)) {
      const runId = result.runId
      const persisted = await this.repository.entity<PlatformRun>(principal.principalId, input.accountId, 'run', runId)
      if (persisted?.status === 'queued') {
        const timer = setTimeout(() => {
          this.scheduled.delete(runId)
          const work = this.executeRun(principal, input.accountId, runId).catch(async () => {
            await this.internalRunChange(principal, input.accountId, runId, 'failed', run => { run.status = 'failed'; run.completedAt = this.clock().toISOString(); run.blockers = ['RUN_EXECUTION_FAILED'] })
          }).finally(() => this.inFlight.delete(work))
          this.inFlight.add(work)
        }, 25)
        timer.unref(); this.scheduled.set(runId, timer)
      }
    }
    if (input.action === 'cancelRun') {
      const timer = this.scheduled.get((input.payload as { runId: string }).runId)
      if (timer) { clearTimeout(timer); this.scheduled.delete((input.payload as { runId: string }).runId) }
    }
    return {...result,schemaVersion:'fams.two-strategy.result.v2',instanceId:'instanceId' in input?input.instanceId:null}
  }
}
