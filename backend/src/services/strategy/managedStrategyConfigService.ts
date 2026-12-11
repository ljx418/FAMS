import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../db/prisma.js'
import {
  ALIPAY_ALLOCATION_STRATEGY,
  ALIPAY_CONSERVATIVE_TRANSITION_POLICY,
  ALIPAY_TARGET_INSTRUMENT_PLAN,
  ALIPAY_TARGET_TRANSITION_SCHEDULE,
} from '../allocation/alipayAllocationStrategy.js'
import { findAssetStrategy } from './assetStrategyCatalog.js'

const weightsSchema = z.object({
  cash: z.number().min(0).max(100),
  gold: z.number().min(0).max(100),
  bond: z.number().min(0).max(100),
  equity: z.number().min(0).max(100),
}).refine((weights) => Math.abs(Object.values(weights).reduce((sum, value) => sum + value, 0) - 100) < 0.0001, 'weights_must_total_100')

const transitionPolicySchema = z.object({
  schemaVersion: z.literal('fams.alipay-conservative-transition.v1'),
  policyId: z.string().min(1),
  name: z.string().min(1),
  startDate: z.string().date(),
  targetCompletionNotBefore: z.string().date(),
  mode: z.literal('stage_ceiling_floor'),
  controls: z.object({
    settlementCoolingOffCommonTradingDays: z.number().int().min(1),
    maxRiskBucketIncreasePerBatchPercent: z.number().positive().max(10),
    maxCombinedGoldEquityIncreasePerCalendarMonthPercent: z.number().positive().max(20),
    maxAnyInstrumentBuyPerBatchPercent: z.number().positive().max(20),
    maxTotalDeploymentPerReviewPercent: z.number().positive().max(25),
    minimumDaysBetweenSameRiskBucketAdds: z.number().int().min(1),
    lastKnownRiskBucketIncreaseDate: z.object({ gold: z.string().date(), equity: z.string().date() }).strict(),
    temporaryCashAboveTargetAllowedWhenRiskBlocked: z.boolean(),
    defensiveOverflowAllocation: z.array(z.object({ symbol: z.string().min(1), weight: z.number().positive() }).strict()).min(1),
  }).strict(),
  stages: z.array(z.object({
    stageId: z.string().min(1),
    name: z.string().min(1),
    startDate: z.string().date(),
    endDate: z.string().date().nullable(),
    weights: weightsSchema,
    estimatedSynchronizedStressLossPercent: z.number().max(0),
    objective: z.string().min(1),
  }).strict()).min(2),
}).strict().superRefine((policy, ctx) => {
  if (policy.targetCompletionNotBefore < policy.startDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['targetCompletionNotBefore'], message: 'completion_before_start' })
  }
  policy.stages.forEach((stage, index) => {
    if (index === 0 && stage.startDate !== policy.startDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stages', index, 'startDate'], message: 'first_stage_must_match_policy_start' })
    }
    if (stage.endDate && stage.endDate < stage.startDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stages', index, 'endDate'], message: 'stage_end_before_start' })
    }
    const previous = index > 0 ? policy.stages[index - 1] : null
    if (previous && (!previous.endDate || previous.endDate >= stage.startDate)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stages', index, 'startDate'], message: 'stage_dates_overlap_or_previous_is_open' })
    }
    if (previous?.endDate) {
      const expectedStart = new Date(`${previous.endDate}T00:00:00Z`)
      expectedStart.setUTCDate(expectedStart.getUTCDate() + 1)
      if (expectedStart.toISOString().slice(0, 10) !== stage.startDate) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stages', index, 'startDate'], message: 'stage_dates_must_be_contiguous' })
      }
    }
    if (index === policy.stages.length - 1 && stage.endDate !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stages', index, 'endDate'], message: 'terminal_stage_must_be_open_ended' })
    }
  })
})

const transitionLegSchema = z.object({
  action: z.enum(['redeem', 'verify', 'buy', 'review']),
  symbol: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().nonnegative().nullable(),
  estimatedAmount: z.number().nonnegative().nullable(),
  destination: z.string().min(1),
  status: z.enum(['planned', 'review', 'blocked']),
  condition: z.string().min(1),
  reason: z.string().min(1),
}).strict()

const transitionScheduleSchema = z.array(z.object({
  scheduledDate: z.string().date(),
  stageId: z.string().min(1),
  eventType: z.enum(['release', 'post_settlement_review', 'stage_review']),
  summary: z.string().min(1),
  legs: z.array(transitionLegSchema).min(1),
}).strict())

const portfolioVersionConfigSchema = z.object({
  schemaVersion: z.literal('fams.portfolio-strategy-config.v1'),
  role: z.enum(['current_snapshot', 'target_policy']),
  accountScope: z.literal('alipay_investment_account'),
  outsideCashIncluded: z.literal(false),
  weights: weightsSchema,
  accountTotal: z.number().positive(),
  asOf: z.string().min(10),
  sourceRef: z.string().min(1),
  sourceHash: z.string().min(1),
  rebalance: z.object({
    reviewFrequency: z.literal('weekly_last_common_trading_day'),
    driftThresholdPercentagePoints: z.number().positive(),
    comparison: z.literal('strictly_greater_than'),
    executionTiming: z.literal('next_common_trading_day_close'),
  }),
  instrumentSlices: z.array(z.record(z.string(), z.unknown())),
  transitionSchedule: transitionScheduleSchema,
  transitionPolicy: transitionPolicySchema.optional(),
  sourceOperationId: z.string().min(1),
}).strict().superRefine((config, ctx) => {
  if (config.role !== 'target_policy' || !config.transitionPolicy) return
  if (config.transitionSchedule.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionSchedule'], message: 'target_schedule_required' })
  }
  const terminal = config.transitionPolicy.stages.at(-1)?.weights
  if (!terminal || Object.keys(config.weights).some((bucket) => Math.abs(
    Number(config.weights[bucket as keyof typeof config.weights]) - Number(terminal[bucket as keyof typeof terminal]),
  ) > 0.0001)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionPolicy', 'stages'], message: 'terminal_stage_must_equal_target_weights' })
  }
  const stages = new Map(config.transitionPolicy.stages.map((stage) => [stage.stageId, stage]))
  config.transitionSchedule.forEach((phase, index) => {
    const stage = stages.get(phase.stageId)
    if (!stage) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionSchedule', index, 'stageId'], message: 'schedule_stage_not_found' })
      return
    }
    if (phase.scheduledDate < stage.startDate || (stage.endDate && phase.scheduledDate > stage.endDate)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionSchedule', index, 'scheduledDate'], message: 'schedule_date_outside_stage' })
    }
    if (phase.eventType === 'release' && phase.legs.some((leg) => leg.action === 'buy')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionSchedule', index, 'legs'], message: 'release_event_must_not_include_buy' })
    }
    if (phase.eventType === 'post_settlement_review' && phase.legs.some((leg) => leg.action === 'redeem')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionSchedule', index, 'legs'], message: 'post_settlement_review_must_not_include_redeem' })
    }
  })
})

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const templates = {
  defensive_permanent_portfolio: z.union([
    z.object({ rebalanceThresholdPct: z.number().min(1).max(25), defensiveBeforeSpringFestival: z.boolean() }).strict(),
    portfolioVersionConfigSchema,
  ]),
  industry_etf_rotation: z.object({ maxPositionPct: z.number().min(1).max(50), stopLossPct: z.number().min(1).max(30), lookbackDays: z.number().int().min(20).max(252) }).strict(),
  a_share_industry_leader_c4_shadow: z.object({ maxPositionPct: z.number().min(1).max(30), stopLossPct: z.number().min(1).max(25), gridStepPct: z.number().min(0.5).max(20) }).strict(),
  dividend_low_vol: z.object({ maxPositionPct: z.number().min(1).max(30), minimumDividendYieldPct: z.number().min(0).max(20), stopLossPct: z.number().min(1).max(25) }).strict(),
  hk_us_portfolio: z.object({ maxPositionPct: z.number().min(1).max(40), stopLossPct: z.number().min(1).max(30), baseCurrency: z.enum(['CNY', 'HKD', 'USD']) }).strict(),
} as const

const defaults: Record<keyof typeof templates, Record<string, unknown>> = {
  defensive_permanent_portfolio: {
    schemaVersion: 'fams.portfolio-strategy-config.v1',
    role: 'target_policy',
    accountScope: 'alipay_investment_account',
    outsideCashIncluded: false,
    weights: ALIPAY_ALLOCATION_STRATEGY.weights,
    accountTotal: 391_992.33,
    asOf: ALIPAY_ALLOCATION_STRATEGY.effectiveFrom,
    sourceRef: ALIPAY_ALLOCATION_STRATEGY.id,
    sourceHash: hash(ALIPAY_ALLOCATION_STRATEGY),
    rebalance: {
      reviewFrequency: 'weekly_last_common_trading_day',
      driftThresholdPercentagePoints: 3,
      comparison: 'strictly_greater_than',
      executionTiming: 'next_common_trading_day_close',
    },
    instrumentSlices: ALIPAY_TARGET_INSTRUMENT_PLAN,
    transitionSchedule: ALIPAY_TARGET_TRANSITION_SCHEDULE,
    transitionPolicy: ALIPAY_CONSERVATIVE_TRANSITION_POLICY,
    sourceOperationId: 'policy_contract',
  },
  industry_etf_rotation: { maxPositionPct: 25, stopLossPct: 8, lookbackDays: 60 },
  a_share_industry_leader_c4_shadow: { maxPositionPct: 15, stopLossPct: 10, gridStepPct: 5 },
  dividend_low_vol: { maxPositionPct: 20, minimumDividendYieldPct: 3, stopLossPct: 12 },
  hk_us_portfolio: { maxPositionPct: 20, stopLossPct: 10, baseCurrency: 'USD' },
}

type Row = { id: string; userId: string; strategyKey: string; version: number; status: string; schemaVersion: string; configJson: string; configHash: string; reason: string | null; createdBy: string; activatedBy: string | null; activatedAt: string | null; createdAt: string; updatedAt: string }
type VersionFloorRow = { lastKnownVersion: number; reason: string; evidenceHash: string; createdAt: string; updatedAt: string }
const present = (row: Row) => ({ ...row, config: JSON.parse(row.configJson), readOnly: row.status !== 'draft' })

export function nextManagedStrategyConfigVersion(currentMax: number, recoveryFloor: number) {
  const normalizedCurrent = Number.isInteger(currentMax) && currentMax > 0 ? currentMax : 0
  const normalizedFloor = Number.isInteger(recoveryFloor) && recoveryFloor > 0 ? recoveryFloor : 0
  return Math.max(normalizedCurrent, normalizedFloor) + 1
}

async function ensureTable() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ManagedStrategyConfigVersion" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"strategyKey" TEXT NOT NULL,"version" INTEGER NOT NULL,"status" TEXT NOT NULL DEFAULT 'draft',"schemaVersion" TEXT NOT NULL,"configJson" TEXT NOT NULL,"configHash" TEXT NOT NULL,"reason" TEXT,"createdBy" TEXT NOT NULL,"activatedBy" TEXT,"activatedAt" DATETIME,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL)`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "ManagedStrategyConfigVersion_userId_strategyKey_version_key" ON "ManagedStrategyConfigVersion"("userId","strategyKey","version")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ManagedStrategyConfigVersionFloor" ("userId" TEXT NOT NULL,"strategyKey" TEXT NOT NULL,"lastKnownVersion" INTEGER NOT NULL,"reason" TEXT NOT NULL,"evidenceHash" TEXT NOT NULL,"createdAt" DATETIME NOT NULL,"updatedAt" DATETIME NOT NULL,PRIMARY KEY ("userId","strategyKey"))`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ManagedStrategyConfigVersionFloorEvent" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"strategyKey" TEXT NOT NULL,"lastKnownVersion" INTEGER NOT NULL,"reason" TEXT NOT NULL,"evidenceHash" TEXT NOT NULL,"createdAt" DATETIME NOT NULL)`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "ManagedStrategyConfigVersionFloorEvent_claim_key" ON "ManagedStrategyConfigVersionFloorEvent"("userId","strategyKey","lastKnownVersion","evidenceHash")`)
}

async function readVersionFloor(userId: string, strategyKey: string) {
  const rows = await prisma.$queryRawUnsafe<VersionFloorRow[]>(
    `SELECT "lastKnownVersion","reason","evidenceHash","createdAt","updatedAt" FROM "ManagedStrategyConfigVersionFloor" WHERE "userId"=? AND "strategyKey"=? LIMIT 1`,
    userId,
    strategyKey,
  )
  return rows[0] || null
}

function validate(strategyKey: string, config: unknown) {
  if (!findAssetStrategy(strategyKey)) throw Object.assign(new Error('unknown_strategy'), { statusCode: 404 })
  const schema = templates[strategyKey as keyof typeof templates]
  const parsed = schema.safeParse(config)
  if (!parsed.success) throw Object.assign(new Error('invalid_strategy_config'), { statusCode: 422, details: { ...parsed.error.flatten(), issues: parsed.error.issues } })
  return parsed.data
}

export const managedStrategyConfigService = {
  templates() { return Object.keys(templates).map(strategyKey => ({ strategyKey, schemaVersion: 'fams.managed-strategy-config.v1', defaultConfig: defaults[strategyKey as keyof typeof templates] })) },
  async list(userId: string, strategyKey: string) {
    await ensureTable()
    const rows = await prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM "ManagedStrategyConfigVersion" WHERE "userId"=? AND "strategyKey"=? ORDER BY "version" DESC`, userId, strategyKey)
    return rows.map(present)
  },
  async createDraft(input: { userId: string; strategyKey: string; config?: unknown; createdBy: string; reason: string }) {
    await ensureTable()
    const reason = input.reason.trim(); if (reason.length < 3) throw Object.assign(new Error('reason_required'), { statusCode: 422 })
    const config = validate(input.strategyKey, input.config ?? defaults[input.strategyKey as keyof typeof templates])
    const [versions, floor] = await Promise.all([
      prisma.$queryRawUnsafe<Array<{ value: number }>>(`SELECT COALESCE(MAX("version"),0) AS value FROM "ManagedStrategyConfigVersion" WHERE "userId"=? AND "strategyKey"=?`, input.userId, input.strategyKey),
      readVersionFloor(input.userId, input.strategyKey),
    ])
    const id = randomUUID(); const now = new Date().toISOString(); const version = nextManagedStrategyConfigVersion(Number(versions[0]?.value || 0), Number(floor?.lastKnownVersion || 0))
    await prisma.$executeRawUnsafe(`INSERT INTO "ManagedStrategyConfigVersion" ("id","userId","strategyKey","version","status","schemaVersion","configJson","configHash","reason","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, input.userId, input.strategyKey, version, 'draft', 'fams.managed-strategy-config.v1', JSON.stringify(config), hash(config), reason, input.createdBy, now, now)
    return (await this.list(input.userId, input.strategyKey))[0]
  },
  async recordRecoveryFloor(input: {
    userId: string
    strategyKey: string
    lastKnownVersion: number
    reason: string
    evidenceHash: string
  }) {
    if (!findAssetStrategy(input.strategyKey)) throw Object.assign(new Error('unknown_strategy'), { statusCode: 404 })
    if (!Number.isInteger(input.lastKnownVersion) || input.lastKnownVersion < 1) throw new Error('managed_strategy_recovery_floor_invalid')
    if (!/^[a-f0-9]{64}$/i.test(input.evidenceHash)) throw new Error('managed_strategy_recovery_evidence_hash_invalid')
    const reason = input.reason.trim()
    if (!reason) throw new Error('managed_strategy_recovery_reason_required')
    await ensureTable()
    const evidenceHash = input.evidenceHash.toLowerCase()
    const existing = await readVersionFloor(input.userId, input.strategyKey)
    if (existing && input.lastKnownVersion === Number(existing.lastKnownVersion)) {
      if (existing.reason !== reason || existing.evidenceHash.toLowerCase() !== evidenceHash) {
        throw new Error('managed_strategy_recovery_floor_conflict')
      }
      return { userId: input.userId, strategyKey: input.strategyKey, ...existing, reused: true, ignoredLowerClaim: false }
    }
    if (existing && input.lastKnownVersion < Number(existing.lastKnownVersion)) {
      return { userId: input.userId, strategyKey: input.strategyKey, ...existing, reused: true, ignoredLowerClaim: true }
    }
    const now = new Date().toISOString()
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe(
        `INSERT INTO "ManagedStrategyConfigVersionFloorEvent" ("id","userId","strategyKey","lastKnownVersion","reason","evidenceHash","createdAt") VALUES (?,?,?,?,?,?,?)`,
        randomUUID(),
        input.userId,
        input.strategyKey,
        input.lastKnownVersion,
        reason,
        evidenceHash,
        now,
      )
      await transaction.$executeRawUnsafe(
        `INSERT INTO "ManagedStrategyConfigVersionFloor" ("userId","strategyKey","lastKnownVersion","reason","evidenceHash","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?) ON CONFLICT("userId","strategyKey") DO UPDATE SET "lastKnownVersion"=excluded."lastKnownVersion","reason"=excluded."reason","evidenceHash"=excluded."evidenceHash","updatedAt"=excluded."updatedAt"`,
        input.userId,
        input.strategyKey,
        input.lastKnownVersion,
        reason,
        evidenceHash,
        now,
        now,
      )
    })
    const recorded = await readVersionFloor(input.userId, input.strategyKey)
    return { userId: input.userId, strategyKey: input.strategyKey, ...recorded!, reused: false, ignoredLowerClaim: false }
  },
  async activate(input: { userId: string; strategyKey: string; version: number; expectedVersion: number; actor: string; reason: string }) {
    await ensureTable(); if (input.version !== input.expectedVersion) throw Object.assign(new Error('version_conflict'), { statusCode: 409 })
    const rows = await this.list(input.userId, input.strategyKey); const target = rows.find(row => row.version === input.version)
    if (!target || target.status !== 'draft') throw Object.assign(new Error('draft_not_found'), { statusCode: 409 })
    const now = new Date().toISOString()
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`UPDATE "ManagedStrategyConfigVersion" SET "status"='superseded',"updatedAt"=? WHERE "userId"=? AND "strategyKey"=? AND "status"='active'`, now, input.userId, input.strategyKey),
      prisma.$executeRawUnsafe(`UPDATE "ManagedStrategyConfigVersion" SET "status"='active',"reason"=?,"activatedBy"=?,"activatedAt"=?,"updatedAt"=? WHERE "id"=? AND "status"='draft'`, input.reason, input.actor, now, now, target.id),
    ])
    return (await this.list(input.userId, input.strategyKey)).find(row => row.version === input.version)
  },
  async setStatus(input: { userId: string; strategyKey: string; version: number; status: 'paused'|'archived'; reason: string }) {
    await ensureTable(); if (input.reason.trim().length < 3) throw Object.assign(new Error('reason_required'), { statusCode: 422 })
    const changed = await prisma.$executeRawUnsafe(`UPDATE "ManagedStrategyConfigVersion" SET "status"=?,"reason"=?,"updatedAt"=? WHERE "userId"=? AND "strategyKey"=? AND "version"=? AND "status" IN ('active','paused','superseded')`, input.status, input.reason, new Date().toISOString(), input.userId, input.strategyKey, input.version)
    if (!changed) throw Object.assign(new Error('version_not_transitionable'), { statusCode: 409 })
    return (await this.list(input.userId, input.strategyKey)).find(row => row.version === input.version)
  },
  async syncPortfolioStudyVersions(input: {
    userId: string
    operationId: string
    snapshotId: string
    sourceHash: string
    currentWeights: { cash: number; gold: number; bond: number; equity: number }
    targetWeights: { cash: number; gold: number; bond: number; equity: number }
    accountTotal: number
    asOf: string
    rebalance: {
      reviewFrequency: 'weekly_last_common_trading_day'
      driftThresholdPercentagePoints: number
      comparison: 'strictly_greater_than'
      executionTiming: 'next_common_trading_day_close'
    }
  }) {
    await ensureTable()
    const snapshot = await prisma.portfolioExposureSnapshot.findFirst({
      where: { id: input.snapshotId, userId: input.userId },
      select: { id: true, positionContributionsJson: true },
    })
    if (!snapshot) throw new Error('portfolio_strategy_version_snapshot_not_found')
    const currentSlices = (() => {
      try {
        const parsed = JSON.parse(snapshot.positionContributionsJson)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    })()
    const base = {
      schemaVersion: 'fams.portfolio-strategy-config.v1' as const,
      accountScope: 'alipay_investment_account' as const,
      outsideCashIncluded: false as const,
      accountTotal: input.accountTotal,
      asOf: input.asOf,
      rebalance: input.rebalance,
      sourceOperationId: input.operationId,
    }
    const currentConfig = validate('defensive_permanent_portfolio', {
      ...base,
      role: 'current_snapshot',
      weights: input.currentWeights,
      sourceRef: `PortfolioExposureSnapshot:${snapshot.id}`,
      sourceHash: input.sourceHash,
      instrumentSlices: currentSlices,
      transitionSchedule: [],
    })
    const targetSourceHash = hash({
      strategy: ALIPAY_ALLOCATION_STRATEGY,
      instruments: ALIPAY_TARGET_INSTRUMENT_PLAN,
      transitionSchedule: ALIPAY_TARGET_TRANSITION_SCHEDULE,
      transitionPolicy: ALIPAY_CONSERVATIVE_TRANSITION_POLICY,
    })
    const targetConfig = validate('defensive_permanent_portfolio', {
      ...base,
      role: 'target_policy',
      weights: input.targetWeights,
      sourceRef: ALIPAY_ALLOCATION_STRATEGY.id,
      sourceHash: targetSourceHash,
      instrumentSlices: ALIPAY_TARGET_INSTRUMENT_PLAN,
      transitionSchedule: ALIPAY_TARGET_TRANSITION_SCHEDULE,
      transitionPolicy: ALIPAY_CONSERVATIVE_TRANSITION_POLICY,
    })
    const strategyKey = 'defensive_permanent_portfolio'
    const recoveryFloor = await readVersionFloor(input.userId, strategyKey)
    const minimumReusableVersion = Number(recoveryFloor?.lastKnownVersion || 0)
    const upsertImmutableVersion = async (
      config: typeof currentConfig,
      configHash: string,
      status: 'reference' | 'active',
      reason: string,
    ) => {
      const existing = await prisma.$queryRawUnsafe<Row[]>(
        `SELECT * FROM "ManagedStrategyConfigVersion" WHERE "userId"=? AND "strategyKey"=? AND "configHash"=? AND "version">? AND "status"<>'invalidated_recovery_version_collision' ORDER BY "version" DESC LIMIT 1`,
        input.userId,
        strategyKey,
        configHash,
        minimumReusableVersion,
      )
      if (existing[0]) return existing[0]
      const versions = await prisma.$queryRawUnsafe<Array<{ value: number }>>(
        `SELECT COALESCE(MAX("version"),0) AS value FROM "ManagedStrategyConfigVersion" WHERE "userId"=? AND "strategyKey"=?`,
        input.userId,
        strategyKey,
      )
      const now = new Date().toISOString()
      const id = randomUUID()
      await prisma.$executeRawUnsafe(
        `INSERT INTO "ManagedStrategyConfigVersion" ("id","userId","strategyKey","version","status","schemaVersion","configJson","configHash","reason","createdBy","activatedBy","activatedAt","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        input.userId,
        strategyKey,
        nextManagedStrategyConfigVersion(Number(versions[0]?.value || 0), minimumReusableVersion),
        status,
        'fams.portfolio-strategy-config.v1',
        JSON.stringify(config),
        configHash,
        reason,
        'system',
        status === 'active' ? 'system' : null,
        status === 'active' ? now : null,
        now,
        now,
      )
      return (await prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM "ManagedStrategyConfigVersion" WHERE "id"=?`, id))[0]
    }

    const currentHash = hash({ role: 'current_snapshot', sourceHash: input.sourceHash, weights: input.currentWeights, instrumentSlices: currentSlices })
    const targetHash = hash({ role: 'target_policy', sourceHash: targetSourceHash, weights: input.targetWeights, transitionPolicy: ALIPAY_CONSERVATIVE_TRANSITION_POLICY })
    const current = await upsertImmutableVersion(currentConfig, currentHash, 'reference', '由长期穿透回测固化的当前组合快照')
    const target = await upsertImmutableVersion(targetConfig, targetHash, 'active', '支付宝保守分阶段迁移至10/30/30/30；终局最早2028-12-31人工确认')
    const now = new Date().toISOString()
    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        `UPDATE "ManagedStrategyConfigVersion" SET "status"='superseded',"updatedAt"=? WHERE "userId"=? AND "strategyKey"=? AND "status"='active' AND "id"<>?`,
        now,
        input.userId,
        strategyKey,
        target.id,
      ),
      prisma.$executeRawUnsafe(
        `UPDATE "ManagedStrategyConfigVersion" SET "status"='active',"activatedBy"='system',"activatedAt"=COALESCE("activatedAt",?),"updatedAt"=? WHERE "id"=?`,
        now,
        now,
        target.id,
      ),
    ])
    const rows = await this.list(input.userId, strategyKey)
    return {
      current: rows.find(row => row.id === current.id),
      target: rows.find(row => row.id === target.id),
    }
  },
}
