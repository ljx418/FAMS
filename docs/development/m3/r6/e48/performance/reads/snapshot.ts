    const dir = root('C')
    const { prisma, initializePrisma } = await import(dir+'db/prisma.js')
    const { positionService } = await import(dir+'services/position/positionService.js')
    const { positionRoutes } = await import(dir+'routes/position.js')
    const app = Fastify()
    const fields = {
      id:true, userId:true, quantity:true, avgCost:true, currentPrice:true,
      marketValue:true, costBasis:true, unrealizedPnl:true, realizedPnl:true,
      positionType:true, status:true, stopLoss:true, takeProfit:true,
      tags:true, labels:true, notes:true, openedAt:true, closedAt:true,
      createdAt:true, updatedAt:true,
      asset:{select:{
        id:true, symbol:true, name:true, type:true, currency:true, exchange:true,
        lastPrice:true, lastUpdated:true,
        assetTags:{select:{tag:{select:{name:true}}}},
        priceHistory:{orderBy:{timestamp:'desc'},take:1,select:{timestamp:true,source:true}},
      }},
    }
    let compact = false, changed = 0
    const precision = 1.0000000000000002
    const populate = async (i: number, size: number) => {
      const assetId = 'snapshot-'+i
      await prisma.asset.create({data:{
        id:assetId, symbol:'SYN-'+i, name:assetId, type:i===2?'cash':'stock', lastPrice:precision,
      }})
      for (const userId of ['default','foreign']) {
        await prisma.position.create({data:{
          id:assetId+userId, userId, assetId, quantity:userId==='default'?10:99, avgCost:precision,
          currentPrice:2, costBasis:10, marketValue:20, unrealizedPnl:10,
          tags:'["demo"]', labels:'["important"]', notes:'note',
          createdAt:new Date(100000+i), sourcePayloadJson:JSON.stringify({payload:'x'.repeat(size)}),
        }})
      }
    }
    // Only the wall clock is nondeterministic. Check its interval independently.
    function normalize(r: any, first: number, last: number) {
      const at = Date.parse(r.summary.priceFreshness.checkedAt)
      assert(at >= first && at <= last)
      r.summary.priceFreshness.checkedAt = '<observed>'
      return r
    }
    const run = async (filters: any, narrow: boolean, measure?: number[]) => {
      compact = narrow
      const v = version(), initial = changed, first = Date.now()
      const start = performance.now()
      const row = await positionService.getPositions('default',filters)
      const elapsed = performance.now()-start
      measure?.push(elapsed)
      const result = normalize(row,first,Date.now())
      assert.equal(changed-initial,Number(narrow))
      assert.equal(version(),v)
      return result
    }
    const compare = async (filters: any, size: number) => {
      const old = await run(filters,false)
      const current = await run(filters,true)
      assert.deepEqual(current,old)
      assert.equal(current.summary.positionsCount,size)
      for (const row of current.data) {
        assert.equal(row.quantity,10)
        assert.equal(row.userId,'default')
        assert.equal(row.avgCost,readCost)
      }
      return current
    }
    let readCost = precision
    const time = async (count: number) => {
      const samples: number[][] = [[],[]]
      for (let i=-10;i<120;i++) {
        const pair = []
        for (const side of i%2 ? [1,0] : [0,1]) {
          pair.push(await run({},side===1,i>=0?samples[side]:undefined))
        }
        assert.deepEqual(pair[0],pair[1])
        assert.equal(pair[0].pagination.total,count)
      }
      t.diagnostic('SNAPSHOT_PERF '+JSON.stringify({count,original:stats(samples[0]),compact:stats(samples[1])}))
    }
    try {
      await initializePrisma()
      runtime.installWriterDrain(prisma,true)
      prisma.$use(async(p:any,next:any)=>{
        if (compact && p.model==='Position' && p.action==='findMany' && !p.args.orderBy) {
          assert.deepEqual(p.args.where,{userId:'default',status:'open'})
          assert(p.args.include?.asset?.include?.assetTags)
          changed++
          return next({...p,args:{where:p.args.where,select:fields}})
        }
        return next(p)
      })
      runtime.bindStartupWriter(verifyWriter,verifyDatabase)
      // Existing refresh, not a new task request while recovery is pending.
      await prisma.operation.create({data:{id:'snap-refresh',userId:'default',type:'refresh_prices',status:'running'}})
      await admission.installAdmission(app,()=>lock,()=>true)
      await app.register(positionRoutes,{prefix:'/api/v1/positions'})
      await app.ready()
      await compare({},0)
      await populate(1,0)
      // Record the regular write first. Seed the bit-sensitive read independently.
      const readStored = () => witness.prepare('SELECT avgCost,quantity FROM Position WHERE id=?').get('snapshot-1default')!
      const created = readStored().avgCost
      const seedExact = async () => {
        const count = await prisma.$executeRaw`UPDATE Position SET avgCost=CAST(${String(precision)} AS REAL)
          WHERE userId='default' AND status='open' AND assetId LIKE 'snapshot-%'`
        assert(count > 0)
      }
      await seedExact()
      const saved = readStored()
      const direct = await prisma.position.findUnique({where:{id:'snapshot-1default'}})
      const live = await run({},false)
      t.diagnostic('SNAPSHOT_PRECISION '+JSON.stringify([precision,created,saved.avgCost,direct.avgCost,
        live.data[0].avgCost,live.data[0].quantity,live.data[0].userId]))
      assert.equal(saved.avgCost,precision)
      const { readTaskDetail } = await import(dir+'db/detailReads.js')
      const taskId = 'snapshot-probe'
      await prisma.operationTask.create({data:{id:taskId,operationId:'op-buy',name:taskId,status:'completed'}})
      const probes = []
      for (const input of [precision,0.30000000000000004,1.0123456789123456,0.12345678901234568,123.45]) {
        const regular = await prisma.operationTask.update({where:{id:taskId},data:{cacheHitRate:input}})
        const storedTask = () => witness.prepare('SELECT cacheHitRate FROM OperationTask WHERE id=?').get(taskId)!.cacheHitRate
        const written = storedTask()
        await prisma.$executeRaw`UPDATE OperationTask SET cacheHitRate=CAST(${String(input)} AS REAL) WHERE id=${taskId}`
        const raw = storedTask()
        const v = version()
        const orm = await prisma.operationTask.findUnique({where:{id:taskId}})
        const task = await readTaskDetail('op-buy','default',()=>{throw Error('unexpected fallback')})
        const selected = task.tasks.find((a:any)=>a.id===taskId)
        assert.equal(v,version())
        probes.push({input,written,returned:regular.cacheHitRate,raw,orm:orm.cacheHitRate,k9:selected.cacheHitRate})
      }
      t.diagnostic('SNAPSHOT_TASK '+JSON.stringify(probes))
      readCost = direct.avgCost
      await t.test('independent SQLite value survives the old ORM and position service',()=>{
        assert.equal(direct.avgCost,precision)
        assert.equal(live.data[0].avgCost,precision)
      })
      await t.test('K9 preserves task values returned by the ORM',()=>{
        for (const probe of probes) assert.equal(probe.k9,probe.orm)
      })
      await time(1)
      await prisma.position.create({data:{
        id:'closed',userId:'default',assetId:'snapshot-1',quantity:3,avgCost:2,status:'closed',
      }})
      for (const name of ['synthetic-tag','second']) {
        await prisma.tag.create({data:{id:name,name}})
        await prisma.assetTag.create({data:{assetId:'snapshot-1',tagId:name}})
      }
      for (let i=2;i<=12;i++) await populate(i,16384)
      await seedExact()
      for (const [stamp,source] of [[1,'old'],[3,'new'],[2,'middle']] as const) {
        await prisma.priceHistory.create({data:{assetId:'snapshot-1',timestamp:new Date(stamp*1000),
          closePrice:precision,source}})
      }
      const tagged = await compare({tags:['synthetic-tag']},12)
      assert.equal(tagged.data.length,1)
      assert.equal(tagged.data[0].asset.lastPriceSource,'new')
      await compare({labels:['important'],page:2,limit:3,order:'asc'},12)
      await compare({assetType:'cash'},12)
      // Check the existing refresh after the full set of positions is visible.
      const active = await compare({},12)
      assert.equal(active.summary.priceFreshness.activeRefreshOperationId,'snap-refresh')
      assert.equal(active.summary.priceFreshness.shouldAutoRefresh,false)
      const before = version()
      const page = async (narrow:boolean) => {
        compact = narrow
        const first = Date.now()
        const res = await app.inject({method:'GET',url:'/api/v1/positions/'+select})
        assert.equal(res.statusCode,200)
        return normalize(res.json(),first,Date.now())
      }
      assert.deepEqual(await page(false),await page(true))
      const bad = await app.inject({method:'GET',url:'/api/v1/positions/?userId=foreign'})
      assert.equal(bad.statusCode,403)
      assert.equal(before,version())
      await time(12)
      await prisma.operation.update({where:{id:'snap-refresh'},data:{status:'completed'}})
      assert.equal((await compare({},12)).summary.priceFreshness.activeRefreshOperationId,null)
      runtime.beginWriterDrain()
      await runtime.drainWriterWork()
      await assert.rejects(positionService.getPositions('default'),/WRITER_DRAINED/)
    } finally {
      await app.close()
      await prisma.$disconnect()
    }
