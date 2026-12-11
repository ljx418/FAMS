/**
 * Client for the read-only actual account performance surface.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 5 and 6.
 *
 * The page never recomputes a financial metric. Every number, every net value point and
 * every contribution comes from the backend read model; this module only carries them.
 *
 * The reader and the account grant are installed on the server side. The normal product
 * ships without them, so the capability answer reports the real gap instead of a zero.
 */

import {
  ReadOnlySessionError,
  readOnlyFetch,
  type ReadOnlyResult,
} from './readOnlySession'
import { sbWorkflowService, type SbBasketBinding, type SbRoleLabel } from './platformWorkflowService'

export const ACTUAL_PERFORMANCE_ROUTE_PREFIX = '/api/v1/platform-performance'

export type ActualMetricStatus = 'available' | 'insufficient' | 'not_applicable' | 'blocked'

export type ActualMetric = {
  value: number | null
  unit: string
  status: ActualMetricStatus
  reason: string | null
}

export type ActualSeriesSegment = {
  from: string
  to: string
  r: number | null
  status: 'available' | 'insufficient'
  reason: string | null
  flowAmount: number | null
}

export type ActualNavPoint = {
  timestamp: string
  value: number
  breakBefore: boolean
}

export type ActualHoldingRow = {
  holdingId: string
  basketId: string
  strategyKey: string | null
  symbol: string
  quantity: number
  timestamp: string
}

export type ActualEventRow = {
  eventId: string
  kind: string
  timestamp: string
  basketId: string | null
  strategyKey: string | null
  accounting: 'record_only' | 'booked'
  description: string
  details: Record<string, unknown>
}

export type ActualContributionRow = {
  basketId: string
  strategyKey: string | null
  status: ActualMetricStatus
  reason: string | null
  startValue: number | null
  endValue: number | null
  periodPnl: ActualMetric
  periodReturn: ActualMetric
  netExternalFlow: number | null
  netTransfer: number | null
  holdings: ActualHoldingRow[]
  events: ActualEventRow[]
}

export type ActualPerformanceCapabilities = {
  schemaVersion: string
  contractVersion: string
  methodVersion: string
  stageId: string
  generatedAt: string
  supported: boolean
  status: 'supported' | 'source_unavailable' | 'no_grant'
  reason: string | null
  missing: string[]
  requiredScope: string
  boundary: Record<string, false>
  platformIdentity?:string
  platformSeriesVersion?:number
  platformRoleVersion?:number
  platformInputKind?:string
}

export type ActualAccountPerformance = {
  schemaVersion: string
  contractVersion: string
  methodVersion: string
  stageId: string
  generatedAt: string
  source: {
    type: 'actual'
    accountId: string
    currency: string
    asOf: string
    sourceVersion: string
    immutableSourceIdentity: string
    completeness: { status: 'complete' | 'partial' | 'insufficient'; missing: string[] }
  }
  scope: {
    accountId: string
    currency: string
    start: string
    end: string
    basketId: string | null
    strategyKey: string | null
    timezone: string
  }
  series: {
    metrics: {
      periodPnl: ActualMetric
      periodReturn: ActualMetric
      maxDrawdown: ActualMetric
      netExternalFlow: ActualMetric
    }
    segments: ActualSeriesSegment[]
    navPoints: ActualNavPoint[]
    coverage: {
      declaredStart: string
      declaredEnd: string
      complete: boolean
      observedStart: string | null
      observedEnd: string | null
      note: string
    }
  }
  contributions: ActualContributionRow[]
  reconciliation: {
    accountPeriodPnl: number | null
    contributionSum: number | null
    residual: number | null
    status: ActualMetricStatus
    reason: string | null
    tolerance: number
  }
  limitations: string[]
  blockers: string[]
  notices: string[]
  executionEligible: false
  boundary: Record<string, false>
}

export type ActualPerformanceQuery = {
  accountId: string
  currency: string
  start: string
  end: string
  basketId?: string | null
  strategyKey?: string | null
}

export class ActualPerformanceApiFailure extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ActualPerformanceApiFailure'
  }
}

/**
 * Every read answers the payload together with the identity that issued it, so a late
 * answer of an older session is never presented under a newer one.
 */
async function requestJson<T>(path: string, signal?: AbortSignal): Promise<ReadOnlyResult<T>> {
  try {
    return await readOnlyFetch<T>(path, { signal })
  } catch (error) {
    if (error instanceof ReadOnlySessionError) {
      throw new ActualPerformanceApiFailure(error.code, error.status, error.message)
    }
    throw error
  }
}

/**
 * The capability state. It carries no account id, no fact and no balance: it only states
 * whether the actual read surface is configured and what is missing.
 */
export async function fetchActualCapabilities(signal?: AbortSignal): Promise<ReadOnlyResult<ActualPerformanceCapabilities>> {
  return requestJson<ActualPerformanceCapabilities>(`${ACTUAL_PERFORMANCE_ROUTE_PREFIX}/capabilities`, signal)
}

/**
 * The actual projection of one account. The account, the currency and the scope have to be
 * covered by a server side grant; a request can never grant itself an account.
 */
export async function fetchActualPerformance(
  query: ActualPerformanceQuery,
  signal?: AbortSignal,
): Promise<ReadOnlyResult<ActualAccountPerformance>> {
  const params = new URLSearchParams()
  params.set('accountId', query.accountId)
  params.set('currency', query.currency)
  params.set('start', query.start)
  params.set('end', query.end)
  if (query.basketId) params.set('basketId', query.basketId)
  if (query.basketId) params.set('strategyKey', query.strategyKey === 'null' || query.strategyKey == null ? 'null' : query.strategyKey)
  else if (query.strategyKey) params.set('strategyKey', query.strategyKey)
  return requestJson<ActualAccountPerformance>(
    `${ACTUAL_PERFORMANCE_ROUTE_PREFIX}/actual?${params.toString()}`,
    signal,
  )
}

export const actualPerformanceService = {
  capabilities: fetchActualCapabilities,
  actual: fetchActualPerformance,
}

export const platformActualPerformanceService = {
  async capabilities(accountId:string,signal?:AbortSignal):Promise<ReadOnlyResult<ActualPerformanceCapabilities>>{
    const cap=await sbWorkflowService.capabilities(signal)
    const allowed=Boolean(accountId)&&cap.allowedAccounts.includes(accountId)
    const reader=cap.performanceSeries==='available'
    const boundary=cap.executionBoundary
    if(reader&&(!boundary||['formalTradingUnlocked','autoTradeUnlocked','canCreateOrder','orderCreateAllowed'].some(key=>boundary[key]!==false)))
      throw new ActualPerformanceApiFailure('EXECUTION_BOUNDARY_INVALID',409,'平台交易边界未通过核对')
    const context=allowed&&reader?await sbWorkflowService.context(accountId,undefined,signal):null
    if(context&&context.principalId!==cap.principalId)throw new ActualPerformanceApiFailure('PRINCIPAL_CHANGED',409,'当前主体已变化，请重新读取')
    const supported=Boolean(reader&&allowed&&context?.activeSeriesId)
    const missing=!accountId?['ACCOUNT_REQUIRED']:!allowed?['ACCOUNT_NOT_GRANTED']:!reader?['READER_NOT_CONFIGURED']:
      !context?.activeSeriesId?['CONFIRMED_SERIES_REQUIRED']:[]
    const identity=`platform:${cap.principalId}`
    return {identity,receivedAt:Date.now(),payload:{schemaVersion:'fams.platform-performance.capabilities.v1',
      contractVersion:'fams.platform-performance.v1',methodVersion:'fams.mainline.actual-performance.twr.v1',stageId:'S-B',
      generatedAt:new Date().toISOString(),supported,status:supported?'supported':accountId&&!allowed?'no_grant':'source_unavailable',
      reason:supported?null:!accountId?'请选择账户与读取区间':!allowed?'该账户不在当前授权范围':!reader?'平台绩效读取尚未装配':'该账户尚未确认绩效序列',
      missing,requiredScope:'platform:read',boundary:boundary??{},platformIdentity:identity,
      platformSeriesVersion:context?.seriesVersion??0,platformRoleVersion:context?.context.roleVersion??0,platformInputKind:cap.inputKind}}
  },
  async actual(query:ActualPerformanceQuery,signal?:AbortSignal):Promise<ReadOnlyResult<ActualAccountPerformance>&{
    seriesVersion:number;roleVersion:number;basketBindings:SbBasketBinding[];roleLabels:SbRoleLabel[]} >{
    const result=await sbWorkflowService.performance(query,signal)
    if(!result.performance)throw new ActualPerformanceApiFailure('SOURCE_UNAVAILABLE',409,
      result.blockers.join('、')||'该账户尚未确认绩效序列')
    if(result.accountId!==query.accountId||result.performance.scope.accountId!==query.accountId)
      throw new ActualPerformanceApiFailure('ACCOUNT_MISMATCH',403,'绩效来源与请求账户不一致')
    return {identity:`platform:${result.principalId}`,receivedAt:Date.now(),payload:result.performance,
      seriesVersion:result.seriesVersion,roleVersion:result.roleVersion,basketBindings:result.basketBindings,
      roleLabels:result.roleLabels??[]}
  },
}

export default actualPerformanceService
