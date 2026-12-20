// Differential only. Use the exact includes, filters, locks and ordering of the real read paths.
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
      const aggregate = null
      async function compare(label:string, model:any, args:any, reference:number, linked:boolean) {
        assert.deepEqual(Object.keys(args.where).sort(),['id','userId'])
        assert.equal(args.where.userId,'default')
        const orm = [
          (q:any) => model.findUnique(q),
          (q:any) => model.findFirst(q),
          async (q:any) => (await model.findMany({...q,take:1}))[0] ?? null,
          async (q:any) => (await model.findMany(q))[0] ?? null,
        ]
        const methods = aggregate ? [orm[reference], aggregate[reference]] : orm
        const initial = version()
        const expected = await orm[reference](args)
        assert(expected)
        if (label === 'task') {
          assert.equal(expected.tasks.length,linked ? 2 : 0)
          if(linked) assert.deepEqual(expected.tasks.map((r:any)=>r.chunkIndex),[1,2])
        } else {
          assert.equal(expected.gridPlans.length,linked ? 1 : 0)
          assert.equal(Boolean(expected.advice),linked)
          assert.equal(expected.operation.id,'op-buy')
        }
        for (const read of methods) {
          for (const patch of [{userId:'foreign'},{id:'missing'}]) {
            assert.equal(await read({...args,where:{...args.where,...patch}}),null)
          }
        }
        const rounds=[]
        for(const direction of [1,-1]) {
          const times = methods.map(()=>[] as number[])
          for (let n=-12;n<120;n++) for(let t=0;t<methods.length;t++){
            const i = ((n+12)+direction*t+methods.length)%methods.length
            const start = performance.now()
            const record = await methods[i](args)
            const elapsed = performance.now()-start
            assert.deepEqual(record,expected)
            if(n>=0) times[i].push(elapsed)
          }
          rounds.push(times.map(samples=>stats(samples)))
        }
        verifyWriter()
        assert.equal(version(),initial)
        t.diagnostic((aggregate?'AGGREGATE_Q8 ':'KEY_Q8 ') + JSON.stringify({label,linked,reference,rounds}))
      }
      for(const linked of [false,true]){
        if(linked) {
          for(const chunkIndex of [2,1]) await prisma.operationTask.create({data:{
            operationId:'op-buy',name:'linked-'+chunkIndex,chunkIndex,createdAt:new Date(0),status:'completed',
          }})
          await prisma.asset.create({data:{id:'asset-1',symbol:'SYN-1',name:'isolated',type:'stock'}})
          await prisma.gridPlan.create({data:{assetId:'asset-1',userId:'default',dailyReviewRunId:'buy',mode:'test'}})
          await prisma.dailyReviewRun.update({where:{id:'buy'},data:{advice:{create:{user:{connect:{id:'default'}}}}}})
          if(aggregate) {
            const {adviceId}=await prisma.dailyReviewRun.findUniqueOrThrow({where:{id:'buy'}})
            const {id:gridPlanId}=await prisma.gridPlan.findFirstOrThrow({where:{dailyReviewRunId:'buy'}})
            for(const level of [2,1]) {
              await prisma.gridOrderDraft.create({data:{gridPlanId,side:'buy',level,price:0.3,quantity:2,amount:0.6}})
              await prisma.adviceAction.create({data:{adviceId,actionType:'hold',assetId:level===2?'asset-1':null,
                suggestedPrice:0.30000000000000004,suggestedQuantity:1.0000000000000002,
                suggestedAmount:1.0123456789123456, reason:'line\nwith "quote"\u0000tail',
                ...(level===1?{execution:{create:{decision:'deferred'}}}:{})}})
            }
          }
        }
        await compare('alipay',prisma.dailyReviewRun,review,0,linked)
        await compare('task',prisma.operation,task,1,linked)
        if(!linked) assert.deepEqual([identity(),effects()],snapshot)
      }
      runtime.beginWriterDrain()
      await runtime.drainWriterWork()
    } finally {
      await prisma.$disconnect()
    }
