// Runs only inside the disposable D47f root. The first app in 858 prepares
// synthetic facts. Only the second app is served on the loopback interface.
import fs from 'node:fs'
import { dirname } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { composePlatformWorkflow } from '../src/services/investment-workflow/platformWorkflowComposition.js'

const target = 'http://127.0.0.1:4000'
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function servePreview() {
  assert.equal(process.cwd(), '/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
  assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(s => s.split(':')[0].trim()), ['lo'])
  const work = fs.mkdtempSync('/work/positions-')
  const root = work + '/frontend'
  const fixture = 'tests/retire19/frontend/'
  const list = fs.readFileSync(fixture + 'inputs.sha256')
  assert.equal(sha(list), 'a4a03e6e77280711e94108724cbc49f665755aa8ec2261f1fe0dccf4e78cc4c0')
  for (const entry of list.toString().trim().split('\n')) {
    const [digest, path] = entry.split('  ')
    const data = fs.readFileSync(fixture + 'inputs/' + path)
    assert.equal(sha(data), digest)
    fs.mkdirSync(dirname(work + '/' + path), { recursive: true })
    fs.writeFileSync(work + '/' + path, data, { flag: 'wx' })
  }
  for (const name of ['dist', 'node_modules']) fs.symlinkSync('/work/C/frontend/' + name, root + '/' + name)
  process.env.VITE_API_PROXY_TARGET = target
  process.env.VITE_WS_PROXY_TARGET = 'ws://127.0.0.1:4000'
  const vitePath = root + '/node_modules/vite/dist/node/index.js'
  const { preview } = await import(vitePath)
  return preview({ root, configFile: root + '/vite.config.ts', logLevel: 'error',
    preview: { host: '127.0.0.1', port: 3000, strictPort: true } })
}

async function attachReader() {
  const grant = { principalId: 'default', accountIds: accounts, scopes: ['platform:read'] }
  const config = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-normal-startup.v1', mode: 'attached',
    entryPolicy: { trustedOrigins: [origin], sessionCookieName: 'fams_fixture' },
    restGrants: [{ tokenEnv: 'FAMS_PLATFORM_GRANT_SYNTH', grant }], mcpGrants: [], localSessionGrant: grant,
  }))
  const path = '/work/positions-reader.json'
  fs.writeFileSync(path, config, { mode: 0o400, flag: 'wx' })
  execFileSync('/usr/bin/mount', ['--bind', path, path])
  execFileSync('/usr/bin/mount', ['-o', 'remount,bind,ro', path])
  const app = Fastify({ logger: false })
  try {
    const platform = await composePlatformWorkflow(app, prisma, {
      FAMS_PLATFORM_MODE: 'attached', FAMS_PLATFORM_CONFIG_PATH: path, FAMS_PLATFORM_CONFIG_BYTES: String(config.length),
      FAMS_PLATFORM_CONFIG_SHA256: sha(config), FAMS_PLATFORM_GRANT_SYNTH: randomBytes(32).toString('hex'),
    }, clock)
    assert.ok(platform?.runtime.application)
    assert.equal(await app.listen({ host: '127.0.0.1', port: 4000 }), target)
    return app
  } catch (error) {
    await app.close()
    throw error
  }
}

// No browser or browser-policy changes. Reproduce only the four client paths
// below plus logout; never forward a credential outside this fixed prefix.
let reader: App | undefined
const statuses: number[] = []
async function wire(path: string, cookie: string | null, post = false, extra: Record<string, string> = {}) {
  assert.ok(post ? ['/session/local', '/session/logout'].includes(path) :
    path === '/capabilities' || accounts.some(id => ['/context', '/observations'].some(p => path === p + '?accountId=' + id)))
  const response = await fetch(origin + prefix + path, {
    method: post ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json', ...(post ? { origin, 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}), ...extra }, body: post ? '{}' : undefined,
  })
  statuses.push(response.status)
  assert.ok(response.headers.get('content-type')?.startsWith('application/json'))
  const body = record(await response.json())
  if (path === '/capabilities' && response.ok) {
    assert.equal(body.writeEnabled, false)
    assert.equal(body.observationsEnabled, true)
  }
  return { statusCode: response.status, json: () => body,
    headers: { 'set-cookie': response.headers.getSetCookie(), 'cache-control': response.headers.get('cache-control') } }
}

async function viaPreview() {
  const preview = await servePreview()
  try {
    const index = await fetch(origin + '/positions', { redirect: 'error', signal: AbortSignal.timeout(5000) })
    assert.equal(index.status, 200)
    assert.equal(sha(Buffer.from(await index.arrayBuffer())), sha(fs.readFileSync('/work/C/frontend/dist/index.html')))
    const app = await attachReader()
    reader = app
    return { app, close: async () => {
      try { await app.close() } finally { await preview.close() }
      assert.ok(!app.server.listening && !preview.httpServer.listening)
      reader = undefined
    } }
  } catch (error) {
    await preview.close()
    throw error
  }
}

async function verifyObservations(cookie: string) {
  for (const accountId of accounts) {
    const result = await wire('/observations?accountId=' + accountId, cookie)
    assert.equal(result.statusCode, 200)
    const body = record(result.json())
    assert.equal(body.schemaVersion, 'fams.sb-account-observation.v1')
    assert.equal(body.principalId, principal.principalId)
    assert.equal(body.accountId, accountId)
    assert.equal(body.status, 'insufficient')
    assert.equal(body.observation, null)
    assert.deepEqual(body.blockers, ['OBSERVATION_SOURCE_UNAVAILABLE'])
  }
}
