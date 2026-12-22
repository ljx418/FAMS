// Only loaded by the isolated C65 reader once all timed servers have stopped.
import assert from 'node:assert/strict'
import { realpathSync, renameSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { pinDatabase, bindWriterFence } from './history-fences.mjs'

export async function checkHistory({db, unchanged, expected, hash, vacant}) {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(db,'/work/C/test.db')
  assert.equal(realpathSync(db),db)
  vacant()
  unchanged()
  const { prisma, initializePrisma, databaseConfig } = await import('../dist/db/prisma.js')
  assert.equal(databaseConfig.sqlitePath,db)
  const { acquireSqliteWriterLock } = await import('../dist/db/sqliteWriterLock.js')
  const { databaseFence, installAdmission } = await import('../dist/services/runtime/serverAdmission.js')
  const runtime = await import('../dist/startupRecovery.js')
  const { portfolioBacktestRoutes } = await import('../dist/routes/portfolioBacktest.js')
  const marker = '/tmp/history-identity'
  writeFileSync(marker,'original',{flag:'wx'})
  const same = await databaseFence(marker)
  assert(await same())
  renameSync(marker,marker+'.old')
  writeFileSync(marker,'changed',{flag:'wx'})
  assert.equal(await same(),false)

  const prefix = '/api/v1/portfolio-backtest'
  const paths = expected.map(({id})=>prefix+(id === 'classic' ? '/runs/' : '/alipay-comparison/runs/')+id)
  const app = Fastify()
  const verifyDatabase = pinDatabase(db)
  const lock = await acquireSqliteWriterLock(db,{allowStaleRecovery:false})
  let released = false
  let accepting = true
  let commit
  const checks = []
  let probes = 0, ids = []
  const request = async (index, status, count, method='GET', suffix='') => {
    probes = 0
    ids = []
    const url = (index === -1 ? prefix+'/runs/classic/other' : paths[index]) + suffix
    const res = await app.inject({method,url})
    assert.equal(res.statusCode,status,method+' '+url)
    assert.equal(probes,count,method+' '+url)
    assert.deepEqual(ids,status === 200 ? [expected[index].id] : [])
    if (status === 200 && method === 'GET') assert.equal(hash(res.json()),expected[index].projection[1])
    if (status === 503) assert.equal(res.json().code,'WRITER_OR_SCHEMA_UNAVAILABLE')
    checks.push([index,method,status,probes,ids.length])
  }
  try {
    const verifyRecord = bindWriterFence(lock)
    const verifyWriter = () => { verifyRecord(); verifyDatabase() }
    await initializePrisma()
    prisma.$use(async (p,next) => {
      if (p.model === 'Operation' && p.action === 'findFirst') {
        if (!p.args.where && p.args.select?.leaseToken && p.args.select?.heartbeatAt) {
          probes++
          const result = await next(p)
          const run = commit
          commit = undefined
          run?.()
          return result
        }
        assert.equal(p.args.where.userId,'default')
        ids.push(p.args.where.id)
      }
      return next(p)
    })
    runtime.installWriterDrain(prisma,true)
    runtime.bindStartupWriter(verifyWriter,verifyDatabase)
    await installAdmission(app,()=>lock,()=>accepting)
    // Inert sentinels distinguish a near-match and a different HTTP method.
    const empty = async (_req,reply) => reply.code(204).send()
    app.get(prefix+'/runs/:operationId/other',empty)
    app.post(prefix+'/runs/:operationId',empty)
    await app.register(portfolioBacktestRoutes,{prefix})
    await app.ready()
    await request(0,200,1)
    await request(1,200,0)
    await request(2,200,0)
    for (const index of [0,1,2]) {
      await request(index,200,0,'HEAD')
      await request(index,403,0,'GET','?userId=foreign')
    }
    for (let i=0;i<2;i++) {
      await request(-1,204,1)
      await request(0,204,1,'POST')
    }
    accepting = false
    await request(0,503,0)
    await request(1,503,0)
    accepting = true
    unchanged()
    await request(2,200,0)

    const external = new DatabaseSync(db)
    try {
      external.exec('CREATE TABLE HistoryVersionTest (i INTEGER NOT NULL)')
      await request(1,200,1)
      await request(0,200,0)
      external.exec('INSERT INTO HistoryVersionTest VALUES (1)')
      commit = () => external.exec('DROP TABLE HistoryVersionTest')
      await request(2,200,1)
      assert.equal(commit,undefined)
      await request(0,200,1)
      await request(1,200,0)
      external.exec('ALTER TABLE Operation RENAME COLUMN leaseToken TO missingLeaseToken')
      await request(0,503,1)
      await request(1,503,1)
      external.exec('ALTER TABLE Operation RENAME COLUMN missingLeaseToken TO leaseToken')
      await request(2,200,1)
      await request(0,200,0)
    } finally { external.close() }
    unchanged()
    verifyWriter()
    await lock.release()
    released = true
    vacant()
    await request(0,503,0)
    await request(2,503,0)
  } finally {
    try { await app.close() } finally {
      try { await prisma.$disconnect() } finally { if (!released) await lock.release() }
    }
  }
  vacant()
  unchanged()
  console.log('E48_SCHEMA_CONTROL '+JSON.stringify({checks,identity:true,unchanged:true}))
}
