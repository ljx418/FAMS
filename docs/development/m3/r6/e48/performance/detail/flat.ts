// Single-statement test projection. Keep floats out of SQLite JSON.
    const { Prisma } = await import('@prisma/client')
    function block(model:string, alias:string, omit='') {
      const item=Prisma.dmmf.datamodel.models.find(m=>m.name===model)
      assert(item && !item.dbName && /^[a-z]$/.test(alias))
      const fields=item.fields.filter(f=>f.kind==='scalar' && f.name!==omit)
      const native:string[]=[]
      const json:string[]=[]
      const slots=fields.map(f=>{
        assert(!f.dbName && /^\w+$/.test(f.name))
        const useFloat=f.type==='Float'
        const index=(useFloat?native:json).push(alias+'."'+f.name+'"')-1
        return useFloat?'n'+index:index
      })
      assert(native.length<=6)
      while(native.length<6) native.push('NULL')
      return {
        sql:(kind:number,from:string,order='') =>
          'SELECT '+kind+' AS kind,json_array('+json.join(',')+') AS payload,'+
          native.map((value,i)=>value+' AS n'+i).join(',')+','+
          (order?'row_number() OVER(ORDER BY '+order+')':'0')+' AS seq FROM '+from,
        read:(row:any) => {
          const tuple=JSON.parse(row.payload), result:any={}
          fields.forEach((f,i)=>{
            const slot=slots[i]
            const v=typeof slot==='string'?row[slot]:tuple[slot]
            if (v===null) assert(!f.isRequired)
            else if (f.type==='Boolean') assert(v===0||v===1)
            else if (f.type==='DateTime') assert(Number.isSafeInteger(v))
            else if (f.type==='Float') assert(Number.isFinite(v))
            else if (f.type==='String') assert.equal(typeof v,'string')
            else assert(f.type==='Int' && Number.isSafeInteger(v))
            result[f.name]=v===null?null:f.type==='DateTime'?new Date(v):f.type==='Boolean'?v===1:v
          })
          return result
        }
      }
    }
    const op=block('Operation','o'), sub=block('OperationTask','t')
    const run=block('DailyReviewRun','r'), grid=block('GridPlan','g','investmentStrategyRunId')
    const asset=block('Asset','s'), draft=block('GridOrderDraft','d')
    const advice=block('Advice','a'), action=block('AdviceAction','b'), execution=block('AdviceExecution','x')
    const union=(segments:string[])=>Prisma.raw(segments.join(' UNION ALL ')+' ORDER BY kind,seq')
    const taskSql=union([
      op.sql(0,'picked o'),
      sub.sql(1,'picked o JOIN OperationTask t ON t.operationId=o.id','t.createdAt,t.chunkIndex')
    ])
    const reviewSql=union([
      run.sql(0,'picked r'),
      op.sql(1,'picked r JOIN Operation o ON o.id=r.operationId'),
      advice.sql(2,'picked r JOIN Advice a ON a.id=r.adviceId'),
      action.sql(3,'actions b','b.createdAt'),
      execution.sql(4,'actions b JOIN AdviceExecution x ON x.adviceActionId=b.id'),
      grid.sql(5,'plans g'),
      draft.sql(6,'plans g JOIN GridOrderDraft d ON d.gridPlanId=g.id','d.side,d.level'),
      asset.sql(7,'Asset s WHERE s.id IN (SELECT assetId FROM plans UNION SELECT assetId FROM actions)'),
    ])
    const readTasks=async ({where}:any) => {
      const rows=await prisma.$queryRaw`WITH picked AS (
        SELECT * FROM Operation WHERE id=${where.id} AND userId=${where.userId}
      ) ${taskSql}`
      if (!rows.length) return null
      return {...op.read(rows[0]),tasks:rows.slice(1).map(sub.read)}
    }
    const readReview=async ({where}:any) => {
      const rows=await prisma.$queryRaw`WITH picked AS (
        SELECT * FROM DailyReviewRun WHERE id=${where.id} AND userId=${where.userId}
      ), plans AS (SELECT g.* FROM picked r JOIN GridPlan g ON g.dailyReviewRunId=r.id),
         actions AS (SELECT b.* FROM picked r JOIN Advice a ON a.id=r.adviceId JOIN AdviceAction b ON b.adviceId=a.id)
         ${reviewSql}`
      if(!rows.length) return null
      const groups=Array.from({length:8},()=>[] as any[])
      const tables=[run,op,advice,action,execution,grid,draft,asset]
      for(const row of rows){
        const i=Number(row.kind)
        groups[i].push(tables[i].read(row))
      }
      const [[parent],[operation],[rec],actions,links,plans,orders,assets]=groups
      const byId=new Map(assets.map(s=>[s.id,s]))
      const byAction=new Map(links.map(e=>[e.adviceActionId,e]))
      const byGrid=new Map<string,any[]>()
      for(const d of orders) {
        if(!byGrid.has(d.gridPlanId)) byGrid.set(d.gridPlanId,[])
        byGrid.get(d.gridPlanId)!.push(d)
      }
      return {...parent,operation:operation??null,
        advice:rec?{...rec,actions:actions.map(a=>({...a,asset:byId.get(a.assetId)??null,execution:byAction.get(a.id)??null}))}:null,
        gridPlans:plans.map(g=>({...g,asset:byId.get(g.assetId),orders:byGrid.get(g.id)??[]}))
      }
    }
