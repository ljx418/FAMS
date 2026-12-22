// This module is linked after the pinned lifecycle functions, inside the new
// D47f root only. No production identity or browser session is carried over.
import { randomBytes } from 'node:crypto'
import { launchPreview } from './runtime-k11.mjs'
const browserMode = false
let snapshots, fixture

function readerConfig() {
  const file = '/work/positions-reader.json'
  const grant = { principalId:'default', accountIds:['alipay', 'tonghuashun'], scopes:['platform:read'] }
  const config = Buffer.from(JSON.stringify({
    schemaVersion:'fams.sb-normal-startup.v1', mode:'attached',
    entryPolicy:{ trustedOrigins:['http://127.0.0.1:3000', 'http://localhost:3000'], sessionCookieName:'fams_fixture' },
    restGrants:[{tokenEnv:'FAMS_PLATFORM_GRANT_SYNTH', grant}], mcpGrants:[], localSessionGrant:grant,
  }))
  fs.writeFileSync(file, config, {flag:'wx', mode:0o400})
  mount(['--bind', file, file])
  mount(['-o','remount,bind,ro',file])
  return { FAMS_PLATFORM_MODE:'attached', FAMS_PLATFORM_CONFIG_PATH:file,
    FAMS_PLATFORM_CONFIG_BYTES:String(config.length), FAMS_PLATFORM_CONFIG_SHA256:sha(config),
    FAMS_PLATFORM_GRANT_SYNTH:randomBytes(32).toString('hex') }
}

async function seedReader() {
  fixture = await import('/work/C/backend/tests/position-seed.ts')
  snapshots = await fixture.confirmChannels()
  assert.deepEqual(snapshots.map(row => row.accountId), ['alipay', 'tonghuashun'])
  console.log('E48_POSITION_CONFIRMED 2')
}

function frontend(rows) {
  const target = '/tmp/target/frontend/dist/'
  assert(!fs.existsSync('/tmp/target'))
  let count = 0
  for (const row of JSON.parse(rows)) {
    if (!row.path.startsWith('frontend/dist/') || !(row.C || row.R)) continue
    const name = row.path.slice('frontend/dist/'.length)
    assert(name === 'diagrams/fams-investment-workflow.html' || /^(assets\/[A-Za-z0-9_.-]+|[A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/.test(name))
    const source = '/work/' + (row.C ? 'C' : 'R') + '/' + row.path
    assert.equal(fs.realpathSync(source), source)
    const content = fs.readFileSync(source)
    const pin = row.C || row.R
    assert.equal(content.length, pin.bytes)
    assert.equal(sha(content), pin.sha256)
    fs.mkdirSync(path.dirname(target + name), {recursive:true})
    fs.writeFileSync(target + name, content, {flag:'wx',mode:0o400})
    count++
  }
  assert.equal(count, 101)
}

async function browserCheck(rows) {
  const { launch } = await import('./position-launch.mjs')
  const { positionTab } = await import('./position-tab.mjs')
  const { bindNavigation } = await import('./guard.mjs')
  const scope = bindNavigation({rows, client:'C', server:'C', page:'/positions',
    subject:'synthetic:default', target:'C84'})
  const browser = await launch()
  const results = []
  try {
    for (const width of [1440, 390]) for (const expected of snapshots) {
      results.push(await positionTab(browser, expected, scope, width))
      assert.equal(browser.contexts().length, 0)
      console.log('E48_POSITION_TAB ' + JSON.stringify(results.at(-1)))
    }
  } finally {
    await browser.close()
  }
  assert(!browser.isConnected())
  assert.equal(results.length, 4)
  return results.length
}

async function inspectPosition() {
  const rows = fs.readFileSync('/work/C/backend/tests/retire19/rows.json')
  assert.equal(sha(rows), V4_ROWS_DIGEST)
  assert.equal(rows.length, V4_ROWS_BYTES)
  frontend(rows)
  let session, service, preview, statuses, tabs = 0
  try {
    const boot = await bootController('e48-positions-c84')
    assert(Number.isSafeInteger(boot.launched.at(-1)?.pid))
    session = await openSession()
    service = await startVersion(session,'C','initial')
    assert.equal(service.loaded.digest,EXPECTED_C.digest)
    preview = await launchPreview(BACKEND)
    const db = new DatabaseSync(APP_DB, {readOnly:true})
    try {
      const revision = () => db.prepare('PRAGMA data_version').get().data_version
      const before = revision()
      const index = await preview.inspect('C', async () => {
        statuses = await fixture.verifyChannels()
      })
      assert(index.equals(fs.readFileSync('/work/C/frontend/dist/index.html')))
      assert.equal(revision(), before)
      console.log('E48_POSITION_HTTP ' + JSON.stringify({ statuses, unchanged:true }))
      if (browserMode) tabs = await browserCheck(rows)
      assert.equal(revision(), before)
      singleWriter('after-position-read')
      assert.equal(LIFECYCLE.observe('backend').info.pid, service.pid)
    } finally { db.close() }
  } finally {
    try { await preview?.stop() } finally {
      try {
        if (session && LIFECYCLE.observe('backend')) await stopVersion(session, 'C-read-only')
      } finally {
        const final = await stopController()
        assert(final.stopped)
      }
    }
  }
  assert.equal(LIFECYCLE.observe('backend'), null)
  assert.equal(LIFECYCLE.observe('controller'), null)
  assert(!writerRecord().present && !gateState().probe.busy)
  assert.deepEqual(backendPort(), [])
  console.log('E48_POSITION_EXIT ' + JSON.stringify({ candidate:service.loaded.digest, ledger:sha(rows),
    confirmations:snapshots.length, requests:statuses.length, tabs, unchanged:true, stopped:true }))
}

try { await inspectPosition() } catch (error) {
  // Keep only a controlled reason and file/line, not requests or response bodies.
  const code = typeof error?.code === 'string' && /^[A-Z_0-9]{3,64}$/.test(error.code) ? error.code : 'POSITION_ERROR'
  const location = String(error?.stack || '').split('\n').map(line =>
    line.match(/^\s+at .*?\/([A-Za-z0-9.-]+\.(?:mjs|js|ts)):(\d+):(\d+)\)?$/)?.slice(1)).filter(Boolean).slice(0, 4)
  console.error('E48_POSITION_FAILURE ' + JSON.stringify({ code, location }))
  process.exitCode = 1
}
