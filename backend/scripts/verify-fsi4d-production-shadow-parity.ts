import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Permit a WAL-aware online backup as the read-only source for full regression while a
// live API owns the production writer lock. This does not affect the child DATABASE_URLs.
const production = process.env.FSI4D_SOURCE_DATABASE_PATH
  ? resolve(process.env.FSI4D_SOURCE_DATABASE_PATH)
  : resolveDatabaseUrl(`file:${join(BACKEND, 'prisma/dev.db')}?connection_limit=1`).sqlitePath!
const workspace = mkdtempSync(join(tmpdir(), 'fsi4d-shadow-parity-'))
const symbols = JSON.parse(await import('node:fs').then(({ readFileSync }) => readFileSync(join(BACKEND, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'))).universe.symbols as string[]
const benchmark = '000300.SH'
const scope = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }
const tradeDate = '2026-10-19'
const before = statSync(production)

async function buildCopy(name: string) {
  const db = join(workspace, `${name}.db`)
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(BACKEND, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: BACKEND, env: { ...process.env, DATABASE_URL: `file:${db}?connection_limit=1` }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  const source = new PrismaClient({ datasources: { db: { url: `file:${production}?connection_limit=1` } } })
  const target = new PrismaClient({ datasources: { db: { url: `file:${db}?connection_limit=1` } } })
  try {
    const users = await source.user.findMany({ where: { id: scope.userId } })
    const positions = await source.position.findMany({ where: { userId: scope.userId, status: 'open' } })
    const assets = await source.asset.findMany({ where: { OR: [{ symbol: { in: [...symbols, benchmark] } }, { id: { in: positions.map((row) => row.assetId) } }] } })
    const layers = await source.assetStrategyAssignment.findMany({ where: { userId: scope.userId } })
    const legacy = await source.positionStrategyAssignment.findMany({ where: { userId: scope.userId, positionId: { in: positions.map((row) => row.id) } } })
    if (users.length) await target.user.createMany({ data: users })
    if (assets.length) await target.asset.createMany({ data: assets })
    if (positions.length) await target.position.createMany({ data: positions })
    if (layers.length) await target.assetStrategyAssignment.createMany({ data: layers })
    if (legacy.length) await target.positionStrategyAssignment.createMany({ data: legacy })
    const bars = await source.marketBarCanonical.findMany({ where: {
      market: 'CN', timeframe: '1d', OR: [
        { symbol: { in: symbols }, dataVersion: { in: ['arc1-forward.qfq.v1', 'canonical.v1'] } },
        { symbol: benchmark, dataVersion: 'benchmark.price_index.v1' },
      ],
    } })
    for (let index = 0; index < bars.length; index += 10_000) await target.marketBarCanonical.createMany({ data: bars.slice(index, index + 10_000) })
    return db
  } finally {
    await source.$disconnect(); await target.$disconnect()
  }
}

function runChild(db: string) {
  const output = execFileSync(process.execPath, [
    '--max-old-space-size=6144', join(BACKEND, 'node_modules/tsx/dist/cli.mjs'),
    join(BACKEND, 'scripts/fsi4d/runFsi1InOwnDatabase.ts'), db, tradeDate, JSON.stringify(scope),
  ], { cwd: BACKEND, encoding: 'utf8', maxBuffer: 1 << 24 })
  const line = output.split('\n').find((entry) => entry.startsWith('__FSI4D_CHILD__'))
  assert.ok(line, 'child produced no result')
  return JSON.parse(line.slice('__FSI4D_CHILD__'.length)) as any
}

try {
  const candidateDb = await buildCopy('candidate')
  const replayDb = await buildCopy('replay')
  const candidate = runChild(candidateDb)
  const replay = runChild(replayDb)
  assert.notEqual(candidate.pid, replay.pid)
  assert.notEqual(candidate.sqlitePath, replay.sqlitePath)
  assert.notEqual(candidate.dbInode, replay.dbInode)
  assert.equal(candidate.status, 'completed')
  assert.equal(replay.status, 'completed')
  assert.match(candidate.decisionInputHash, /^[0-9a-f]{64}$/)
  assert.match(replay.decisionInputHash, /^[0-9a-f]{64}$/)
  assert.match(candidate.resultHash, /^[0-9a-f]{64}$/)
  assert.match(replay.resultHash, /^[0-9a-f]{64}$/)
  assert.equal(candidate.decisionInputHash, replay.decisionInputHash)
  assert.equal(candidate.resultHash, replay.resultHash)
  assert.deepEqual(candidate.expectedSymbols, ['000651', '600276', '601318'])
  assert.equal(candidate.observedUniverseCount, 100)
  assert.equal(candidate.unavailableSymbolCount, 0)
  assert.equal(candidate.observationCount, 3)
  for (const result of [candidate, replay]) {
    assert.equal(result.portfolioCount, 0); assert.equal(result.navCount, 0)
    assert.equal(result.executionCount, 0); assert.equal(result.cycleOperationCount, 0)
    assert.ok(Object.values(result.permissionState).every((value) => value === false))
  }
  const after = statSync(production)
  assert.equal(after.size, before.size); assert.equal(after.mtimeMs, before.mtimeMs)
  console.log(JSON.stringify({ status: 'PASS', candidate, replay, productionDatabaseWritten: false }, null, 2))
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
