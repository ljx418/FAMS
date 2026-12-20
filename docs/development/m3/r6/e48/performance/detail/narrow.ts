// Compare a relation-free predicate to both full queries recorded in the actual services.
    const dir = root('C')
    const { prisma, initializePrisma } = await import(dir + 'db/prisma.js')
    const { dailyReviewService } = await import(dir + 'services/review/dailyReviewService.js')
    const { operationService } = await import(dir + 'services/operation/operationService.js')
    try {
      await initializePrisma()
      runtime.installWriterDrain(prisma, true)
      runtime.bindStartupWriter(verifyWriter, verifyDatabase)
      let capture = true
      const specs = new Map<string,any>()
      prisma.$use(async (p:any, next:any) => {
        if (capture) {
          assert(['Operation.findFirst','DailyReviewRun.findUnique'].includes(p.model + '.' + p.action))
          assert(!specs.has(p.model))
          specs.set(p.model, structuredClone(p.args))
        }
        return next(p)
      })
      await dailyReviewService.getReview('buy', 'default')
      await operationService.getOperation('op-buy', 'default')
      capture = false
      assert.equal(specs.size, 2)
      const task = specs.get('Operation')
      const review = specs.get('DailyReviewRun')
      const cases = [
        {
          label:'alipay', args:review,
          original: (args:any) => prisma.dailyReviewRun.findUnique(args),
          narrow: async (args:any) => {
            const row = await prisma.dailyReviewRun.findUnique({
              where: { ...args.where, AND: { adviceId:null, gridPlans:{ none:{} } } },
              include: { operation:true },
            })
            return row && { ...row, advice:null, gridPlans:[] }
          },
        },
        {
          label:'task', args:task,
          original:(args:any) => prisma.operation.findFirst(args),
          narrow:async (args:any) => {
            const row = await prisma.operation.findFirst({ where:{ ...args.where, tasks:{ none:{} } } })
            return row && { ...row, tasks:[] }
          },
        },
      ]
      async function compare(hasRelations:boolean) {
        const initial = version()
        for (const {label,args,original,narrow} of cases) {
          assert.equal(args.where.userId,'default')
          const foreign = {...args, where:{...args.where,userId:'foreign'}}
          assert.equal(await original(foreign), null)
          assert.equal(await narrow(foreign), null)
          const expected = await original(args)
          assert(expected)
          assert.equal((await narrow(args)) === null, hasRelations)
          const take = [() => original(args), async () => await narrow(args) ?? original(args)]
          const statsByMethod:number[][] = [[],[]]
          for (let n = -10; n < 120; n++) for (const i of n % 2 ? [1,0] : [0,1]) {
            const start = performance.now()
            const row = await take[i]()
            const elapsed = performance.now() - start
            assert.deepEqual(row,expected)
            if (n >= 0) statsByMethod[i].push(elapsed)
          }
          t.diagnostic('NARROW_Q8 ' + JSON.stringify({label, hasRelations, original:stats(statsByMethod[0]),
            probeAndFallback:stats(statsByMethod[1])}))
        }
        verifyWriter()
        assert.equal(version(),initial)
      }
      await compare(false)
      assert.deepEqual([identity(), effects()], snapshot)
      await prisma.operationTask.create({data:{operationId:'op-buy', name:'linked', status:'completed'}})
      await prisma.asset.create({data:{id:'asset-1', symbol:'SYN-1', name:'isolated', type:'stock'}})
      await prisma.gridPlan.create({data:{assetId:'asset-1', userId:'default',dailyReviewRunId:'buy',mode:'test'}})
      await compare(true)
      await prisma.dailyReviewRun.update({where:{id:'vol'}, data:{advice:{create:{user:{connect:{id:'default'}}}}}})
      const adviceCase = {...review, where:{id:'vol',userId:'default'}}
      assert.equal(await cases[0].narrow(adviceCase),null)
      assert((await cases[0].original(adviceCase)).advice)
      runtime.beginWriterDrain()
      await runtime.drainWriterWork()
    } finally {
      await prisma.$disconnect()
    }
