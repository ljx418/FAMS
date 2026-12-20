// Offline evidence only. No browser, session, credential or policy exception.
import assert from 'node:assert/strict'
import { inputs, request, read } from './verify.mjs'
import { bindNavigation, origin, api } from './guard.mjs'
import { rollbackRoot } from '../release/prestage.mjs'

assert([4,5].includes(process.argv.length))
const [w, m, target] = process.argv.slice(2)
const { rows, dirs, guard: preview } = inputs(w, m, target)
const index = JSON.parse(rows.toString('utf8'))
const prefix = '/api/v1/platform-workflow'
const path = prefix + '/v2/capabilities'


// The rehearsal uses a private Vite preview root, not C/frontend/vite.config.ts.
// Prove the proxy wiring from the immutable inputs. This never starts a server.
function previewInputs(dir) {
  const at = (name, pin) => read(dir + '/' + name, pin).toString('utf8')
  const runtime = at('runtime.mjs','1ecd257261e2c1428cf30b2a307eba6fe4fe2772819d526f3ad73d4398951023')
  const session = at('session.mjs','06b2baaecb0eb0d3feb22104c9c8f929b451c10ca67747cb8ca7c40f7dc59f3b')
  const browser = at('browser.mjs','c760e561227cd30a3d201ddcca135b6f98b0a11328b4dfe9d20e25c5c33b7f92')
  assert(session.includes('server=await launchPreview(base)'))
  assert(runtime.includes("put(root+'/'+path,read('inputs/'+path),hash)"))
  assert(runtime.includes("const cwd=root+'/frontend'"))
  assert(runtime.includes("'preview','--host','127.0.0.1','--port','3000','--strictPort'"))
  assert(runtime.includes('VITE_API_PROXY_TARGET:base'))
  assert(browser.includes("R6_LAUNCH_URL==='1'?'"+origin+"'"))
  const list = at('inputs.sha256','a4a03e6e77280711e94108724cbc49f665755aa8ec2261f1fe0dccf4e78cc4c0')
  const inputs = new Map()
  for (const line of list.trimEnd().split('\n')) {
    const [digest, file] = line.split('  ')
    assert.match(digest, /^[0-9a-f]{64}$/)
    assert.match(file, /^(frontend|backend)\/[\w./-]+$/)
    assert(!file.includes('..') && !inputs.has(file))
    inputs.set(file, at('inputs/' + file, digest))
  }
  assert.equal(inputs.size, 8)
  const config = inputs.get('frontend/vite.config.ts')
  assert(config.includes("'/api': {\n    target: process.env.VITE_API_PROXY_TARGET || '"+api+"',\n    changeOrigin: true,"))
  assert(config.includes("preview: {\n    port: 3000,\n    proxy,"))
  assert(inputs.get('frontend/mainline-readonly-plugin.mjs').includes("const prefixes = ['/api/v1/research-history', '/api/v1/platform-performance']"))
  assert(!inputs.get('frontend/qqq-sealed-preview.mjs').includes(prefix))
}
previewInputs(preview)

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
  assert(source.includes('"X-Fams-Local-Session":"1"'))
  const query = client === 'C' ? 'u' : 'p'
  assert(source.includes('const '+query+'=e=>`accountId=${encodeURIComponent(e)}`'))
  assert(source.includes('s(`/v2/context?${'+query+'(e)}${n?`&instanceId=${encodeURIComponent(n)}`:""}`'))
  assert(source.includes('s(`/v2/observations?${'+query+'(e)}`'))
  const app = front(/^frontend\/dist\/assets\/index-[\w-]+\.js$/)
  assert(app.includes('x0="' + api + '"'))
  assert(app.includes('fetch(`${x0}/api/v1/alerts/unread?userId=default&limit=30`'))

  const compiled = client === 'R' ? rollbackRoot(w)
    : w + '/d47/final/' + (client === 'N' ? 'N/backend/dist' : 'build.ready')
  const backend = pattern => asset(pattern, 'backend/dist', compiled)
  const routes = backend(/^backend\/dist\/routes\/platformWorkflow\.js$/)
  assert(routes.includes('installPlatformEntryGuard(app, grants'))
  assert(routes.includes("app.get('" + path + "'"))
  assert(routes.includes('return port(request).capabilities()'))
  assert(routes.includes("'platform:read'"))
  const guard = backend(/^backend\/dist\/platform\/account-context\/entryGuard\.js$/)
  assert.match(guard, /if \(!principal\) \{[^}]*return reply\.code\(401\)\.send\(\{ code: 'MCP_BEARER_TOKEN_INVALID' \}/)
  assert(routes.includes("app.post('" + prefix + "/v2/session/local'"))
  for (const name of ['context', 'observations']) assert(routes.includes("app.get('" + prefix + "/v2/" + name + "'"))
  assert(guard.includes("request.headers['x-fams-local-session'] !== '1'"))
  assert(guard.includes('Path=' + prefix + '; HttpOnly; SameSite=Strict;'))
  assert(guard.includes('const lifetimeSeconds = 1800'))

  const url = new URL(path, origin + '/positions').href
  for (const server of ['N', 'C', 'R']) {
    const policy = bindNavigation({ rows, target, client, server, subject: 'synthetic:default', page: '/positions' })
    assert.equal(policy.allowed(request(api + path)), true, 'inventory only')
    assert.equal(policy.allowed(request(url)), false, 'actual relative path')
    assert.equal(policy.allowed(request(api + '/api/v1/alerts/unread?userId=default&limit=30')), true)
    for (const host of [origin, api]) {
      const endpoint = host + prefix + '/v2/'
      for (const name of ['observations', 'context']) {
        assert.equal(policy.allowed(request(endpoint + name + '?accountId=default')), false)
        for (const account of ['alipay', 'tonghuashun']) {
          assert.equal(policy.allowed(request(endpoint + name + '?accountId=' + account)), false)
        }
      }
      assert.equal(policy.allowed(request(endpoint + 'session/local','fetch',{method:'POST'})), false)
      for (const header of ['cookie','authorization']) {
        assert.equal(policy.allowed(request(host + path, 'fetch', {headers:{[header]:'rejected'}})), false)
      }
    }
  }
  console.log(client + ' /positions: same-origin capabilities denied; preview proxy configured; session required; no page result')
}
