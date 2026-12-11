import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { applyC4SignalBackfill, C4_SIGNAL_VERSION, loadC4SignalBackfillPlan } from '../src/services/investment-workflow/c4SignalBackfill.js'

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(BACKEND, '..')
const lock = JSON.parse(readFileSync(join(BACKEND, 'config/asset-strategies/c4-signal-backfill-lock.json'), 'utf8')) as any
const workspace = mkdtempSync(join(tmpdir(), 'fsi4d-backfill-'))
const db = join(workspace, 'rehearsal.db')
const production = join(BACKEND, 'prisma/dev.db')
const productionBefore = statSync(production)
let passed = 0
const check = (condition: unknown, label: string) => { assert.ok(condition, label); passed += 1; console.log(`[fsi4d] ${label} ok`) }

try {
  const plan = loadC4SignalBackfillPlan({
    artifactDir: resolve(REPO, lock.artifactRelativePath),
    acceptedPackageDir: resolve(REPO, lock.acceptedPackageRelativePath),
    expectedManifestFileSha256: lock.manifestFileSha256,
    expectedManifestAggregateSha256: lock.manifestAggregateSha256,
    expectedRowCount: lock.manifestRowCount,
    expectedSnapshotId: lock.reconciledSnapshotId,
  })
  check(plan.rowCount === 125_464, 'the pinned artifact reconstructs all 125,464 economic rows')
  check(plan.rows.every((row) => row.dataVersion === C4_SIGNAL_VERSION), 'every row is isolated in the C4 signal dataVersion')
  check(new Set(plan.rows.map((row) => `${row.symbol}|${row.tradeDate}`)).size === plan.rowCount, 'the executable plan has no duplicate economic key')
  check(plan.rows.filter((row) => row.tradeDate === '2026-10-19').length === 100, 'the plan contains 100 complete post-freeze target rows')

  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(BACKEND, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: BACKEND, env: { ...process.env, DATABASE_URL: `file:${db}?connection_limit=1` }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  const client = new PrismaClient({ datasources: { db: { url: `file:${db}?connection_limit=1` } } })
  try {
    await client.marketBarCanonical.create({ data: {
      symbol: 'SENTINEL', market: 'CN', timeframe: '1d', tradeDate: new Date('2020-01-02T00:00:00Z'),
      adjustType: 'qfq', closePrice: 1, dataVersion: 'canonical.qfq.v1', validationStatus: 'valid',
    } })
    const first = await applyC4SignalBackfill(client, plan)
    check(first.status === 'applied', 'the full plan applies to an isolated database')
    check(await client.marketBarCanonical.count({ where: { dataVersion: C4_SIGNAL_VERSION } }) === plan.rowCount, 'the committed target count equals the plan')
    check(await client.marketBarCanonical.count({ where: { dataVersion: 'canonical.qfq.v1', symbol: 'SENTINEL' } }) === 1, 'the shared canonical version is untouched')
    const second = await applyC4SignalBackfill(client, plan)
    check(second.status === 'already_applied', 'an exact second application is idempotent')

    const firstRow = plan.rows[0]!
    await client.marketBarCanonical.update({
      where: { symbol_market_tradeDate_adjustType_dataVersion: {
        symbol: firstRow.symbol, market: 'CN', tradeDate: new Date(`${firstRow.tradeDate}T00:00:00Z`),
        adjustType: 'qfq', dataVersion: C4_SIGNAL_VERSION,
      } },
      data: { closePrice: firstRow.close + 0.01 },
    })
    await assert.rejects(() => applyC4SignalBackfill(client, plan), /target_version_partial_or_drifted/)
    passed += 1; console.log('[fsi4d] a drifted existing target version is rejected ok')
    check(await client.marketBarCanonical.count({ where: { dataVersion: C4_SIGNAL_VERSION } }) === plan.rowCount, 'drift rejection performs no repair or extra write')
  } finally {
    await client.$disconnect()
  }

  const productionAfter = statSync(production)
  check(productionAfter.size === productionBefore.size && productionAfter.mtimeMs === productionBefore.mtimeMs, 'production database size and mtime are unchanged')
  console.log(JSON.stringify({ status: 'PASS', testsPassed: passed, testsFailed: 0, productionDatabaseWritten: false }, null, 2))
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
