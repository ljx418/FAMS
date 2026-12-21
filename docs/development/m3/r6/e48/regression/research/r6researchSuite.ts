import assert from 'node:assert/strict'
import { existsSync, realpathSync, statfsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { SealRequest } from '../src/services/portfolio-backtest/portfolioArchiveWriter.js'

export async function runResearchMatrix(mode: 'src' | 'dist') {
  assert.equal(realpathSync('.'), '/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
  assert.equal(process.env.DATABASE_URL, 'file:/work/C/test.db')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/C/test.db')
  assert.equal(existsSync('/work/C/test.db'), false)

  const load = (tree: 'N' | 'C', path: string) =>
    import('file:///work/' + tree + '/backend/' + mode + '/' + path + (mode === 'dist' ? '.js' : '.ts'))
  const { canonical, hash } = await load('C', 'platform/account-context/contracts')
  const { syntheticSpec } = await load('C', 'platform/strategy-spec/research')
  const { strategySpecDigest } = await load('C', 'platform/strategy-spec/index')
  const { archiveType, detailSha256, readPortfolioArchive, retirementType } = await load('C', 'services/portfolio-backtest/portfolioArchive')
  const { sealPortfolioArchive, retirePortfolioCandidate } = await load('C', 'services/portfolio-backtest/portfolioArchiveWriter')
  const { prisma: oldDb }: { prisma: PrismaClient } = await load('N', 'db/prisma')
  const { prisma: db }: { prisma: PrismaClient } = await load('C', 'db/prisma')
  assert.notEqual(oldDb, db)
  const oldApp = Fastify(), newApp = Fastify()
  test.after(async () => {
    await oldApp.close()
    await newApp.close()
    await oldDb.$disconnect()
    await db.$disconnect()
  })
  const { operationService: old } = await load('N','services/operation/operationService')
  const prefix = '/api/v1/portfolio-backtest'
  await oldApp.register((await load('N','routes/portfolioBacktest')).portfolioBacktestRoutes, { prefix })
  await oldApp.register((await load('N','routes/operation')).operationRoutes, { prefix: '/api/v1/operations' })
  await newApp.register((await load('C','routes/portfolioBacktest')).portfolioBacktestRoutes, { prefix })
  await newApp.register((await load('C','routes/operation')).operationRoutes, { prefix: '/api/v1/operations' })
  const { bindLocalIdentity } = await load('C','platform/account-context/localIdentity')
  const { prepareRetainedPortfolioArchive } = await load('C','services/portfolio-backtest/retainedPortfolioArchive')

  for (const client of [oldDb, db]) {
    const [main] = await client.$queryRawUnsafe<Array<{file:string}>>('PRAGMA database_list')
    assert.equal(main.file, '/work/C/test.db')
  }
  // No external research catalog, market tables, scheduler, or model service.
  const types: Record<string,string> = { Boolean: 'BOOLEAN', Int: 'INTEGER', DateTime: 'DATETIME', Float: 'REAL' }
  for (const name of ['Operation','OperationTask']) {
    const columns = Prisma.dmmf.datamodel.models.find(m => m.name === name)!.fields
      .filter(f => f.kind === 'scalar').map(f => '"' + f.name + '" ' + (types[f.type] || 'TEXT') + (f.isId ? ' PRIMARY KEY' : ''))
    if (name === 'Operation') columns.push('UNIQUE(type,idempotencyKey)')
    await db.$executeRawUnsafe('CREATE TABLE "' + name + '" (' + columns.join(',') + ')')
  }
  const access = { userId: 'default', scopes: new Set(['archive.seal','experiment.run','archive.read','strategy.retire']) }
  function fixture(operationId: string): SealRequest {
    const strategy = syntheticSpec(1)
    return {
      operationId, status: 'completed', failureCode: null, limitations: ['SYNTHETIC_ONLY'],
      experiment: {
        spec: 'ExperimentSpec', id: 'pair', version: 1, strategy, strategyDigest: strategySpecDigest(strategy),
        backtest: 'paired@1', taskId: 'task-' + operationId, hypothesis: 'fixture', exposure: 'synthetic', arms: ['off','on'],
        budget: 1, trial: 1, stopCondition: 'fixed-window', from: '2026-01-01', through: '2026-01-03',
        asOf: '2026-01-03T12:00:00Z', availableAt: '2026-01-03T11:00:00Z',
        inputDigest: hash('input'), poolDigest: hash('pool'), modelDigest: hash('model'), environmentDigest: hash(mode),
        benchmark: strategy.benchmark, cost: strategy.cost, currency: 'CNY', adjustment: 'none', seed: 7,
        parameters: { threshold: 0 }, parentRunId: null,
      },
      pairs: [{ date: '2026-01-01', off: 0, on: 0 }, { date: '2026-01-02', off: null, on: 0 }],
    }
  }
  const sourceHash = detailSha256(JSON.stringify({ positions: [], dates: [], series: {} }))
  function comparison(version: number) {
    const study = { userId: access.userId, accountId: 'alipay', schemaVersion: 'portfolio.alipay_comparison.v1',
      status: 'insufficient', generatedAt: '2026-01-01T00:00:00Z', snapshot: { positions: [] },
      strategies: [{ strategyId: 'retired', status: 'insufficient' }],
      sourceSnapshot: { schemaVersion: 'portfolio.alipay_comparison.source_snapshot.v1', commonDates: [], series: {}, sourceHash } }
    const raw = JSON.stringify(study), gzip = gzipSync(raw)
    return JSON.stringify({ schemaVersion: 'portfolio.alipay_comparison.saved_run.v' + version,
      summary: { sourceHash }, payload: { encoding:'gzip+base64', data:gzip.toString('base64'),
        compressedBytes:gzip.length, uncompressedBytes:Buffer.byteLength(raw), sha256:detailSha256(raw) },
      tradeAdvice: version === 3 ? { status:'archived' } : null,
      currentAdviceReadiness: version === 4 ? { status:'blocked',currentAdviceReady:false } : null })
  }
  const receipts: Array<{operationId:string; digest:string}> = []
  const legacy = [
    { id:'classic', type:'portfolio_backtest_run', status:'completed', resultJson:JSON.stringify({result:{runId:'classic',strategies:[]}}) },
    ...[3,4].map(v => ({ id:'v'+v, type:'alipay_portfolio_comparison_run', status:v === 3 ? 'completed':'partial', resultJson:comparison(v) })),
  ]
  for (const row of legacy) await oldDb.operation.create({ data: { ...row, userId:access.userId,
    requestedAt:new Date('2026-01-01'), completedAt:new Date('2026-01-01') } })
  const legacyDigests = new Map<string,[string,string]>()
  const snapshot = async () => hash(JSON.parse(JSON.stringify(await db.operation.findMany({ orderBy:{id:'asc'} }))))
  // Cross-connection write ledger. AFTER triggers record every Operation and
  // OperationTask write event in a database table, so any pooled connection
  // reads the same value; an UPDATE that restores the original value and an
  // insert-then-delete pair still count as writes.
  const ledgerEntities = ['Operation', 'OperationTask']
  const ledgerActions = ['INSERT', 'UPDATE', 'DELETE']
  // 触发器只引用该表真实主键列：建表用的是 f.name，这里取同一来源，避免写死列名。
  const primaryKeyColumns = (name: string) => {
    const model = Prisma.dmmf.datamodel.models.find(m => m.name === name)!
    const single = model.fields.filter(f => f.isId).map(f => f.name)
    const composite = (model.primaryKey?.fields ?? []).map(key => model.fields.find(f => f.name === key)!.name)
    const columns = single.length ? single : composite
    assert.ok(columns.length, name + ': 未找到主键列')
    return columns
  }
  const rowRef = (prefix: 'NEW' | 'OLD', name: string) =>
    primaryKeyColumns(name).map(column => prefix + '."' + column + '"').join(" || '|' || ")
  const triggerSql = (entity: string, action: string, ref: string) =>
    `CREATE TRIGGER "ledger_${entity}_${action}" AFTER ${action} ON "${entity}" BEGIN INSERT INTO "TestWrites"(entity, action, rowId) VALUES ('${entity}', '${action}', ${ref}); END`
  const schema = ['CREATE TABLE "TestWrites" (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, action TEXT NOT NULL, rowId TEXT)']
  for (const entity of ledgerEntities) {
    for (const action of ledgerActions) {
      schema.push(triggerSql(entity, action, rowRef(action === 'INSERT' ? 'NEW' : 'OLD', entity)))
    }
  }
  const { DatabaseSync } = await import('node:sqlite')
  const ledger = (c: InstanceType<typeof DatabaseSync>) => Number(c.prepare('SELECT COUNT(*) AS n FROM TestWrites').get()!.n)
  const checkLedger = (before: number, after: number) => assert.equal(after, before, 'unexpected committed write')

  // Disposable second file. Use the actual trigger definitions for positive and negative controls.
  const dbPath = '/work/C/counter-control.db'
  assert.equal(statfsSync('/work/C').type, 0x01021994)
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(existsSync(dbPath), false)
  const primary = new DatabaseSync(dbPath)
  const secondary = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const state = (c: typeof primary) => c.prepare('SELECT id, resultJson FROM "Operation" ORDER BY id').all()
    primary.exec('CREATE TABLE probe(i INTEGER)')
    for (const n of [3, 6]) {
      primary.exec('INSERT INTO probe VALUES (1),(2),(3)')
      for (const db of [primary, secondary]) {
        const counts = db.prepare('SELECT total_changes() AS n, count(*) AS rows FROM probe').get()!
        assert.equal(counts.n, db === primary ? n : 0)
        assert.equal(counts.rows, n)
      }
    }
    primary.exec('CREATE TABLE "Operation" (id TEXT PRIMARY KEY, resultJson TEXT)')
    primary.exec('CREATE TABLE "OperationTask" (id TEXT PRIMARY KEY, operationId TEXT)')
    for (const sql of schema) primary.exec(sql)
    const triggers = secondary.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all()
    assert.equal(triggers.length, ledgerEntities.length * ledgerActions.length)
    for (const entity of ledgerEntities) {
      for (const action of ledgerActions) {
        assert.ok(triggers.some((row) => row.name === 'ledger_' + entity + '_' + action), 'ledger_' + entity + '_' + action)
      }
    }
    assert.ok(secondary.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'TestWrites'").get())
    assert.equal(ledger(secondary), 0)
    {
      const base = ledger(secondary)
      primary.prepare('INSERT INTO "Operation" VALUES (?,?)').run('seed', 'original')
      assert.equal(ledger(secondary) - base, 1)
      const before = state(primary)
      primary.prepare('UPDATE "Operation" SET resultJson = ? WHERE id = ?').run('original', 'seed')
      assert.equal(ledger(secondary) - base, 2)
      primary.prepare('UPDATE "Operation" SET resultJson = ? WHERE id = ?').run('tampered', 'seed')
      primary.prepare('UPDATE "Operation" SET resultJson = ? WHERE id = ?').run('original', 'seed')
      assert.equal(ledger(secondary) - base, 4)
      primary.prepare('INSERT INTO "Operation" VALUES (?,?)').run('r6-completed', 'inserted')
      primary.prepare('DELETE FROM "Operation" WHERE id = ?').run('r6-completed')
      primary.prepare('INSERT INTO "OperationTask" VALUES (?,?)').run('task-1', 'seed')
      primary.prepare('DELETE FROM "OperationTask" WHERE id = ?').run('task-1')
      assert.equal(ledger(secondary) - base, 8)
      assert.deepEqual(state(primary), before)
    }
    {
      const base = ledger(secondary)
      const before = state(primary)
      primary.exec('BEGIN')
      primary.prepare('INSERT INTO "Operation" VALUES (?,?)').run('rolled-back', 'x')
      primary.prepare('INSERT INTO "OperationTask" VALUES (?,?)').run('rolled-back-task', 'rolled-back')
      const inside = ledger(primary)
      primary.exec('ROLLBACK')
      assert.equal(inside - base, 2)
      assert.equal(ledger(secondary), base)
      assert.deepEqual(state(primary), before)
    }
    const clean = ledger(secondary)
    checkLedger(clean, ledger(secondary))
    primary.prepare('UPDATE "OperationTask" SET operationId = operationId WHERE id = ?').run('missing')
    checkLedger(clean, ledger(secondary))
    primary.prepare('INSERT INTO "OperationTask" VALUES (?,?)').run('gate-probe', 'seed')
    primary.prepare('UPDATE "OperationTask" SET operationId = operationId WHERE id = ?').run('gate-probe')
    assert.equal(ledger(secondary) - clean, 2)
    assert.throws(() => checkLedger(clean, ledger(secondary)), /unexpected committed write/)
    console.log('E48_COUNTER_PROBE same-file=3:0,6:0 writes=10 rollback=0 triggers=6 refused=1')
  } finally {
    secondary.close()
    primary.close()
  }

  // Prisma pools connections, so total_changes() reports only the connection
  // that served the query: the same window can read 3 and then 0. Keep both
  // pool counts as observable diagnostics; they no longer gate anything.
  const poolCounts = async () => {
    const values: number[] = []
    for (const c of [oldDb, db]) {
      const [row] = await c.$queryRawUnsafe<Array<{ n: bigint }>>('SELECT total_changes() AS n')
      values.push(Number(row.n))
    }
    return values
  }
  for (const sql of schema) await db.$executeRawUnsafe(sql)
  const observer = new DatabaseSync('/work/C/test.db', { readOnly: true })
  test.after(() => observer.close())
  const writes = async () => {
    const version = observer.prepare('PRAGMA data_version').get()!.data_version
    const rows = ledgerEntities.map(table => observer.prepare('SELECT * FROM "' + table + '" ORDER BY id').all())
    return { version, digest: detailSha256(JSON.stringify(rows)), events: ledger(observer), pools: await poolCounts() }
  }
  const assertNoWrites = async (t: { name?: string; diagnostic: (message: string) => void }, before: Awaited<ReturnType<typeof writes>>) => {
    const after = await writes()
    t.diagnostic(JSON.stringify({ gate: t.name, ledger: [before.events, after.events],
      versions: [before.version, after.version], rows: after.digest, pools: [before.pools, after.pools] }))
    checkLedger(before.events, after.events)
    assert.equal(after.version, before.version)
    assert.equal(after.digest, before.digest)
  }
  const get = (app: typeof oldApp, path: string) => app.inject({method:'GET',url:prefix + path})

  function compareHistory(path: string, left: Record<string,unknown>, right: Record<string,unknown>) {
    if (path === '/runs/classic') {
      assert.deepEqual(right,left)
      return hash(left)
    }
    assert.ok(path === '/alipay-comparison/runs/v3' || path === '/alipay-comparison/runs/v4')
    // Only N/dist predates the readiness contract. N/src already exposes it.
    const expected = path.endsWith('/v3') ? null : {status:'blocked',currentAdviceReady:false}
    assert.equal(Object.hasOwn(left,'currentAdviceReadiness'),mode === 'src')
    if (mode === 'src') assert.deepEqual(left.currentAdviceReadiness,expected)
    const { currentAdviceReadiness: nReadiness, ...oldFields } = left
    const { currentAdviceReadiness: cReadiness, ...newFields } = right
    assert.deepEqual(newFields,oldFields)
    assert.deepEqual(cReadiness,expected)
    assert.deepEqual(right,{...oldFields,currentAdviceReadiness:expected})
    assert.equal(right.precisionRedacted,true)
    assert.equal(right.amountDisclosure,'withheld_saved_research_artifact')
    assert.deepEqual(right.allowedActions,['READ','REVIEW','COMPARE'])
    assert.deepEqual(right.prohibitedActions,['ORDER_CREATE','AUTO_TRADE'])
    assert.equal(right.notTradingAdvice,true)
    return hash(mode === 'src' ? {...oldFields,currentAdviceReadiness:nReadiness} : oldFields)
  }

  test('N/N+1 read N: exact legacy fields and separately pinned C protections', async t => {
    t.diagnostic('N and N+1 modules: ' + mode)
    const before = await writes()
    for (const row of legacy) {
      const path = row.id === 'classic' ? '/runs/classic' : '/alipay-comparison/runs/' + row.id
      const baseline = await get(oldApp, path)
      const candidate = await get(newApp, path)
      assert.equal(baseline.statusCode, 200, baseline.body.slice(0,100))
      assert.equal(candidate.statusCode, 200, candidate.body.slice(0,100))
      assert.equal(baseline.json().operationId, row.id)
      assert.equal(candidate.json().status, row.status)
      const left = baseline.json(), right = candidate.json()
      const commonDigest = compareHistory(path,left,right)
      if (row.id !== 'classic') assert.equal(candidate.json().summary.sourceHash, sourceHash)
      legacyDigests.set(path,[hash(left),hash(right)])
      t.diagnostic(JSON.stringify({id:row.id, status:row.status, commonDigest, projection:legacyDigests.get(path),
        readiness:[left.currentAdviceReadiness ?? (Object.hasOwn(left,'currentAdviceReadiness') ? null : 'absent'),
          right.currentAdviceReadiness ?? (Object.hasOwn(right,'currentAdviceReadiness') ? null : 'absent')]}))
    }
    for (const app of [oldApp,newApp]) assert.equal((await get(app,'/runs/not-found')).statusCode,404)
    await assertNoWrites(t,before)
  })

  test('N reads N+1: validate original service DTOs, no retry/cancel, resume same committed key only', async t => {
    const records = ['completed','failed','negative','truncated'] as const
    for (const [i,status] of records.entries()) {
      const req = fixture('r6-' + status)
      req.status = status
      req.experiment.budget = records.length
      req.experiment.trial = i + 1
      req.experiment.parentRunId = i ? 'r6-' + records[i-1] : null
      if (status === 'failed' || status === 'truncated') req.failureCode = 'SYNTHETIC_STOP'
      const interrupted = async (run: (tx:Prisma.TransactionClient) => Promise<unknown>) =>
        db.$transaction(async tx => {
          await run(tx)
          assert.equal(await tx.operation.count({where:{id:req.operationId}}),1)
          throw Error('INTERRUPTED_BEFORE_COMMIT')
        })
      const prior = await snapshot()
      await assert.rejects(sealPortfolioArchive({ $transaction:interrupted as PrismaClient['$transaction'] },access,req),
        /INTERRUPTED_BEFORE_COMMIT/)
      await assert.rejects(old.getOperation(req.operationId,access.userId), /not found/)
      assert.equal((await get(newApp,'/archive/'+req.operationId)).statusCode,404)
      assert.equal(await snapshot(),prior)
      const transaction = async (run: (tx:Prisma.TransactionClient) => Promise<unknown>) => {
        await db.$transaction(run)
        throw Error('ACK_LOST')
      }
      await assert.rejects(sealPortfolioArchive({ $transaction:transaction as PrismaClient['$transaction'] },access,req), /ACK_LOST/)
      const before = await writes()
      const dto = await old.getOperation(req.operationId, access.userId)
      assert.equal(dto.type,archiveType)
      assert.equal(dto.status,status)
      assert.equal(dto.operationId,req.operationId)
      assert.equal(dto.input.trial,i+1)
      assert.equal(dto.input.parentRunId,req.experiment.parentRunId)
      assert.equal(dto.input.detailDigest,detailSha256(canonical(dto.result)))
      assert.deepEqual(dto.artifactRefs,['sha256:' + hash(dto.input)])
      assert.deepEqual(dto.tasks,[])
      assert.deepEqual(dto.nextActions,status === 'completed'
        ? [{type:'open_operation',label:'查看任务产物',href:'/operations?operationId='+req.operationId}] : [])
      await assert.rejects(old.getOperation(req.operationId,'foreign'), /not found/)
      for (let n = 0; n < 2; n++) {
        await assert.rejects(old.retryOperation(req.operationId), /does not support retry|Only failed/)
        await assert.rejects(old.cancelOperation(req.operationId), /Only queued/)
      }
      const receipt = await sealPortfolioArchive(db,access,req)
      await assert.rejects(sealPortfolioArchive(db,access,{...req,limitations:['changed']}),/ARCHIVE_CONFLICT/)
      assert.equal(receipt.digest,hash(dto.input))
      const view = await readPortfolioArchive(db,access,req.operationId)
      assert.equal(view.digest,receipt.digest)
      assert.equal(view.canRecompute,false)
      assert.deepEqual(view.charts[0].points,dto.result.points)
      await assertNoWrites(t,before)
      receipts.push(receipt)
    }
    await retirePortfolioCandidate(db,access,receipts[0].operationId,'fixture')
    const retired = await db.operation.findFirstOrThrow({where:{type:retirementType}})
    const dto = await old.getOperation(retired.id,access.userId)
    assert.deepEqual(dto.input.before,receipts[0])
    assert.deepEqual(dto.input.after,receipts[0])
    await assert.rejects(sealPortfolioArchive(db,access,fixture('new-after-retirement')), /STRATEGY_RETIRED/)
    assert.equal(await db.operationTask.count(),0)
    t.diagnostic(JSON.stringify({ receipts, N:'DTO_ONLY', N1:'SAME_RECEIPT', tasks:0 }))
  })

  test('post-seal old links stay pinned; local Fastify hot-read matrix only', async t => {
    const before = await writes()
    assert.equal(legacyDigests.size,3)
    for (const [path,digest] of legacyDigests) {
      const samples = [[],[]] as number[][]
      const apps = [oldApp,newApp]
      const hotReadsPerTree = 90
      for (let i = 0; i <= hotReadsPerTree; i++) {
        const observed: Record<string,unknown>[] = []
        for (const side of i % 2 ? [1,0] : [0,1]) {
          const started = performance.now()
          const response = await get(apps[side],path)
          if (i) samples[side].push(performance.now()-started)
          assert.equal(response.statusCode,200)
          observed[side] = response.json()
          assert.equal(hash(observed[side]),digest[side])
        }
        compareHistory(path,observed[0],observed[1])
      }
      const p95 = (s:number[]) => s.sort((a,b) => a-b)[Math.ceil(s.length*0.95)-1]
      const batches = [0,30,60].map(start => samples.map(s => p95(s.slice(start,start+30))))
      const [nMs,cMs] = samples.map(p95)
      t.diagnostic(JSON.stringify({ path, hotReadsPerTree, batches, nMs,cMs,ratio:cMs/nMs,
        relativeGate:cMs <= 1.2*nMs ? 'WITHIN' : 'BLOCK' }))
    }
    await assertNoWrites(t,before)
    assert.deepEqual([...legacyDigests].filter(([, [n,c]]) => n !== c).map(([path]) => path),
      mode === 'dist' ? ['/alipay-comparison/runs/v3','/alipay-comparison/runs/v4'] : [])
  })

  test('negative compatibility cells block standalone N rollback; never pass an unchecked DTO as a sealed result',async t=>{
    const id = 'r6-completed'
    const before = await snapshot()
    const counts = await writes()
    const path = '/archive/' + id
    assert.equal((await get(newApp,path)).statusCode,200)
    const missing = await get(oldApp,path)
    assert.equal(missing.statusCode,404)
    assert.equal((await get(oldApp,'/runs/'+id)).statusCode,404)
    const operation = await oldApp.inject({method:'GET',url:'/api/v1/operations/'+id})
    assert.equal(operation.statusCode,200)
    assert.equal(operation.json().id,id)
    const badUser = await oldApp.inject({method:'GET',url:'/api/v1/operations/'+id+'?userId=foreign'})
    assert.equal(badUser.statusCode,200)
    assert.equal(badUser.json().userId,access.userId)
    assert.equal((await get(newApp,path+'?userId=foreign')).statusCode,403)
    await assertNoWrites(t,counts)
    assert.equal(await snapshot(),before)
    t.diagnostic(JSON.stringify({ standaloneRollback:'BLOCK', archiveHttpN:missing.statusCode,
      genericOperationHttpN:operation.statusCode, foreignQueryHttpN:badUser.statusCode, inventory:before }))
  })

  test('ordinary archive: local owner or both explicit scopes, before lookup and on every read', async t => {
    const pin = receipts[0]
    const path = '/archive/' + pin.operationId
    const before = await writes()
    const authorize = (scopes: string[], principalId = access.userId) =>
      bindLocalIdentity(newApp, { grant: { principalId, accountIds: new Set(), scopes: new Set(scopes) } })
    const both = ['platform:read','archive.read']
    try {
      bindLocalIdentity(newApp,{})
      const owner = await get(newApp,path)
      assert.equal(owner.statusCode,200)
      assert.equal(owner.json().digest,pin.digest)
      for (const scopes of [[],['archive.read'],['platform:read'],['platform:read','platform:write']]) {
        authorize(scopes)
        const known = await get(newApp,path)
        const absent = await get(newApp,'/archive/unknown-id')
        assert.equal(known.statusCode,403)
        assert.equal(absent.statusCode,403)
        assert.deepEqual(known.json(),absent.json())
        assert.equal(known.headers['cache-control'],'no-store')
        assert.doesNotMatch(known.body,/digest|netGap|pairs/)
        assert.equal((await get(newApp,path+'?scopes=archive.read')).statusCode,403)
      }
      authorize(both,'foreign')
      assert.equal((await get(newApp,path)).statusCode,404)
      authorize(both)
      const explicit = await get(newApp,path)
      assert.equal(explicit.statusCode,200)
      assert.deepEqual(explicit.json(),owner.json())
      authorize(['platform:read'])
      assert.equal((await get(newApp,path)).statusCode,403)
    } finally { bindLocalIdentity(newApp,{}) }
    await assertNoWrites(t,before)
  })

  test('isolated C projections survive disconnection and fail closed; N routes unchanged', async t => {
    assert.equal(receipts.length,4)
    const before = await snapshot()
    const priorCounters = await writes()
    const source = new PrismaClient({ datasourceUrl:'file:/work/C/test.db?connection_limit=1' })
    t.after(async () => source.$disconnect())
    await source.$executeRawUnsafe('PRAGMA query_only = ON')
    const [pragma] = await source.$queryRawUnsafe<Array<{query_only:bigint}>>('PRAGMA query_only')
    assert.equal(Number(pragma.query_only),1)
    const expiry = Date.now()+60_000
    const pin = receipts[0]
    const prepare = (pins:typeof receipts, until=expiry) => prepareRetainedPortfolioArchive(source,access,pins,until)
    await assert.rejects(prepare([pin,pin]),/PIN_INVALID/)
    await assert.rejects(prepare([pin,{...receipts[1],digest:pin.digest}]),/PIN_MISMATCH/)
    await assert.rejects(prepare([pin],Date.now()-1),/DENIED/)
    await assert.rejects(prepareRetainedPortfolioArchive(source,{...access,userId:'other'},[pin],expiry),/NOT_FOUND/)
    await assert.rejects(prepareRetainedPortfolioArchive(source,{...access,scopes:new Set()},[pin],expiry),/DENIED/)
    const retained = await prepare(receipts)
    const [changes] = await source.$queryRawUnsafe<Array<{n:bigint}>>('SELECT total_changes() AS n')
    assert.equal(Number(changes.n),0)
    await source.$disconnect()
    const isolated = Fastify()
    t.after(async () => isolated.close())
    await isolated.register(retained.routes,{prefix})
    const path = '/archive/'+pin.operationId
    const authorize = (principalId = 'default', scopes = ['platform:read','archive.read']) =>
      bindLocalIdentity(isolated,{ grant:{principalId,accountIds:new Set(),scopes:new Set(scopes)} })
    authorize('default',[])
    assert.equal((await get(isolated,path)).statusCode,403)
    authorize()
    for (const ref of receipts) {
      const url = '/archive/'+ref.operationId
      const view = await get(isolated,url)
      assert.equal(view.statusCode,200)
      assert.equal(view.headers['cache-control'],'no-store')
      assert.deepEqual(view.json(),(await get(newApp,url)).json())
      assert.equal(view.json().digest,ref.digest)
      assert.equal(view.json().canRecompute,false)
      assert.doesNotMatch(view.body,/"pairs"|"inputDigest"|"implementationSha256"/)
      assert.equal((await get(oldApp,url)).statusCode,404)
    }
    assert.equal((await get(isolated,'/archive/classic')).statusCode,404)
    assert.equal((await get(isolated,path+'?userId=foreign')).statusCode,403)
    for (const method of ['POST','PUT','PATCH','DELETE'] as const)
      assert.equal((await isolated.inject({method,url:prefix+path})).statusCode,404)
    assert.equal((await isolated.inject({method:'GET',url:'/api/v1/operations/'+pin.operationId})).statusCode,404)
    authorize('foreign')
    assert.equal((await get(isolated,path)).statusCode,403)
    authorize('default',['platform:read'])
    assert.equal((await get(isolated,path)).statusCode,403)
    authorize()
    retained.close()
    assert.equal((await get(isolated,path)).statusCode,403)
    assert.equal(await snapshot(),before)
    await assertNoWrites(t,priorCounters)
    t.diagnostic('READ_ONLY_PROJECTION_ONLY: 4/4; standalone N remains BLOCK')
  })

  test('actual N/C Operation access: caller scope, detail, artifact alias, list and terminal mapping',async t=>{
    const prefix = '/api/v1/operations'
    const id = 'r6-negative'
    const ask = (app: typeof oldApp,suffix:string) => app.inject({method:'GET',url:prefix+suffix})
    const before = await writes()
    const allowed = await ask(newApp,'/'+id)
    assert.equal(allowed.statusCode,200)
    assert.equal(allowed.json().status,'negative')
    const alias = '/artifacts/operation:'+id
    const file = '/artifacts/operation_artifact:'+id+':raw'
    const list = '/?userId=default&type='+archiveType
    const rows = await ask(newApp,list)
    assert.equal(rows.statusCode,200)
    assert.equal(rows.json().length,receipts.length)
    assert.doesNotMatch(rows.body,/"pairs"|"inputDigest"|"charts"|"implementationSha256"/)
    for (const pin of receipts) {
      const view = await readPortfolioArchive(db, access, pin.operationId)
      const direct = await ask(newApp,'/'+pin.operationId)
      const artifact = await ask(newApp,'/artifacts/operation:'+pin.operationId)
      assert.equal(direct.statusCode,200)
      assert.equal(artifact.statusCode,200)
      assert.deepEqual(artifact.json().data,direct.json())
      assert.deepEqual(direct.json().result,view)
      assert.doesNotMatch(direct.body,/"pairs"|"inputDigest"|"implementationSha256"/)
      const summary = rows.json().find((item:{id:string})=>item.id===pin.operationId)
      assert.deepEqual(summary.result,{...pin,readState:view.readState})
      for (const item of [summary,direct.json()]) {
        assert.equal(item.lifecycleStatus,view.status)
        assert.equal(item.terminal,true)
        assert.deepEqual(item.nextActions,[])
        assert.deepEqual(item.artifactRefs,['sha256:'+pin.digest])
      }
      const retry = await newApp.inject({method:'POST',url:prefix+'/'+pin.operationId+'/retry'})
      assert.equal(retry.statusCode,409)
      assert.equal(retry.json().replayed,false)
      const cancel = await newApp.inject({method:'POST',url:prefix+'/'+pin.operationId+'/cancel'})
      assert.equal(cancel.statusCode,200)
      assert.deepEqual(cancel.json(),direct.json())
    }
    const retired = await db.operation.findFirstOrThrow({where:{type:retirementType}})
    const retiredAlias = '/artifacts/operation:'+retired.id
    const retirement = (await ask(newApp,retiredAlias)).json().data
    assert.equal(retirement.terminal,true)
    assert.deepEqual(retirement.input.before,receipts[0])
    assert.deepEqual(retirement.input.after,receipts[0])
    assert.equal((await ask(newApp,file)).statusCode,404)
    assert.equal((await ask(newApp,'/artifacts/operation:%25')).statusCode,400)
    const foreign = {principalId:'foreign',accountIds:new Set(),scopes:new Set(['platform:read','archive.read'])}
    bindLocalIdentity(newApp,{grant:foreign})
    try {
      const nDirect = await ask(oldApp,'/'+id+'?userId=foreign')
      const nArtifact = await ask(oldApp,alias+'?userId=foreign')
      assert.equal(nDirect.json().userId,'default')
      assert.equal(nArtifact.json().data.userId,'default')
      assert.ok(Array.isArray(nDirect.json().result.pairs))
      assert.ok(Array.isArray(nArtifact.json().data.result.pairs))
      const nList = await ask(oldApp,list)
      assert.ok(nList.json().some((item:{id:string})=>item.id===id))
      const cList = await ask(newApp,list)
      assert.equal(cList.statusCode,403)
      const foreignList = await ask(newApp,'/?type='+archiveType)
      assert.equal(foreignList.statusCode,200)
      assert.deepEqual(foreignList.json(),[])
      assert.equal((await ask(newApp,'/'+id)).statusCode,404)
      const cArtifact = await ask(newApp,alias)
      assert.equal(cArtifact.statusCode,404)
      assert.equal((await ask(newApp,file)).statusCode,404)
      assert.equal((await ask(newApp,retiredAlias)).statusCode,404)
      assert.doesNotMatch(cArtifact.body,/"pairs"|"inputDigest"/)
      for (const scopes of [[],['archive.read'],['platform:read'],['platform:read','platform:write']]) {
        bindLocalIdentity(newApp,{grant:{...foreign,principalId:'default',scopes:new Set(scopes)}})
        for (const url of [alias,'/'+id,list,file,retiredAlias,'/'+retired.id,'/?type='+retirementType])
          assert.equal((await ask(newApp,url)).statusCode,403,url)
        if (scopes.includes('platform:read')) {
          const ordinary = await ask(newApp,'/')
          assert.equal(ordinary.statusCode,200)
          assert.deepEqual(ordinary.json().map((r:{id:string})=>r.id).sort(),legacy.map(r=>r.id).sort())
        }
      }
      t.diagnostic(JSON.stringify({nList:nList.statusCode,nDetail:nDirect.statusCode,nArtifact:nArtifact.statusCode,
        cList:cList.statusCode,cForeignArtifact:cArtifact.statusCode,cLifecycle:allowed.json().lifecycleStatus,
        cTerminal:allowed.json().terminal, cRawPairs:Object.hasOwn(allowed.json().result,'pairs')}))
    } finally { bindLocalIdentity(newApp,{}) }
    await assertNoWrites(t,before)
  })

  test('tampered synthetic artifact: N generic read is not integrity verification', async t => {
    const req = fixture('bad-copy')
    const other = { ...access,userId:'synthetic-other' }
    const pin = await sealPortfolioArchive(db,other,req)
    const where = {id:req.operationId}
    const row = await db.operation.findUniqueOrThrow({where})
    const detail = JSON.parse(row.resultJson)
    detail.points[0].value = 1
    await db.operation.update({where,data:{resultJson:canonical(detail)}})
    const before = await writes()
    const dto = await old.getOperation(req.operationId,other.userId)
    assert.notEqual(detailSha256(canonical(dto.result)),dto.input.detailDigest)
    await assert.rejects(readPortfolioArchive(db,other,req.operationId), /CORRUPT/)
    await assert.rejects(prepareRetainedPortfolioArchive(db,other,[pin],Date.now()+60000), /CORRUPT/)
    bindLocalIdentity(newApp,{grant:{principalId:other.userId,accountIds:new Set(),scopes:new Set(['platform:read'])}})
    try {
      const generic = (path:string) => newApp.inject({method:'GET',url:'/api/v1/operations/'+path})
      const paths = [req.operationId,'artifacts/operation:'+req.operationId,'?type='+archiveType]
      for (const path of paths) assert.equal((await generic(path)).statusCode,403)
      assert.equal((await get(newApp,'/archive/'+req.operationId)).statusCode,403)
      bindLocalIdentity(newApp,{grant:{principalId:other.userId,accountIds:new Set(),scopes:new Set(['platform:read','archive.read'])}})
      assert.equal((await get(newApp,'/archive/'+req.operationId)).statusCode,409)
      for (const path of [...paths,'']) {
        const rejected = await generic(path)
        assert.equal(rejected.statusCode,409)
        assert.doesNotMatch(rejected.body,/"points"|"pairs"|"inputDigest"/)
      }
      t.diagnostic('C generic detail/alias/list: platform-only 403, authorized corrupt 409')
    } finally { bindLocalIdentity(newApp,{}) }
    await assert.rejects(sealPortfolioArchive(db,other,req), /ARCHIVE_CONFLICT/)
    await assertNoWrites(t,before)
    t.diagnostic('N unchecked DTO returned; N+1 corruption rejected. Retain verified reader and freeze writes.')
  })
}
