// Inserted in the isolated runner with the pinned startup fences and real locks.
    for (const tree of ['N', 'C']) {
      const { prisma, initializePrisma } = await import(root(tree) + 'db/prisma.js')
      const { dailyReviewRoutes } = await import(root(tree) + 'routes/dailyReview.js')
      const { operationRoutes } = await import(root(tree) + 'routes/operation.js')
      const app = Fastify()
      const now = () => performance.now()
      let start = 0, handler = 0, orm = 0, engine = 0, returned = 0, resolved = 0
      let serialization = 0, sent = 0, dbCheck = 0, calls: string[] = []
      const paths = [
        { label:'alipay', url:endpoint + 'buy', action:'DailyReviewRun.findUnique' },
        { label:'task', url:'/api/v1/operations/op-buy', action:'Operation.findFirst' },
      ]
      const metrics = ['toHandler','toOrm','guard','databaseCheck','innerPrisma','projection','serialization','send','total']
      const results = paths.map(() => [] as number[][])
      const sizes = paths.map(() => 0)
      try {
        await initializePrisma()
        const initial = version()
        app.addHook('onRequest', async () => { start = now() })
        app.addHook('preHandler', async () => { handler = now() })
        app.addHook('preSerialization', async (_req, _reply, payload) => { serialization = now(); return payload })
        app.addHook('onSend', async (_req, _reply, payload) => { sent = now(); return payload })
        type Query = { action: string; model?: string }
        type Next = (p: Query) => Promise<unknown>
        prisma.$use(async (p: Query, next: Next) => {
          orm = now()
          calls.push(p.model + '.' + p.action)
          try { return await next(p) } finally { resolved = now() }
        })
        if (tree === 'C') {
          runtime.installWriterDrain(prisma, true)
          runtime.bindStartupWriter(verifyWriter, () => {
            const started = now()
            verifyDatabase()
            dbCheck += now() - started
          })
          await admission.installAdmission(app, () => lock, () => true)
        }
        prisma.$use(async (p: Query, next: Next) => {
          engine = now()
          try { return await next(p) } finally { returned = now() }
        })
        await app.register(dailyReviewRoutes, { prefix: endpoint.slice(0, -1) })
        await app.register(operationRoutes, { prefix:'/api/v1/operations' })
        await app.ready()
        for (let n = -10; n < 120; n++) for (const i of n % 2 ? [1,0] : [0,1]) {
          const route = paths[i]
          calls = []
          dbCheck = 0
          const res = await app.inject({ method:'GET', url:route.url + select })
          const end = now()
          assert.equal(res.statusCode, 200)
          const body = res.json()
          assert.equal(body.userId, 'default')
          assert.equal(body.operationId, 'op-buy')
          assert.equal(body.status, 'completed')
          if (!i) {
            assert.equal(body.id,'buy')
            assert.equal(body.operation.id,'op-buy')
            assert.equal(body.report.reviewId,'buy')
            assert.ok(body.report.oneClickWorkflow)
          }
          if (n === -10) sizes[i] = res.rawPayload.length
          assert.equal(res.rawPayload.length, sizes[i])
          assert.deepEqual(calls, [route.action])
          const durations = [handler-start, orm-handler, (engine-orm)+(resolved-returned), dbCheck,
            returned-engine, serialization-resolved, sent-serialization, end-sent, end-start]
          assert(durations.every(x => Number.isFinite(x) && x >= 0))
          if (n >= 0) results[i].push(durations)
        }
        if (tree === 'C') {
          for (const {url} of paths) for (const query of ['?userId=foreign','?accountId=foreign']) {
            calls = []
            assert.equal((await app.inject({ method:'GET', url:url+query })).statusCode, 403)
            assert.deepEqual(calls, [])
          }
          runtime.beginWriterDrain()
          await runtime.drainWriterWork()
        }
        verifyWriter()
        assert.equal(version(), initial)
        assert.deepEqual([identity(), effects()], snapshot)
        for (const [i, rows] of results.entries()) {
          const ms = Object.fromEntries(metrics.map((key,j) => [key, stats(rows.map(r => r[j]))]))
          const slow = rows.toSorted((a,b) => b.at(-1)! - a.at(-1)!).slice(0,7)
          const innerShare = slow.reduce((sum,row) => sum + row[4],0) / slow.reduce((sum,row) => sum + row.at(-1)!,0)
          t.diagnostic('PATHS_Q8 ' + JSON.stringify({tree, route:paths[i].label, bytes:sizes[i], n:rows.length, ms, innerShare}))
        }
      } finally {
        await app.close()
        await prisma.$disconnect()
      }
    }
