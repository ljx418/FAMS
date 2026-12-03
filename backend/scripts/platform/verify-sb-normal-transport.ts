import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mock } from 'node:test'
import type { PortfolioMcpPrincipal } from '../../src/services/mcp/portfolioMcpAuthService.js'

const principalId = 'synthetic-transport-principal'
const accountId = 'synthetic-transport-account'
const bearer = 'synthetic-transport-bearer'
const instanceId = 'synthetic-transport-instance'
const scopeMismatch = { message: 'PLATFORM_STDIO_SCOPE_MISMATCH' }

async function verifyStdio(checks: string[]) {
  const { executionBoundary } = await import('../../src/platform/account-context/contracts.js')
  const { imageDigest, captureLimits } = await import('../../src/platform/account-context/capture.js')
  const { prepareFactsIntake } = await import('../../src/platform/account-context/intake.js')
  const { emptyContext } = await import('../../src/platform/account-context/repository.js')
  const { createNormalStdioProxy } = await import('../../src/platform/account-context/normalStdioProxy.js')

  const now = new Date('2026-01-02T00:00:00.000Z')
  const time = new Date(now.getTime() - 60_000).toISOString()
  const syntheticImage = Buffer.from([255, 216, 255, 224, 0, 2, 255, 217])
  const imageSha256 = imageDigest(syntheticImage)
  const extractorId = 'synthetic-transport-extractor'
  const source = { accountId, accountGroup: 'alipay' as const, currency: 'CNY' as const, asOf: time }
  const intake = {
    ...source, sourceKind: 'excel' as const, sourceRef: 'synthetic://transport/excel', sourceSha256: 'a'.repeat(64),
    rows: [
      { section: 'holdings', sheet: 'synthetic', rowIndex: 1, fields: { quantity: 'unknown' } },
      { section: 'orders', sheet: 'synthetic', rowIndex: 2, fields: { status: 'unreviewed' } },
    ],
  }
  const capture = {
    ...source, sourceRef: 'synthetic://transport/capture', sourceSha256: imageSha256,
    imageBase64: syntheticImage.toString('base64'), mimeType: 'image/jpeg', extractorId,
    consent: { granted: true, imageSha256, extractorId },
  }
  const intakeResult = prepareFactsIntake(emptyContext(), principalId, intake, now)
  const captureFacts = prepareFactsIntake(emptyContext(), principalId, {
    ...source, sourceKind: 'capture_extraction', sourceRef: capture.sourceRef, sourceSha256: imageSha256,
    rows: [{ section: 'cash', sheet: 'synthetic', rowIndex: 1, fields: { availableAmount: '10' } }],
  }, now)
  const captureResult = {
    ...captureFacts, schemaVersion: 'fams.capture-preparation.v1', preparationKey: 'b'.repeat(64),
    baseRevision: 0, executionDrafts: [{
      rowIndex: 2, requiresExplicitEffectConfirmation: true, initialValues: {
        reservationId: null, legId: null, quantity: null, grossAmount: 'unreviewed', feeAmount: null,
        relatedFillId: null, evidenceRef: 'synthetic://transport/capture#execution:2',
      },
    }],
    extractor: {
      configured: true, extractorId, label: 'synthetic transport fixture', kind: 'synthetic_control',
      consentRequiredPerFile: true, apiMaxBytes: captureLimits.apiBytes, mcpMaxBytes: captureLimits.mcpBytes,
      timeoutMs: captureLimits.timeoutMs, privateImagePersistence: false,
    },
  }
  const capabilityResult = {
    schemaVersion: 'fams.platform-capabilities.v2', principalId, allowedAccounts: [accountId], writeEnabled: true,
    inputKind: 'synthetic_control', observationsEnabled: false, storageReady: true, performanceSeries: 'available',
    allowedStrategies: ['permanent_portfolio', 'industry_etf_rotation_cn'], executionBoundary,
  }
  const contextResult = { schemaVersion: 'fams.two-strategy.result.v2', principalId, accountId, instanceId, executionBoundary }
  const responses = new Map<string, { status: number; body: unknown }>()
  const setResponse = (method: string, endpoint: string, body: unknown, status = 200) =>
    responses.set(method + ' ' + endpoint, { status, body })
  setResponse('GET', 'capabilities', capabilityResult)
  setResponse('GET', 'context', contextResult)
  setResponse('POST', 'intake/prepare', intakeResult)
  setResponse('POST', 'capture/prepare', captureResult)

  const routePrefix = '/api/v1/platform-workflow/v2/'
  const server = createServer((request, response) => {
    request.resume()
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    const entry = path.startsWith(routePrefix) && request.headers.authorization === 'Bearer ' + bearer
      ? responses.get(request.method + ' ' + path.slice(routePrefix.length)) : undefined
    response.writeHead(entry?.status ?? 404, { 'content-type': 'application/json' })
    response.end(JSON.stringify(entry?.body ?? { code: 'SYNTHETIC_FIXTURE_ROUTE_MISSING' }))
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    const address = server.address()
    assert(address && typeof address !== 'string')
    const binding = { base: 'http://127.0.0.1:' + address.port, bearer, expectedPrincipalId: principalId, accounts: [accountId], write: true }
    const proxy = await createNormalStdioProxy(binding)
    const prepareIntake = () => proxy.prepareIntake(intake)
    const prepareCapture = () => proxy.prepareCapture(capture, 'mcp')

    assert.deepEqual(await prepareIntake(), intakeResult)
    checks.push('synthetic-stdio-intake-original-incomplete-draft')
    assert.deepEqual(await prepareCapture(), captureResult)
    checks.push('synthetic-stdio-capture-original-facts-and-execution-drafts')
    const executionOnly = { ...captureResult, snapshotDraft: null, issues: [] }
    setResponse('POST', 'capture/prepare', executionOnly)
    assert.deepEqual(await prepareCapture(), executionOnly)
    checks.push('synthetic-stdio-capture-execution-only')

    for (const { endpoint, valid, call } of [
      { endpoint: 'intake/prepare', valid: intakeResult, call: prepareIntake },
      { endpoint: 'capture/prepare', valid: captureResult, call: prepareCapture },
    ]) {
      for (const [name, changes] of [
        ['schema', { schemaVersion: contextResult.schemaVersion }],
        ['account', { accountId: 'synthetic-other-account' }],
        ['principal', { principalId: 'synthetic-other-principal' }],
        ['read-only', { readOnly: false }],
        ['qualification', { planningQualificationGranted: true }],
        ['missing-qualification', { planningQualificationGranted: undefined }],
        ['original-fields', { sourceSha256: 'malformed' }],
        ['draft-account', { snapshotDraft: { ...valid.snapshotDraft, accountId: 'synthetic-other-account' } }],
        ['draft-principal', { snapshotDraft: { ...valid.snapshotDraft, principalId: 'synthetic-other-principal' } }],
      ] as const) {
        setResponse('POST', endpoint, { ...valid, ...changes })
        await assert.rejects(call, scopeMismatch)
        checks.push('synthetic-stdio-' + endpoint.split('/')[0] + '-reject-' + name)
      }
    }
    setResponse('POST', 'capture/prepare', { ...captureResult, executionDrafts: [{
      ...captureResult.executionDrafts[0], requiresExplicitEffectConfirmation: false,
    }] })
    await assert.rejects(prepareCapture, scopeMismatch)
    checks.push('synthetic-stdio-capture-reject-missing-explicit-effect-confirmation')
    setResponse('POST', 'capture/prepare', { code: 'CAPTURE_NOT_CONFIGURED' }, 503)
    await assert.rejects(prepareCapture, { message: 'CAPTURE_NOT_CONFIGURED' })
    checks.push('synthetic-stdio-capture-explicitly-unavailable')

    assert.deepEqual(await proxy.getContextV2(accountId, instanceId), contextResult)
    checks.push('synthetic-stdio-business-envelope-original')
    for(const [endpoint,method,call] of [
      ['context','GET',()=>proxy.getContextV2(accountId,instanceId)],
      ['history','GET',()=>proxy.getHistoryV2(accountId,instanceId,20,null)],
      ['history/synthetic-run','GET',()=>proxy.getRunV2(accountId,instanceId,'synthetic-run')],
      ['actions','POST',()=>proxy.mutate({accountId,instanceId})],
      ['account-history','GET',()=>proxy.getAccountHistoryV2(accountId,'assignment',20,null,instanceId)],
    ] as const){
      setResponse(method,endpoint,contextResult)
      assert.deepEqual(await call(),contextResult)
      for(const wrongInstance of ['synthetic-other-instance',null,undefined]){
        setResponse(method,endpoint,{...contextResult,instanceId:wrongInstance})
        await assert.rejects(call,scopeMismatch)
      }
      checks.push('synthetic-stdio-reject-wrong-instance-'+endpoint)
    }
    setResponse('GET','context',{...contextResult,instanceId:null})
    assert.deepEqual(await proxy.getContextV2(accountId),{...contextResult,instanceId:null})
    setResponse('GET','context',contextResult)
    const readonlyProxy=await createNormalStdioProxy({...binding,write:false})
    setResponse('GET','context',{...contextResult,platformState:{policyConfigurationAvailable:true}})
    setResponse('GET','observations',{schemaVersion:'fams.sb-account-observation.v1',principalId,accountId,
      status:'succeeded',readOnly:true,observation:null,factsIntakeDraft:{syntheticPreparedFacts:true},executionBoundary})
    assert.equal((await readonlyProxy.capabilities()).writeEnabled,false)
    assert.equal(((await readonlyProxy.getContextV2(accountId,instanceId)) as any).platformState.policyConfigurationAvailable,false)
    assert.equal(((await proxy.getContextV2(accountId,instanceId)) as any).platformState.policyConfigurationAvailable,true)
    assert.equal((await readonlyProxy.getObservations(accountId) as any).factsIntakeDraft,null)
    assert.notEqual((await proxy.getObservations(accountId) as any).factsIntakeDraft,null)
    await assert.rejects(()=>readonlyProxy.mutate({accountId,instanceId}),{message:'MCP_SCOPE_REQUIRED'})
    checks.push('synthetic-stdio-readonly-binding-with-write-bearer-projects-no-write-preparation-or-policy-capability')
    setResponse('GET', 'context', { ...contextResult, schemaVersion: capabilityResult.schemaVersion })
    await assert.rejects(() => proxy.getContextV2(accountId, instanceId), scopeMismatch)
    checks.push('synthetic-stdio-business-reject-wrong-endpoint-schema')
    for (const lock of Object.keys(executionBoundary)) {
      setResponse('GET', 'context', { ...contextResult, executionBoundary: { ...executionBoundary, [lock]: true } })
      await assert.rejects(() => proxy.getContextV2(accountId, instanceId), scopeMismatch)
      checks.push('synthetic-stdio-business-reject-' + lock)
    }
    setResponse('GET', 'context', { ...contextResult, executionBoundary: undefined })
    await assert.rejects(() => proxy.getContextV2(accountId, instanceId), scopeMismatch)
    checks.push('synthetic-stdio-business-reject-missing-execution-boundary')
    setResponse('GET', 'capabilities', { ...capabilityResult, principalId: 'synthetic-other-principal' })
    await assert.rejects(() => createNormalStdioProxy(binding), scopeMismatch)
    await assert.rejects(() => proxy.getContextV2(accountId, instanceId), scopeMismatch)
    checks.push('synthetic-stdio-capability-principal-fails-closed')
    setResponse('GET', 'capabilities', { ...capabilityResult, allowedAccounts: ['synthetic-other-account'] })
    await assert.rejects(() => createNormalStdioProxy(binding), scopeMismatch)
    checks.push('synthetic-stdio-capability-account-set-fails-closed')
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
    }
  }
}

async function verifyHttpAuthentication(checks: string[]) {
  const { default: Fastify } = await import('fastify')
  const { publicPortfolioMcpHttpRouter } = await import('../../src/mcp/portfolioHttp.js')
  const { portfolioMcpAuthService } = await import('../../src/services/mcp/portfolioMcpAuthService.js')
  const { PortfolioMcpOAuthError, portfolioMcpOAuthService } = await import('../../src/services/mcp/portfolioMcpOAuthService.js')
  const app = Fastify()
  const restorers: Array<() => void> = []
  const metadata = 'https://synthetic.invalid/.well-known/oauth-protected-resource/mcp'
  const marker = 'synthetic-only-internal-detail'
  let failure: Error | null = null
  try {
    const authenticate = async (header: string | undefined, verifyOnly?: boolean): Promise<PortfolioMcpPrincipal> => {
      assert.equal(header, 'Bearer ' + bearer)
      assert.equal(verifyOnly, true)
      if (failure) throw failure
      return {
        subject: 'synthetic-transport-subject', userId: principalId, scopes: new Set(),
        transport: 'streamable_http', authType: 'local_opaque_token',
      }
    }
    const auth = mock.method(portfolioMcpAuthService, 'authenticateHttpBearer', authenticate)
    restorers.push(() => auth.mock.restore())
    const rateLimit = mock.method(portfolioMcpAuthService, 'assertRateLimit', () => {
      throw Error('MCP_RATE_LIMIT_EXCEEDED')
    })
    restorers.push(() => rateLimit.mock.restore())
    const oauthConfig = mock.method(portfolioMcpOAuthService, 'config', () => ({
      enabled: true, publicBaseUrl: 'https://synthetic.invalid', resourceUrl: 'https://synthetic.invalid/mcp',
      resourceMetadataUrl: metadata, issuer: null, audience: null, jwksUri: null,
      userIdClaim: 'synthetic-user', scopeClaim: 'synthetic-scope', allowedOrigins: [],
    }))
    restorers.push(() => oauthConfig.mock.restore())

    await app.register(publicPortfolioMcpHttpRouter, {
      prefix: '/mcp',
      platform: { runtime: { application: null }, forMcp: () => undefined },
    })
    const cases = [
      { name: 'unexpected-driver-error', error: Error(marker + ' /synthetic/path SELECT synthetic_fixture'), status: 500,
        message: 'MCP_AUTHENTICATION_UNAVAILABLE' },
      { name: 'bearer-invalid', error: Error('MCP_BEARER_TOKEN_INVALID'), status: 401,
        message: 'MCP_BEARER_TOKEN_INVALID', challenge: 'invalid_token' },
      { name: 'oauth-invalid', error: new PortfolioMcpOAuthError('MCP_OAUTH_TOKEN_INVALID', 401, 'invalid_token'),
        status: 401, message: 'MCP_OAUTH_TOKEN_INVALID', challenge: 'invalid_token' },
      { name: 'oauth-scope', error: new PortfolioMcpOAuthError('MCP_OAUTH_INSUFFICIENT_SCOPE', 403, 'insufficient_scope'),
        status: 403, message: 'MCP_OAUTH_INSUFFICIENT_SCOPE', challenge: 'insufficient_scope' },
      { name: 'oauth-unavailable', error: new PortfolioMcpOAuthError('MCP_OAUTH_JWKS_UNAVAILABLE', 503, 'server_error'),
        status: 503, message: 'MCP_OAUTH_JWKS_UNAVAILABLE' },
      { name: 'rate-limit', error: null, status: 429, message: 'MCP_RATE_LIMIT_EXCEEDED' },
    ]
    for (const scenario of cases) {
      failure = scenario.error
      const response = await app.inject({
        method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      })
      assert.equal(response.statusCode, scenario.status)
      assert.deepEqual(response.json(), { jsonrpc: '2.0', id: null, error: { code: -32002, message: scenario.message } })
      assert.equal(response.headers['www-authenticate'], scenario.challenge
        ? 'Bearer error="' + scenario.challenge + '" resource_metadata="' + metadata + '" scope="portfolio:read"'
        : undefined)
      assert(!response.body.includes(marker))
      checks.push('synthetic-http-' + scenario.name)
    }
    assert.equal(auth.mock.callCount(), cases.length)
    assert.equal(rateLimit.mock.callCount(), 1)
  } finally {
    try { await app.close() }
    finally { for (const restore of restorers.reverse()) restore() }
  }
}

export async function verifyNormalTransportControls(): Promise<{ checks: string[] }> {
  if (process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1')
    throw Error('ISOLATION_REQUIRED')
  const checks: string[] = []
  await verifyStdio(checks)
  await verifyHttpAuthentication(checks)
  return { checks }
}

export async function verifyNormalStdioControls():Promise<{checks:string[]}>{
  if(process.env.FAMS_PLATFORM_CANDIDATE!=='1'||process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED')
  const checks:string[]=[]
  await verifyStdio(checks)
  return {checks}
}
