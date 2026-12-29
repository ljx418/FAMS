// Runs only in the sealed browser chroot, against two copies of the same
// synthetic ledger. The public ports and Host headers stay fixed across pairs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import { DatabaseSync, backup } from 'node:sqlite'
import { launchPreview } from './runtime-k11.mjs'
import { navigationBuild, pages } from './guard.mjs'
import { readProfile } from './read-profile.mjs'
import { inspectAccountStorage } from './nav-storage.mjs'

const sha = v => createHash('sha256').update(v).digest('hex')
const mount = args => execFileSync('/usr/bin/mount', args)
const loop = '127.0.0.1'
const root = '/work/C/backend/tests/'
const sides = ['N','C']
const emit = (key, data) => console.log('E48_NAV_' + key + ' ' + JSON.stringify(data))

assert.deepEqual(process.argv.slice(2), ['diagnose'])
const pass = process.env.E48_NAV_PASS
assert.match(pass,/^(check|[0-9]|10)$/)
assert.equal(process.cwd(), '/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
assert.equal(fs.statfsSync('/').type,0x01021994)
for (const name of ['/home','/mnt','/root','/work/C/test.db','/work/N/test.db']) assert(!fs.existsSync(name))
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()),['lo'])
assert(!fs.readFileSync('/proc/net/route','utf8').split('\n').some(row=>row.trim().split(/\s+/)[1] === '00000000'))
const rows = fs.readFileSync(root+'retire19/rows.json')
assert.equal(sha(rows), navigationBuild('CAP185').ledger)

// Keep a single owner for every connection. The switch carries raw TCP only;
// no header changes, saved responses, generated results or error retries.
const servers = []
const connections = new Set()
const failures = []
let owner = null
const ports = { N:1, C:2 }
async function listen(port) {
  const server = net.createServer(client => {
    const role = owner
    if (!ports[role]) { failures.push('unowned connection'); client.destroy(); return }
    const up = net.connect(port+100+ports[role],loop)
    for (const [src, dst] of [[client,up],[up,client]]) {
      connections.add(src)
      src.on('error', e => { if (!dst.destroyed) failures.push(e.code) })
      src.on('close', () => { connections.delete(src); dst.destroy() })
      src.pipe(dst)
    }
  })
  server.listen(port, loop)
  await once(server,'listening')
  servers.push(server)
}

async function leave() {
  owner = null
  const closing = [...connections].map(socket => new Promise(resolve => {
    socket.once('close', resolve)
    socket.destroy()
  }))
  await Promise.all(closing)
  assert.equal(connections.size,0)
  assert.deepEqual(failures,[])
}

// N's existing-storage reader accepts the repository layout only. Generate the
// shared core in a NEW synthetic DB, leaving account storage to the original
// application initializer. This never migrates either release or a ledger.
async function seedCommonLedger() {
  const schema = fs.readFileSync('prisma/schema.prisma','utf8')
  assert.equal(sha(schema),'00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164')
  const last = schema.indexOf('// Two-strategy development candidate. No production migration is authorized.')
  const core = schema.slice(0,last)
  assert.equal(sha(core),'fafc6ac451931df8baaca6e2c207370e40dc839f6b0837b293449ae6185a4d93')
  assert.deepEqual([...schema.slice(last).matchAll(/^model (\w+) /gm)].map(m=>m[1]), [
    'PlatformCandidateMutex','PlatformAccountContext','PlatformAccountEntity','PlatformAccountCommand','PlatformAccountAudit'
  ])
  const code = fs.readFileSync(root+'r6switchEvidence.ts','utf8')
  assert.equal(sha(code),'932f5bc8ea835d575b3a113683656eb24f7bd794b63f6639ac23a67fe368261a')
  const push = "'db','push','--skip-generate'"
  assert.equal(code.split(push).length,2)
  const seedCode = code.replace(push,push+",'--schema','/work/C/backend/tests/nav-core.prisma'")
  fs.writeFileSync(root+'nav-core.prisma',core,{flag:'wx',mode:0o400})
  fs.writeFileSync(root+'nav-seed.ts',seedCode,{flag:'wx',mode:0o400})
  const {seed} = await import(root+'nav-seed.ts')
  assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
  assert(!fs.existsSync('/work/C/test.db'))
  await seed()
  const coreDB = new DatabaseSync('/work/C/test.db',{readOnly:true})
  try {
    assert.deepEqual(coreDB.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'Platform*'").all(),[])
  } finally { coreDB.close() }
}

function assertSharedStorage(db) {
  const storage = inspectAccountStorage(db)
  assert.equal(storage.layout,'repository')
  assert.deepEqual(storage.problems,[])
}

async function installed(role, grant) {
  const data = fs.readFileSync(root+'nav-fixture.ts','utf8')
  assert.equal(sha(data),'252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b')
  const db = '/work/'+role+'/test.db'
  const local = root+'nav-'+role+'.ts'
  // The install runner already checks both complete dist layers. Check their
  // actual CAP185 read-only mount origins as well, before either ledger exists.
  const code = data.replace("export const db = '/work/C/test.db'", "export const db = '"+db+"'")
    .replace(": '/build.ready'", ": '/work/kit/C/backend/dist'")
  assert(code.includes("export const db = '"+db+"'") && code.includes("'/work/kit/C/backend/dist'"))
  fs.writeFileSync(local,code,{flag:'wx',mode:0o400})
  const helper = await import(local)
  assert.equal(helper.db,db)
  process.env.DATABASE_URL='file:'+db
  process.env.FAMS_SQLITE_DATABASE_PATH=db
  const info = helper.isolation('installed')
  Object.assign(helper.isolatedEnv, grant, { FAMS_SQLITE_JOURNAL_MODE:'DELETE' })
  emit('INSTALL',{role,info,adapter:sha(code)})
  return helper
}

function tracked(row) {
  return row.userId === 'default' && row.workflowKey === 'alipay_complete_research' &&
    row.profileVersion === '1.6.0' && row.isActive === 1
}

// N's health reader upserts this profile. Only this timestamp may change,
// and only in the measured interval with one commit per observed health call.
function profileWindow(db, role) {
  const time = () => {
    const active = db.prepare('SELECT * FROM AnalysisWorkflowProfile').all().filter(tracked)
    assert.equal(active.length, 1)
    assert(Number.isSafeInteger(active[0].updatedAt))
    return active[0].updatedAt
  }
  const before = role === 'N' ? time() : null
  const start = Date.now()
  return (commits, reads) => {
    assert.equal(commits,role === 'N' ? reads : 0)
    if (role === 'C') return
    const after = time()
    assert(after > before && after >= start && after <= Date.now())
  }
}

function stamp(db) {
  const hashes = {}
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
  for (const {name} of tables) {
    assert.match(name,/^[a-zA-Z_][a-zA-Z_0-9]*$/)
    const all = db.prepare('SELECT * FROM "' + name + '"').all()
    if (name === 'AnalysisWorkflowProfile') {
      for (const row of all) if (tracked(row)) delete row.updatedAt
    }
    hashes[name] = sha(JSON.stringify(all))
  }
  assert(Object.hasOwn(hashes,'AnalysisWorkflowProfile') && Object.hasOwn(hashes,'DailyReviewRun'))
  return hashes
}

const state = {}
const version = db => db.prepare('PRAGMA data_version').get().data_version
async function verifyPage(role,fixture) {
  const { preview, db, service } = state[role]
  owner = role
  try {
    const index = await preview.inspect(role,async () => {})
    assert(index.equals(fs.readFileSync('/work/'+role+'/frontend/dist/index.html')))
    const health = async () => {
      const value = await service.api('/health')
      assert.equal(value.status,'ok')
    }
    await health()
    const stable = stamp(db)
    const healthWindow = profileWindow(db,role)
    const v0 = version(db)
    await health()
    assert.deepEqual(stamp(db),stable)
    const v1 = version(db)
    healthWindow(v1-v0,1)
    let calls = 0
    for (const page of pages.slice(1)) {
      const profile = readProfile({rows, client:role, server:role, page})
      for (const [i,url] of profile.urls.entries()) {
        const res = await fetch(url.replace('localhost',loop), {
          redirect:'error', headers:{connection:'close'}, signal:AbortSignal.timeout(5000),
        })
        assert.equal(res.status,200,page+':'+i)
        profile.verify(i,await res.json())
        calls++
      }
    }
    assert.equal(calls,13)
    // The fixture returns its own accumulated statuses. Consume exactly
    // one verified session per server; no previous replies count twice.
    const replies = await fixture.verifyChannels()
    assert.equal(replies.length,15)
    emit('SESSION',{role,replies:replies.splice(0,15)})
    assert.deepEqual(stamp(db),stable)
    assert.equal(version(db),v1)
    emit('READS',{role,index:sha(index),tables:Object.keys(stable).length,healthWrites:v1-v0,calls})
  } finally { await leave() }
}

async function open() {
  const grant = readerConfig()
  // End setup on the C paths used by the original business seed.
  for (const role of sides) state[role] = { helper:await installed(role, grant) }
  await seedCommonLedger()
  const fixture = await import('/work/C/backend/tests/position-seed.ts')
  const expected = await fixture.confirmChannels()
  assert.deepEqual(expected.map(s=>s.accountId), ['alipay','tonghuashun'])
  const original = new DatabaseSync(state.C.helper.db,{readOnly:true})
  try {
    assert(!fs.existsSync(state.N.helper.db))
    await backup(original,state.N.helper.db)
    const mirror = new DatabaseSync(state.N.helper.db,{readOnly:true})
    try {
      assertSharedStorage(original)
      assertSharedStorage(mirror)
      assert.deepEqual(stamp(original),stamp(mirror))
      assert.notEqual(fs.statSync(state.N.helper.db).ino,fs.statSync(state.C.helper.db).ino)
    } finally { mirror.close() }
  } finally { original.close() }

  // Runtime health looks for a verified sibling of each ledger, not just
  // a valid database. Keep the original C seed and the independent N copy.
  const databasePath = state.N.helper.db
  const backupDir = '/work/N/backups'
  assert.equal(databasePath,'/work/N/test.db')
  assert(!fs.existsSync(backupDir))
  const space = fs.statfsSync('/work/N')
  const bytes = fs.statSync(databasePath).size
  assert(space.bavail * space.bsize > bytes + 8 * 1024 * 1024)
  const {runVerifiedSqliteBackup} = await import('/work/C/backend/src/services/runtime/sqliteBackupService.ts')
  const {manifest} = await runVerifiedSqliteBackup({databasePath,backupDir,reason:'r6-isolated'})
  assert.equal(manifest.databasePath,databasePath)
  assert.equal(manifest.integrityCheck,'ok')
  assert.equal(manifest.foreignKeyViolationCount,0)
  assert.equal(sha(fs.readFileSync(manifest.backupPath)),manifest.sha256)
  emit('BACKUP',{role:'N',bytes:manifest.backupSizeBytes,digest:manifest.sha256})

  await listen(3000)
  await listen(4000)
  for (const role of sides) {
    const s = state[role]
    s.service = await s.helper.start(role,4100+ports[role],()=>s.helper.vacant())
    s.db = new DatabaseSync(s.helper.db,{readOnly:true})
    s.preview = await launchPreview(s.service.base,role,3100+ports[role])
    await verifyPage(role,fixture)
  }
  return expected
}

async function measuredVisit(role, visit) {
  const {db} = state[role]
  const other = state[role === 'N' ? 'C' : 'N'].db
  const before = version(db)
  const outside = version(other)
  const baseline = stamp(db)
  const sessionWindow = profileWindow(db,role)
  assert.equal(owner,null)
  owner = role
  try {
    const result = await visit()
    const commits = version(db) - before
    assert.deepEqual(stamp(db),baseline)
    assert.equal(version(other),outside)
    // N's /health updates an existing profile timestamp. Do not equate this
    // with C's stronger guarantee of a physically read-only session.
    sessionWindow(commits,result.health)
    return {...result, commits, ledger:sha(JSON.stringify(baseline))}
  } finally { await leave() }
}

async function close() {
  const failed = []
  for (const role of [...sides].reverse()) {
    const s = state[role]
    for (const act of [
      ()=>s?.db?.close(), ()=>s?.preview?.stop(), ()=>s?.service?.stop(), ()=>s?.service?.cleanup(),
    ]) try { await act() } catch(e) { failed.push(e) }
  }
  for (const server of servers) await new Promise(resolve => server.close(resolve))
  if (failed.length) throw new AggregateError(failed,'unclean service stop')
  assert.equal(connections.size,0)
  assert.deepEqual(failures,[])
}

try {
  const snapshots = await open()
  const {accountId,principalId,asOf,snapshotId,sourceSetSha256,holdings} = snapshots[0]
  // Minimize the log only. The transition checker needs the full input,
  // including accountGroup, unprojected holdings and cash.
  const expected = {accountId,principalId,asOf,snapshotId,sourceSetSha256,
    holdings:holdings.map(({holdingId,symbol,quantity})=>({holdingId,symbol,quantity}))}
  emit('PAIR',{roles:sides,accounts:snapshots.map(s=>s.accountId),expected})
  // Resolve the real deployed imports even during the browser-free check.
  const {measure} = await import('./nav-timing.mjs')
  const {plan} = await import('./nav-plan.mjs')
  assert.equal(plan('CAP185').length,330)
  assert.equal(typeof (await import('./position-launch.mjs')).launch, 'function')
  assert.equal(typeof (await import('./position-tab.mjs')).positionTab, 'function')
  assert.equal(typeof (await import('./live-tab.mjs')).openTab, 'function')
  if (pass !== 'check') await measure(Number(pass),rows,snapshots[0],measuredVisit,emit)
} finally { await close() }
emit('EXIT',{clean:true})
