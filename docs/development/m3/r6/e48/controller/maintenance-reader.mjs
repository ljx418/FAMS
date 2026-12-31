// One-shot maintenance reader, not a normal backend or an approval to open it.
// Import only the installed application's route plugins; index.js starts recovery.
import fs from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const check = (value, code) => { if (!value) throw Error(code) }
const hash = value => createHash('sha256').update(value).digest('hex')
const id = v => typeof v === 'string' && /^[A-Za-z0-9][\w.-]{0,127}$/.test(v) && v.toLowerCase() !== 'latest'
const reads = new Set(['findUnique','findFirst','findMany','findUniqueOrThrow','findFirstOrThrow','count','aggregate','groupBy'])
const terminal = ['completed','succeeded','failed','cancelled','partial']

export function historyPaths(pins) {
  const result = new Map()
  for (const account of ['alipay', 'tonghuashun']) {
    const pin = pins?.[account]
    check(pin?.account === account && pin.userId === 'default' && id(pin.reviewId) && id(pin.operationId), 'HISTORY_SCOPE')
    const base = '/api/v1/daily-reviews/' + pin.reviewId
    for (const [key, path] of Object.entries({ detail:base, workflow:base + '/workflow',
      reportHtml:base + '/report.html', operation:'/api/v1/operations/' + pin.operationId })) {
      result.set(path + '?userId=default', { account, key })
    }
  }
  check(result.size === 8 && new Set([pins.alipay.reviewId, pins.alipay.operationId,
    pins.tonghuashun.reviewId, pins.tonghuashun.operationId]).size === 4, 'HISTORY_COLLISION')
  return result
}

export function fileIdentity(file) {
  const s = fs.lstatSync(file, { bigint:true })
  check(s.isFile() && s.nlink === 1n && s.size > 0n && fs.realpathSync(file) === file, 'FILE_IDENTITY')
  return [s.dev, s.ino, s.birthtimeNs, s.size, s.ctimeNs, s.mtimeNs].join(':')
}

// DrvFS reports the kernel's full-file advisory lock as POSIX instead of FLOCK.
// Read the owning descriptor, not the gate file: opening/closing the latter can
// release a POSIX lock held by this process.
export function verifyGate(path, pid = process.pid) {
  check(Number.isSafeInteger(pid) && pid > 0, 'INVALID_GATE_OWNER')
  const dir = '/proc/' + pid
  const s = fs.lstatSync(path, { bigint:true })
  const major = (s.dev >> 8n) & 0xfffn
  const minor = (s.dev & 255n) | ((s.dev >> 12n) & 0xfff00n)
  check(s.isFile() && s.nlink === 1n && fs.realpathSync(path) === path, 'GATE_IDENTITY')
  const key = [major, minor].map(x => x.toString(16).padStart(2, '0')).join(':') + ':' + s.ino
  const held = fs.readdirSync(dir + '/fd').filter(fd => {
    try {
      if (fs.readlinkSync(dir + '/fd/' + fd) !== path) return false
      return fs.readFileSync(dir + '/fdinfo/' + fd, 'utf8').split('\n').some(row => {
        const a = row.trim().split(/\s+/)
        return a.length === 9 && a[0] === 'lock:' && /^\d+:$/.test(a[1]) &&
          ['FLOCK','POSIX'].includes(a[2]) && a[3] === 'ADVISORY' && a[4] === 'WRITE' &&
          /^-?\d+$/.test(a[5]) && a[6] === key && a[7] === '0' && a[8] === 'EOF'
      })
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  })
  check(held.length === 1, 'ADMISSION_LOST')
}

const queryOnly = 'PRAGMA query_only'
const version = 'PRAGMA data_version'
const delta = 'SELECT total_changes() AS changes'
const cache = 'PRAGMA cache_size'
const cacheKiB = 64 * 1024
const safeSql = new Set([queryOnly, version, delta, cache])

// Keep the hot task pages on this one reader, never share a verdict or a
// transaction across scans. The negative value is KiB, not a page count.
export async function prepareReadConnection(db) {
  await db.$queryRawUnsafe('PRAGMA query_only = ON')
  await db.$queryRawUnsafe('PRAGMA main.cache_size = -' + cacheKiB)
}

export async function readFence(db) {
  const one = async sql => {
    const rows = await db.$queryRawUnsafe(sql)
    check(rows.length === 1 && Object.keys(rows[0]).length === 1, 'READ_FENCE')
    return Number(Object.values(rows[0])[0])
  }
  const v = await one(version)
  check(Number.isSafeInteger(v) && v > 0 && await one(queryOnly) === 1 &&
    await one(delta) === 0 && await one(cache) === -cacheKiB, 'READ_FENCE')
  return v
}

const leaseFields = { leaseOwner:true, leaseToken:true, leaseExpiresAt:true }
export const scanSteps = Object.freeze(['pending','operation','taskStatus','taskCompletion','dailyReviewRun','leases'])

export async function watermarks(db, readUnresolvedRecoveryWork, now = new Date(), partsUs = {}) {
  let start = performance.now()
  function mark(step) {
    const end = performance.now()
    partsUs[step] = Math.floor((end - start) * 1000)
    start = end
  }
  // Let the installed service validate reanchor decisions, strategy versions and
  // the exact continuation. Even its clean queued alert exemption is not idle.
  const pending = await readUnresolvedRecoveryWork(db)
  const ops = pending.classification.operations
  check(pending.operations === 0 && pending.dailyReviews === 0 &&
    ops.cleanQueuedCheckAlertsExcluded === 0 && ops.checkAlertScanCapped === false &&
    ops.reanchorScanCapped === false, 'RECOVERY_WORK_PENDING')
  mark('pending')
  const result = { pending }
  for (const model of ['operation','operationTask','dailyReviewRun']) {
    if (model === 'operationTask') {
      // COUNT(status) uses the existing (operationId,status) index. COUNT(*)
      // over the same predicate makes Prisma select the id and read wide rows.
      const bad = await db.operationTask.aggregate({
        where:{ status:{ notIn:terminal } }, _count:{ status:true },
      })
      check(bad._count.status === 0, 'UNSETTLED_operationTask')
      mark('taskStatus')
    }
    // On the two wide tables a combined COUNT/MAX makes SQLite walk the
    // payload overflow pages even with an index. Use the scan's data_version
    // fence: Prisma's SQLite batch transaction requests a write lock.
    const counts = { _count:{ _all:true, completedAt:true, ...(model === 'operation' ? leaseFields : {}) } }
    const latest = { _max:{ updatedAt:true } }
    const combined = model === 'operationTask'
    const totals = await db[model].aggregate(combined ? { ...counts, ...latest } : counts)
    const { _count } = totals
    check(Number.isSafeInteger(_count._all) && _count._all >= 0 &&
      _count.completedAt === _count._all, 'UNSETTLED_' + model)
    const { _max } = combined ? totals : await db[model].aggregate(latest)
    check(_count._all === 0 ? _max?.updatedAt === null :
      _max?.updatedAt instanceof Date && Number.isFinite(_max.updatedAt.getTime()), 'WATERMARK_' + model)
    if (model === 'operation') {
      // Aggregate totals cannot prove which lease belongs to which row.
      // Skip the row-level check only when all three columns are empty.
      if (Object.keys(leaseFields).some(key => _count[key] !== 0)) {
        const where = { OR:[{ leaseExpiresAt:{ gt:now } }, { leaseOwner:{ not:null }, leaseExpiresAt:null },
          { leaseToken:{ not:null }, leaseExpiresAt:null }] }
        check(await db.operation.count({ where }) === 0, 'UNSETTLED_operation')
      }
    }
    result[model] = { _count:_count._all, _max }
    mark(model === 'operationTask' ? 'taskCompletion' : model)
  }
  const leases = await db.schedulerLease.findMany({
    select:{ name:true, leaseOwner:true, leaseExpiresAt:true, updatedAt:true }, orderBy:{ name:'asc' },
  })
  check(leases.every(l => l.leaseExpiresAt ? l.leaseExpiresAt <= now : l.leaseOwner == null), 'SCHEDULER_ACTIVE')
  mark('leases')
  return hash(JSON.stringify({ ...result, leases }))
}

export function dbSnapshot(file) {
  const rows = [file, file + '-wal', file + '-journal'].map(path =>
    fs.lstatSync(path, { throwIfNoEntry:false }) ? fileIdentity(path) : null)
  check(rows[0] && !rows[2], 'RECOVERY_REQUIRED')
  return hash(JSON.stringify(rows))
}

export async function withReader({ backend, pins, databaseIdentity, fence, role }, inspect) {
  check(process.cwd() === backend && fs.realpathSync(backend) === backend, 'BACKEND_IDENTITY')
  check(fence() === true, 'MAINTENANCE_FENCE')
  const paths = historyPaths(pins)
  const load = name => import(pathToFileURL(backend + '/dist/' + name + '.js').href)
  const { databaseConfig:config, prisma:db } = await load('db/prisma')
  const file = config.sqlitePath
  const params = new URLSearchParams(config.url.split('?')[1])
  check(config.kind === 'sqlite' && file && fileIdentity(file) === databaseIdentity &&
    params.getAll('connection_limit').join(',') === '1', 'EXISTING_SINGLE_CONNECTION_REQUIRED')
  const { assertNormalStartupAllowed } = await load('db/sqliteWriterShutdown')
  const { acquireSqliteWriterLock } = await load('db/sqliteWriterLock')
  const { taskRecoveryPaused, setRetiredTaskRecoveryReview } = await load('db/taskRecoveryMode')
  check(!['FAMS_TASK_RECOVERY_MODE','FAMS_PAUSED_PROBE_SESSION','FAMS_TASK_RECOVERY_QUARANTINE']
    .some(key => Object.hasOwn(process.env,key)) && !taskRecoveryPaused(), 'RESTRICTED_START')
  const exit = process.env.FAMS_ENVIRONMENT === 'production'
    ? (await load('routes/taskRecoveryLegacyExit')).readCompletedLegacyExit : null
  const proof = exit?.()
  if (exit) {
    check(proof?.archived && proof.previousReviewId, 'EXIT_BINDING')
    setRetiredTaskRecoveryReview(proof.previousReviewId)
  }
  assertNormalStartupAllowed(file)
  const initial = dbSnapshot(file)
  const gate = file.slice(0, file.lastIndexOf('/')) + '/.fams-writer-admission.gate'
  const lock = await acquireSqliteWriterLock(file, { allowStaleRecovery:false })
  let app, connected = false, poisoned = false, gateId, lockId, result
  const verifyOwnership = () => {
    check(fileIdentity(lock.lockPath) === lockId && fileIdentity(gate) === gateId &&
      lock.metadata.pid === process.pid && lock.metadata.databasePath === file &&
      fs.readFileSync(lock.lockPath,'utf8') === JSON.stringify(lock.metadata) + '\n', 'WRITER_IDENTITY')
    verifyGate(gate)
  }
  function verify() {
    verifyOwnership()
    assertNormalStartupAllowed(file)
    check(fence() === true && dbSnapshot(file) === initial && !poisoned && !taskRecoveryPaused(), 'MAINTENANCE_DRIFT')
  }
  try {
    lockId = fileIdentity(lock.lockPath)
    gateId = fileIdentity(gate)
    verify()
    if (exit) {
      const after = exit()
      check(after.archived === proof.archived && after.previousReviewId === proof.previousReviewId, 'EXIT_DRIFT')
    }
    connected = true
    await db.$connect()
    await prepareReadConnection(db)
    db.$use(async (params, next) => {
      const healthRead = params.action === 'queryRaw' && Array.isArray(params.args) &&
        params.args.length === 1 && safeSql.has(params.args[0])
      if (!reads.has(params.action) && !healthRead) {
        poisoned = true
        throw Error('MAINTENANCE_WRITE_REFUSED')
      }
      return next(params)
    })
    const baseVersion = await readFence(db)
    const { runtimeHealthService } = await load('services/runtime/runtimeHealthService')
    const { readUnresolvedRecoveryWork } = await load('routes/taskRecovery')
    const { dailyReviewRoutes } = await load('routes/dailyReview')
    const { operationRoutes } = await load('routes/operation')
    const capabilities = new Set()
    if (role === 'C') for (const channel of ['alipay','tonghuashun']) {
      capabilities.add('/health/capabilities/' + channel)
    }
    const secret = randomBytes(32).toString('hex')
    const fastify = createRequire(backend + '/package.json')('fastify')
    app = fastify({ logger:false, bodyLimit:1024, forceCloseConnections:true })
    // The two complete queue scans bracket the entire read-only HTTP proof.
    // A health request checks that same connection and fence, not a third scan.
    const scanMs = [], scanPartsUs = []
    const quiet = async () => {
      verify()
      const parts = {}
      const start = performance.now()
      const digest = await watermarks(db, readUnresolvedRecoveryWork, new Date(), parts)
      scanMs.push(Math.ceil(performance.now() - start))
      scanPartsUs.push(parts)
      check(await readFence(db) === baseVersion, 'SQLITE_CHANGED')
      verify()
      return digest
    }
    const before = await quiet()
    app.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'no-store')
      if (request.method !== 'GET' || request.ip !== '127.0.0.1' ||
        request.headers['x-fams-maintenance'] !== secret ||
        !(paths.has(request.raw.url) || capabilities.has(request.raw.url) || request.raw.url === '/health')) {
        return reply.code(403).send({code:'MAINTENANCE_ONLY'})
      }
      verify()
    })
    app.get('/health', async () => {
      const health = await runtimeHealthService.check({ prisma:db, lightweight:true, forceRefresh:true })
      check(health.status === 'healthy' && health.sqliteHealthy === true &&
        health.recoveryReadiness?.ready === true, 'RECOVERY_NOT_READY')
      check(await readFence(db) === baseVersion, 'SQLITE_CHANGED')
      verify()
      return { schemaVersion:'fams.maintenance.v1', status:'maintenance', pid:process.pid,
        generatedAt:new Date().toISOString(), watermark:before }
    })
    // Scope the installed admission hooks to the capability routes alone.
    // The scanner has not run; admission is intentionally closed.
    if (capabilities.size) {
      const { installAdmission } = await load('services/runtime/serverAdmission')
      await app.register(async instance => installAdmission(instance, () => lock, () => false))
    }
    await app.register(dailyReviewRoutes,{prefix:'/api/v1/daily-reviews'})
    await app.register(operationRoutes,{prefix:'/api/v1/operations'})
    await app.listen({host:'127.0.0.1',port:4000})
    const httpStart = performance.now()
    result = await inspect({ secret, paths, watermark:before })
    const httpMs = Math.ceil(performance.now() - httpStart)
    check(httpMs <= 30000, 'READBACK_HTTP_TIMEOUT')
    check(await quiet() === before, 'WATERMARK_DRIFT')
    result = { ...result, scanMs, scanPartsUs, httpMs }
  } finally {
    // Do not drop admission under a failed close/disconnect; the supervisor
    // must check the child exit and the record before any subsequent launch.
    if (app) await app.close()
    if (connected) await db.$disconnect()
    verifyOwnership()
    await lock.release()
    check(!fs.lstatSync(lock.lockPath, {throwIfNoEntry:false}), 'WRITER_RELEASE_UNCONFIRMED')
  }
  check(fence() === true && dbSnapshot(file) === initial && !poisoned, 'MAINTENANCE_DRIFT')
  return result
}
