// A separate post-run observation of the real C60 route, not another score.
// No live service, worker or time series may share this three-record fixture.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { bindWriterFence, pinDatabase } from './history-fences.mjs'

export async function inspectRoute({db,expected,hash,unchanged,vacant}) {
  assert.equal(db,'/work/C/test.db')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  vacant()
  unchanged()
  const { prisma, initializePrisma, databaseConfig } = await import('../dist/db/prisma.js')
  assert.equal(databaseConfig.sqlitePath,db)
  const { acquireSqliteWriterLock } = await import('../dist/db/sqliteWriterLock.js')
  const { installAdmission } = await import('../dist/services/runtime/serverAdmission.js')
  const { installWriterDrain, bindStartupWriter } = await import('../dist/startupRecovery.js')
  const { portfolioBacktestRoutes } = await import('../dist/routes/portfolioBacktest.js')
  const app = Fastify()
  const dbPin = pinDatabase(db)
  const lock = await acquireSqliteWriterLock(db,{allowStaleRecovery:false})
  const samples = []
  try {
    const verify = bindWriterFence(lock)
    const reader = new DatabaseSync(db,{readOnly:true})
    try {
      const query = reader.prepare('PRAGMA data_version')
      await initializePrisma()
      const version = query.get().data_version
      let seq, id, writer, probes
      const ns = () => process.hrtime.bigint()
      const mark = () => seq.push(ns())
      const writerPin = () => {
        const start = ns()
        verify()
        dbPin()
        if (seq) writer.push(Number(ns()-start))
      }
      prisma.$use(async (p,next) => {
        assert.equal(p.model,'Operation')
        assert.equal(p.action,'findFirst')
        if (!p.args.where) {
          assert(p.args.select.leaseToken && p.args.select.heartbeatAt)
          probes.push('schema')
        } else {
          assert.equal(p.args.where.userId,'default')
          assert.equal(p.args.where.id,id)
          probes.push('detail')
        }
        mark()
        try { return await next(p) } finally { mark() }
      })
      installWriterDrain(prisma,true)
      bindStartupWriter(writerPin,dbPin)
      app.addHook('onRequest',async()=>{mark()})
      const prefix = '/api/v1/portfolio-backtest'
      await installAdmission(app,()=>lock,()=>true)
      app.addHook('onRequest',async()=>{mark()})
      await app.register(portfolioBacktestRoutes,{prefix})
      await app.ready()

      for (let i=0; i<41; i++) for (let k=0;k<3;k++) {
        const j = (i+k)%3
        id = expected[j].id
        const url = prefix + (j ? '/alipay-comparison/runs/' : '/runs/') + id
        seq = []
        writer = []
        probes = []
        const result = await app.inject({method:'GET',url})
        mark()
        assert.equal(result.statusCode,200)
        assert.equal(hash(result.json()),expected[j].projection[1])
        assert.deepEqual(probes,['schema','detail'])
        assert.equal(writer.length,1)
        // request, schema begin/end, admitted, detail begin/end, response
        assert.equal(seq.length,7)
        samples.push([j,...seq.slice(1).map((t,n)=>Number(t-seq[n])),writer[0]])
      }
      assert.equal(query.get().data_version,version)
      dbPin()
      verify()
    } finally { reader.close() }
  } finally {
    try { await app.close() } finally {
      try { await prisma.$disconnect() } finally { await lock.release() }
    }
  }
  vacant()
  unchanged()
  console.log('E48_HISTORY_PARTS '+JSON.stringify(samples))
}
