    const fixture = (await import(root('C')+'db/prisma.js')).prisma
    try {
      await fixture.asset.create({data:{id:'perf-asset',symbol:'SYN-PERF',name:'synthetic',type:'stock'}})
      for (const userId of ['default','foreign']) {
        await fixture.position.create({data:{
          id:userId==='default'?'perf-open':'perf-other',userId,assetId:'perf-asset',
          quantity:userId==='default'?10:99,avgCost:2,currentPrice:2,marketValue:userId==='default'?20:198,
        }})
      }
    } finally { await fixture.$disconnect() }
    for (const tree of ['N','C']) {
      const {prisma, initializePrisma} = await import(root(tree)+'db/prisma.js')
      const {positionRoutes} = await import(root(tree)+'routes/position.js')
      const app = Fastify()
      let entered = 0, admitted = 0, trace: [string,number][] = []
      let params: any, schemaReads = 0, refreshReads = 0
      try {
        await initializePrisma()
        app.addHook('onRequest',async()=>{entered=performance.now()})
        prisma.$use(async(p:any,next:any)=>{
          if(!params && p.model==='Position') params=structuredClone(p.args)
          if(p.model==='Operation' && p.action==='findFirst') {
            if(p.args.select?.leaseToken && p.args.select?.heartbeatAt && !p.args.where) schemaReads++
            else if(p.args.where?.type==='refresh_prices' && p.args.where.userId==='default') refreshReads++
            else throw Error('unclassified operation read')
          }
          const start=performance.now()
          try { return await next(p) }
          finally { trace.push([(p.model?p.model+'.':'')+p.action,performance.now()-start]) }
        })
        if(tree==='C') {
          runtime.installWriterDrain(prisma,true)
          runtime.bindStartupWriter(verifyWriter,verifyDatabase)
          await admission.installAdmission(app,()=>lock,()=>true)
        }
        app.addHook('onRequest',async()=>{admitted=performance.now()})
        await app.register(positionRoutes,{prefix:'/api/v1/positions'})
        await app.ready()
        const initial = version()
        const names = tree==='N'?['Position.findMany','Position.findMany','Operation.findFirst']
          : ['Operation.findFirst','Position.findMany','Operation.findFirst']
        const route: number[][] = []
        for (let i=-10;i<120;i++) {
          trace=[]
          const res=await app.inject({method:'GET',url:'/api/v1/positions/'+select})
          const end=performance.now()
          assert.equal(res.statusCode,200)
          const body=res.json()
          assert.deepEqual(body.data.map((r:any)=>[r.id,r.quantity]),[['perf-open',10]])
          assert.equal(body.pagination.total,1)
          assert.deepEqual(trace.map(a=>a[0]),names)
          assert(end>=admitted && admitted>=entered)
          const orm=trace.map(v=>v[1])
          // Admission includes the schema probe; its time is not additive.
          const remaining=end-entered-orm.reduce((a,b)=>a+b,0)
          assert(remaining>=0)
          if(i>=0) route.push([end-entered,admitted-entered,...orm,remaining])
        }
        const measure=(rows:number[][])=>rows[0].map((_,i)=>stats(rows.map(r=>r[i])))
        assert.equal(schemaReads,tree==='C'?130:0)
        assert.equal(refreshReads,130)
        const slow=route.slice().sort((a,b)=>b[0]-a[0]).slice(0,7)
        t.diagnostic('K10_COMPONENTS '+JSON.stringify({
          tree,labels:['total','admission',...names,'rest'],values:measure(route),slow,
        }))
        if(tree==='C') {
          const labels=['full','noTags','noPrices','neither']
          const variants=labels.map(label=>{
            const args=structuredClone(params)
            const fields=args.select.asset.select
            assert(fields.assetTags && fields.priceHistory)
            if(label==='noTags'||label==='neither')delete fields.assetTags
            if(label==='noPrices'||label==='neither')delete fields.priceHistory
            return args
          })
          const samples:number[][]=[]
          for(let n=0;n<132;n++){
            const values:number[]=[]
            for(let i=0;i<4;i++) {
              const key=(i+n)%4
              trace=[]
              const rows=await prisma.position.findMany(variants[key])
              assert.equal(rows.length,1)
              assert.equal(rows[0].id,'perf-open')
              assert.equal(trace.length,1)
              values[key]=trace[0][1]
            }
            if(n>=12)samples.push(values)
          }
          t.diagnostic('K10_VARIANTS '+JSON.stringify({labels,values:measure(samples)}))
        }
        assert.equal(version(),initial)
      } finally {
        await app.close()
        await prisma.$disconnect()
      }
    }
