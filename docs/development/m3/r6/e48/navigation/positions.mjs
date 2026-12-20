// Offline evidence only. No browser, session, credential or policy exception.
import assert from 'node:assert/strict'
import { inputs, request, read } from './verify.mjs'
import { bindNavigation, origin, api } from './guard.mjs'

const [w, m] = process.argv.slice(2)
const { rows, dirs } = inputs(w, m)
const index = JSON.parse(rows.toString('utf8'))
const prefix = '/api/v1/platform-workflow'
const path = prefix + '/v2/capabilities'

for (const client of ['N', 'C', 'R']) {
  function asset(pattern, base, location) {
    const matches = index.filter(row => row[client] && pattern.test(row.path))
    assert.equal(matches.length, 1)
    const row = matches[0]
    assert(row.path.startsWith(base + '/'))
    const bytes = read(location + row.path.slice(base.length), row[client].sha256)
    assert.equal(bytes.length, row[client].bytes)
    return bytes.toString('utf8')
  }

  const front = pattern => asset(pattern, 'frontend/dist', dirs[client])
  const source = front(/^frontend\/dist\/assets\/platformWorkflowService-[\w-]+\.js$/)
  const base = client === 'C' ? 'C' : 'S'
  const arg = client === 'C' ? 'r' : 'a'
  // Read the pinned output as data; do not import a module with side effects.
  assert(source.includes('const ' + base + '="' + prefix + '";async function s(e,n={},t=2e4,' + arg + '=' + base))
  assert(source.includes('fetch(`${' + arg + '}${e}`,{...n,credentials:"same-origin",cache:"no-store"'))
  assert(source.includes('capabilities:e=>s("/v2/capabilities",{signal:e})'))
  assert(source.includes('connectLocal:e=>s("/v2/session/local",{method:"POST"'))
  const app = front(/^frontend\/dist\/assets\/index-[\w-]+\.js$/)
  assert(app.includes('x0="' + api + '"'))
  assert(app.includes('fetch(`${x0}/api/v1/alerts/unread?userId=default&limit=30`'))

  const compiled = w + '/d47/final/' + ({N:'N/backend/dist', C:'build.ready', R:'rollback/N/backend/dist'})[client]
  const backend = pattern => asset(pattern, 'backend/dist', compiled)
  const routes = backend(/^backend\/dist\/routes\/platformWorkflow\.js$/)
  assert(routes.includes('installPlatformEntryGuard(app, grants'))
  assert(routes.includes("app.get('" + path + "'"))
  assert(routes.includes('return port(request).capabilities()'))
  assert(routes.includes("'platform:read'"))
  const guard = backend(/^backend\/dist\/platform\/account-context\/entryGuard\.js$/)
  assert.match(guard, /if \(!principal\) \{[^}]*return reply\.code\(401\)\.send\(\{ code: 'MCP_BEARER_TOKEN_INVALID' \}/)

  const url = new URL(path, origin + '/positions').href
  for (const server of ['N', 'C', 'R']) {
    const policy = bindNavigation({ rows, client, server, subject: 'synthetic:default', page: '/positions' })
    assert.equal(policy.allowed(request(api + path)), true, 'inventory only')
    assert.equal(policy.allowed(request(url)), false, 'actual relative path')
    assert.equal(policy.allowed(request(api + '/api/v1/alerts/unread?userId=default&limit=30')), true)
    for (const host of [origin, api]) {
      const endpoint = host + prefix + '/v2/'
      for (const name of ['observations', 'context']) {
        assert.equal(policy.allowed(request(endpoint + name + '?accountId=default')), false)
      }
      assert.equal(policy.allowed(request(endpoint + 'session/local','fetch',{method:'POST'})), false)
      for (const header of ['cookie','authorization']) {
        assert.equal(policy.allowed(request(host + path, 'fetch', {headers:{[header]:'rejected'}})), false)
      }
    }
  }
  console.log(client + ' /positions: same-origin capabilities denied; session required if routed; no page result')
}
