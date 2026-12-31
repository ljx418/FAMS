// Isolated, synthetic history only. Run inside the loopback /work fixture
// after collecting the 658 and 359 business receipts. Never start a host app.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { bootIdentity, lockLifecycle, normalRuntime, portRows } from '../scripts/fams-maintenance-lifecycle.mjs'
import { dbSnapshot, fileIdentity, prepareReadConnection, readFence, scanSteps, verifyGate, watermarks } from './maintenance-reader.mjs'
import { ticks } from './maintenance-start.mjs'
import { checkClosed, fieldFiles, openAfterReadback } from './maintenance-session.mjs'
import { backupReady } from './maintenance-probe.mjs'
import { maintenancePlan } from '../release/readback.mjs'

const database = '/work/C/test.db'
const env = process.env
assert.equal(env.FAMS_ENVIRONMENT, 'development')
assert.equal(env.FAMS_SQLITE_DATABASE_PATH, database)
assert.equal(fs.realpathSync(database), database)
assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
assert(!fs.existsSync('/mnt/c'))
const read = name => fs.readFileSync('/work/' + name)
const ledger = read('ledger.json')
const { plan } = maintenancePlan(ledger)
const legacy = JSON.parse(read('legacy.json'))
assert.equal(legacy.tonghuashun.reviewId, 'synthetic-conflict-review')
const boot = bootIdentity()
const sha = v => createHash('sha256').update(v).digest('hex')
const digest = dbSnapshot(database)
// Separate disposable fixture: change one task between full scans, never
// during a real maintenance lease or in the fixture used for timing.
if (process.argv[2] === '--cache-drift') {
  assert.equal(process.argv.length, 3)
  assert.equal(process.cwd(), '/work/C/backend')
  assert(!fs.existsSync(database + '.writer.lock'))
  const { databaseConfig, prisma } = await import('/work/C/backend/dist/db/prisma.js')
  const { readUnresolvedRecoveryWork } = await import('/work/C/backend/dist/routes/taskRecovery.js')
  const { PrismaClient } = createRequire('/work/C/backend/package.json')('@prisma/client')
  assert.equal(databaseConfig.sqlitePath, database)
  const other = new PrismaClient({ datasources:{ db:{ url:databaseConfig.url } } })
  try {
    await prepareReadConnection(prisma)
    const version = await readFence(prisma)
    const scan = () => watermarks(prisma, readUnresolvedRecoveryWork)
    const previousDigest = async () => {
      const result = { pending:await readUnresolvedRecoveryWork(prisma) }
      for (const model of ['operation','operationTask','dailyReviewRun']) {
        result[model] = await prisma[model].aggregate({ _count:true, _max:{ updatedAt:true } })
      }
      const leases = await prisma.schedulerLease.findMany({
        select:{ name:true, leaseOwner:true, leaseExpiresAt:true, updatedAt:true }, orderBy:{ name:'asc' },
      })
      return sha(JSON.stringify({ ...result, leases }))
    }
    assert.equal(await scan(), await previousDigest())
    assert.equal(await scan(), await scan())
    assert.equal(await readFence(prisma), version)
    // An invalid resolution must become visible to both the fast count and
    // the detailed inspection. Roll each mutation back in the synthetic DB.
    const parent = await other.operation.findFirstOrThrow({
      where:{ type:'daily_portfolio_review', status:'reanchor_resolved' }, include:{ dailyReviewRun:true },
    })
    const review = parent.dailyReviewRun
    const versionId = JSON.parse(parent.resultJson).reanchorGate.decisions[0].versionId
    const wrongLink = JSON.parse(review.reportJson)
    wrongLink.reanchorGate.continuationOperationId = 'synthetic-invalid-link'
    const alter = data => tx => tx.operation.update({ where:{ id:parent.id }, data })
    const report = reportJson => tx => tx.dailyReviewRun.update({ where:{ id:review.id }, data:{ reportJson } })
    const rollback = new Error('ROLLBACK_SYNTHETIC_CHANGE')
    for (const mutate of [
      tx => tx.operationTask.create({ data:{ operationId:parent.id, name:'synthetic', status:'completed', completedAt:new Date(2) } }),
      tx => tx.operation.create({ data:{ parentOperationId:parent.id, userId:parent.userId,
        type:'synthetic', status:'completed', completedAt:new Date(2) } }),
      alter({ resultJson:'{}' }), report('{}'), report(JSON.stringify(wrongLink)),
      tx => tx.strategyVersion.update({ where:{ id:versionId }, data:{ validationJson:'{}' } }),
      alter({ leaseOwner:'synthetic' }), alter({ leaseToken:'synthetic' }),
      alter({ cancelRequested:true }), alter({ completedAt:null }),
    ]) {
      await assert.rejects(other.$transaction(async tx => {
        await mutate(tx)
        for (const inspect of [false,true]) assert.equal((await readUnresolvedRecoveryWork(tx,inspect)).operations,1)
        throw rollback
      }), err => err === rollback)
    }
    assert.equal(await scan(), await previousDigest())
    assert.equal(await readFence(prisma), version)
    assert.equal(legacy.tonghuashun.operationId, 'synthetic-conflict-op')
    await other.operationTask.create({ data:{
      id:'late-synthetic-task', operationId:legacy.tonghuashun.operationId, name:'late', status:'queued',
    } })
    assert.notEqual(await readFence(prisma), version)
    await assert.rejects(scan(), /UNSETTLED_operationTask/)
    const change = data => other.operationTask.update({ where:{ id:'late-synthetic-task' }, data })
    await change({ status:'unknown', completedAt:new Date(2) })
    await assert.rejects(scan(), /UNSETTLED_operationTask/)
    await change({ status:'completed', completedAt:null })
    await assert.rejects(scan(), /UNSETTLED_operationTask/)
    await change({ status:'completed', completedAt:new Date(2) })
    assert.equal(await scan(), await previousDigest())
    const updateParent = data => other.operation.update({where:{ id:legacy.tonghuashun.operationId }, data})
    for (const data of [{ completedAt:null }, { leaseOwner:'local' }, { leaseToken:'local' },
      { leaseExpiresAt:new Date(Date.now()+60000) }]) {
      await updateParent({ completedAt:new Date(2), leaseOwner:null, leaseToken:null, leaseExpiresAt:null, ...data })
      await assert.rejects(scan(), /UNSETTLED_operation$/)
    }
    await updateParent({ leaseOwner:'local', leaseToken:'local', leaseExpiresAt:new Date(1) })
    assert.equal(await scan(), await previousDigest())
    const changeReview = completedAt => other.dailyReviewRun.update({
      where:{ id:'history-bplus-saved' }, data:{ completedAt },
    })
    await changeReview(null)
    await assert.rejects(scan(), /UNSETTLED_dailyReviewRun/)
    await changeReview(new Date(2))
    assert.equal(await scan(), await previousDigest())
    await prisma.$queryRawUnsafe('PRAGMA main.cache_size = -2000')
    await assert.rejects(readFence(prisma), /READ_FENCE/)
  } finally {
    await other.$disconnect()
    await prisma.$disconnect()
  }
  console.log('reader saw external commit; late task and changed cache refused')
  process.exit(0)
}
const pending = process.argv[2] === '--pending'
const slow = process.argv[2] === '--startup-hold'
const closedN = process.argv[2] === '--n-closed'
assert.deepEqual(process.argv.slice(2), pending ? ['--pending'] : slow ? ['--startup-hold'] : closedN ? ['--n-closed'] : [])
const backupDir = '/work/C/backups/automatic'
function directories(create=false) {
  const device=fs.lstatSync(database,{bigint:true}).dev
  return ['/work/C','/work/C/backups',backupDir].map((dir,index)=>{
    if (create && index && !fs.lstatSync(dir,{throwIfNoEntry:false})) fs.mkdirSync(dir,{mode:0o700})
    const st=fs.lstatSync(dir,{bigint:true})
    assert(st.isDirectory() && st.dev===device && fs.realpathSync(dir)===dir,'BACKUP_DIRECTORY')
    return [st.dev,st.ino,st.birthtimeNs]
  })
}
let binding,closedReceipt
const { runVerifiedSqliteBackup } = await import('/work/C/backend/dist/services/runtime/sqliteBackupService.js')
if (closedN) {
  assert.equal(env.FAMS_TEST_ISOLATED_DB,'1')
  assert.equal(env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(env.DATABASE_URL,'file:'+database)
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(dbSnapshot(database),digest)
  assert(!fs.lstatSync(database+'.writer.lock',{throwIfNoEntry:false}))
  binding=directories(true)
  assert.deepEqual(fs.readdirSync(backupDir),[],'BACKUP_NOT_EMPTY')
  assert.deepEqual(directories(),binding)
}
const { manifest:backup, removed } = await runVerifiedSqliteBackup({databasePath:database, backupDir, reason:'r6-readback'})
// A same-volume fixture can exceed the maximum size of a Node Buffer.
const files = () => {
  if (closedN) assert.deepEqual(directories(),binding)
  return fieldFiles({ database, backupDir })
}
const saved = files()
if (closedN) {
  assert.deepEqual(removed,[])
  assert.equal(saved.backupCount,1)
  assert.equal(saved.backupBytes,saved.ledgerBytes)
  assert.deepEqual(JSON.parse(fs.readFileSync(backup.backupPath+'.manifest.json')),backup)
}
const content = createHash('sha256')
for await (const block of fs.createReadStream(backup.backupPath,{highWaterMark:1024*1024})) content.update(block)
assert.equal(content.digest('hex'), backup.sha256)
assert.deepEqual(files(),saved)
env.FAMS_SQLITE_BACKUP_ENABLED = 'true'
const clock = Date.parse(backup.createdAt)
const scheduler = {
  schemaVersion:'fams.sqlite-backup-scheduler.v1', enabled:true, databasePath:database,
  status:'scheduled', lastBackupSha256:backup.sha256, lastBackupPath:backup.backupPath,
  lastCompletedAt:backup.createdAt, nextRunAt:new Date(clock+1000).toISOString(),
}
assert(backupReady(scheduler,backup,clock))
assert.equal(backupReady({ ...scheduler, status:'initializing' },backup,clock), false)
for (const patch of [{enabled:false}, {status:'running'}, {status:'failed'}, {status:'disabled'},
  {databasePath:'/work/Z/test.db'}, {lastBackupSha256:'0'.repeat(64)}, {lastBackupPath:'/work/Z/old.db'},
  {lastCompletedAt:null}, {nextRunAt:backup.createdAt}]) {
  assert.throws(() => backupReady({...scheduler,...patch},backup,clock), /BACKUP_/)
}
let expectedWatermark

async function closedFailures(options) {
  const { input } = options
  const reject = async (patch, error, seen = []) => {
    const events = []
    await assert.rejects(openAfterReadback({ ...options, effect:row => events.push(Object.keys(row)[0]),
      ...patch }), error)
    assert.deepEqual(events, seen)
    assert.equal(dbSnapshot(database), digest)
    assert.equal(portRows(4000).length, 0)
    assert(!fs.existsSync(database + '.writer.lock'))
  }
  if (pending) {
    await reject({}, /RECOVERY_WORK_PENDING/)
    console.log('pending refused')
    return
  }
  await reject({ timeout:undefined }, /LAUNCH_CONTRACT/)
  await reject({ backup:undefined }, /VERIFIED_BACKUP_REQUIRED/)
  await reject({ backup:{ ...backup, databasePath:'/work/other.db' } }, /VERIFIED_BACKUP_REQUIRED/)
  await reject({ env:{ ...env, FAMS_SQLITE_BACKUP_ENABLED:'false' } }, /VERIFIED_BACKUP_REQUIRED/)
  await reject({ fence:() => false }, /FENCE_DRIFT/)
  await reject({ input:{ ...input, role:'N' } }, /^Error: ROLE$/)
  await reject({ input:{ ...input, mode:'strict' } }, /STRICT_ONLY/)
  const mismatch = structuredClone(input.loaded)
  mismatch.web.startTicks = '1'
  await reject({ input:{ ...input, loaded:mismatch } }, /CHECK_FAILED/)
  const changed = structuredClone(input.pins)
  changed.tonghuashun.reportSha256 = 'd'.repeat(64)
  await reject({ input:{ ...input, pins:changed } }, /UNBOUND_SCOPE/)
  const { acquireGate } = await import('../scripts/fams-writer-admission-gate.mjs')
  const busy = acquireGate(database)
  try { await reject({}, /ADMISSION_NOT_CLEAR/) }
  finally { busy.release() }
  let valid = true
  const effects = []
  await reject({
    fence:() => valid && options.fence(),
    effect:row => { valid = false; effects.push(Object.keys(row)[0]) },
  }, /FENCE_DRIFT/)
  assert.deepEqual(effects, ['readback'])
  // Advance only this test parent at the post-exit fence. The child must
  // perform the real read, release custody and still not trigger a launch.
  const { mock } = await import('node:test')
  const now = performance.now.bind(performance)
  let checks = 0
  let shifted
  try {
    await reject({ fence:() => {
      const held = options.fence()
      if (++checks === 2) shifted = mock.method(performance, 'now', () => now() + 46000)
      return held
    } }, error => error.message === 'MAINTENANCE_TIMEOUT' && error.closedReadTiming?.totalMs >= 46000)
    assert.equal(checks, 2)
  } finally { shifted?.mock.restore() }
  console.log('refusals', 12)
}

// An elapsed launch budget must not terminate a backend still booting.
// Observe that exact unregistered child, then retire it in this fixture only.
async function startupHold(options, life) {
  const { stopOwnedGroup } = await import('../scripts/fams-maintenance-safety.mjs')
  const effects = []
  await assert.rejects(openAfterReadback({ ...options, timeout:1, effect:row => effects.push(row) }),
    error => error.code === 'CONTROLLED_START_FAILED' &&
      error.secondary?.some(s => s.code === 'SERVICE_STOP_PENDING' && s.reason?.includes('without TERM')))
  assert.deepEqual(effects.map(e => e.cleanup ?? Object.keys(e)[0]), ['readback','spawnPid','pending'])
  const { spawnPid, identity } = effects[1]
  const deadline = performance.now() + 10000
  while (!portRows(4000).length && performance.now() < deadline) {
    assert(options.fence())
    assert.equal(ticks(spawnPid),identity.startTime)
    await delay(100)
  }
  const ready = life.observe('backend',{allowUnregistered:true})
  assert.equal(ready.info.pid,spawnPid)
  assert.equal(ready.info.startTime,identity.startTime)
  const status = await life.checkReady('backend',ready)
  assert.equal(status.busy,false)
  assert(options.fence())
  verifyGate('/work/C/.fams-writer-admission.gate',spawnPid)
  await stopOwnedGroup(ready.info,ready.members)
  assert.equal(portRows(4000).length,0)
  assert(!fs.existsSync(database + '.writer.lock'))
  console.log('startup held, original generation ready and retired')
}

for (const role of pending ? ['C'] : slow || closedN ? ['N'] : ['N','R','C']) {
  const root = '/work/' + role
  const runtime = root + '/.runtime', lease = root + '/.maintenance-lease'
  fs.mkdirSync(runtime, { mode:0o700 })
  fs.mkdirSync(root + '/logs', { recursive:true, mode:0o700 })
  const life = normalRuntime(root, { env, lease })
  const lock = lockLifecycle(runtime)
  const verify = () => { lock.verify(); return true }
  let web,owned
  try {
    web = await life.launch('frontend', { fence:verify, timeout:8000 })
    const loaded = {
      bootId:boot.bootId, web:{ pid:web.info.pid, startTicks:web.info.startTime },
      slot:plan.slots[role].hash, ledger:plan.contract.rows.sha256, backend:plan[role].digest,
    }
    for (const mode of role === 'C' && !pending ? ['archive','strict'] : ['archive']) {
      const pins = { ...(mode === 'archive' ? legacy : JSON.parse(read('pins.json'))), backend:loaded.backend }
      const authority = {
        schemaVersion:'fams.readback-custody.v1', pid:process.pid, startTicks:ticks(process.pid), ...boot,
        root, mode, authorizedPins:sha(JSON.stringify({ alipay:pins.alipay, tonghuashun:pins.tonghuashun })),
      }
      fs.mkdirSync(lease, { mode:0o700 })
      fs.writeFileSync(lease + '/owner.json', JSON.stringify(authority), { flag:'wx', mode:0o600 })
      owned=fileIdentity(lease+'/owner.json')
      const input = { role, pins, loaded, mode, ledger }
      const options = { root, env, lease, fence:verify, input, database, digest, expectedWatermark,
        backup, timeout:60000 }
      if (role === 'C' && mode === 'archive') await closedFailures(options)
      if (slow) {
        await startupHold(options,life)
      } else if (mode === 'strict') {
        const events = []
        const { receipt, normal, ready } = await openAfterReadback({ ...options,
          effect:row => events.push(Object.keys(row)[0]) })
        assert.deepEqual(events, ['readback','spawnPid','handoff'])
        assert.equal(normal.requests, 16 + normal.backupPolls)
        console.log('normal', receipt.verdict, normal.verdict, normal.requests, normal.backupPolls, events)
        await life.stop('backend', ready, verify)
        assert.equal(portRows(4000).length, 0)
        assert(!fs.existsSync(database + '.writer.lock'))
      } else if (!pending) {
        const start = performance.now()
        const result = await checkClosed(options)
        const totalMs = performance.now()-start
        assert.equal(result.scanMs.length, 2)
        assert.equal(result.scanPartsUs.length,2)
        for (const parts of result.scanPartsUs) assert.deepEqual(Object.keys(parts),scanSteps)
        if (closedN) {
          assert(totalMs<=45000 && result.released && result.requests===14)
          assert.deepEqual(files(),saved)
          assert.equal(portRows(4000).length,0)
          assert(!fs.existsSync(database+'.writer.lock'))
          closedReceipt={ ...saved,totalMs,scanMs:result.scanMs,scanPartsUs:result.scanPartsUs,httpMs:result.httpMs }
        }
        console.log(role, mode, result.verdict, result.requests, result.released, result.scanMs, result.httpMs)
        expectedWatermark = result.watermark
        assert.equal(dbSnapshot(database), digest)
      }
      if (!closedN) {
        fs.unlinkSync(lease + '/owner.json')
        fs.rmdirSync(lease)
      }
    }
  } finally {
    if (web) await life.stop('frontend', web, verify)
    assert.equal(portRows(3000).length, 0)
    if (closedN && owned) {
      verify()
      assert.equal(portRows(4000).length,0)
      assert(!fs.lstatSync(database+'.writer.lock',{throwIfNoEntry:false}))
      assert.equal(dbSnapshot(database),digest)
      assert.deepEqual(files(),saved)
      assert.deepEqual(fs.readdirSync(lease),['owner.json'])
      assert.equal(fileIdentity(lease+'/owner.json'),owned)
      fs.unlinkSync(lease+'/owner.json')
      fs.rmdirSync(lease)
    }
    lock.release()
  }
}
if (closedN) {
  assert(closedReceipt)
  console.log('N_CLOSED_ONLY',JSON.stringify(closedReceipt))
}
