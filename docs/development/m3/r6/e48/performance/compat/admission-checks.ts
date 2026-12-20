    const { prisma, initializePrisma } = await import(root('C')+'db/prisma.js')
    const { positionRoutes } = await import(root('C')+'routes/position.js')
    const app = Fastify()
    let accepting = true
    let commit: (() => void) | undefined
    let probes = 0, refresh = 0, lists = 0
    const trace: [string, number][] = []
    try {
      await initializePrisma()
      prisma.$use(async (p:any, next:any) => {
        if (p.model==='Position' && p.action==='findMany') lists++
        if (p.model==='Operation' && p.action==='findFirst') {
          if (p.args.select?.leaseToken && p.args.select?.heartbeatAt && !p.args.where) {
            probes++
            trace.push(['Operation.findFirst',0])
            const invoke = commit
            commit = undefined
            const value = await next(p)
            invoke?.()
            return value
          }
          assert.equal(p.args.where.type,'refresh_prices')
          assert.equal(p.args.where.userId,'default')
          refresh++
        } else trace.push([p.action,0])
        return next(p)
      })
      runtime.installWriterDrain(prisma,true)
      runtime.bindStartupWriter(verifyWriter,verifyDatabase)
      await admission.installAdmission(app,()=>lock,()=>accepting)
      app.route({method:['GET','POST'],url:'/test-sentinel',
        handler:async (_req,reply)=>reply.code(204).send()})
      await app.register(positionRoutes,{prefix:'/api/v1/positions'})
      await app.ready()
      const initial = version()
      for (let i=0;i<130;i++) {
        const res = await app.inject({method:'GET',url:endpoint+select})
        assert.equal(res.statusCode,200)
        assert.deepEqual(res.json().data.map((row:any)=>[row.id,row.quantity]),[['perf-open',10]])
        assert.deepEqual([probes,lists,refresh],[1,i+1,i+1])
      }
      assert.equal(version(),initial)
      const foreign = await app.inject({method:'GET',url:endpoint+'?userId=foreign'})
      assert.equal(foreign.statusCode,403)
      assert.equal(foreign.json().error,'POSITION_LOCAL_PRINCIPAL_REQUIRED')
      accepting = false
      assert.equal((await app.inject({method:'GET',url:endpoint+select})).statusCode,503)
      accepting = true
      assert.deepEqual([probes,lists,refresh],[1,130,130])
      assert.equal(version(),initial)
      await checkInvalidation(app,trace,version,fn=>{ commit=fn })
      assert.equal(commit,undefined)
      assert.equal(lists,refresh)
      t.diagnostic('K11_ADMISSION '+JSON.stringify({probes,lists,refresh,stable:130,foreign:403,stopped:503}))
    } finally {
      await app.close()
      await prisma.$disconnect()
    }
