import { checkQuoteEvidence, ETF_QUOTE_MAX_AGE_MS } from '../../services/market-data/quoteEvidence.js'
import { z } from 'zod'
import { buildPortfolioDecisionKernel } from '../../services/allocation/portfolioDecisionKernel.js'
import { decimalSchema, hashSchema, idSchema, dateTimeSchema, units, decimal, hash, fail, type Snapshot } from './contracts.js'
import { hasCompleteFactCoverage, type AccountContext } from './repository.js'
import { projectAccountRisk } from './accountRisk.js'
import type { LegacyManualPlanSource } from './coreSwingContracts.js'
import type { VerifiedPlanning } from './normalSources.js'
import type { AccountBinding } from './accountTransition.js'
import type { IndependentFundingClaim,PpFundingBridgeClaim,LotProfitClaim,TransferFundingClaim,TransferPart,ExternalSpendClaim,ExternalPaymentSource } from './transitionContracts.js'
import {compareTransitionCashInstants} from './contracts.js'
import { ppProjectionDate, validateCurrentPpStage, type VerifiedPpStage } from './ppStageEvidence.js'
import { legacyInstanceId, listInstances } from './instances.js'

const timestamp = dateTimeSchema
export const legSchema = z.object({
  id: idSchema, instrumentId: idSchema, holdingId: idSchema.nullable(),
  allocationSliceId: idSchema.nullable().default(null),
  direction: z.enum(['buy', 'sell']), quantity: decimalSchema, price: decimalSchema,
  fee: decimalSchema, amount: decimalSchema, sourceRef: z.string().min(1).max(4096),
}).strict()
export type AdviceLeg = z.infer<typeof legSchema>

export const planningEvidenceSchema = z.object({
  instanceScope: z.object({ instanceId: z.string().min(1), basketId: idSchema,
    policyHash: hashSchema, snapshotHash: hashSchema, assignmentHash: hashSchema,
    basketTotal: decimalSchema }).strict().optional(),
  accountId: idSchema, snapshotHash: hashSchema, policyHash: hashSchema,
  strategyKey: z.enum(['permanent_portfolio', 'industry_etf_rotation_cn']),
  releaseId: idSchema, ruleSha256: hashSchema, registrySha256: hashSchema.nullable(),
  asOf: timestamp, expiresAt: timestamp, latestCompleteSession: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceSha256: hashSchema, qualificationId: idSchema,
  instruments: z.array(z.object({ instrumentId: idSchema, symbol: idSchema, assetType: z.enum(['ETF', 'fund', 'stock', 'cash']),
    quantityScale: z.number().int().min(0).max(8), lotSize: decimalSchema,
    market: idSchema, currency: z.enum(['CNY', 'USD', 'HKD']), sourceSha256: hashSchema }).strict()),
  quotes: z.array(z.object({ instrumentId: idSchema, price: decimalSchema, kind: z.enum(['quote', 'close', 'nav']),
    observedAt: timestamp, publishedAt: timestamp, sessionId: z.string().min(1), sourceSha256: hashSchema }).strict()),
  executionTerms: z.array(z.object({ instrumentId: idSchema, feeAmount: decimalSchema,
    settlement: z.enum(['known', 'unknown']), cooling: z.enum(['known', 'not_applicable', 'unknown']),
    maxSlippageBps: z.number().finite().min(0).max(100), evidenceRef: z.string().min(1) }).strict()),
  risk: z.object({ snapshotId: idSchema, missingDimensions: z.array(z.string()), withinLimits: z.boolean(),
    projectedMaximumLossPercent: z.number().finite().min(0).max(100),
    evidenceRefs: z.array(z.string().min(1)).min(1) }).strict(),
  // The existing engine produces these legs. This adapter validates and projects;
  // it does not invent a replacement ETF rule or rerun its historical study.
  engineOutput: z.object({ inputHash: hashSchema, ruleSha256: hashSchema, registrySha256: hashSchema.nullable(),
    evidenceRef: z.string().min(1), legs: z.array(legSchema),
    portfolio: z.object({ accountTotal: decimalSchema,
      currentWeights: z.object({ cash: z.number(), gold: z.number(), bond: z.number(), equity: z.number() }).strict(),
    }).strict().nullable(),
  }).strict(),
}).strict()
export type PlanningEvidence = z.infer<typeof planningEvidenceSchema>
export type Qualification = {
  id: string; strategyKey: PlanningEvidence['strategyKey']; releaseId: string; ruleSha256: string; registrySha256: string | null
  implementationReceiptSha256: string; researchReceiptSha256: string; predicateSha256: string
  allowedAccounts: readonly string[]; allowedCapabilities: readonly string[]
  validFrom: string; validUntil: string; status: 'active' | 'suspended' | 'retired'
  implementationReceiptRef: string; researchReceiptRef: string
  forwardRequirement: 'required' | 'not_applicable'; forwardReceiptRef: string | null; forwardReceiptSha256: string | null
  forwardNotApplicableEvidenceRef: string | null
  humanResearchAcceptanceRef: string; humanResearchAcceptanceSha256: string
  allowedMarkets: readonly string[]; predicateRef: string; independentExpectedRef: string; independentExpectedSha256: string
  predicateResult: { status: 'passed' | 'failed' | 'insufficient'; formulaRef: string; requiredCheckIds: readonly string[];
    checks: readonly { id: string; status: 'passed' | 'failed' | 'insufficient'; evidenceRef: string }[] }
}
export type InstrumentMetadata = PlanningEvidence['instruments'][number] & { effectiveFrom: string; effectiveUntil: string | null }
export const registrySchema = z.object({
  registrySha256: hashSchema, releaseId: idSchema, ruleSha256: hashSchema, sourceRef: z.string().min(1),
  effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema.nullable(),
  members: z.array(z.object({ instrumentId: idSchema, symbol: idSchema, market: idSchema,
    currency: z.enum(['CNY', 'USD', 'HKD']), effectiveFrom: dateTimeSchema,
    effectiveUntil: dateTimeSchema.nullable() }).strict()).min(1),
}).strict()
export type Registry = z.infer<typeof registrySchema>
export type PlanningCalendar = { asOf: string; validUntil: string; latestCompleteSession: string; sourceRef: string; sourceSha256: string;
  tradingIntervals: readonly { opensAt: string; closesAt: string; sessionId?: string }[] }
export const transitionPolicyPurposeSchema = z.enum([
  'transition_policy', 'transition_template', 'transition_release_rule', 'transition_funding_rule',
])
export type TransitionPolicyPurpose = z.infer<typeof transitionPolicyPurposeSchema>
export const transitionPolicyRefSchema = z.object({
  ref: z.string().min(1).max(4096), sha256: hashSchema,
  purposes: z.array(transitionPolicyPurposeSchema).min(1).max(4)
    .refine(values => new Set(values).size === values.length, 'DUPLICATE_TRANSITION_SOURCE_PURPOSE'),
}).strict()
export type PlanningSources = {
  // Trusted startup configuration, not fields accepted from HTTP/MCP/UI callers.
  qualifications: ReadonlyMap<string, Qualification>
  evidence: ReadonlyMap<string, PlanningEvidence>
  instruments: ReadonlyMap<string, InstrumentMetadata>
  verifiedArtifacts: ReadonlyMap<string, string>
  registries?: ReadonlyMap<string, Registry>
  calendars: ReadonlyMap<string, PlanningCalendar>
  factSources?: readonly {
    principalId: string; accountId: string; target: { instanceId: string; policyHash: string } | null
    effectiveFrom: string; validUntil: number; validUntilInstant?:string; instruments: readonly InstrumentMetadata[]
    executionRefs: readonly { ref: string; sha256: string; factKind?:'cash_transfer'; snapshotSourceSetSha256?:string }[]
    rolePolicyRefs: readonly { ref: string; sha256: string }[]
    transitionPolicyRefs?: readonly z.infer<typeof transitionPolicyRefSchema>[]
    independentFundingSources?: readonly { ref: string; claim: IndependentFundingClaim }[]
    ppFundingBridges?: readonly {ref:string;claim:PpFundingBridgeClaim}[]
    lotProfitClaims?:readonly {ref:string;claim:LotProfitClaim}[]
    transferFundingClaims?:readonly {ref:string;claim:TransferFundingClaim}[]
    externalSpendClaims?:readonly {ref:string;claim:ExternalSpendClaim}[]
    externalPaymentSources?:readonly ExternalPaymentSource[]
    transferPartSources?:readonly TransferPart[]
  }[]
  currentAccount?: AccountContext
  normalMode?: boolean
  // Trusted complete account inventory; never narrowed to a caller's visible subset.
  knownAccounts?: ReadonlyMap<string,ReadonlySet<string>>
  accountBindings?: readonly (AccountBinding & { validUntil: number })[]
  syntheticControl?: boolean
  verifiedPlanning?: ReadonlyMap<string, VerifiedPlanning>
  verifiedByQualification?: ReadonlyMap<string, VerifiedPlanning>
  planningBlockers?: ReadonlyMap<string, readonly string[]>
  planningEntryBlockers?: ReadonlyMap<string, readonly string[]>
  recalculateModified?: (ctx: AccountContext, original: PlanningEvidence, legs: AdviceLeg[]) => PlanningEvidence
  legacyManualPlans?: ReadonlyMap<string, LegacyManualPlanSource>
}
export const emptyPlanningSources = (): PlanningSources => ({ qualifications: new Map(), evidence: new Map(), instruments: new Map(), verifiedArtifacts: new Map(), calendars: new Map(), registries: new Map() })

const currentInterval = (row: { effectiveFrom: string; effectiveUntil: string | null }, now: Date) =>
  dateTimeSchema.safeParse(row.effectiveFrom).success && Date.parse(row.effectiveFrom) <= now.getTime()
  && (row.effectiveUntil === null || (dateTimeSchema.safeParse(row.effectiveUntil).success && Date.parse(row.effectiveUntil) > now.getTime()))

export function accountFactSources(sources: PlanningSources, principalId: string, accountId: string, now: Date,
  instanceId?: string, policyHash?: string) {
  const executionRefs = new Map<string, string>(), conflictingExecutionRefs = new Set<string>()
  const transitionPolicyRefs = new Map<string, { sha256: string; purposes: ReadonlySet<TransitionPolicyPurpose> }>()
  const conflictingTransitionRefs = new Set<string>()
  const independentFundingSources = new Map<string, IndependentFundingClaim>(), conflictingIndependentRefs = new Set<string>()
  const ppFundingBridges=new Map<string,PpFundingBridgeClaim>(),conflictingPpRefs=new Set<string>()
  const lotProfitClaims=new Map<string,LotProfitClaim>(),conflictingLotRefs=new Set<string>()
  const transferFundingClaims=new Map<string,TransferFundingClaim>(),conflictingTransferFundingRefs=new Set<string>()
  const externalSpendClaims=new Map<string,ExternalSpendClaim>(),conflictingExternalSpendRefs=new Set<string>()
  const externalPaymentSources=new Map<string,ExternalPaymentSource>(),conflictingExternalPaymentRefs=new Set<string>()
  const transferPartSources=new Map<string,TransferPart>(),conflictingTransferPartRefs=new Set<string>()
  const accountExecutionHashes=new Map<string,string|null>()
  const executionRefDeadlines=new Map<string,string>()
  for (const row of sources.factSources ?? []) {
    if (row.principalId !== principalId || row.accountId !== accountId || row.target
      || Date.parse(row.effectiveFrom) > now.getTime() || row.validUntil <= now.getTime()) continue
    for(const item of row.executionRefs){
      const prior=accountExecutionHashes.get(item.ref)
      accountExecutionHashes.set(item.ref,prior===undefined||prior===item.sha256?item.sha256:null)
      const deadline=row.validUntilInstant??new Date(row.validUntil).toISOString(),old=executionRefDeadlines.get(item.ref)
      if(!old||compareTransitionCashInstants(deadline,old)<0)executionRefDeadlines.set(item.ref,deadline)
    }
    for (const item of row.independentFundingSources ?? []) {
      const prior=independentFundingSources.get(item.ref)
      if (prior && hash(prior)!==hash(item.claim)) conflictingIndependentRefs.add(item.ref)
      independentFundingSources.set(item.ref,item.claim)
    }
    for(const item of row.ppFundingBridges??[]){
      const prior=ppFundingBridges.get(item.ref)
      if(prior&&hash(prior)!==hash(item.claim))conflictingPpRefs.add(item.ref)
      ppFundingBridges.set(item.ref,item.claim)
    }
    for(const item of row.lotProfitClaims??[]){
      if(Date.parse(item.claim.asOf)>now.getTime()||Date.parse(item.claim.validUntil)<=now.getTime())continue
      const prior=lotProfitClaims.get(item.ref)
      if(prior&&hash(prior)!==hash(item.claim))conflictingLotRefs.add(item.ref)
      if(item.claim.principalId!==principalId||item.claim.accountId!==accountId
        ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))conflictingLotRefs.add(item.ref)
      lotProfitClaims.set(item.ref,item.claim)
    }
    for(const item of row.transferFundingClaims??[]){
      if(Date.parse(item.claim.asOf)>now.getTime()||Date.parse(item.claim.validUntil)<=now.getTime())continue
      const prior=transferFundingClaims.get(item.ref)
      if(prior&&hash(prior)!==hash(item.claim))conflictingTransferFundingRefs.add(item.ref)
      if(item.claim.principalId!==principalId||item.claim.sourceAccountId!==accountId
        ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))conflictingTransferFundingRefs.add(item.ref)
      transferFundingClaims.set(item.ref,item.claim)
    }
    for(const item of row.externalSpendClaims??[]){
      if(Date.parse(item.claim.asOf)>now.getTime()||Date.parse(item.claim.validUntil)<=now.getTime())continue
      const prior=externalSpendClaims.get(item.ref)
      if(prior&&hash(prior)!==hash(item.claim))conflictingExternalSpendRefs.add(item.ref)
      if(item.claim.principalId!==principalId||item.claim.accountId!==accountId
        ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))conflictingExternalSpendRefs.add(item.ref)
      externalSpendClaims.set(item.ref,item.claim)
    }
    for(const item of [...(row.externalPaymentSources??[]),...(row.externalSpendClaims??[]).map(({claim})=>({
      ref:claim.debit.source.sourceRef,source:claim.debit.source,payment:claim.debit.payment}))]){
      const prior=externalPaymentSources.get(item.ref)
      if(prior&&hash(prior)!==hash(item))conflictingExternalPaymentRefs.add(item.ref)
      if(item.ref!==item.source.sourceRef||item.source.sourceSha256!==hash(item.payment)
        ||item.payment.principalId!==principalId||item.payment.accountId!==accountId)conflictingExternalPaymentRefs.add(item.ref)
      externalPaymentSources.set(item.ref,item)
    }
    for(const part of row.transferPartSources??[]){
      const prior=transferPartSources.get(part.sourceRef)
      if(part.principalId!==principalId||part.accountId!==accountId||prior&&hash(prior)!==hash(part))conflictingTransferPartRefs.add(part.sourceRef)
      transferPartSources.set(part.sourceRef,part)
    }
  }
  for (const ref of conflictingIndependentRefs) independentFundingSources.delete(ref)
  for(const ref of conflictingPpRefs)ppFundingBridges.delete(ref)
  for(const ref of conflictingLotRefs)lotProfitClaims.delete(ref)
  for(const [ref,claim]of lotProfitClaims)if(accountExecutionHashes.get(ref)!==hash(claim))lotProfitClaims.delete(ref)
  for(const ref of conflictingTransferFundingRefs)transferFundingClaims.delete(ref)
  for(const [ref,claim]of transferFundingClaims)if(accountExecutionHashes.get(ref)!==hash(claim))transferFundingClaims.delete(ref)
  for(const ref of conflictingExternalSpendRefs)externalSpendClaims.delete(ref)
  for(const [ref,claim]of externalSpendClaims)if(accountExecutionHashes.get(ref)!==hash(claim))externalSpendClaims.delete(ref)
  for(const ref of conflictingExternalPaymentRefs)externalPaymentSources.delete(ref)
  for(const [ref,item]of externalPaymentSources)if(accountExecutionHashes.get(ref)!==hash(item.payment))externalPaymentSources.delete(ref)
  for(const ref of conflictingTransferPartRefs)transferPartSources.delete(ref)
  for(const [ref,part]of transferPartSources)if(accountExecutionHashes.get(ref)!==hash(part))transferPartSources.delete(ref)
  const namedTransfers:Array<{ref:string;sha256:string;snapshotSourceSetSha256:string}>=[]
  if (!sources.normalMode) return { instruments: sources.instruments, verifiedArtifacts: sources.verifiedArtifacts, executionRefs,executionRefDeadlines,namedTransfers,transitionPolicyRefs,independentFundingSources,ppFundingBridges,lotProfitClaims,transferFundingClaims,externalSpendClaims,externalPaymentSources,transferPartSources }
  const instruments = new Map<string, InstrumentMetadata>(), conflicts = new Set<string>()
  const verifiedArtifacts = new Map<string, string>(), conflictingRefs = new Set<string>()
  for (const row of sources.factSources ?? []) {
    if (row.principalId !== principalId || row.accountId !== accountId || Date.parse(row.effectiveFrom) > now.getTime()) continue
    // Classification restricts the account snapshot; it grants no targeted fact access.
    for(const item of row.executionRefs)if(item.factKind==='cash_transfer'&&item.snapshotSourceSetSha256
      &&hashSchema.safeParse(item.snapshotSourceSetSha256).success)
      namedTransfers.push({ref:item.ref,sha256:item.sha256,snapshotSourceSetSha256:item.snapshotSourceSetSha256})
    // An expired source loses confirmation authority, not its known classification.
    if(row.validUntil<=now.getTime())continue
    if(row.target&&(row.target.instanceId!==instanceId||row.target.policyHash!==policyHash))continue
    // Account policy authority never inherits an instance role-policy grant.
    if (!row.target) for (const item of row.transitionPolicyRefs ?? []) {
      const prior = transitionPolicyRefs.get(item.ref)
      if (prior && prior.sha256 !== item.sha256) conflictingTransitionRefs.add(item.ref)
      transitionPolicyRefs.set(item.ref, { sha256: item.sha256,
        purposes: new Set([...(prior?.purposes ?? []), ...item.purposes]) })
    }
    for (const item of row.instruments) {
      if (!currentInterval(item, now)) continue
      const prior = instruments.get(item.instrumentId)
      if (prior && hash(prior) !== hash(item)) conflicts.add(item.instrumentId)
      instruments.set(item.instrumentId, item)
    }
    for (const { ref, sha256 } of row.executionRefs) {
      if (executionRefs.has(ref) && executionRefs.get(ref) !== sha256) conflictingExecutionRefs.add(ref)
      executionRefs.set(ref, sha256)
    }
    for (const { ref, sha256 } of row.rolePolicyRefs) {
      if (verifiedArtifacts.has(ref) && verifiedArtifacts.get(ref) !== sha256) conflictingRefs.add(ref)
      verifiedArtifacts.set(ref, sha256)
    }
  }
  for (const ref of conflictingExecutionRefs) {executionRefs.delete(ref);lotProfitClaims.delete(ref)}
  for (const id of conflicts) instruments.delete(id)
  for (const ref of conflictingRefs) verifiedArtifacts.delete(ref)
  for (const ref of conflictingTransitionRefs) transitionPolicyRefs.delete(ref)
  return { instruments, verifiedArtifacts, executionRefs,executionRefDeadlines,namedTransfers,transitionPolicyRefs,independentFundingSources,ppFundingBridges,lotProfitClaims,transferFundingClaims,externalSpendClaims,externalPaymentSources,transferPartSources }
}

export function validateSnapshotMetadata(snapshot: Snapshot, sources: PlanningSources, now: Date) {
  for (const value of [snapshot.cash.availableAmount, snapshot.cash.frozenAmount, snapshot.cash.inTransitAmount]) if (value !== null) units(value, 2)
  for (const holding of snapshot.holdings) {
    const instrument = sources.instruments.get(holding.assetId)
    if (!instrument || !hashSchema.safeParse(instrument.sourceSha256).success) fail('INSTRUMENT_METADATA_REQUIRED')
    if (holding.currency !== snapshot.currency || instrument.currency !== snapshot.currency) fail('ACCOUNT_CURRENCY_MISMATCH')
    if (holding.symbol !== instrument.symbol || holding.market !== instrument.market) fail('INSTRUMENT_IDENTITY_MISMATCH')
    if (!currentInterval(instrument, now)) fail('INSTRUMENT_METADATA_EXPIRED')
    for (const quantity of [holding.quantity, holding.sellableQuantity, holding.frozenQuantity]) if (quantity !== null) units(quantity, instrument.quantityScale)
    if (holding.costAmount !== null) units(holding.costAmount, 2)
  }
}

const qualificationComplete = (q: Qualification, sources: PlanningSources) => {
  const refs = [[q.implementationReceiptRef, q.implementationReceiptSha256], [q.researchReceiptRef, q.researchReceiptSha256],
    [q.humanResearchAcceptanceRef, q.humanResearchAcceptanceSha256], [q.predicateRef, q.predicateSha256], [q.independentExpectedRef, q.independentExpectedSha256]]
  if (!Array.isArray(q.allowedMarkets) || q.allowedMarkets.length === 0 || !q.predicateResult || q.predicateResult.status !== 'passed'
      || q.predicateResult.formulaRef !== q.predicateRef || !q.predicateResult.requiredCheckIds?.length || !Array.isArray(q.predicateResult.checks)) return false
  const checks = new Map(q.predicateResult.checks.map(check => [check.id, check]))
  if (checks.size !== q.predicateResult.checks.length || new Set(q.predicateResult.requiredCheckIds).size !== q.predicateResult.requiredCheckIds.length
      || q.predicateResult.requiredCheckIds.some(id => checks.get(id)?.status !== 'passed' || !sources.verifiedArtifacts.has(checks.get(id)?.evidenceRef ?? ''))) return false
  if (q.forwardRequirement === 'required') refs.push([q.forwardReceiptRef!, q.forwardReceiptSha256!])
  else if (q.forwardRequirement !== 'not_applicable' || !q.forwardNotApplicableEvidenceRef || !sources.verifiedArtifacts.has(q.forwardNotApplicableEvidenceRef)) return false
  return refs.every(([ref, digest]) => typeof ref === 'string' && ref.length > 0 && hashSchema.safeParse(digest).success && sources.verifiedArtifacts.get(ref) === digest)
}

export function planningIdentity(evidence: PlanningEvidence, sources: PlanningSources) {
  const qualification = sources.qualifications.get(evidence.qualificationId) ?? null
  const refs = qualification ? [qualification.implementationReceiptRef, qualification.researchReceiptRef, qualification.forwardReceiptRef,
    qualification.forwardNotApplicableEvidenceRef, qualification.humanResearchAcceptanceRef, qualification.predicateRef, qualification.independentExpectedRef].filter((ref): ref is string => typeof ref === 'string') : []
  const markets = [...new Set(evidence.instruments.map(instrument => instrument.market))].sort()
  const verified = sources.verifiedByQualification?.get(evidence.qualificationId)
  const registry = verified?.registry ?? (evidence.registrySha256 ? sources.registries?.get(evidence.registrySha256) ?? null : null)
  if (registry) refs.push(registry.sourceRef)
  const { verifiedPpStage: _pp, ...sourceEvidence } = evidence as PlanningEvidence & { verifiedPpStage?: VerifiedPpStage }
  return hash({ evidence: sourceEvidence, qualification, registry, artifacts: [...new Set(refs)].sort().map(ref => [ref, (verified?.refs ?? sources.verifiedArtifacts).get(ref) ?? null]),
    calendars: markets.map(market => [market, verified?.calendars.find(row => row.market === market) ?? sources.calendars.get(market) ?? null]),
    ...(verified ? { verified: { scope: verified.scope, inputSha256: verified.inputSha256, outputRef: verified.outputRef,
      outputSha256: verified.outputSha256, provenanceSha256: verified.provenanceSha256, predicateSha256: verified.predicateSha256, checks: verified.checks,
      artifactDigests: verified.artifactDigests, pp: verified.pp, useValidUntil: verified.useValidUntil } } : {}) })
}

export function planningDeadline(ctx: AccountContext, evidence: PlanningEvidence, qualification: Qualification, now: Date, sources: PlanningSources) {
  const verified = sources.verifiedByQualification?.get(evidence.qualificationId)
  const exactEtfLegs = new Set(evidence.strategyKey === 'industry_etf_rotation_cn'
    ? evidence.engineOutput.legs.map(leg => leg.instrumentId) : [])
  const quoteDeadlines = evidence.quotes.filter(quote => quote.kind === 'quote').map(quote => {
    if (!exactEtfLegs.has(quote.instrumentId)) return Date.parse(quote.observedAt) + 300000
    const market = evidence.instruments.find(row => row.instrumentId === quote.instrumentId)?.market
    const calendar = verified?.calendars.find(row => row.market === market) ?? (market ? sources.calendars.get(market) : undefined)
    const result = checkQuoteEvidence(quote, calendar?.tradingIntervals ?? [], now.getTime(), ETF_QUOTE_MAX_AGE_MS)
    return result.ok ? result.expiresAt : now.getTime()
  })
  return Math.min(now.getTime() + 900000, Date.parse(evidence.expiresAt), Date.parse(qualification.validUntil),
    verified?.useValidUntil ?? Infinity, verified?.pp?.validityUntil ?? Infinity,
    ...(verified?.instruments ?? []).map(row => row.effectiveUntil ? Date.parse(row.effectiveUntil) : Infinity),
    ...[ctx.snapshot!.asOf, ctx.snapshot!.cash.asOf, ...ctx.snapshot!.holdings.map(row => row.asOf)].map(time => Date.parse(time) + 86400000),
    ...quoteDeadlines,
    ...evidence.instruments.map(instrument => Date.parse((verified?.calendars.find(row => row.market === instrument.market)
      ?? sources.calendars.get(instrument.market))!.validUntil)))
}

export function planningEvidenceKey(ctx: AccountContext): string {
  if (!ctx.snapshot || !ctx.policy) return ''
  return ctx.instanceId ? hash([ctx.snapshot.principalId, ctx.snapshot.accountId, ctx.instanceId,
    ctx.policy.releaseId, ctx.policy.policyHash, hash(ctx.snapshot)])
    : `${ctx.snapshot.principalId}:${ctx.snapshot.accountId}:${ctx.policy.releaseId}`
}

export function evaluatePlanning(ctx: AccountContext, sources: PlanningSources, now: Date, accountRisk?:ReturnType<typeof projectAccountRisk>) {
  const blockers: string[] = []
  const snapshot = ctx.snapshot, policy = ctx.policy
  const currentAccount = sources.currentAccount ?? ctx
  const coverageRequired=Boolean(snapshot&&sources.knownAccounts?.get(snapshot.principalId)?.has(snapshot.accountId))
  if(coverageRequired&&!hasCompleteFactCoverage(currentAccount))blockers.push('ACCOUNT_COVERAGE_REQUIRED')
  if (sources.normalMode && snapshot && !accountRisk && currentAccount !== ctx)
    accountRisk = projectAccountRisk(currentAccount, now,coverageRequired)
  if (!snapshot) blockers.push('ACCOUNT_INPUT_REQUIRED')
  if (!ctx.assignment) blockers.push('ASSIGNMENT_REQUIRED')
  if (!policy?.activatedAt || !policy.humanReceiptRef) blockers.push('POLICY_NOT_CONFIRMED')
  if (!snapshot || !policy) return { blockers: [...blockers, 'QUALIFICATION_REQUIRED'], evidence: null }
  const compatible = sources.normalMode && !ctx.instanceId
    ? listInstances(ctx, snapshot.principalId, snapshot.accountId).filter(instance => !instance.retired) : []
  const legacyId = legacyInstanceId(snapshot.principalId, snapshot.accountId, policy)
  const sourceInstance = ctx.instanceId ?? (compatible.length === 1 && compatible[0].instanceId === legacyId
    && compatible[0].policy.policyHash === policy.policyHash && !ctx.managedSlices ? legacyId : undefined)
  const key = planningEvidenceKey(sourceInstance ? { ...ctx, instanceId: sourceInstance } : ctx)
  const verified = sources.verifiedPlanning?.get(key)
  if (sources.normalMode && !verified) {
    const specific = sources.planningEntryBlockers?.get(key) ?? sources.planningBlockers?.get(JSON.stringify([snapshot.principalId, snapshot.accountId, policy.strategyKey]))
    return { blockers: [...new Set([...blockers, ...(specific ?? ['QUALIFICATION_PREDICATE_REQUIRED',
      ...(policy.strategyKey === 'permanent_portfolio' ? ['PP_STAGE_CONFIRMATION_REQUIRED'] : [])]),
      'CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED', 'QUALIFICATION_REQUIRED'])], evidence: null }
  }
  if (verified) {
    if (!sourceInstance || verified.scope.instanceId !== sourceInstance
      || verified.scope.basketId !== policy.basketId || verified.scope.assignmentHash !== hash(ctx.assignment)
      || verified.useValidUntil <= now.getTime())
      return { blockers: [...blockers, verified.useValidUntil <= now.getTime() ? 'SOURCE_USE_EXPIRED' : 'INSTANCE_EVIDENCE_REQUIRED'], evidence: null }
    sources = { ...sources, verifiedArtifacts: verified.refs,
      registries: verified.registry ? new Map([[verified.registry.registrySha256, verified.registry]]) : new Map(),
      instruments: new Map(verified.instruments.map(row => [row.instrumentId, row])),
      calendars: new Map(verified.calendars.map(row => [row.market, row])) }
  }
  if (!snapshot.confirmedInputReceiptRef) blockers.push('SNAPSHOT_NOT_CONFIRMED')
  if ([snapshot.asOf, snapshot.cash.asOf, ...snapshot.holdings.map(row => row.asOf)].some(time => now.getTime() - Date.parse(time) > 86400000 || Date.parse(time) > now.getTime())) blockers.push('STALE_ACCOUNT_INPUT')
  try { validateSnapshotMetadata(snapshot, sources, now) } catch (error) { blockers.push(error instanceof Error ? error.message : 'INSTRUMENT_METADATA_REQUIRED') }
  if (snapshot.cash.availableAmount === null || snapshot.cash.frozenAmount === null || snapshot.cash.inTransitAmount === null) blockers.push('CASH_INPUT_INSUFFICIENT')
  if (snapshot.pendingOrders.length&&(!ctx.instanceId||ctx.cashCoverage?.snapshotId!==snapshot.snapshotId
    ||snapshot.pendingOrders.some(o=>!ctx.cashCoverage?.rows.some(c=>c.coverageKind==='open_order'&&c.brokerOrderId===o.orderId)))) blockers.push('UNRECONCILED_EXECUTION_FACTS')
  const raw = sources.evidence.get(key)
  const parsed = planningEvidenceSchema.safeParse(raw)
  if (!parsed.success) return { blockers: [...blockers, 'CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED', 'QUALIFICATION_REQUIRED'], evidence: null }
  const evidence: PlanningEvidence & { verifiedPpStage?: VerifiedPpStage } = parsed.data
  if (verified && (verified.outputRef !== evidence.engineOutput.evidenceRef || verified.engineHash !== hash(evidence.engineOutput)))
    return { blockers: [...blockers, 'ENGINE_INPUT_MISMATCH'], evidence: null }
  if (verified && policy.strategyKey === 'permanent_portfolio') {
    if (!verified.pp) blockers.push('PP_STAGE_CONFIRMATION_REQUIRED')
    else {
      const code = validateCurrentPpStage({ ...ctx, valuation: currentAccount.valuation }, verified.pp, now, (accountRisk ?? projectAccountRisk(currentAccount, now)).totalAssetsCny)
      if (code) blockers.push(code)
      else evidence.verifiedPpStage = verified.pp
    }
  }
  if (policy.strategyKey === 'industry_etf_rotation_cn'
      && (evidence.registrySha256 === null || policy.constraints.registrySha256 === null)) blockers.push('ETF_REGISTRY_REQUIRED')
  const registryResult = registrySchema.safeParse(evidence.registrySha256 ? sources.registries?.get(evidence.registrySha256) : null)
  const registry = registryResult.success ? registryResult.data : null
  // A derived membership proof does not replace the original registry's digest.
  if (policy.strategyKey === 'industry_etf_rotation_cn' && (!registry || registry.registrySha256 !== evidence.registrySha256
      || sources.verifiedArtifacts.get(registry.sourceRef) !== hash(registry)
      || registry.releaseId !== evidence.releaseId || registry.ruleSha256 !== evidence.ruleSha256
      || !currentInterval(registry, now)
      || new Set(registry.members.map(row => row.instrumentId)).size !== registry.members.length)) blockers.push('ETF_REGISTRY_REQUIRED')
  if (ctx.instanceId && (!evidence.instanceScope || evidence.instanceScope.instanceId !== ctx.instanceId
      || evidence.instanceScope.basketId !== policy.basketId || evidence.instanceScope.policyHash !== policy.policyHash
      || evidence.instanceScope.snapshotHash !== hash(snapshot) || evidence.instanceScope.assignmentHash !== hash(ctx.assignment))) blockers.push('INSTANCE_EVIDENCE_REQUIRED')
  if (ctx.instanceId && policy.strategyKey === 'permanent_portfolio'
      && evidence.engineOutput.portfolio?.accountTotal !== evidence.instanceScope?.basketTotal) blockers.push('BASKET_VALUATION_MISMATCH')
  if (evidence.accountId !== snapshot.accountId || evidence.snapshotHash !== hash(snapshot) || evidence.policyHash !== policy.policyHash) blockers.push('INPUT_BINDING_MISMATCH')
  if (evidence.strategyKey !== policy.strategyKey || evidence.releaseId !== policy.releaseId || evidence.ruleSha256 !== policy.constraints.ruleSha256 || evidence.registrySha256 !== policy.constraints.registrySha256) blockers.push('RELEASE_MISMATCH')
  const qualification = sources.qualifications.get(evidence.qualificationId)
  if (!qualification || qualification.status !== 'active' || !qualification.allowedAccounts.includes(snapshot.accountId)
      || !qualification.allowedCapabilities.includes('manual_plan') || qualification.strategyKey !== policy.strategyKey
      || qualification.releaseId !== policy.releaseId || qualification.ruleSha256 !== evidence.ruleSha256
      || qualification.registrySha256 !== evidence.registrySha256
      || ![qualification.implementationReceiptSha256, qualification.researchReceiptSha256, qualification.predicateSha256].every(value => hashSchema.safeParse(value).success)
      || Date.parse(qualification.validFrom) > now.getTime() || Date.parse(qualification.validUntil) <= now.getTime()
      || !Number.isFinite(Date.parse(qualification.validFrom)) || !Number.isFinite(Date.parse(qualification.validUntil))
      || !qualificationComplete(qualification, sources)
      || evidence.instruments.some(instrument => !qualification.allowedMarkets?.includes(instrument.market))) blockers.push('QUALIFICATION_REQUIRED')
  if (Date.parse(evidence.asOf) > now.getTime() || Date.parse(evidence.expiresAt) <= now.getTime()) blockers.push('STALE_INPUT')
  if (evidence.risk.snapshotId !== snapshot.snapshotId || evidence.risk.missingDimensions.length || !evidence.risk.withinLimits
      || evidence.risk.projectedMaximumLossPercent > policy.constraints.maxLossPercent) blockers.push('RISK_INPUT_INSUFFICIENT')
  if (evidence.engineOutput.inputHash !== hash(snapshot) || evidence.engineOutput.ruleSha256 !== evidence.ruleSha256 || evidence.engineOutput.registrySha256 !== evidence.registrySha256) blockers.push('ENGINE_INPUT_MISMATCH')
  const instruments = new Map(evidence.instruments.map(row => [row.instrumentId, row]))
  if (instruments.size !== evidence.instruments.length) blockers.push('DUPLICATE_INSTRUMENT')
  const quotes = new Map(evidence.quotes.map(row => [row.instrumentId, row]))
  const terms = new Map(evidence.executionTerms.map(row => [row.instrumentId, row]))
  if (quotes.size !== evidence.quotes.length || terms.size !== evidence.executionTerms.length) blockers.push('DUPLICATE_INSTRUMENT_INPUT')
  const exactEtfLegs = new Set(policy.strategyKey === 'industry_etf_rotation_cn'
    ? evidence.engineOutput.legs.map(leg => leg.instrumentId) : [])
  for (const quote of quotes.values()) {
    const market = instruments.get(quote.instrumentId)?.market
    const calendar = market ? sources.calendars.get(market) : null
    if (!calendar || !dateTimeSchema.safeParse(calendar.asOf).success || !dateTimeSchema.safeParse(calendar.validUntil).success
        || Date.parse(calendar.asOf) > now.getTime() || Date.parse(calendar.validUntil) <= now.getTime()
        || sources.verifiedArtifacts.get(calendar.sourceRef) !== calendar.sourceSha256 || calendar.latestCompleteSession !== evidence.latestCompleteSession) blockers.push('MARKET_CALENDAR_REQUIRED')
    else if (exactEtfLegs.has(quote.instrumentId)) {
      const result = checkQuoteEvidence(quote, calendar.tradingIntervals, now.getTime(), ETF_QUOTE_MAX_AGE_MS)
      if (!result.ok) blockers.push(result.code)
    } else if (quote.kind === 'quote' && !calendar.tradingIntervals.some(interval => dateTimeSchema.safeParse(interval.opensAt).success && dateTimeSchema.safeParse(interval.closesAt).success
      && Date.parse(interval.opensAt) <= now.getTime() && now.getTime() < Date.parse(interval.closesAt))) blockers.push('MARKET_CLOSED')
    if (!exactEtfLegs.has(quote.instrumentId) && (Date.parse(quote.observedAt) > now.getTime() || Date.parse(quote.publishedAt) > now.getTime()
        || (quote.kind === 'quote' ? now.getTime() - Date.parse(quote.observedAt) > 300000 : quote.sessionId !== evidence.latestCompleteSession))) blockers.push('STALE_INPUT')
  }
  const legIds = new Set<string>()
  for (const leg of evidence.engineOutput.legs) {
    if (legIds.has(leg.id)) blockers.push('DUPLICATE_LEG')
    legIds.add(leg.id)
    const instrument = instruments.get(leg.instrumentId), quote = quotes.get(leg.instrumentId), term = terms.get(leg.instrumentId)
    if (!instrument || !quote || !term) { blockers.push('INPUT_INSUFFICIENT'); continue }
    if (instrument.currency !== snapshot.currency || (policy.strategyKey === 'industry_etf_rotation_cn' && instrument.assetType !== 'ETF')) blockers.push('ETF_SCOPE_VIOLATION')
    if (!policy.constraints.instrumentCaps.some(cap => cap.instrumentId === instrument.instrumentId)) blockers.push('ETF_SCOPE_VIOLATION')
    const metadata = sources.instruments.get(instrument.instrumentId)
    if (!metadata || metadata.sourceSha256 !== instrument.sourceSha256 || metadata.quantityScale !== instrument.quantityScale
        || metadata.symbol !== instrument.symbol || metadata.market !== instrument.market || metadata.lotSize !== instrument.lotSize
        || metadata.assetType !== instrument.assetType || metadata.currency !== instrument.currency) blockers.push('INSTRUMENT_IDENTITY_MISMATCH')
    if (metadata && !currentInterval(metadata, now)) blockers.push('INSTRUMENT_METADATA_EXPIRED')
    if (policy.strategyKey === 'industry_etf_rotation_cn' && !registry?.members.some(member =>
      member.instrumentId === instrument.instrumentId && member.symbol === instrument.symbol && member.market === instrument.market
      && member.currency === instrument.currency && currentInterval(member, now))) blockers.push('ETF_REGISTRY_MEMBERSHIP_REQUIRED')
    if (!exactEtfLegs.has(quote.instrumentId) && (Date.parse(quote.observedAt) > now.getTime() || Date.parse(quote.publishedAt) > now.getTime()
        || (quote.kind === 'quote' ? now.getTime() - Date.parse(quote.observedAt) > 300000 : quote.sessionId !== evidence.latestCompleteSession))) blockers.push('STALE_INPUT')
    if (term.settlement !== 'known' || term.cooling === 'unknown' || term.feeAmount !== leg.fee) blockers.push('EXECUTION_TERMS_REQUIRED')
    try {
      const qty = units(leg.quantity, instrument.quantityScale), lot = units(instrument.lotSize, instrument.quantityScale)
      if (qty <= 0n || lot <= 0n || qty % lot !== 0n || units(leg.price) <= 0n) blockers.push('LOT_RULE_VIOLATION')
      const nominal = units(leg.quantity) * units(leg.price)
      const expectedCents = (nominal + (leg.direction === 'buy' ? 99999999999999n : 0n)) / 100000000000000n
      if (units(leg.amount, 2) !== expectedCents || units(leg.fee, 2) < 0n) blockers.push('AMOUNT_MISMATCH')
      const delta = units(leg.price) > units(quote.price) ? units(leg.price) - units(quote.price) : units(quote.price) - units(leg.price)
      if (delta * 10000n > units(quote.price) * BigInt(Math.floor(term.maxSlippageBps))) blockers.push('PRICE_OUTSIDE_BOUND')
      if (units(leg.amount, 2) > units(policy.constraints.maxSingleAmount, 2)) blockers.push('SINGLE_AMOUNT_LIMIT')
    } catch { blockers.push('AMOUNT_OR_PRECISION_INVALID') }
    if (leg.direction === 'sell') {
      const holding = snapshot.holdings.find(row => row.holdingId === leg.holdingId && row.assetId === leg.instrumentId)
      const slices = ctx.assignment?.allocations.filter(row => row.holdingId === leg.holdingId && row.strategyKey === policy.strategyKey && row.basketId === policy.basketId
        && (!leg.allocationSliceId || row.sliceId === leg.allocationSliceId)) ?? []
      if (slices.length !== 1) blockers.push('ALLOCATION_SLICE_REQUIRED')
      if (!holding || holding.sellableQuantity === null || units(leg.quantity) > units(holding.sellableQuantity)
          || units(leg.quantity) > slices.reduce((sum, row) => sum + units(row.allocatedQuantity), 0n)) blockers.push('SELLABLE_QUANTITY_INSUFFICIENT')
    }
  }
  const batch = evidence.engineOutput.legs.reduce((sum, leg) => sum + units(leg.amount, 2) + units(leg.fee, 2), 0n)
  if (batch > units(policy.constraints.maxBatchAmount, 2)) blockers.push('BATCH_AMOUNT_LIMIT')
  const sellTotals = new Map<string, bigint>()
  const holdingSellTotals = new Map<string, bigint>()
  for (const leg of evidence.engineOutput.legs.filter(row => row.direction === 'sell')) {
    const slices = ctx.assignment?.allocations.filter(row => row.holdingId === leg.holdingId && row.strategyKey === policy.strategyKey && row.basketId === policy.basketId
      && (!leg.allocationSliceId || row.sliceId === leg.allocationSliceId)) ?? []
    if (slices.length !== 1) { blockers.push('ALLOCATION_SLICE_REQUIRED'); continue }
    const slice = slices[0]
    sellTotals.set(slice.sliceId, (sellTotals.get(slice.sliceId) ?? 0n) + units(leg.quantity))
    if (sellTotals.get(slice.sliceId)! > units(slice.allocatedQuantity)) blockers.push('SELLABLE_QUANTITY_INSUFFICIENT')
    holdingSellTotals.set(slice.holdingId, (holdingSellTotals.get(slice.holdingId) ?? 0n) + units(leg.quantity))
    const holding = snapshot.holdings.find(row => row.holdingId === slice.holdingId)!
    if (holding.sellableQuantity === null || holdingSellTotals.get(slice.holdingId)! > units(holding.sellableQuantity)) blockers.push('SELLABLE_QUANTITY_INSUFFICIENT')
  }
  if (snapshot.cash.availableAmount !== null) {
    const completeRisk=ctx.instanceId?accountRisk:undefined
    if(completeRisk?.status==='insufficient')blockers.push(...completeRisk.blockers)
    let total = completeRisk?units(completeRisk.totalAssetsCny??completeRisk.knownAssetsCny,2):units(snapshot.cash.availableAmount, 2)
    if(ctx.instanceId&&!completeRisk)for(const value of [snapshot.cash.frozenAmount,snapshot.cash.inTransitAmount]){
      if(value===null)blockers.push('CASH_INPUT_INSUFFICIENT');else total+=units(value,2)
    }
    const amounts = new Map<string, bigint>()
    for (const holding of snapshot.holdings) {
      const quote = quotes.get(holding.assetId)
      const observed=completeRisk?.holdings.find(row=>row.holdingId===holding.holdingId)?.cnyValue
      if (completeRisk?observed===null||observed===undefined:!quote) { blockers.push('VALUATION_INPUT_INSUFFICIENT'); continue }
      const value = completeRisk?units(observed!,2):units(holding.quantity) * units(quote!.price) / 100000000000000n
      amounts.set(holding.assetId, (amounts.get(holding.assetId) ?? 0n) + value)
      if(!completeRisk)total += value
    }
    for (const leg of evidence.engineOutput.legs) {
      const value = units(leg.amount, 2), current = amounts.get(leg.instrumentId) ?? 0n
      if (leg.direction === 'sell' && value > current) { blockers.push('SELL_VALUE_EXCEEDED'); continue }
      amounts.set(leg.instrumentId, leg.direction === 'buy' ? current + value : current - value)
      total -= units(leg.fee, 2)
    }
    if (total <= 0n) blockers.push('VALUATION_INPUT_INSUFFICIENT')
    else for (const cap of policy.constraints.instrumentCaps) {
      if ((amounts.get(cap.instrumentId) ?? 0n) * 1000000n > total * BigInt(Math.floor(cap.maxWeightPercent * 10000))) blockers.push('INSTRUMENT_POSITION_LIMIT')
    }
  }
  return { blockers: [...new Set(blockers)], evidence }
}

export function projectQualifiedAdvice(ctx: AccountContext, evidence: PlanningEvidence & { verifiedPpStage?: VerifiedPpStage }) {
  const policy = ctx.policy!
  let portfolio: ReturnType<typeof buildPortfolioDecisionKernel> | null = null
  if (policy.strategyKey === 'permanent_portfolio') {
    if (!evidence.engineOutput.portfolio || !policy.activeStageId || !policy.constraints.weights || !policy.constraints.terminalWeights) fail('PORTFOLIO_INPUT_INSUFFICIENT')
    const total = Number(evidence.engineOutput.portfolio.accountTotal)
    if (!Number.isFinite(total) || total <= 0 || total > 1e12) fail('PORTFOLIO_AMOUNT_OUT_OF_RANGE')
    const pp = evidence.verifiedPpStage
    portfolio = buildPortfolioDecisionKernel({ asOfDate: pp ? ppProjectionDate(pp.asOf) : evidence.asOf.slice(0, 10), accountTotal: total,
      currentWeights: evidence.engineOutput.portfolio.currentWeights,
      terminalTargetWeights: pp?.terminalWeights ?? policy.constraints.terminalWeights,
      stages: pp ? [pp.stage] : [{ stageId: policy.activeStageId, name: policy.activeStageId, startDate: '1970-01-01', endDate: null, weights: policy.constraints.weights }],
      driftThresholdPercentagePoints: policy.constraints.driftThresholdPercentagePoints })
  }
  const legs = evidence.engineOutput.legs.map(leg => ({ ...leg, allocationSliceId: leg.direction === 'sell'
    ? ctx.assignment!.allocations.find(row => row.holdingId === leg.holdingId && row.strategyKey === policy.strategyKey && row.basketId === policy.basketId
      && (!leg.allocationSliceId || row.sliceId === leg.allocationSliceId))!.sliceId : leg.allocationSliceId }))
  return { strategyKey: policy.strategyKey, portfolio, legs,
    sourceRef: evidence.engineOutput.evidenceRef, sourceSha256: evidence.sourceSha256,
    reservedCashAmount: decimal(evidence.engineOutput.legs.filter(leg => leg.direction === 'buy')
      .reduce((sum, leg) => sum + units(leg.amount, 2) + units(leg.fee, 2), 0n), 2) }
}
