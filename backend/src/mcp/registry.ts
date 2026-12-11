/**
 * FAMS MCP Registry
 *
 * HTTP bridge 与后续 stdio provider 共享这一份工具注册表、manifest 和调用逻辑。
 */
import { priceService } from '../services/price/priceService.js'
import { positionService } from '../services/position/positionService.js'
import { analysisService } from '../services/analysis/analysisService.js'
import { portfolioService } from '../services/portfolio/portfolioService.js'
import { backtestService } from '../services/backtest/backtestService.js'
import { transactionService } from '../services/transaction/transactionService.js'
import { alertService } from '../services/alert/alertService.js'
import { operationService } from '../services/operation/operationService.js'
import { assetTrendService } from '../services/market-data/assetTrendService.js'
import { dailyReviewService } from '../services/review/dailyReviewService.js'
import { volatilityWorkflowService } from '../services/review/volatilityWorkflowService.js'
import { gridStrategyService } from '../services/strategy/gridStrategyService.js'
import { screenshotCaptureService } from '../services/capture/screenshotCaptureService.js'
import { getVisionCaptureStatus } from '../services/capture/visionCaptureService.js'
import { industryCrowdingService } from '../services/relative-rotation/industryCrowdingService.js'
import { relativeRotationService } from '../services/relative-rotation/relativeRotationService.js'
import { relativeRotationUniverseService } from '../services/relative-rotation/relativeRotationUniverseService.js'
import { relativeRotationResearchStudyService, type ResearchStudyInput } from '../services/relative-rotation/relativeRotationResearchStudyService.js'
import { investmentWorkflowService } from '../services/investment-workflow/investmentWorkflowService.js'
import { rotationVolatilityStrategyService } from '../services/investment-workflow/rotationVolatilityStrategyService.js'
import { assetStrategyAssignmentService } from '../services/investment-workflow/assetStrategyAssignmentService.js'
import { c4ForwardShadowRunService } from '../services/investment-workflow/c4ForwardShadowRunService.js'
import { c4ForwardVirtualLedgerService } from '../services/investment-workflow/c4ForwardVirtualLedgerService.js'
import {
  c4ForwardDailyCycleService,
  C4_DAILY_CYCLE_STAGES,
} from '../services/investment-workflow/c4ForwardDailyCycleService.js'
import { resolveEffectiveStrategy } from '../services/investment-workflow/strategyAssignmentResolver.js'
import { operationalReadinessService } from '../services/investment-workflow/operationalReadinessService.js'
import { forwardPerformanceService } from '../services/investment-workflow/forwardPerformanceService.js'
import { formalProviderPreflightService } from '../services/market-data/formalProviderPreflight.js'
import { permissionState } from '../services/investment-workflow/c4ForwardShadowRunService.js'
import { listAssetStrategies } from '../services/strategy/assetStrategyCatalog.js'
import { dividendLowVolStrategyService } from '../services/dividend-low-vol/dividendLowVolStrategyService.js'
import { dividendLowVolTradingZoneService } from '../services/dividend-low-vol/dividendLowVolTradingZoneService.js'
import { portfolioWorkflowFacade } from '../services/mcp/portfolioWorkflowFacade.js'
import { brokerReviewReconciliationService } from '../services/review/brokerReviewReconciliationService.js'
import { tradeLedgerService } from '../services/trade-ledger/tradeLedgerService.js'
import { planExecutionService } from '../services/trade-ledger/planExecutionService.js'
import { scenarioComparisonService } from '../services/backtest/scenarioComparisonService.js'
import {
  gridReplayOperationSchema,
  gridReplayResultQuerySchema,
  gridReplayService,
} from '../services/backtest/gridReplayService.js'
import {
  DIVIDEND_LOW_VOL_V2_PROFILE,
  DividendLowVolV2ResearchError,
  dividendLowVolV2ResearchService,
} from '../services/research/dividendLowVolV2ResearchService.js'
import { z } from 'zod'

export type PermissionMetadata = {
  userContext: 'required' | 'optional' | 'none'
  scopes: string[]
  writes: boolean
  requiresHumanConfirmation: boolean
}

export type SafetyMetadata = {
  execution: 'read_only' | 'write_direct' | 'async_operation' | 'write_requires_confirmation'
  returnsOperationId: boolean
  returnsArtifactRefs: boolean
  returnsNextActions: boolean
}

/**
 * MCP-standard tool annotations, surfaced verbatim on the wire so an MCP client can
 * reason about a tool without knowing FAMS internals.
 *
 * readOnlyHint     the tool changes nothing that exists outside the FAMS database.
 * destructiveHint  the tool never deletes or overwrites existing records.
 * idempotentHint    calling the tool twice with the same input has the same effect as once.
 */
export type McpToolAnnotations = {
  readOnlyHint: boolean
  destructiveHint: false
  idempotentHint: boolean
}

export type McpToolDefinition = {
  name: string
  domain: string
  version: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  permissions: PermissionMetadata
  safety: SafetyMetadata
  annotations?: McpToolAnnotations
  aliases?: string[]
  parameterSchema?: z.ZodTypeAny
  handler: (params: any) => Promise<any>
}

export type McpCallContext = {
  requestId?: string
  transport?: 'http' | 'stdio' | 'streamable_http'
  userId?: string
  userContextSource?: 'http_header' | 'stdio_context'
}

export type McpCallEnvelope = {
  schemaVersion: 'fams.mcp.call.v1'
  success: boolean
  status: 'completed' | 'blocked' | 'failed'
  tool: {
    requestedName: string
    name?: string
    domain?: string
    version?: string
  }
  audit: {
    calledAt: string
    requestId?: string
    transport?: 'http' | 'stdio' | 'streamable_http'
    userId?: string
    userContextSource?: 'explicit_parameter' | 'http_header' | 'stdio_context'
    parameterUserId?: string
    contextUserId?: string
    writes?: boolean
    requiresHumanConfirmation?: boolean
  }
  result?: unknown
  error?: {
    code: string
    message: string
    details?: unknown
  }
}

type HumanConfirmation = {
  confirmed?: boolean
  confirmedBy?: string
  confirmedAt?: string
  reason?: string
}

type TradeWriteParams = {
  userId: string
  assetId: string
  type: 'buy' | 'sell'
  quantity: number
  price: number
  confirmation?: HumanConfirmation
}

const successEnvelopeSchema = {
  type: 'object',
  properties: {
    schemaVersion: { type: 'string', enum: ['fams.mcp.call.v1'] },
    success: { type: 'boolean' },
    status: { type: 'string', enum: ['completed', 'blocked', 'failed'] },
    tool: { type: 'object' },
    audit: { type: 'object' },
    result: { type: 'object' },
    error: { type: ['object', 'null'] },
  },
}

const operationOutputSchema = {
  type: 'object',
  properties: {
    id: { type: ['string', 'null'] },
    operationId: { type: ['string', 'null'] },
    operation_id: { type: ['string', 'null'] },
    status: { type: 'string', enum: ['confirmation_required', 'queued', 'running', 'completed', 'succeeded', 'partial', 'failed', 'cancelling', 'cancelled'] },
    progressPct: { type: 'number' },
    artifactRefs: { type: 'array', items: { type: 'string' } },
    nextActions: { type: 'array', items: { type: 'object' } },
  },
  required: ['id', 'operationId', 'operation_id', 'status'],
}

const readPermission = (scopes: string[]): PermissionMetadata => ({
  userContext: 'required',
  scopes,
  writes: false,
  requiresHumanConfirmation: false,
})

const asyncPermission = (scopes: string[]): PermissionMetadata => ({
  userContext: 'required',
  scopes,
  writes: true,
  requiresHumanConfirmation: false,
})

const researchReadPermission: PermissionMetadata = {
  userContext: 'none',
  scopes: ['dividend_low_vol_research:read'],
  writes: false,
  requiresHumanConfirmation: false,
}

const researchRunPermission: PermissionMetadata = {
  userContext: 'none',
  scopes: ['dividend_low_vol_research:run'],
  writes: true,
  requiresHumanConfirmation: false,
}

const tradeWritePermission = (scopes: string[]): PermissionMetadata => ({
  userContext: 'required',
  scopes,
  writes: true,
  requiresHumanConfirmation: true,
})

const confirmedWritePermission = (scopes: string[]): PermissionMetadata => ({
  userContext: 'required',
  scopes,
  writes: true,
  requiresHumanConfirmation: true,
})

const readSafety: SafetyMetadata = {
  execution: 'read_only',
  returnsOperationId: false,
  returnsArtifactRefs: false,
  returnsNextActions: false,
}

const asyncOperationSafety: SafetyMetadata = {
  execution: 'async_operation',
  returnsOperationId: true,
  returnsArtifactRefs: true,
  returnsNextActions: true,
}

const directWriteSafety: SafetyMetadata = {
  execution: 'write_direct',
  returnsOperationId: false,
  returnsArtifactRefs: false,
  returnsNextActions: false,
}

const confirmedWriteSafety: SafetyMetadata = {
  execution: 'write_requires_confirmation',
  returnsOperationId: false,
  returnsArtifactRefs: false,
  returnsNextActions: true,
}

const humanConfirmationSchema = {
  type: 'object',
  description: '人工确认凭据。交易写入工具必须显式传入 confirmed=true 与确认人。',
  additionalProperties: false,
  properties: {
    confirmed: { type: 'boolean', description: '人工确认是否已完成' },
    confirmedBy: { type: 'string', description: '确认人或上游确认节点标识' },
    confirmedAt: { type: 'string', description: '确认时间，ISO 8601 字符串' },
    reason: { type: 'string', description: '确认原因或审计备注' },
  },
  required: ['confirmed', 'confirmedBy'],
}

const buildTradeConfirmationBlock = (toolName: string, params: TradeWriteParams) => ({
  blocked: true,
  requiresHumanConfirmation: true,
  code: 'HUMAN_CONFIRMATION_REQUIRED',
  message: '该 MCP 工具会写入交易流水，必须先进入人工确认节点。',
  confirmationRequired: {
    tool: toolName,
    requiredFields: ['confirmation.confirmed=true', 'confirmation.confirmedBy'],
    proposedTransaction: {
      userId: params.userId,
      assetId: params.assetId,
      type: params.type,
      quantity: params.quantity,
      price: params.price,
    },
  },
  nextActions: [
    {
      type: 'confirm_transaction_write',
      label: '人工确认后重试交易写入',
      method: 'POST',
      endpoint: '/api/v1/mcp/call',
      body: {
        name: toolName,
        parameters: {
          userId: params.userId,
          assetId: params.assetId,
          type: params.type,
          quantity: params.quantity,
          price: params.price,
          confirmation: {
            confirmed: true,
            confirmedBy: 'human',
          },
        },
      },
    },
  ],
})

const hasHumanConfirmation = (confirmation?: HumanConfirmation) => (
  confirmation?.confirmed === true && typeof confirmation.confirmedBy === 'string' && confirmation.confirmedBy.trim().length > 0
)

const buildWorkflowConfirmationBlock = (toolName: string, message: string) => ({
  blocked: true,
  requiresHumanConfirmation: true,
  code: 'HUMAN_CONFIRMATION_REQUIRED',
  message,
  confirmationRequired: {
    tool: toolName,
    requiredFields: ['confirmation.confirmed=true', 'confirmation.confirmedBy'],
  },
  nextActions: [{
    type: 'confirm_workflow_action',
    label: '取得用户明确确认后，使用相同参数和 confirmation 重试',
    tool: toolName,
  }],
})

const deletionConfirmationSchema = z.object({
  confirmed: z.literal(true),
  confirmedBy: z.string().trim().min(1).max(120),
  confirmedAt: z.string().datetime().optional(),
  reason: z.string().trim().max(500).optional(),
}).strict()

const buildDeletionConfirmationBlock = (
  toolName: string,
  userId: string,
  identifier: Record<string, string>,
  label: string,
) => ({
  blocked: true,
  requiresHumanConfirmation: true,
  code: 'HUMAN_CONFIRMATION_REQUIRED',
  message: `删除${label}会移除研究配置或本地轮动记录，必须先经过人工确认。`,
  confirmationRequired: {
    tool: toolName,
    requiredFields: ['confirmation.confirmed=true', 'confirmation.confirmedBy'],
    target: identifier,
  },
  nextActions: [{
    type: 'confirm_relative_rotation_delete',
    label: `人工确认后删除${label}`,
    method: 'POST',
    endpoint: '/api/v1/mcp/call',
    body: {
      name: toolName,
      parameters: {
        userId,
        ...identifier,
        confirmation: { confirmed: true, confirmedBy: 'human' },
      },
    },
  }],
})

const rotationDetailSchema = z.enum(['summary', 'series']).default('summary')
const rotationFrequencySchema = z.enum(['weekly', 'daily']).default('weekly')
const rotationMarketSchema = z.enum(['CN', 'HK', 'US']).default('CN')
const tailSchema = z.number().int().min(1).max(120).default(12)
const researchStudySchema = z.object({
  name: z.string().trim().min(1).max(80),
  market: z.enum(['CN', 'HK', 'US']),
  frequency: z.enum(['weekly', 'daily']).default('weekly'),
  historyYears: z.number().int().min(1).max(10).optional(),
  benchmark: z.object({
    mode: z.enum(['market_default', 'equal_weight_targets']).optional(),
    targetKeys: z.array(z.string().trim().min(1)).max(30).optional(),
  }).strict().optional(),
  period: z.union([
    z.object({ mode: z.literal('rolling'), rollingWeeks: z.number().int().min(4).max(520).optional() }).strict(),
    z.object({ mode: z.literal('fixed'), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  ]),
  targets: z.array(z.object({
    code: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(120).optional(),
    kind: z.enum(['equity', 'index']).optional(),
  }).strict()).min(1).max(30),
  comparisonTargetKeys: z.array(z.string().trim().min(1)).length(2).optional(),
}).strict()

const volatilityCaptureFields = {
  userId: z.string().trim().min(1),
  sessionType: z.enum(['open', 'pre_close', 'manual']).optional(),
  holdingsCaptureId: z.string().trim().min(1).optional(),
  tradesCaptureId: z.string().trim().min(1).optional(),
  ordinaryOrdersCaptureId: z.string().trim().min(1).optional(),
  conditionalOrdersCaptureId: z.string().trim().min(1).optional(),
  zeroNewTradesConfirmed: z.boolean().optional(),
  zeroOrdinaryOrdersConfirmed: z.boolean().optional(),
  zeroConditionalOrdersConfirmed: z.boolean().optional(),
}

const volatilityReconcileSchema = z.object(volatilityCaptureFields).strict()
const volatilitySingleConfirmationSchema = z.object({
  confirmed: z.literal(true),
  confirmedBy: z.string().trim().min(1),
  confirmedAt: z.string().datetime(),
  checkHash: z.string().regex(/^[a-f0-9]{64}$/),
  acknowledgedDraftOnly: z.literal(true),
}).strict()
const volatilityRunSchema = z.object({
  ...volatilityCaptureFields,
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
  confirmation: volatilitySingleConfirmationSchema.optional(),
}).strict()
const volatilityResultSchema = z.object({
  userId: z.string().trim().min(1),
  operationId: z.string().trim().min(1).optional(),
  reviewId: z.string().trim().min(1).optional(),
  includeHtml: z.boolean().optional(),
}).strict().refine((value) => Number(Boolean(value.operationId)) + Number(Boolean(value.reviewId)) === 1, {
  message: 'Exactly one of operationId or reviewId is required',
  path: ['operationId'],
})
const volatilityReanchorDecisionSchema = z.object({
  userId: z.string().trim().min(1),
  reviewId: z.string().trim().min(1),
  versionId: z.string().trim().min(1),
  candidateHash: z.string().trim().min(1),
  decision: z.enum(['confirm', 'reject']),
  confirmedBy: z.string().trim().min(1),
  acknowledgedNoBrokerExecution: z.literal(true),
  reason: z.string().trim().max(500).optional(),
}).strict()

const workflowUserSchema = z.object({ userId: z.string().trim().min(1) }).strict()
const workflowAssignmentConfirmationSchema = z.object({
  userId: z.string().trim().min(1),
  positionId: z.string().trim().min(1),
  strategyFamily: z.enum(['rotation_volatility', 'industry_etf_rotation', 'a_share_industry_leader_c4_shadow', 'dividend_low_vol', 'portfolio', 'unclassified']),
  confirmation: deletionConfirmationSchema.optional(),
}).strict()
const workflowRotationRunSchema = z.object({
  userId: z.string().trim().min(1),
  positionIds: z.array(z.string().trim().min(1)).max(100).optional(),
  idempotencyKey: z.string().trim().min(8).max(180).optional(),
  forceRecalculate: z.boolean().default(false),
  materialChange: z.enum(['none', 'watch', 'material', 'insufficient']).default('none'),
}).strict()
const tradeLedgerIdSchema = z.object({
  userId: z.string().trim().min(1),
  id: z.string().trim().min(1),
}).strict()
const tradeLedgerPendingSchema = z.object({
  userId: z.string().trim().min(1),
  limit: z.number().int().min(1).max(500).default(100),
}).strict()
const tradeLedgerReconciliationSchema = z.object({
  ...volatilityCaptureFields,
  idempotencyKey: z.string().trim().min(8).max(180).optional(),
  ingestionBatchId: z.string().trim().min(1).optional(),
  asOf: z.string().datetime().optional(),
  confirmation: z.object({
    confirmed: z.literal(true),
    confirmedBy: z.string().trim().min(1),
    confirmedAt: z.string().datetime(),
  }).strict().optional(),
}).strict()
const executionMatchDecisionSchema = z.object({
  userId: z.string().trim().min(1),
  linkId: z.string().trim().min(1),
  decision: z.enum(['confirmed', 'rejected']),
  idempotencyKey: z.string().trim().min(8).max(180),
  reason: z.string().trim().max(500).optional(),
  confirmation: deletionConfirmationSchema.optional(),
}).strict()
const workflowDividendPlanSchema = z.object({
  userId: z.string().trim().min(1),
  symbols: z.array(z.string().trim().min(1)).max(100).optional(),
  limit: z.number().int().min(1).max(100).default(10),
}).strict()
const workflowDividendRefreshSchema = z.object({
  userId: z.string().trim().min(1),
  symbols: z.array(z.string().trim().min(1)).max(500).optional(),
  limit: z.number().int().min(10).max(6000).default(120),
  universe: z.enum(['provided_symbols', 'all_a']).default('provided_symbols'),
  idempotencyKey: z.string().trim().min(8).max(180),
  confirmation: deletionConfirmationSchema.optional(),
}).strict()
const workflowPortfolioPreflightSchema = z.object({
  userId: z.string().trim().min(1),
  portfolioChangedSinceLastCapture: z.boolean(),
}).strict()
const workflowPortfolioStartSchema = z.object({
  userId: z.string().trim().min(1),
  sessionType: z.enum(['open', 'pre_close', 'manual']).default('manual'),
  portfolioChangedSinceLastCapture: z.boolean(),
  idempotencyKey: z.string().trim().min(8).max(160),
  confirmation: deletionConfirmationSchema.optional(),
}).strict()
const workflowPortfolioResultSchema = z.object({
  userId: z.string().trim().min(1),
  operationId: z.string().trim().min(1),
}).strict()
const workflowScenarioComparisonSchema = z.object({
  userId: z.string().trim().min(1),
  sourceType: z.enum(['advice', 'grid_plan']),
  sourceId: z.string().trim().min(1),
  replayMode: z.enum(['saved_advice_replay', 'point_in_time_simulation']).default('saved_advice_replay'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  initialCapital: z.number().positive().optional(),
  commissionRate: z.number().min(0).max(0.02).default(0.0003),
  slippageRate: z.number().min(0).max(0.02).default(0.0005),
}).strict()

const researchEmptySchema = z.object({}).strict()
const researchStartSchema = z.object({
  profile: z.literal(DIVIDEND_LOW_VOL_V2_PROFILE).default(DIVIDEND_LOW_VOL_V2_PROFILE),
}).strict()
const researchJobSchema = z.object({
  jobId: z.string().trim().regex(/^dlv2-[a-z0-9-]{20,80}$/),
}).strict()
const researchArtifactSchema = researchJobSchema.extend({
  artifactId: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
}).strict()

const compactRotationPoints = (points: unknown, tail: number) => (
  Array.isArray(points) ? points.slice(-tail) : []
)

const summarizeTimeline = (timeline: any, detail: 'summary' | 'series', tail: number, targetKeys: string[] = []) => {
  const requested = new Set(targetKeys)
  const items = (timeline.items || []).filter((item: any) => requested.size === 0 || requested.has(item.targetKey) || requested.has(item.symbol))
  return {
    schemaVersion: timeline.schemaVersion,
    generatedAt: timeline.generatedAt,
    universe: timeline.universe,
    market: timeline.market,
    benchmark: timeline.benchmark,
    formulaVersion: timeline.formulaVersion,
    frequency: timeline.frequency,
    visibleRange: timeline.visibleRange,
    availableDateCount: timeline.availableDateCount,
    eligibleCount: timeline.eligibleCount,
    readyCount: timeline.readyCount,
    limitedCount: timeline.limitedCount,
    refreshRecommended: timeline.refreshRecommended,
    refreshReasons: timeline.refreshReasons,
    associations: timeline.associations,
    notTradingAdvice: timeline.notTradingAdvice,
    items: items.map((item: any) => ({
      ...item,
      points: detail === 'series' ? compactRotationPoints(item.points, tail) : undefined,
      latest: Array.isArray(item.points) ? item.points.at(-1) || null : null,
    })),
  }
}

const getAuditUserId = (parameters?: Record<string, unknown>) => {
  const userId = parameters?.userId
  return typeof userId === 'string' && userId.trim().length > 0 ? userId : undefined
}

const normalizeContextUserId = (context?: McpCallContext) => (
  typeof context?.userId === 'string' && context.userId.trim().length > 0 ? context.userId : undefined
)

const resolveUserContext = (
  tool: McpToolDefinition,
  parameters: Record<string, unknown> | undefined,
  context?: McpCallContext
) => {
  const parameterUserId = getAuditUserId(parameters)
  const contextUserId = normalizeContextUserId(context)

  if (parameterUserId && contextUserId && parameterUserId !== contextUserId) {
    return {
      ok: false as const,
      error: {
        code: 'USER_CONTEXT_MISMATCH',
        message: `Tool parameter userId '${parameterUserId}' does not match call context userId '${contextUserId}'`,
        details: { parameterUserId, contextUserId },
      },
      parameterUserId,
      contextUserId,
    }
  }

  const resolvedUserId = contextUserId || parameterUserId

  if (tool.permissions.userContext === 'required' && !resolvedUserId) {
    return {
      ok: false as const,
      error: {
        code: 'USER_CONTEXT_REQUIRED',
        message: `Tool '${tool.name}' requires a user context`,
      },
      parameterUserId,
      contextUserId,
    }
  }

  return {
    ok: true as const,
    parameters: tool.permissions.userContext === 'none'
      ? (parameters || {})
      : resolvedUserId && !parameterUserId
        ? { ...(parameters || {}), userId: resolvedUserId }
        : (parameters || {}),
    userId: resolvedUserId,
    userContextSource: contextUserId
      ? context?.userContextSource
      : parameterUserId
        ? 'explicit_parameter' as const
        : undefined,
    parameterUserId,
    contextUserId,
  }
}

const buildCallAudit = (
  parameters: Record<string, unknown> | undefined,
  tool?: McpToolDefinition,
  context?: McpCallContext,
  resolvedUser?: {
    userId?: string
    userContextSource?: McpCallEnvelope['audit']['userContextSource']
    parameterUserId?: string
    contextUserId?: string
  }
) => ({
  calledAt: new Date().toISOString(),
  requestId: context?.requestId,
  transport: context?.transport,
  userId: resolvedUser?.userId || normalizeContextUserId(context) || getAuditUserId(parameters),
  userContextSource: resolvedUser?.userContextSource || (normalizeContextUserId(context) ? context?.userContextSource : getAuditUserId(parameters) ? 'explicit_parameter' as const : undefined),
  parameterUserId: resolvedUser?.parameterUserId || getAuditUserId(parameters),
  contextUserId: resolvedUser?.contextUserId || normalizeContextUserId(context),
  writes: tool?.permissions.writes,
  requiresHumanConfirmation: tool?.permissions.requiresHumanConfirmation,
})

const buildCallEnvelope = (
  requestedName: string,
  parameters: Record<string, unknown> | undefined,
  tool: McpToolDefinition | undefined,
  context: McpCallContext | undefined,
  status: McpCallEnvelope['status'],
  payload: {
    result?: unknown
    error?: McpCallEnvelope['error']
    resolvedUser?: Parameters<typeof buildCallAudit>[3]
  }
): McpCallEnvelope => ({
  schemaVersion: 'fams.mcp.call.v1',
  success: status !== 'failed',
  status,
  tool: {
    requestedName,
    name: tool?.name,
    domain: tool?.domain,
    version: tool?.version,
  },
  audit: buildCallAudit(parameters, tool, context, payload.resolvedUser),
  result: payload.result,
  error: payload.error,
})

const isConfirmationBlock = (result: unknown) => (
  typeof result === 'object' &&
  result !== null &&
  (result as { blocked?: unknown; code?: unknown }).blocked === true &&
  (result as { code?: unknown }).code === 'HUMAN_CONFIRMATION_REQUIRED'
)

export const mcpTools: Record<string, McpToolDefinition> = {
  'dividend_low_vol_research.get_spec': {
    name: 'dividend_low_vol_research.get_spec',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '首先调用。读取已验收的红利低波 v2 冻结规范、H0-H3 全部结果、数据语义、机械门槛、blocked 项和绝不下单的执行边界。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: successEnvelopeSchema,
    permissions: researchReadPermission,
    safety: readSafety,
    parameterSchema: researchEmptySchema,
    handler: async () => dividendLowVolV2ResearchService.getSpec(),
  },

  'dividend_low_vol_research.start_backtest': {
    name: 'dividend_low_vol_research.start_backtest',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '启动 frozen_stage4_v1 的真实离线回测。只在服务端生成的隔离审计目录写产物；不写数据库、不调用券商、不创建订单。返回 jobId 后轮询 get_run。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { profile: { type: 'string', enum: [DIVIDEND_LOW_VOL_V2_PROFILE], default: DIVIDEND_LOW_VOL_V2_PROFILE } },
    },
    outputSchema: successEnvelopeSchema,
    permissions: researchRunPermission,
    safety: asyncOperationSafety,
    parameterSchema: researchStartSchema,
    handler: async (params: z.infer<typeof researchStartSchema>) => dividendLowVolV2ResearchService.startBacktest(params.profile),
  },

  'dividend_low_vol_research.list_runs': {
    name: 'dividend_low_vol_research.list_runs',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '列出隔离研究作业及 queued/running/completed/failed 状态，不会启动新作业。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: successEnvelopeSchema,
    permissions: researchReadPermission,
    safety: readSafety,
    parameterSchema: researchEmptySchema,
    handler: async () => dividendLowVolV2ResearchService.listRuns(),
  },

  'dividend_low_vol_research.get_run': {
    name: 'dividend_low_vol_research.get_run',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '按服务端 jobId 读取单个离线研究作业状态和失败码，不接受路径或任意命令。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { jobId: { type: 'string', pattern: '^dlv2-[a-z0-9-]{20,80}$' } }, required: ['jobId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: researchReadPermission,
    safety: readSafety,
    parameterSchema: researchJobSchema,
    handler: async (params: z.infer<typeof researchJobSchema>) => dividendLowVolV2ResearchService.getRun(params.jobId),
  },

  'dividend_low_vol_research.get_artifact': {
    name: 'dividend_low_vol_research.get_artifact',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '读取 completed 作业中枚举的 JSON/CSV/Markdown/HTML 产物；artifactId 不是文件路径，目录穿越和绝对路径会被拒绝。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        jobId: { type: 'string', pattern: '^dlv2-[a-z0-9-]{20,80}$' },
        artifactId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
      },
      required: ['jobId', 'artifactId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: researchReadPermission,
    safety: readSafety,
    parameterSchema: researchArtifactSchema,
    handler: async (params: z.infer<typeof researchArtifactSchema>) => dividendLowVolV2ResearchService.getArtifact(params.jobId, params.artifactId),
  },

  'dividend_low_vol_research.verify_artifacts': {
    name: 'dividend_low_vol_research.verify_artifacts',
    domain: 'dividend_low_vol_research',
    version: 'v1',
    description: '按 run-local manifest 重新计算 completed 作业所有枚举产物的 SHA-256 与大小，不修改产物。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { jobId: { type: 'string', pattern: '^dlv2-[a-z0-9-]{20,80}$' } }, required: ['jobId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: researchReadPermission,
    safety: readSafety,
    parameterSchema: researchJobSchema,
    handler: async (params: z.infer<typeof researchJobSchema>) => dividendLowVolV2ResearchService.verifyArtifacts(params.jobId),
  },

  get_real_time_price: {
    name: 'get_real_time_price',
    domain: 'market_data',
    version: 'v1',
    aliases: ['market_data.get_real_time_price'],
    description: '获取资产的实时价格，支持多数据源和交叉验证',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: '资产代码，如 AAPL、600519、513770' },
        source: { type: 'string', enum: ['yahoo', 'eastmoney', 'sina', 'auto'], description: '数据源' },
      },
      required: ['symbol'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['market_data:read']),
    safety: readSafety,
    handler: async (params: { symbol: string; source?: 'yahoo' | 'eastmoney' | 'sina' | 'auto' }) => (
      priceService.getRealTimePrice(params.symbol, params.source)
    ),
  },

  get_positions: {
    name: 'get_positions',
    domain: 'position',
    version: 'v1',
    aliases: ['position.list'],
    description: '获取用户仓位列表',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        status: { type: 'string', enum: ['open', 'closed', 'pending'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['position:read']),
    safety: readSafety,
    handler: async (params: { userId: string; status?: 'open' | 'closed' | 'pending'; tags?: string[] }) => (
      positionService.getPositions(params.userId, { status: params.status, tags: params.tags })
    ),
  },

  'investment_workflow.get_readiness': {
    name: 'investment_workflow.get_readiness',
    domain: 'investment_workflow',
    version: 'v1',
    description: '进入任何投资工作流前调用。返回基本信息确认、仓位策略、回测复盘三段进度，三类资产的数据健康、阻断原因和下一步。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { userId: { type: 'string' } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    parameterSchema: workflowUserSchema,
    handler: async (params: { userId: string }) => investmentWorkflowService.getReadiness(params.userId),
  },

  'investment_workflow.list_strategy_assignments': {
    name: 'investment_workflow.list_strategy_assignments',
    domain: 'investment_workflow',
    version: 'v1',
    description: '读取当前持仓在行业轮动与波动仓、红利低波、投资组合三类策略中的建议归属和确认状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { userId: { type: 'string' } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    parameterSchema: workflowUserSchema,
    handler: async (params: { userId: string }) => investmentWorkflowService.listAssignments(params.userId),
  },

  'investment_workflow.suggest_strategy_assignments': {
    name: 'investment_workflow.suggest_strategy_assignments',
    domain: 'investment_workflow',
    version: 'v1',
    description: '根据账户来源和资产标记生成三类策略归属建议。只保存 suggested 状态，不能替代用户确认，也不会运行策略或创建订单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { userId: { type: 'string' } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['investment_workflow:write']),
    safety: directWriteSafety,
    parameterSchema: workflowUserSchema,
    handler: async (params: { userId: string }) => investmentWorkflowService.suggestAssignments(params.userId),
  },

  'investment_workflow.confirm_strategy_assignment': {
    name: 'investment_workflow.confirm_strategy_assignment',
    domain: 'investment_workflow',
    version: 'v1',
    description: '用户核对后确认单个持仓的策略归属。缺少明确人工确认时只返回阻断，不改写归属。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        positionId: { type: 'string' },
        strategyFamily: { type: 'string', enum: ['high_volatility_grid', 'industry_etf_rotation', 'rotation_volatility', 'dividend_low_vol', 'portfolio', 'unclassified'] },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'positionId', 'strategyFamily'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: confirmedWritePermission(['investment_workflow:confirm']),
    safety: confirmedWriteSafety,
    parameterSchema: workflowAssignmentConfirmationSchema,
    handler: async (params: z.infer<typeof workflowAssignmentConfirmationSchema>) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return buildWorkflowConfirmationBlock(
          'investment_workflow.confirm_strategy_assignment',
          '策略归属会改变后续使用的研究工作流，必须先由用户明确确认。',
        )
      }
      return investmentWorkflowService.confirmAssignment({
        userId: params.userId,
        positionId: params.positionId,
        strategyFamily: params.strategyFamily,
        confirmedBy: params.confirmation!.confirmedBy!,
      })
    },
  },

  'investment_workflow.run_rotation_volatility_strategy': {
    name: 'investment_workflow.run_rotation_volatility_strategy',
    domain: 'investment_workflow',
    version: 'v1',
    description: '对已确认属于同花顺行业轮动或波动仓的持仓运行 RRG、MACD、均线、成交量和网格研究。只输出人工计划草案。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        positionIds: { type: 'array', items: { type: 'string' }, maxItems: 100 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 180 },
        forceRecalculate: { type: 'boolean', default: false },
        materialChange: { type: 'string', enum: ['none', 'watch', 'material', 'insufficient'], default: 'none' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['investment_workflow:run']),
    safety: directWriteSafety,
    parameterSchema: workflowRotationRunSchema,
    handler: async (params: z.infer<typeof workflowRotationRunSchema>) => {
      const snapshot = await investmentWorkflowService.createResearchSnapshot({
        userId: params.userId,
        strategyFamily: 'rotation_volatility',
        accountSource: 'tonghuashun',
        positionIds: params.positionIds,
      })
      return rotationVolatilityStrategyService.run({
        userId: params.userId,
        snapshot,
        positionIds: params.positionIds,
        idempotencyKey: params.idempotencyKey,
        forceRecalculate: params.forceRecalculate,
        materialChange: params.materialChange,
      })
    },
  },

  'investment_workflow.get_dividend_low_vol_plan': {
    name: 'investment_workflow.get_dividend_low_vol_plan',
    domain: 'investment_workflow',
    version: 'v1',
    description: '读取最近一次真实红利低波候选池并计算买卖观察区间、证据质量和失效条件；不会刷新全市场数据或创建交易。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        symbols: { type: 'array', items: { type: 'string' }, maxItems: 100 },
        limit: { type: 'number', minimum: 1, maximum: 100, default: 10 },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read', 'dividend_low_vol:read']),
    safety: readSafety,
    parameterSchema: workflowDividendPlanSchema,
    handler: async (params: z.infer<typeof workflowDividendPlanSchema>) => {
      const pool = await dividendLowVolStrategyService.getLatestCandidatePool(params.userId, {
        limit: Math.max(params.limit, params.symbols?.length || 0),
        symbols: params.symbols,
        scope: 'all_latest_by_symbol',
      })
      const candidates = pool.candidates.slice(0, params.limit)
      return {
        schemaVersion: 'fams.investment-workflow.dividend-low-vol-plan.v1',
        generatedAt: new Date().toISOString(),
        candidatePool: { ...pool, candidates },
        tradingZones: dividendLowVolTradingZoneService.buildTradingZonesFromFactSets(candidates, { limit: params.limit }),
        permissionState: {
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          canCreateOrder: false,
          orderCreateAllowed: false,
          prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        },
      }
    },
  },

  'investment_workflow.refresh_dividend_low_vol_research': {
    name: 'investment_workflow.refresh_dividend_low_vol_research',
    domain: 'investment_workflow',
    version: 'v1',
    description: '经用户确认后提交红利低波候选刷新任务。返回 Operation 供轮询；不会生成或提交真实订单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        symbols: { type: 'array', items: { type: 'string' }, maxItems: 500 },
        limit: { type: 'number', minimum: 10, maximum: 6000, default: 120 },
        universe: { type: 'string', enum: ['provided_symbols', 'all_a'], default: 'provided_symbols' },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 180 },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'idempotencyKey'],
    },
    outputSchema: operationOutputSchema,
    permissions: confirmedWritePermission(['investment_workflow:run', 'operation:write']),
    safety: confirmedWriteSafety,
    parameterSchema: workflowDividendRefreshSchema,
    handler: async (params: z.infer<typeof workflowDividendRefreshSchema>) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return buildWorkflowConfirmationBlock(
          'investment_workflow.refresh_dividend_low_vol_research',
          '全市场或指定标的刷新会创建长任务并访问外部数据源，必须先由用户明确确认。',
        )
      }
      return operationService.startDividendLowVolDailyScanOperation({
        userId: params.userId,
        symbols: params.symbols,
        limit: params.limit,
        universe: params.universe,
        executionMode: 'queued',
        createdBy: 'mcp_investment_workflow',
        idempotencyKey: params.idempotencyKey,
      })
    },
  },

  'investment_workflow.get_portfolio_state': {
    name: 'investment_workflow.get_portfolio_state',
    domain: 'investment_workflow',
    version: 'v1',
    description: '读取支付宝投资组合持仓、当前年度配置策略、目标偏差、证据时间和数据健康状态。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' } }, required: ['userId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read', 'portfolio:read']),
    safety: readSafety,
    parameterSchema: workflowUserSchema,
    handler: async (params: { userId: string }) => portfolioWorkflowFacade.getCurrentState(params.userId, 'alipay'),
  },

  'investment_workflow.preflight_portfolio_review': {
    name: 'investment_workflow.preflight_portfolio_review',
    domain: 'investment_workflow',
    version: 'v1',
    description: '启动支付宝投资组合复盘前必须调用。检查截图、台账、行情、年度配置策略和模型是否足以支持人工计划。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' }, portfolioChangedSinceLastCapture: { type: 'boolean' } },
      required: ['userId', 'portfolioChangedSinceLastCapture'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read', 'portfolio:read']),
    safety: readSafety,
    parameterSchema: workflowPortfolioPreflightSchema,
    handler: async (params: z.infer<typeof workflowPortfolioPreflightSchema>) => portfolioWorkflowFacade.preflightReview(params.userId, params.portfolioChangedSinceLastCapture),
  },

  'investment_workflow.start_portfolio_review': {
    name: 'investment_workflow.start_portfolio_review',
    domain: 'investment_workflow',
    version: 'v1',
    description: '预检通过且用户确认后启动支付宝固定复盘，生成研究结果和人工计划草案。只创建 Operation，不创建订单。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'], default: 'manual' },
        portfolioChangedSinceLastCapture: { type: 'boolean' },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 160 },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'portfolioChangedSinceLastCapture', 'idempotencyKey'],
    },
    outputSchema: operationOutputSchema,
    permissions: confirmedWritePermission(['investment_workflow:run', 'operation:write']),
    safety: confirmedWriteSafety,
    parameterSchema: workflowPortfolioStartSchema,
    handler: async (params: z.infer<typeof workflowPortfolioStartSchema>) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return buildWorkflowConfirmationBlock(
          'investment_workflow.start_portfolio_review',
          '支付宝固定复盘会创建持久化研究任务，必须先由用户明确确认。',
        )
      }
      return portfolioWorkflowFacade.startReview({
        userId: params.userId,
        sessionType: params.sessionType,
        portfolioChangedSinceLastCapture: params.portfolioChangedSinceLastCapture,
        idempotencyKey: params.idempotencyKey,
      })
    },
  },

  'investment_workflow.get_portfolio_review': {
    name: 'investment_workflow.get_portfolio_review',
    domain: 'investment_workflow',
    version: 'v1',
    description: '按 Operation ID 查询支付宝复盘进度、结果、人工计划、证据与数据质量，不会重新运行任务。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' }, operationId: { type: 'string' } },
      required: ['userId', 'operationId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read', 'portfolio:read', 'operation:read']),
    safety: readSafety,
    parameterSchema: workflowPortfolioResultSchema,
    handler: async (params: z.infer<typeof workflowPortfolioResultSchema>) => portfolioWorkflowFacade.getReview(params.userId, params.operationId),
  },

  'investment_workflow.compare_saved_advice_scenarios': {
    name: 'investment_workflow.compare_saved_advice_scenarios',
    domain: 'investment_workflow',
    version: 'v1',
    description: '在回测复盘阶段比较按已保存建议、不执行建议和实际交易三条曲线。point_in_time_simulation 未实现时必须诚实返回 insufficient。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        sourceType: { type: 'string', enum: ['advice', 'grid_plan'] },
        sourceId: { type: 'string' },
        replayMode: { type: 'string', enum: ['saved_advice_replay', 'point_in_time_simulation'], default: 'saved_advice_replay' },
        startDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        endDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        initialCapital: { type: 'number', exclusiveMinimum: 0 },
        commissionRate: { type: 'number', minimum: 0, maximum: 0.02, default: 0.0003 },
        slippageRate: { type: 'number', minimum: 0, maximum: 0.02, default: 0.0005 },
      },
      required: ['userId', 'sourceType', 'sourceId', 'startDate', 'endDate'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read', 'backtest:run']),
    safety: readSafety,
    parameterSchema: workflowScenarioComparisonSchema,
    handler: async (params: z.infer<typeof workflowScenarioComparisonSchema>) => scenarioComparisonService.compare(params),
  },

  'backtest.grid_replay.list_sources': {
    name: 'backtest.grid_replay.list_sources',
    domain: 'backtest',
    version: 'v2',
    description: '列出有持仓或保存网格计划的资产、可用真实日线范围和回放阻断项；只读且不会创建交易。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['backtest:read']),
    safety: readSafety,
    parameterSchema: workflowUserSchema,
    handler: async (params: z.infer<typeof workflowUserSchema>) => gridReplayService.listSources(params.userId),
  },

  'backtest.grid_replay.run': {
    name: 'backtest.grid_replay.run',
    domain: 'backtest',
    version: 'v3',
    aliases: ['backtest.run_trade_plan_quality_replay'],
    description: '按计划触发模拟、不执行建议、已确认归因真实成交三种口径回放网格建议。未人工确认归因的成交只报告、不计入实际执行收益。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        userId: { type: 'string' }, assetId: { type: 'string' },
        startDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        endDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        initialCapital: { type: 'number', exclusiveMinimum: 0 }, initialCash: { type: 'number', minimum: 0 },
        commissionRate: { type: 'number', minimum: 0, maximum: 0.02 }, minimumCommission: { type: 'number', minimum: 0, maximum: 100 },
        stampDutyRate: { type: 'number', minimum: 0, maximum: 0.02 }, transferFeeRate: { type: 'number', minimum: 0, maximum: 0.02 },
        slippageRate: { type: 'number', minimum: 0, maximum: 0.02 },
        dataResolution: { type: 'string', enum: ['minute_preferred_daily_conservative', 'daily_conservative'] },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 180 },
      },
      required: ['userId', 'assetId', 'startDate', 'endDate'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['backtest:run', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: gridReplayOperationSchema,
    handler: async (params: z.infer<typeof gridReplayOperationSchema>) => gridReplayService.startReplayOperation(params),
  },

  'backtest.grid_replay.get_result': {
    name: 'backtest.grid_replay.get_result',
    domain: 'backtest',
    version: 'v3',
    description: '按 operationId 获取已运行的网格回放、质量指标、证据状态和可复核输入哈希；不会重新运行。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' }, operationId: { type: 'string', format: 'uuid' } },
      required: ['userId', 'operationId'],
    },
    outputSchema: operationOutputSchema,
    permissions: readPermission(['backtest:read', 'operation:read']),
    safety: readSafety,
    parameterSchema: gridReplayResultQuerySchema,
    handler: async (params: z.infer<typeof gridReplayResultQuerySchema>) => gridReplayService.getReplayOperation(params.userId, params.operationId),
  },

  get_investment_suggestions: {
    name: 'get_investment_suggestions',
    domain: 'advice',
    version: 'v1',
    aliases: ['advice.get_suggestions'],
    description: '获取每日或每周投资建议',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        period: { type: 'string', enum: ['daily', 'weekly'] },
      },
      required: ['userId', 'period'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['advice:read']),
    safety: readSafety,
    handler: async (params: { userId: string; period: 'daily' | 'weekly' }) => (
      analysisService.getSuggestions(params.userId, params.period)
    ),
  },

  // FSI-1: asset strategy catalog, three-layer assignment, C4 forward shadow ledger.
  // Every one of these tools is read-only with respect to the outside world. The one
  // tool that writes, run_c4_forward_shadow_review, writes ONLY append-only shadow
  // audit rows: it never touches an account, an order or a trade.
  list_asset_strategies: {
    name: 'list_asset_strategies',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.list_asset_strategies'],
    description: '列出资产策略目录，含生命周期、研究基线、准入状态与研究证据（只读）',
    inputSchema: {
      type: 'object',
      properties: {
        lifecycle: { type: 'string', enum: ['live', 'forward_shadow', 'research', 'planned', 'blocked'] },
        accountScope: { type: 'string', enum: ['tonghuashun', 'alipay', 'any'] },
      },
      required: [],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.asset-strategy-catalog.v1' },
        strategies: { type: 'array' },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'strategies', 'permissionState'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { lifecycle?: string; accountScope?: string }) => {
      const strategies = listAssetStrategies()
        .filter((entry) => !params?.lifecycle || entry.lifecycle === params.lifecycle)
        .filter((entry) => !params?.accountScope || entry.accountScope === params.accountScope || entry.accountScope === 'any')
      return {
        schemaVersion: 'fams.asset-strategy-catalog.v1',
        strategies,
        permissionState: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false },
      }
    },
  },

  preview_effective_strategy: {
    name: 'preview_effective_strategy',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.preview_effective_strategy'],
    description: '预览某账户/策略篮子/投资标的最终生效策略与继承来源（instrument > basket > account，只读）',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        accountKey: { type: 'string' },
        basketId: { type: 'string' },
        symbol: { type: 'string' },
        positionId: { type: 'string', description: '可选：已知持仓 id 时按精确持仓解析旧策略，避免同代码多持仓歧义' },
      },
      required: ['userId', 'symbol'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.asset-strategy-effective.v1' },
        symbol: { type: 'string' },
        accountKey: { type: 'string' },
        basketId: { type: 'string' },
        positionId: { type: ['string', 'null'] },
        effectiveStrategyId: { type: ['string', 'null'] },
        blockingReasons: { type: 'array', items: { type: 'string' } },
        researchEvidence: { type: ['object', 'null'] },
        runnable: { type: 'boolean' },
        lifecycle: { type: ['string', 'null'] },
        readiness: { type: ['string', 'null'] },
        resolutionSource: { type: 'string', enum: ['asset_strategy_assignment', 'position_strategy_assignment', 'none'] },
        inheritedFrom: { type: 'string', enum: ['instrument', 'basket', 'account', 'legacy_position', 'none'] },
        consideredLayers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              scope: { type: 'string', enum: ['account', 'basket', 'instrument', 'legacy_position'] },
              strategyId: { type: 'string' },
              source: { type: 'string' },
            },
            required: ['scope', 'strategyId', 'source'],
          },
        },
        conflict: {
          type: ['object', 'null'],
          properties: {
            reason: { const: 'explicit_conflict' },
            layerStrategyId: { type: 'string' },
            legacyStrategyId: { type: 'string' },
            legacyStatus: { type: 'string' },
            resolution: { type: 'string' },
          },
          required: ['reason', 'layerStrategyId', 'legacyStrategyId', 'legacyStatus', 'resolution'],
        },
        ambiguity: {
          type: ['object', 'null'],
          properties: {
            reason: { const: 'ambiguous_legacy_assignment' },
            positionIds: { type: 'array', items: { type: 'string' } },
            legacyStrategyIds: { type: 'array', items: { type: 'string' } },
            resolution: { type: 'string' },
          },
          required: ['reason', 'positionIds', 'legacyStrategyIds', 'resolution'],
        },
      },
      required: ['schemaVersion', 'symbol', 'effectiveStrategyId', 'inheritedFrom', 'resolutionSource', 'blockingReasons', 'consideredLayers', 'conflict', 'ambiguity'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    // The MCP answer is produced by the SAME resolver the REST endpoint and the C4 runner
    // use, so the two surfaces cannot drift apart field by field.
    handler: async (params: { userId: string; accountKey?: string; basketId?: string; symbol: string; positionId?: string }) => ({
      schemaVersion: 'fams.asset-strategy-effective.v1',
      ...(await resolveEffectiveStrategy({
        userId: params.userId,
        accountKey: params.accountKey || '',
        basketId: params.basketId || '',
        symbol: params.symbol,
        positionId: params.positionId,
      })),
    }),
  },

  get_duplicate_exposure_warnings: {
    name: 'get_duplicate_exposure_warnings',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_duplicate_exposure_warnings'],
    description: '列出同一投资标的出现在多个账户/篮子/标的配置中的重复暴露提醒；只提示，不删除、不迁移、不合并',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' } },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        duplicateExposureWarning: { type: 'array' },
        autoResolutionApplied: { const: false },
      },
      required: ['duplicateExposureWarning', 'autoResolutionApplied'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string }) => ({ ...(await assetStrategyAssignmentService.duplicateWarnings(params.userId)), permissionState }),
    // Duplicate exposure is computed from real open positions plus BOTH configuration tables
    // by the same implementation the REST endpoint and the resolver use.
  },

  run_c4_forward_shadow_review: {
    name: 'run_c4_forward_shadow_review',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.run_c4_forward_shadow_review'],
    description: '运行一次 C4 前瞻影子评估。冻结日 2026-10-16 之前的数据只作历史参考，绝不补写为前瞻观察。重复调用幂等。只追加影子审计记录，不操作账户、订单或交易。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string', minLength: 1 },
        accountKey: { type: 'string', minLength: 1, description: '真实账户键，来自 /asset-strategy-accounts，不接受硬编码' },
        basketId: { type: 'string', description: '可选的篮子；为空表示整个账户' },
        tradingDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '已收盘的真实交易日，必须严格晚于冻结日 2026-10-16' },
        runKey: { type: 'string', minLength: 1, description: '调用方生成的幂等键；重试必须复用同一个值' },
      },
      required: ['userId', 'accountKey', 'tradingDate', 'runKey'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-shadow-run.v1' },
        status: { type: 'string', enum: ['running', 'completed', 'partial', 'blocked', 'rejected'] },
        runId: { type: ['string', 'null'] },
        observationWritten: { type: 'boolean', description: '本次调用是否写入了影子观察；真实完成的运行可以为 true' },
        alreadyRecorded: { type: 'boolean' },
        inProgress: { type: 'boolean' },
        tradingDate: { type: 'string' },
        decisionDate: { type: 'string' },
        intendedExecutionDate: { type: ['string', 'null'] },
        sessionFinality: { type: 'string', enum: ['complete', 'incomplete'] },
        signalAsOf: { type: 'string' },
        accountKey: { type: 'string' },
        basketId: { type: ['string', 'null'] },
        scope: {
          type: 'object',
          properties: {
            expectedSymbols: { type: 'array', items: { type: 'string' } },
            consideredSymbols: { type: 'array', items: { type: 'string' } },
            blockedSymbols: { type: 'array', items: { type: 'object' } },
            symbolsOutsideFrozenUniverse: { type: 'array', items: { type: 'string' } },
          },
          required: ['expectedSymbols'],
        },
        portfolioDecision: { type: ['object', 'null'] },
        coverage: { type: ['object', 'null'] },
        blockedReasons: { type: 'array', items: { type: 'string' } },
        permissionState: {
          type: 'object',
          properties: {
            liveStrategyActivated: { const: false },
            formalTradingUnlocked: { const: false },
            autoTradeUnlocked: { const: false },
            canCreateOrder: { const: false },
            orderCreateAllowed: { const: false },
            createsOrder: { const: false },
            createsTrade: { const: false },
            tradeWorkflowCalled: { const: false },
          },
          required: ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'createsOrder', 'createsTrade', 'tradeWorkflowCalled'],
        },
      },
      required: ['schemaVersion', 'status', 'runId', 'observationWritten', 'tradingDate', 'decisionDate', 'sessionFinality', 'blockedReasons', 'permissionState'],
      additionalProperties: true,
    },
    // Writes append-only shadow audit rows only: never an account, an order or a trade,
    // never an overwrite, and a repeated call is a no-op.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    permissions: { userContext: 'required', scopes: ['investment_workflow:read'], writes: true, requiresHumanConfirmation: false },
    // Writes append-only shadow audit rows. It performs no external account, order or
    // trade action, and a repeated call is a no-op.
    safety: { execution: 'write_requires_confirmation', returnsOperationId: false, returnsArtifactRefs: true, returnsNextActions: false },
    handler: async (params: { userId: string; accountKey: string; basketId?: string; tradingDate: string; runKey: string }) => (
      c4ForwardShadowRunService.run({
        userId: params.userId,
        accountKey: params.accountKey,
        basketId: params.basketId ?? '',
        tradingDate: params.tradingDate,
        runKey: params.runKey,
      })
    ),
  },

  get_c4_forward_shadow_status: {
    name: 'get_c4_forward_shadow_status',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_forward_shadow_status'],
    description: '查询 C4 前瞻影子运行状态；尚未出现冻结日后完整交易日时返回 pending_first_post_freeze_trading_day（只读）',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' } },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        strategyId: { type: 'string' },
        researchFreezeDate: { type: 'string' },
        firstForwardObservationDate: { type: ['string', 'null'] },
        observationCount: { type: 'integer' },
        pendingFirstPostFreezeTradingDay: { type: 'boolean' },
        message: { type: 'string' },
        permissionState: { type: 'object' },
      },
      required: ['strategyId', 'researchFreezeDate', 'observationCount', 'pendingFirstPostFreezeTradingDay', 'message', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string }) => c4ForwardShadowRunService.status(params.userId),
  },

  // --- FSI-5A: operational readiness, forward performance, formal-provider preflight.
  //     All three are read-only aggregations over the SAME services the REST endpoints use,
  //     so the two surfaces cannot disagree. None of them can place an order.
  get_c4_operational_readiness: {
    name: 'get_c4_operational_readiness',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_operational_readiness'],
    description: '读取 C4 三维运营就绪（开发就绪 / 生产可运行 / 前瞻证据充足）与逐维度阻断原因。只读，不抓取、不写入、不下单。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        accountKey: { type: 'string' },
        basketId: { type: 'string' },
        tradeDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
      required: ['userId', 'accountKey'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-operational-readiness.v1' },
        tradeDate: { type: 'string' },
        evaluatedAt: { type: 'string' },
        developmentReady: { type: 'object' },
        productionRunReady: { type: 'object' },
        forwardEvidenceSufficient: { type: 'object' },
        blockingReasonsByDimension: { type: 'object' },
        previousSession: { type: 'object' },
        forwardCounts: { type: 'object' },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'developmentReady', 'productionRunReady', 'forwardEvidenceSufficient', 'blockingReasonsByDimension', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string; accountKey: string; basketId?: string; tradeDate?: string }) => (
      operationalReadinessService.readiness({ ...params, basketId: params.basketId ?? '' })
    ),
  },

  get_c4_forward_performance: {
    name: 'get_c4_forward_performance',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_forward_performance'],
    description: '读取四组合的前瞻绩效与历史冷启动绩效（分栏，互不混合）。样本不足时不给出年化或收益结论。只读。',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, accountKey: { type: 'string' }, basketId: { type: 'string' } },
      required: ['userId', 'accountKey'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-performance.v1' },
        researchFreezeDate: { type: 'string' },
        provenanceSplit: { type: 'object' },
        forward: { type: 'object' },
        historicalBootstrap: { type: 'object' },
        blockers: { type: 'array' },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'provenanceSplit', 'forward', 'historicalBootstrap', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string; accountKey: string; basketId?: string }) => (
      forwardPerformanceService.report({ ...params, basketId: params.basketId ?? '' })
    ),
  },

  get_c4_formal_provider_preflight: {
    name: 'get_c4_formal_provider_preflight',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_formal_provider_preflight'],
    description: '预检正式可交易性来源：凭据存在性、封闭 provider 集合、listing/suspend/limit 三类证据覆盖。无凭据时零网络请求并返回 external_credentials_missing，绝不输出 token、绝不降级为启发式。',
    inputSchema: {
      type: 'object',
      properties: {
        tradeDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },

      },
      required: ['tradeDate'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-formal-provider-preflight.v1' },
        tradeDate: { type: 'string' },
        credentialPresent: { type: 'boolean' },
        credentialStatus: { type: 'string', enum: ['available', 'external_credentials_missing'] },
        networkRequestsIssued: { const: 0, description: '本预检永不发起 provider 请求，恒为 0' },
        storedEvidenceUsable: { type: 'boolean' },
        refreshCapable: { type: 'boolean' },
        symbolsWithCompleteEvidence: { type: 'number' },
        symbolsMissingEvidence: { type: 'number' },
        closedProviderSet: { type: 'array', items: { type: 'string' } },
        configuredProviders: { type: 'array' },
        requiredEvidenceCategories: { type: 'array' },
        usableForFsi2: { type: 'boolean' },
        blockingReasons: { type: 'array', items: { type: 'string' } },
        coverage: { type: 'object' },
        observed: { type: 'object' },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'credentialPresent', 'credentialStatus', 'networkRequestsIssued', 'usableForFsi2', 'blockingReasons'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    // Read-only inspection: this tool NEVER performs a provider request.
    handler: async (params: { tradeDate: string }) => (
      formalProviderPreflightService.preflight({ tradeDate: params.tradeDate })
    ),
  },

  get_c4_forward_shadow_history: {
    name: 'get_c4_forward_shadow_history',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_forward_shadow_history'],
    description: '查询 C4 前瞻影子观察历史，并与 r15 基线信号对比（只读）',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        strategyId: { type: 'string' },
        researchFreezeDate: { type: 'string' },
        observations: { type: 'array' },
        actualPnlAvailable: { const: false },
        permissionState: { type: 'object' },
      },
      required: ['strategyId', 'researchFreezeDate', 'observations', 'actualPnlAvailable', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string; limit?: number }) => c4ForwardShadowRunService.history(params.userId, params.limit ?? 50),
  },

  get_c4_research_readiness: {
    name: 'get_c4_research_readiness',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_research_readiness'],
    description: '查询 C4 策略的研究证据、历史指标、稳健性限制与前瞻准入状态（只读）',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-research-readiness.v1' },
        strategyId: { type: 'string' },
        lifecycle: { type: 'string' },
        forwardValidation: { type: 'string' },
        liveEligible: { const: false },
        autoTradeEligible: { const: false },
        manualOrderEligible: { const: false },
        historicalMetrics: { type: ['object', 'null'] },
        robustness: { type: ['object', 'null'] },
        limitations: { type: 'array', items: { type: 'string' } },
      },
      required: ['schemaVersion', 'strategyId', 'lifecycle', 'liveEligible', 'limitations'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async () => c4ForwardShadowRunService.readiness(),
  },

  advance_c4_forward_virtual_ledger: {
    name: 'advance_c4_forward_virtual_ledger',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.advance_c4_forward_virtual_ledger'],
    description: '用已完成的 C4 前瞻决策推进只读虚拟成交/NAV账本；仅写影子表，不创建真实订单或交易',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        accountKey: { type: 'string' },
        basketId: { type: 'string' },
        executionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        advanceKey: { type: 'string' },
      },
      required: ['userId', 'accountKey', 'executionDate', 'advanceKey'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-virtual-ledger.v1' },
        status: { type: 'string', enum: ['advanced', 'partial', 'already_recorded', 'blocked', 'rejected'] },
        executionDate: { type: 'string' },
        decisionDate: { type: ['string', 'null'] },
        sourceRunId: { type: ['string', 'null'] },
        advancedPortfolioCount: { type: 'integer' },
        portfolioCount: { const: 4 },
        blockedReasons: { type: 'array', items: { type: 'string' } },
        portfolios: { type: 'array', items: { type: 'object' } },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'status', 'executionDate', 'advancedPortfolioCount', 'portfolioCount', 'blockedReasons', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    permissions: { userContext: 'required', scopes: ['investment_workflow:read'], writes: true, requiresHumanConfirmation: false },
    safety: { execution: 'write_requires_confirmation', returnsOperationId: false, returnsArtifactRefs: true, returnsNextActions: false },
    handler: async (params: { userId: string; accountKey: string; basketId?: string; executionDate: string; advanceKey: string }) => (
      c4ForwardVirtualLedgerService.advance({ ...params, basketId: params.basketId ?? '' })
    ),
  },

  get_c4_forward_virtual_status: {
    name: 'get_c4_forward_virtual_status',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_forward_virtual_status'],
    description: '查询 C4 与 r15 基线在 5bp/20bp 情景下的虚拟持仓、NAV、费用和回撤（只读）',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, accountKey: { type: 'string' }, basketId: { type: 'string' } },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-virtual-status.v1' },
        migrationReady: { type: 'boolean' },
        portfolios: { type: 'array', items: { type: 'object' } },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'migrationReady', 'portfolios', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string; accountKey?: string; basketId?: string }) => (
      c4ForwardVirtualLedgerService.status(params.userId, params.accountKey, params.basketId)
    ),
  },

  // FSI-3, the daily cycle. Both tools delegate to the SAME C4ForwardDailyCycleService and
  // the same schema the REST routes and the scheduler use, so no surface can invent its own
  // stage names or its own idea of what "complete" means.
  get_c4_forward_daily_cycle_readiness: {
    name: 'get_c4_forward_daily_cycle_readiness',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.get_c4_forward_daily_cycle_readiness'],
    description: '读取 C4 日终前瞻闭环的就绪状态（只读，零网络零写入）：当日是否已收盘、是否为已知休市日、qfq/raw/基准四轴覆盖缺口、是否允许手动触发。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string', minLength: 1 },
        accountKey: { type: 'string' },
        basketId: { type: 'string' },
        tradeDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '默认为 Asia/Shanghai 当日' },
      },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-daily-cycle-readiness.v1' },
        strategyId: { type: 'string', description: '服务端派生的规范策略身份，调用方不可指定' },
        todayInShanghai: { type: 'string' },
        tradeDate: { type: 'string' },
        timezone: { const: 'Asia/Shanghai' },
        sessionFinality: { type: 'string', enum: ['complete', 'incomplete'] },
        isWeekend: { type: 'boolean' },
        knownLocalClosure: { type: 'boolean' },
        benchmarkPresentOnTradeDate: { type: 'boolean' },
        stage: { type: 'string', enum: [...C4_DAILY_CYCLE_STAGES] },
        triggerAllowed: { type: 'boolean' },
        triggerBlockedReason: { type: ['string', 'null'] },
        migrationReady: { type: 'boolean' },
        missingTables: { type: 'array', items: { type: 'string' } },
        blockedReasons: { type: 'array', items: { type: 'string' } },
        coverage: { type: 'object' },
        permissionState: { type: 'object' },
      },
      required: ['schemaVersion', 'strategyId', 'tradeDate', 'sessionFinality', 'stage', 'triggerAllowed', 'triggerBlockedReason', 'blockedReasons', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    handler: async (params: { userId: string; accountKey?: string; basketId?: string; tradeDate?: string }) => (
      // Readiness is scoped read-only: it answers "would a trigger be legal, and why not",
      // which does not depend on whose scope asked. Nothing here is fetched or written.
      c4ForwardDailyCycleService.readiness({ tradeDate: params.tradeDate })
    ),
  },

  run_c4_forward_daily_cycle: {
    name: 'run_c4_forward_daily_cycle',
    domain: 'investment_workflow',
    version: 'v1',
    aliases: ['investment_workflow.run_c4_forward_daily_cycle'],
    // The wording that matters: this is a write AUDIT, and it explicitly does not place
    // orders. It creates canonical market facts, Operation audit rows and ForwardShadow*
    // shadow rows, and nothing else.
    description: '经用户确认后运行一次 C4 日终前瞻闭环：收盘校验 → 有界基准/session 探测 → 冻结100只+沪深300的增量刷新 → 四轴覆盖审计 → 先推进 FSI-2 虚拟账本（上一交易日资格凭据）→ 再生成当日 FSI-1 决策 revision。只写入行情事实、Operation 审计与影子账本记录，绝不创建订单、交易流水、持仓或调用交易工作流。幂等键由服务端按 tradeDate+userId+accountKey+basketId+strategyId 派生。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string', minLength: 1 },
        accountKey: { type: 'string', minLength: 1, description: '真实账户键，来自 /asset-strategy-accounts' },
        basketId: { type: 'string' },
        tradeDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '默认为 Asia/Shanghai 当日' },
        refreshTradeability: { type: 'boolean', default: false, description: '是否向正式 provider 请求可交易性；关闭时绝不推断' },
        concurrency: { type: 'number', minimum: 1, maximum: 8, default: 4 },
        lookbackDays: { type: 'number', minimum: 2, maximum: 600, default: 30 },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'accountKey', 'confirmation'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        schemaVersion: { const: 'fams.c4-forward-daily-cycle.v1' },
        stage: { type: 'string', enum: [...C4_DAILY_CYCLE_STAGES] },
        tradeDate: { type: 'string' },
        strategyId: { type: 'string' },
        cycleIdempotencyKey: { type: 'string', description: '服务端派生的规范幂等键' },
        sessionFinality: { type: 'string', enum: ['complete', 'incomplete'] },
        runRef: { type: ['string', 'null'] },
        operationId: { type: ['string', 'null'] },
        resumed: { type: 'boolean' },
        alreadyRecorded: { type: 'boolean', description: '该日期已按同一身份完成，返回的是原样存储结果，未降级' },
        providerFetchCount: { type: 'number' },
        sessionProbe: { type: ['object', 'null'] },
        coverage: { type: ['object', 'null'] },
        refresh: { type: 'object' },
        previousTradingDate: { type: ['string', 'null'] },
        fsi1Status: { type: ['string', 'null'], description: '与 fsi2Status 分开报告，互不代理' },
        fsi2Status: { type: ['string', 'null'] },
        fsi1: { type: ['object', 'null'] },
        fsi2: { type: ['object', 'null'] },
        blockedReasons: { type: 'array', items: { type: 'string' } },
        nextActions: { type: 'array', items: { type: 'string' } },
        permissionState: {
          type: 'object',
          properties: {
            liveStrategyActivated: { const: false },
            formalTradingUnlocked: { const: false },
            autoTradeUnlocked: { const: false },
            canCreateOrder: { const: false },
            orderCreateAllowed: { const: false },
            createsOrder: { const: false },
            createsTrade: { const: false },
            tradeWorkflowCalled: { const: false },
          },
          required: ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'createsOrder', 'createsTrade', 'tradeWorkflowCalled'],
        },
      },
      required: ['schemaVersion', 'stage', 'tradeDate', 'strategyId', 'cycleIdempotencyKey', 'sessionFinality', 'runRef', 'operationId', 'idempotencyKey', 'createdBy', 'resumed', 'alreadyRecorded', 'providerFetchCount', 'coverage', 'sessionProbe', 'refresh', 'previousTradingDate', 'fsi1Status', 'fsi2Status', 'fsi1', 'fsi2', 'blockedReasons', 'nextActions', 'permissionState'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    // A write audit with real provider traffic and durable shadow rows. It is gated on
    // explicit human confirmation like every other workflow write, and it still cannot
    // create an order.
    permissions: confirmedWritePermission(['investment_workflow:run', 'operation:write']),
    safety: confirmedWriteSafety,
    handler: async (params: {
      userId: string; accountKey: string; basketId?: string; tradeDate?: string
      refreshTradeability?: boolean; concurrency?: number; lookbackDays?: number
      confirmation?: HumanConfirmation
    }) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return buildWorkflowConfirmationBlock(
          'run_c4_forward_daily_cycle',
          '日终闭环会访问外部行情 provider 并写入行情事实与影子账本记录，必须先由用户明确确认。该工具不会创建订单。',
        )
      }
      return c4ForwardDailyCycleService.run({
        userId: params.userId,
        accountKey: params.accountKey,
        basketId: params.basketId ?? '',
        tradeDate: params.tradeDate,
        refreshTradeability: params.refreshTradeability ?? false,
        concurrency: params.concurrency ?? 4,
        lookbackDays: params.lookbackDays ?? 30,
      }, {
        // The audit record of WHO ran the day is this adapter's statement, never a tool
        // argument. The tool schema is `additionalProperties: false` and the service input is
        // `.strict()`, so an MCP caller cannot supply a `createdBy` at all.
        createdBy: 'agent',
      })
    },
  },

  get_portfolio_analysis: {
    name: 'get_portfolio_analysis',
    domain: 'portfolio',
    version: 'v1',
    aliases: ['portfolio.get_analysis'],
    description: '获取投资组合分析',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        portfolioId: { type: 'string' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['portfolio:read']),
    safety: readSafety,
    handler: async (params: { userId: string; portfolioId?: string }) => (
      portfolioService.getAnalysis(params.userId, params.portfolioId)
    ),
  },

  run_backtest: {
    name: 'run_backtest',
    domain: 'backtest',
    version: 'v1',
    aliases: ['backtest.run_strategy'],
    description: '执行策略回测',
    inputSchema: {
      type: 'object',
      properties: {
        strategyId: { type: 'string' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
        initialCapital: { type: 'number' },
      },
      required: ['strategyId', 'startDate', 'endDate', 'initialCapital'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['backtest:run']),
    safety: asyncOperationSafety,
    handler: async (params: {
      strategyId: string
      startDate: string
      endDate: string
      initialCapital: number
    }) => backtestService.runBacktest(params),
  },

  get_daily_snapshot: {
    name: 'get_daily_snapshot',
    domain: 'portfolio',
    version: 'v1',
    aliases: ['portfolio.get_daily_snapshot'],
    description: '获取每日仓位快照',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        date: { type: 'string' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['portfolio:read']),
    safety: readSafety,
    handler: async (params: { userId: string; date?: string }) => (
      analysisService.getDailySnapshot(params.userId, params.date)
    ),
  },

  create_transaction: {
    name: 'create_transaction',
    domain: 'transaction',
    version: 'v1',
    aliases: ['transaction.create_manual_record'],
    description: '创建交易记录。该工具影响交易流水，必须由上游确认节点显式授权。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        assetId: { type: 'string' },
        type: { type: 'string', enum: ['buy', 'sell'] },
        quantity: { type: 'number' },
        price: { type: 'number' },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'assetId', 'type', 'quantity', 'price'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: tradeWritePermission(['transaction:write']),
    safety: confirmedWriteSafety,
    handler: async (params: TradeWriteParams) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return buildTradeConfirmationBlock('create_transaction', params)
      }

      const { confirmation: _confirmation, ...transactionParams } = params
      return transactionService.createTransaction(transactionParams)
    },
  },

  get_alerts: {
    name: 'get_alerts',
    domain: 'alert',
    version: 'v1',
    aliases: ['alert.list'],
    description: '获取用户告警列表',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        status: { type: 'string', enum: ['active', 'acknowledged', 'resolved'] },
        severity: { type: 'string', enum: ['info', 'warning', 'danger'] },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['alert:read']),
    safety: readSafety,
    handler: async (params: { userId: string; status?: 'active' | 'acknowledged' | 'resolved'; severity?: 'info' | 'warning' | 'danger' }) => (
      alertService.getAlerts(params.userId, { status: params.status, severity: params.severity })
    ),
  },

  'operation.list': {
    name: 'operation.list',
    domain: 'operation',
    version: 'v1',
    description: '列出用户异步任务，支持按类型和状态过滤',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        type: { type: 'string' },
        status: { type: 'string', enum: ['queued', 'running', 'completed', 'succeeded', 'partial', 'failed', 'cancelling', 'cancelled'] },
        limit: { type: 'number' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['operation:read']),
    safety: readSafety,
    handler: async (params: { userId: string; type?: string; status?: string; limit?: number }) => (
      operationService.listOperations(params as any)
    ),
  },

  'operation.get': {
    name: 'operation.get',
    domain: 'operation',
    version: 'v1',
    description: '按 operation_id 获取任务详情',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        operation_id: { type: 'string' },
      },
      required: ['operation_id'],
    },
    outputSchema: operationOutputSchema,
    permissions: readPermission(['operation:read']),
    safety: readSafety,
    handler: async (params: { userId: string; operation_id: string }) => operationService.getOperation(params.operation_id, params.userId),
  },

  'operation.get_artifact': {
    name: 'operation.get_artifact',
    domain: 'operation',
    version: 'v1',
    description: '按 artifact ref 获取结构化产物详情',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
      },
      required: ['ref'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['operation:read', 'artifact:read']),
    safety: readSafety,
    handler: async (params: { ref: string }) => operationService.getArtifact(params.ref),
  },

  'market_data.refresh_prices': {
    name: 'market_data.refresh_prices',
    domain: 'market_data',
    version: 'v1',
    description: '启动价格刷新异步任务，返回 operation_id、artifact_refs 和 next_actions',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        assetIds: { type: 'array', items: { type: 'string' } },
        symbols: { type: 'array', items: { type: 'string' } },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['market_data:write', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: { userId: string; assetIds?: string[]; symbols?: string[] }) => (
      operationService.startRefreshPricesOperation(params)
    ),
  },

  'alert.check': {
    name: 'alert.check',
    domain: 'alert',
    version: 'v1',
    description: '启动风险告警检查异步任务',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        refreshPrices: { type: 'boolean' },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['alert:write', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: { userId: string; refreshPrices?: boolean }) => (
      operationService.startCheckAlertsOperation(params)
    ),
  },

  'advice.generate_daily': {
    name: 'advice.generate_daily',
    domain: 'advice',
    version: 'v1',
    description: '启动每日投资建议异步任务',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        query: { type: 'string' },
        scope: { type: 'string', enum: ['all', 'asset', 'sector'] },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['advice:write', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: { userId: string; query?: string; scope?: 'all' | 'asset' | 'sector' }) => (
      operationService.startGenerateDailyAdviceOperation(params)
    ),
  },

  'relative_rotation.analyze_volatility_sleeves': {
    name: 'relative_rotation.analyze_volatility_sleeves',
    domain: 'relative_rotation',
    version: 'v1',
    description: '运行当前持仓的相对轮动与每日波动仓分析，生成仅供人工确认的交易草稿',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        refresh: { type: 'boolean' },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['analysis:write', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: { userId: string; refresh?: boolean }) => (
      operationService.startVolatilitySleeveDailyAnalysisOperation({
        ...params,
        executionMode: 'inline',
        createdBy: 'agent',
      })
    ),
  },

  'relative_rotation.get_industry_crowding': {
    name: 'relative_rotation.get_industry_crowding',
    domain: 'relative_rotation',
    version: 'v1',
    description: '读取行业拥挤度、20日归一化资金流评分和板块覆盖状态。默认只返回摘要；需要轨迹时必须指定板块代码。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        year: { type: 'number', minimum: 2010 },
        frequency: { type: 'string', enum: ['weekly', 'daily'], default: 'weekly' },
        detail: { type: 'string', enum: ['summary', 'series'], default: 'summary' },
        boardCodes: { type: 'array', items: { type: 'string', pattern: '^BK\\d{4,}$' }, maxItems: 20 },
        tail: { type: 'number', minimum: 1, maximum: 120, default: 12 },
      },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read']),
    safety: readSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1),
      year: z.number().int().min(2010).max(2100).optional(),
      frequency: rotationFrequencySchema,
      detail: rotationDetailSchema,
      boardCodes: z.array(z.string().trim().regex(/^BK\d{4,}$/i)).max(20).default([]),
      tail: tailSchema,
    }).strict().superRefine((value, context) => {
      if (value.detail === 'series' && value.boardCodes.length === 0) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['boardCodes'], message: 'series detail requires at least one board code' })
      }
    }),
    handler: async (params: any) => {
      const report: any = await industryCrowdingService.getReport(params.userId, {
        year: params.year,
        frequency: params.frequency,
        boardCodes: params.boardCodes.length > 0 ? params.boardCodes : undefined,
      })
      const boards = params.detail === 'series'
        ? (report.boards || []).map((board: any) => ({
            ...board,
            points: compactRotationPoints(board.points, params.tail),
          }))
        : (report.boards || []).map((board: any) => ({
            code: board.code,
            name: board.name,
            dataStatus: board.dataStatus,
            priceStatus: board.priceStatus,
            flowStatus: board.flowStatus,
            lastPriceDate: board.lastPriceDate,
            lastFlowDate: board.lastFlowDate,
            lastError: board.lastError,
            latest: board.latest,
          }))
      return {
        schemaVersion: report.schemaVersion,
        generatedAt: report.generatedAt,
        year: report.year,
        frequency: report.frequency,
        asOfDate: report.asOfDate,
        boardCount: report.boardCount,
        readyCount: report.readyCount,
        partialCount: report.partialCount,
        unavailableCount: report.unavailableCount,
        coverageByDate: params.detail === 'series' ? (report.coverageByDate || []).slice(-params.tail) : report.coverageByDate?.at(-1) || null,
        summaries: report.summaries,
        benchmark: report.benchmark,
        methodology: report.methodology,
        marketFlow: {
          pointCount: report.marketFlow?.points?.length || 0,
          latest: report.marketFlow?.points?.at(-1) || null,
        },
        warnings: report.warnings,
        notTradingAdvice: report.notTradingAdvice,
        boards,
      }
    },
  },

  'relative_rotation.get_market_flow': {
    name: 'relative_rotation.get_market_flow',
    domain: 'relative_rotation',
    version: 'v1',
    description: '读取沪深两市整体主力资金流及归一化强度；该数据独立于行业板块相加结果。',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, year: { type: 'number', minimum: 2010 }, tail: { type: 'number', minimum: 1, maximum: 120, default: 60 } },
      required: ['userId'],
      additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read']),
    safety: readSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1),
      year: z.number().int().min(2010).max(2100).optional(),
      tail: z.number().int().min(1).max(120).default(60),
    }).strict(),
    handler: async (params: any) => {
      const report: any = await industryCrowdingService.getReport(params.userId, { year: params.year, frequency: 'weekly' })
      return {
        schemaVersion: 'fams.relative_rotation.market_flow.v1',
        generatedAt: report.generatedAt,
        asOfDate: report.asOfDate,
        pointCount: report.marketFlow?.points?.length || 0,
        points: compactRotationPoints(report.marketFlow?.points, params.tail),
        methodology: report.methodology?.provider,
        warnings: report.warnings,
        notTradingAdvice: true,
      }
    },
  },

  'relative_rotation.refresh_industry_crowding': {
    name: 'relative_rotation.refresh_industry_crowding',
    domain: 'relative_rotation',
    version: 'v1',
    description: '启动行业价格与主力资金流补齐任务。需要重试残留缓存或源失败的板块时设置 force=true。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' }, year: { type: 'number', minimum: 2010 },
        boardCodes: { type: 'array', items: { type: 'string', pattern: '^BK\\d{4,}$' }, maxItems: 128 },
        force: { type: 'boolean', default: false }, idempotencyKey: { type: 'string' },
      },
      required: ['userId'], additionalProperties: false,
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['relative_rotation:write', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1),
      year: z.number().int().min(2010).max(2100).optional(),
      boardCodes: z.array(z.string().trim().regex(/^BK\d{4,}$/i)).max(128).default([]),
      force: z.boolean().default(false),
      idempotencyKey: z.string().trim().min(1).max(180).optional(),
    }).strict(),
    handler: async (params: any) => operationService.startIndustryCrowdingBackfillOperation({
      ...params,
      executionMode: 'inline',
      createdBy: 'agent',
    }),
  },

  'relative_rotation.get_holdings_timeline': {
    name: 'relative_rotation.get_holdings_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '读取当前持仓相对沪深300的轮动轨迹与数据覆盖状态；默认返回摘要，series 仅返回指定证券。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' }, frequency: { type: 'string', enum: ['weekly', 'daily'], default: 'weekly' },
        years: { type: 'number', minimum: 1, maximum: 8, default: 8 }, detail: { type: 'string', enum: ['summary', 'series'], default: 'summary' },
        symbols: { type: 'array', items: { type: 'string' }, maxItems: 30 }, tail: { type: 'number', minimum: 1, maximum: 120, default: 12 },
      }, required: ['userId'], additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read', 'position:read']),
    safety: readSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1), frequency: rotationFrequencySchema,
      years: z.number().int().min(1).max(8).default(8), detail: rotationDetailSchema,
      symbols: z.array(z.string().trim().min(1).max(40)).max(30).default([]), tail: tailSchema,
    }).strict().superRefine((value, context) => {
      if (value.detail === 'series' && value.symbols.length === 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['symbols'], message: 'series detail requires at least one symbol' })
    }),
    handler: async (params: any) => summarizeTimeline(
      await relativeRotationService.getHoldingsTimeline(params.userId, { frequency: params.frequency, years: params.years }),
      params.detail, params.tail, params.symbols,
    ),
  },

  'relative_rotation.refresh_holdings_timeline': {
    name: 'relative_rotation.refresh_holdings_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '启动当前持仓相对轮动的历史行情刷新任务，完成后使用 operation.get 或查询工具读取结果。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, years: { type: 'number', minimum: 1, maximum: 8, default: 8 }, idempotencyKey: { type: 'string' } }, required: ['userId'], additionalProperties: false },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['relative_rotation:write', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), years: z.number().int().min(1).max(8).default(8), idempotencyKey: z.string().trim().min(1).max(180).optional() }).strict(),
    handler: async (params: any) => operationService.startRelativeRotationHistoryRefreshOperation({ ...params, executionMode: 'inline', createdBy: 'agent' }),
  },

  'relative_rotation.list_watchlist': {
    name: 'relative_rotation.list_watchlist',
    domain: 'relative_rotation',
    version: 'v1',
    description: '列出当前用户的轮动市场自选及其历史数据就绪状态。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'], additionalProperties: false },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read']),
    safety: readSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1) }).strict(),
    handler: async (params: any) => relativeRotationUniverseService.listWatchlist(params.userId),
  },

  'relative_rotation.add_watchlist_item': {
    name: 'relative_rotation.add_watchlist_item',
    domain: 'relative_rotation',
    version: 'v1',
    description: '将一个标准市场代码加入轮动自选。该调用只保存身份与配置，不会隐式联网刷新历史；请随后调用 refresh_watchlist_timeline。',
    inputSchema: {
      type: 'object', properties: {
        userId: { type: 'string' }, market: { type: 'string', enum: ['CN', 'HK', 'US'] }, code: { type: 'string' }, years: { type: 'number', minimum: 1, maximum: 8, default: 8 },
      }, required: ['userId', 'market', 'code'], additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['relative_rotation:write']),
    safety: directWriteSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1), market: z.enum(['CN', 'HK', 'US']), code: z.string().trim().min(1).max(40), years: z.number().int().min(1).max(8).default(8),
    }).strict(),
    handler: async (params: any) => relativeRotationUniverseService.addWatchlistItem(params.userId, params.market, params.code, { refresh: false, years: params.years }),
  },

  'relative_rotation.delete_watchlist_item': {
    name: 'relative_rotation.delete_watchlist_item',
    domain: 'relative_rotation',
    version: 'v1',
    description: '删除轮动市场自选及其本地轮动记录。必须先提供人工确认；共享行情缓存不会被删除。',
    inputSchema: {
      type: 'object', properties: { userId: { type: 'string' }, itemId: { type: 'string' }, confirmation: humanConfirmationSchema },
      required: ['userId', 'itemId'], additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: confirmedWritePermission(['relative_rotation:write']),
    safety: confirmedWriteSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), itemId: z.string().trim().min(1), confirmation: deletionConfirmationSchema.optional() }).strict(),
    handler: async (params: any) => {
      if (!hasHumanConfirmation(params.confirmation)) return buildDeletionConfirmationBlock('relative_rotation.delete_watchlist_item', params.userId, { itemId: params.itemId }, '轮动自选')
      return relativeRotationUniverseService.deleteWatchlistItem(params.userId, params.itemId)
    },
  },

  'relative_rotation.get_watchlist_timeline': {
    name: 'relative_rotation.get_watchlist_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '读取市场自选与同市场持仓的相对轮动轨迹；默认摘要，series 可按 targetKey 或证券代码选择。',
    inputSchema: {
      type: 'object', properties: {
        userId: { type: 'string' }, market: { type: 'string', enum: ['CN', 'HK', 'US'], default: 'CN' }, frequency: { type: 'string', enum: ['weekly', 'daily'], default: 'weekly' },
        years: { type: 'number', minimum: 1, maximum: 8, default: 8 }, detail: { type: 'string', enum: ['summary', 'series'], default: 'summary' },
        targetKeys: { type: 'array', items: { type: 'string' }, maxItems: 30 }, tail: { type: 'number', minimum: 1, maximum: 120, default: 12 },
      }, required: ['userId'], additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read', 'position:read']),
    safety: readSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1), market: rotationMarketSchema, frequency: rotationFrequencySchema, years: z.number().int().min(1).max(8).default(8), detail: rotationDetailSchema,
      targetKeys: z.array(z.string().trim().min(1).max(80)).max(30).default([]), tail: tailSchema,
    }).strict().superRefine((value, context) => {
      if (value.detail === 'series' && value.targetKeys.length === 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['targetKeys'], message: 'series detail requires at least one target key' })
    }),
    handler: async (params: any) => summarizeTimeline(
      await relativeRotationUniverseService.getUniverseTimeline(params.userId, { market: params.market, frequency: params.frequency, years: params.years }),
      params.detail, params.tail, params.targetKeys,
    ),
  },

  'relative_rotation.refresh_watchlist_timeline': {
    name: 'relative_rotation.refresh_watchlist_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '启动市场自选轮动历史刷新任务。targetKeys 必须来自 list_watchlist 或 get_watchlist_timeline。',
    inputSchema: {
      type: 'object', properties: {
        userId: { type: 'string' }, market: { type: 'string', enum: ['CN', 'HK', 'US'], default: 'CN' }, targetKeys: { type: 'array', items: { type: 'string' }, maxItems: 30 },
        years: { type: 'number', minimum: 1, maximum: 8, default: 8 }, idempotencyKey: { type: 'string' },
      }, required: ['userId', 'targetKeys'], additionalProperties: false,
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['relative_rotation:write', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1), market: rotationMarketSchema, targetKeys: z.array(z.string().trim().min(1).max(80)).min(1).max(30),
      years: z.number().int().min(1).max(8).default(8), idempotencyKey: z.string().trim().min(1).max(180).optional(),
    }).strict(),
    handler: async (params: any) => operationService.startRelativeRotationUniverseRefreshOperation({ ...params, executionMode: 'inline', createdBy: 'agent' }),
  },

  'relative_rotation.list_research_studies': {
    name: 'relative_rotation.list_research_studies',
    domain: 'relative_rotation',
    version: 'v1',
    description: '列出用户保存的相对轮动专题研究及完整研究配置。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'], additionalProperties: false },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read']),
    safety: readSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1) }).strict(),
    handler: async (params: any) => relativeRotationResearchStudyService.listStudies(params.userId),
  },

  'relative_rotation.create_research_study': {
    name: 'relative_rotation.create_research_study',
    domain: 'relative_rotation',
    version: 'v1',
    description: '创建完整的相对轮动专题研究配置。创建不自动联网刷新；随后调用 refresh_research_timeline。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, study: { type: 'object', description: '研究名称、市场、频率、基准、区间和目标列表。' } }, required: ['userId', 'study'], additionalProperties: false },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['relative_rotation:write']),
    safety: directWriteSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), study: researchStudySchema }).strict(),
    handler: async (params: any) => relativeRotationResearchStudyService.createStudy(params.userId, params.study as ResearchStudyInput),
  },

  'relative_rotation.update_research_study': {
    name: 'relative_rotation.update_research_study',
    domain: 'relative_rotation',
    version: 'v1',
    description: '用一整份合法研究定义替换既有专题配置，不会自动刷新行情或重新计算轨迹。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, studyId: { type: 'string' }, study: { type: 'object' } }, required: ['userId', 'studyId', 'study'], additionalProperties: false },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['relative_rotation:write']),
    safety: directWriteSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), studyId: z.string().trim().min(1), study: researchStudySchema }).strict(),
    handler: async (params: any) => relativeRotationResearchStudyService.updateStudy(params.userId, params.studyId, params.study as ResearchStudyInput),
  },

  'relative_rotation.delete_research_study': {
    name: 'relative_rotation.delete_research_study',
    domain: 'relative_rotation',
    version: 'v1',
    description: '删除一个保存的专题研究。必须先提供人工确认；共享行情缓存不会被删除。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, studyId: { type: 'string' }, confirmation: humanConfirmationSchema }, required: ['userId', 'studyId'], additionalProperties: false },
    outputSchema: successEnvelopeSchema,
    permissions: confirmedWritePermission(['relative_rotation:write']),
    safety: confirmedWriteSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), studyId: z.string().trim().min(1), confirmation: deletionConfirmationSchema.optional() }).strict(),
    handler: async (params: any) => {
      if (!hasHumanConfirmation(params.confirmation)) return buildDeletionConfirmationBlock('relative_rotation.delete_research_study', params.userId, { studyId: params.studyId }, '专题研究')
      return relativeRotationResearchStudyService.deleteStudy(params.userId, params.studyId)
    },
  },

  'relative_rotation.get_research_timeline': {
    name: 'relative_rotation.get_research_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '读取已保存专题的相对轮动轨迹、关联关系、数据状态和来源提示；series 仅返回指定目标。',
    inputSchema: {
      type: 'object', properties: {
        userId: { type: 'string' }, studyId: { type: 'string' }, detail: { type: 'string', enum: ['summary', 'series'], default: 'summary' },
        targetKeys: { type: 'array', items: { type: 'string' }, maxItems: 30 }, tail: { type: 'number', minimum: 1, maximum: 120, default: 12 },
      }, required: ['userId', 'studyId'], additionalProperties: false,
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['relative_rotation:read']),
    safety: readSafety,
    parameterSchema: z.object({
      userId: z.string().trim().min(1), studyId: z.string().trim().min(1), detail: rotationDetailSchema,
      targetKeys: z.array(z.string().trim().min(1).max(80)).max(30).default([]), tail: tailSchema,
    }).strict().superRefine((value, context) => {
      if (value.detail === 'series' && value.targetKeys.length === 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['targetKeys'], message: 'series detail requires at least one target key' })
    }),
    handler: async (params: any) => summarizeTimeline(
      await relativeRotationResearchStudyService.getTimeline(params.userId, { studyId: params.studyId }),
      params.detail, params.tail, params.targetKeys,
    ),
  },

  'relative_rotation.refresh_research_timeline': {
    name: 'relative_rotation.refresh_research_timeline',
    domain: 'relative_rotation',
    version: 'v1',
    description: '启动已保存专题的标的和基准历史刷新任务，并在完成后产出最新专题轮动时间线。',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, studyId: { type: 'string' }, idempotencyKey: { type: 'string' } }, required: ['userId', 'studyId'], additionalProperties: false },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['relative_rotation:write', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: z.object({ userId: z.string().trim().min(1), studyId: z.string().trim().min(1), idempotencyKey: z.string().trim().min(1).max(180).optional() }).strict(),
    handler: async (params: any) => operationService.startRelativeRotationResearchRefreshOperation({ ...params, executionMode: 'inline', createdBy: 'agent' }),
  },

  'backtest.run_from_advice': {
    name: 'backtest.run_from_advice',
    domain: 'backtest',
    version: 'v1',
    description: '基于建议产物启动回测异步任务',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        adviceId: { type: 'string' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
        initialCapital: { type: 'number' },
        parentOperationId: { type: 'string' },
      },
      required: ['userId', 'adviceId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['backtest:run', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: {
      userId: string
      adviceId: string
      startDate?: string
      endDate?: string
      initialCapital?: number
      parentOperationId?: string
    }) => operationService.startRunBacktestOperation(params),
  },

  'market_data.get_asset_trend': {
    name: 'market_data.get_asset_trend',
    domain: 'market_data',
    version: 'v1',
    aliases: ['asset.get_trend'],
    description: '获取并保存资产最新价、最近30个完整交易日收盘价和 MA5/MA10/MA30 走势图数据',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, assetId: { type: 'string' }, symbol: { type: 'string' }, days: { type: 'number', minimum: 30, maximum: 120 } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['market_data:read', 'market_data:write']),
    safety: directWriteSafety,
    handler: async (params: { assetId?: string; symbol?: string; days?: number }) => assetTrendService.getSnapshot({ ...params, persist: true }),
  },

  'volatility_workflow.reconcile': {
    name: 'volatility_workflow.reconcile',
    domain: 'volatility_workflow',
    version: 'v1',
    description: '先对账持仓、可卖数量、资金、新成交、普通委托和条件单，输出五部分报告；只读且不创建券商订单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        holdingsCaptureId: { type: 'string' },
        tradesCaptureId: { type: 'string' },
        ordinaryOrdersCaptureId: { type: 'string' },
        conditionalOrdersCaptureId: { type: 'string' },
        zeroNewTradesConfirmed: { type: 'boolean' },
        zeroOrdinaryOrdersConfirmed: { type: 'boolean' },
        zeroConditionalOrdersConfirmed: { type: 'boolean' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['volatility_workflow:read']),
    safety: readSafety,
    parameterSchema: volatilityReconcileSchema,
    handler: async (params: any) => volatilityWorkflowService.reconcile(params),
  },

  'volatility_workflow.run': {
    name: 'volatility_workflow.run',
    domain: 'volatility_workflow',
    version: 'v1',
    description: '根据先前对账的 checkHash 接受一次整包确认，启动波动仓工作流；只生成草案，不会下单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        holdingsCaptureId: { type: 'string' },
        tradesCaptureId: { type: 'string' },
        ordinaryOrdersCaptureId: { type: 'string' },
        conditionalOrdersCaptureId: { type: 'string' },
        zeroNewTradesConfirmed: { type: 'boolean' },
        zeroOrdinaryOrdersConfirmed: { type: 'boolean' },
        zeroConditionalOrdersConfirmed: { type: 'boolean' },
        idempotencyKey: { type: 'string' },
        confirmation: {
          type: 'object', additionalProperties: false,
          properties: {
            confirmed: { type: 'boolean', const: true }, confirmedBy: { type: 'string' },
            confirmedAt: { type: 'string', format: 'date-time' }, checkHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
            acknowledgedDraftOnly: { type: 'boolean', const: true },
          },
          required: ['confirmed', 'confirmedBy', 'confirmedAt', 'checkHash', 'acknowledgedDraftOnly'],
        },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['volatility_workflow:run', 'daily_review:write', 'operation:write']),
    safety: asyncOperationSafety,
    parameterSchema: volatilityRunSchema,
    handler: async (params: any) => volatilityWorkflowService.run(params),
  },

  'volatility_workflow.get_result': {
    name: 'volatility_workflow.get_result',
    domain: 'volatility_workflow',
    version: 'v1',
    description: '按 operationId 或 reviewId 获取工作流状态、真实数据报告和自包含HTML；仅查询，不重新运行工作流。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        operationId: { type: 'string' },
        reviewId: { type: 'string' },
        includeHtml: { type: 'boolean' },
      },
      required: ['userId'],
      oneOf: [{ required: ['operationId'] }, { required: ['reviewId'] }],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['volatility_workflow:read', 'daily_review:read', 'operation:read']),
    safety: readSafety,
    parameterSchema: volatilityResultSchema,
    handler: async (params: any) => volatilityWorkflowService.getResult(params),
  },

  'volatility_workflow.decide_reanchor': {
    name: 'volatility_workflow.decide_reanchor',
    domain: 'volatility_workflow',
    version: 'v1',
    description: '逐标的确认或拒绝固定网格重锚候选；全部候选处理后激活确认版本并生成续跑复盘。只写策略状态，不创建券商订单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string' },
        reviewId: { type: 'string' },
        versionId: { type: 'string' },
        candidateHash: { type: 'string' },
        decision: { type: 'string', enum: ['confirm', 'reject'] },
        confirmedBy: { type: 'string' },
        acknowledgedNoBrokerExecution: { type: 'boolean', const: true },
        reason: { type: 'string' },
      },
      required: ['userId', 'reviewId', 'versionId', 'candidateHash', 'decision', 'confirmedBy', 'acknowledgedNoBrokerExecution'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: confirmedWritePermission(['volatility_workflow:write', 'strategy:write', 'daily_review:write']),
    safety: confirmedWriteSafety,
    parameterSchema: volatilityReanchorDecisionSchema,
    handler: async (params: any) => volatilityWorkflowService.decideReanchor(params),
  },

  'daily_review.run': {
    name: 'daily_review.run',
    domain: 'daily_review',
    version: 'v1',
    description: '启动开盘后、收盘前或手动持仓复盘；只生成研究报告和人工计划草案，不创建券商订单',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        idempotencyKey: { type: 'string' },
        holdingsCaptureId: { type: 'string' },
        tradesCaptureId: { type: 'string' },
        ordinaryOrdersCaptureId: { type: 'string' },
        conditionalOrdersCaptureId: { type: 'string' },
        zeroNewTradesConfirmed: { type: 'boolean' },
        zeroOrdinaryOrdersConfirmed: { type: 'boolean' },
        zeroConditionalOrdersConfirmed: { type: 'boolean' },
        confirmation: {
          type: 'object', additionalProperties: false,
          properties: {
            confirmed: { type: 'boolean', const: true }, confirmedBy: { type: 'string' },
            confirmedAt: { type: 'string', format: 'date-time' }, checkHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
            acknowledgedDraftOnly: { type: 'boolean', const: true },
          },
          required: ['confirmed', 'confirmedBy', 'confirmedAt', 'checkHash', 'acknowledgedDraftOnly'],
        },
      },
      required: ['userId'],
    },
    outputSchema: operationOutputSchema,
    permissions: asyncPermission(['daily_review:write', 'operation:write']),
    safety: asyncOperationSafety,
    handler: async (params: any) => volatilityWorkflowService.run(params),
  },

  'daily_review.reconcile': {
    name: 'daily_review.reconcile',
    domain: 'daily_review',
    version: 'v1',
    description: '只读对账券商持仓、可卖数量、资金、成交、普通委托和条件单；不会修改仓位或创建订单',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        holdingsCaptureId: { type: 'string' },
        tradesCaptureId: { type: 'string' },
        ordinaryOrdersCaptureId: { type: 'string' },
        conditionalOrdersCaptureId: { type: 'string' },
        zeroNewTradesConfirmed: { type: 'boolean' },
        zeroOrdinaryOrdersConfirmed: { type: 'boolean' },
        zeroConditionalOrdersConfirmed: { type: 'boolean' },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['daily_review:read']),
    safety: readSafety,
    handler: async (params: any) => volatilityWorkflowService.reconcile(params),
  },

  'daily_review.export_html': {
    name: 'daily_review.export_html',
    domain: 'daily_review',
    version: 'v1',
    description: '返回指定复盘的自包含 HTML 报告地址；页面不依赖单张图片且不会触发交易',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, reviewId: { type: 'string' } }, required: ['userId', 'reviewId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['daily_review:read']),
    safety: readSafety,
    handler: async (params: { userId: string; reviewId: string }) => {
      await dailyReviewService.getReview(params.reviewId, params.userId)
      return {
        reviewId: params.reviewId,
        contentType: 'text/html; charset=utf-8',
        href: `/api/v1/daily-reviews/${encodeURIComponent(params.reviewId)}/report.html?userId=${encodeURIComponent(params.userId)}`,
        executionBoundary: { canCreateOrder: false, autoTradeUnlocked: false },
      }
    },
  },

  'daily_review.get_latest': {
    name: 'daily_review.get_latest',
    domain: 'daily_review',
    version: 'v1',
    description: '查询最新持仓复盘，包括走势图、基本面/消息变化、关注标的及人工计划网格',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] } },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['daily_review:read']),
    safety: readSafety,
    handler: async (params: { userId: string; sessionType?: 'open' | 'pre_close' | 'manual' }) => dailyReviewService.getLatest(params.userId, params.sessionType),
  },

  'daily_review.get': {
    name: 'daily_review.get',
    domain: 'daily_review',
    version: 'v1',
    description: '按复盘 ID 查询可追溯报告和网格草案',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, reviewId: { type: 'string' } }, required: ['userId', 'reviewId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['daily_review:read']),
    safety: readSafety,
    handler: async (params: { userId: string; reviewId: string }) => dailyReviewService.getReview(params.reviewId, params.userId),
  },

  'daily_review.list': {
    name: 'daily_review.list',
    domain: 'daily_review',
    version: 'v1',
    description: '分页查询历史持仓复盘、快照计数和策略总体结论',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        status: { type: 'string' },
        cursor: { type: 'string' },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['daily_review:read']),
    safety: readSafety,
    handler: async (params: any) => dailyReviewService.listReviews(params),
  },

  'grid_strategy.list_templates': {
    name: 'grid_strategy.list_templates',
    domain: 'strategy',
    version: 'v1',
    description: '列出声明式网格策略模板',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['strategy:read']),
    safety: readSafety,
    handler: async () => ({ templates: gridStrategyService.listTemplates(), notTradingAdvice: true }),
  },

  'grid_strategy.create_draft': {
    name: 'grid_strategy.create_draft',
    domain: 'strategy',
    version: 'v1',
    description: '将自然语言已转换出的声明式参数保存为未激活策略草案',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, templateId: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, overrides: { type: 'object' } },
      required: ['userId', 'templateId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['strategy:write']),
    safety: directWriteSafety,
    handler: async (params: any) => gridStrategyService.createDraft(params),
  },

  'grid_strategy.validate_draft': {
    name: 'grid_strategy.validate_draft',
    domain: 'strategy',
    version: 'v1',
    description: '校验策略配置并检查当前持仓的历史数据覆盖',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, versionId: { type: 'string' } }, required: ['userId', 'versionId'] },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['strategy:write']),
    safety: directWriteSafety,
    handler: async (params: { userId: string; versionId: string }) => gridStrategyService.validateDraft(params.versionId, params.userId),
  },

  'grid_strategy.activate': {
    name: 'grid_strategy.activate',
    domain: 'strategy',
    version: 'v1',
    description: '人工确认后激活已经验证的策略版本；不会解锁自动交易',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, versionId: { type: 'string' }, confirmation: humanConfirmationSchema }, required: ['userId', 'versionId', 'confirmation'] },
    outputSchema: successEnvelopeSchema,
    permissions: tradeWritePermission(['strategy:activate']),
    safety: confirmedWriteSafety,
    handler: async (params: { userId: string; versionId: string; confirmation?: HumanConfirmation }) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return { blocked: true, code: 'HUMAN_CONFIRMATION_REQUIRED', message: '策略激活需要明确人工确认。', nextActions: ['验证策略后携带 confirmation.confirmed=true 重试'] }
      }
      return gridStrategyService.activate(params.versionId, {
        confirmed: params.confirmation?.confirmed,
        confirmedBy: params.confirmation?.confirmedBy,
      }, params.userId)
    },
  },

  'capture.upload_screenshot': {
    name: 'capture.upload_screenshot',
    domain: 'capture',
    version: 'v1',
    description: '将用户提供的 PNG/JPEG/WebP 截图私有保存；仅上传不会识别或改写持仓',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, accountSource: { type: 'string', enum: ['tonghuashun', 'alipay'] }, base64: { type: 'string' }, mimeType: { type: 'string' }, originalFilename: { type: 'string' }, conversationId: { type: 'string' } },
      required: ['userId', 'accountSource', 'base64'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['capture:write']),
    safety: directWriteSafety,
    handler: async (params: any) => screenshotCaptureService.uploadBase64(params),
  },

  'capture.apply_extraction': {
    name: 'capture.apply_extraction',
    domain: 'capture',
    version: 'v1',
    description: '保存 Codex 从截图得到的结构化识别结果并生成逐行差异预览，不写入台账',
    inputSchema: {
      type: 'object',
      properties: { userId: { type: 'string' }, captureId: { type: 'string' }, documentType: { type: 'string', enum: ['holding', 'trade', 'order', 'ordinary_order', 'conditional_order', 'mixed', 'fund_portfolio', 'fund_transaction'] }, rows: { type: 'array', items: { type: 'object' } }, rawText: { type: 'string' } },
      required: ['userId', 'captureId', 'documentType', 'rows'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['capture:write']),
    safety: directWriteSafety,
    handler: async (params: any) => screenshotCaptureService.applyExtraction({ ...params, visionProvider: 'codex_mcp', consentGranted: false }),
  },

  'capture.get_preview': {
    name: 'capture.get_preview',
    domain: 'capture',
    version: 'v1',
    description: '查询截图逐行识别、置信度和台账差异预览',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, captureId: { type: 'string' } }, required: ['userId', 'captureId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['capture:read']),
    safety: readSafety,
    handler: async (params: { userId: string; captureId: string }) => screenshotCaptureService.getPreview(params.captureId, params.userId),
  },

  'capture.vision_status': {
    name: 'capture.vision_status',
    domain: 'capture',
    version: 'v1',
    description: '读取截图视觉识别配置状态，不返回密钥',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' } }, required: ['userId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['capture:read']),
    safety: readSafety,
    handler: async () => getVisionCaptureStatus(),
  },

  'capture.update_row': {
    name: 'capture.update_row',
    domain: 'capture',
    version: 'v1',
    description: '在确认前修正或忽略截图识别行，并重新执行资产匹配和差异校验',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' }, captureId: { type: 'string' }, rowId: { type: 'string' }, fields: { type: 'object' },
        fieldConfidence: { type: 'object' }, confidence: { type: 'number' }, ignored: { type: 'boolean' }, correctedBy: { type: 'string' },
      },
      required: ['userId', 'captureId', 'rowId', 'correctedBy'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['capture:write']),
    safety: directWriteSafety,
    handler: async (params: any) => screenshotCaptureService.updateRow({
      captureId: params.captureId,
      rowId: params.rowId,
      userId: params.userId,
      update: {
        fields: params.fields,
        fieldConfidence: params.fieldConfidence,
        confidence: params.confidence,
        ignored: params.ignored,
        correctedBy: params.correctedBy,
      },
    }),
  },

  'trade_ledger.get_ingestion_batch': {
    name: 'trade_ledger.get_ingestion_batch',
    domain: 'trade_ledger',
    version: 'v1',
    description: '读取一次已暂存或已确认的交易事实采集批次、逐行去重状态、覆盖窗口及 position-effect 口径。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' }, id: { type: 'string' } },
      required: ['userId', 'id'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['trade_ledger:read']),
    safety: readSafety,
    parameterSchema: tradeLedgerIdSchema,
    handler: (params: z.infer<typeof tradeLedgerIdSchema>) => tradeLedgerService.getBatch(params.userId, params.id),
  },

  'trade_ledger.run_reconciliation': {
    name: 'trade_ledger.run_reconciliation',
    domain: 'trade_ledger',
    version: 'v1',
    description: '按截图与明确零记录确认运行并保存独立对账。未带人工确认的零记录声明不会被视为已覆盖。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        userId: { type: 'string' }, sessionType: { type: 'string', enum: ['open', 'pre_close', 'manual'] },
        holdingsCaptureId: { type: 'string' }, tradesCaptureId: { type: 'string' }, ordinaryOrdersCaptureId: { type: 'string' }, conditionalOrdersCaptureId: { type: 'string' },
        zeroNewTradesConfirmed: { type: 'boolean' }, zeroOrdinaryOrdersConfirmed: { type: 'boolean' }, zeroConditionalOrdersConfirmed: { type: 'boolean' },
        idempotencyKey: { type: 'string' }, ingestionBatchId: { type: 'string' }, asOf: { type: 'string', format: 'date-time' },
        confirmation: { type: 'object', properties: { confirmed: { type: 'boolean' }, confirmedBy: { type: 'string' }, confirmedAt: { type: 'string', format: 'date-time' } }, required: ['confirmed', 'confirmedBy', 'confirmedAt'] },
      },
      required: ['userId'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: asyncPermission(['trade_ledger:reconcile']),
    safety: directWriteSafety,
    parameterSchema: tradeLedgerReconciliationSchema,
    handler: (params: z.infer<typeof tradeLedgerReconciliationSchema>) => brokerReviewReconciliationService.reconcile({
      userId: params.userId,
      sessionType: params.sessionType,
      holdingsCaptureId: params.holdingsCaptureId,
      tradesCaptureId: params.tradesCaptureId,
      ordinaryOrdersCaptureId: params.ordinaryOrdersCaptureId,
      conditionalOrdersCaptureId: params.conditionalOrdersCaptureId,
      zeroNewTradesConfirmed: params.zeroNewTradesConfirmed,
      zeroOrdinaryOrdersConfirmed: params.zeroOrdinaryOrdersConfirmed,
      zeroConditionalOrdersConfirmed: params.zeroConditionalOrdersConfirmed,
      singleConfirmation: params.confirmation ? { confirmedBy: params.confirmation.confirmedBy, confirmedAt: params.confirmation.confirmedAt } : undefined,
      idempotencyKey: params.idempotencyKey,
      ingestionBatchId: params.ingestionBatchId,
      now: params.asOf ? new Date(params.asOf) : undefined,
    }),
  },

  'trade_ledger.get_reconciliation': {
    name: 'trade_ledger.get_reconciliation',
    domain: 'trade_ledger',
    version: 'v1',
    description: '读取不可变对账运行、覆盖证明、输入哈希及差异。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' }, id: { type: 'string' } }, required: ['userId', 'id'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['trade_ledger:read']),
    safety: readSafety,
    parameterSchema: tradeLedgerIdSchema,
    handler: (params: z.infer<typeof tradeLedgerIdSchema>) => tradeLedgerService.getReconciliation(params.userId, params.id),
  },

  'trade_ledger.list_pending_matches': {
    name: 'trade_ledger.list_pending_matches',
    domain: 'trade_ledger',
    version: 'v1',
    description: '列出人工计划与委托观察/成交之间尚未人工确认的 suggested、unmatched、blocked 关系。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 500 } }, required: ['userId'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['trade_ledger:read']),
    safety: readSafety,
    parameterSchema: tradeLedgerPendingSchema,
    handler: async (params: z.infer<typeof tradeLedgerPendingSchema>) => ({
      suggested: await planExecutionService.listLinks(params.userId, { status: 'suggested', limit: params.limit }),
      unmatched: await planExecutionService.listLinks(params.userId, { status: 'unmatched', limit: params.limit }),
      blocked: await planExecutionService.listLinks(params.userId, { status: 'blocked', limit: params.limit }),
      warning: '自动匹配不是执行事实；只有人工确认关系才进入实际执行回放。',
    }),
  },

  'trade_ledger.confirm_execution_match': {
    name: 'trade_ledger.confirm_execution_match',
    domain: 'trade_ledger',
    version: 'v1',
    description: '人工确认或拒绝一条计划执行候选关系；只写审计关系，不创建、修改或撤销券商订单。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { userId: { type: 'string' }, linkId: { type: 'string' }, decision: { type: 'string', enum: ['confirmed', 'rejected'] }, idempotencyKey: { type: 'string' }, reason: { type: 'string' }, confirmation: humanConfirmationSchema },
      required: ['userId', 'linkId', 'decision', 'idempotencyKey', 'confirmation'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: confirmedWritePermission(['trade_ledger:confirm']),
    safety: confirmedWriteSafety,
    parameterSchema: executionMatchDecisionSchema,
    handler: async (params: z.infer<typeof executionMatchDecisionSchema>) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return { blocked: true, code: 'HUMAN_CONFIRMATION_REQUIRED', message: '计划执行关系必须由用户明确确认或拒绝。', nextActions: ['核对标的、方向、数量、价格和时间后重试'] }
      }
      return planExecutionService.decide({
        userId: params.userId,
        linkId: params.linkId,
        decision: params.decision,
        confirmedBy: params.confirmation!.confirmedBy!,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
      })
    },
  },

  'trade_ledger.get_plan_lifecycle': {
    name: 'trade_ledger.get_plan_lifecycle',
    domain: 'trade_ledger',
    version: 'v1',
    description: '读取人工计划、草案事件、委托观察和已确认成交归因的完整生命周期。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' }, id: { type: 'string', description: 'gridPlanId' } }, required: ['userId', 'id'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['trade_ledger:read']),
    safety: readSafety,
    parameterSchema: tradeLedgerIdSchema,
    handler: (params: z.infer<typeof tradeLedgerIdSchema>) => planExecutionService.getPlanLifecycle(params.userId, params.id),
  },

  'investment_workflow.get_strategy_run': {
    name: 'investment_workflow.get_strategy_run',
    domain: 'investment_workflow',
    version: 'v1',
    description: '按 ID 读取不可变轮动波动策略运行及其计划网格和草案事件。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' }, id: { type: 'string' } }, required: ['userId', 'id'] },
    outputSchema: successEnvelopeSchema,
    permissions: readPermission(['investment_workflow:read']),
    safety: readSafety,
    parameterSchema: tradeLedgerIdSchema,
    handler: (params: z.infer<typeof tradeLedgerIdSchema>) => rotationVolatilityStrategyService.getRun(params.userId, params.id),
  },

  'capture.confirm_rows': {
    name: 'capture.confirm_rows',
    domain: 'capture',
    version: 'v1',
    description: '人工确认选定截图行后写入持仓、成交记录或外部委托观察；缺失持仓绝不自动关闭',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        captureId: { type: 'string' },
        rowIds: { type: 'array', items: { type: 'string' } },
        tradePositionEffectPolicy: { type: 'string', enum: ['apply', 'included_in_latest_snapshot'] },
        confirmation: humanConfirmationSchema,
      },
      required: ['userId', 'captureId', 'confirmation'],
    },
    outputSchema: successEnvelopeSchema,
    permissions: tradeWritePermission(['capture:confirm']),
    safety: confirmedWriteSafety,
    handler: async (params: { userId: string; captureId: string; rowIds?: string[]; tradePositionEffectPolicy?: 'apply' | 'included_in_latest_snapshot'; confirmation?: HumanConfirmation }) => {
      if (!hasHumanConfirmation(params.confirmation)) {
        return { blocked: true, code: 'HUMAN_CONFIRMATION_REQUIRED', message: '截图行写入台账需要明确人工确认。', nextActions: ['检查预览后携带 confirmation.confirmed=true 和确认人重试'] }
      }
      return screenshotCaptureService.confirm({
        captureId: params.captureId,
        userId: params.userId,
        rowIds: params.rowIds,
        confirmed: true,
        confirmedBy: params.confirmation!.confirmedBy!,
        tradePositionEffectPolicy: params.tradePositionEffectPolicy,
      })
    },
  },
}

export const serializeTool = (tool: McpToolDefinition) => ({
  name: tool.name,
  domain: tool.domain,
  version: tool.version,
  description: tool.description,
  inputSchema: tool.inputSchema,
  outputSchema: tool.outputSchema,
  permissions: tool.permissions,
  safety: tool.safety,
  // FSI-1 tools declare these explicitly; every pre-existing tool keeps the safe
  // defaults: not read-only, never destructive, and idempotent only when it writes nothing.
  annotations: tool.annotations ?? {
    readOnlyHint: !tool.permissions.writes,
    destructiveHint: false as const,
    idempotentHint: !tool.permissions.writes,
  },
  aliases: tool.aliases || [],
})

export const getToolByName = (name: string) => (
  Object.values(mcpTools).find((tool) => tool.name === name || (tool.aliases || []).includes(name))
)

export const buildDomainPackManifest = () => {
  const tools = Object.values(mcpTools).map(serializeTool)
  const domains = [...new Set(tools.map((tool) => tool.domain))].sort()

  return {
    name: 'fams',
    displayName: 'FAMS 投资管理 DomainPack',
    version: 'v2.2.0',
    schemaVersion: 'fams.domainpack.v1',
    transport: {
      http: {
        basePath: '/api/v1/mcp',
        domainPackPath: '/api/v1/mcp/domain-pack',
        toolsPath: '/api/v1/mcp/tools',
        callPath: '/api/v1/mcp/call',
        batchPath: '/api/v1/mcp/batch',
      },
      stdio: {
        status: 'implemented',
        protocol: 'official_mcp_sdk',
        command: 'node',
        args: ['backend/dist/mcp/stdio.js'],
        sourceEntrypoint: 'backend/src/mcp/stdio.ts',
        configPath: 'mcp/financial-mcp.json',
      },
      streamableHttp: {
        status: 'implemented',
        protocol: 'official_mcp_sdk',
        endpoint: 'http://127.0.0.1:4010/mcp',
        loopbackOnly: true,
        sourceEntrypoint: 'backend/src/mcp/streamableHttp.ts',
      },
    },
    profiles: {
      default: 'workflow',
      environmentVariable: 'FAMS_MCP_PROFILE',
      workflow: {
        stages: ['basic_information_confirmation', 'position_strategy', 'backtest_review'],
        accountRouting: {
          tonghuashun: ['rotation_volatility', 'dividend_low_vol'],
          alipay: ['portfolio'],
        },
        excludesBrokerOrderCreation: true,
        executionBoundary: {
          canCreateOrder: false,
          orderCreateAllowed: false,
          autoTradeUnlocked: false,
          formalTradingUnlocked: false,
        },
      },
      volatility: {
        hostVisionOnly: true,
        excludesBrokerOrderCreation: true,
        executionBoundary: {
          canCreateOrder: false,
          autoTradeUnlocked: false,
          formalTradingUnlocked: false,
        },
      },
      full: { legacyRegistryToolsAvailable: true },
    },
    resources: [
      'fams://investment-workflow/contract',
      'fams://investment-workflow/readiness',
      'fams://investment-workflow/assignments',
      'fams://investment-workflow/portfolio/current',
      'fams://research/dividend-low-vol-v2/spec',
      'fams://research/dividend-low-vol-v2/accepted-conclusion',
      'fams://volatility/strategy/active',
      'fams://volatility/portfolio/latest-reconciled',
      'fams://volatility/rules',
      'fams://volatility/reviews/{reviewId}',
    ],
    prompts: ['basic-information-confirmation', 'position-strategy', 'backtest-review', 'dividend-low-vol-research-validation', 'volatility-review'],
    envelope: {
      schemaVersion: 'fams.mcp.call.v1',
      statuses: ['completed', 'blocked', 'failed'],
      success: {
        schemaVersion: 'fams.mcp.call.v1',
        success: true,
        status: 'completed',
        tool: 'requested and resolved tool metadata',
        audit: 'calledAt, requestId, transport, userId, writes, requiresHumanConfirmation',
        result: 'tool result',
      },
      blocked: {
        schemaVersion: 'fams.mcp.call.v1',
        success: true,
        status: 'blocked',
        result: { blocked: true, code: 'HUMAN_CONFIRMATION_REQUIRED', nextActions: ['confirm action'] },
      },
      failure: {
        schemaVersion: 'fams.mcp.call.v1',
        success: false,
        status: 'failed',
        error: { code: 'string', message: 'string', details: 'optional' },
      },
      asyncOperation: {
        operation_id: 'string',
        artifact_refs: ['artifact:type:id'],
        next_actions: ['operation next action'],
      },
    },
    domains,
    tools,
  }
}

export const listMcpTools = () => ({
    schemaVersion: 'fams.mcp.tools.v1',
    tools: Object.values(mcpTools).map(serializeTool),
})

export const callMcpTool = async (
  name: string,
  parameters?: Record<string, unknown>,
  context?: McpCallContext
): Promise<McpCallEnvelope> => {
  const tool = getToolByName(name)

  if (!tool) {
    return buildCallEnvelope(name, parameters, undefined, context, 'failed', {
      error: { code: 'TOOL_NOT_FOUND', message: `Tool '${name}' not found` },
    })
  }

  const resolvedUser = resolveUserContext(tool, parameters, context)

  if (!resolvedUser.ok) {
    return buildCallEnvelope(name, parameters, tool, context, 'failed', {
      error: resolvedUser.error,
      resolvedUser: {
        parameterUserId: resolvedUser.parameterUserId,
        contextUserId: resolvedUser.contextUserId,
      },
    })
  }

  let validatedParameters = resolvedUser.parameters
  if (tool.parameterSchema) {
    const parsed = tool.parameterSchema.safeParse(resolvedUser.parameters)
    if (!parsed.success) {
      return buildCallEnvelope(name, parameters, tool, context, 'failed', {
        error: {
          code: 'INVALID_TOOL_INPUT',
          message: `Tool '${tool.name}' received invalid parameters`,
          details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message })),
        },
        resolvedUser: {
          userId: resolvedUser.userId,
          userContextSource: resolvedUser.userContextSource,
          parameterUserId: resolvedUser.parameterUserId,
          contextUserId: resolvedUser.contextUserId,
        },
      })
    }
    validatedParameters = parsed.data
  }

  try {
    const result = await tool.handler(validatedParameters)
    return buildCallEnvelope(
      name,
      parameters,
      tool,
      context,
      isConfirmationBlock(result) ? 'blocked' : 'completed',
      {
        result,
        resolvedUser: {
          userId: resolvedUser.userId,
          userContextSource: resolvedUser.userContextSource,
          parameterUserId: resolvedUser.parameterUserId,
          contextUserId: resolvedUser.contextUserId,
        },
      }
    )
  } catch (error) {
    const researchError = error instanceof DividendLowVolV2ResearchError ? error : null
    return buildCallEnvelope(name, parameters, tool, context, 'failed', {
      error: {
        code: researchError?.code || 'TOOL_EXECUTION_FAILED',
        message: researchError?.message || (error instanceof Error ? error.message : 'Unknown error'),
        details: researchError?.details || (error instanceof Error ? { name: error.name } : undefined),
      },
      resolvedUser: {
        userId: resolvedUser.userId,
        userContextSource: resolvedUser.userContextSource,
        parameterUserId: resolvedUser.parameterUserId,
        contextUserId: resolvedUser.contextUserId,
      },
    })
  }
}

export const callMcpBatch = async (
  calls: Array<{ name: string; parameters?: Record<string, unknown> }>,
  context?: McpCallContext
) => {
  const results = []

  for (const call of calls) {
    const result = await callMcpTool(call.name, call.parameters, context)
    results.push(result)
  }

  return {
    schemaVersion: 'fams.mcp.batch.v1',
    results,
  }
}
