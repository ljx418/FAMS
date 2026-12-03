import type { ActualAccountPerformance } from './actualPerformanceService'

export type PlatformStrategyKey = 'permanent_portfolio' | 'industry_etf_rotation_cn'
export type PlatformStatus = 'succeeded' | 'insufficient' | 'running' | 'queued' | 'blocked_external' | 'failed' | 'cancelled' | 'confirmation_required' | 'denied'
export type PlatformAction = 'previewFacts' | 'confirmFacts' | 'previewAssignment' | 'confirmAssignment' | 'previewPolicy' | 'activatePolicy' | 'startRun' | 'cancelRun' | 'decidePlan' | 'previewExecution' | 'confirmExecution'
export type PlatformHolding = {
  holdingId: string; version: number; assetId: string; symbol: string; market: string; currency: string
  quantity: string; sellableQuantity: string | null; frozenQuantity: string | null; costAmount: string | null; sourceRef: string; asOf: string
}
export type PlatformSnapshot = {
  schemaVersion: 'fams.account-snapshot.v1'; snapshotId: string; principalId: string; accountId: string
  accountGroup: 'alipay' | 'tonghuashun'; currency: string; asOf: string; recordedAt: string; sourceSetSha256: string
  holdings: PlatformHolding[]
  cash: { availableAmount: string | null; frozenAmount: string | null; inTransitAmount: string | null; asOf: string; sourceRef: string }
  pendingOrders: { orderId: string; holdingId: string; direction: 'buy' | 'sell'; quantity: string | null; amount: string | null; status: 'submitted' | 'partial' }[]
  confirmedInputReceiptRef: string | null
}
export type PlatformAssignment = {
  sourceSnapshotId: string
  allocations: { sliceId: string; holdingId: string; accountId: string; basketId: string; strategyKey: PlatformStrategyKey; allocatedQuantity: string; expectedHoldingVersion: number; sourceRef: string }[]
  reason: string
}
export type PlatformWeights = { cash: number; gold: number; bond: number; equity: number }
export type PlatformPolicy = {
  policyId: string; policyVersion: number; policyHash: string; accountId: string; basketId: string; strategyKey: PlatformStrategyKey
  releaseId: string; activeStageId: string | null
  constraints: { weights: PlatformWeights | null; terminalWeights: PlatformWeights | null; driftThresholdPercentagePoints: number
    maxSingleAmount: string; maxBatchAmount: string; cashCapacity: string; maxLossPercent: number
    instrumentCaps: { instrumentId: string; maxWeightPercent: number }[]; frequency: string; ruleSha256: string; registrySha256: string | null }
  activatedAt: string | null; humanReceiptRef: string | null
}
export type PlatformContext = {
  revision: number; snapshotVersion: number; policyVersion: number; sliceVersion: number
  snapshot: PlatformSnapshot | null; policy: PlatformPolicy | null; assignment: PlatformAssignment | null
}
export type PlatformAdviceLeg = {
  id: string; instrumentId: string; holdingId: string | null; allocationSliceId: string | null; direction: 'buy' | 'sell'
  quantity: string; price: string; fee: string; amount: string; sourceRef: string
}
export type PlatformRun = {
  id: string; operationId: string; status: PlatformStatus; strategyKey: PlatformStrategyKey; contextHash: string
  createdAt: string; completedAt: string | null; expiresAt: string | null
  progress: { phase: string; completedUnits: number | null; totalUnits: number | null }
  blockers: string[]; advice: { legs: PlatformAdviceLeg[]; [key: string]: unknown } | null
  decisionStatus?: 'accepted' | 'rejected' | 'modified'
  planningIdentity?: string | null
  instanceId?:string;boundPolicy?:PlatformPolicy;sourceSnapshotId?:string|null;sourceSnapshotHash?:string|null;sourceSliceHash?:string|null
}
export type PlatformExecution = {
  reservationId: string | null; legId: string | null; brokerExecutionId: string
  eventType: 'submitted' | 'fill' | 'cancel' | 'settled'; instrumentId: string; direction: 'buy' | 'sell'
  quantity: string | null; grossAmount: string | null; feeAmount: string | null; occurredAt: string; evidenceRef: string
  relatedFillId: string | null; positionEffectPolicy: 'apply' | 'record_only'; snapshotIncludesExecution: boolean
}
export type PlatformDraft = { id: string; kind: PlatformAction; payload: unknown; payloadHash: string; contextHash: string }
export type PlatformResult = {
  redaction?:{status:'source_unavailable';reason:'CURRENT_READ_SCOPE_REQUIRED';canonicalPayloadAvailable:false}
  status: PlatformStatus; principalId: string; accountId: string; context?: PlatformContext
  blockers: string[]; nextActions: { code?: string; action?: string; message?: string }[]
  requiredConfirmation: unknown; executionBoundary: Record<string, false>
  draft?: PlatformDraft; run?: PlatformRun; runs?: PlatformRun[]; runId?: string | null; operationId?: string | null
  nextCursor?: string | null; stale?: boolean; pollAfterMs?: number; currentManualPlanningEligible?: boolean
  plan?: unknown; fact?: unknown; evidenceRefs?: string[]; dataAsOf?: string | null
  currentReadiness?: PlatformResult; planningSourceIdentity?: string | null
}
export type PlatformMutation = {
  accountId: string; action: PlatformAction; payload: unknown; payloadSha256: string; idempotencyKey: string
  expectedSnapshotVersion: number | null; expectedPolicyVersion: number | null; expectedSliceVersion: number | null
  confirmation: null | { confirmed: true; confirmationSource: 'ui_click'; userEvidenceRef: null }
}

export class PlatformWorkflowError extends Error {
  constructor(public code: string, message: string, public retryable = false, public readonly status?: number,public readonly requestId?:string) { super(message); this.name = 'PlatformWorkflowError' }
}
const requestIds=new WeakMap<object,string>()
export const platformRequestIdOf=(value:object)=>requestIds.get(value)??null
export type SbOperationAuditItem={id:string;action:string;payloadHash:string|null;beforeHash:string|null;afterHash:string|null;
  recordedAt:string|null;confirmationPresent:boolean|null;confirmed:boolean|null;confirmationSource:string|null;
  confirmationSha256:string|null;contextChanged:boolean|null;requestId:null;source:null}
export type SbOperationAudit={schemaVersion:'fams.platform-operation-audit.v1';principalId:string;accountId:string;
  items:SbOperationAuditItem[];nextCursor:string|null;coverage:Record<string,unknown>;executionBoundary:Record<string,false>}
export type SbDataOperations={schemaVersion:'fams.platform-data-operations.v1';principalId:string;accountId:string;storageReady:boolean;
  writeEnabled:boolean;coverage:'platform_account_workflow';currentActions:string[];
  operations:Array<{method:string;path:string;kind:string;requiresStorage:boolean}>;
  commandRequirements:string[];legacyPolicy:{agentGeneralWrites:'excluded';existingOwnerAndUi:'unchanged';excludedWrites:string[]};
  executionBoundary:Record<string,false>}

function compareCodepoints(left: string, right: string): number {
  const a = Array.from(left, character => character.codePointAt(0)!)
  const b = Array.from(right, character => character.codePointAt(0)!)
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}

export function canonicalPlatformJson(value: unknown): string {
  const ancestors = new Set<object>()
  const invalid = (): never => { throw new PlatformWorkflowError('INVALID_JSON', '请输入有效的普通 JSON 数据') }
  const encode = (item: unknown): string => {
    if (item === null) return 'null'
    if (typeof item === 'string') return /[\uD800-\uDFFF]/u.test(item) ? invalid() : JSON.stringify(item)
    if (typeof item === 'boolean') return JSON.stringify(item)
    if (typeof item === 'number') return Number.isFinite(item) ? JSON.stringify(item) : invalid()
    if (typeof item !== 'object' || ancestors.has(item)) return invalid()
    const array = Array.isArray(item)
    if (!array && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return invalid()
    if (Object.getOwnPropertySymbols(item).length) return invalid()
    const descriptors = Object.getOwnPropertyDescriptors(item)
    const keys = Object.keys(descriptors).filter(key => !(array && key === 'length'))
    if (keys.some(key => /[\uD800-\uDFFF]/u.test(key) || !descriptors[key].enumerable || !('value' in descriptors[key]))) return invalid()
    ancestors.add(item)
    try {
      if (array) {
        if (keys.length !== item.length) return invalid()
        return `[${Array.from({ length: item.length }, (_, index) => {
          if (!descriptors[String(index)]) return invalid()
          return encode(descriptors[String(index)].value)
        }).join(',')}]`
      }
      return `{${keys.sort(compareCodepoints).map(key => `${JSON.stringify(key)}:${encode(descriptors[key].value)}`).join(',')}}`
    } finally { ancestors.delete(item) }
  }
  return encode(value)
}

export async function platformSha256(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new PlatformWorkflowError('CRYPTO_UNAVAILABLE', '当前环境不支持安全摘要，请使用受信任的本机页面')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalPlatformJson(value)))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function platformDecimal(value: unknown, nullable = true): string | null {
  if (value === null || value === undefined || value === '') {
    if (nullable) return null
    throw new PlatformWorkflowError('DECIMAL_REQUIRED', '数量或金额尚未填写')
  }
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,8})?$/.test(value.trim())) throw new PlatformWorkflowError('INVALID_DECIMAL', '数量和金额须为非负十进制，最多八位小数')
  const [integer, fraction = ''] = value.trim().split('.')
  const tail = fraction.replace(/0+$/, '')
  return integer.replace(/^0+(?=\d)/, '') + (tail ? `.${tail}` : '')
}

// JSON.parse validates grammar; this second pass rejects duplicate keys before any hash is made.
export function parsePlatformJson(source: string): unknown {
  const parsed: unknown = JSON.parse(source)
  let index = 0
  const space = () => { while (/\s/.test(source[index] || '') && index < source.length) index++ }
  const string = (): string => {
    const start = index++
    while (index < source.length) {
      const char = source[index++]
      if (char === '\\') index++
      else if (char === '"') break
    }
    return JSON.parse(source.slice(start, index)) as string
  }
  const visit = (): void => {
    space()
    if (source[index] === '{') {
      index++; space()
      const keys = new Set<string>()
      while (source[index] !== '}') {
        space(); const key = string()
        if (keys.has(key)) throw new PlatformWorkflowError('DUPLICATE_JSON_KEY', 'JSON 包含重复字段，请先修正')
        keys.add(key); space(); index++; visit(); space()
        if (source[index] !== ',') break
        index++
      }
      index++
    } else if (source[index] === '[') {
      index++; space()
      while (source[index] !== ']') { visit(); space(); if (source[index] !== ',') break; index++ }
      index++
    } else if (source[index] === '"') string()
    else { while (index < source.length && !/[\s,}\]]/.test(source[index])) index++ }
  }
  visit(); canonicalPlatformJson(parsed)
  return parsed
}

export async function preparePlatformMutation(accountId: string, action: PlatformAction, payload: unknown, context: PlatformContext, confirmed = false): Promise<PlatformMutation> {
  if (!globalThis.crypto?.randomUUID) throw new PlatformWorkflowError('CRYPTO_UNAVAILABLE', '当前环境无法生成安全请求标识')
  if (confirmed && [context.snapshotVersion, context.policyVersion, context.sliceVersion].some(value => !Number.isSafeInteger(value) || value < 0)) throw new PlatformWorkflowError('VERSION_REQUIRED', '账户版本不完整，请重新读取')
  // Retain exact payload bytes for a manual retry with the same idempotency key.
  const frozenPayload: unknown = JSON.parse(canonicalPlatformJson(payload))
  return { accountId, action, payload: frozenPayload, payloadSha256: await platformSha256(frozenPayload), idempotencyKey: crypto.randomUUID(),
    expectedSnapshotVersion: context.snapshotVersion, expectedPolicyVersion: context.policyVersion, expectedSliceVersion: context.sliceVersion,
    confirmation: confirmed ? { confirmed: true, confirmationSource: 'ui_click', userEvidenceRef: null } : null }
}

const prefix = '/api/v1/platform-workflow'
async function request<T>(path: string, init: RequestInit = {}, timeoutMs=20000,base=prefix): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  init.signal?.addEventListener('abort', abort, { once: true })
  if (init.signal?.aborted) controller.abort()
  const timeout = window.setTimeout(abort, timeoutMs)
  try {
    const response = await fetch(`${base}${path}`, { ...init, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } })
    const diagnosticId=response.headers.get('X-FAMS-Request-Id')??undefined
    let data: any
    try { data = await response.json() } catch { throw new PlatformWorkflowError('INVALID_RESPONSE', '服务未返回有效数据，请重新读取', true, response.status) }
    if (!response.ok) throw new PlatformWorkflowError(data?.code || 'REQUEST_FAILED', data?.message || '请求未完成', data?.retryable === true || response.status >= 500, response.status,diagnosticId)
    if (!data || typeof data !== 'object') throw new PlatformWorkflowError('INVALID_RESPONSE', '服务响应不完整', true, response.status)
    if ('status' in data && ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed'].some(key => data.executionBoundary?.[key] !== false)) throw new PlatformWorkflowError('EXECUTION_BOUNDARY_INVALID', '服务的交易边界不符合隔离候选合同，已停止操作', true)
    if(diagnosticId)requestIds.set(data,diagnosticId)
    return data as T
  } catch (error) {
    if (error instanceof PlatformWorkflowError) throw error
    throw new PlatformWorkflowError(controller.signal.aborted ? 'REQUEST_INTERRUPTED' : 'NETWORK_UNAVAILABLE', '连接中断或超时，请手动重试；不会自动重复提交', true)
  } finally { window.clearTimeout(timeout); init.signal?.removeEventListener('abort', abort) }
}
const query = (accountId: string) => `accountId=${encodeURIComponent(accountId)}`
export type SbCandidate = { holdingId: string; expectedHoldingVersion: number; researchCandidates: string[];
  candidateState: 'candidate' | 'pending_validation' | 'not_applicable'; reason: string; sourceLabel: string; securityIdentityStatus: 'confirmed' | 'unverified' }
export type SbInstance = { instanceId: string; basketId: string; strategyKey: PlatformStrategyKey; policyVersion: number; policy: PlatformPolicy; retired: boolean }
export type SbManagedSlice=PlatformAssignment['allocations'][number]&{instanceId:string;managedEffectiveFrom:string;effectiveTo?:string|null;intervalFrom?:string;assignmentVersion?:number}
export type SbAssignmentInterval=SbManagedSlice&{id:string;effectiveTo:string;intervalFrom:string;assignmentVersion:number;closureReason:string}
export type SbClosedHolding={id:string;holding:PlatformHolding;candidate:SbCandidate|null;closedAt:string;lastSnapshotId:string;closureSnapshotId:string}
export type SbPerformance={asOf:string|null;cumulative:{realizedPnlCny:string|null;dividendsCny:string|null;feesCny:string|null;netExternalFlowsCny:string|null}|null;
  cumulativeHistory:Array<{ledgerId:string;asOf:string;sourceRef:string;cumulative:{realizedPnlCny:string|null;dividendsCny:string|null;feesCny:string|null;netExternalFlowsCny:string|null}}>;
  cumulativeSourceRef:string|null;intervals:Array<{intervalKey:string;holdingId:string;instanceId:string;strategyKey:string;from:string;to:string|null;
    pnlCny:string|null;openingValueCny:string|null;closingValueCny:string|null;netAllocationCny:string|null;dividendsCny:string|null;feesCny:string|null;
    status:string;blockers:string[];sourceRef:string|null;ledgerId:string|null}>}
export type SbContext = PlatformContext & { instances?: Record<string, SbInstance>; candidateVersion?: number;
  factCoverage?:{snapshotId:string;sourceSetSha256:string;holdingsComplete:boolean;ordersComplete:boolean;sourceRef:string;confirmedAt:string};
  candidates?: Record<string, SbCandidate>; managedSlices?: SbManagedSlice[];
  roleVersion?:number;roleAllocationSet?:{input:SbRoleAllocation;version:number;effectiveAt:string;contentHash:string}|null;
  seriesVersion?:number;activeSeriesId?:string|null }
export type SbBudgetStrategyKey='permanent_portfolio'|'qqq_us_index_research'|'industry_etf_rotation_cn'|'dividend_low_vol_cn'|'equity_leader_policy_cycle_cn'
export type SbRoleRow={roleId:string;holdingId:string;expectedHoldingVersion:number;quantity:string;role:'core'|'swing'|null;
  budgetStrategyKey:SbBudgetStrategyKey|null;managementState:'legacy'|'transition'|'managed'|'paused'|'unassigned';
  managedSliceId:string|null;policyRef:string|null;policySha256:string|null}
export type SbRoleAllocation={schemaVersion:'fams.role-allocation.v1';accountId:string;sourceSnapshotId:string;
  expectedRoleVersion:number;reason:string;sourceRef:string;sourceSha256:string;rows:SbRoleRow[]}
export type SbPerformanceSeriesQuery={accountId:string;currency:string;start:string;end:string;basketId?:string|null;strategyKey?:string|null}
// The named sources a coordinated manual plan may draw from. They are what the account
// context published; the page never invents a source and never reads an arbitrary path.
export type SbCoordinationRun={runId:string;instanceId:string;strategyKey:string;completedAt:string|null;expiresAt:string|null}
export type SbLegacyPlanRef={ref:string;sha256:string;instanceId:string;sourcePlanId:string;roleId:string;expiresAt:string}
export type SbCoordinationInputs={runs:SbCoordinationRun[];legacyPlans:SbLegacyPlanRef[]}
export type SbCoordinatedLeg={leg:PlatformAdviceLeg;roleId:string|null;instanceId:string;sourceKind:'core'|'swing'
  sourceLegId:string;parentOrderId:string|null;lotRef:string|null;sourceRef:string;sourceSha256:string}
export type SbCoordinationResult={status:'ready'|'insufficient'|'blocked_external';roleVersion:number
  sourceIdentities:Array<{ref:string;sha256:string}>;legs:SbCoordinatedLeg[]
  blockedLegs:Array<{candidate:SbCoordinatedLeg;blockers:string[]}>
  conflicts:Array<{code:string;holdingId:string|null;legIds:string[]}>;blockers:string[];executionBoundary:Record<string,false>}
export type SbCoordinatedPlanRequest={expectedRoleVersion:number;reason:string
  runRefs:Array<{instanceId:string;runId:string}>;legacyPlanRefs:Array<{ref:string;sha256:string}>}
export type SbReservationLegSource={legId:string;roleId:string|null;sourceLegId:string;sourceRef:string
  sourceSha256:string;ruleSha256:string|null;parentOrderId:string|null;lotRef:string|null}
export type SbChildReservation={id:string;runId:string;instanceId?:string;status:string;remainingCash:string
  legs:PlatformAdviceLeg[];cancelledLegs:string[];filledQuantities:Record<string,string>;expiresAt?:string|null
  parentPlanId?:string;roleVersion?:number;legSources?:SbReservationLegSource[]}
export type SbCoordinatedPlan={id:string;principalId:string;accountId:string;request:SbCoordinatedPlanRequest
  coordination:SbCoordinationResult;decision:'accepted'|'rejected'|'modified';reason:string;confirmedAt:string
  childReservationIds:string[];executionBoundary:Record<string,false>;reservations:SbChildReservation[]}
export type SbRoleLabel={basketId:string;roleId:string|null;roleVersion:number|null;role:'core'|'swing'|null
  effectiveFrom:string;effectiveTo:string|null}
export type SbCoordinatedPlanConfirm={draftId:string;decision:'accepted'|'rejected'|'modified'
  legs:SbCoordinatedLeg[]|null;reason:string}

/** The preview request of one coordinated manual plan. It names the sources, it never
 *  claims a qualification and it never carries a caller built flag. */
export function coordinatedPlanPreviewPayload(input:{roleVersion:number;reason:string
  runs:readonly SbCoordinationRun[];legacyPlans:readonly SbLegacyPlanRef[]}):SbCoordinatedPlanRequest{
  return {expectedRoleVersion:input.roleVersion,reason:input.reason,
    runRefs:input.runs.map(run=>({instanceId:run.instanceId,runId:run.runId})),
    legacyPlanRefs:input.legacyPlans.map(source=>({ref:source.ref,sha256:source.sha256}))}
}
/** One decision on one draft. An accepted or rejected plan carries no legs; a modified
 *  plan carries the complete leg set, including the source identity of every leg. */
export function coordinatedPlanConfirmPayload(draftId:string,decision:'accepted'|'rejected'|'modified',
  legs:SbCoordinatedLeg[]|null,reason:string):SbCoordinatedPlanConfirm{
  return {draftId,decision,legs:decision==='modified'?legs:null,reason}
}
export type SbBasketBinding={basketId:string;roleId:string|null;roleVersion:number|null;holdingId:string|null;strategyKey:SbBudgetStrategyKey|null;
  effectiveFrom:string;effectiveTo:string|null;sourceRef:string;sourceSha256:string}
export type SbPerformanceSeriesResult={schemaVersion:'fams.platform-performance.v1';principalId:string;accountId:string;
  seriesId:string|null;seriesVersion:number;roleVersion:number;inputKind:string;status:'available'|'insufficient';blockers:string[];
  sourceIdentities:Array<{ref:string;sha256:string}>;basketBindings:SbBasketBinding[];performance:ActualAccountPerformance|null;
  roleLabels?:SbRoleLabel[];executionBoundary:Record<string,false>}
export type SbDraft = Omit<PlatformDraft,'kind'> & { kind: PlatformAction | 'previewCandidates' | 'previewValuation' | 'previewRoles' | 'previewPerformanceSeries' | 'previewCoordinatedPlan' | 'previewTransitionPolicy' | 'previewTransitionPlan' | 'previewTransitionReconciliation' }
export type SbResult = Omit<PlatformResult,'draft'> & { context: SbContext; instanceId: string | null; draft?:SbDraft;
  platformState?:{evaluatedAt:string;inputKind:string;accountState:'not_recorded'|'coverage_unverified'|'recorded';coverageRequired:boolean;
    coverageComplete:boolean;accountBlockers:string[];policyConfigurationAvailable:boolean;strategyActivationSeparate:true;legacyPlanState:'registered'|'not_registered'};
  strategyStates?:Array<{strategyKey:string;implementation:'supported'|'research_only';instances:Array<{instanceId:string;basketId:string;
    releaseId:string;policyVersion:number;policyState:'configured'|'retired';qualification:'fixed_evidence_loaded'|'unverified'|'not_evaluated';adviceEnabled:boolean;blockers:string[];
    accountApplicability?:{status:'not_evaluated'|'unverified'|'not_ready'|'applicable';blockers:string[];financialBlockers:string[];evaluatedAt:string}}>}>;
  executionFacts?:Array<PlatformExecution&{factId:string;recordedAt:string;sourceHash:string}>;
  performance?:SbPerformance;
  coordinationInputs?:SbCoordinationInputs;coordinatedPlans?:SbCoordinatedPlan[];
  coordination?:SbCoordinationResult;parentPlan?:SbCoordinatedPlan;reservations?:SbChildReservation[];
  steps?:SbTransitionStep[];effects?:Record<string,unknown>;comparison?:SbTransitionRead['comparison'];
  seriesVersion?:number;activeSeriesId?:string|null;seriesAsOf?:string|null;seriesRange?:{start:string;end:string}|null;
  roles?:{roleVersion:number;rows:SbRoleRow[];unconfirmedBudgetAttribution:boolean;blockers:string[];
    holdings:Array<{holdingId:string;quantity:string;managedQuantity:string;roleUnmanagedQuantity:string;unassignedQuantity:string;
      unconfirmedBudgetQuantity:string;segments:Array<{roleId:string|null;sliceId:string|null;strategyKey:SbBudgetStrategyKey|null;quantity:string}>}>};
  accountRisk?:{status:string;knownAssetsCny:string;totalAssetsCny:string|null;knownHoldingsCny:string;knownCashCny:string;holdingsWeightPercent:string|null;
    snapshotAsOf:string|null;valuationAsOf:string|null;cashAsOf:string|null;cashFxSourceRef:string|null;blockers:string[];
    cash:Array<{kind:string;amount:string|null;currency:string|null;cnyValue:string|null}>};
  pendingCoverageLegs?:Array<{reservationId:string;instanceId:string;legId:string;instrumentId:string;direction:string;quantity:string}>;
  pendingFrozenReleases?:Array<{reservationId:string;legId:string;instanceId:string;brokerOrderId:string;amount:string;occurredAt:string;evidenceRef:string}>;
  observationOnlyHoldings?:Array<{holdingId:string;symbol:string;status:string;planningEligible:false}>;
  reservationMaintenance?:{expiredUnsubmittedCount:number;expiredUnsubmittedIds:string[];externalObligationIds:string[];status:string;readOnly:true};
  assignmentHistory?:SbAssignmentInterval[];assignmentHistoryCursor?:string|null;closedHoldings?:SbClosedHolding[];closedHoldingsCursor?:string|null;
  sharedCash?: { availableAmount: string | null; reservedAmount: string; usableAmount: string | null; blockers: string[] };
  transition?: { instances: SbInstance[]; valuationAsOf: string | null; totalValuationComplete: boolean;
    holdings: Array<{ holdingId: string; cnyValue: string | null; unallocatedQuantity: string; cumulativeUnrealizedPnl: string | null; postHandoffPnl: string | null;
      legacyResearchLabels?:Array<{strategyKey:string;status:string;sourceRef:string}> }>;
    budgets: Array<{ strategyKey: string; ceilingCny: string; knownOccupiedCny: string; excessCny: string; globalHeadroomCny: string | null;
      globalKnownOccupiedCny?:string;globalPendingBuyCny?:string;globalExcessCny?:string;globalBlockers?:string[];globalStatus?:string }> } }
export type SbMutation = Omit<PlatformMutation, 'action' | 'expectedPolicyVersion'> & { schemaVersion: 'fams.account-command.v2'; action: string;
  instanceId?: string; expectedInstancePolicyVersion?: number }
export type SbTransitionHistoryKind='policy'|'plan'|'decision'|'obligation'|'reconciliation'
export type SbTransitionTarget={layer:'implementation'|'terminal';budgetKey:SbBudgetStrategyKey;
  bucket?:'cash'|'gold'|'bond'|'equity'|null;currency:string;amount:string|null;priority:number|null;weightPercent:number|null}
export type SbFundingBatchRef={principalId:string;sourceAccountId:string;fundingBatchId:string}
export type SbTransitionReleaseReason='allocation_reduction'|'documented_risk_exit'|'user_selected_release'|'profit_release'
export type SbTransitionSource={sourceRef:string;sourceSha256:string;rowId:string;asOf:string}
export type SbTransitionDirective=SbTransitionSource&{directiveId:string;holdingId:string;
  scope:{kind:'unmanaged_residual'}|{kind:'transition_role';roleId:string};effect:'exit'|'suspend'|'review_conflict';
  reasonType:SbTransitionReleaseReason;ruleRef:string;ruleSha256:string;effectiveFrom:string;validUntil:string;releaseCondition:string}
export type SbTransitionPolicy=SbTransitionSource&{schemaVersion:'fams.transition-policy.v1';mode:'transition'|'target_operating';
  selectedStage:string|null;effectiveFrom:string;validUntil:string;cashBufferAmount:string|null;completionTolerance:string|null;
  templateRefs:Array<{ruleId:string;sourceRef:string;sourceSha256:string}>;
  scope:Array<{holdingId:string;roleId:string|null}>;targets:SbTransitionTarget[];
  releaseRules:Array<SbTransitionSource&{ruleId:string;reasonType:SbTransitionReleaseReason;holdingIds:string[];
    maximumQuantity:string|null;limitPrice:string|null;minimumNetProfit:string|null}>;
  fundingBatches:Array<{batchLocalId:string;sourceAccountId:string;releaseRuleId:string;scope:{kind:'unmanaged_residual';quantity:string}
    |{kind:'transition_role';roleId:string;roleVersion:number;quantity:string};purposeId:string;existingBatchRef:SbFundingBatchRef|null}>;
  runFundingBindings:Array<{bindingId:string;instanceId:string;runId:string;runSha256:string;batchLocalId:string}>;
  importedFundingBindings?:Array<{bindingId:string;instanceId:string;runId:string;runSha256:string;
    fundingBatchRef:SbFundingBatchRef;sourcePolicyId:string;purposeId:string}>;
  fundingBindingReleases?:Array<{bindingId:string;independentPurposeId:string;fundingSourceRef:string;fundingSourceSha256:string}>;
  directives?:SbTransitionDirective[];revokedDirectiveIds?:string[];
  rules:Array<SbTransitionSource&{ruleId:string;calendarId:string|null;calendarSha256:string|null;timezone:string;
    minimumCommonTradingDays:number|null;minimumCalendarDays:number|null;batchCap:string|null;monthCap:string|null;
    instrumentCap:string|null;dailyCap:string|null}>}
export type SbTransitionSelection=
  |{kind:'release';stepId:string;holdingId:string;expectedHoldingVersion:number;scope:{kind:'unmanaged_residual';quantity:string}
    |{kind:'transition_role';roleId:string;roleVersion:number;quantity:string};ruleId:string;quantity:string;limitPrice:string|null;
    reasonType:SbTransitionReleaseReason;fundingBatchRef:SbFundingBatchRef|null;profitEvidence?:{ref:string;sha256:string}}
  |{kind:'funding_intent';stepId:string;dependsOnStepIds:string[];targetBudgetKey:SbBudgetStrategyKey;amount:string|null;currency:string;
    comparisonRef?:{rowId:string;basisSha256:string}}
  |{kind:'transfer_intent';stepId:string;dependsOnStepIds:string[];targetAccountId:string|null;
    targetWorkbench:'alipay'|'tonghuashun'|'hk_us';amount:string|null;currency:string}
  |{kind:'qualified_run';stepId:string;dependsOnStepIds:string[];instanceId:string;runId:string;runSha256:string;
    bindingId:string;fundingBatchRef:SbFundingBatchRef}
export type SbTransitionStep={stepId:string;selection:SbTransitionSelection;readiness:'reference'|'conditional'|'ready'|'blocked';
  blockers:string[];dependsOnStepIds:string[];fundingBatchRef:unknown;evidenceSha256:string|null;
  transferTarget?:{accountId:string;workbench:'alipay'|'tonghuashun'|'hk_us';currency:string}}
export type SbTransitionRead={schemaVersion:'fams.account-transition.v1';principalId:string;accountId:string;
  comparison?:{schemaVersion:'fams.transition-comparison.v1';scope:string;computedAt:string;snapshotVersion:number;sliceVersion:number;roleVersion:number;planHeadVersion:number;
    knownAccountAssetsCny:string;accountAssetsCny:string|null;accountBlockers:string[];
    rows:Array<SbTransitionTarget&{id:string;currentAmount:string|null;knownCurrentAmount:string|null;targetAmount:string|null;
      direction:string;differenceAmount:string|null;status:string;blockers:string[];currentBasis:string;targetBasis:string;
      source:{snapshotId:string|null;sourceSetSha256:string|null;valuationSha256:string|null;valuationAsOf:string|null;roleVersion:number;policyId:string|null;policyVersion:number;lookthroughSha256?:string|null}}>};
  nextActions?:Array<{id:string;label:string;readiness:string;blockers:string[];selection:SbTransitionSelection|null;
    source:{policyId:string|null;snapshotVersion:number;planHeadVersion:number}}>;
  redaction?:PlatformResult['redaction'];fundingChoices?:SbTransitionProfitChoice[];fundingChoicesEvaluatedAt?:string;
  realizedCostChoices?:SbTransitionRealizedCostChoice[];
  fundingBindingChoices?:Array<{id:string;label:string;kind:'runFundingBindings'|'importedFundingBindings';validUntil:string;
    visibilityDeadline?:number;binding:Record<string,unknown>&{bindingId:string}}>;
  transferChoices?:Array<{id:string;kind:'transfer_part'|'transfer_link';label:string;status:'ready'|'pending';blockers:string[];
    validUntil:string;visibilityDeadline?:number;versions:SbTransitionRealizedCostChoice['versions'];
    requiredSnapshot:{snapshotId:string;sourceSetSha256:string}|null;
    lockedInput:{transferParts:Record<string,unknown>[];transferLinks:Record<string,unknown>[];transferPartSelections?:string[]} |null;
    summary:{direction:'debit'|'credit'|'pair';amount:string;fee:string|null;currency:string;occurredAt:string;counterpartyAccountId:string|null;
      counterpartyVisibility?:'readable'|'restricted'|'unspecified'}}>;
  externalSpendChoices?:SbTransitionExternalSpendChoice[];
  externalPaymentChoices?:Array<{id:string;kind:'historical_payment';label:string;status:'ready'|'pending';blockers:string[];
    validUntil:string;visibilityDeadline?:number;versions:SbTransitionRealizedCostChoice['versions'];lockedInput:{ref:string;sha256:string}|null;
    summary:{instrumentId:string;brokerExecutionId:string;debitedAt:string;includedCashAsOf:string;paidAmount:string;currency:string}}>;
  transferContinuityChoices?:Array<{id:string;kind:'transfer_continuity';label:string;status:'ready';blockers:string[];
    validUntil:string;visibilityDeadline?:number;versions:SbTransitionRealizedCostChoice['versions'];
    lockedInput:{transferLink:Record<string,unknown>;externalSpendEvidence:Array<{ref:string;sha256:string}>;
      externalPaymentEvidence:Array<{ref:string;sha256:string}>};
    summary:{originalNet:string;includedSpent:string;remainingNet:string;bankAvailable:string|null;currency:string}}>;
  mode:'transition'|'target_operating';source:'explicit'|'default_not_persisted';factsStatus:'missing'|'partial'|'confirmed';
  modeVersion:number;currency:string|null;snapshotVersion:number;sliceVersion:number;roleVersion:number;policyVersion:number;
  planHeadId:string|null;planHeadVersion:number;obligationSetVersion:number;
  activeFundingBindingIds?:string[];activeIndependentFundingRefs?:string[];
  directives?:Array<SbTransitionDirective&{principalId:string;accountId:string;policyId:string;policyVersion:number;
    security:{assetId:string;market:string;currency:string};status:'active'|'scheduled'|'expired'|'source_unavailable';sourceCurrent:boolean}>;
  policy:{id:string;version:number;confirmedAt:string;fundingBatches:Array<{batchLocalId:string;batchRef:SbFundingBatchRef}>;
    policy:SbTransitionPolicy}|null;
  current:{asOf:string|null;sourceSetSha256:string|null;holdings:PlatformHolding[]|null;cash:PlatformSnapshot['cash']|null};
  implementation:{selectedStage:string|null;targets:SbTransitionTarget[];unknownReason:string|null};
  terminal:{targets:SbTransitionTarget[];source:'confirmed_transition_policy'|'reference_only'};
  referenceSteps:Array<{stepId:string;action:string;dependsOnStepIds:string[];label:string;readiness:string;amount:null;blockers:string[]}>;
  strategyQualificationGrantedByMode:false;
  sharedCash:{availableAmount:string|null;reservedAmount:string;usableAmount:string|null;usableForTransition:string|null;
    transitionProtectedAmount:string;transitionBlockers:string[];blockers:string[]};
  plans:Array<{id:string;version:number;supersedesPlanId:string|null;createdAt:string;expiresAt:string;
    selectedStepIds:string[];steps:SbTransitionStep[];obligationIds:string[]}>;
  obligations:Array<{id:string;holdingId:string;assetId:string;version:number;releaseLegId:string;market:string;
    currency:'CNY'|'USD'|'HKD';events:Array<Record<string,unknown>>;progress:{acceptedQuantity:string;
    withdrawnQuantity:string;submittedQuantity:string;filledQuantity:string;cancelledQuantity:string;
    unsubmittedQuantity:string;openQuantity:string;uncoveredFillQuantity:string;closed:boolean;blockers:string[]}}>;
  executionBoundary:Record<string,false>}
export type SbTransitionWorkspaces={schemaVersion:'fams.transition-workspaces.v1';principalId:string;
  workspaces:Array<{workbench:'alipay'|'tonghuashun'|'hk_us';accounts:Array<{accountId:string;accountGroup:string|null;
    currency:string|null;mode:'transition'|'target_operating';modeVersion:number;source:string;
    factsStatus:string;factsWriteSupported:boolean}>;accountId?:null;currency?:null;factsStatus?:'unbound'}>;
  unclassifiedAccounts:Array<{accountId:string;accountGroup:null;currency:string|null;factsStatus:string}>;
  executionBoundary:Record<string,false>}
export type SbTransitionHistoryRow=Record<string,unknown>&{id:string}
export type SbTransitionHistory={schemaVersion:'fams.transition-history.v1';principalId:string;accountId:string;
  redaction?:PlatformResult['redaction'];
  kind:SbTransitionHistoryKind;runs:SbTransitionHistoryRow[];nextCursor:string|null;executionBoundary:Record<string,false>}
export type SbTransitionHistoryDetail=Omit<SbTransitionHistory,'runs'|'nextCursor'>&{row:SbTransitionHistoryRow;
  confirmedInput?:{status:'verified';payload:Record<string,unknown>;payloadSha256:string}|{status:'unavailable';reason:string}}
export type SbTransitionProfitChoice={id:string;kind:'profit_release';holdingId:string;ruleId:string;label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;visibilityDeadline?:number;
  versions:{snapshotVersion:number;sliceVersion:number;roleVersion:number;policyVersion:number;planHeadVersion:number};
  lockedInput:Extract<SbTransitionSelection,{kind:'release'}>|null;
  summary:{quantity:string;currency:string;limitPrice:string|null;gross:string;fee:string|null;tax:string|null;
    costAmount:string|null;buyFeeAmount:string|null;dividendAmount:string|null;netProfitLowerBound:string|null}}
export type SbTransitionRealizedCostChoice={id:string;kind:'realized_cost';holdingId:string;label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;visibilityDeadline?:number;
  versions:SbTransitionProfitChoice['versions']&{obligationSetVersion:number};
  lockedInput:{ownerKind:'transition'|'reservation';ownerId:string;eventId:string;ref:string;sha256:string}|null;
  summary:{quantity:string;currency:string;gross:string;fee:string|null;tax:string|null;
    costAmount:string|null;buyFeeAmount:string|null;dividendAmount:string|null;actualNetProfit:string|null}}
export type SbTransitionExternalSpendChoice={id:string;kind:'external_spend';label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;visibilityDeadline?:number;
  versions:SbTransitionRealizedCostChoice['versions'];lockedInput:{ref:string;sha256:string}|null;
  summary:{instrumentId:string;brokerExecutionId:string;occurredAt:string;paidAmount:string;currency:string;
    fundingKind:'batch'|'independent'}}
function transitionReadScope<T extends {schemaVersion:string;principalId:string;executionBoundary:Record<string,false>}>(
  value:T,version:string,accountId?:string):T{
  if(value.schemaVersion!==version||typeof value.principalId!=='string'
    ||accountId!==undefined&&(!('accountId'in value)||value.accountId!==accountId))
    throw new PlatformWorkflowError('ACCOUNT_MISMATCH','过渡响应不属于本次账户',false,403)
  if(['formalTradingUnlocked','autoTradeUnlocked','canCreateOrder','orderCreateAllowed'].some(key=>value.executionBoundary?.[key]!==false))
    throw new PlatformWorkflowError('EXECUTION_BOUNDARY_INVALID','过渡响应的交易边界不完整，已停止读取',false,503)
  return value
}
export async function prepareSbMutation(accountId: string, action: string, payload: unknown, context: SbContext, instanceId?: string, confirmed = false): Promise<SbMutation> {
  const old = await preparePlatformMutation(accountId, 'previewFacts', payload, context, confirmed)
  const { expectedPolicyVersion: _v, ...base } = old
  return { ...base, schemaVersion: 'fams.account-command.v2', action,
    ...(instanceId ? { instanceId, expectedInstancePolicyVersion: context.instances?.[instanceId]?.policyVersion ?? 0 } : {}) }
}
type SbObservationBasis = { ref: string; sourceSha256: string; sourceKind: string; factAt: string | null; recordedAt: string | null; extractedAt: string | null }
type SbObservationFact = { value: string | null; reason: string | null; basis: SbObservationBasis }
type SbAttachmentObservation = {
  schemaVersion: 'fams.sb-account-attachment.v1'
  factAtBasis: SbObservationBasis
  rows: Array<{sourceRowRef: string; displayName: string; symbol: string | null; marketLabel: string | null
    priceSemantics: 'display_price_only' | null; marketValue: SbObservationFact; total: SbObservationFact
    sellable: SbObservationFact; frozen: SbObservationFact; unitCost: SbObservationFact; lastPrice: SbObservationFact
    displayFacts: Record<string, SbObservationFact>}>
  summary: Record<string, SbObservationFact>
  userDeclaredFee: {rate: SbObservationFact; rateUnit: 'fraction_of_amount'; chargeBasis: 'one_way' | null
    minimumFee: null; taxesAndOtherFeesIncluded: null; executionQualified: false; sourceLimits: string[]}
  userAvailability: {noFrozenHoldings: boolean; allHoldingsAvailable: boolean; basis: SbObservationBasis} | null
  pnlConflict: {code: 'aggregate_vs_rows_pnl_conflict'; headerPnl: SbObservationFact; rowsPnlTotal: string; difference: string} | null
}
export type SbObservationResult = {
  schemaVersion: 'fams.sb-account-observation.v1'; principalId: string; accountId: string
  status: 'succeeded' | 'insufficient'; readOnly: true; blockers: string[]
  evaluatedAt?:string;validUntil?:string|null
  factsIntakeDraft?:SbIntake|null
  factsIntakeValidUntil?:string|null
  observation: {
    accountGroup: 'alipay' | 'tonghuashun'; currency: 'CNY'; sourceSetSha256: string; basis: SbObservationBasis
    holdings: Array<{ holdingId: string; symbol: string | null; market: string | null; marketValue: SbObservationFact;
      total: SbObservationFact; sellable: SbObservationFact; frozen: SbObservationFact; unitCost: SbObservationFact; lastPrice: SbObservationFact }>
    cash: Record<'available' | 'balance' | 'withdrawable' | 'frozen', SbObservationFact>
    attachment?: SbAttachmentObservation
    currentFee: SbObservationFact
    obligations: { userStatement: { noOrders: boolean; noInTransit: boolean } | null;
      historicalOrders: { observed: number; unresolved: number; basis: SbObservationBasis } | null; reconciliation: string }
    policies: Array<{ policyId: string; appliesTo: 'principal' | 'account'; version: number; hash: string; storedState: string; basis: SbObservationBasis }>
    historicalFeeCoverage: { rows: number; nonzeroRows: number } | null
  } | null
}
export type ScopedSbObservation=SbObservationResult&{visibilityDeadline:number;factsIntakeVisibilityDeadline:number}
export function stampSbObservation(result:SbObservationResult,startedAt:number,now=Date.now()):ScopedSbObservation{
  const ttl=Date.parse(result.validUntil??'')-Date.parse(result.evaluatedAt??'')
  // Start at request dispatch, not receipt: network delay must not extend the grant.
  const visibilityDeadline=Number.isFinite(ttl)?startedAt+Math.max(0,ttl):0
  const factsTtl=Date.parse(result.factsIntakeValidUntil??'')-Date.parse(result.evaluatedAt??'')
  const factsIntakeVisibilityDeadline=Number.isFinite(factsTtl)?Math.min(visibilityDeadline,startedAt+Math.max(0,factsTtl)):0
  return result.observation&&visibilityDeadline<=now
    ?{...result,observation:null,factsIntakeDraft:null,status:'insufficient',blockers:['OBSERVATION_VALIDITY_REQUIRED'],visibilityDeadline:0,factsIntakeVisibilityDeadline:0}
    :{...result,factsIntakeDraft:factsIntakeVisibilityDeadline>now?result.factsIntakeDraft:null,visibilityDeadline,factsIntakeVisibilityDeadline}
}
export function expireSbMaterialIntake(result:ScopedSbObservation|null,onExpire:()=>void){
  return expireSbObservation(result?.factsIntakeDraft?{...result,visibilityDeadline:result.factsIntakeVisibilityDeadline}:null,onExpire)
}
export function expireSbObservation(result:ScopedSbObservation|null,onExpire:()=>void){
  let timer:ReturnType<typeof setTimeout>|undefined
  const schedule=()=>{if(result?.observation)timer=setTimeout(()=>{
    if(Date.now()>=result.visibilityDeadline)onExpire();else schedule()
  },Math.max(0,Math.min(result.visibilityDeadline-Date.now(),2147483647)))}
  schedule();return()=>{if(timer)clearTimeout(timer)}
}
export const sbWorkflowService = {
  getDataOperations:async(accountId:string,signal?:AbortSignal)=>transitionReadScope(
    await request<SbDataOperations>(`/v2/data-operations?${query(accountId)}`,{signal}),'fams.platform-data-operations.v1',accountId),
  getOperationAudit:async(accountId:string,filters:{action?:string;payloadSha256?:string;cursor?:string|null}={},signal?:AbortSignal)=>{
    const params=new URLSearchParams({accountId,limit:'20'})
    for(const [key,value]of Object.entries(filters))if(value)params.set(key,value)
    return transitionReadScope(await request<SbOperationAudit>(`/v2/operation-audit?${params.toString()}`,{signal}),
      'fams.platform-operation-audit.v1',accountId)
  },
  connectLocal:(signal?:AbortSignal)=>request<{status:'connected'}>('/v2/session/local',{method:'POST',body:'{}',headers:{'X-Fams-Local-Session':'1'},signal}),
  signIn:async(email:string,password:string,signal?:AbortSignal)=>{
    const result=await request<{platformSessionIssued?:boolean}>('/login',{method:'POST',body:JSON.stringify({email,password}),signal},20000,'/api/v1/auth')
    if(result.platformSessionIssued!==true)throw new PlatformWorkflowError('MCP_SCOPE_REQUIRED','此账号未绑定已授权的平台账户，请核对接入配置',false,403)
  },
  signOut:()=>request<{status:'signed_out'}>('/v2/session/logout',{method:'POST',body:'{}'}),
  prepareCapture: (input:SbCaptureInput,signal?:AbortSignal)=>request<SbCapturePrepared>('/v2/capture/prepare',{method:'POST',body:canonicalPlatformJson(input),signal},65000),
  prepareIntake: (input: SbIntake, signal?: AbortSignal) => request<SbPreparedFacts>('/v2/intake/prepare', { method: 'POST', body: canonicalPlatformJson(input), signal }),
  capabilities: (signal?: AbortSignal) => request<{ principalId:string; allowedAccounts: string[]; writeEnabled: boolean; inputKind: string;
    allowedStrategies: string[];capture?:SbCaptureStatus;performanceSeries?:'available'|'unavailable';executionBoundary?:Record<string,false>;
    observationsEnabled?:boolean;storageReady?:boolean }>('/v2/capabilities', { signal }),
  observations: (accountId: string, signal?: AbortSignal) => request<SbObservationResult>(`/v2/observations?${query(accountId)}`, { signal }),
  context: (accountId: string, instanceId?: string, signal?: AbortSignal) => request<SbResult>(`/v2/context?${query(accountId)}${instanceId ? `&instanceId=${encodeURIComponent(instanceId)}` : ''}`, { signal }),
  getTransitionWorkspaces:async(signal?:AbortSignal)=>transitionReadScope(
    await request<SbTransitionWorkspaces>('/v2/transition-workspaces',{signal}),'fams.transition-workspaces.v1'),
  getTransition:async(accountId:string,signal?:AbortSignal)=>{
    const startedAt=Date.now(),value=transitionReadScope(
      await request<SbTransitionRead>(`/v2/transition?${query(accountId)}`,{signal}),'fams.account-transition.v1',accountId)
    const timed=<T extends {validUntil:string}>(choice:T)=>{
      const ttl=Date.parse(choice.validUntil)-Date.parse(value.fundingChoicesEvaluatedAt??'')
      return {...choice,visibilityDeadline:Number.isFinite(ttl)?startedAt+Math.max(0,ttl):0}
    }
    return {...value,fundingChoices:(value.fundingChoices??[]).map(timed),realizedCostChoices:(value.realizedCostChoices??[]).map(timed),
      externalSpendChoices:(value.externalSpendChoices??[]).map(timed),externalPaymentChoices:(value.externalPaymentChoices??[]).map(timed),
      transferContinuityChoices:(value.transferContinuityChoices??[]).map(timed),transferChoices:(value.transferChoices??[]).map(timed),
      fundingBindingChoices:(value.fundingBindingChoices??[]).map(timed)}
  },
  getTransitionHistory:async(accountId:string,kind:SbTransitionHistoryKind,limit=20,cursor:string|null=null,signal?:AbortSignal)=>{
    const params=new URLSearchParams({accountId,kind,limit:String(limit)})
    if(cursor)params.set('cursor',cursor)
    const value=transitionReadScope(await request<SbTransitionHistory>(`/v2/transition-history?${params.toString()}`,{signal}),
      'fams.transition-history.v1',accountId)
    if(value.kind!==kind||!Array.isArray(value.runs))throw new PlatformWorkflowError('HISTORY_SCOPE_MISMATCH','过渡历史类型不匹配',false,403)
    return value
  },
  getTransitionHistoryEntry:async(accountId:string,kind:SbTransitionHistoryKind,id:string,signal?:AbortSignal)=>{
    const params=new URLSearchParams({accountId,kind})
    const value=transitionReadScope(await request<SbTransitionHistoryDetail>(`/v2/transition-history/${encodeURIComponent(id)}?${params.toString()}`,{signal}),
      'fams.transition-history.v1',accountId)
    if(value.kind!==kind||value.row?.id!==id)throw new PlatformWorkflowError('HISTORY_SCOPE_MISMATCH','过渡历史记录不匹配',false,403)
    return value
  },
  performance:(scope:SbPerformanceSeriesQuery,signal?:AbortSignal)=>{
    const params=new URLSearchParams({accountId:scope.accountId,currency:scope.currency,start:scope.start,end:scope.end})
    if(scope.basketId)params.set('basketId',scope.basketId)
    if(scope.strategyKey&&scope.strategyKey!=='null')params.set('strategyKey',scope.strategyKey)
    return request<SbPerformanceSeriesResult>(`/v2/performance?${params.toString()}`,{signal})
  },
  history: (accountId: string, instanceId: string, cursor?: string | null, signal?: AbortSignal) => request<SbResult>(`/v2/history?${query(accountId)}&instanceId=${encodeURIComponent(instanceId)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal }),
  run: (accountId: string, instanceId: string, runId: string, signal?: AbortSignal) => request<SbResult>(`/v2/history/${encodeURIComponent(runId)}?${query(accountId)}&instanceId=${encodeURIComponent(instanceId)}`, { signal }),
  accountHistory:(accountId:string,kind:'assignment'|'holding',cursor:string|null,instanceId?:string,signal?:AbortSignal)=>request<SbResult&{rows:Array<SbAssignmentInterval|SbClosedHolding>}>(
    `/v2/account-history?${query(accountId)}&kind=${kind}${instanceId?`&instanceId=${encodeURIComponent(instanceId)}`:''}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{signal}),
  mutate: (mutation: SbMutation, signal?: AbortSignal) => request<SbResult>('/v2/actions', { method: 'POST', body: canonicalPlatformJson(mutation), signal }),
}
export type SbIntake = { accountId: string; sourceKind: 'excel'|'capture_extraction'|'csv'; sourceRef: string; sourceSha256: string;
  accountGroup: 'alipay'|'tonghuashun'; currency: 'CNY'|'USD'|'HKD'; asOf: string;
  rows: Array<{section:'holdings'|'cash'|'account'|'orders';sheet:string;rowIndex:number;fields:Record<string,string|number|boolean|null>}> }
export type SbPreparedFacts = { accountId:string;principalId:string;readOnly:true;sourceKind:string;sourceSha256:string;sourceRef:string;
  snapshotDraft: Record<string,unknown>;issues:Array<{row:string;field:string;code:string}> }
export type SbCaptureStatus={configured:boolean;extractorId:string|null;label:string|null;kind:'local'|'cloud'|'synthetic_control'|null;
  consentRequiredPerFile:true;apiMaxBytes:number;mcpMaxBytes:number;timeoutMs:number;privateImagePersistence:false}
export type SbCaptureInput=Omit<SbIntake,'sourceKind'|'rows'>&{mimeType:'image/png'|'image/jpeg'|'image/webp';imageBase64:string;extractorId:string;
  consent:{granted:true;imageSha256:string;extractorId:string}}
export type SbCapturePrepared=Omit<SbPreparedFacts,'snapshotDraft'>&{snapshotDraft:Record<string,unknown>|null;baseRevision:number;preparationKey:string;
  executionDrafts:Array<{rowIndex:number;initialValues:Partial<PlatformExecution>;requiresExplicitEffectConfirmation:true}>;extractor:SbCaptureStatus}
export const platformWorkflowService = {
  accounts: (signal?: AbortSignal) => request<{ accounts: { accountId: string; context: PlatformContext }[]; allowedAccounts: string[]; principalId: string; scopes: string[]; inputKind: string }>('/accounts', { signal }),
  context: (accountId: string, signal?: AbortSignal) => request<PlatformResult>(`/context?${query(accountId)}`, { signal }),
  readiness: (accountId: string, signal?: AbortSignal) => request<PlatformResult>(`/readiness?${query(accountId)}`, { signal }),
  history: (accountId: string, cursor: string | null = null, signal?: AbortSignal) => request<PlatformResult>(`/history?${query(accountId)}&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal }),
  run: (accountId: string, runId: string, signal?: AbortSignal) => request<PlatformResult>(`/history/${encodeURIComponent(runId)}?${query(accountId)}`, { signal }),
  mutate: (mutation: PlatformMutation, signal?: AbortSignal) => request<PlatformResult>('/actions', { method: 'POST', body: canonicalPlatformJson(mutation), signal }),
}
