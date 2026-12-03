/**
 * Mainline integration — component and HTTP verification.
 *
 * Contract: FAMS mainline integration contract v1.1 and the R1 addendum.
 * Runner landing: backend/scripts/platform/verify-mainline-integration.ts
 *
 * Run inside the approved isolated profile:
 *   cd /repo/backend && node --import node_modules/tsx/dist/loader.mjs \
 *     scripts/platform/verify-mainline-integration.ts \
 *     --input-root /repo/docs/g1-input --repository-root /repo \
 *     --report /work/out/mainline-integration-component.json
 *
 * What this runner proves
 *  - the read-only identity surface of the in-process presentation host, over the real HTTP
 *    path of the host's own middleware (session bootstrap, Origin/Host, cookie, scope,
 *    warm-cache ordering, restart/revoke, unknown or write methods);
 *  - the read-back of the accepted research history from the admitted display inputs, after
 *    a valid session, so the source identity really reaches the page boundary;
 *  - the exact actual-performance authorisation: a grant belongs to one principal, one
 *    account, one currency and one version; the account summary right is required; the
 *    basket and the strategy are matched as a pair; an unapproved request never reaches
 *    the reader;
 *  - the pure actual-performance model with one positive and one falsifying control per
 *    critical invariant. Every control in the ACT group is explicitly synthetic: it never
 *    claims the real account positive (ACT-01) and it is never installed into the product.
 *
 * What this runner never does
 *  - it never opens the business database, a backup, a lock or the protected sample;
 *  - it never starts a research producer, a backtest or a market data request;
 *  - it never imports the main application entry or Prisma;
 *  - it never installs the synthetic reader or the synthetic grant into the product.
 *
 * The report is written even when a check fails.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import Fastify from 'fastify'

import {
  ACTUAL_PERFORMANCE_READ_SCOPE,
  ACTUAL_QUANTITY_TOLERANCE,
  ActualPerformanceError,
  type ActualFactsBundle,
  type ActualFactsRequest,
  type ActualGrant,
  type ApprovedActualFactsReader,
} from '../../src/services/strategy/actualPerformanceContracts.js'
import {
  buildActualPerformance,
} from '../../src/services/strategy/actualPerformanceReadModel.js'
import {
  PLATFORM_PERFORMANCE_ROUTE_PREFIX,
  registerPlatformPerformanceRoutes,
} from '../../src/routes/platformPerformance.js'
import {
  READ_ONLY_COOKIE_NAME,
  READ_ONLY_SESSION_ROUTE,
} from '../../src/routes/platformResearchHistory.js'
import {
  createMainlinePresentationHost,
  type MainlinePresentationHost,
} from '../../src/platform/mainline/presentationHost.js'
import {
  RESEARCH_HISTORY_READ_SCOPE,
  RESEARCH_HISTORY_STRATEGY_KEYS,
} from '../../src/platform/research-history/contracts.js'

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url))

function argumentValue(name: string, fallback: string | null = null): string | null {
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

/* ------------------------------------------------------------------ harness */

type Domain = 'deterministic' | 'real_history' | 'actual_account_positive'

type CheckRecord = {
  id: string
  domain: Domain
  title: string
  status: 'passed' | 'failed' | 'blocked'
  detail: string
  /** True when the check only uses synthetic control data. */
  syntheticControl: boolean
}

const checks: CheckRecord[] = []

function record(
  id: string,
  domain: Domain,
  title: string,
  status: CheckRecord['status'],
  detail: string,
  syntheticControl = false,
): void {
  checks.push({ id, domain, title, status, detail, syntheticControl })
  const marker = status === 'passed' ? 'PASS' : status === 'failed' ? 'FAIL' : 'BLOCK'
  process.stdout.write(`[${marker}] ${id} ${title} :: ${detail}\n`)
}

async function check(
  id: string,
  domain: Domain,
  title: string,
  body: () => string | Promise<string>,
  syntheticControl = false,
): Promise<void> {
  try {
    const detail = await body()
    record(id, domain, title, 'passed', detail, syntheticControl)
  } catch (error) {
    const message = error instanceof Error ? `${error.message}` : String(error)
    record(id, domain, title, 'failed', message, syntheticControl)
  }
}

/* -------------------------------------------------------------------- report */

const reportPath = argumentValue('report')
const reportDirectory = reportPath ? path.resolve(path.dirname(reportPath)) : null

function writeReport(): void {
  const byDomain = new Map<Domain, CheckRecord[]>()
  for (const item of checks) {
    const bucket = byDomain.get(item.domain) ?? []
    bucket.push(item)
    byDomain.set(item.domain, bucket)
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    contractVersion: 'fams.mainline.integration.v1.1+r1',
    total: checks.length,
    passed: checks.filter((item) => item.status === 'passed').length,
    failed: checks.filter((item) => item.status === 'failed').length,
    blocked: checks.filter((item) => item.status === 'blocked').length,
    domains: Object.fromEntries([...byDomain.entries()].map(([domain, rows]) => [
      domain,
      {
        total: rows.length,
        passed: rows.filter((item) => item.status === 'passed').length,
        failed: rows.filter((item) => item.status === 'failed').length,
        blocked: rows.filter((item) => item.status === 'blocked').length,
      },
    ])),
    checks,
  }
  const text = `${JSON.stringify(summary, null, 2)}\n`
  if (reportDirectory) {
    fs.mkdirSync(reportDirectory, { recursive: true })
    fs.writeFileSync(reportPath as string, text, 'utf8')
  }
  process.stdout.write(`\n${summary.passed}/${summary.total} checks passed `
    + `(${summary.failed} failed, ${summary.blocked} blocked)\n`)
  for (const [domain, rows] of byDomain) {
    const failed = rows.filter((item) => item.status !== 'passed')
    if (failed.length === 0) {
      process.stdout.write(`domain ${domain}: all ${rows.length} checks passed\n`)
      continue
    }
    process.stdout.write(`domain ${domain}: ${failed.length} not passed\n`)
    for (const item of failed) {
      process.stdout.write(`  - ${item.id} [${item.status}] ${item.detail}\n`)
    }
  }
}

/* --------------------------------------------------------------- http helpers */

type HttpTarget = { host: string; port: number }

type HttpResult = {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
  json: unknown
}

/**
 * The request is sent with `node:http` on purpose.
 *
 * The production contract fixes the public host, so the test has to state the production
 * `Host` header on the wire while it connects to an ephemeral port. `fetch` derives the
 * `Host` header from the connection target and would silently replace it, so the identity
 * check of the host would never be exercised.
 */
async function httpRequest(
  target: HttpTarget,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<HttpResult> {
  return await new Promise<HttpResult>((resolve, reject) => {
    const headers: Record<string, string> = { ...(init.headers ?? {}) }
    const method = init.method ?? 'GET'
    if (init.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(init.body))
    else if (method !== 'GET' && method !== 'HEAD') headers['Content-Length'] = '0'
    const request = http.request({
      host: target.host,
      port: target.port,
      path: pathname,
      method,
      headers,
      agent: false,
    }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      })
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        let json: unknown = null
        try {
          json = body.length > 0 ? JSON.parse(body) : null
        } catch {
          json = null
        }
        resolve({
          status: response.statusCode ?? 0,
          headers: Object.fromEntries(Object.entries(response.headers)),
          body,
          json,
        })
      })
    })
    // A delegation that never answers must become a failure, not a hanging runner.
    request.setTimeout(15_000, () => {
      request.destroy(new Error(`the request to ${pathname} timed out after 15s`))
    })
    request.on('error', reject)
    if (init.body !== undefined) request.write(init.body)
    request.end()
  })
}

/* --------------------------------------------------------------- fact fixtures */

const ACCOUNT_ID = 'synthetic-account-alipay'
const CURRENCY = 'CNY'
const START_DATE = '2026-01-01'
const END_DATE = '2026-01-03'

/** The interval boundaries in the method timezone, exactly as the model computes them. */
const START_INSTANT = '2025-12-31T16:00:00.000Z'
const END_INSTANT = '2026-01-03T15:59:59.999Z'
/** The midpoint instant that carries the external flow in the deposit control. */
const FLOW_INSTANT = '2026-01-02T02:00:00.000Z'

function baseBundle(): ActualFactsBundle {
  return {
    source: {
      type: 'actual',
      accountId: ACCOUNT_ID,
      currency: CURRENCY,
      asOf: END_INSTANT,
      sourceVersion: 'synthetic-control-v1',
      immutableSourceIdentity: 'synthetic-control://actual/2026-01-01..2026-01-03',
      completeness: {
        status: 'complete',
        missing: [],
        proof: {
          entryIdentity: 'synthetic-control://reader/2026-01-01..2026-01-03',
          perItemSourceIdentity: true,
          confirmed: true,
          settled: true,
          completeCoverage: true,
        },
      },
    },
    valuations: [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ],
    // The source declares which post facts its date boundaries use. The model never
    // guesses a midnight endpoint.
    endpointMapping: {
      start: { instant: START_INSTANT, factId: 'val-start' },
      end: { instant: END_INSTANT, factId: 'val-end' },
    },
    externalFlows: [],
    basketValuations: [],
    basketFlows: [],
    holdings: [],
    attributions: [],
    events: [],
  }
}

function scope() {
  return {
    accountId: ACCOUNT_ID,
    currency: CURRENCY,
    start: START_DATE,
    end: END_DATE,
    basketId: null,
    strategyKey: null,
  }
}

function build(bundle: ActualFactsBundle, detailScopes?: ActualGrant['detailScopes']) {
  return buildActualPerformance({
    facts: bundle,
    scope: scope(),
    ...(detailScopes ? { detailScopes } : {}),
  })
}

/* =========================================================== 1. identity group */

const PUBLIC_ORIGIN = 'http://127.0.0.1:3000'
const PUBLIC_HOST = '127.0.0.1:3000'
const FOREIGN_ORIGIN = 'http://evil.example.com'

type HostHarness = {
  target: HttpTarget
  host: MainlinePresentationHost
  close: () => Promise<void>
}

async function startHost(options: {
  inputRoot: string
  repositoryRoot: string
  actualReader?: ApprovedActualFactsReader | null
  actualGrants?: readonly ActualGrant[]
  now?: () => Date
  sessionTtlMs?: number
}): Promise<HostHarness> {
  const host = await createMainlinePresentationHost({
    inputRoot: options.inputRoot,
    repositoryRoot: options.repositoryRoot,
    publicOrigins: [PUBLIC_ORIGIN],
    actualReader: options.actualReader ?? null,
    actualGrants: options.actualGrants ?? [],
    ...(options.now ? { now: options.now } : {}),
    ...(options.sessionTtlMs === undefined ? {} : { sessionTtlMs: options.sessionTtlMs }),
  })
  const server = http.createServer((req, res) => {
    host.middleware(req, res, () => {
      // The host owns only two prefixes. Everything else is the caller's business.
      res.statusCode = 418
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end('not-owned-by-the-read-only-host')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the ephemeral test server did not bind a port')
  return {
    // The connection target is the ephemeral port; the wire `Host` header stays the
    // production host, exactly as the deployed server sees it.
    target: { host: '127.0.0.1', port: address.port },
    host,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await host.close()
    },
  }
}

/* ============================================================ 2. actual group */

let syntheticReaderCalls = 0

const syntheticReader: ApprovedActualFactsReader = {
  async readApprovedAccountFacts(request: ActualFactsRequest): Promise<ActualFactsBundle> {
    syntheticReaderCalls += 1
    const bundle = baseBundle()
    if (request.accountId !== ACCOUNT_ID) {
      throw new Error(`the synthetic reader was asked for an unexpected account: ${request.accountId}`)
    }
    return bundle
  },
}

const syntheticGrant: ActualGrant = {
  principalId: 'synthetic-principal',
  accountId: ACCOUNT_ID,
  currency: CURRENCY,
  accountSummary: true,
  detailScopes: [
    { basketId: 'basket-a', strategyKey: 'permanent_portfolio' },
    { basketId: 'basket-residual', strategyKey: null },
  ],
  version: 'grant-v1',
}

/* ================================================================== execution */

async function main(): Promise<void> {
  const repositoryRoot = path.resolve(argumentValue('repository-root', path.resolve(moduleDirectory, '../../..')) as string)
  const inputRoot = path.resolve(argumentValue('input-root', path.join(repositoryRoot, 'docs/g1-input')) as string)

  /* ---------------------------------------------------- identity: the real path */

  const harness = await startHost({ inputRoot, repositoryRoot })
  try {
    const session = await httpRequest(harness.target, READ_ONLY_SESSION_ROUTE, {
      method: 'POST',
      headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN },
    })

    await check('AUTH-01', 'deterministic', '同源bootstrap签发只读会话', () => {
      assert.equal(session.status, 200)
      const setCookie = session.headers['set-cookie']
      const cookie = Array.isArray(setCookie) ? setCookie[0] : String(setCookie)
      assert.ok(cookie.includes(`${READ_ONLY_COOKIE_NAME}=`), 'the session cookie must be issued')
      assert.ok(cookie.includes('HttpOnly'), 'the cookie must be HttpOnly')
      assert.ok(cookie.includes('SameSite=Strict'), 'the cookie must be SameSite=Strict')
      assert.ok(cookie.includes('Path=/api/v1/'), 'the cookie must be scoped to the API prefix')
      assert.ok(!/Domain=/i.test(cookie), 'the cookie must stay host-only')
      assert.ok(!/SameSite=Lax/i.test(cookie), 'the cookie must not be Lax')
      const body = session.json as { generation?: number; scopes?: string[] } | null
      assert.ok(body && typeof body.generation === 'number', 'the bootstrap answers a session generation')
      assert.deepEqual(body.scopes, [RESEARCH_HISTORY_READ_SCOPE])
      assert.ok(!session.body.includes(cookie.split(';')[0].split('=')[1] as string), 'the session value must never appear in the body')
      return 'cookie issued with HttpOnly/Strict/Path and only the research-history scope'
    })

    const cookieValue = (() => {
      const setCookie = session.headers['set-cookie']
      const cookie = Array.isArray(setCookie) ? setCookie[0] : String(setCookie)
      return cookie.split(';')[0] as string
    })()

    await check('AUTH-02', 'deterministic', '无Origin的bootstrap被拒绝', async () => {
      const result = await httpRequest(harness.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST },
      })
      assert.equal(result.status, 403)
      assert.equal((result.json as { code?: string }).code, 'ORIGIN_REQUIRED')
      return 'a non-browser bootstrap without an Origin is refused with 403'
    })

    await check('AUTH-03', 'deterministic', '外来Origin的bootstrap被拒绝', async () => {
      const result = await httpRequest(harness.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Origin: FOREIGN_ORIGIN },
      })
      assert.equal(result.status, 403)
      assert.equal((result.json as { code?: string }).code, 'ORIGIN_REJECTED')
      return 'a foreign Origin is refused with 403'
    })

    await check('AUTH-04', 'deterministic', '未知Host的bootstrap与读取都被拒绝', async () => {
      const bootstrap = await httpRequest(harness.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: 'attacker.example.com', Origin: 'http://attacker.example.com' },
      })
      assert.equal(bootstrap.status, 403)
      assert.equal((bootstrap.json as { code?: string }).code, 'HOST_REJECTED')
      const read = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: 'attacker.example.com', Cookie: cookieValue },
      })
      assert.equal(read.status, 403)
      assert.equal((read.json as { code?: string }).code, 'HOST_REJECTED')
      return 'an unknown Host is refused with 403 on the bootstrap and on a read'
    })

    await check('AUTH-05', 'deterministic', '无会话的读取被拒绝', async () => {
      const result = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST },
      })
      assert.equal(result.status, 401)
      assert.equal((result.json as { code?: string }).code, 'SESSION_REQUIRED')
      return 'a read without a session is refused with 401'
    })

    await check('AUTH-06', 'deterministic', '外来Origin的读取被拒绝', async () => {
      const result = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Origin: FOREIGN_ORIGIN, Cookie: cookieValue },
      })
      assert.equal(result.status, 403)
      assert.equal((result.json as { code?: string }).code, 'ORIGIN_REJECTED')
      return 'a read with a foreign Origin is refused with 403 even with a valid cookie'
    })

    await check('AUTH-07', 'deterministic', '有效会话的读取通过', async () => {
      const result = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(result.status, 200)
      assert.equal(result.headers['cache-control'], 'no-store')
      const body = result.json as { strategies?: unknown[] } | null
      assert.ok(body && Array.isArray(body.strategies), 'the catalog answers a strategy list')
      return 'a read with a valid session and no Origin is served'
    })

    await check('AUTH-08', 'deterministic', '暖缓存之后仍然先认证', async () => {
      // The catalog was already served once; the service cache is warm now.
      const warm = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(warm.status, 200)
      const unauthenticated = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST },
      })
      assert.equal(unauthenticated.status, 401, 'a warm cache must never bypass the identity check')
      const foreign = await httpRequest(harness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Origin: FOREIGN_ORIGIN, Cookie: cookieValue },
      })
      assert.equal(foreign.status, 403, 'a warm cache must never bypass the Origin check')
      return 'the warm catalog is still refused without a session and with a foreign Origin'
    })

    await check('AUTH-09', 'deterministic', '写方法与未知路径被拒绝', async () => {
      const write = await httpRequest(harness.target, '/api/v1/research-history', {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue, Origin: PUBLIC_ORIGIN },
      })
      assert.equal(write.status, 405)
      const deleteAttempt = await httpRequest(harness.target, '/api/v1/research-history/permanent_portfolio', {
        method: 'DELETE',
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(deleteAttempt.status, 405)
      return 'a write or delete on the read-only prefixes is refused with 405'
    })

    await check('AUTH-10', 'deterministic', '宿主之外的路径不被接管', async () => {
      const result = await httpRequest(harness.target, '/api/v1/positions', {
        headers: { Host: PUBLIC_HOST },
      })
      assert.equal(result.status, 418)
      assert.ok(result.body.includes('not-owned-by-the-read-only-host'))
      return 'a path outside the two owned prefixes reaches the caller'
    })

    await check('AUTH-11', 'deterministic', '错误响应不泄漏路径', async () => {
      const result = await httpRequest(harness.target, '/api/v1/research-history/does-not-exist', {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      // The refusal has to come from the route, not from the identity layer: a 401 or a
      // 403 would mean the request never reached the read model.
      assert.equal(result.status, 404, `expected the route level refusal, got ${result.status}`)
      assert.equal((result.json as { code?: string }).code, 'UNKNOWN_STRATEGY')
      assert.ok(!result.body.includes(inputRoot), 'the response must not contain the admitted input root')
      assert.ok(!result.body.includes(repositoryRoot), 'the response must not contain the repository root')
      return 'an unknown strategy is refused by the route with UNKNOWN_STRATEGY and without leaking a filesystem path'
    })

    await check('AUTH-12', 'deterministic', '研究会话不能读取实仓账户', async () => {
      const result = await httpRequest(harness.target, `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual`, {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(result.status, 403)
      assert.equal((result.json as { code?: string }).code, 'SCOPE_REQUIRED')
      return 'the research session is refused by the actual endpoint with 403'
    })

    await check('AUTH-13', 'deterministic', '研究会话可读无数据能力状态', async () => {
      const result = await httpRequest(harness.target, `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/capabilities`, {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(result.status, 200)
      const body = result.json as { supported?: boolean; missing?: string[]; requiredScope?: string } | null
      assert.ok(body && typeof body.supported === 'boolean')
      assert.equal(body.requiredScope, ACTUAL_PERFORMANCE_READ_SCOPE)
      assert.ok(!result.body.includes(ACCOUNT_ID), 'the capability answer must not carry an account id')
      return 'the capability answer carries only the support state and the missing parts'
    })

    await check('AUTH-17', 'deterministic', '过大的请求正文被拒绝', async () => {
      const result = await httpRequest(harness.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ padding: 'x'.repeat(300 * 1024) }),
      })
      assert.equal(result.status, 413, `a body above the limit has to be refused, got ${result.status}`)
      return 'the bootstrap refuses a body above its limit with 413'
    })

    await check('AUTH-18', 'deterministic', '未知的只读前缀路径被拒绝', async () => {
      const result = await httpRequest(harness.target, '/api/v1/research-history/not-a-real-path/deeper', {
        headers: { Host: PUBLIC_HOST, Cookie: cookieValue },
      })
      assert.equal(result.status, 405, `an unknown path under the read-only prefix has to be refused, got ${result.status}`)
      return 'an unknown path under the read-only prefix is refused with 405'
    })
  } finally {
    await harness.close()
  }

  /* ------------------------------------------------------ restart invalidation */

  await check('AUTH-14', 'deterministic', '重启后旧会话失效', async () => {
    const first = await startHost({ inputRoot, repositoryRoot })
    let cookie = ''
    try {
      const session = await httpRequest(first.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN },
      })
      assert.equal(session.status, 200)
      const setCookie = session.headers['set-cookie']
      cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0] as string
      const before = await httpRequest(first.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(before.status, 200)
    } finally {
      await first.close()
    }
    const second = await startHost({ inputRoot, repositoryRoot })
    try {
      const after = await httpRequest(second.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(after.status, 401, 'a cookie from a previous process must not survive a restart')
      return 'the session map is cleared by a restart, so the old cookie is refused with 401'
    } finally {
      await second.close()
    }
  })

  /* ------------------------------------------------------------ session expiry */

  await check('AUTH-15', 'deterministic', '会话绝对过期', async () => {
    let clock = Date.parse('2026-01-01T00:00:00.000Z')
    const expiring = await startHost({
      inputRoot,
      repositoryRoot,
      now: () => new Date(clock),
      sessionTtlMs: 1000,
    })
    try {
      const session = await httpRequest(expiring.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN },
      })
      assert.equal(session.status, 200)
      const setCookie = session.headers['set-cookie']
      const cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0] as string
      const before = await httpRequest(expiring.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(before.status, 200)
      clock += 2000
      const after = await httpRequest(expiring.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(after.status, 401, 'an expired session must be refused')
      assert.equal((after.json as { code?: string }).code, 'SESSION_EXPIRED')
      return 'the absolute session lifetime is enforced; an expired session is refused with 401'
    } finally {
      await expiring.close()
    }
  })

  /* ------------------------------------------ the host exception branches */

  await check('AUTH-16', 'deterministic', '缺失的输入根只让本功能503且恢复后不用重启', async () => {
    // The fixture is written into the private work directory of the job. The admitted
    // inputs themselves stay read only.
    const workRoot = process.env.FAMS_MAINLINE_WORK_DIR
      || (fs.existsSync('/work') ? '/work' : os.tmpdir())
    const missingRoot = path.join(workRoot, 'fams-mainline-missing-input-root')
    const broken = await startHost({ inputRoot: missingRoot, repositoryRoot })
    try {
      const session = await httpRequest(broken.target, READ_ONLY_SESSION_ROUTE, {
        method: 'POST',
        headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN },
      })
      assert.equal(session.status, 200, 'the session itself must work even without the input root')
      const setCookie = session.headers['set-cookie']
      const cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0] as string
      const unavailable = await httpRequest(broken.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(unavailable.status, 503)
      assert.equal((unavailable.json as { code?: string }).code, 'INPUT_NOT_AVAILABLE')
      assert.ok(!unavailable.body.includes(missingRoot), 'the answer must not leak the absolute path')

      // The root is restored. The host resolves the repository per request, so the very
      // same host answers without a restart.
      fs.mkdirSync(missingRoot, { recursive: true })
      const restored = await httpRequest(broken.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(restored.status, 200, 'a restored input root has to become readable without a restart')
      return 'a missing root answers 503 for this feature only and is picked up again after a restore'
    } finally {
      await broken.close()
      fs.rmSync(missingRoot, { recursive: true, force: true })
    }
  })

  /* --------------------------------------------------- the real admitted inputs */

  const realHistoryHarness = await startHost({ inputRoot, repositoryRoot })
  try {
    const session = await httpRequest(realHistoryHarness.target, READ_ONLY_SESSION_ROUTE, {
      method: 'POST',
      headers: { Host: PUBLIC_HOST, Origin: PUBLIC_ORIGIN },
    })
    const setCookie = session.headers['set-cookie']
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0] as string

    await check('HIS-01', 'real_history', '准入目录在会话之后读回', async () => {
      const result = await httpRequest(realHistoryHarness.target, '/api/v1/research-history', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      if (result.status === 503) {
        throw new Error(`the admitted input root is not readable in this profile: ${(result.json as { message?: string }).message ?? ''}`)
      }
      assert.equal(result.status, 200)
      const body = result.json as { strategies?: { strategyKey: string }[]; inputs?: { files?: unknown[] } } | null
      assert.ok(body && Array.isArray(body.strategies))
      const keys = body.strategies.map((item) => item.strategyKey).sort()
      assert.deepEqual(keys, [...RESEARCH_HISTORY_STRATEGY_KEYS].sort())
      return `the catalog lists the five strategies from the admitted inputs (${keys.length} entries)`
    })

    await check('HIS-02', 'real_history', '永久组合逐点历史读回', async () => {
      const result = await httpRequest(realHistoryHarness.target, '/api/v1/research-history/permanent_portfolio', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(result.status, 200)
      const body = result.json as {
        versions?: { versionId?: string; sourceDigest?: string }[]
        scenarios?: { scenarioId: string; curvePointCount: number }[]
      } | null
      assert.ok(body && Array.isArray(body.versions) && body.versions.length > 0, 'the permanent portfolio detail has a version')
      const scenarios = body.scenarios ?? []
      assert.equal(scenarios.length, 6, `the accepted permanent portfolio package has six scenarios, got ${scenarios.length}`)
      for (const scenario of scenarios) {
        assert.equal(scenario.curvePointCount, 727, `scenario ${scenario.scenarioId} must carry the accepted 727 points`)
      }
      return 'the six accepted permanent portfolio scenarios each carry 727 points'
    })

    await check('HIS-03', 'real_history', '行业ETF逐点历史读回', async () => {
      const result = await httpRequest(realHistoryHarness.target, '/api/v1/research-history/industry_etf_rotation_cn', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(result.status, 200)
      const body = result.json as { versions?: unknown[]; scenarios?: { scenarioId: string; curvePointCount: number }[] } | null
      assert.ok(body && Array.isArray(body.versions) && body.versions.length > 0)
      const scenarios = body.scenarios ?? []
      assert.ok(scenarios.length > 0, 'the industry ETF version carries a scenario')
      for (const scenario of scenarios) {
        assert.equal(scenario.curvePointCount, 728, `scenario ${scenario.scenarioId} must carry the accepted 728 points`)
      }
      return 'the accepted industry ETF series carries 728 points per scenario'
    })

    await check('HIS-04', 'real_history', '证据下载带会话并保持纯文本', async () => {
      const detail = await httpRequest(realHistoryHarness.target, '/api/v1/research-history/permanent_portfolio', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      assert.equal(detail.status, 200)
      const body = detail.json as { evidence?: { evidenceId: string; admitted: boolean }[] } | null
      const admitted = (body?.evidence ?? []).find((item) => item.admitted)
      assert.ok(admitted, 'the permanent portfolio detail exposes an admitted evidence')
      const download = await httpRequest(
        realHistoryHarness.target,
        `/api/v1/research-history/permanent_portfolio/evidence/${encodeURIComponent(admitted.evidenceId)}?download=1`,
        { headers: { Host: PUBLIC_HOST, Cookie: cookie } },
      )
      assert.equal(download.status, 200)
      assert.ok(String(download.headers['content-type']).startsWith('text/plain'), 'the download stays plain text')
      assert.equal(download.headers['x-content-type-options'], 'nosniff')
      assert.ok(String(download.headers['content-disposition']).startsWith('attachment'))
      const anonymous = await httpRequest(
        realHistoryHarness.target,
        `/api/v1/research-history/permanent_portfolio/evidence/${encodeURIComponent(admitted.evidenceId)}?download=1`,
        { headers: { Host: PUBLIC_HOST } },
      )
      assert.equal(anonymous.status, 401, 'an evidence download needs the session too')
      return `evidence ${admitted.evidenceId} downloads as text/plain with nosniff and needs the session`
    })

    await check('HIS-05', 'real_history', '未知策略被拒绝而不是回退', async () => {
      const result = await httpRequest(realHistoryHarness.target, '/api/v1/research-history/not-a-strategy', {
        headers: { Host: PUBLIC_HOST, Cookie: cookie },
      })
      // The refusal has to be the route level one. A 401/403 would be an authentication
      // failure and would not prove that the strategy was recognised as unknown.
      assert.equal(result.status, 404, `an unknown strategy must be refused with 404, got ${result.status}`)
      assert.equal((result.json as { code?: string }).code, 'UNKNOWN_STRATEGY')
      const body = result.json as { strategyKey?: string } | null
      assert.ok(!body || body.strategyKey !== 'permanent_portfolio', 'an unknown strategy must never fall back to another strategy')
      return 'an unknown strategy is refused by the route with UNKNOWN_STRATEGY and never falls back'
    })
  } finally {
    await realHistoryHarness.close()
  }

  /* ---------------------------------------------- the actual surface, with scope */

  const actualApp = Fastify({ logger: false })
  await registerPlatformPerformanceRoutes(actualApp, {
    reader: syntheticReader,
    grants: [syntheticGrant],
    resolvePrincipal: () => ({
      principalId: 'synthetic-principal',
      subjectKey: 'synthetic-principal',
      scopes: [ACTUAL_PERFORMANCE_READ_SCOPE],
    }),
  })
  await actualApp.ready()

  const actualUrl = `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}`

  await check('ACT-HTTP-PRIVACY', 'deterministic', '来源错误不通过HTTP泄露未授权明细ID', async () => {
    const app = Fastify({ logger: false })
    await registerPlatformPerformanceRoutes(app, {
      reader: { readApprovedAccountFacts: async () => {
        throw new ActualPerformanceError('FACT_CONFLICT', 409, 'ungranted-basket-secret-record')
      } },
      grants: [syntheticGrant],
      resolvePrincipal: () => ({ principalId: 'synthetic-principal', subjectKey: 'synthetic-principal', scopes: [ACTUAL_PERFORMANCE_READ_SCOPE] }),
    })
    try {
      const response = await app.inject({ method: 'GET', url: actualUrl })
      assert.equal(response.statusCode, 409)
      assert.equal(response.json().code, 'FACT_CONFLICT')
      assert(!response.body.includes('ungranted-basket-secret-record'))
    } finally { await app.close() }
    return 'reader errors retain their code/status but never private row identities'
  })

  await check('ACT-HTTP-01', 'deterministic', '获准账户读取实仓投影', async () => {
    const before = syntheticReaderCalls
    const response = await actualApp.inject({ method: 'GET', url: actualUrl })
    assert.equal(response.statusCode, 200)
    const payload = response.json() as { source?: { accountId?: string }; series?: { metrics?: { periodPnl?: { value: number | null } } } }
    assert.equal(payload.source?.accountId, ACCOUNT_ID)
    assert.equal(payload.series?.metrics?.periodPnl?.value, 0)
    assert.ok(syntheticReaderCalls > before, 'the approved reader must actually be called')
    return 'an account covered by a server-side grant reads the actual projection through the reader'
  }, true)

  await check('ACT-HTTP-02', 'deterministic', '缓存命中后仍然校验身份', async () => {
    const callsBefore = syntheticReaderCalls
    const first = await actualApp.inject({ method: 'GET', url: actualUrl })
    assert.equal(first.statusCode, 200)
    const callsAfterFirst = syntheticReaderCalls
    const second = await actualApp.inject({ method: 'GET', url: actualUrl })
    assert.equal(second.statusCode, 200)
    assert.equal(syntheticReaderCalls, callsAfterFirst, 'the second identical read is served from the cache')
    assert.ok(syntheticReaderCalls - callsBefore <= 1, 'the reader is called at most once for the repeated read')
    const forwarded = await actualApp.inject({ method: 'GET', url: actualUrl, headers: { 'x-forwarded-for': '10.0.0.1' } })
    assert.equal(forwarded.statusCode, 200, 'a forwarded header never changes the identity')
    return 'the cached payload is reused and no forwarded header can change the identity'
  }, true)

  await check('ACT-HTTP-03', 'deterministic', '未获准账户被拒绝', async () => {
    const response = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=synthetic-account-other&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}`,
    })
    assert.equal(response.statusCode, 403)
    assert.equal((response.json() as { code?: string }).code, 'GRANT_REQUIRED')
    return 'an account outside the server-side grant is refused with 403'
  }, true)

  await check('ACT-HTTP-04', 'deterministic', '缺scope被拒绝', async () => {
    const scopeLess = Fastify({ logger: false })
    await registerPlatformPerformanceRoutes(scopeLess, {
      reader: syntheticReader,
      grants: [syntheticGrant],
      resolvePrincipal: () => ({
        principalId: 'synthetic-principal',
        subjectKey: 'synthetic-principal',
        scopes: [RESEARCH_HISTORY_READ_SCOPE],
      }),
    })
    await scopeLess.ready()
    const response = await scopeLess.inject({ method: 'GET', url: actualUrl })
    assert.equal(response.statusCode, 403)
    assert.equal((response.json() as { code?: string }).code, 'SCOPE_REQUIRED')
    await scopeLess.close()
    return 'a principal without the actual scope is refused with 403 before any reader or cache'
  }, true)

  await check('ACT-HTTP-05', 'deterministic', '重复与缺失的查询参数被拒绝', async () => {
    const duplicated = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}`,
    })
    assert.equal(duplicated.statusCode, 400)
    const missing = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}`,
    })
    assert.equal(missing.statusCode, 400)
    return 'a repeated or missing query parameter is refused with 400'
  }, true)

  await check('ACT-HTTP-06', 'deterministic', '另一主体的grant不匹配且reader零调用', async () => {
    const otherPrincipal = Fastify({ logger: false })
    await registerPlatformPerformanceRoutes(otherPrincipal, {
      reader: syntheticReader,
      grants: [syntheticGrant],
      resolvePrincipal: () => ({
        principalId: 'another-principal',
        subjectKey: 'another-principal',
        scopes: [ACTUAL_PERFORMANCE_READ_SCOPE],
      }),
    })
    await otherPrincipal.ready()
    const callsBefore = syntheticReaderCalls
    const response = await otherPrincipal.inject({ method: 'GET', url: actualUrl })
    assert.equal(response.statusCode, 403)
    assert.equal((response.json() as { code?: string }).code, 'GRANT_REQUIRED')
    assert.equal(syntheticReaderCalls, callsBefore, 'the reader must not be called for an ungranted principal')
    await otherPrincipal.close()
    return 'a grant of another principal never matches and the reader is not called'
  }, true)

  await check('ACT-HTTP-07', 'deterministic', '未授权的仓与策略对被拒绝且reader零调用', async () => {
    const callsBefore = syntheticReaderCalls
    const response = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}&basketId=basket-not-granted&strategyKey=permanent_portfolio`,
    })
    assert.equal(response.statusCode, 403)
    assert.equal((response.json() as { code?: string }).code, 'GRANT_REQUIRED')
    assert.equal(syntheticReaderCalls, callsBefore, 'the reader must not be called for an ungranted basket')
    return 'a basket that is not granted is refused before the reader is called'
  }, true)

  await check('ACT-HTTP-08', 'deterministic', '仓与策略必须成对', async () => {
    const callsBefore = syntheticReaderCalls
    const response = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}&basketId=basket-a`,
    })
    assert.equal(response.statusCode, 400)
    assert.equal(syntheticReaderCalls, callsBefore, 'the reader must not be called for an unpaired request')
    return 'a basket without its strategy is refused with 400 and the reader is not called'
  }, true)

  await check('ACT-HTTP-09', 'deterministic', '只有明细授权的grant不能读账户总额', async () => {
    const detailOnly = Fastify({ logger: false })
    await registerPlatformPerformanceRoutes(detailOnly, {
      reader: syntheticReader,
      grants: [{ ...syntheticGrant, accountSummary: false }],
      resolvePrincipal: () => ({
        principalId: 'synthetic-principal',
        subjectKey: 'synthetic-principal',
        scopes: [ACTUAL_PERFORMANCE_READ_SCOPE],
      }),
    })
    await detailOnly.ready()
    const callsBefore = syntheticReaderCalls
    const response = await detailOnly.inject({ method: 'GET', url: actualUrl })
    assert.equal(response.statusCode, 403)
    assert.equal((response.json() as { code?: string }).code, 'ACCOUNT_SUMMARY_REQUIRED')
    assert.equal(syntheticReaderCalls, callsBefore, 'the reader must not be called for a detail only grant')
    await detailOnly.close()
    return 'a grant without the account summary right is refused before the reader is called'
  }, true)

  await check('ACT-HTTP-10', 'deterministic', '已授权的仓与策略对可以读取', async () => {
    const response = await actualApp.inject({
      method: 'GET',
      url: `${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual?accountId=${ACCOUNT_ID}&currency=${CURRENCY}&start=${START_DATE}&end=${END_DATE}&basketId=basket-a&strategyKey=permanent_portfolio`,
    })
    assert.equal(response.statusCode, 200)
    return 'a granted basket and strategy pair is readable'
  }, true)

  await check('ACT-HTTP-11', 'deterministic', '未分配仓必须显式空策略精确匹配', async () => {
    const allowed = await actualApp.inject({ method: 'GET', url: `${actualUrl}&basketId=basket-residual&strategyKey=null` })
    assert.equal(allowed.statusCode, 200)
    const denied = await actualApp.inject({ method: 'GET', url: `${actualUrl}&basketId=basket-a&strategyKey=null` })
    assert.equal(denied.statusCode, 403)
    return 'explicit null selects only the admitted unassigned pair, never an arbitrary strategy'
  }, true)
  await actualApp.close()

  await check('ACT-HTTP-GRANT-CHANGE', 'deterministic', '同版本授权缩减也不会复用旧账户缓存', async () => {
    const grant = structuredClone(syntheticGrant)
    let reads = 0
    const app = Fastify({ logger: false })
    await registerPlatformPerformanceRoutes(app, {
      reader: { readApprovedAccountFacts: async () => { reads += 1; return baseBundle() } },
      grants: [grant],
      resolvePrincipal: () => ({ principalId: 'synthetic-principal', subjectKey: 'synthetic-principal', scopes: [ACTUAL_PERFORMANCE_READ_SCOPE] }),
    })
    try {
      assert.equal((await app.inject({ method: 'GET', url: actualUrl })).statusCode, 200)
      assert.equal(reads, 1)
      grant.detailScopes = []
      assert.equal((await app.inject({ method: 'GET', url: actualUrl })).statusCode, 200)
      assert.equal(reads, 2, 'a changed exact grant must invalidate the previous projection even if its label is unchanged')
      grant.accountSummary = false
      assert.equal((await app.inject({ method: 'GET', url: actualUrl })).statusCode, 403)
      assert.equal(reads, 2, 'revocation must reject before the reader')
    } finally { await app.close() }
    return 'current grant contents determine both authorization and cache identity'
  })

  /* --------------------------------------------- the pure actual model controls */

  await check('ACT-01-MODEL-01', 'deterministic', '平静区间不产生假收益', () => {
    const result = build(baseBundle())
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert.equal(result.series.metrics.periodReturn.value, 0)
    assert.equal(result.series.metrics.netExternalFlow.value, 0)
    assert.equal(result.series.coverage.complete, true)
    return 'a flat account over a fully covered interval yields a zero period result, not a missing value'
  }, true)

  await check('ACT-01-MODEL-02', 'deterministic', '入金不产生盈利', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-pre-flow', kind: 'pre', timestamp: FLOW_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-post-flow', kind: 'post', timestamp: FLOW_INSTANT, value: 1500, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 1500, currency: CURRENCY },
    ]
    bundle.externalFlows = [
      { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: 500, currency: CURRENCY, kind: 'deposit' },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, 500)
    assert.equal(result.series.metrics.periodPnl.value, 0, 'a deposit must not become a profit')
    assert.equal(result.series.metrics.periodReturn.value, 0, 'a deposit must not become a return')
    // The falsifying control: the very same valuations without the flow are a 500 gain, so
    // the zero above is caused by the flow and not by a missing metric.
    const withoutFlow = baseBundle()
    withoutFlow.valuations = bundle.valuations
    const gain = build(withoutFlow)
    assert.equal(gain.series.metrics.periodPnl.value, 500, 'without the flow the same valuations are a 500 gain')
    return 'the same valuations are a 500 gain without the deposit and a 0 profit with it'
  }, true)

  await check('ACT-01-MODEL-03', 'deterministic', '出金方向正确', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-pre-flow', kind: 'pre', timestamp: FLOW_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-post-flow', kind: 'post', timestamp: FLOW_INSTANT, value: 700, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 700, currency: CURRENCY },
    ]
    bundle.externalFlows = [
      { id: 'flow-withdrawal', timestamp: FLOW_INSTANT, amount: -300, currency: CURRENCY, kind: 'withdrawal' },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, -300)
    assert.equal(result.series.metrics.periodPnl.value, 0, 'a withdrawal must not become a loss')
    return 'a withdrawal is a negative external flow and never becomes a period loss'
  }, true)

  await check('ACT-01-MODEL-04', 'deterministic', '仓内划转不是账户外部流', () => {
    const bundle = baseBundle()
    bundle.basketFlows = [
      {
        id: 'basket-transfer-out', basketId: 'basket-a', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: -300, currency: CURRENCY, transferId: 'transfer-1', direction: 'out',
        counterpartyBasketId: 'basket-b', quantity: 10, symbol: 'SYN-A',
      },
      {
        id: 'basket-transfer-in', basketId: 'basket-b', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: 300, currency: CURRENCY, transferId: 'transfer-1', direction: 'in',
        counterpartyBasketId: 'basket-a', quantity: 10, symbol: 'SYN-A',
      },
    ]
    bundle.holdings = [
      { id: 'holding-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-A', quantity: 10, timestamp: FLOW_INSTANT, currency: CURRENCY },
      { id: 'holding-b', basketId: 'basket-b', strategyKey: null, symbol: 'SYN-A', quantity: 10, timestamp: FLOW_INSTANT, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, 0, 'a basket transfer is not an account external flow')
    assert.equal(result.series.metrics.periodPnl.value, 0)
    return 'a paired basket transfer leaves the account external flow and the account result untouched'
  }, true)

  await check('ACT-01-MODEL-05', 'deterministic', '未配对的划转被拒绝', () => {
    const bundle = baseBundle()
    bundle.basketFlows = [
      {
        id: 'basket-transfer-out', basketId: 'basket-a', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: -300, currency: CURRENCY, transferId: 'transfer-1', direction: 'out',
        counterpartyBasketId: 'basket-b',
      },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert(result.contributions.every(row => row.periodPnl.value === null))
    assert(result.limitations.some(reason => reason.includes('划转')))
    return 'the unpaired transfer is refused for contribution; the independently valid account result remains available'
  }, true)

  await check('ACT-01-MODEL-06', 'deterministic', '划转份额不超过源仓数量', () => {
    const bundle = baseBundle()
    bundle.basketFlows = [
      {
        id: 'basket-transfer-out', basketId: 'basket-a', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: -300, currency: CURRENCY, transferId: 'transfer-1', direction: 'out',
        counterpartyBasketId: 'basket-b', quantity: 50, symbol: 'SYN-A',
      },
      {
        id: 'basket-transfer-in', basketId: 'basket-b', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: 300, currency: CURRENCY, transferId: 'transfer-1', direction: 'in',
        counterpartyBasketId: 'basket-a', quantity: 50, symbol: 'SYN-A',
      },
    ]
    bundle.holdings = [
      { id: 'holding-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-A', quantity: 10, timestamp: FLOW_INSTANT, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert(result.contributions.every(row => row.periodPnl.value === null))
    assert.ok(ACTUAL_QUANTITY_TOLERANCE < 1, 'the share tolerance is tighter than one share')
    assert(result.limitations.some(reason => reason.includes('划转')))
    return 'excess transfer quantity explicitly invalidates contribution, never the independent account result'
  }, true)

  await check('ACT-01-MODEL-07', 'deterministic', '划转不能移动两个不同标的', () => {
    const bundle = baseBundle()
    bundle.basketFlows = [
      {
        id: 'basket-transfer-out', basketId: 'basket-a', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: -300, currency: CURRENCY, transferId: 'transfer-1', direction: 'out',
        counterpartyBasketId: 'basket-b', quantity: 10, symbol: 'SYN-A',
      },
      {
        id: 'basket-transfer-in', basketId: 'basket-b', kind: 'transfer', timestamp: FLOW_INSTANT,
        amount: 300, currency: CURRENCY, transferId: 'transfer-1', direction: 'in',
        counterpartyBasketId: 'basket-a', quantity: 10, symbol: 'SYN-B',
      },
    ]
    bundle.holdings = [
      { id: 'holding-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-A', quantity: 10, timestamp: FLOW_INSTANT, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert(result.contributions.every(row => row.periodPnl.value === null))
    assert(result.limitations.some(reason => reason.includes('划转')))
    return 'mixed instrument legs explicitly invalidate contribution'
  }, true)

  await check('ACT-01-MODEL-08', 'deterministic', '同时刻的两笔划转不能超过持有量', () => {
    const bundle = baseBundle()
    const legs = [
      { id: 'out-1', basketId: 'basket-a', direction: 'out' as const, transferId: 'transfer-1', amount: -100, quantity: 6 },
      { id: 'in-1', basketId: 'basket-b', direction: 'in' as const, transferId: 'transfer-1', amount: 100, quantity: 6 },
      { id: 'out-2', basketId: 'basket-a', direction: 'out' as const, transferId: 'transfer-2', amount: -100, quantity: 6 },
      { id: 'in-2', basketId: 'basket-b', direction: 'in' as const, transferId: 'transfer-2', amount: 100, quantity: 6 },
    ]
    bundle.basketFlows = legs.map((leg) => ({
      id: leg.id,
      basketId: leg.basketId,
      kind: 'transfer' as const,
      timestamp: FLOW_INSTANT,
      amount: leg.amount,
      currency: CURRENCY,
      transferId: leg.transferId,
      direction: leg.direction,
      counterpartyBasketId: leg.basketId === 'basket-a' ? 'basket-b' : 'basket-a',
      quantity: leg.quantity,
      symbol: 'SYN-A',
    }))
    bundle.holdings = [
      { id: 'holding-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-A', quantity: 10, timestamp: FLOW_INSTANT, currency: CURRENCY },
    ]
    // Two transfers of six shares each exceed the ten shares the basket holds at that
    // instant, even though every single transfer is within the holding.
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert(result.contributions.every(row => row.periodPnl.value === null))
    assert(result.limitations.some(reason => reason.includes('划转')))
    return 'cumulative excess transfer explicitly invalidates contribution'
  }, true)

  await check('ACT-01-MODEL-09', 'deterministic', '重复归属被拒绝', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-1', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
      { id: 'attr-2', basketId: 'basket-a', strategyKey: 'dividend_low_vol_cn', effectiveFrom: FLOW_INSTANT, effectiveTo: null, share: 1 },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    assert.equal(result.contributions[0]?.periodPnl.value, null)
    assert(result.contributions[0]?.reason?.includes('冲突'))
    return 'two overlapping attributions of the same basket are refused'
  }, true)

  await check('ACT-01-MODEL-10', 'deterministic', '重复ID同内容只计一次', () => {
    const bundle = baseBundle()
    const flow = { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: 500, currency: CURRENCY, kind: 'deposit' as const }
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-pre-flow', kind: 'pre', timestamp: FLOW_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-post-flow', kind: 'post', timestamp: FLOW_INSTANT, value: 1500, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 1500, currency: CURRENCY },
    ]
    bundle.externalFlows = [flow, { ...flow }]
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, 500, 'the same flow id with the same content is counted once')
    return 'a repeated fact id with the same content is counted exactly once'
  }, true)

  await check('ACT-01-MODEL-11', 'deterministic', '重复ID内容冲突被拒绝', () => {
    const bundle = baseBundle()
    bundle.externalFlows = [
      { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: 500, currency: CURRENCY, kind: 'deposit' },
      { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: 600, currency: CURRENCY, kind: 'deposit' },
    ]
    assert.throws(() => build(bundle), /two different records with the id/)
    return 'the same fact id with a different content is refused instead of being resolved'
  }, true)

  await check('ACT-01-MODEL-12', 'deterministic', '缺端点不替代邻日', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, null, 'a missing endpoint is not zero')
    assert.equal(result.series.metrics.periodPnl.status, 'insufficient')
    assert.ok(result.series.metrics.periodPnl.reason && result.series.metrics.periodPnl.reason.length > 0)
    assert.equal(result.series.metrics.periodReturn.value, null)
    return 'a missing interval endpoint yields an insufficient metric with a reason, never a zero'
  }, true)

  await check('ACT-01-MODEL-13', 'deterministic', '缺资金流截点估值不近似成精确TWR', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 1500, currency: CURRENCY },
    ]
    bundle.externalFlows = [
      { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: 500, currency: CURRENCY, kind: 'deposit' },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodReturn.value, null, 'a flow without a cut-point valuation must not produce an approximate TWR')
    assert.equal(result.series.metrics.periodReturn.status, 'insufficient')
    return 'a flow without a pre/post valuation pair leaves the interval return insufficient'
  }, true)

  await check('ACT-01-MODEL-14', 'deterministic', '非正基数不产生收益', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 0, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 100, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.periodReturn.value, null, 'a non-positive base must not be divided')
    assert.equal(result.series.metrics.periodReturn.status, 'insufficient')
    assert.equal(result.series.metrics.periodPnl.value, 100, 'the independently verifiable period result stays available')
    return 'a non-positive base leaves the return insufficient while the period result stays available'
  }, true)

  await check('ACT-01-MODEL-15', 'deterministic', '跨币种不被合并', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-usd', basketId: 'basket-usd', strategyKey: 'qqq_us_index_research', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: 'USD' },
    ]
    assert.throws(() => build(bundle), /CURRENCY_MISMATCH|Currencies are never merged/)
    return 'a fact in another currency is refused instead of being merged'
  }, true)

  await check('ACT-01-MODEL-16', 'deterministic', '策略仓贡献与账户盈亏可核对', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-residual-start', basketId: 'basket-residual', strategyKey: null, kind: 'post', timestamp: START_INSTANT, value: 400, currency: CURRENCY },
      { id: 'basket-residual-end', basketId: 'basket-residual', strategyKey: null, kind: 'post', timestamp: END_INSTANT, value: 400, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
      { id: 'attr-residual', basketId: 'basket-residual', strategyKey: null, effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
    ]
    const result = build(bundle)
    assert.equal(result.contributions.length, 2, 'the unassigned residual basket is reported on its own line')
    assert.equal(result.reconciliation.accountPeriodPnl, 0)
    assert.equal(result.reconciliation.contributionSum, 0)
    assert.equal(result.reconciliation.residual, 0)
    assert.equal(result.reconciliation.status, 'available')
    const residualRow = result.contributions.find((item) => item.basketId === 'basket-residual')
    assert.ok(residualRow, 'the residual basket keeps its own row')
    assert.equal(residualRow?.strategyKey, null)
    return 'the contributions of both baskets add up to the account result within the tolerance'
  }, true)

  await check('ACT-01-MODEL-17', 'deterministic', '贡献核差超容差只降级贡献', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-residual-start', basketId: 'basket-residual', strategyKey: null, kind: 'post', timestamp: START_INSTANT, value: 400, currency: CURRENCY },
      { id: 'basket-residual-end', basketId: 'basket-residual', strategyKey: null, kind: 'post', timestamp: END_INSTANT, value: 300, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
      { id: 'attr-residual', basketId: 'basket-residual', strategyKey: null, effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
    ]
    const result = build(bundle)
    assert.equal(result.reconciliation.status, 'insufficient')
    assert.ok(result.reconciliation.residual !== null && Math.abs(result.reconciliation.residual) > 0.01)
    assert.equal(result.series.metrics.periodPnl.value, 0, 'the account result stays independently valid')
    return 'a contribution that does not reconcile degrades only the contribution, not the account result'
  }, true)

  await check('ACT-01-MODEL-18', 'deterministic', '当时归属缺件只降级贡献', () => {
    const bundle = baseBundle()
    bundle.source.completeness = { status: 'partial', missing: ['attribution'], proof: baseBundle().source.completeness.proof }
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.contributions[0]?.status, 'insufficient')
    assert.equal(result.reconciliation.status, 'insufficient')
    assert.equal(result.series.metrics.periodPnl.value, 0, 'the account result stays available')
    assert.ok(result.limitations.length > 0)
    return 'a missing time-effective attribution degrades the contribution and keeps the account result'
  }, true)

  await check('ACT-01-MODEL-19', 'deterministic', '中间观察点的回撤不被丢掉', () => {
    const bundle = baseBundle()
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 100, currency: CURRENCY },
      { id: 'val-mid', kind: 'post', timestamp: FLOW_INSTANT, value: 70, currency: CURRENCY },
      { id: 'val-end', kind: 'post', timestamp: END_INSTANT, value: 100, currency: CURRENCY },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.maxDrawdown.status, 'available')
    assert.ok(
      Math.abs((result.series.metrics.maxDrawdown.value ?? 0) - (-0.3)) < 1e-9,
      `the mid point drawdown is ${result.series.metrics.maxDrawdown.value} instead of -0.3`,
    )
    assert.equal(result.series.navPoints.length, 3, 'every observation takes part in the net value curve')
    return 'the 100 -> 70 -> 100 series reports the -30% drawdown of the middle observation'
  }, true)

  await check('ACT-01-MODEL-20', 'deterministic', '没有入口证明就不给有效指标', () => {
    const bundle = baseBundle()
    bundle.source.completeness = { status: 'complete', missing: [] }
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, null, 'a source without a proof must not hand out a valid metric')
    assert.equal(result.series.metrics.periodPnl.status, 'insufficient')
    assert.ok(result.blockers.includes('SOURCE_PROOF_INCOMPLETE'))
    return 'a source without a verifiable entry proof produces insufficient metrics'
  }, true)

  await check('ACT-01-MODEL-21', 'deterministic', '未结算的资金流不冒充现金流', () => {
    const bundle = baseBundle()
    bundle.source.completeness = {
      status: 'complete',
      missing: [],
      proof: { ...baseBundle().source.completeness.proof!, settled: false },
    }
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, null, 'an unsettled flow is not a cash flow')
    assert.equal(result.series.metrics.netExternalFlow.status, 'insufficient')
    return 'a source that cannot prove the settlement of its flows reports the flow as not computable'
  }, true)

  await check('ACT-01-MODEL-22', 'deterministic', '流的符号必须与类型一致', () => {
    const bundle = baseBundle()
    bundle.externalFlows = [
      { id: 'flow-deposit', timestamp: FLOW_INSTANT, amount: -500, currency: CURRENCY, kind: 'deposit' },
    ]
    assert.throws(() => build(bundle), /the deposit flow-deposit carries a negative amount/)
    return 'a deposit with a negative amount is refused instead of being reinterpreted'
  }, true)

  await check('ACT-01-MODEL-23', 'deterministic', '来源asOf之后的事实被排除', () => {
    const bundle = baseBundle()
    bundle.source.asOf = '2026-01-02T00:00:00.000Z'
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'val-late', kind: 'post', timestamp: '2026-01-02T10:00:00.000Z', value: 5000, currency: CURRENCY },
    ]
    const result = build(bundle)
    // The late fact is not part of the confirmed source, so the end endpoint is missing.
    assert.equal(result.series.metrics.periodPnl.value, null)
    assert.ok(result.series.metrics.periodPnl.reason && result.series.metrics.periodPnl.reason.includes('no post valuation'))
    return 'a fact that lies after the source as-of instant is not part of the confirmed source'
  }, true)

  await check('ACT-01-MODEL-24', 'deterministic', 'asOf晚于最后事实时不给出有效指标', () => {
    const bundle = baseBundle()
    bundle.source.asOf = '2026-01-05T00:00:00.000Z'
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, null)
    assert.ok(result.blockers.includes('SOURCE_ASOF_AFTER_FACTS'))
    return 'a source as-of instant after the last confirmed fact does not hand out a valid metric'
  }, true)

  await check('ACT-01-MODEL-25', 'deterministic', '归属的份额被真正应用', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 0.5 },
    ]
    const result = build(bundle)
    const row = result.contributions[0]
    assert.equal(row?.status, 'available')
    assert.equal(row?.startValue, 500, 'the effective share has to be applied to the reported values')
    assert.equal(row?.endValue, 500)
    return 'the effective share of the attribution is applied to the reported contribution'
  }, true)

  await check('ACT-01-MODEL-26', 'deterministic', '没有生效归属的策略仓没有贡献数值', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    const result = build(bundle)
    const row = result.contributions[0]
    assert.equal(row?.status, 'insufficient')
    assert.equal(row?.startValue, null, 'an unattributed basket must not keep a readable value')
    assert.equal(row?.endValue, null)
    assert.equal(row?.periodPnl.value, null)
    assert.equal(row?.periodReturn.value, null)
    return 'a basket without an effective attribution carries no contribution value at all'
  }, true)

  await check('ACT-01-MODEL-27', 'deterministic', '明细按请求区间裁剪', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
    ]
    bundle.holdings = [
      { id: 'holding-inside', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-A', quantity: 5, timestamp: FLOW_INSTANT, currency: CURRENCY },
      { id: 'holding-outside', basketId: 'basket-a', strategyKey: 'permanent_portfolio', symbol: 'SYN-B', quantity: 7, timestamp: '2025-06-01T00:00:00.000Z', currency: CURRENCY },
    ]
    bundle.events = [
      { id: 'event-inside', kind: 'fill', timestamp: FLOW_INSTANT, basketId: 'basket-a', strategyKey: null, accounting: 'booked', description: 'inside', details: {} },
      { id: 'event-outside', kind: 'fill', timestamp: '2025-06-01T00:00:00.000Z', basketId: 'basket-a', strategyKey: null, accounting: 'booked', description: 'outside', details: {} },
    ]
    const result = build(bundle)
    const row = result.contributions[0]
    assert.equal(row?.holdings.length, 1, 'a holding outside the interval must not be reported')
    assert.equal(row?.holdings[0]?.holdingId, 'holding-inside')
    assert.equal(row?.events.length, 1, 'an event outside the interval must not be reported')
    assert.equal(row?.events[0]?.eventId, 'event-inside')
    return 'the holdings and the events of a contribution are clipped to the requested interval'
  }, true)

  await check('ACT-01-MODEL-28', 'deterministic', '来源声明的端点映射被真正使用', () => {
    const bundle = baseBundle()
    const startInstant = '2025-12-31T16:00:00.000Z'
    const endInstant = '2026-01-03T07:00:00.000Z'
    bundle.valuations = [
      { id: 'val-start', kind: 'post', timestamp: startInstant, value: 1000, currency: CURRENCY },
      { id: 'val-close', kind: 'post', timestamp: endInstant, value: 1200, currency: CURRENCY },
    ]
    bundle.endpointMapping = {
      start: { instant: startInstant, factId: 'val-start' },
      end: { instant: endInstant, factId: 'val-close' },
    }
    // The as-of instant has to cover the last confirmed fact.
    bundle.source.asOf = endInstant
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, 200, 'the declared endpoints have to be the interval boundaries')
    assert.equal(result.series.coverage.declaredEnd, endInstant)
    return 'the declared endpoint mapping decides the interval, not the date label'
  }, true)

  await check('ACT-01-MODEL-29', 'deterministic', '没有端点映射时不猜午夜端点', () => {
    const bundle = baseBundle()
    // The source does not declare which post facts its dates use.
    delete bundle.endpointMapping
    const result = build(bundle)
    assert.equal(result.series.metrics.periodPnl.value, null, 'a source without an endpoint mapping must not produce a valid result')
    assert.ok(result.series.metrics.periodPnl.reason && result.series.metrics.periodPnl.reason.includes('does not declare'))
    return 'a source without a declared endpoint mapping never gets a guessed midnight endpoint'
  }, true)

  await check('ACT-01-MODEL-30', 'deterministic', '明细子集不冒充全账户贡献核对', () => {
    const bundle = baseBundle()
    bundle.basketValuations = [
      { id: 'basket-a-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-a-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 600, currency: CURRENCY },
      { id: 'basket-b-start', basketId: 'basket-b', strategyKey: 'qqq_us_index_research', kind: 'post', timestamp: START_INSTANT, value: 400, currency: CURRENCY },
      { id: 'basket-b-end', basketId: 'basket-b', strategyKey: 'qqq_us_index_research', kind: 'post', timestamp: END_INSTANT, value: 400, currency: CURRENCY },
    ]
    bundle.attributions = [
      { id: 'attr-a', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
      { id: 'attr-b', basketId: 'basket-b', strategyKey: 'qqq_us_index_research', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 },
    ]
    const result = build(bundle, [{ basketId: 'basket-a', strategyKey: 'permanent_portfolio' }])
    assert.equal(result.contributions.length, 1, 'an unauthorized basket must not be serialized')
    assert.equal(result.contributions[0]?.basketId, 'basket-a')
    assert.equal(result.reconciliation.status, 'insufficient', 'a subset must not claim a full account reconciliation')
    assert.ok(result.reconciliation.reason && result.reconciliation.reason.includes('子集'))
    return 'only the granted basket is serialized and the subset does not claim the full reconciliation'
  }, true)

  await check('ACT-01-MODEL-31', 'deterministic', 'record_only的委托不计入资产与现金流', () => {
    const bundle = baseBundle()
    bundle.events = [
      { id: 'event-order', kind: 'order', timestamp: FLOW_INSTANT, basketId: null, strategyKey: null, accounting: 'record_only', description: '仅记录委托', details: { notional: 100000 } },
    ]
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, 0, 'a recorded order is not a cash flow')
    assert.equal(result.series.metrics.periodPnl.value, 0, 'a recorded order is not an asset')
    assert.equal(result.series.navPoints.length, 2)
    return 'a record only order never becomes an asset or a cash flow'
  }, true)

  await check('ACT-01-MODEL-32', 'deterministic', '来源不完整时空数组不变成零', () => {
    const bundle = baseBundle()
    bundle.source.completeness = {
      status: 'partial',
      missing: ['external_flows'],
      proof: baseBundle().source.completeness.proof,
    }
    const result = build(bundle)
    assert.equal(result.series.metrics.netExternalFlow.value, null, 'an incomplete source must not report a zero flow')
    assert.equal(result.series.metrics.netExternalFlow.status, 'insufficient')
    return 'an incomplete source never turns an empty flow set into a zero'
  }, true)

  await check('ACT-01-MODEL-33', 'deterministic', '非法区间被拒绝', () => {
    const bundle = baseBundle()
    assert.throws(
      () => buildActualPerformance({ facts: bundle, scope: { ...scope(), start: '2026-13-01' } }),
      /INVALID_RANGE|calendar date/,
    )
    assert.throws(
      () => buildActualPerformance({ facts: bundle, scope: { ...scope(), start: END_DATE, end: START_DATE } }),
      /INVALID_RANGE|ends before it starts/,
    )
    return 'an invalid or reversed interval is refused with INVALID_RANGE'
  }, true)

  await check('ACT-01-MODEL-34', 'deterministic', '指标不修改原事实', () => {
    const bundle = baseBundle()
    const before = JSON.stringify(bundle)
    build(bundle)
    assert.equal(JSON.stringify(bundle), before, 'the read model must not modify the facts it consumes')
    return 'the facts bundle is byte-identical after the projection'
  }, true)

  await check('ACT-DETAIL-EMPTY', 'deterministic', '空明细授权不返回明细或反推残项', () => {
    const result = build(baseBundle(), [])
    assert.deepEqual(result.contributions, [])
    assert.equal(result.reconciliation.residual, null)
    assert.equal(result.series.metrics.periodPnl.value, 0)
    return 'account summary remains valid; no detail permission means no basket rows or residual disclosure'
  }, true)
  await check('ACT-DETAIL-PAIR', 'deterministic', '同篮子其他策略持仓与事件不泄露', () => {
    const facts = baseBundle()
    facts.basketValuations = [
      { id: 'allowed-start', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: START_INSTANT, value: 1000, currency: CURRENCY },
      { id: 'allowed-end', basketId: 'basket-a', strategyKey: 'permanent_portfolio', kind: 'post', timestamp: END_INSTANT, value: 1000, currency: CURRENCY },
    ]
    facts.attributions = [{ id: 'allowed-attr', basketId: 'basket-a', strategyKey: 'permanent_portfolio', effectiveFrom: START_INSTANT, effectiveTo: null, share: 1 }]
    facts.holdings.push({ id: 'forbidden-holding', basketId: 'basket-a', strategyKey: 'forbidden-strategy', symbol: 'FORBIDDEN', quantity: 1, timestamp: START_INSTANT, currency: CURRENCY })
    facts.events.push({ id: 'forbidden-event', kind: 'order', timestamp: START_INSTANT,
      basketId: 'basket-a', strategyKey: 'forbidden-strategy', accounting: 'record_only', description: 'FORBIDDEN', details: {} })
    const result = build(facts, [{ basketId: 'basket-a', strategyKey: 'permanent_portfolio' }])
    const details = JSON.stringify(result.contributions)
    assert.equal(result.contributions.length, 1)
    assert.equal(result.contributions[0].periodPnl.value, null)
    assert(!details.includes('forbidden') && !details.includes('FORBIDDEN'))
    return 'exact pair filtering applies to holdings and events, not merely the basket ID'
  }, true)
  await check('UI-CACHE-SCOPE', 'deterministic', '币种及分隔字符不造成范围缓存碰撞', async () => {
    const cache = await import('../../../frontend/src/services/mainlinePageCache')
    const scope = { accountId: 'a', currency: 'CNY', start: START_DATE, end: END_DATE }
    assert.notEqual(cache.pageCacheKey(cache.actualPerformanceScope(scope)), cache.pageCacheKey(cache.actualPerformanceScope({ ...scope, currency: 'USD' })))
    assert.notEqual(cache.pageCacheKey({ subject: 'a|b', accountId: 'c' }), cache.pageCacheKey({ subject: 'a', accountId: 'b|c' }))
    const store = new cache.ScopedPageCache(100)
    store.write('key', 'session-a', 'old', Date.now() - 1000)
    assert.equal(store.read('key', 'session-a'), null)
    assert.equal(store.readStale('key', 'session-a')?.value, 'old')
    store.write('key', 'session-a', 'valid')
    assert.equal(store.read('key', 'session-b'), null)
    return 'currency, structured key encoding, expiration and session isolation are deciding controls'
  }, true)

  await check('UI-SESSION-01', 'deterministic', '并发401及迟到401使用同一恢复，403不升级', async () => {
    const session = await import('../../../frontend/src/services/readOnlySession')
    const originalFetch = globalThis.fetch
    let bootstraps = 0, refusals = 0
    session.resetReadOnlySession()
    globalThis.fetch = async (_url, options) => {
      if (options?.method === 'POST') {
        bootstraps += 1
        return Response.json({ generation: bootstraps, expiresAt: new Date(Date.now() + 3600000).toISOString(), scopes: ['research-history:read'] })
      }
      const sequence = refusals++
      if (sequence < 2) {
        if (sequence === 0) await new Promise(resolve => setTimeout(resolve, 80))
        return Response.json({ code: 'SESSION_REQUIRED' }, { status: 401 })
      }
      return Response.json({ synthetic_control: true })
    }
    try {
      const results = await Promise.all([session.readOnlyFetch('/synthetic/a'), session.readOnlyFetch('/synthetic/b')])
      assert.equal(bootstraps, 2, 'one initial bootstrap and exactly one shared recovery')
      assert(results.every(result => result.identity === session.readOnlyIdentity()))
      const before = bootstraps
      globalThis.fetch = async (_url, options) => {
        if (options?.method === 'POST') {
          bootstraps += 1
          return Response.json({ generation: bootstraps, expiresAt: new Date(Date.now() + 3600000).toISOString(), scopes: ['research-history:read'] })
        }
        return Response.json({ code: 'SCOPE_REQUIRED' }, { status: 403 })
      }
      await assert.rejects(() => session.readOnlyFetch('/synthetic/denied'), (error: unknown) => error instanceof session.ReadOnlySessionError && error.status === 403)
      assert.equal(bootstraps, before, '403 must not bootstrap or escalate')
      const originalNow = Date.now
      const oldIdentity = session.readOnlyIdentity()
      try {
        Date.now = () => originalNow() + 7200000
        await session.ensureReadOnlySession()
        assert.equal(bootstraps, before + 1)
        assert.notEqual(session.readOnlyIdentity(), oldIdentity)
        assert.equal(session.readOnlySessionExpired(), false)
      } finally { Date.now = originalNow }
    } finally { globalThis.fetch = originalFetch; session.resetReadOnlySession() }
    return 'real client module with explicit synthetic HTTP: shared recovery, late refusal and 403 boundary verified'
  }, true)

  record(
    'ACT-01-REAL',
    'actual_account_positive',
    '真实完整账户包尚未获准',
    'blocked',
    'the approved real account facts package is not available in this stage; '
    + 'every ACT metric above is a synthetic control and does not prove the real account positive',
    true,
  )

  writeReport()
  const failed = checks.filter((item) => item.status === 'failed')
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.stack ?? error.message}` : String(error)
  process.stderr.write(`${message}\n`)
  record('RUNNER-01', 'deterministic', '验证运行器自身', 'failed', message)
  try {
    writeReport()
  } catch {
    // the report is best effort when the runner itself failed
  }
  process.exitCode = 1
})
