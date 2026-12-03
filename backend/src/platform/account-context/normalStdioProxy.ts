import { z } from 'zod'
import { parseControlJson } from '../strategy-release/validate.js'
import { dateTimeSchema, decimalSchema, executionBoundary, fail, hashSchema, idSchema } from './contracts.js'
import { captureSchema, decodeCapture } from './capture.js'
import type { PlatformUseCases } from './platformUseCases.js'

export type StdioBinding = {
  base: string
  bearer: string
  expectedPrincipalId: string
  accounts: readonly string[]
  write: boolean
}
const diagnosticIds=new WeakMap<object,string>()
export const normalStdioRequestIdOf=(value:object)=>diagnosticIds.get(value)??null
type Endpoint = 'capabilities' | 'observations' | 'context' | 'performance' | 'history' | 'account-history'
  | 'operation-audit' | 'data-operations'
  | 'intake/prepare' | 'capture/prepare' | 'actions' | `history/${string}`
  | 'transition' | 'transition-workspaces' | 'transition-history' | `transition-history/${string}`

const resultVersion = 'fams.two-strategy.result.v2'
const responseVersions = {
  'operation-audit':'fams.platform-operation-audit.v1',
  'data-operations':'fams.platform-data-operations.v1',
  capabilities: 'fams.platform-capabilities.v2',
  observations: 'fams.sb-account-observation.v1',
  context: resultVersion,
  performance: 'fams.platform-performance.v1',
  history: resultVersion,
  'account-history': resultVersion,
  'intake/prepare': 'fams.facts-intake.v1',
  'capture/prepare': 'fams.capture-preparation.v1',
  actions: resultVersion,
  transition: 'fams.account-transition.v1',
  'transition-workspaces': 'fams.transition-workspaces.v1',
  'transition-history': 'fams.transition-history.v1',
} as const

const draftDecimal = decimalSchema.nullable()
// A preparation keeps incomplete holdings and orders for review before snapshot confirmation.
const snapshotDraftSchema = z.object({
  schemaVersion: z.literal('fams.account-snapshot.v1'),
  snapshotId: idSchema,
  principalId: idSchema,
  accountId: idSchema,
  accountGroup: z.enum(['alipay', 'tonghuashun']),
  currency: z.enum(['CNY', 'USD', 'HKD']),
  asOf: dateTimeSchema,
  recordedAt: dateTimeSchema,
  sourceSetSha256: hashSchema,
  holdings: z.array(z.object({
    holdingId: z.string(), version: z.number().int().positive(), assetId: z.string(), symbol: z.string(),
    market: z.string(), currency: z.string(), quantity: draftDecimal, sellableQuantity: draftDecimal,
    frozenQuantity: draftDecimal, costAmount: draftDecimal, sourceRef: z.string(), asOf: dateTimeSchema,
  }).strict()),
  cash: z.object({
    availableAmount: draftDecimal, frozenAmount: draftDecimal, inTransitAmount: draftDecimal,
    asOf: dateTimeSchema, sourceRef: z.string(),
  }).strict(),
  pendingOrders: z.array(z.object({
    orderId: z.string(), holdingId: z.string(), direction: z.string().nullable(), status: z.string().nullable(),
    quantity: draftDecimal, amount: draftDecimal,
  }).strict()),
  confirmedInputReceiptRef: z.null(),
}).strict()

const preparationSchema = z.object({
  principalId: idSchema,
  accountId: idSchema,
  readOnly: z.literal(true),
  planningQualificationGranted: z.literal(false),
  sourceRef: z.string().min(1).max(2048),
  sourceSha256: hashSchema,
  issues: z.array(z.object({ row: z.string(), field: z.string(), code: z.string() }).strict()),
})
const intakeResponseSchema = preparationSchema.extend({
  schemaVersion: z.literal(responseVersions['intake/prepare']),
  sourceKind: z.enum(['excel', 'capture_extraction', 'csv']),
  snapshotDraft: snapshotDraftSchema,
}).strict()
const captureResponseSchema = preparationSchema.extend({
  schemaVersion: z.literal(responseVersions['capture/prepare']),
  sourceKind: z.literal('capture_extraction'),
  snapshotDraft: snapshotDraftSchema.nullable(),
  preparationKey: hashSchema,
  executionDrafts: z.array(z.object({
    rowIndex: z.number().int().positive(),
    initialValues: z.object({
      reservationId: z.string().nullable(), legId: z.string().nullable(), brokerExecutionId: z.string().optional(),
      instrumentId: z.string().optional(), eventType: z.enum(['submitted', 'fill', 'cancel', 'settled']).optional(),
      direction: z.enum(['buy', 'sell']).optional(), quantity: z.string().nullable(),
      grossAmount: z.string().nullable(), feeAmount: z.string().nullable(), occurredAt: z.string().optional(),
      relatedFillId: z.string().nullable(), evidenceRef: z.string().min(1),
    }).strict(),
    requiresExplicitEffectConfirmation: z.literal(true),
  }).strict()),
  extractor: z.object({
    configured: z.literal(true), extractorId: idSchema, label: z.string().min(1).max(200),
    kind: z.enum(['local', 'cloud', 'synthetic_control']), consentRequiredPerFile: z.literal(true),
    apiMaxBytes: z.number().int().positive(), mcpMaxBytes: z.number().int().positive(),
    timeoutMs: z.number().int().positive(), privateImagePersistence: z.literal(false),
  }).strict(),
  baseRevision: z.number().int().nonnegative(),
}).strict()

function validateResponseScope(endpoint: Endpoint, result: Record<string, unknown>, principalId: string, account: unknown, instance: unknown) {
  const version = endpoint.startsWith('history/') ? resultVersion : endpoint.startsWith('transition-history/')
    ? responseVersions['transition-history'] : responseVersions[endpoint as keyof typeof responseVersions]
  if (!result || result.schemaVersion !== version || result.principalId !== principalId
    || (account !== undefined && result.accountId !== account)) fail('PLATFORM_STDIO_SCOPE_MISMATCH')
  if ((['context','history','actions','account-history'] as string[]).includes(endpoint) || endpoint.startsWith('history/')) {
    if (result.instanceId !== (instance ?? null)) fail('PLATFORM_STDIO_SCOPE_MISMATCH')
  }
  if (endpoint === 'intake/prepare' || endpoint === 'capture/prepare') {
    const schema = endpoint === 'intake/prepare' ? intakeResponseSchema : captureResponseSchema
    const parsed = schema.safeParse(result)
    if (!parsed.success) fail('PLATFORM_STDIO_SCOPE_MISMATCH')
    const { snapshotDraft } = parsed.data
    if (snapshotDraft && (snapshotDraft.principalId !== principalId || snapshotDraft.accountId !== account
      || snapshotDraft.sourceSetSha256 !== parsed.data.sourceSha256)) fail('PLATFORM_STDIO_SCOPE_MISMATCH')
    return
  }
  if (Object.keys(executionBoundary).some(lock => (result.executionBoundary as Record<string, unknown> | null)?.[lock] !== false))
    fail('PLATFORM_STDIO_SCOPE_MISMATCH')
}

export async function createNormalStdioProxy(binding: StdioBinding): Promise<PlatformUseCases> {
  const base = new URL(binding.base)
  if (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/.test(binding.base)
    || !base.port || !/^[A-Za-z0-9._~-]{16,256}$/.test(binding.bearer)) fail('PLATFORM_STDIO_BINDING_INVALID')
  const principalId = idSchema.parse(binding.expectedPrincipalId)
  const accounts = new Set(binding.accounts.map(id => idSchema.parse(id)))
  if (!accounts.size || accounts.size !== binding.accounts.length) fail('PLATFORM_STDIO_BINDING_INVALID')
  const request = async <T>(endpoint: Endpoint, query?: Record<string, unknown>, body?: unknown, signal?: AbortSignal): Promise<T> => {
    const url = new URL('/api/v1/platform-workflow/v2/' + endpoint, base)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== null && value !== undefined) url.searchParams.set(key, String(value))
    }
    const timeout = AbortSignal.timeout(endpoint === 'capture/prepare' ? 65000 : 15000)
    let result: Record<string, unknown>
    let diagnosticId:string|null=null
    try {
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', cache: 'no-store',
        headers: { authorization: 'Bearer ' + binding.bearer, accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      diagnosticId=response.headers.get('X-FAMS-Request-Id')
      const chunks: Uint8Array[] = []
      let bytes = 0
      if (!response.body) fail('PLATFORM_STDIO_RESPONSE_INVALID')
      const stream = response.body.getReader()
      try {
        for (;;) {
          const { done, value } = await stream.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > 8 * 1024 * 1024) fail('PLATFORM_STDIO_RESPONSE_INVALID')
          chunks.push(value)
        }
      } finally { await stream.cancel().catch(() => undefined) }
      result = parseControlJson(Buffer.concat(chunks)) as Record<string, unknown>
      if (!response.ok) {
        const code = result?.code
        return fail(typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(code) ? code : 'PLATFORM_STDIO_REQUEST_REFUSED')
      }
    } catch (error) {
      if (error instanceof Error && /^[A-Z][A-Z0-9_]{1,79}$/.test(error.message)) throw error
      throw Error('PLATFORM_STDIO_REQUEST_UNAVAILABLE')
    }
    const account = query?.accountId ?? (body as { accountId?: unknown } | null)?.accountId
    const instance = query?.instanceId ?? (body as { instanceId?: unknown } | null)?.instanceId
    validateResponseScope(endpoint, result, principalId, account, instance)
    if(diagnosticId)diagnosticIds.set(result,diagnosticId)
    if(!binding.write){
      if(endpoint==='data-operations')result.writeEnabled=false
      if(result.platformState&&typeof result.platformState==='object'&&!Array.isArray(result.platformState))
        result.platformState={...result.platformState,policyConfigurationAvailable:false}
      if(Object.hasOwn(result,'factsIntakeDraft'))result.factsIntakeDraft=null
      if(Object.hasOwn(result,'factsIntakeValidUntil'))result.factsIntakeValidUntil=null
    }
    return result as T
  }
  const refreshCapabilities = async () => {
    const result = await request<Awaited<ReturnType<PlatformUseCases['capabilities']>>>('capabilities')
    if (typeof result.storageReady !== 'boolean' || typeof result.writeEnabled !== 'boolean'
      || !Array.isArray(result.allowedAccounts) || result.allowedAccounts.length !== accounts.size
      || new Set(result.allowedAccounts).size !== accounts.size || result.allowedAccounts.some(id => !accounts.has(id)))
      fail('PLATFORM_STDIO_SCOPE_MISMATCH')
    return { ...result, writeEnabled: binding.write && result.writeEnabled }
  }
  await refreshCapabilities()
  const checked = async <T>(accountId: unknown, work: () => Promise<T>, write = false) => {
    if (typeof accountId !== 'string' || !accounts.has(accountId)) fail('ACCOUNT_MISMATCH')
    const capabilities = await refreshCapabilities()
    if (write && !binding.write) fail('MCP_SCOPE_REQUIRED')
    if (write && !capabilities.storageReady) fail('PLATFORM_STORAGE_NOT_READY')
    if (write && !capabilities.writeEnabled) fail('MCP_SCOPE_REQUIRED')
    return work()
  }
  const bodyAccount = (value: unknown) => (value as { accountId?: unknown } | null)?.accountId
  return {
    capabilities: refreshCapabilities,
    getDataOperations:accountId=>checked(accountId,()=>request('data-operations',{accountId})),
    getOperationAudit:raw=>{
      const query=raw as Record<string,unknown>
      return checked(query?.accountId,()=>request('operation-audit',query))
    },
    getTransitionWorkspaces: async () => {
      const value=await request<Awaited<ReturnType<PlatformUseCases['getTransitionWorkspaces']>>>('transition-workspaces')
      for(const row of [...value.workspaces.flatMap(workspace=>workspace.accounts),...value.unclassifiedAccounts])
        if(!accounts.has(row.accountId))fail('PLATFORM_STDIO_SCOPE_MISMATCH')
      return value
    },
    getTransition: accountId => checked(accountId, () => request('transition', {accountId})),
    getTransitionHistory: (accountId,kind,limit,cursor,entityId) => checked(accountId, () => entityId===undefined
      ?request('transition-history',{accountId,kind,limit,cursor})
      :request(`transition-history/${encodeURIComponent(idSchema.parse(entityId))}`,{accountId,kind})),
    getObservations: accountId => checked(accountId, () => request('observations', { accountId })),
    getContextV2: (accountId, instanceId) => checked(accountId, () => request('context', { accountId, instanceId })),
    getPerformanceV2: raw => {
      const query = raw as Record<string, unknown>
      return checked(query?.accountId, () => request('performance', query))
    },
    getHistoryV2: (accountId, instanceId, limit, cursor) => checked(accountId, () => request('history', { accountId, instanceId, limit, cursor })),
    getAccountHistoryV2: (accountId, kind, limit, cursor, instanceId) =>
      checked(accountId, () => request('account-history', { accountId, kind, limit, cursor, instanceId })),
    getRunV2: (accountId, instanceId, runId) => checked(accountId, () => request(`history/${encodeURIComponent(idSchema.parse(runId))}`, { accountId, instanceId })),
    prepareIntake: body => checked(bodyAccount(body), () => request('intake/prepare', undefined, body)),
    prepareCapture: (body, _via, signal) => checked(bodyAccount(body), () => {
      decodeCapture(captureSchema.parse(body), 'mcp')
      return request('capture/prepare', undefined, body, signal)
    }),
    mutate: body => checked(bodyAccount(body), () => request('actions', undefined, body), true),
  }
}
