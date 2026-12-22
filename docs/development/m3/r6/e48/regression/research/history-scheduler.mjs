// Observe the unmodified C69 admission hook, not another release benchmark.
// Each group has one scheduler request, so its schema and lease reads cannot
// belong to another scheduler call. Warm the version-checked history reader first.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { bindWriterFence, pinDatabase } from './history-fences.mjs'

export async function inspectScheduler({db,expected,hash,unchanged,vacant}) {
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
  const { operationRoutes } = await import('../dist/routes/operation.js')
  const app = Fastify()
  const prefix = '/api/v1/portfolio-backtest'
  const urls = expected.map(({id},i)=>prefix+(i?'/alipay-comparison/runs/':'/runs/')+id)
  const status = '/api/v1/operations/schedulers/factset-refresh'
  urls.push(status)
  const samples = []
  const pin = pinDatabase(db)
  const lock = await acquireSqliteWriterLock(db,{allowStaleRecovery:false})
  try {
    const verify = bindWriterFence(lock)
    const observer = new DatabaseSync(db,{readOnly:true})
    try {
      await initializePrisma()
      const version = observer.prepare('PRAGMA data_version')
      const initial = version.get().data_version
      const ns = () => process.hrtime.bigint()
      let group
      prisma.$use(async (p,next)=>{
        if (!group) return next(p)
        if (p.model==='Operation' && p.action==='findFirst' && p.args.where) {
          assert.equal(p.args.where.userId,'default')
          group.ids.push(p.args.where.id)
          return next(p)
        }
        let phase
        if (p.model==='Operation' && p.action==='findFirst' && !p.args.where) {
          assert(p.args.select.leaseToken && p.args.select.heartbeatAt)
          phase = 'schema'
        } else {
          assert.equal(p.model,'SchedulerLease')
          assert.equal(p.action,'findUnique')
          assert.equal(p.args.where.name,'factset_refresh')
          phase = 'lease'
        }
        group.marks.push([phase,ns()])
        const result = await next(p)
        group.marks.push([phase+'End',ns()])
        return result
      })
      installWriterDrain(prisma,true)
      bindStartupWriter(()=>{
        verify()
        pin()
        if (group) group.writers++
      },pin)
      app.addHook('onRequest',async req=>{
        if (!group) return
        group.started.push(req.url)
        if (req.url===status) group.marks.push(['entry',ns()])
      })
      await installAdmission(app,()=>lock,()=>true)
      app.addHook('onRequest',async req=>{
        if (group && req.url===status) group.marks.push(['admit',ns()])
      })
      await app.register(operationRoutes,{prefix:'/api/v1/operations'})
      await app.register(portfolioBacktestRoutes,{prefix})
      await app.ready()
      const read = async i=>{
        const res = await app.inject({method:'GET',url:urls[i]})
        if (group && i===3) group.marks.push(['response',ns()])
        if (group) group.ended.push(ns())
        assert.equal(res.statusCode,200)
        const body = res.json()
        if (i===3) {
          assert.equal(body.name,'factset_refresh')
          assert.equal(body.config.enabled,false)
          assert.equal(body.lease,null)
        } else assert.equal(hash(body),expected[i].projection[1])
      }
      await read(0)
      await read(3)
      for (let n=0;n<88;n++) for (const concurrent of (n%2?[true,false]:[false,true])) {
        const order = concurrent ? [0,1,2,3].map(i=>(i+n)%4) : [3]
        group = {marks:[],ids:[],started:[],ended:[],writers:0}
        const requests = order.map(read)
        const dispatched = ns()
        for (const r of await Promise.allSettled(requests)) if (r.status==='rejected') throw r.reason
        assert(group.ended.every(t=>t>dispatched))
        assert.deepEqual(group.started,order.map(i=>urls[i]))
        assert.equal(group.writers,order.length)
        assert.deepEqual(group.ids.sort(),concurrent?['classic','v3','v4']:[])
        const {marks} = group
        assert.deepEqual(marks.map(m=>m[0]),['entry','schema','schemaEnd','admit','lease','leaseEnd','response'])
        samples.push([n,order.indexOf(3),group.writers,...marks.slice(1).map(([,t],j)=>Number(t-marks[j][1]))])
        group = undefined
      }
      assert.equal(version.get().data_version,initial)
      verify()
      pin()
    } finally { observer.close() }
  } finally {
    try { await app.close() } finally {
      try { await prisma.$disconnect() } finally { await lock.release() }
    }
  }
  vacant()
  unchanged()
  console.log('E48_SCHEDULER_WINDOW '+JSON.stringify(samples))
}
