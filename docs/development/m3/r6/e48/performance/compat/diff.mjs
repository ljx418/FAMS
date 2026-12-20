import assert from 'node:assert/strict'
import { read } from '../history/files.mjs'
import { replace } from '../reads/overlay.mjs'

// Keep the K9 cases (including cross-owner, drain, errors and prior binding checks).
export function detail() {
  let body = read(new URL('../reads/checks.ts',import.meta.url),
    '0d852d75d12cc5d83d27a65209df5a2619310fd4fa78b54bb42c9101f14a32d8').toString()
  const begin = body.indexOf('      const rawReview=')
  const end = body.indexOf('        assert.deepEqual(await wrapped(()=>operations.getOperation', begin)
  assert(begin>0 && end>begin)
  body = replace(body,body.slice(begin,end),`      const oldReview = () => prisma.dailyReviewRun.findUnique(reviewArgs)
      const oldTask = () => prisma.operation.findFirst(taskArgs)
      const rawReview = () => readReviewDetail('buy','default',oldReview)
      const rawTask = () => readTaskDetail('op-buy','default',oldTask)
      async function compare(floats=true) {
        const review = await oldReview()
        const task = await oldTask()
        assert.deepEqual(await wrapped(rawReview,floats?['queryRaw',old[0]]:['queryRaw']),review)
        assert.deepEqual(await wrapped(rawTask,floats?['queryRaw',old[2]]:['queryRaw']),task)
`)
  body = replace(body,'await compare()\n      const precision','await compare(false)\n      const precision')
  body = replace(body,'      const last=await wrapped(view,current)',`      const last=await wrapped(view,[current[0],old[0],current[1],current[2],old[2]])`)
  body = replace(body,"t.diagnostic('K9_DETAIL", "t.diagnostic('K10_DETAIL")
  const slot = "      await prisma.advice.update({where:{id:adviceId},data:{userId:'foreign'}})"
  const numeric = `      // The fixture write must not normalize the value through ORM first.
      for (const input of [precision,0.30000000000000004,1.0123456789123456,0.12345678901234568,123.45]) {
        const value = String(input)
        assert.equal(await prisma.$executeRaw\`UPDATE OperationTask SET cacheHitRate=CAST(\${value} AS REAL)
          WHERE operationId='op-buy'\`,2)
        assert.equal(await prisma.$executeRaw\`UPDATE AdviceAction SET suggestedPrice=CAST(\${value} AS REAL)
          WHERE adviceId=\${adviceId}\`,2)
        const s = witness.prepare("SELECT cacheHitRate FROM OperationTask WHERE operationId='op-buy'").get()
        assert.equal(s?.cacheHitRate,input)
        const price = witness.prepare('SELECT suggestedPrice FROM AdviceAction WHERE adviceId=?').get(adviceId)
        assert.equal(price?.suggestedPrice,input)
        await compare()
      }
      t.diagnostic('K10_NUMERIC: 5 task and advice pairs equal to ORM')
`
  return replace(body,slot,numeric+slot)
}

// Compare the installed code against the original includes via Prisma middleware.
// The old absolute storage loss is explicitly measured, not declared resolved.
export function positions() {
  let body = read(new URL('../reads/snapshot.ts',import.meta.url),
    'f75c0a78c9d5eaac04feeca0fd8c2188db025c3ffb1d2771eaa30195d890e8a8').toString()
  const begin = body.indexOf('        if (compact &&')
  const end = body.indexOf('        return next(p)',begin)
  assert(begin>0 && end>begin)
  body=replace(body,body.slice(begin,end),`        if (p.model==='Position' && p.action==='findMany' && !p.args.orderBy) {
          assert.deepEqual(p.args.where,{userId:'default',status:'open'})
          assert.deepEqual(p.args.select,fields)
          if(compact) changed++
          else return next({...p, args:{where:p.args.where,include:{asset:{include:{
            assetTags:{include:{tag:true}}, priceHistory:{orderBy:{timestamp:'desc'},take:1},
          }}}}})
        }
`)
  const probe=body.indexOf('      const { readTaskDetail }')
  const stop=body.indexOf('      await time(1)',probe)
  assert(probe>0 && stop>probe)
  return replace(body,body.slice(probe,stop),`      readCost=direct.avgCost
      assert.equal(live.data[0].avgCost,readCost)
      assert.equal((await run({},true)).data[0].avgCost,readCost)
      t.diagnostic('K10_ABSOLUTE_PRECISION '+(readCost===saved.avgCost?'equal':'legacy difference retained'))
`)
}
