// Assembled as a standalone test inside the existing isolated G6 volume.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { db, isolation } from './r6switchServer.js'
import { drained, effects, identity, seed } from './r6switchEvidence.js'
import type { SqliteWriterLock } from '../src/db/sqliteWriterLock.js'

// @fences

const endpoint = '/api/v1/daily-reviews/'
const select = '?userId=default'
const stats = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b)
  assert.equal(s.length, 120)
  return [s[59], s[113]].map(x => Number(x.toFixed(5)))
}

test('G6 isolated history list components (not a PERF gate)', async t => {
  isolation('installed')
  await seed()
  const root = (tree: string) => '/work/' + tree + '/backend/dist/'
  const runtime = await import(root('C') + 'startupRecovery.js')
  const admission = await import(root('C') + 'services/runtime/serverAdmission.js')
  const { acquireSqliteWriterLock } = await import(root('C') + 'db/sqliteWriterLock.js')
  const verifyDatabase = pinDatabase(db)
  const lock = await acquireSqliteWriterLock(db, { allowStaleRecovery: false })
  const verifyRecord = bindWriterFence(lock)
  const verifyWriter = () => { verifyRecord(); verifyDatabase() }
  const witness = new DatabaseSync(db, { readOnly: true })
  const version = () => witness.prepare('PRAGMA data_version').get()!.data_version
  const snapshot = [identity(), effects()]
  try {
    for (const tree of ['N', 'C']) {
      const { prisma, initializePrisma } = await import(root(tree) + 'db/prisma.js')
      const { dailyReviewRoutes } = await import(root(tree) + 'routes/dailyReview.js')
      const app = Fastify()
      let before = 0, admitted = 0, trace: [string,number][] = []
      try {
        await initializePrisma()
        const initial = version()
        app.addHook('onRequest', async () => { before = performance.now() })
        prisma.$use(async (p: { action: string; model?: string }, next: (p: unknown) => Promise<unknown>) => {
          const start = performance.now()
          try { return await next(p) } finally {
            trace.push([(p.model ? p.model + '.' : '') + p.action,performance.now() - start])
          }
        })
        if (tree === 'C') {
          runtime.installWriterDrain(prisma, true)
          runtime.bindStartupWriter(verifyWriter, verifyDatabase)
          await admission.installAdmission(app, () => lock, () => true)
        }
        app.addHook('onRequest', async () => { admitted = performance.now() })
        await app.register(dailyReviewRoutes, { prefix: endpoint.slice(0, -1) })
        await app.ready()
        const points: number[][] = []
        const names = tree === 'C' ? ['Operation.findFirst', 'queryRaw'] : ['DailyReviewRun.findMany']
        for (let n = -10; n < 120; n++) {
          trace = []
          const res = await app.inject({ method: 'GET', url: endpoint + select })
          const finished = performance.now()
          assert.equal(res.statusCode, 200)
          assert.deepEqual(res.json().items.map((i: {id:string}) => i.id).sort(), ['buy', 'vol'])
          assert.deepEqual(trace.map(x => x[0]), names)
          assert(admitted >= before && finished >= admitted)
          if (n >= 0) points.push([admitted - before, trace.at(-1)![1], finished - before,
            tree === 'C' ? trace[0][1] : 0])
        }
        if (tree === 'C') {
          for (const url of [endpoint + '?userId=foreign', endpoint + '?accountId=foreign']) {
            assert.equal((await app.inject({ method: 'GET', url })).statusCode, 403)
          }
          runtime.beginWriterDrain()
          const blocked = await app.inject({ method: 'GET', url: endpoint + select })
          assert.equal(blocked.statusCode, 503)
          assert.equal(blocked.json().code, 'WRITER_OR_SCHEMA_UNAVAILABLE')
          await runtime.drainWriterWork()
        }
        verifyWriter()
        assert.equal(version(), initial)
        assert.deepEqual([identity(), effects()], snapshot)
        t.diagnostic('PARTS_G6 ' + JSON.stringify({ tree, names, kept: points.length, versionStable: true,
          ms: Object.fromEntries(['admission', 'listPrisma', 'route', 'probePrisma'].map((k,i) =>
            [k,stats(points.map(r => r[i]))])) }))
      } finally {
        await app.close()
        await prisma.$disconnect()
      }
    }
  } finally {
    witness.close()
    verifyWriter()
    await lock.release()
  }
  drained()
})
