// Isolated, synthetic history only. Run inside the loopback /work fixture
// after collecting the 658 and 359 business receipts. Never start a host app.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { bootIdentity, lockLifecycle, normalRuntime, portRows } from '../scripts/fams-lifecycle-coordination.mjs'
import { dbSnapshot, prepareReadConnection, readFence, verifyGate, watermarks } from './maintenance-reader.mjs'
import { ticks } from './maintenance-start.mjs'
import { checkClosed, openAfterReadback } from './maintenance-session.mjs'
import { backupReady } from './maintenance-probe.mjs'

const database = '/work/C/test.db'
const env = process.env
assert.equal(env.FAMS_ENVIRONMENT, 'development')
assert.equal(env.FAMS_SQLITE_DATABASE_PATH, database)
assert.equal(fs.realpathSync(database), database)
assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
assert(!fs.existsSync('/mnt/c'))
const read = name => fs.readFileSync('/work/' + name)
const ledger = read('ledger.json')
const { plan } = JSON.parse(read('release/bplus/assembly-242.json'))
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
assert.deepEqual(process.argv.slice(2), pending ? ['--pending'] : slow ? ['--startup-hold'] : [])
const { runVerifiedSqliteBackup } = await import('/work/C/backend/dist/services/runtime/sqliteBackupService.js')
const { manifest:backup } = await runVerifiedSqliteBackup({
  databasePath:database, backupDir:'/work/C/backups/automatic', reason:'r6-readback',
})
assert.equal(sha(fs.readFileSync(backup.backupPath)), backup.sha256)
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
  const { stopOwnedGroup } = await import('../scripts/mainline-publication-safety.mjs')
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

for (const role of pending ? ['C'] : slow ? ['N'] : ['N','R','C']) {
  const root = '/work/' + role
  const runtime = root + '/.runtime', lease = root + '/.maintenance-lease'
  fs.mkdirSync(runtime, { mode:0o700 })
  fs.mkdirSync(root + '/logs', { recursive:true, mode:0o700 })
  const life = normalRuntime(root, { env, lease })
  const lock = lockLifecycle(runtime)
  const verify = () => { lock.verify(); return true }
  try {
    const web = await life.launch('frontend', { fence:verify, timeout:8000 })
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
        const result = await checkClosed(options)
        assert.equal(result.scanMs.length, 2)
        console.log(role, mode, result.verdict, result.requests, result.released, result.scanMs, result.httpMs)
        expectedWatermark = result.watermark
        assert.equal(dbSnapshot(database), digest)
      }
      fs.unlinkSync(lease + '/owner.json')
      fs.rmdirSync(lease)
    }
    await life.stop('frontend', web, verify)
    assert.equal(portRows(3000).length, 0)
  } finally { lock.release() }
}
