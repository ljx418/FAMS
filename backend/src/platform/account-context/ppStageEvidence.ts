import { z } from 'zod'
import { ALIPAY_CONSERVATIVE_TRANSITION_POLICY as accepted, ALIPAY_TARGET_INSTRUMENT_PLAN,
  ALIPAY_TARGET_TRANSITION_SCHEDULE } from '../../services/allocation/alipayAllocationStrategy.js'
import { buildPortfolioDecisionKernel, type PortfolioDecisionStage, type PortfolioWeights } from '../../services/allocation/portfolioDecisionKernel.js'
import { PROPOSED_TRADE_STRESS_SCENARIOS } from '../../services/allocation/portfolioDisasterRiskPolicy.js'
import { applyPortfolioExecutionEvent, type PortfolioExecutionState } from '../../services/allocation/portfolioExecutionState.js'
import { dateTimeSchema, decimal, decimalSchema, fail, hash, hashSchema, idSchema, units } from './contracts.js'
import type { ArtifactRef, PlanningScope, ReadPlanningArtifact } from './normalSources.js'
import type { PlanningEvidence } from './industryEtfAdapter.js'
import type { AccountContext } from './repository.js'
import type { AccountReservation } from './coreSwingContracts.js'

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
const day = (instant: string | Date) => dayFormat.format(new Date(instant))
export const ppProjectionDate = day
const instant = (value: string) => Date.parse(value)
const weights = z.object({ cash: z.number(), gold: z.number(), bond: z.number(), equity: z.number() }).strict()
  .refine(value => Object.values(value).every(weight => Number.isFinite(weight) && weight >= 0 && weight <= 100)
    && Math.abs(Object.values(value).reduce((sum, weight) => sum + weight, 0) - 100) < 0.0001)
const bucket = z.enum(['cash', 'gold', 'bond', 'equity'])
const bucketAmounts = z.object({ cash: decimalSchema, gold: decimalSchema, bond: decimalSchema, equity: decimalSchema }).strict()
const valueRow = z.object({
  holdingId: idSchema, instrumentId: idSchema, version: z.number().int().positive(),
  quantity: decimalSchema, basketQuantity: decimalSchema, sourceSha256: hashSchema,
  amounts: bucketAmounts,
}).strict()
type BucketAmounts = z.infer<typeof bucketAmounts>
type ValueRow = z.infer<typeof valueRow>
const bucketNames = ['cash', 'gold', 'bond', 'equity'] as const
const invested = z.enum(['gold', 'bond', 'equity'])
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => dateTimeSchema.safeParse(value + 'T00:00:00+08:00').success)
const shanghaiMidnight = (value: string) => instant(value + 'T00:00:00+08:00')
const wholeDays = (from: string, to: string) => (shanghaiMidnight(to) - shanghaiMidnight(from)) / 86400000
const activeAt = (value: { effectiveFrom: string; effectiveUntil: string }, now: number) =>
  instant(value.effectiveFrom) <= now && now < instant(value.effectiveUntil)
const amount = (value: string) => units(value, 2)
const ratio = (part: bigint, total: bigint, percent: number) => part * 10000n > total * BigInt(Math.round(percent * 100))
const weighted = (total: bigint, percent: number) => total * BigInt(Math.round(percent * 10000)) / 1000000n
const funds = accepted.controls
const policyBucket = new Map<string, keyof BucketAmounts>(ALIPAY_TARGET_INSTRUMENT_PLAN.map(row => [row.symbol, row.bucket]))
const terminal = { cash: 10, gold: 30, bond: 30, equity: 30 }
const executionEvent = z.object({
  eventId: idSchema, sequence: z.number().int().positive(), occurredAt: dateTimeSchema, recordedAt: dateTimeSchema, publishedAt: dateTimeSchema,
  eventType: z.enum(['share_lock_observed', 'share_opening_observed', 'redemption_submitted', 'settlement_in_transit', 'actual_fill_confirmed',
    'settlement_confirmed', 'cooling_started', 'cooling_completed', 'purchase_submitted', 'batch_voided']),
  evidenceId: idSchema, payload: z.record(z.unknown()),
}).strict()
const batch = z.object({
  batchId: idSchema, planId: idSchema, planVersion: z.number().int().positive(), planHash: hashSchema, legId: idSchema,
  instrumentId: idSchema, reviewBatchId: idSchema, action: z.enum(['redeem', 'buy']), events: z.array(executionEvent),
}).strict()
const originalLeg = batch.omit({ events: true })
const originalPlan = z.object({
  planId: idSchema, planVersion: z.number().int().positive(),
  legs: z.array(originalLeg.omit({ planId: true, planVersion: true, planHash: true })),
}).strict()
const shareTerms = z.object({
  instrumentId: idSchema, fund: idSchema, channel: idSchema, market: idSchema, fundCalendar: idSchema, shareClass: idSchema, total: decimalSchema,
  open: decimalSchema, locked: decimalSchema, feeAmount: decimalSchema.nullable(), unlockAt: dateTimeSchema.nullable(), asOf: dateTimeSchema,
  effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema, buyLimit: decimalSchema.optional(),
}).strict()
const calendarSession = z.object({
  kind: z.enum(['channel', 'market', 'fund', 'policy']), id: idSchema, publishedAt: dateTimeSchema,
  opensAt: dateTimeSchema, closesAt: dateTimeSchema, source: idSchema, open: z.boolean(),
}).strict()
const sessions = z.object({
  date, instruments: z.array(idSchema).min(1), calendars: z.array(calendarSession).min(1),
}).strict()
const funding = z.object({
  legId: idSchema, reviewBatchId: idSchema, batchId: idSchema.nullable(), freeCashEvidence: idSchema.nullable(),
  usedNet: decimalSchema, remainingNet: decimalSchema, amountBasisSnapshotHash: hashSchema, postSettlementExposureHash: hashSchema.nullable(),
}).strict()
const obligations = z.object({
  id: idSchema, batchId: idSchema, reviewBatchId: idSchema, instrumentId: idSchema, date, bucket: invested, amount: decimalSchema,
  fee: decimalSchema, fundingKey: hashSchema,
  reservation: z.object({ reservationId: idSchema, legId: idSchema, brokerExecutionId: idSchema.nullable().optional() }).strict().nullable(),
  state: z.enum(['settled', 'committed']),
}).strict()
type PpObligation = z.infer<typeof obligations>
export type PpPurchaseSource = {
  legId: string; instrumentId: string; bucket: z.infer<typeof invested>; date: string; reviewBatchId: string
  fundingKey: string; remainingNet: string
}
export type PpCapacityContext = {
  accountTotal: string; availableCash: string; stage: PortfolioDecisionStage
  accountAmounts: BucketAmounts; old: readonly PpObligation[]; goldState: 'normal' | 'warning' | 'danger' | 'blocked'
}
export type VerifiedPpStage = {
  scope: PlanningScope; stage: PortfolioDecisionStage; terminalWeights: PortfolioWeights; validityUntil: number
  stageInputSha256: string; evidenceDigests: readonly [string, string][]
  snapshotId: string; asOf: string; accountTotal: string; availableCash: string; basketTotal: string; basketWeights: PortfolioWeights
  policyVersion: number; stageConfirmedAt: string; emittedAt: string; valuationSha256: string
  rows: readonly ValueRow[]; freeCashSourceRef: string | null; basketCash: string; basketAmounts: BucketAmounts
  capacity: PpCapacityContext; purchases: readonly PpPurchaseSource[]
}

function equal(left: unknown, right: unknown, code: string) {
  if (hash(left) !== hash(right)) fail(code)
}

function unique(values: readonly string[], code: string) {
  if (new Set(values).size !== values.length) fail(code)
}

export function readPpStageEvidence(ref: ArtifactRef | null, scope: PlanningScope, evidence: PlanningEvidence,
  read: ReadPlanningArtifact, clock: Date, emittedAt: string, schemas: { scope: z.ZodType<PlanningScope>; artifact: z.ZodType<ArtifactRef> }): VerifiedPpStage {
  if (!ref) fail('PP_STAGE_CONFIRMATION_REQUIRED')
  const { scope: exactScope, artifact: r } = schemas
  const input = z.object({
    schemaVersion: z.literal('fams.sb-pp-stage-input.v1'), scope: exactScope,
    activeStrategyConfig: z.object({ version: z.number().int().positive(), configHash: hashSchema, artifact: r }).strict(),
    selectedStage: z.object({ stageId: idSchema, confirmedAt: dateTimeSchema, policyVersion: z.number().int().positive(), confirmation: r,
      effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema }).strict(),
    exposure: z.object({ snapshotId: idSchema, asOf: dateTimeSchema, accountTotal: decimalSchema, basketTotal: decimalSchema,
      accountWeights: weights, basketWeights: weights, availableCash: decimalSchema, lookthrough: r, priorEndpoint: r.nullable() }).strict(),
    execution: z.object({ asOf: dateTimeSchema, completeFrom: dateTimeSchema, completeUntil: dateTimeSchema,
      batchLedger: r, originalPlans: r, openShareTerms: r, coverage: r, commonSessions: r, fundingLinks: r, marketRisk: r,
      freeCash: r.nullable(), defensiveGaps: r.nullable() }).strict(),
  }).strict().parse(read(ref, 'pp_execution'))
  equal(input.scope, scope, 'PP_STAGE_REVIEW_REQUIRED')
  const used: [string, string][] = [[ref.ref, ref.sha256]]
  const artifact = <T>(ref: ArtifactRef, kind: string, schema: z.ZodType<T>): T => {
    const raw = z.object({ schemaVersion: z.literal('fams.sb-fixed-pp-evidence.v1'), scope: exactScope, kind: z.literal(kind),
      evidence: z.unknown() }).strict().parse(read(ref, 'pp_execution'))
    equal(raw.scope, scope, 'PP_STAGE_REVIEW_REQUIRED')
    used.push([ref.ref, ref.sha256])
    return schema.parse(raw.evidence)
  }
  const generated = instant(emittedAt)
  const now = clock.getTime(), today = day(clock), selected = input.selectedStage, exposure = input.exposure, execution = input.execution
  const config = artifact(input.activeStrategyConfig.artifact, 'active_config', z.object({
    version: z.number().int().positive(), configHash: hashSchema, config: z.unknown(), terminalWeights: weights,
    state: z.literal('active'), template: z.literal('v5_balanced'),
  }).strict())
  if (config.configHash !== input.activeStrategyConfig.configHash || config.version !== input.activeStrategyConfig.version
    || config.configHash !== hash(config.config)) fail('PP_STAGE_CONFIRMATION_REQUIRED')
  equal(config.config, accepted, 'PP_STAGE_REVIEW_REQUIRED')
  equal(config.terminalWeights, terminal, 'PP_STAGE_REVIEW_REQUIRED')
  const confirmation = artifact(selected.confirmation, 'stage_confirmation', z.object({
    stageId: idSchema, confirmedAt: dateTimeSchema, policyVersion: z.number().int().positive(), configHash: hashSchema,
    effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema, terminalAcceptedAt: dateTimeSchema.nullable(),
  }).strict())
  const { configHash, terminalAcceptedAt, ...confirmedStage } = confirmation
  const { confirmation: _confirmation, ...selectedStage } = selected
  equal(confirmedStage, selectedStage, 'PP_STAGE_CONFIRMATION_REQUIRED')
  if (configHash !== config.configHash || instant(selected.confirmedAt) > generated || !activeAt(selected, generated) || !activeAt(selected, now)) fail('PP_STAGE_REVIEW_REQUIRED')
  const stage = accepted.stages.find(item => item.stageId === selected.stageId)
  if (!stage || today < stage.startDate || (stage.endDate && today > stage.endDate)
    || day(evidence.asOf) !== today || day(emittedAt) !== today) fail('PP_STAGE_REVIEW_REQUIRED')
  if (stage.stageId === 'S5_TERMINAL_TARGET' && (!terminalAcceptedAt || instant(terminalAcceptedAt) > generated
    || day(terminalAcceptedAt) < accepted.targetCompletionNotBefore)) fail('PP_STAGE_CONFIRMATION_REQUIRED')
  const lookthrough = artifact(exposure.lookthrough, 'scope_lookthrough', z.object({
    snapshotId: idSchema, asOf: dateTimeSchema, accountTotal: decimalSchema, basketTotal: decimalSchema,
    accountWeights: weights, basketWeights: weights, availableCash: decimalSchema,
    instruments: z.array(z.object({ instrumentId: idSchema, symbol: idSchema, bucket }).strict()).min(1),
    obligationsReconciled: z.literal(true), currency: z.literal('CNY'),
    valuationSha256: hashSchema, rows: z.array(valueRow), accountCash: decimalSchema, basketCash: decimalSchema,
  }).strict())
  const { instruments, obligationsReconciled: _reconciled, currency: _currency, rows, valuationSha256,
    accountCash, basketCash, ...actual } = lookthrough
  const { lookthrough: _lookthrough, priorEndpoint, ...declaredExposure } = exposure
  equal(actual, declaredExposure, 'PP_EXPOSURE_INSUFFICIENT')
  unique(instruments.map(row => row.instrumentId), 'PP_EXPOSURE_INSUFFICIENT')
  unique(rows.map(row => row.holdingId), 'PP_EXPOSURE_INSUFFICIENT')
  if (rows.some(row => amountSum(row.amounts) > 0n && units(row.quantity) === 0n
    || units(row.basketQuantity) > units(row.quantity) || !instruments.some(item => item.instrumentId === row.instrumentId))
    || amount(basketCash) > amount(accountCash) || amount(accountCash) < amount(exposure.availableCash))
    fail('PP_EXPOSURE_INSUFFICIENT')
  for (const row of rows) {
    const symbol = instruments.find(item => item.instrumentId === row.instrumentId)!.symbol
    const category = policyBucket.get(symbol)
    if (category && bucketNames.some(key => key !== category && amount(row.amounts[key]) > 0n)) fail('PP_EXPOSURE_INSUFFICIENT')
  }
  const { accountAmounts, basketAmounts } = totalsOf(rows, accountCash, basketCash)
  validateWeights(accountAmounts, exposure.accountTotal, exposure.accountWeights)
  validateWeights(basketAmounts, exposure.basketTotal, exposure.basketWeights)
  if (instant(exposure.asOf) > generated || day(exposure.asOf) !== today || exposure.asOf !== evidence.asOf
    || exposure.snapshotId !== evidence.risk.snapshotId || exposure.basketTotal !== evidence.instanceScope?.basketTotal
    || exposure.basketTotal !== evidence.engineOutput.portfolio?.accountTotal || amount(exposure.accountTotal) < amount(exposure.basketTotal)
    || amount(exposure.basketTotal) <= 0n || Number(exposure.accountTotal) > 1e12
    || amount(exposure.availableCash) > weighted(amount(exposure.accountTotal), exposure.accountWeights.cash)) fail('PP_EXPOSURE_INSUFFICIENT')
  equal(exposure.basketWeights, evidence.engineOutput.portfolio.currentWeights, 'PP_EXPOSURE_INSUFFICIENT')
  const prior = priorEndpoint && artifact(priorEndpoint, 'prior_endpoint', z.object({
    snapshotHash: hashSchema, asOf: dateTimeSchema, accountTotal: decimalSchema,
  }).strict())
  if (prior && (prior.snapshotHash === scope.snapshotHash || instant(prior.asOf) >= instant(exposure.asOf)
    || amount(prior.accountTotal) <= 0n)) fail('PP_STAGE_REVIEW_REQUIRED')
  const batches = artifact(execution.batchLedger, 'batch_ledger', z.array(batch))
  const plans = artifact(execution.originalPlans, 'original_plans', z.array(originalPlan))
  unique(plans.map(plan => hash(plan)), 'PP_BATCH_HISTORY_INSUFFICIENT')
  const originalKeys = plans.flatMap(plan => plan.legs.map(leg => hash({
    ...leg, planId: plan.planId, planVersion: plan.planVersion, planHash: hash(plan),
  })))
  unique(originalKeys, 'PP_BATCH_HISTORY_INSUFFICIENT')
  equal([...originalKeys].sort(), batches.map(({ events: _events, ...identity }) => hash(identity)).sort(),
    'PP_BATCH_HISTORY_INSUFFICIENT')
  unique(batches.map(row => hash([row.planId, row.planVersion, row.legId])), 'PP_BATCH_HISTORY_INSUFFICIENT')
  const access = artifact(execution.openShareTerms, 'open_share_terms', z.array(shareTerms))
  const coverage = artifact(execution.coverage, 'complete_execution_coverage', z.object({
    from: dateTimeSchema, until: dateTimeSchema, asOf: dateTimeSchema, noUnresolved: z.literal(true),
    verifiedFreeCash: decimalSchema, freeCashEvidence: idSchema.nullable(), obligations: z.array(obligations),
  }).strict())
  const freeCash = execution.freeCash && artifact(execution.freeCash, 'independent_free_cash', z.object({
    cashRef: idSchema, cashSourceRef: z.string().min(1), snapshotHash: hashSchema, asOf: dateTimeSchema, amount: decimalSchema,
    origin: z.literal('independent_available_cash'), excludedRedemptionSourceKeys: z.array(hashSchema),
  }).strict())
  const common = artifact(execution.commonSessions, 'common_sessions', z.object({
    from: dateTimeSchema, until: dateTimeSchema, validUntil: dateTimeSchema, policyCalendar: idSchema, sessions: z.array(sessions),
  }).strict())
  const links = artifact(execution.fundingLinks, 'funding_links', z.array(funding))
  const marketRisk = artifact(execution.marketRisk, 'market_risk', z.object({
    asOf: dateTimeSchema, validUntil: dateTimeSchema, goldState: z.enum(['normal', 'warning', 'danger', 'blocked']),
  }).strict())
  const evaluated = instant(execution.asOf)
  if (execution.asOf !== coverage.asOf || execution.completeFrom !== coverage.from || execution.completeUntil !== coverage.until
    || evaluated > now || execution.asOf !== exposure.asOf || instant(coverage.until) !== evaluated
    || instant(coverage.from) > Math.min(shanghaiMidnight(today.slice(0, 7) + '-01'),
      shanghaiMidnight(today) - funds.minimumDaysBetweenSameRiskBucketAdds * 86400000)) fail('PP_BATCH_HISTORY_INSUFFICIENT')
  if (instant(marketRisk.asOf) > evaluated || instant(marketRisk.validUntil) <= now) fail('PP_EXPOSURE_INSUFFICIENT')
  if (instant(common.until) < evaluated || instant(common.validUntil) <= now) fail('PP_COOLING_INCOMPLETE')
  unique(access.map(row => row.instrumentId), 'PP_OPEN_SHARES_UNPROVEN')
  unique(batches.map(row => row.batchId), 'PP_BATCH_HISTORY_INSUFFICIENT')
  unique(batches.flatMap(row => row.events.map(event => event.eventId)), 'PP_BATCH_HISTORY_INSUFFICIENT')
  unique(batches.flatMap(row => row.events.map(event => event.evidenceId)), 'PP_BATCH_HISTORY_INSUFFICIENT')
  unique(common.sessions.map(row => row.date), 'PP_COOLING_INCOMPLETE')
  unique(links.map(row => row.legId), 'PP_SETTLEMENT_UNPROVEN')
  unique(coverage.obligations.map(row => row.id), 'PP_BATCH_HISTORY_INSUFFICIENT')
  for (const session of common.sessions) {
    unique(session.instruments, 'PP_COOLING_INCOMPLETE')
    unique(session.calendars.map(calendar => hash([calendar.kind, calendar.id])), 'PP_COOLING_INCOMPLETE')
    for (const calendar of session.calendars) {
      if (day(calendar.opensAt) !== session.date || day(calendar.closesAt) !== session.date
        || instant(calendar.closesAt) <= instant(calendar.opensAt)
        || instant(calendar.opensAt) < instant(common.from) || instant(calendar.publishedAt) > evaluated)
        fail('PP_COOLING_INCOMPLETE')
    }
  }
  const stateByBatch = new Map<string, PortfolioExecutionState>()
  for (const ledger of batches) {
    let state: PortfolioExecutionState = { status: 'draft' }, preceding = -Infinity
    ledger.events.forEach((event, index) => {
      const at = instant(event.occurredAt), published = instant(event.publishedAt), recorded = instant(event.recordedAt)
      if (event.sequence !== index + 1 || at < preceding || at > published || at > recorded || published > evaluated || recorded > evaluated
        || event.payload.evidenceRef !== event.evidenceId) fail('PP_BATCH_HISTORY_INSUFFICIENT')
      preceding = at
      if (event.eventType === 'settlement_confirmed') {
        const read = (value: unknown) => amount(decimalSchema.parse(String(value)))
        if (!state.submission || !state.actualFill || read(event.payload.grossAmount) !== read(state.actualFill.grossAmount)
          || read(event.payload.feeAmount) !== read(state.actualFill.feeAmount)
          || read(event.payload.grossAmount) - read(event.payload.feeAmount) !== read(event.payload.netAmount)) fail('PP_SETTLEMENT_UNPROVEN')
      }
      try {
        state = applyPortfolioExecutionEvent({ action: ledger.action, current: state, eventType: event.eventType,
          payload: event.payload, occurredAt: event.occurredAt })
      } catch { fail('PP_BATCH_HISTORY_INSUFFICIENT') }
    })
    stateByBatch.set(ledger.batchId, state)
  }
  const redemptionKeys = batches.filter(row => row.action === 'redeem' && stateByBatch.get(row.batchId)?.status !== 'voided')
    .map(row => batchKey(row)).sort()
  if (freeCash) {
    if (freeCash.snapshotHash !== scope.snapshotHash || freeCash.asOf !== exposure.asOf
      || coverage.freeCashEvidence !== execution.freeCash?.ref || amount(freeCash.amount) !== amount(coverage.verifiedFreeCash)
      || amount(freeCash.amount) > amount(exposure.availableCash)) fail('PP_SETTLEMENT_UNPROVEN')
    equal([...freeCash.excludedRedemptionSourceKeys].sort(), redemptionKeys, 'PP_SETTLEMENT_UNPROVEN')
  } else if (coverage.freeCashEvidence !== null || amount(coverage.verifiedFreeCash) !== 0n) fail('PP_SETTLEMENT_UNPROVEN')
  const legs = evidence.engineOutput.legs
  const kernel = buildPortfolioDecisionKernel({ asOfDate: today, accountTotal: Number(exposure.basketTotal),
    currentWeights: exposure.basketWeights, terminalTargetWeights: terminal, stages: [stage], driftThresholdPercentagePoints: 3 })
  if (!legs.length) fail('PP_NO_EXECUTABLE_GAP')
  const buy = new Map<string, bigint>(), sell = new Map<string, bigint>()
  const bucketBuys = new Map<'gold' | 'equity' | 'bond', bigint>()
  const fundingUsed = new Map<string, bigint>()
  const fundingBalances = new Map<string, string>()
  const purchases: PpPurchaseSource[] = []
  let free = 0n
  for (const leg of legs) {
    const instrument = instruments.find(row => row.instrumentId === leg.instrumentId)
    const metadata = evidence.instruments.find(row => row.instrumentId === leg.instrumentId)
    const terms = access.find(row => row.instrumentId === leg.instrumentId)
    if (!instrument || instrument.bucket === 'cash' || metadata?.symbol !== instrument.symbol) fail('PP_EXPOSURE_INSUFFICIENT')
    if (!terms || terms.fund !== instrument.symbol || terms.market !== metadata.market || !activeAt(terms, generated) || !activeAt(terms, now) || instant(terms.asOf) > evaluated
      || units(terms.open) + units(terms.locked) > units(terms.total)) fail('PP_OPEN_SHARES_UNPROVEN')
    if (terms.feeAmount !== leg.fee) fail('EXECUTION_TERMS_REQUIRED')
    const gap = kernel.bucketDecisions.find(item => item.bucket === instrument.bucket)
    if (leg.direction === 'sell') {
      const scheduled = ALIPAY_TARGET_TRANSITION_SCHEDULE.some(phase => phase.stageId === stage.stageId
        && phase.eventType === 'release' && phase.scheduledDate <= today
        && phase.legs.some(item => item.symbol === instrument.symbol && item.action === 'redeem'))
      const designatedReduction = ALIPAY_TARGET_TRANSITION_SCHEDULE.some(phase => phase.stageId === stage.stageId
        && phase.legs.some(item => item.symbol === instrument.symbol && (item.action === 'redeem' || item.action === 'review')))
      if (scheduled && legs.some(row => row.direction === 'buy')) fail('PP_REDEMPTION_ONLY_STAGE_BATCH')
      if (!scheduled && !(designatedReduction && gap?.decision === 'decrease')) fail('PP_REDEMPTION_REASON_REQUIRED')
      if (instrument.symbol === '013785' && today <= '2027-01-30') fail('PP_OPEN_SHARES_UNPROVEN')
      sell.set(leg.instrumentId, (sell.get(leg.instrumentId) ?? 0n) + units(leg.quantity))
      if (sell.get(leg.instrumentId)! > units(terms.open) || (terms.unlockAt && instant(terms.unlockAt) > now && units(terms.open) === 0n))
        fail('PP_OPEN_SHARES_UNPROVEN')
      continue
    }
    const designated = ALIPAY_TARGET_INSTRUMENT_PLAN.some(item => item.symbol === instrument.symbol && item.bucket === instrument.bucket)
      && ALIPAY_TARGET_TRANSITION_SCHEDULE.some(phase => phase.stageId === stage.stageId
        && phase.legs.some(item => item.symbol === instrument.symbol && item.action === 'buy'))
    if (!designated || !gap || gap.decision !== 'increase' || stage.stageId === 'S0_STABILIZE_CASH') fail('PP_NO_EXECUTABLE_GAP')
    const value = amount(leg.amount), gross = value + amount(leg.fee)
    buy.set(leg.instrumentId, (buy.get(leg.instrumentId) ?? 0n) + value)
    bucketBuys.set(instrument.bucket, (bucketBuys.get(instrument.bucket) ?? 0n) + value)
    const link = links.find(row => row.legId === leg.id)
    if (!link) fail('PP_SETTLEMENT_UNPROVEN')
    if (link.amountBasisSnapshotHash !== scope.snapshotHash) {
      if (!prior || prior.snapshotHash !== link.amountBasisSnapshotHash) fail('PP_PRIOR_ENDPOINT_REQUIRED')
      const old = amount(prior.accountTotal), current = amount(exposure.accountTotal)
      if (ratio(current > old ? current - old : old - current, old, 1)) fail('PP_STAGE_REVIEW_REQUIRED')
    }
    const capacityRow = { legId: leg.id, instrumentId: leg.instrumentId, bucket: instrument.bucket, date: today, reviewBatchId: link.reviewBatchId }
    if (!link.batchId) {
      if (!link.freeCashEvidence || link.freeCashEvidence !== coverage.freeCashEvidence || amount(link.usedNet) !== 0n
        || amount(link.remainingNet) !== 0n || link.postSettlementExposureHash !== null) fail('PP_SETTLEMENT_UNPROVEN')
      if (!freeCash) fail('PP_SETTLEMENT_UNPROVEN')
      purchases.push({ ...capacityRow, fundingKey: hash(['pp-free-cash', freeCash.cashRef]), remainingNet: freeCash.amount })
      free += gross
      continue
    }
    const ledger = batches.find(row => row.batchId === link.batchId)
    const state = stateByBatch.get(link.batchId)
    if (!ledger || ledger.action !== 'redeem' || state?.status !== 'recalculation_ready' || !state.settlement || !state.submission || !state.actualFill
      || instant(exposure.asOf) <= instant(state.settlement.settledAt) || link.postSettlementExposureHash !== exposure.lookthrough.sha256
      || amount(link.usedNet) + amount(link.remainingNet) !== amount(String(state.settlement.netAmount))) fail('PP_SETTLEMENT_UNPROVEN')
    if (!prior || instant(prior.asOf) > instant(state.settlement.settledAt)) fail('PP_PRIOR_ENDPOINT_REQUIRED')
    const sourceKey = batchKey(ledger)
    purchases.push({ ...capacityRow, fundingKey: sourceKey, remainingNet: link.remainingNet })
    const balanceIdentity = hash([link.usedNet, link.remainingNet, link.postSettlementExposureHash])
    if (fundingBalances.has(link.batchId) && fundingBalances.get(link.batchId) !== balanceIdentity) fail('PP_SETTLEMENT_UNPROVEN')
    fundingBalances.set(link.batchId, balanceIdentity)
    const settledAt = state.settlement.settledAt
    if (instant(common.from) > instant(settledAt)) fail('PP_COOLING_INCOMPLETE')
    const redemptionTerms = access.find(row => row.instrumentId === ledger.instrumentId)
    const redemptionInstrument = instruments.find(row => row.instrumentId === ledger.instrumentId)
    if (!redemptionTerms || redemptionTerms.fund !== redemptionInstrument?.symbol
      || !activeAt(redemptionTerms, generated) || !activeAt(redemptionTerms, now) || instant(redemptionTerms.asOf) > evaluated)
      fail('PP_COOLING_INCOMPLETE')
    const required = [
      ['channel', terms.channel], ['channel', redemptionTerms.channel],
      ['market', metadata.market], ['market', redemptionTerms.market],
      ['fund', terms.fundCalendar], ['fund', redemptionTerms.fundCalendar], ['policy', common.policyCalendar],
    ]
    const commonEnds = common.sessions.flatMap(row => {
      if (row.date <= day(settledAt) || !row.instruments.includes(leg.instrumentId) || !row.instruments.includes(ledger.instrumentId)) return []
      const calendars = required.map(([kind, id]) => row.calendars.find(calendar => calendar.kind === kind && calendar.id === id))
      if (calendars.some(row => !row?.open)) return []
      const openings = calendars.map(row => instant(row!.opensAt)), closes = calendars.map(row => instant(row!.closesAt))
      const completeAt = Math.max(...closes)
      return Math.max(...openings) < Math.min(...closes) && completeAt <= evaluated ? [completeAt] : []
    }).sort((a, b) => a - b)
    const fifth = commonEnds[funds.settlementCoolingOffCommonTradingDays - 1]
    if (fifth === undefined || !state.coolingOff?.completedAt || state.coolingOff.minimumCommonTradingDays !== funds.settlementCoolingOffCommonTradingDays
      || instant(state.coolingOff.completedAt) < fifth || instant(state.coolingOff.startedAt) < instant(settledAt))
      fail('PP_COOLING_INCOMPLETE')
    fundingUsed.set(link.batchId, (fundingUsed.get(link.batchId) ?? 0n) + gross)
    if (fundingUsed.get(link.batchId)! > amount(link.remainingNet)) fail('PP_SETTLEMENT_UNPROVEN')
  }
  if (free > amount(coverage.verifiedFreeCash) || links.length !== legs.filter(row => row.direction === 'buy').length)
    fail('PP_SETTLEMENT_UNPROVEN')
  const old = coverage.obligations
  unique(old.map(row => row.batchId), 'PP_BATCH_HISTORY_INSUFFICIENT')
  unique(old.flatMap(row => row.reservation ? [hash([row.reservation.reservationId, row.reservation.legId,
    row.state, row.reservation.brokerExecutionId ?? null])] : []), 'PP_BATCH_HISTORY_INSUFFICIENT')
  if (old.some(row => row.state === 'committed' && row.reservation?.brokerExecutionId)) fail('PP_BATCH_HISTORY_INSUFFICIENT')
  const coveredBatches = batches.filter(row => {
    const state = stateByBatch.get(row.batchId)
    if (row.action !== 'buy' || !state?.submission || state.status === 'voided') return false
    return Boolean(!state.actualFill || instant(state.actualFill.filledAt) >= instant(coverage.from))
  })
  equal(old.map(row => row.batchId).sort(), coveredBatches.map(row => row.batchId).sort(), 'PP_BATCH_HISTORY_INSUFFICIENT')
  if (old.some(row => {
    const batch = batches.find(batch => batch.batchId === row.batchId && batch.action === 'buy' && batch.instrumentId === row.instrumentId)
    const state = stateByBatch.get(row.batchId)
    const settled = Boolean(state?.actualFill)
    const source = settled ? state?.actualFill?.grossAmount : state?.submission?.amount
    const instrument = instruments.find(item => item.instrumentId === row.instrumentId)
    const at = row.state === 'settled' ? state?.actualFill?.filledAt : state?.submission?.submittedAt
    return !batch || batch.reviewBatchId !== row.reviewBatchId || !instrument || instrument.bucket !== row.bucket || policyBucket.get(instrument.symbol) !== row.bucket
      || (settled ? row.state !== 'settled' || amount(String(state!.actualFill!.feeAmount)) !== amount(row.fee) : row.state !== 'committed')
      || source == null || !at || day(at) !== row.date
      || amount(String(source)) !== amount(row.amount) + (settled ? 0n : amount(row.fee))
      || row.date > today || (row.state === 'settled' && row.date < day(coverage.from))
  })) fail('PP_BATCH_HISTORY_INSUFFICIENT')
  for (const link of links) {
    if (!link.batchId) continue
    const redemption = batches.find(row => row.batchId === link.batchId)!
    const settled = stateByBatch.get(link.batchId)!.settlement!
    const knownUses = old.filter(row => row.fundingKey === batchKey(redemption))
    if (instant(coverage.from) > instant(settled.settledAt)
      || knownUses.some(row => row.date <= day(settled.settledAt))
      || knownUses.reduce((sum, row) => sum + amount(row.amount) + amount(row.fee), 0n) !== amount(link.usedNet))
      fail('PP_SETTLEMENT_UNPROVEN')
  }
  if (bucketBuys.has('bond')) {
    if (!execution.defensiveGaps) fail('PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED')
    const proof = artifact(execution.defensiveGaps, 'defensive_product_gaps', z.object({
      lookthroughSha256: hashSchema, asOf: dateTimeSchema,
      products: z.array(z.object({ symbol: idSchema, instrumentId: idSchema, targetAmount: decimalSchema,
        gap: decimalSchema, available: decimalSchema, ruleAmount: decimalSchema }).strict()).length(2),
      independentRuleRef: idSchema,
    }).strict())
    if (proof.lookthroughSha256 !== exposure.lookthrough.sha256 || proof.asOf !== exposure.asOf)
      fail('PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED')
    equal(proof.products.map(row => row.symbol).sort(), funds.defensiveOverflowAllocation.map(row => row.symbol).sort(),
      'PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED')
    const feasible = proof.products.map(row => {
      const terms = access.find(item => item.instrumentId === row.instrumentId && item.fund === row.symbol)
      const held = rows.filter(item => item.instrumentId === row.instrumentId)
        .reduce((sum, item) => sum + amountSum(item.amounts), 0n)
      const target = amount(row.targetAmount)
      const gap = target > held ? target - held : 0n
      if (!instruments.some(item => item.instrumentId === row.instrumentId && item.symbol === row.symbol && item.bucket === 'bond')
        || !terms || terms.buyLimit === undefined || !activeAt(terms, generated) || !activeAt(terms, now)
        || amount(terms.buyLimit) !== amount(row.available) || gap !== amount(row.gap))
        fail('PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED')
      return { ...row, capacity: amount(row.gap) < amount(row.available) ? amount(row.gap) : amount(row.available) }
    })
    for (const row of feasible) {
      const value = buy.get(row.instrumentId) ?? 0n
      if (value > row.capacity || value !== amount(row.ruleAmount)
        || (value === 0n && row.capacity > 0n && feasible.some(other => (buy.get(other.instrumentId) ?? 0n) > 0n)))
        fail('PP_DEFENSIVE_ALLOCATION_REVIEW_REQUIRED')
    }
  }
  const capacity = { accountTotal: exposure.accountTotal, availableCash: exposure.availableCash,
    accountAmounts, stage, old, goldState: marketRisk.goldState }
  const requests = purchases.map(row => {
    const leg = legs.find(leg => leg.id === row.legId)!
    return { ...row, gross: amount(leg.amount), cash: amount(leg.amount) + amount(leg.fee) }
  })
  const capacityBlocker = ppCapacityBlocker(capacity, requests, [])
  if (capacityBlocker) fail(capacityBlocker)
  const validityUntil = Math.min(instant(selected.effectiveUntil), instant(marketRisk.validUntil), instant(common.validUntil),
    shanghaiMidnight(today) + 86400000, ...access.map(row => instant(row.effectiveUntil)))
  if (now >= validityUntil) fail('PP_STAGE_REVIEW_REQUIRED')
  return { scope, stage, terminalWeights: terminal, validityUntil, stageInputSha256: ref.sha256,
    evidenceDigests: used.sort(), snapshotId: exposure.snapshotId, asOf: exposure.asOf, accountTotal: exposure.accountTotal,
    availableCash: exposure.availableCash, basketTotal: exposure.basketTotal, basketWeights: exposure.basketWeights,
    policyVersion: selected.policyVersion, stageConfirmedAt: selected.confirmedAt, emittedAt, valuationSha256,
    rows, freeCashSourceRef: freeCash?.cashSourceRef ?? null, basketCash, basketAmounts, capacity, purchases }
}

const batchKey = (row: z.infer<typeof originalLeg>) =>
  hash(['pp-redemption', row.planId, row.planVersion, row.planHash, row.legId, row.batchId, row.instrumentId])
const amountSum = (values: BucketAmounts) => bucketNames.reduce((total, key) => total + amount(values[key]), 0n)

function totalsOf(rows: readonly ValueRow[], accountCash: string, basketCash: string) {
  const accountAmounts = { cash: '0', gold: '0', bond: '0', equity: '0' }
  const basketAmounts = { ...accountAmounts }
  for (const key of bucketNames) {
    const initialAccount = key === 'cash' ? amount(accountCash) : 0n
    const initialBasket = key === 'cash' ? amount(basketCash) : 0n
    accountAmounts[key] = decimal(rows.reduce((sum, row) => sum + amount(row.amounts[key]), initialAccount), 2)
    basketAmounts[key] = decimal(rows.reduce((sum, row) => sum + (units(row.quantity) === 0n ? 0n
      : amount(row.amounts[key]) * units(row.basketQuantity) / units(row.quantity)), initialBasket), 2)
  }
  return { accountAmounts, basketAmounts }
}

function validateWeights(values: BucketAmounts, total: string, weights: PortfolioWeights) {
  const denominator = amount(total)
  if (denominator <= 0n || amountSum(values) !== denominator
    || bucketNames.some(key => Number(amount(values[key]) * 100n) / Number(denominator) !== weights[key]))
    fail('PP_EXPOSURE_INSUFFICIENT')
}

type CapacityRequest = PpPurchaseSource & { gross: bigint; cash: bigint }
type Occupied = Omit<CapacityRequest, 'legId' | 'remainingNet'> & { committed: bigint }
type PpExecution = {
  reservationId: string | null; legId: string | null; eventType: string
  brokerExecutionId: string; grossAmount: string | null; feeAmount: string | null; occurredAt: string
}

function ppCapacityBlocker(context: PpCapacityContext, requests: readonly CapacityRequest[], occupied: readonly Occupied[], accountUncoveredCash = 0n) {
  if (!requests.length) return null
  const { old, stage, availableCash, accountAmounts, goldState } = context
  const total = amount(context.accountTotal), today = requests[0].date
  const external: Occupied[] = old.map(row => ({
    instrumentId: row.instrumentId, date: row.date, bucket: row.bucket, reviewBatchId: row.reviewBatchId, fundingKey: row.fundingKey,
    gross: amount(row.amount), cash: amount(row.amount) + amount(row.fee),
    committed: row.state === 'committed' ? amount(row.amount) : 0n,
  }))
  const past = [...external, ...occupied]
  const sum = <T>(list: readonly T[], get: (row: T) => bigint) => list.reduce((value, row) => value + get(row), 0n)
  const groups = <T, K>(list: readonly T[], key: (row: T) => K) => {
    const result = new Map<K, T[]>()
    for (const row of list) {
      const group = key(row)
      const values = result.get(group) ?? []
      values.push(row)
      result.set(group, values)
    }
    return result
  }
  if (requests.some(row => row.date !== today)) return 'PP_BATCH_HISTORY_INSUFFICIENT'
  for (const [key, group] of groups(requests, row => row.fundingKey)) {
    const balances = new Set(group.map(row => amount(row.remainingNet)))
    if (balances.size !== 1) return 'PP_SETTLEMENT_UNPROVEN'
    if (sum(group, row => row.cash) + sum(occupied.filter(row => row.fundingKey === key), row => row.cash)
      > amount(group[0].remainingNet)) return 'PP_FUNDING_CAPACITY_EXCEEDED'
  }
  const cashRequired = sum(requests, row => row.cash)
  if (ratio(cashRequired + sum(past.filter(row => row.date === today), row => row.cash), total,
    funds.maxTotalDeploymentPerReviewPercent)) return 'PP_DAILY_DEPLOYMENT_LIMIT'
  if ((amount(availableCash) - cashRequired - accountUncoveredCash) * 10n < total)
    return 'PP_CASH_FLOOR'
  const monthlyRisk = [...past, ...requests].filter(row => row.bucket !== 'bond' && row.date.slice(0, 7) === today.slice(0, 7))
  if (ratio(sum(monthlyRisk, row => row.gross), total, funds.maxCombinedGoldEquityIncreasePerCalendarMonthPercent))
    return 'PP_MONTHLY_RISK_LIMIT'
  for (const [reviewBatchId, group] of groups(requests, row => row.reviewBatchId)) {
    const previous = past.filter(row => row.reviewBatchId === reviewBatchId)
    for (const [id, rows] of groups(group, row => row.instrumentId)) {
      if (ratio(sum(rows, row => row.gross) + sum(previous.filter(row => row.instrumentId === id), row => row.gross),
        total, funds.maxAnyInstrumentBuyPerBatchPercent)) return 'PP_INSTRUMENT_BATCH_LIMIT'
    }
    for (const [key, rows] of groups(group, row => row.bucket)) {
      if (key === 'bond') continue
      if (ratio(sum(rows, row => row.gross) + sum(previous.filter(row => row.bucket === key), row => row.gross),
        total, funds.maxRiskBucketIncreasePerBatchPercent)
        || past.some(row => row.bucket === key && row.gross > 0n
          && (row.reviewBatchId !== reviewBatchId || row.date !== today)
          && wholeDays(row.date, today) < funds.minimumDaysBetweenSameRiskBucketAdds)
        || requests.some(row => row.bucket === key && row.reviewBatchId !== reviewBatchId)) return 'PP_BUCKET_BATCH_LIMIT'
    }
  }
  const projected = Object.fromEntries(bucketNames.map(key => [key,
    Number(amount(accountAmounts[key]) + sum(past.filter(row => row.bucket === key), row => row.committed)) / Number(total) * 100])) as PortfolioWeights
  projected.cash -= Number(cashRequired + accountUncoveredCash) / Number(total) * 100
  for (const [key, group] of groups(requests, row => row.bucket)) {
    const post = amount(accountAmounts[key]) + sum(group, row => row.gross) + sum(past.filter(row => row.bucket === key), row => row.committed)
    if (post > weighted(total, stage.weights[key])) return 'PP_STAGE_CEILING'
    if (key === 'gold' && (goldState === 'danger' || goldState === 'blocked' || goldState === 'warning' && ratio(post, total, 27)))
      return 'PP_GOLD_RISK_LIMIT'
    projected[key] = Number(post) / Number(total) * 100
  }
  for (const { shocks } of PROPOSED_TRADE_STRESS_SCENARIOS) {
    const loss = (weights: PortfolioWeights) => bucketNames.reduce((value, key) => value + weights[key] * shocks[key] / 100, 0)
    if (loss(projected) < loss(stage.weights) - 1e-9) return 'PP_STRESS_LIMIT'
  }
  return null
}

export type PpPurchaseRequest = { source: PpPurchaseSource; gross: string; fee: string }
export function validatePpPurchases(ctx: AccountContext, pp: VerifiedPpStage, requests: readonly PpPurchaseRequest[],
  reservations: readonly AccountReservation[], facts: readonly PpExecution[], clock: Date, accountUncoveredCash: bigint,
  legacyRunIds: ReadonlySet<string> = new Set()) {
  const requested = requests.map(({ source, gross, fee }) =>
    ({ ...source, gross: amount(gross), cash: amount(gross) + amount(fee) }))
  if (!requested.length) return null
  const occupied: Occupied[] = []
  const covered = new Map<string, PpObligation[]>()
  for (const row of pp.capacity.old) {
    if (!row.reservation) continue
    const key = hash([row.reservation.reservationId, row.reservation.legId])
    const entries = covered.get(key) ?? []
    entries.push(row)
    covered.set(key, entries)
  }
  for (const reservation of reservations) {
    if (reservation.boundPolicy?.strategyKey !== 'permanent_portfolio' && !reservation.ppPurchases?.length
      && !legacyRunIds.has(reservation.runId)) continue
    for (const leg of reservation.legs.filter(leg => leg.direction === 'buy')) {
      const matches = facts.filter(fact => fact.reservationId === reservation.id && fact.legId === leg.id && fact.eventType === 'fill')
      const timestamp = reservation.createdAt
      const expired = reservation.status === 'active' && Array.isArray(reservation.submittedLegs) && !reservation.submittedLegs.length
        && !Object.values(reservation.filledQuantities).some(quantity => units(quantity) > 0n) && reservation.expiresAt
        && instant(reservation.expiresAt) <= clock.getTime()
        && !ctx.cashCoverage?.rows.some(row => row.reservationId === reservation.id && row.coverageKind === 'open_order')
      const remainingCash = reservation.status === 'released' || reservation.status === 'settled' || expired
        ? 0n : amount(reservation.remainingCashByLeg[leg.id] ?? '0')
      if (remainingCash === 0n && !matches.length) continue
      const source = reservation.ppPurchases?.find(source => source.legId === leg.id)
      if (!source) {
        if (remainingCash > 0n || matches.some(fact => day(fact.occurredAt) >= pp.asOf.slice(0, 7) + '-01'
          || wholeDays(day(fact.occurredAt), ppProjectionDate(pp.asOf)) < funds.minimumDaysBetweenSameRiskBucketAdds))
          return 'PP_BATCH_HISTORY_INSUFFICIENT'
        continue
      }
      const recognized = covered.get(hash([reservation.id, leg.id])) ?? []
      if (recognized.some(row => row.instrumentId !== leg.instrumentId || row.bucket !== source.bucket
        || row.fundingKey !== source.fundingKey)) return 'PP_BATCH_HISTORY_INSUFFICIENT'
      const filledGross = matches.reduce((sum, fact) => sum + amount(fact.grossAmount ?? '0'), 0n)
      const pendingGross = amount(leg.amount) > filledGross ? amount(leg.amount) - filledGross : 0n
      const pending = reservation.cancelledLegs.includes(leg.id) ? 0n : remainingCash
      const gross = pending < pendingGross ? pending : pendingGross
      const coveredCommitments = recognized.filter(row => row.state === 'committed')
      const coveredGross = coveredCommitments.reduce((sum, row) => sum + amount(row.amount), 0n)
      const coveredCash = coveredCommitments.reduce((sum, row) => sum + amount(row.amount) + amount(row.fee), 0n)
      if (coveredGross > gross || coveredCash > pending) return 'PP_BATCH_HISTORY_INSUFFICIENT'
      if (pending > coveredCash) occupied.push({ ...source, date: day(timestamp),
        gross: gross - coveredGross, cash: pending - coveredCash, committed: gross - coveredGross })
      const counted = new Set<string>()
      for (const row of recognized.filter(row => row.state === 'settled')) {
        const rowFacts = matches.filter(fact => day(fact.occurredAt) === row.date
          && (!row.reservation?.brokerExecutionId || fact.brokerExecutionId === row.reservation.brokerExecutionId))
        if (!rowFacts.length || rowFacts.some(fact => counted.has(fact.brokerExecutionId))
          || rowFacts.reduce((sum, fact) => sum + amount(fact.grossAmount ?? '0'), 0n) !== amount(row.amount)
          || rowFacts.reduce((sum, fact) => sum + amount(fact.feeAmount ?? '0'), 0n) !== amount(row.fee))
          return 'PP_BATCH_HISTORY_INSUFFICIENT'
        for (const fact of rowFacts) counted.add(fact.brokerExecutionId)
      }
      for (const fact of matches.filter(fact => !counted.has(fact.brokerExecutionId))) {
        occupied.push({ ...source, date: day(fact.occurredAt), gross: amount(fact.grossAmount ?? '0'),
          cash: amount(fact.grossAmount ?? '0') + amount(fact.feeAmount ?? '0'), committed: 0n })
      }
    }
  }
  return ppCapacityBlocker(pp.capacity, requested, occupied, accountUncoveredCash)
}

export function validateCurrentPpStage(ctx: AccountContext, pp: VerifiedPpStage, clock: Date, currentAccountTotal?: string | null) {
  if (!ctx.policy || !ctx.snapshot || ctx.policy.activeStageId !== pp.stage.stageId
    || !ctx.policy.activatedAt || instant(ctx.policy.activatedAt) > instant(pp.stageConfirmedAt)
    || ctx.policyVersion !== pp.policyVersion || clock.getTime() >= pp.validityUntil || day(clock) !== day(pp.asOf))
    return 'PP_STAGE_REVIEW_REQUIRED'
  if (ctx.snapshot.snapshotId !== pp.snapshotId || hash(ctx.snapshot) !== pp.scope.snapshotHash
    || hash(ctx.assignment) !== pp.scope.assignmentHash || instant(ctx.snapshot.asOf) !== instant(pp.asOf)
    || instant(ctx.snapshot.cash.asOf) !== instant(pp.asOf) || ctx.snapshot.currency !== 'CNY'
    || (!ctx.valuation || instant(ctx.valuation.asOf) !== instant(pp.asOf)) || ctx.valuation.sourceSha256 !== pp.valuationSha256
    || (pp.freeCashSourceRef !== null && ctx.snapshot.cash.sourceRef !== pp.freeCashSourceRef)
    || ctx.snapshot.cash.availableAmount === null || amount(ctx.snapshot.cash.availableAmount) !== amount(pp.availableCash)
    || currentAccountTotal === null || currentAccountTotal === undefined || amount(currentAccountTotal) !== amount(pp.accountTotal) || hash(ctx.policy.constraints.weights) !== hash(pp.stage.weights)
    || hash(ctx.policy.constraints.terminalWeights) !== hash(pp.terminalWeights)
    || ctx.policy.constraints.driftThresholdPercentagePoints !== 3) return 'PP_EXPOSURE_INSUFFICIENT'
  const holdings = ctx.snapshot.holdings.filter(row => units(row.quantity) > 0n)
  if (holdings.length !== pp.rows.length || !ctx.assignment) return 'PP_EXPOSURE_INSUFFICIENT'
  for (const holding of holdings) {
    const row = pp.rows.find(row => row.holdingId === holding.holdingId)
    const value = ctx.valuation.rows.find(value => value.holdingId === holding.holdingId)
    const formalQuantity = ctx.assignment.allocations.filter(slice => slice.holdingId === holding.holdingId
      && slice.basketId === pp.scope.basketId && slice.strategyKey === 'permanent_portfolio')
      .reduce((sum, slice) => sum + units(slice.allocatedQuantity), 0n)
    if (!row || row.instrumentId !== holding.assetId || row.version !== holding.version
      || units(row.quantity) !== units(holding.quantity) || units(row.basketQuantity) !== formalQuantity
      || value?.cnyValue == null || value.sourceSha256 !== row.sourceSha256 || amount(value.cnyValue) !== amountSum(row.amounts))
      return 'PP_EXPOSURE_INSUFFICIENT'
  }
  const cashComponents = ['availableAmount', 'frozenAmount', 'inTransitAmount'] as const
  if (cashComponents.some(key => ctx.snapshot!.cash[key] === null)
    || cashComponents.reduce((sum, key) => sum + amount(ctx.snapshot!.cash[key]!), 0n)
      + pp.rows.reduce((sum, row) => sum + amount(row.amounts.cash), 0n) !== amount(pp.capacity.accountAmounts.cash))
    return 'PP_EXPOSURE_INSUFFICIENT'
  return null
}
