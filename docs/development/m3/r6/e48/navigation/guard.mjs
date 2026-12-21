import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { k11Identity, rollbackIdentity } from '../release/identity.mjs'

// Source-review policy only. Binding is not a grant to launch a browser.
export const ledgerSha = 'ce453abcebfa5cb49e211b78ba00a7610c0fa6b34aaa9e897583cc1ea90cea0e'
export function navigationBuild(target = 'Q8') {
  if (target === 'K11LR') return {folder:null, ledger:rollbackIdentity().contract.rows.sha256}
  if (target === 'Q8') return {folder:'history-01', ledger:ledgerSha}
  assert.equal(target,'K11','unknown navigation build')
  return {folder:'k11-run-01', ledger:k11Identity().ledger}
}
export const origin = 'http://localhost:3000'
export const api = 'http://localhost:4000'
export const pages = Object.freeze([
  "/positions",
  "/daily-reviews/buy",
  "/daily-reviews/vol",
  "/operations?operationId=op-buy",
  "/daily-reviews"
])
const versions = Object.freeze(['N', 'C', 'R'])
const capabilities = '/api/v1/platform-workflow/v2/capabilities'
const operations = [
  "/api/v1/operations?userId=default&limit=50",
  "/api/v1/operations/schedulers/factset-refresh",
  "/api/v1/operations/market-bar-freshness?userId=default&scope=active_strategy&limit=300",
  "/api/v1/operations/op-buy"
]
const reviews = [
  "/api/v1/daily-reviews?userId=default&limit=50",
  "/api/v1/daily-reviews/buy?userId=default",
  "/api/v1/daily-reviews/buy/workflow?userId=default",
  "/api/v1/daily-reviews/vol?userId=default",
  "/api/v1/daily-reviews/vol/workflow?userId=default"
]
const badge = '/api/v1/alerts/unread?userId=default&limit=30'
const lookup = '/api/v1/daily-reviews?userId=default&limit=20'
const types = { js: 'script', css: 'stylesheet' }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const version = key => assert(versions.includes(key), 'unknown build')

function staticMap(bytes, client, ledger) {
  assert(Buffer.isBuffer(bytes))
  assert.equal(digest(bytes), ledger, 'unreviewed ledger')
  const assets = new Map()
  for (const row of JSON.parse(bytes.toString('utf8'))) {
    if (!row[client] || !row.path.startsWith('frontend/dist/')) continue
    const path = row.path.slice('frontend/dist'.length)
    if (path !== '/index.html' && !/^\/assets\/[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.(?:js|css)$/.test(path)) continue
    assert(!assets.has(path))
    assets.set(path, Object.freeze({ ...row[client] }))
  }
  assert.equal(assets.size, client === 'C' ? 58 : 54)
  assert(assets.has('/index.html'))
  return assets
}

function scope(page, manual) {
  const allowed = new Set([api + badge])
  if (page === '/positions') allowed.add(api + capabilities)
  else if (page === '/operations?operationId=op-buy') for (const path of operations) allowed.add(api + path)
  else {
    const selected = page === '/daily-reviews' ? null : page.split('/').at(-1)
    for (const path of reviews) {
      if (!selected || path === reviews[0] || path.includes('/' + selected + '?')
        || path.includes('/' + selected + '/workflow?')) allowed.add(api + path)
    }
    if (manual) {
      allowed.add(api + lookup)
      // Manual re-identification reads the individual records, never another page.
      for (const path of [reviews[1], reviews[3]]) allowed.add(api + path)
    }
  }
  return allowed
}

export function valid(request) {
  if (!request || request.method !== 'GET' || typeof request.url !== 'string'
    || request.redirectedFrom !== null || request.postData !== null) return false
  const headers = request.headers
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return false
  return !Object.keys(headers).some(k => /^(authorization|proxy-authorization|cookie|forwarded|x-forwarded-.*|x-fams-.*|x-user-id|x-account-id|x-http-method-override)$/i.test(k))
}

export function bindNavigation({ rows, client, server, page, subject, manual = false, target }) {
  version(client)
  version(server)
  assert.equal(subject, 'synthetic:default')
  assert(pages.includes(page) && typeof manual === 'boolean')
  assert(!manual || page === '/daily-reviews/buy' || page === '/daily-reviews/vol')
  const {ledger} = navigationBuild(target)
  const assets = staticMap(rows, client, ledger)
  const calls = scope(page, manual)
  const describe = request => {
    if (!valid(request)) return null
    const { resourceType, url } = request
    if (resourceType === 'document' && url === origin + page) return assets.get('/index.html')
    if ((resourceType === 'fetch' || resourceType === 'xhr') && calls.has(url)) return 'api'
    if (!url.startsWith(origin + '/assets/')) return null
    const path = url.slice(origin.length)
    if (types[path.slice(path.lastIndexOf('.') + 1)] !== resourceType) return null
    return assets.get(path) ?? null
  }
  return Object.freeze({
    binding: Object.freeze({ client, server, subject, page, manual, origin, api, ledgerSha:ledger }),
    allowed: request => describe(request) !== null,
    // The driver must separately check content and identity for API reads.
    staticMatch(request, response) {
      const file = describe(request)
      return !!file && file !== 'api' && response?.status === 200 && response.url === request.url
        && Buffer.isBuffer(response.body) && response.body.length === file.bytes && digest(response.body) === file.sha256
    },
  })
}
