    const dir=root('C')
    const { prisma, initializePrisma } = await import(dir+'db/prisma.js')
    const { dailyReviewService: reviews } = await import(dir+'services/review/dailyReviewService.js')
    const { operationService: operations } = await import(dir+'services/operation/operationService.js')
    const { readTaskDetail,readReviewDetail } = await import(dir+'db/detailReads.js')
    const { dailyReviewRoutes }=await import(dir+'routes/dailyReview.js')
    const { operationRoutes }=await import(dir+'routes/operation.js')
    const app=Fastify()
    const calls:string[]=[]
    const specs=new Map<string,any>()
    let intercept=false
    const alias=(p:any)=>p.model ? p.model+'.'+p.action : p.action
    const fallback=async()=>{ throw Error('unexpected fallback') }
    const view=async()=>({
      buy:await reviews.getReview('buy','default'),
      vol:await reviews.getReview('vol','default'),
      task:await operations.getOperation('op-buy','default'),
    })
    const wrapped=async(fn:()=>Promise<any>,expected:string[])=>{
      calls.length=0
      const before=version()
      const result=await fn()
      assert.deepEqual(calls,expected)
      assert.equal(version(),before)
      return result
    }
    try {
      await initializePrisma()
      runtime.installWriterDrain(prisma,true)
      prisma.$use(async(p:any,next:any)=>{
        calls.push(alias(p))
        if(p.model && !specs.has(p.model)) specs.set(p.model,structuredClone(p.args))
        if(intercept && p.action==='queryRaw') throw Error('reader unavailable')
        return next(p)
      })
      const old=['DailyReviewRun.findUnique','DailyReviewRun.findUnique','Operation.findFirst']
      const initial=await wrapped(view,old)
      const reviewArgs=specs.get('DailyReviewRun')
      const taskArgs=specs.get('Operation')
      assert.equal(reviewArgs.where.id,'buy')
      assert.equal(taskArgs.where.id,'op-buy')
      runtime.bindStartupWriter(verifyWriter,verifyDatabase)
      await admission.installAdmission(app,()=>lock,()=>true)
      await app.register(dailyReviewRoutes,{prefix:endpoint.slice(0,-1)})
      await app.register(operationRoutes,{prefix:'/api/v1/operations'})
      await app.ready()
      const current=old.map(()=>'queryRaw')
      assert.deepEqual(await wrapped(view,current),initial)
      for (const [url,expected] of [[endpoint+'buy',initial.buy],[endpoint+'vol',initial.vol],
        ['/api/v1/operations/op-buy',initial.task]] as const) {
        const res=await wrapped(()=>app.inject({method:'GET',url:url+select}),['queryRaw'])
        assert.equal(res.statusCode,200)
        const received=res.json()
        if(url.startsWith(endpoint)) assert.deepEqual(received,JSON.parse(JSON.stringify(expected)))
        else {
          assert.equal(received.operationId,'op-buy')
          assert.equal(received.status,initial.task.status)
          assert.equal(received.userId,'default')
        }
        for(const suffix of ['?userId=foreign','?accountId=foreign']){
          assert.equal((await wrapped(()=>app.inject({method:'GET',url:url+suffix}),[])).statusCode,403)
        }
      }
      for(const owner of ['foreign',"default' OR 1=1 --"]){
        await assert.rejects(reviews.getReview('buy',owner),{statusCode:404})
        await assert.rejects(operations.getOperation('op-buy',owner),/not found/)
      }
      for(const id of ['foreign',"buy' OR 1=1 --",'missing']) {
        await assert.rejects(reviews.getReview(id,'default'),{statusCode:404})
        await assert.rejects(operations.getOperation('op-'+id,'default'),/not found/)
      }
      intercept=true
      await assert.rejects(reviews.getReview('buy','default'),/reader unavailable/)
      await assert.rejects(operations.getOperation('op-buy','default'),/reader unavailable/)
      intercept=false
      assert.deepEqual([identity(),effects()],snapshot)

      const rawReview=()=>readReviewDetail('buy','default',fallback)
      const rawTask=()=>readTaskDetail('op-buy','default',fallback)
      async function compare(){
        const expected=await prisma.dailyReviewRun.findUnique(reviewArgs)
        const expectedTask=await prisma.operation.findFirst(taskArgs)
        assert.deepEqual(await wrapped(rawReview,['queryRaw']),expected)
        assert.deepEqual(await wrapped(rawTask,['queryRaw']),expectedTask)
        assert.deepEqual(await wrapped(()=>operations.getOperation('op-buy'),['Operation.findFirst']),
          await operations.getOperation('op-buy','default'))
      }
      await compare()
      const precision=1.0000000000000002
      await prisma.operation.update({where:{id:'op-buy'},data:{cancelRequested:true,progressPct:81}})
      for(const chunkIndex of [2,1]) await prisma.operationTask.create({data:{
        operationId:'op-buy',name:'task-'+chunkIndex,status:'completed',createdAt:new Date(0),chunkIndex,
        startedAt:new Date(100),completedAt:new Date(105),cacheHitRate:0.30000000000000004,
      }})
      const {adviceId}=await prisma.dailyReviewRun.update({where:{id:'buy'},data:{
        advice:{create:{user:{connect:{id:'default'}}}},
      }})
      for(const suffix of ['b','a']){
        const assetId='asset-'+suffix
        await prisma.asset.create({data:{id:assetId,symbol:assetId,name:'x',type:'stock',lastPrice:precision}})
        const {id:gridPlanId}=await prisma.gridPlan.create({data:{
          userId:'default',dailyReviewRunId:'buy',mode:'test',assetId,
        }})
        for(const level of [2,1]) await prisma.gridOrderDraft.create({data:{
          gridPlanId,side:'buy',level,price:precision,quantity:2,amount:2*precision,
        }})
        await prisma.adviceAction.create({data:{adviceId,actionType:'hold',assetId:suffix==='b'?assetId:null,
          createdAt:new Date(suffix==='b'?300:200),suggestedPrice:0.30000000000000004,
          suggestedQuantity:precision,suggestedAmount:1.0123456789123456,reason:'line\nwith "quote"\u0000tail',
          targetPositionPct:0.10000000000000002,confidence:0.12345678901234568,
          ...(suffix==='b'?{execution:{create:{decision:'deferred'}}}:{})}})
      }
      await compare()
      await prisma.advice.update({where:{id:adviceId},data:{userId:'foreign'}})
      await assert.rejects(reviews.getReview('buy','default'),{statusCode:404})
      await prisma.advice.update({where:{id:adviceId},data:{userId:'default'}})
      await prisma.gridPlan.updateMany({where:{assetId:'asset-a'},data:{userId:'foreign'}})
      await assert.rejects(reviews.getReview('buy','default'),{statusCode:404})
      await prisma.gridPlan.updateMany({where:{assetId:'asset-a'},data:{userId:'default'}})
      await compare()
      assert.equal((await rawTask()).cancelRequested,true)
      await prisma.operation.update({where:{id:'op-buy'},data:{cancelRequested:false,progressPct:100}})
      assert.equal((await rawTask()).cancelRequested,false)
      await compare()
      const last=await wrapped(view,current)
      runtime.beginWriterDrain()
      assert.deepEqual(await wrapped(view,old),last)
      await runtime.drainWriterWork()
      await assert.rejects(operations.getOperation('op-buy','default'),/WRITER_DRAINED/)
      await assert.rejects(reviews.getReview('buy','default'),/WRITER_DRAINED/)
      t.diagnostic('K9_DETAIL verified: scoped, exact, linked, changed, refused, sealed')
    } finally {
      await app.close()
      await prisma.$disconnect()
    }
