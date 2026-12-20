import type { FastifyInstance } from 'fastify'
import { createRequire } from 'node:module'
import { stat } from 'node:fs/promises'
import { databaseConfig, prisma } from '../../db/prisma.js'
import type { SqliteWriterLock } from '../../db/sqliteWriterLock.js'
import { getStartupReadiness } from '../../startupRecovery.js'
import { runtimeHealthService } from './runtimeHealthService.js'
import { assertReviewBudgetAvailable, scope } from './reviewBudgetFence.js'
import { heartbeatProbe, marketProviderProbe, writerLockProbe, type ReadinessProbe } from './runtimeReadiness.js'

function observe(read: () => Promise<boolean> | boolean): ReadinessProbe {
  return async () => {
    const observedAt = Date.now()
    return { ok: await read(), observedAt, expiresAt: observedAt + 1000 }
  }
}

// Pin the file opened at startup. Never recreate a missing file on a probe.
export async function databaseFence(path: string) {
  const start = await stat(path, { bigint: true })
  return async () => {
    const now = await stat(path, { bigint: true })
    return now.isFile() && now.dev === start.dev && now.ino === start.ino
  }
}

type Scans = ReturnType<typeof getStartupReadiness>['startupRecovery']

export function assertNewTask(type: string, scans: Scans) {
  const lane = type === 'portfolio_management_review' ? 'portfolioMcpReviews'
    : ['daily_portfolio_review','alipay_restricted_current_advice_review'].includes(type) ? 'dailyReviews'
    : 'operations'
  if (scans[lane].status !== 'completed')
    throw Object.assign(Error('RECOVERY_NOT_READY:' + lane), { statusCode:503, code:'RECOVERY_NOT_READY' })
}

async function schemaReadable() {
  // Resolve the actual columns used for R2 writes, including an empty database.
  await prisma.operation.findFirst({ select: { id:true, userId:true, status:true, type:true, updatedAt:true,
    idempotencyKey:true, leaseToken:true, leaseOwner:true, heartbeatAt:true, leaseExpiresAt:true, cancelRequested:true } })
  return true
}

// Only the proved read-only history index may reuse a successful schema read.
// data_version is connection-local: this observer never writes and lives for
// one app. A commit from Prisma (or any other connection) changes its value.
function historySchema(app: FastifyInstance, path: string) {
  type Observer = { prepare: (sql: string) => { get(): { data_version?: unknown } }; close(): void }
  let reader: Observer | undefined
  let version: (() => number | undefined) | undefined
  let checked: number | undefined
  let attempted = false
  function close() {
    version = undefined
    checked = undefined
    reader?.close()
    reader = undefined
  }
  app.addHook('onClose', async () => { close() })

  function current() {
    try {
      if (!attempted) {
        attempted = true
        // node:sqlite is optional on older runtimes. Never open in create mode.
        const [major, minor] = process.versions.node.split('.').map(Number)
        if (major < 22 || (major === 22 && minor < 13)) return undefined
        const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
          DatabaseSync: new (file: string, options: { readOnly: true }) => Observer
        }
        reader = new DatabaseSync(path, { readOnly: true })
        const stmt = reader.prepare('PRAGMA data_version')
        version = () => {
          const value = stmt.get()?.data_version
          return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
        }
      }
      return version?.()
    } catch {
      close()
      return undefined
    }
  }

  return async () => {
    const before = current()
    if (before !== undefined && checked === before) return true
    checked = undefined
    const ok = await schemaReadable()
    if (ok && before !== undefined && current() === before) checked = before
    return ok
  }
}

export async function installAdmission(app: FastifyInstance, lock: () => SqliteWriterLock | null, accepting: () => boolean) {
  const path = databaseConfig.sqlitePath
  if (!path || databaseConfig.kind !== 'sqlite') return
  const sameDatabase = await databaseFence(path)
  const historyReadable = historySchema(app, path)
  const canAdmit = () => {
    const state = getStartupReadiness()
    return accepting() && state.writerLockValid && !state.stopping
  }
  // Check at insertion, after idempotent lookups, including scheduler and MCP.
  prisma.$use(async (params, next) => {
    if (params.model === 'Operation' && ['create','createMany'].includes(params.action)) {
      const data = params.args.data
      const scans = getStartupReadiness().startupRecovery
      for (const row of Array.isArray(data) ? data : [data]) assertNewTask(row.type, scans)
    }
    return next(params)
  })
  app.addHook('onRequest', async (req, reply) => {
    // Legacy GET handlers can materialize a projection. Exempt only known pure reads.
    if (['GET','HEAD'].includes(req.method) && [
      '/health','/health/capabilities/:channel','/api/v1/operations/:id',
      '/api/v1/workflows/executions/:id','/api/v1/daily-reviews/:id',
    ].includes(req.routeOptions.url ?? '')) return
    const schema = (req.method === 'GET' || req.method === 'HEAD') && req.routeOptions.url === '/api/v1/daily-reviews/'
      ? historyReadable : schemaReadable
    const ok = canAdmit() && await sameDatabase().catch(() => false) && await schema().catch(() => false)
    if (!ok) return reply.code(503).send({code:'WRITER_OR_SCHEMA_UNAVAILABLE'})
  })
  app.get('/health/capabilities/:channel', async (req, reply) => {
    const { channel } = req.params as {channel:string}
    if (channel !== 'alipay' && channel !== 'tonghuashun') return reply.code(404).send()
    if (!await sameDatabase().catch(()=>false)) return reply.code(503).send({code:'DATABASE_CHANGED'})
    const userId='default'
    const asOf = Date.now()
    const version = 'r2-v1'
    const capture = await prisma.screenshotCapture.findFirst({
      where:{ userId, accountSource:channel, status:'confirmed', documentType:channel==='alipay'?'fund_portfolio':'holding' },
      orderBy:{confirmedAt:'desc'},select:{sha256:true,confirmedAt:true,capturedAt:true},
    }).catch(()=>null)
    const at = capture?.capturedAt?.getTime()
    const report = await runtimeHealthService.check({prisma,lightweight:true,readiness:{
      scope:{principalId:userId,accountId:channel,channel,version,inputHash:capture?.sha256||'missing',asOf:at??asOf},
      probes:{
        identity:observe(async()=>!!await prisma.user.findUnique({where:{id:userId},select:{id:true}})),
        account:observe(()=>Boolean(capture?.sha256 && at && at<=asOf && capture.confirmedAt && capture.confirmedAt.getTime()<=asOf)),
        channel:observe(()=>getStartupReadiness().startupRecovery.dailyReviews.status==='completed'),
        history:observe(async()=>{
          const rows = await prisma.dailyReviewRun.findMany({
            where:{userId,operation:{is:{userId,type:'daily_portfolio_review'}}},
            select:{operation:{select:{type:true,inputJson:true}},reportJson:true},
            orderBy:{generatedAt:'desc'},take:50,
          })
          return rows.some(row=>row.operation && scope(row.operation)===(channel==='alipay'?'alipay':'broker')
            && Boolean(row.reportJson && row.reportJson!=='{}'))
        }),
        database:observe(sameDatabase),schema:observe(schemaReadable),
        writer:writerLockProbe(lock(),path),admission:observe(canAdmit),
        budget:observe(async()=>{await assertReviewBudgetAvailable(prisma,userId,channel==='alipay'?'alipay':'broker');return true}),
        market:marketProviderProbe(prisma,channel==='alipay'?'eastmoney':'tencent_raw',60_000),
        research:heartbeatProbe(async scope=>{
          const row=await prisma.schedulerLease.findUnique({where:{name:'research-reader:'+scope.version+':'+scope.accountId}})
          if(!row?.heartbeatAt||!row.leaseExpiresAt||!row.leaseOwner)return null
          return {version:scope.version,status:'ready',observedAt:row.heartbeatAt.getTime(),expiresAt:row.leaseExpiresAt.getTime()}
        }),
      },
    }})
    return { ...report.capabilities, technicalOnly:true, basicCacheHit:report.basicCacheHit }
  })
}
