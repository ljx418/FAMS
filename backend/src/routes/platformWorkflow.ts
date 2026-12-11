import Fastify, { type FastifyInstance } from 'fastify'
import { z } from 'zod'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { installPlatformEntryGuard, type PlatformEntryPolicy } from '../platform/account-context/entryGuard.js'
import { createTwoStrategyMcpServer } from '../platform/account-context/mcpServer.js'
import { captureLimits } from '../platform/account-context/capture.js'
import { parseStrictJson, mutationSchema, idSchema,executionBoundary } from '../platform/account-context/contracts.js'
import { authorizePlatformAccount } from '../platform/account-context/accountObservations.js'
import { bindPlatformUseCases, type PlatformRuntime } from '../platform/account-context/platformUseCases.js'
import {installOperationDiagnostics,operationRefused,validatedOperation} from '../platform/account-context/operationDiagnostics.js'
import {operationAuditQuerySchema} from '../platform/account-context/operationAudit.js'
import { type PlatformPrincipal, type TwoStrategyApplicationService } from '../services/investment-workflow/twoStrategyApplicationService.js'

export async function registerPlatformWorkflow(app: FastifyInstance, application: TwoStrategyApplicationService | null,
  grants: ReadonlyMap<string, PlatformPrincipal>,entryPolicy?:PlatformEntryPolicy, options?: {
    runtime: PlatformRuntime; candidateMcp?: boolean
  }) {
  await app.register(async child => registerScopedRoutes(child, { application, ...options?.runtime }, grants, entryPolicy, options?.candidateMcp ?? !options))
}

async function registerScopedRoutes(app: FastifyInstance, runtime: PlatformRuntime,
  grants: ReadonlyMap<string, PlatformPrincipal>,entryPolicy:PlatformEntryPolicy | undefined, candidateMcp: boolean) {
  const application = runtime.application!
  installOperationDiagnostics(app)
  const principal = installPlatformEntryGuard(app, grants,entryPolicy)
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    try { done(null, parseStrictJson(String(body))) } catch (error) { done(error as Error, undefined) }
  })
  const config = { platformAction: 'two-strategy' }
  const port = (request: Parameters<typeof principal>[0]) => bindPlatformUseCases(runtime, principal(request))
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.url ?? ''
    if(route==='/api/v1/platform-workflow/v2/operation-audit')operationAuditQuerySchema.parse(request.query)
    if (application || route.endsWith('/capabilities') || route.endsWith('/data-operations') || route.endsWith('/observations') || route.endsWith('/transition-workspaces') || route.endsWith('/session/logout')
      ||(route.endsWith('/session/local')&&entryPolicy?.startLocalSession) || route === '/mcp') return
    const p = principal(request)
    const accountId = (request.query as { accountId?: string })?.accountId ?? (request.body as { accountId?: string } | null)?.accountId
    const write = route.endsWith('/actions')
    if (accountId !== undefined) authorizePlatformAccount(p, accountId, write)
    else if (!p.scopes.has(write ? 'platform:write' : 'platform:read')) throw Error('MCP_SCOPE_REQUIRED')
    operationRefused(request,'PLATFORM_STORAGE_NOT_READY')
    return reply.header('Cache-Control', 'no-store').code(503).send({ code: 'PLATFORM_STORAGE_NOT_READY', retryable: false })
  })
  app.get('/api/v1/platform-workflow/v2/capabilities', { config }, async request => {
    return port(request).capabilities()
  })
  app.get('/api/v1/platform-workflow/v2/data-operations',{config},async request=>{
    const q=z.object({accountId:idSchema}).strict().parse(request.query)
    return port(request).getDataOperations(q.accountId)
  })
  app.get('/api/v1/platform-workflow/v2/operation-audit',{config},async request=>port(request).getOperationAudit(request.query))
  app.get('/api/v1/platform-workflow/v2/transition-workspaces', { config }, async request => {
    z.object({}).strict().parse(request.query)
    return port(request).getTransitionWorkspaces()
  })
  app.get('/api/v1/platform-workflow/v2/transition', { config }, async request => {
    const q=z.object({accountId:idSchema}).strict().parse(request.query)
    return port(request).getTransition(q.accountId)
  })
  const transitionKind=z.enum(['policy','plan','decision','obligation','reconciliation'])
  app.get('/api/v1/platform-workflow/v2/transition-history', { config }, async request => {
    const q=z.object({accountId:idSchema,kind:transitionKind,limit:z.coerce.number().int().min(1).max(100).optional(),
      cursor:z.string().min(1).max(4096).optional()}).strict().parse(request.query)
    return port(request).getTransitionHistory(q.accountId,q.kind,q.limit,q.cursor)
  })
  app.get('/api/v1/platform-workflow/v2/transition-history/:id', { config }, async request => {
    const q=z.object({accountId:idSchema,kind:transitionKind}).strict().parse(request.query)
    const p=z.object({id:idSchema}).strict().parse(request.params)
    return port(request).getTransitionHistory(q.accountId,q.kind,undefined,undefined,p.id)
  })
  app.post('/api/v1/platform-workflow/v2/session/logout',{config},async(request,reply)=>{
    const user=principal(request)
    if(!user.scopes.has('platform:read'))throw Error('MCP_SCOPE_REQUIRED')
    entryPolicy?.logoutSession?.(request,reply)
    return {schemaVersion:'fams.platform-session.v1',status:'signed_out',executionBoundary}
  })
  app.post('/api/v1/platform-workflow/v2/session/local',{config,bodyLimit:256},async(request,reply)=>{
    if(!entryPolicy?.startLocalSession){operationRefused(request,'LOCAL_SESSION_NOT_CONFIGURED');return reply.code(404).send({code:'LOCAL_SESSION_NOT_CONFIGURED'})}
    if(!request.body||typeof request.body!=='object'||Array.isArray(request.body)||Object.keys(request.body).length)throw Error('PLATFORM_REQUEST_INVALID')
    if(!entryPolicy.startLocalSession(request,reply))return reply
    return {schemaVersion:'fams.platform-session.v1',status:'connected',executionBoundary}
  })
  app.get('/api/v1/platform-workflow/v2/observations', { config }, async (request, reply) => {
    const query = request.query as Record<string, unknown>
    reply.header('Cache-Control', 'no-store')
    const id = idSchema.safeParse(query.accountId)
    if (!id.success || Object.keys(query).length !== 1) return reply.code(400).send({ code: 'OBSERVATION_QUERY_INVALID' })
    return port(request).getObservations(id.data)
  })
  app.get('/api/v1/platform-workflow/v2/context', { config }, async request => {
    const q = request.query as any
    return application.getContextV2(principal(request), String(q.accountId ?? ''), q.instanceId)
  })
  app.get('/api/v1/platform-workflow/v2/performance',{config},async request=>
    application.getPerformanceV2(principal(request),request.query))
  app.post('/api/v1/platform-workflow/v2/intake/prepare', { config, bodyLimit: 1048576 }, async request =>
    application.prepareIntake(principal(request), request.body))
  app.post('/api/v1/platform-workflow/v2/capture/prepare',{config,bodyLimit:captureLimits.jsonBytes},async(request,reply)=>{
    const controller=new AbortController(),abort=()=>controller.abort()
    const disconnected=()=>{if(!reply.raw.writableEnded)abort()}
    request.raw.once('aborted',abort);reply.raw.once('close',disconnected)
    try{return await application.prepareCapture(principal(request),request.body,'api',controller.signal)}
    finally{request.raw.removeListener('aborted',abort);reply.raw.removeListener('close',disconnected)}
  })
  app.get('/api/v1/platform-workflow/v2/readiness', { config }, async request => {
    const q = request.query as any
    if (!q.instanceId) throw Error('INSTANCE_REQUIRED')
    return application.getContextV2(principal(request), String(q.accountId ?? ''), String(q.instanceId))
  })
  app.get('/api/v1/platform-workflow/v2/history', { config }, async request => {
    const q = request.query as any
    if (!q.instanceId) throw Error('INSTANCE_REQUIRED')
    return application.getHistoryV2(principal(request), String(q.accountId ?? ''), String(q.instanceId), q.limit === undefined ? 20 : Number(q.limit), q.cursor ?? null)
  })
  app.get('/api/v1/platform-workflow/v2/history/:id', { config }, async request => {
    const q = request.query as any
    if (!q.instanceId) throw Error('INSTANCE_REQUIRED')
    return application.getRunV2(principal(request), String(q.accountId ?? ''), String(q.instanceId), String((request.params as any).id))
  })
  app.post('/api/v1/platform-workflow/v2/actions', { config, bodyLimit: 1048576 }, async request => {
    if ((request.body as any)?.schemaVersion !== 'fams.account-command.v2') throw Error('SCHEMA_VERSION_REQUIRED')
    return application.mutate(principal(request), request.body,value=>validatedOperation(request,value))
  })
  app.get('/api/v1/platform-workflow/v2/account-history', { config }, async request => {
    const q=request.query as any
    return application.getAccountHistoryV2(principal(request),String(q.accountId??''),q.kind,q.limit===undefined?20:Number(q.limit),q.cursor??null,q.instanceId)
  })
  app.get('/api/v1/platform-workflow/accounts', { config }, async request => {
    return application.getAccountsV1(principal(request))
  })
  app.get('/api/v1/platform-workflow/context', { config }, async request => application.getContext(principal(request), String((request.query as any).accountId ?? '')))
  app.get('/api/v1/platform-workflow/readiness', { config }, async request => application.getReadiness(principal(request), String((request.query as any).accountId ?? '')))
  app.get('/api/v1/platform-workflow/history', { config }, async request => {
    const query = request.query as any
    return application.getHistory(principal(request), String(query.accountId ?? ''), query.limit === undefined ? 20 : Number(query.limit), query.cursor ?? null)
  })
  app.get('/api/v1/platform-workflow/history/:id', { config }, async request => application.getRun(principal(request), String((request.query as any).accountId ?? ''), String((request.params as any).id)))
  app.post('/api/v1/platform-workflow/actions', { config, bodyLimit: 1048576 }, async request => application.mutate(principal(request), mutationSchema.parse(request.body),value=>validatedOperation(request,value)))
  if (candidateMcp) {
  app.post('/mcp', { config, bodyLimit: 1048576 }, async (request, reply) => {
    const server = createTwoStrategyMcpServer(principal(request), runtime.application, runtime)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    reply.hijack()
    reply.raw.on('close', () => { void transport.close(); void server.close() })
    await transport.handleRequest(request.raw, reply.raw, request.body)
  })
  app.get('/mcp',{config},async(_request,reply)=>reply.header('Allow','POST').code(405).send({code:'STATELESS_MCP_POST_REQUIRED'}))
  app.delete('/mcp',{config},async(_request,reply)=>reply.header('Allow','POST').code(405).send({code:'STATELESS_MCP_POST_REQUIRED'}))
  }
  app.setErrorHandler((error, request, reply) => {
    const message = error instanceof Error ? error.message : ''
    const code = /^[A-Z][A-Z0-9_]+$/.test(message) ? message : 'PLATFORM_REQUEST_INVALID'
    operationRefused(request,code)
    reply.code(code.includes('SCOPE') || code === 'ACCOUNT_MISMATCH' ? 403 : code.includes('NOT_FOUND') ? 404
      : code === 'PLATFORM_STORAGE_NOT_READY' ? 503 : 409).send({ code, message: code, retryable: code==='ACCOUNT_WRITE_CONFLICT' })
  })
}

export async function createPlatformCandidate(options: {
  application: TwoStrategyApplicationService; grants: ReadonlyMap<string, PlatformPrincipal>;
  frontendRoot?: string; browserToken?: string
}) {
  if (process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1') throw Error('ISOLATION_REQUIRED')
  const app = Fastify({ logger: false })
  await registerPlatformWorkflow(app, options.application, options.grants)
  servePlatformCandidateFrontend(app, options.frontendRoot, options.browserToken)
  app.addHook('onClose', async () => options.application.close())
  return app
}

export function servePlatformCandidateFrontend(app: FastifyInstance, frontendRoot?: string, browserToken?: string) {
  if (process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1') throw Error('ISOLATION_REQUIRED')
  if (frontendRoot) {
    const root = resolve(frontendRoot)
    if (!root.startsWith('/work/')) throw Error('CANDIDATE_STATIC_ROOT_REFUSED')
    app.get('/*', async (request, reply) => {
      const route = decodeURIComponent(request.url.split('?')[0])
      let filename = resolve(root, `.${route === '/' ? '/index.html' : route}`)
      if (!filename.startsWith(`${root}/`)) return reply.code(404).send()
      if (!extname(filename)) filename = resolve(root, 'index.html')
      const content = await readFile(filename)
      const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }
      reply.header('Content-Type', mime[extname(filename)] ?? 'application/octet-stream')
      reply.header('Cache-Control', 'no-store')
      reply.header('X-Content-Type-Options', 'nosniff')
      if (extname(filename) === '.html' && browserToken) reply.header('Set-Cookie', `fams_candidate=${browserToken}; Path=/; HttpOnly; SameSite=Strict`)
      return reply.send(content)
    })
  }
}
