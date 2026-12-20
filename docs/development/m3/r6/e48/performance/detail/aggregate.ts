// Isolated projection experiment, not part of the candidate. No user input
// becomes SQL text: only fixed expressions and checked generated column names.
    const { Prisma } = await import('@prisma/client')
    const table = (model:string, alias:string, omit = '') => {
      const item = Prisma.dmmf.datamodel.models.find(m=>m.name===model)
      assert(item && !item.dbName && /^[a-z]$/.test(alias))
      const fields = item.fields.filter(f=>f.kind==='scalar' && f.name!==omit)
      for (const f of fields) assert(!f.dbName && /^\w+$/.test(f.name) &&
        ['Int','Float','String','DateTime','Boolean'].includes(f.type))
      const cols = fields.map(f=>alias+'."'+f.name+'"')
      return {
        encode: (extra:string[] = []) => 'json_array('+[...cols,...extra].join(',')+')',
        read: (inRow:any[]) => {
          const row:any={}
          assert(inRow.length>=fields.length)
          for(let pos=0;pos<fields.length;pos++){
            const field=fields[pos], value=inRow[pos]
            row[field.name] = value===null?null:field.type==='DateTime'?new Date(value)
              :field.type==='Boolean'?Boolean(value):value
          }
          return row
        },
      }
    }
    const op=table('Operation','o'), taskRow=table('OperationTask','t')
    const run=table('DailyReviewRun','r'), plan=table('GridPlan','g','investmentStrategyRunId')
    const asset=table('Asset','s'), order=table('GridOrderDraft','d')
    const advice=table('Advice','a'), action=table('AdviceAction','b'), execution=table('AdviceExecution','x')
    const lookup='(SELECT '+asset.encode()+' FROM Asset s WHERE s.id='
    const array=(projection:string, from:string, order='')=>
      '(SELECT json_group_array(json(v)) FROM (SELECT '+projection+' AS v FROM '+from+' '+order+'))'
    const tasks=array(taskRow.encode(),'OperationTask t WHERE t.operationId=o.id','ORDER BY t.createdAt,t.chunkIndex')
    const orders=array(order.encode(),'GridOrderDraft d WHERE d.gridPlanId=g.id','ORDER BY d.side,d.level')
    const grids=array(plan.encode([lookup+'g.assetId)',orders]),'GridPlan g WHERE g.dailyReviewRunId=r.id')
    const executionRead='(SELECT '+execution.encode()+' FROM AdviceExecution x WHERE x.adviceActionId=b.id)'
    const actions=array(action.encode([lookup+'b.assetId)',executionRead]),'AdviceAction b WHERE b.adviceId=a.id','ORDER BY b.createdAt')
    const recordSql=Prisma.raw('SELECT '+op.encode()+' AS parent, '+tasks+' AS children FROM Operation o')
    const reviewSql=Prisma.raw('SELECT '+run.encode()+' AS parent, '+grids+' AS plans, '+
      '(SELECT '+op.encode()+' FROM Operation o WHERE o.id=r.operationId) AS op, '+
      '(SELECT '+advice.encode([actions])+' FROM Advice a WHERE a.id=r.adviceId) AS rec FROM DailyReviewRun r')
    const decode=(v:any) => typeof v==='string'?JSON.parse(v):v
    const readTasks = async ({where}:any) => {
      const [value] = await prisma.$queryRaw`${recordSql} WHERE o.id=${where.id} AND o.userId=${where.userId}`
      if(!value) return null
      return {...op.read(decode(value.parent)),tasks:decode(value.children).map(taskRow.read)}
    }
    const readReview = async ({where}:any) => {
      const [value] = await prisma.$queryRaw`${reviewSql} WHERE r.id=${where.id} AND r.userId=${where.userId}`
      if(!value) return null
      const adv=decode(value.rec)
      return {
        ...run.read(decode(value.parent)), operation:value.op===null?null:op.read(decode(value.op)),
        advice:adv===null?null:{...advice.read(adv),actions:decode(adv.at(-1)).map((a:any[])=>({
          ...action.read(a), asset:a.at(-2)===null?null:asset.read(decode(a.at(-2))),
          execution:a.at(-1)===null?null:execution.read(decode(a.at(-1))),
        }))},
        gridPlans:decode(value.plans).map((g:any[])=>({
          ...plan.read(g), asset:asset.read(decode(g.at(-2))), orders:decode(g.at(-1)).map(order.read),
        })),
      }
    }
