import { authorizePlatformAccount, getObservations, type AccountObservation } from './accountObservations.js'
import { executionBoundary, fail } from './contracts.js'
import { intakeSchema } from './intake.js'
import { projectTransitionWorkspaces } from './accountTransition.js'
import {platformDataOperations} from './operationAudit.js'
import type { z } from 'zod'
import type { LoadedSources } from './normalSources.js'
import type { PlatformPrincipal, TwoStrategyApplicationService } from '../../services/investment-workflow/twoStrategyApplicationService.js'

export type PlatformRuntime = {
  application: TwoStrategyApplicationService | null
  sources?: LoadedSources
  clock?: () => Date
}

export function platformCapabilities(runtime: PlatformRuntime, principal: PlatformPrincipal) {
  if (!principal.scopes.has('platform:read')) fail('MCP_SCOPE_REQUIRED')
  const { application, sources } = runtime
  return {
    schemaVersion: 'fams.platform-capabilities.v2', principalId: principal.principalId, allowedAccounts: [...principal.accountIds],
    writeEnabled: Boolean(application && principal.scopes.has('platform:write')),
    inputKind: application?.inputKind ?? 'authorized_archive', observationsEnabled: sources !== undefined,
    storageReady: application !== null, performanceSeries: application ? 'available' : 'unavailable', executionBoundary,
    ...(application ? { capture: application.captureStatus() } : {}),
    allowedStrategies: ['permanent_portfolio', 'industry_etf_rotation_cn'],
  }
}

// Observation authority alone never enables preparation. The separate account-level
// record_facts source is fixed at startup; precision planning still needs metadata.
export function materialIntakeValidUntil(runtime:PlatformRuntime,principal:PlatformPrincipal,accountId:string,now:Date):number|null{
  const deadlines=(runtime.sources?.planning.factSources??[]).filter(row=>row.principalId===principal.principalId
    &&row.accountId===accountId&&row.target===null&&Date.parse(row.effectiveFrom)<=now.getTime()&&row.validUntil>now.getTime()).map(row=>row.validUntil)
  return deadlines.length?Math.max(...deadlines):null
}
export function projectMaterialIntake(runtime:PlatformRuntime,principal:PlatformPrincipal,observation:AccountObservation|null,now:Date):z.infer<typeof intakeSchema>|null{
  if(!runtime.application||!runtime.sources||!principal.scopes.has('platform:read')||!principal.scopes.has('platform:write')||!observation?.attachment
    ||observation.principalId!==principal.principalId||!principal.accountIds.has(observation.accountId)
    ||observation.accountGroup!=='tonghuashun'||!observation.attachment.factAtBasis.factAt)return null
  if(materialIntakeValidUntil(runtime,principal,observation.accountId,now)===null)return null
  const rows:z.infer<typeof intakeSchema>['rows']=[]
  const identities=new Set<string>()
  const markets:Record<string,string>={'上海A股':'SSE','深圳A股':'SZSE'}
  for(const [index,row] of observation.attachment.rows.entries()){
    const market=markets[row.marketLabel??'']
    const identity=JSON.stringify([row.symbol,market,observation.currency])
    if(!market||!row.symbol||row.total.value===null||identities.has(identity))return null
    identities.add(identity)
    rows.push({section:'holdings',sheet:'已收持仓材料',rowIndex:index+1,fields:{
      symbol:row.symbol,market,currency:observation.currency,
      quantity:row.total.value,sellableQuantity:row.sellable.value,frozenQuantity:row.frozen.value,costAmount:row.costAmount.value,
    }})
  }
  if(!rows.length)return null
  rows.push({section:'cash',sheet:'已收账户材料',rowIndex:1,fields:{availableAmount:observation.cash.available.value,
    frozenAmount:observation.cash.frozen.value,inTransitAmount:observation.obligations.userStatement?.noInTransit===true?'0':null}})
  const parsed=intakeSchema.safeParse({accountId:observation.accountId,sourceKind:'capture_extraction',
    sourceRef:`fixed-material:${observation.sourceSetSha256};new-platform-identifiers`,sourceSha256:observation.sourceSetSha256,
    accountGroup:observation.accountGroup,currency:observation.currency,asOf:observation.attachment.factAtBasis.factAt,rows})
  return parsed.success?parsed.data:null
}

export function bindPlatformUseCases(runtime: PlatformRuntime, principal: PlatformPrincipal) {
  const application = (accountId?: string, write = false) => {
    if (runtime.application) return runtime.application
    if (accountId !== undefined) authorizePlatformAccount(principal, accountId, write)
    else if (!principal.scopes.has(write ? 'platform:write' : 'platform:read')) fail('MCP_SCOPE_REQUIRED')
    return fail('PLATFORM_STORAGE_NOT_READY')
  }
  return {
    capabilities: async () => platformCapabilities(runtime, principal),
    getDataOperations:async(accountId:string)=>{
      authorizePlatformAccount(principal,accountId)
      return platformDataOperations(principal.principalId,accountId,runtime.application!==null,principal.scopes.has('platform:write'))
    },
    getOperationAudit:(query:unknown)=>application(accountFrom(query)).getOperationAudit(principal,query),
    getTransitionWorkspaces: async () => {
      if (runtime.application) return runtime.application.getTransitionWorkspaces(principal)
      if (!principal.scopes.has('platform:read')) fail('MCP_SCOPE_REQUIRED')
      return { ...projectTransitionWorkspaces(principal.principalId, principal.accountIds,
        (runtime.sources?.planning.accountBindings ?? []).filter(row => row.validUntil > (runtime.clock?.() ?? new Date()).getTime()),
        [], runtime.sources?.planning.knownAccounts?.get(principal.principalId) ?? principal.accountIds),
        principalId: principal.principalId, executionBoundary }
    },
    getTransition: (accountId: string) => application(accountId).getTransition(principal, accountId),
    getTransitionHistory: (accountId: string, kind: string, limit?: number, cursor?: string | null, entityId?: string) =>
      application(accountId).getTransitionHistory(principal, accountId, kind, limit, cursor, entityId),
    getObservations: async (accountId: string) => {
      authorizePlatformAccount(principal, accountId)
      if (!runtime.sources) fail('OBSERVATION_SOURCE_UNAVAILABLE')
      const now=(runtime.clock??(()=>new Date()))()
      const result=getObservations(runtime.sources,()=>now,principal,accountId)
      const factsIntakeDraft=projectMaterialIntake(runtime,principal,result.observation,now)
      return {...result,factsIntakeDraft,factsIntakeValidUntil:factsIntakeDraft?new Date(materialIntakeValidUntil(runtime,principal,accountId,now)!).toISOString():null}
    },
    getContextV2: (accountId: string, instanceId?: string) => application(accountId).getContextV2(principal, accountId, instanceId),
    getPerformanceV2: (query: unknown) => application(accountFrom(query)).getPerformanceV2(principal, query),
    getHistoryV2: (accountId: string, instanceId: string, limit?: number, cursor?: string | null) =>
      application(accountId).getHistoryV2(principal, accountId, instanceId, limit, cursor),
    getAccountHistoryV2: (accountId: string, kind: 'assignment' | 'holding', limit?: number, cursor?: string | null, instanceId?: string) =>
      application(accountId).getAccountHistoryV2(principal, accountId, kind, limit, cursor, instanceId),
    getRunV2: (accountId: string, instanceId: string, runId: string) => application(accountId).getRunV2(principal, accountId, instanceId, runId),
    prepareIntake: (input: unknown) => application(accountFrom(input)).prepareIntake(principal, input),
    prepareCapture: (input: unknown, via: 'api' | 'mcp', signal?: AbortSignal) =>
      application(accountFrom(input)).prepareCapture(principal, input, via, signal),
    mutate: (input: unknown) => application(accountFrom(input), true).mutate(principal, input),
  }
}

function accountFrom(input: unknown) {
  const id = (input as { accountId?: unknown } | null)?.accountId
  return typeof id === 'string' ? id : undefined
}

export type PlatformUseCases = ReturnType<typeof bindPlatformUseCases>
