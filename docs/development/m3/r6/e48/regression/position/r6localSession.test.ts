// Same-origin API checks only. Never include session values in diagnostics or assertion messages.
import assert from 'node:assert/strict'
import test from 'node:test'
import { prisma } from './r6positionDb.js'
import Fastify from 'fastify'
import { createAccountApplicationHost } from '../src/platform/account-context/applicationHost.js'
import { createPlatformBrowserSessions } from '../src/platform/account-context/entryGuard.js'
import { registerNormalAccountApplication } from '../src/platform/account-context/normalRegistration.js'
import { loadNormalSources } from '../src/platform/account-context/normalSources.js'
import { hash } from '../src/platform/account-context/contracts.js'

type App = ReturnType<typeof Fastify>

const origin = 'http://127.0.0.1:3000'
const prefix = '/api/v1/platform-workflow/v2'
const asOf = '2026-02-02T08:00:00.000Z'
const clock = () => new Date(asOf)
const accounts = ['alipay', 'tonghuashun'] as const
type AccountId = typeof accounts[number]
const principal = { principalId: 'default', accountIds: new Set<string>([...accounts]),
  scopes: new Set(['platform:read', 'platform:write']) }
const distinct: Record<AccountId, { symbol: string; quantity: string; sellable: string; cash: string }> = {
  alipay: { symbol: '009725', quantity: '400', sellable: '100', cash: '3000' },
  tonghuashun: { symbol: '510300', quantity: '200', sellable: '150', cash: '8000' },
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
async function buildApp(): Promise<App> {
  const app = Fastify()
  const sessions = createPlatformBrowserSessions({ cookieName: 'fams_fixture', trustedOrigins: [origin],
    users: new Map(), localGrant: principal, clock })
  app.addHook('onClose', async () => { sessions.close() })
  try {
    const runtime = await registerNormalAccountApplication(app, { mode: 'attached', database: prisma, clock,
      entryPolicy: { trustedOrigins: [origin], sessionCookieName: 'fams_fixture',
        resolveSession: sessions.resolveSession, logoutSession: sessions.logoutSession, startLocalSession: sessions.startLocalSession },
      authenticatedGrants: new Map([['fixture', principal]]),
      syntheticControl: true, load: () => loadNormalSources({ syntheticControl: true }, clock()) })
    assert.ok(runtime?.application)
    return app
  } catch (error) {
    await app.close()
    throw error
  }
}

const get = (app: App, url: string, cookie: string | null) =>
  app.inject({ method: 'GET', remoteAddress: '127.0.0.1', url: prefix + url, headers: cookie ? { origin, cookie } : { origin } })
const post = (app: App, url: string, cookie: string | null, payload: object, extra: Record<string, string> = {}) =>
  app.inject({ method: 'POST', remoteAddress: '127.0.0.1', url: prefix + url,
    headers: { origin, ...(cookie ? { cookie } : {}), ...extra }, payload })

async function startLocalSession(app: App) {
  const res = await post(app, '/session/local', null, {}, { 'x-fams-local-session': '1' })
  assert.equal(res.statusCode, 200)
  const body = record(res.json())
  assert.equal(body.schemaVersion, 'fams.platform-session.v1')
  assert.equal(body.status, 'connected')
  assert.equal(res.headers['cache-control'], 'no-store')
  const raw = res.headers['set-cookie']
  const single = Array.isArray(raw) ? raw.length === 1 && raw[0] : raw
  const [pair, ...attributes] = (typeof single === 'string' ? single : '').split(/;\s*/)
  assert.ok(/^fams_fixture=[^;\s]+$/.test(pair))
  for (const expected of ['HttpOnly', 'SameSite=Strict', 'Path=/api/v1/platform-workflow', 'Max-Age=1800']) {
    assert.ok(attributes.includes(expected))
  }
  return pair
}

async function capabilities(app: App, cookie: string | null) {
  const res = await get(app, '/capabilities', cookie)
  if (res.statusCode === 200) {
    const caps = record(res.json())
    assert.equal(caps.schemaVersion, 'fams.platform-capabilities.v2')
    assert.equal(caps.storageReady, true)
    assert.equal(caps.principalId, principal.principalId)
    assert.ok(Array.isArray(caps.allowedAccounts))
    assert.deepEqual([...caps.allowedAccounts].sort(), [...accounts].sort())
  }
  return res.statusCode
}

async function contextOf(app: App, cookie: string, accountId: AccountId, phase: 'empty' | 'confirmed') {
  const res = await get(app, '/context?accountId=' + accountId, cookie)
  assert.equal(res.statusCode, 200)
  const body = record(res.json())
  assert.equal(body.schemaVersion, 'fams.two-strategy.result.v2')
  assert.equal(body.status, phase === 'empty' ? 'insufficient' : 'succeeded')
  assert.deepEqual(body.blockers, phase === 'empty' ? ['ACCOUNT_INPUT_REQUIRED'] : [])
  if (phase === 'empty') {
    assert.equal(body.snapshotId, null)
    assert.equal(body.dataAsOf, null)
  }
  assert.equal(body.principalId, principal.principalId)
  assert.equal(body.accountId, accountId)
  const ctx = record(body.context)
  const version = (key: string) => {
    const n = ctx[key]
    assert.ok(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
    return n
  }
  return { body, ctx, versions: { snapshot: version('snapshotVersion'), slice: version('sliceVersion') } }
}

const fingerprint = (read: Awaited<ReturnType<typeof contextOf>>, accountId: AccountId) => {
  const expected = factsPayload(accountId).snapshot
  const snapshot = record(read.ctx.snapshot)
  assert.equal(read.body.snapshotId, expected.snapshotId)
  assert.equal(read.body.dataAsOf, asOf)
  assert.ok(read.versions.snapshot > 0)
  const { confirmedInputReceiptRef, ...contents } = snapshot
  assert.ok(typeof confirmedInputReceiptRef === 'string' && confirmedInputReceiptRef.length > 0)
  assert.deepEqual({ ...contents, confirmedInputReceiptRef: null }, expected)
  return { snapshotId: expected.snapshotId, digest: hash(snapshot), versions: read.versions }
}

let sequence = 0
async function command(app: App, cookie: string, accountId: AccountId, action: string, payload: unknown,
  versions: { snapshot: number; slice: number }) {
  const envelope = { schemaVersion: 'fams.account-command.v2', accountId, action, payload,
    payloadSha256: hash(payload), idempotencyKey: accountId + '-' + action + '-' + (sequence += 1),
    expectedSnapshotVersion: versions.snapshot, expectedSliceVersion: versions.slice,
    confirmation: action.startsWith('confirm')
      ? { confirmed: true, confirmationSource: 'ui_click', userEvidenceRef: null } : null }
  const res = await post(app, '/actions', cookie, envelope)
  return { status: res.statusCode, body: record(res.json()) }
}

const factsPayload = (accountId: AccountId) => ({
  snapshot: { schemaVersion: 'fams.account-snapshot.v1', snapshotId: 'snapshot-' + accountId,
    principalId: principal.principalId, accountId, accountGroup: accountId, currency: 'CNY', asOf, recordedAt: asOf,
    sourceSetSha256: hash('facts-' + accountId),
    holdings: [{ holdingId: 'holding-' + accountId, version: 1, assetId: 'asset-' + accountId,
      symbol: distinct[accountId].symbol, market: 'CN', currency: 'CNY', quantity: distinct[accountId].quantity,
      sellableQuantity: distinct[accountId].sellable, frozenQuantity: accountId === 'alipay' ? '300' : '50', costAmount: null,
      sourceRef: 'position:holding-' + accountId, asOf }],
    cash: { availableAmount: distinct[accountId].cash, frozenAmount: '0', inTransitAmount: '0', asOf,
      sourceRef: 'cash:' + accountId },
    pendingOrders: [], confirmedInputReceiptRef: null },
  coverage: { holdingsComplete: true, ordersComplete: true, sourceRef: 'coverage:' + accountId },
  reconciliation: { rows: [] },
})

test('V2 local session: same-origin entry, two independent fact confirmations, read-back across app rebuild', async t => {
  const summary = { accounts: accounts.length, unauthenticated: false, connected: false, cookieAttributes: false,
    capabilities: false, factsConfirmed: 0, oldCookieRejected: false, rebuilt: false, snapshotsMatched: false,
    notCrossed: false, logoutRevoked: false }
  const before: Record<string, ReturnType<typeof fingerprint>> = {}
  let staleCookie = ''
  try {
    const host = await createAccountApplicationHost({ database: prisma, closeDatabase: async () => {}, principals: [] })
    await host.close()
    const first = await buildApp()
    try {
      assert.equal(await capabilities(first, null), 401)
      summary.unauthenticated = true
      const cookie = await startLocalSession(first)
      summary.connected = true
      summary.cookieAttributes = true
      assert.equal(await capabilities(first, cookie), 200)
      summary.capabilities = true
      for (const accountId of accounts) {
        const initial = await contextOf(first, cookie, accountId, 'empty')
        assert.equal(initial.ctx.snapshot, null)
        assert.deepEqual(initial.versions, { snapshot: 0, slice: 0 })
        const preview = await command(first, cookie, accountId, 'previewFacts', factsPayload(accountId), initial.versions)
        assert.equal(preview.status, 200)
        assert.equal(preview.body.status, 'confirmation_required')
        const draftId = record(preview.body.draft).id
        assert.equal(typeof draftId, 'string')
        const pending = await contextOf(first, cookie, accountId, 'empty')
        assert.equal(pending.ctx.snapshot, null)
        assert.deepEqual(pending.versions, initial.versions)
        const confirmed = await command(first, cookie, accountId, 'confirmFacts', { draftId }, pending.versions)
        assert.equal(confirmed.status, 200)
        assert.equal(confirmed.body.status, 'succeeded')
        summary.factsConfirmed += 1
        const read = await contextOf(first, cookie, accountId, 'confirmed')
        before[accountId] = fingerprint(read, accountId)
      }
      staleCookie = cookie
    } finally {
      await first.close()
    }
    const rebuilt = await buildApp()
    try {
      assert.equal(await capabilities(rebuilt, staleCookie), 401)
      summary.oldCookieRejected = true
      const cookie = await startLocalSession(rebuilt)
      assert.ok(cookie !== staleCookie)
      assert.equal(await capabilities(rebuilt, cookie), 200)
      summary.rebuilt = true
      const after: Record<string, ReturnType<typeof fingerprint>> = {}
      for (const accountId of accounts) {
        const read = await contextOf(rebuilt, cookie, accountId, 'confirmed')
        after[accountId] = fingerprint(read, accountId)
      }
      assert.deepEqual(after, before)
      summary.snapshotsMatched = true
      summary.notCrossed = after.alipay.snapshotId !== after.tonghuashun.snapshotId
        && after.alipay.digest !== after.tonghuashun.digest
      assert.equal(summary.notCrossed, true)
      const loggedOut = await post(rebuilt, '/session/logout', cookie, {})
      assert.equal(loggedOut.statusCode, 200)
      assert.equal(loggedOut.json().schemaVersion, 'fams.platform-session.v1')
      assert.equal(loggedOut.json().status, 'signed_out')
      assert.equal(await capabilities(rebuilt, cookie), 401)
      summary.logoutRevoked = true
    } finally {
      await rebuilt.close()
    }
  } finally {
    await prisma.$disconnect()
  }
  t.diagnostic(JSON.stringify(summary))
})
