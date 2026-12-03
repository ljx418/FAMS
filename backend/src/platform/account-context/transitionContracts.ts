import { z } from 'zod'
import { dateTimeSchema, decimalSchema, hashSchema, idSchema, snapshotSchema, units,explicitInstanceId,compareTransitionCashInstants } from './contracts.js'
import { budgetStrategyKeys } from './coreSwingContracts.js'
import { cashCoverageRowSchema, factCoverageSchema } from './instances.js'

export const transitionVersion = z.number().int().safe().nonnegative()
export const transitionCurrency = z.enum(['CNY', 'HKD', 'USD'])
export const transitionMoney = decimalSchema.refine(value => {
  try { units(value, 2); return true } catch { return false }
}, 'INVALID_MONEY')
export const transitionQuantity = decimalSchema.refine(value => {
  try { return units(value) > 0n } catch { return false }
}, 'POSITIVE_QUANTITY_REQUIRED')
const text = z.string().trim().min(1).max(4096)
const rows = <T extends z.ZodTypeAny>(schema: T) => z.array(schema).max(1000)
const distinct = (values: readonly string[]) => new Set(values).size === values.length
export const transitionSourceSchema = z.object({
  sourceRef: text, sourceSha256: hashSchema, rowId: idSchema, asOf: dateTimeSchema,
}).strict()
export const fundingBatchRefSchema = z.object({
  principalId: idSchema, sourceAccountId: idSchema, fundingBatchId: idSchema,
}).strict()
export type FundingBatchRef = z.infer<typeof fundingBatchRefSchema>
export const independentFundingClaimSchema = z.object({
  schemaVersion: z.literal('fams.independent-funding-claim.v1'), principalId: idSchema, accountId: idSchema,
  currency: transitionCurrency, bindingId: idSchema, bindingSha256: hashSchema, familyKey: hashSchema,
  batchRef: fundingBatchRefSchema, independentPurposeId: idSchema,
  economicOrigin: z.object({ namespace: idSchema, id: idSchema, sourceRef: text, sourceSha256: hashSchema,
    rowId: idSchema, firstAvailableAt: dateTimeSchema, initialCapacity: transitionMoney }).strict(),
  snapshotId: idSchema, sourceSetSha256: hashSchema, cashMaterialSha256: hashSchema,
  currentBalance: transitionMoney, asOf: dateTimeSchema, validUntil: dateTimeSchema,
  excludedBatchRefs: rows(fundingBatchRefSchema).min(1), disjointOriginKeys: rows(hashSchema), coveredExecutionIds: rows(hashSchema),
}).strict().superRefine((value, context) => {
  for (const amount of [value.currentBalance,value.economicOrigin.initialCapacity]) {
    try { if (units(amount,2)<0n) context.addIssue({code:'custom',message:'INDEPENDENT_FUNDING_AMOUNT_INVALID'}) }
    catch { context.addIssue({code:'custom',message:'INDEPENDENT_FUNDING_AMOUNT_INVALID'}) }
  }
  if (Date.parse(value.economicOrigin.firstAvailableAt) > Date.parse(value.asOf)
    || Date.parse(value.asOf) >= Date.parse(value.validUntil)) context.addIssue({code:'custom',message:'INDEPENDENT_FUNDING_INTERVAL_INVALID'})
  for (const ids of [value.coveredExecutionIds, value.disjointOriginKeys,
    value.excludedBatchRefs.map(row=>`${row.principalId}:${row.sourceAccountId}:${row.fundingBatchId}`)])
    if (!distinct(ids)) context.addIssue({code:'custom',message:'DUPLICATE_INDEPENDENT_FUNDING_ID'})
})
export type IndependentFundingClaim = z.infer<typeof independentFundingClaimSchema>
export const independentFundingSourceSchema = z.object({ ref: text, claim: independentFundingClaimSchema }).strict()
export const independentFundingSelectionSchema = z.object({ independentPurposeId: idSchema, releaseId: idSchema }).strict()
export const ppFundingBridgeClaimSchema = z.object({
  schemaVersion:z.literal('fams.transition-pp-funding-bridge.v1'),principalId:idSchema,accountId:idSchema,
  currency:z.literal('CNY'),batchRef:fundingBatchRefSchema,
  ppScopeSha256:hashSchema,stageInputSha256:hashSchema,ledgerSha256:hashSchema,
  commonSessionsSha256:hashSchema,lookthroughSha256:hashSchema,
  redemption:z.object({planId:idSchema,planVersion:z.number().int().positive(),planHash:hashSchema,legId:idSchema,
    batchId:idSchema,instrumentId:idSchema,fundingKey:hashSchema,settlementEventId:idSchema,settlementEvidenceId:idSchema,
    settlementEventSha256:hashSchema}).strict(),
  parts:rows(z.object({partKey:hashSchema,obligationId:idSchema,settlementEventId:idSchema,
    settlementEventSha256:hashSchema,partSha256:hashSchema}).strict()).min(1),
  asOf:dateTimeSchema,validUntil:dateTimeSchema,
}).strict().superRefine((value,context)=>{
  if(!distinct(value.parts.map(row=>row.partKey)))context.addIssue({code:'custom',message:'DUPLICATE_PP_BRIDGE_PART'})
  if(Date.parse(value.validUntil)<=Date.parse(value.asOf))context.addIssue({code:'custom',message:'PP_BRIDGE_INTERVAL_INVALID'})
})
export type PpFundingBridgeClaim=z.infer<typeof ppFundingBridgeClaimSchema>
export const ppFundingBridgeSourceSchema=z.object({ref:text,claim:ppFundingBridgeClaimSchema}).strict()
export const transferFundingSnapshotPinSchema=z.object({snapshotId:idSchema,snapshotVersion:transitionVersion,
  sourceSetSha256:hashSchema,cashMaterialSha256:hashSchema,cashAsOf:dateTimeSchema}).strict()
export const transferAvailabilityContinuitySchema=z.object({
  schemaVersion:z.literal('fams.transfer-availability-continuity.v1'),principalId:idSchema,
  sourceAccountId:idSchema,targetAccountId:idSchema,currency:transitionCurrency,
  debitPartKey:hashSchema,debitPartSha256:hashSchema,creditPartKey:hashSchema,creditPartSha256:hashSchema,
  anchorLinkId:hashSchema,anchorLinkSha256:hashSchema,originalTargetPin:transferFundingSnapshotPinSchema,
  targetPin:transferFundingSnapshotPinSchema,originalNet:transitionMoney,immutableBridgeSha256:hashSchema,originalAvailableAt:dateTimeSchema,
  paid:rows(z.object({economicFillKey:hashSchema,paymentSha256:hashSchema,fragmentKey:hashSchema,
    fromNet:transitionMoney,toNet:transitionMoney}).strict()),
  includedSpent:transitionMoney,remainingNet:transitionMoney,asOf:dateTimeSchema,validUntil:dateTimeSchema,
}).strict()
export type TransferAvailabilityContinuity=z.infer<typeof transferAvailabilityContinuitySchema>
const externalSpendRange=z.object({fromNet:transitionMoney,toNet:transitionMoney}).strict()
export const externalPaymentBodySchema=z.object({principalId:idSchema,accountId:idSchema,currency:transitionCurrency,
  executionFactId:hashSchema,storedFactSha256:hashSchema,brokerNamespace:idSchema,market:idSchema,brokerExecutionId:idSchema,
  paidAmount:transitionMoney,debitedAt:dateTimeSchema,includedSnapshotPin:transferFundingSnapshotPinSchema}).strict()
export const externalPaymentSourceSchema=z.object({ref:text,source:transitionSourceSchema,payment:externalPaymentBodySchema}).strict()
export type ExternalPaymentSource=z.infer<typeof externalPaymentSourceSchema>
export const externalSpendClaimSchema=z.object({
  schemaVersion:z.literal('fams.external-spend-attribution.v1'),principalId:idSchema,accountId:idSchema,currency:transitionCurrency,
  fact:z.object({executionFactId:hashSchema,sourceFactSha256:hashSchema,storedFactSha256:hashSchema,
    brokerNamespace:idSchema,market:idSchema,brokerExecutionId:idSchema,instrumentId:idSchema,
    occurredAt:dateTimeSchema,grossAmount:transitionMoney,feeAmount:transitionMoney,paidAmount:transitionMoney}).strict(),
  debit:z.object({source:transitionSourceSchema,payment:externalPaymentBodySchema}).strict(),
  attribution:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('batch'),batchRef:fundingBatchRefSchema,rootPolicyId:idSchema,rootRulesDigest:hashSchema,
      executionLocalPolicyId:idSchema,allocations:rows(externalSpendRange.extend({partKey:hashSchema,partSha256:hashSchema}).strict()).min(1)}).strict(),
    z.object({kind:z.literal('independent'),originSource:z.object({ref:text,sha256:hashSchema}).strict(),
      originClaim:independentFundingClaimSchema,allocations:rows(externalSpendRange).min(1)}).strict(),
  ]),coverageAliases:rows(z.object({reconciliationId:idSchema,changeSha256:hashSchema}).strict()).optional(),
  asOf:dateTimeSchema,validUntil:dateTimeSchema,
}).strict().superRefine((value,context)=>{
  const payment=value.debit.payment,fact=value.fact
  if(payment.principalId!==value.principalId||payment.accountId!==value.accountId||payment.currency!==value.currency
    ||payment.executionFactId!==fact.executionFactId||payment.storedFactSha256!==fact.storedFactSha256
    ||payment.brokerNamespace!==fact.brokerNamespace||payment.market!==fact.market||payment.brokerExecutionId!==fact.brokerExecutionId
    ||payment.paidAmount!==fact.paidAmount)context.addIssue({code:'custom',message:'EXTERNAL_SPEND_PAYMENT_MISMATCH'})
  try{
    if(compareTransitionCashInstants(fact.occurredAt,payment.debitedAt)>0||compareTransitionCashInstants(payment.debitedAt,value.debit.source.asOf)>0
      ||compareTransitionCashInstants(value.debit.source.asOf,value.asOf)>0||compareTransitionCashInstants(value.asOf,value.validUntil)>=0
      ||compareTransitionCashInstants(payment.debitedAt,payment.includedSnapshotPin.cashAsOf)>0
      ||compareTransitionCashInstants(payment.includedSnapshotPin.cashAsOf,value.debit.source.asOf)>0)
      context.addIssue({code:'custom',message:'EXTERNAL_SPEND_INTERVAL_INVALID'})
  }catch{context.addIssue({code:'custom',message:'EXTERNAL_SPEND_INTERVAL_INVALID'})}
  let total=0n
  try{
    if(units(fact.grossAmount,2)+units(fact.feeAmount,2)!==units(fact.paidAmount,2)||units(fact.paidAmount,2)<=0n)
      context.addIssue({code:'custom',message:'EXTERNAL_SPEND_AMOUNT_MISMATCH'})
    const seen:Array<{key:string;from:bigint;to:bigint}>=[]
    for(const part of value.attribution.allocations){
      const from=units(part.fromNet,2),to=units(part.toNet,2),key='partKey'in part?part.partKey:'origin'
      if(from<0n||to<=from||seen.some(row=>row.key===key&&row.from<to&&from<row.to))
        context.addIssue({code:'custom',message:'EXTERNAL_SPEND_RANGE_INVALID'})
      total+=to-from;seen.push({key,from,to})
    }
    if(total!==units(fact.paidAmount,2))context.addIssue({code:'custom',message:'EXTERNAL_SPEND_AMOUNT_MISMATCH'})
  }catch{context.addIssue({code:'custom',message:'EXTERNAL_SPEND_AMOUNT_MISMATCH'})}
  const attribution=value.attribution
  if(!distinct((value.coverageAliases??[]).map(row=>`${row.reconciliationId}:${row.changeSha256}`)))
    context.addIssue({code:'custom',message:'EXTERNAL_SPEND_DUPLICATE_ALIAS'})
  if(attribution.kind==='batch'&&(attribution.batchRef.principalId!==value.principalId)
    ||attribution.kind==='independent'&&(attribution.originClaim.principalId!==value.principalId
      ||attribution.originClaim.accountId!==value.accountId||attribution.originClaim.currency!==value.currency))
    context.addIssue({code:'custom',message:'EXTERNAL_SPEND_SCOPE_MISMATCH'})
})
export type ExternalSpendClaim=z.infer<typeof externalSpendClaimSchema>
export const externalSpendSourceSchema=z.object({ref:text,claim:externalSpendClaimSchema}).strict()
export const transferFundingClaimSchema=z.object({
  schemaVersion:z.literal('fams.transfer-funding-origin.v1'),principalId:idSchema,sourceAccountId:idSchema,targetAccountId:idSchema,
  batchRef:fundingBatchRefSchema,policyRootId:idSchema,rulesDigest:hashSchema,purposeId:idSchema,
  intentPlanId:idSchema,intentStepId:idSchema,debitPartKey:hashSchema,debitPartSha256:hashSchema,
  creditPartKey:hashSchema,creditPartSha256:hashSchema,
  sourceSnapshotPin:transferFundingSnapshotPinSchema,targetSnapshotPin:transferFundingSnapshotPinSchema,
  availableEvidenceAt:dateTimeSchema,fxClaimSha256:hashSchema.nullable(),
  parts:rows(z.object({obligationId:idSchema,releaseLegId:idSchema,settlementPartKey:hashSchema,
    settlementEvidenceSha256:hashSchema,settlementPartSha256:hashSchema,sourceCurrency:transitionCurrency,targetCurrency:transitionCurrency,
    fromNet:transitionMoney,toNet:transitionMoney,debitNet:transitionMoney,debitFee:transitionMoney,
    creditGross:transitionMoney,creditFee:transitionMoney,creditNet:transitionMoney}).strict()).min(1),
  asOf:dateTimeSchema,validUntil:dateTimeSchema,
}).strict().superRefine((value,context)=>{
  if(value.sourceAccountId===value.targetAccountId||value.batchRef.principalId!==value.principalId
    ||value.batchRef.sourceAccountId!==value.sourceAccountId)context.addIssue({code:'custom',message:'TRANSFER_FUNDING_SCOPE_MISMATCH'})
  if(Date.parse(value.asOf)>=Date.parse(value.validUntil)||Date.parse(value.sourceSnapshotPin.cashAsOf)>Date.parse(value.asOf)
    ||Date.parse(value.targetSnapshotPin.cashAsOf)>Date.parse(value.asOf)||Date.parse(value.availableEvidenceAt)>Date.parse(value.asOf))
    context.addIssue({code:'custom',message:'TRANSFER_FUNDING_INTERVAL_INVALID'})
  if(!distinct(value.parts.map(row=>`${row.settlementPartKey}:${row.fromNet}:${row.toNet}`)))
    context.addIssue({code:'custom',message:'TRANSFER_FUNDING_DUPLICATE_PART'})
  for(const part of value.parts)try{
    if(units(part.toNet,2)<=units(part.fromNet,2)||units(part.toNet,2)-units(part.fromNet,2)!==units(part.debitNet,2)+units(part.debitFee,2)
      ||units(part.creditGross,2)!==units(part.creditFee,2)+units(part.creditNet,2))
      context.addIssue({code:'custom',message:'TRANSFER_FUNDING_AMOUNT_MISMATCH'})
  }catch{context.addIssue({code:'custom',message:'TRANSFER_FUNDING_AMOUNT_MISMATCH'})}
})
export type TransferFundingClaim=z.infer<typeof transferFundingClaimSchema>
export const transferFundingSourceSchema=z.object({ref:text,claim:transferFundingClaimSchema}).strict()
export const transitionFundingRefSchema = z.object({
  bindingId: idSchema, fundingBatchRef: fundingBatchRefSchema,
}).strict()
export const transitionScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unmanaged_residual'), quantity: transitionQuantity }).strict(),
  z.object({ kind: z.literal('transition_role'), roleId: idSchema,
    roleVersion: transitionVersion, quantity: transitionQuantity }).strict(),
])
export type TransitionScope = z.infer<typeof transitionScopeSchema>
export const lotOwnerScopeSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('unmanaged_residual')}).strict(),
  z.object({kind:z.literal('transition_role'),roleId:idSchema}).strict(),
  z.object({kind:z.literal('managed_slice'),sliceId:idSchema,roleId:idSchema.nullable()}).strict(),
])
export const lotPartRefSchema=z.object({rootKey:hashSchema,partId:idSchema}).strict()
export const profitEvidenceRefSchema=z.object({ref:text,sha256:hashSchema}).strict()
export const lotRootSchema=z.object({
  acquisitionNamespace:idSchema,acquisitionEventId:idSchema,componentId:idSchema,
  holdingId:idSchema,assetId:idSchema,market:idSchema,currency:transitionCurrency,
  quantity:transitionQuantity,costAmount:transitionMoney,buyFeeAmount:transitionMoney,requiredProfitAmount:transitionMoney,
  source:transitionSourceSchema,
  parts:rows(z.object({partId:idSchema,fromQuantity:decimalSchema,toQuantity:transitionQuantity,
    costAmount:transitionMoney,buyFeeAmount:transitionMoney,requiredProfitAmount:transitionMoney,
    dividendAmount:transitionMoney,dividendBasis:z.enum(['excluded','additional','cost_adjusted']),ownerScope:lotOwnerScopeSchema,
  }).strict()).min(1),
  legacyAliases:rows(z.object({lotRef:idSchema,sourceRef:text,sourceSha256:hashSchema}).strict()),
  legAllocations:rows(z.object({sourceRef:text,sourceSha256:hashSchema,sourceLegId:idSchema,partIds:rows(idSchema).min(1)}).strict()),
}).strict()
export type LotRoot=z.infer<typeof lotRootSchema>
export const lotProfitClaimSchema=z.object({
  schemaVersion:z.literal('fams.lot-profit-evidence.v1'),kind:z.enum(['release','directive','realized']),
  principalId:idSchema,accountId:idSchema,holdingId:idSchema,assetId:idSchema,market:idSchema,currency:transitionCurrency,
  snapshotId:idSchema,snapshotVersion:transitionVersion,sourceSetSha256:hashSchema,holdingVersion:transitionVersion,
  roleVersion:transitionVersion,sliceVersion:transitionVersion,scope:lotOwnerScopeSchema,targetId:idSchema,ruleSha256:hashSchema,
  roots:rows(lotRootSchema).min(1),selectedParts:rows(lotPartRefSchema).min(1),
  disjointLegacyLots:rows(z.object({lotRef:idSchema,sourceRef:text,sourceSha256:hashSchema}).strict()),
  execution:z.object({evidenceSha256:hashSchema,legId:idSchema,quantity:transitionQuantity,price:decimalSchema.nullable(),
    gross:transitionMoney,fee:transitionMoney.nullable(),tax:transitionMoney.nullable()}).strict(),
  parentEvidenceSha256:hashSchema.nullable(),
  realizedFill:z.object({ownerKind:z.enum(['transition','reservation']),ownerId:idSchema,legId:idSchema,
    eventId:idSchema,brokerExecutionId:idSchema,eventSha256:hashSchema}).strict().nullable(),
  settlementEvidence:z.object({eventId:idSchema,sha256:hashSchema}).strict().optional(),
  supersedesRealizedSha256:hashSchema.optional(),
  asOf:dateTimeSchema,validUntil:dateTimeSchema,
}).strict().superRefine((value,context)=>{
  if(Date.parse(value.asOf)>=Date.parse(value.validUntil))context.addIssue({code:'custom',message:'LOT_PROFIT_INTERVAL_INVALID'})
  if(value.kind==='realized'?!value.parentEvidenceSha256||!value.realizedFill:value.parentEvidenceSha256!==null||value.realizedFill!==null)
    context.addIssue({code:'custom',message:'LOT_PROFIT_KIND_MISMATCH'})
  if((value.settlementEvidence||value.supersedesRealizedSha256)
    &&(value.kind!=='realized'||value.realizedFill?.ownerKind!=='transition')
    ||value.supersedesRealizedSha256&&!value.settlementEvidence)
    context.addIssue({code:'custom',message:'LOT_REALIZED_SETTLEMENT_SCOPE_INVALID'})
  if(!distinct(value.selectedParts.map(row=>`${row.rootKey}:${row.partId}`))
    ||value.roots.reduce((sum,row)=>sum+row.parts.length+row.legacyAliases.length+row.legAllocations.length,0)>1000)
    context.addIssue({code:'custom',message:'LOT_PROFIT_PART_SET_INVALID'})
})
export type LotProfitClaim=z.infer<typeof lotProfitClaimSchema>
export type LotPartRef=z.infer<typeof lotPartRefSchema>
export const lotProfitSourceSchema=z.object({ref:text,claim:lotProfitClaimSchema}).strict()
export const transitionReasonSchema = z.enum([
  'allocation_reduction', 'documented_risk_exit', 'user_selected_release', 'profit_release',
])
export const transitionDirectiveSchema=z.object({
  directiveId:idSchema,holdingId:idSchema,
  scope:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('unmanaged_residual')}).strict(),
    z.object({kind:z.literal('transition_role'),roleId:idSchema}).strict(),
  ]),effect:z.enum(['exit','suspend','review_conflict']),reasonType:transitionReasonSchema,
  ruleRef:idSchema,ruleSha256:hashSchema,...transitionSourceSchema.shape,
  effectiveFrom:dateTimeSchema,validUntil:dateTimeSchema,releaseCondition:text,profitEvidence:profitEvidenceRefSchema.optional(),
}).strict().refine(value=>Date.parse(value.validUntil)>Date.parse(value.effectiveFrom),'DIRECTIVE_INTERVAL_INVALID')
export type TransitionDirectiveInput=z.infer<typeof transitionDirectiveSchema>
const ruleSchema = z.object({
  ruleId: idSchema, reasonType: transitionReasonSchema, holdingIds: rows(idSchema),
  maximumQuantity: transitionQuantity.nullable(), limitPrice: decimalSchema.nullable(),
  minimumNetProfit: transitionMoney.nullable(), ...transitionSourceSchema.shape,
}).strict()
const batchInputSchema = z.object({
  batchLocalId: idSchema, sourceAccountId: idSchema, releaseRuleId: idSchema,
  scope: transitionScopeSchema, purposeId: idSchema, existingBatchRef: fundingBatchRefSchema.nullable(),
}).strict()
const fundingBindingSchema = z.object({
  bindingId: idSchema, instanceId: explicitInstanceId, runId: idSchema, runSha256: hashSchema, batchLocalId: idSchema,
}).strict()
export const transitionPolicySchema = z.object({
  schemaVersion: z.literal('fams.transition-policy.v1'),
  mode: z.enum(['transition', 'target_operating']), selectedStage: idSchema.nullable(),
  templateRefs: rows(z.object({ ruleId: idSchema, sourceRef: text, sourceSha256: hashSchema }).strict()),
  scope: rows(z.object({ holdingId: idSchema, roleId: idSchema.nullable() }).strict()),
  releaseRules: rows(ruleSchema), fundingBatches: rows(batchInputSchema), runFundingBindings: rows(fundingBindingSchema),
  importedFundingBindings:rows(z.object({bindingId:idSchema,instanceId:explicitInstanceId,runId:idSchema,runSha256:hashSchema,
    fundingBatchRef:fundingBatchRefSchema,sourcePolicyId:idSchema,purposeId:idSchema}).strict()).optional(),
  directives:rows(transitionDirectiveSchema).optional(),revokedDirectiveIds:rows(idSchema).optional(),
  fundingBindingReleases: rows(z.object({ bindingId: idSchema, independentPurposeId: idSchema,
    fundingSourceRef: text, fundingSourceSha256: hashSchema }).strict()).optional(),
  targets: rows(z.object({ layer: z.enum(['implementation', 'terminal']), budgetKey: z.enum(budgetStrategyKeys),
    bucket: z.enum(['cash', 'gold', 'bond', 'equity']).nullable().optional(), currency: transitionCurrency,
    amount: transitionMoney.nullable(), priority: transitionVersion.nullable(),
    weightPercent: z.number().min(0).max(100).nullable() }).strict()),
  cashBufferAmount: transitionMoney.nullable(), completionTolerance: transitionMoney.nullable(),
  rules: rows(z.object({ ruleId: idSchema, calendarId: idSchema.nullable(), calendarSha256: hashSchema.nullable(),
    timezone: text, minimumCommonTradingDays: transitionVersion.nullable(),
    minimumCalendarDays: transitionVersion.nullable(), batchCap: transitionMoney.nullable(),
    monthCap: transitionMoney.nullable(), instrumentCap: transitionMoney.nullable(),
    dailyCap: transitionMoney.nullable(), ...transitionSourceSchema.shape }).strict()),
  effectiveFrom: dateTimeSchema, validUntil: dateTimeSchema, ...transitionSourceSchema.shape,
}).strict().superRefine((value, context) => {
  if (Date.parse(value.validUntil) <= Date.parse(value.effectiveFrom))
    context.addIssue({ code: 'custom', message: 'POLICY_INTERVAL_INVALID' })
  for (const keys of [value.releaseRules.map(row => row.ruleId), value.fundingBatches.map(row => row.batchLocalId),
    [...value.runFundingBindings,...(value.importedFundingBindings??[])].map(row => row.bindingId), value.rules.map(row=>row.ruleId),
    (value.fundingBindingReleases??[]).map(row=>row.bindingId),
    (value.directives??[]).map(row=>row.directiveId),value.revokedDirectiveIds??[],
    value.targets.map(row => `${row.layer}:${row.budgetKey}:${row.bucket ?? 'strategy'}`)])
    if (!distinct(keys)) context.addIssue({ code: 'custom', message: 'DUPLICATE_TRANSITION_POLICY_ID' })
  const rules = new Set(value.releaseRules.map(row => row.ruleId))
  const batches = new Set(value.fundingBatches.map(row => row.batchLocalId))
  if (value.fundingBatches.some(row => !rules.has(row.releaseRuleId))
    || value.runFundingBindings.some(row => !batches.has(row.batchLocalId)))
    context.addIssue({ code: 'custom', message: 'TRANSITION_REFERENCE_NOT_FOUND' })
  if ((value.fundingBindingReleases??[]).some(row=>[...value.runFundingBindings,...(value.importedFundingBindings??[])].some(binding=>binding.bindingId===row.bindingId)))
    context.addIssue({code:'custom',message:'TRANSITION_BINDING_RETAIN_RELEASE_CONFLICT'})
  if((value.directives??[]).some(row=>value.revokedDirectiveIds?.includes(row.directiveId)))
    context.addIssue({code:'custom',message:'TRANSITION_DIRECTIVE_RETAIN_REVOKE_CONFLICT'})
})
export type TransitionPolicy = z.infer<typeof transitionPolicySchema>
export const releaseSelectionSchema = z.object({
  kind: z.literal('release'), stepId: idSchema, holdingId: idSchema,
  expectedHoldingVersion: transitionVersion.refine(value => value > 0), scope: transitionScopeSchema,
  ruleId: idSchema, quantity: transitionQuantity, limitPrice: decimalSchema.nullable(),
  reasonType: transitionReasonSchema, fundingBatchRef: fundingBatchRefSchema.nullable().optional(),
  profitEvidence:profitEvidenceRefSchema.optional(),
}).strict().refine(value => {
  try { return units(value.quantity) === units(value.scope.quantity) } catch { return false }
}, 'RELEASE_SCOPE_QUANTITY_MISMATCH')
const dependentStep = { stepId: idSchema, dependsOnStepIds: rows(idSchema) }
export const transitionSelectionSchema = z.union([
  releaseSelectionSchema,
  z.object({ kind: z.literal('funding_intent'), ...dependentStep,
    targetBudgetKey: z.enum(budgetStrategyKeys), amount: transitionMoney.nullable(), currency: transitionCurrency,
    comparisonRef:z.object({rowId:idSchema,basisSha256:hashSchema}).strict().optional() }).strict(),
  z.object({ kind: z.literal('transfer_intent'), ...dependentStep, targetAccountId: idSchema.nullable(),
    targetWorkbench: z.enum(['alipay', 'tonghuashun', 'hk_us']), amount: transitionMoney.nullable(),
    currency: transitionCurrency }).strict(),
  z.object({ kind: z.literal('qualified_run'), ...dependentStep, instanceId: explicitInstanceId,
    runId: idSchema, runSha256: hashSchema, bindingId: idSchema, fundingBatchRef: fundingBatchRefSchema }).strict(),
])
export type TransitionSelection = z.infer<typeof transitionSelectionSchema>
const withdrawalSchema = z.object({ obligationId: idSchema, expectedVersion: transitionVersion,
  quantity: transitionQuantity }).strict()
export const transitionPlanPreviewSchema = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('propose'), expectedPlanHeadVersion: transitionVersion,
    policyId: idSchema, policyVersion: transitionVersion, supersedesPlanId: idSchema.nullable(),
    selection: rows(transitionSelectionSchema).min(1) }).strict(),
  z.object({ intent: z.literal('withdraw_unsubmitted'), expectedPlanHeadVersion: transitionVersion,
    withdrawals: rows(withdrawalSchema).min(1), reason: text }).strict(),
]).superRefine((value, context) => {
  const ids = value.intent === 'propose' ? value.selection.map(row => row.stepId)
    : value.withdrawals.map(row => row.obligationId)
  if (!distinct(ids)) context.addIssue({ code: 'custom', message: 'DUPLICATE_TRANSITION_STEP' })
  if (value.intent !== 'propose') return
  const links = new Map(value.selection.map(row => [row.stepId, 'dependsOnStepIds' in row ? row.dependsOnStepIds : []]))
  const active = new Set<string>(), complete = new Set<string>()
  const visit = (id: string): boolean => {
    if (!links.has(id) || active.has(id)) return false
    if (complete.has(id)) return true
    active.add(id)
    for (const dependency of links.get(id)!) if (!visit(dependency)) return false
    active.delete(id); complete.add(id); return true
  }
  if ([...links.keys()].some(id => !visit(id))) context.addIssue({ code: 'custom', message: 'TRANSITION_DEPENDENCY_INVALID' })
})
export const transitionPlanDecisionSchema = z.object({
  draftId: idSchema, decision: z.enum(['accept_subset', 'reject', 'withdraw_unsubmitted']),
  selectedStepIds: rows(idSchema), withdrawals: rows(withdrawalSchema), reason: text,
}).strict().superRefine((value, context) => {
  if (!distinct(value.selectedStepIds) || !distinct(value.withdrawals.map(row => row.obligationId)))
    context.addIssue({ code: 'custom', message: 'DUPLICATE_TRANSITION_STEP' })
  if ((value.decision === 'accept_subset' && (!value.selectedStepIds.length || value.withdrawals.length))
    || (value.decision === 'reject' && (value.selectedStepIds.length || value.withdrawals.length))
    || (value.decision === 'withdraw_unsubmitted' && (value.selectedStepIds.length || !value.withdrawals.length)))
    context.addIssue({ code: 'custom', message: 'TRANSITION_DECISION_PAYLOAD_MISMATCH' })
})
const orderIdentity = { eventId: idSchema, obligationId: idSchema, legId: idSchema,
  brokerNamespace: idSchema, market: idSchema, brokerOrderId: idSchema,
  occurredAt: dateTimeSchema, recordedAt: dateTimeSchema, currency: transitionCurrency, source: transitionSourceSchema }
export const settlementPartSchema = z.object({ settlementPartId: idSchema, fillId: idSchema,
  quantity: transitionQuantity, gross: transitionMoney, fee: transitionMoney.nullable(),
  tax: transitionMoney.nullable(), net: transitionMoney.nullable() }).strict().superRefine((value, context) => {
  try {
    if (value.fee !== null && value.tax !== null && value.net !== null
      && units(value.gross, 2) - units(value.fee, 2) - units(value.tax, 2) !== units(value.net, 2))
      context.addIssue({ code: 'custom', message: 'SETTLEMENT_NET_MISMATCH' })
  } catch { context.addIssue({ code: 'custom', message: 'INVALID_MONEY' }) }
})
const settlementPartsSchema = rows(settlementPartSchema).min(1).superRefine((parts, context) => {
  if (!distinct(parts.map(part => part.settlementPartId)))
    context.addIssue({ code: 'custom', message: 'SETTLEMENT_PART_IDENTITY_CONFLICT' })
})
export const transitionEventSchema = z.discriminatedUnion('eventType', [
  z.object({ ...orderIdentity, eventType: z.literal('submitted'), quantity: transitionQuantity }).strict(),
  z.object({ ...orderIdentity, eventType: z.literal('fill'), brokerExecutionId: idSchema,
    quantity: transitionQuantity, gross: transitionMoney, fee: transitionMoney.nullable(),
    tax: transitionMoney.nullable(), net: transitionMoney.nullable() }).strict(),
  z.object({ ...orderIdentity, eventType: z.literal('cancel'), cancelId: idSchema, quantity: transitionQuantity }).strict(),
  z.object({ ...orderIdentity, eventType: z.literal('settled'), settlementId: idSchema,
    parts: settlementPartsSchema }).strict(),
])
export type TransitionEvent = z.infer<typeof transitionEventSchema>
const coverageBase = { obligationId: idSchema, legId: idSchema, expectedVersion: transitionVersion, snapshotId: idSchema }
export const transitionCoverageRowSchema = z.discriminatedUnion('kind', [
  z.object({ ...coverageBase, kind: z.literal('uncovered'), unsubmittedQuantity: decimalSchema,
    uncoveredOrders: rows(z.object({ orderKey: idSchema, quantity: decimalSchema }).strict()),
    uncoveredFillIds: rows(idSchema) }).strict(),
  z.object({ ...coverageBase, kind: z.literal('open_order'), orderKey: idSchema, brokerOrderId: idSchema,
    openQuantity: decimalSchema, sellableDeductedQuantity: decimalSchema, cashFrozenAmount: transitionMoney,
    source: transitionSourceSchema }).strict(),
  z.object({ ...coverageBase, kind: z.literal('included_fill'), eventId: idSchema, fillId: idSchema,
    orderKey: idSchema, quantity: transitionQuantity, gross: transitionMoney, fee: transitionMoney.nullable(),
    tax: transitionMoney.nullable(), net: transitionMoney.nullable(), includedInHolding: z.literal(true),
    cashLocation: z.enum(['available', 'inTransit', 'not_included']), source: transitionSourceSchema }).strict(),
  z.object({ ...coverageBase, kind: z.literal('included_settlement'), eventId: idSchema, settlementId: idSchema,
    parts: settlementPartsSchema, cashLocation: z.enum(['available', 'inTransit']),
    source: transitionSourceSchema }).strict(),
])
export const transferPartSchema = z.object({
  transferRef: idSchema, partId: idSchema, transferNamespace: idSchema,
  direction: z.enum(['debit', 'credit']), principalId: idSchema, accountId: idSchema,
  counterpartyAccountId: idSchema.nullable(), currency: transitionCurrency,
  gross: transitionMoney, fee: transitionMoney.nullable(), net: transitionMoney,
  occurredAt: dateTimeSchema, snapshotId: idSchema, sourceSetSha256: hashSchema,
  ...transitionSourceSchema.shape, includedInBalance: z.boolean(), withdrawableProofRef: text.nullable(),
  fx: z.object({ baseCurrency: transitionCurrency, quoteCurrency: transitionCurrency,
    rate: decimalSchema, ...transitionSourceSchema.shape }).strict().nullable(),
  supersedesPartId: idSchema.nullable(), fundingBatchRef: fundingBatchRefSchema.nullable(),
}).strict().superRefine((value,context)=>{
  if(value.counterpartyAccountId===value.accountId)context.addIssue({code:'custom',message:'TRANSFER_ACCOUNT_CONFLICT'})
  if(value.fee!==null&&units(value.gross,2)-units(value.fee,2)!==units(value.net,2))
    context.addIssue({code:'custom',message:'TRANSFER_NET_MISMATCH'})
  if(value.fx&&units(value.fx.rate)<=0n)context.addIssue({code:'custom',message:'TRANSFER_FX_REQUIRED'})
})
export type TransferPart = z.infer<typeof transferPartSchema>
export const cashProofSchema = z.object({
  snapshotId: idSchema, sourceSetSha256: hashSchema,
  availableBasis: z.enum(['settled_exclusive', 'tradeable_includes_unsettled', 'unknown']),
  withdrawableAmount: transitionMoney.nullable(), excludedSettlementIds: rows(idSchema),
  unsettledSales: rows(z.object({ settlementId: idSchema, net: transitionMoney.nullable(),
    includedInAvailable: z.boolean(), source: transitionSourceSchema }).strict()),
  ...transitionSourceSchema.shape, validUntil: dateTimeSchema,
}).strict()
export const transitionReconciliationSchema = z.object({
  expectedObligationVersions: rows(z.object({ obligationId: idSchema, expectedVersion: transitionVersion }).strict()),
  snapshot: snapshotSchema.nullable(),
  coverage: z.object({ baselineSnapshotVersion: transitionVersion, sourceSetSha256: hashSchema.nullable(),
    factCoverage: factCoverageSchema.nullable(), originalRows: rows(cashCoverageRowSchema),
    transitionRows: rows(transitionCoverageRowSchema),
    externalChanges: rows(z.object({ eventId: idSchema, holdingId: idSchema.nullable(),
      kind: z.enum(['external_trade', 'cash_transfer', 'corporate_action']),
      source: transitionSourceSchema, explanation: text }).strict()) }).strict(),
  events: rows(transitionEventSchema), cashProof: cashProofSchema.nullable(), transferParts: rows(transferPartSchema),
  transferPartSelections:rows(hashSchema).optional(),
  lotExecutionEvidence:rows(z.object({ownerKind:z.enum(['transition','reservation']),ownerId:idSchema,eventId:idSchema,
    ref:text,sha256:hashSchema}).strict()).optional(),
  externalSpendEvidence:rows(z.object({ref:text,sha256:hashSchema}).strict()).optional(),
  externalPaymentEvidence:rows(z.object({ref:text,sha256:hashSchema}).strict()).optional(),
  transferLinks: rows(z.object({ intentPlanId: idSchema, intentStepId: idSchema,
    debit: transferPartSchema, credit: transferPartSchema,
    expectedSourceSnapshotVersion: transitionVersion, expectedTargetSnapshotVersion: transitionVersion,
    fundingProof:z.object({ref:text,sha256:hashSchema}).strict().optional(),
    availabilityContinuityProof:z.object({ref:text,sha256:hashSchema}).strict().optional() }).strict()),
}).strict().superRefine((value, context) => {
  const count = value.events.length + value.transferParts.length + value.transferLinks.length
    + value.coverage.originalRows.length + value.coverage.transitionRows.length + value.coverage.externalChanges.length+(value.lotExecutionEvidence?.length??0)
    +(value.externalSpendEvidence?.length??0)+(value.externalPaymentEvidence?.length??0)+(value.transferPartSelections?.length??0)
  if (count > 1000) context.addIssue({ code: 'custom', message: 'TRANSITION_ROW_LIMIT_EXCEEDED' })
  for (const keys of [value.events.map(row => row.eventId), value.expectedObligationVersions.map(row => row.obligationId),
    (value.lotExecutionEvidence??[]).map(row=>`${row.ownerKind}:${row.ownerId}:${row.eventId}`),
    (value.externalSpendEvidence??[]).map(row=>row.ref),
    (value.externalPaymentEvidence??[]).map(row=>row.ref),
    value.transferPartSelections??[],
    value.transferParts.map(row=>`${row.transferNamespace}:${row.transferRef}:${row.direction}:${row.partId}:${row.accountId}`)])
    if (!distinct(keys)) context.addIssue({ code: 'custom', message: 'DUPLICATE_TRANSITION_EVENT' })
  if (value.snapshot && value.coverage.sourceSetSha256 !== value.snapshot.sourceSetSha256)
    context.addIssue({ code: 'custom', message: 'SOURCE_IDENTITY_CONFLICT' })
})
export type TransitionReconciliation = z.infer<typeof transitionReconciliationSchema>
export const transitionPayloadSchemas = {
  previewTransitionPolicy: z.object({ expectedModeVersion: transitionVersion,
    expectedTransitionPolicyVersion: transitionVersion, policy: transitionPolicySchema }).strict(),
  confirmTransitionPolicy: z.object({ draftId: idSchema }).strict(),
  previewTransitionPlan: transitionPlanPreviewSchema,
  decideTransitionPlan: transitionPlanDecisionSchema,
  previewTransitionReconciliation: transitionReconciliationSchema,
  confirmTransitionReconciliation: z.object({ draftId: idSchema }).strict(),
} as const
export type TransitionAction = keyof typeof transitionPayloadSchemas
export const transitionActions = Object.keys(transitionPayloadSchemas) as TransitionAction[]
export const transitionConfirmationActions: readonly TransitionAction[] = [
  'confirmTransitionPolicy', 'decideTransitionPlan', 'confirmTransitionReconciliation',
]
