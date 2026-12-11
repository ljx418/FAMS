/** Executes exactly the pre-replayed first FSI-1 production shadow decision. No FSI-2/cycle. */
import assert from 'node:assert/strict'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const database = realpathSync(join(BACKEND, 'prisma/dev.db'))
process.env.DATABASE_URL = `file:${database}?connection_limit=1`
const lock = JSON.parse(readFileSync(join(BACKEND, 'config/asset-strategies/c4-signal-backfill-lock.json'), 'utf8')) as any
const expected = lock.firstProductionShadow
const runKey = `fsi4d:first-production:${expected.tradingDate}:${lock.manifestAggregateSha256.slice(0, 16)}`

const { prisma, databaseConfig } = await import('../src/db/prisma.js')
const { c4ForwardShadowRunService, permissionState } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
const configuredDatabase = realpathSync(databaseConfig.sqlitePath)
const expectedDatabaseIdentity = statSync(database)
const configuredDatabaseIdentity = statSync(configuredDatabase)
assert.deepEqual(
  { dev: configuredDatabaseIdentity.dev, ino: configuredDatabaseIdentity.ino },
  { dev: expectedDatabaseIdentity.dev, ino: expectedDatabaseIdentity.ino },
  'application client is not bound to the exact production database file',
)
assert.ok(Object.values(permissionState).every((value) => value === false), 'a trading permission is not false')

const scope = {
  userId: expected.userId,
  accountKey: expected.accountKey,
  basketId: expected.basketId,
  tradingDate: expected.tradingDate,
}

const counts = async () => ({
  runs: await prisma.forwardShadowRun.count(),
  observations: await prisma.forwardShadowObservation.count(),
  portfolios: await prisma.forwardShadowPortfolio.count(),
  nav: await prisma.forwardShadowNavSnapshot.count(),
  executions: await prisma.forwardShadowVirtualExecution.count(),
  cycleOperations: await prisma.operation.count({ where: { type: 'c4_forward_daily_cycle' } }),
})

try {
  const before = await counts()
  const identity = await c4ForwardShadowRunService.decisionInputHash(scope)
  assert.ok(identity.expectedSymbols.length > 0, 'production scope has no conflict-free instrument with effective C4 strategy; resolve assignments before first run')
  assert.equal(typeof expected.expectedDecisionInputHash, 'string', 'no corrected production-equivalent replay is pinned')
  assert.equal(typeof expected.expectedResultHash, 'string', 'no corrected production-equivalent result is pinned')
  assert.equal(identity.decisionInputHash, expected.expectedDecisionInputHash, 'production decision input differs from the independently replayed candidate')

  let persisted = await prisma.forwardShadowRun.findUnique({
    where: { userId_accountKey_basketId_strategyId_tradingDate_runKey: {
      userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId,
      strategyId: 'a_share_industry_leader_c4_shadow', tradingDate: scope.tradingDate, runKey,
    } },
    include: { observations: true },
  })
  const createdNow = !persisted
  if (!persisted) {
    assert.equal(before.runs, 0, 'first production shadow gate found unrelated existing runs')
    assert.equal(before.observations, 0, 'first production shadow gate found unrelated existing observations')
    const result = await c4ForwardShadowRunService.run({ ...scope, runKey })
    assert.equal(result.status, 'completed', `first production FSI-1 did not complete: ${result.blockedReasons.join(',')}`)
    persisted = await prisma.forwardShadowRun.findUnique({ where: { id: result.runId! }, include: { observations: true } })
  }
  assert.ok(persisted, 'the production run was not persisted')
  assert.equal(persisted.status, 'completed', 'the persisted production run is not completed')
  assert.equal(persisted.inputHash, expected.expectedDecisionInputHash, 'stored decision input hash differs from the approved replay')
  assert.equal(persisted.resultHash, expected.expectedResultHash, 'production result hash differs from the approved replay')
  const portfolioDecision = JSON.parse(persisted.portfolioDecisionJson)
  assert.equal(portfolioDecision.observedUniverseCount, 100, 'observed universe is not complete')
  assert.equal(portfolioDecision.unavailableSymbolCount, 0, 'a frozen-universe symbol is unavailable')
  assert.equal(persisted.observations.length, 3, 'the first production run must contain exactly three scoped observations')
  assert.ok(persisted.observations.every((row) => row.completeness === 'complete' && row.actualShadowFill === null), 'an observation is incomplete or contains a fill')

  const after = await counts()
  assert.equal(after.runs, 1, 'exactly one FSI-1 run must be created')
  assert.equal(after.observations, 3, 'the completed run must retain exactly three observations')
  assert.equal(after.portfolios, before.portfolios, 'FSI-1 wrote portfolio state')
  assert.equal(after.nav, before.nav, 'FSI-1 wrote NAV state')
  assert.equal(after.executions, before.executions, 'FSI-1 wrote virtual executions')
  assert.equal(after.cycleOperations, before.cycleOperations, 'FSI-1 invoked the daily cycle')

  console.log(JSON.stringify({
    status: 'PASS', mode: createdNow ? 'created' : 'already_recorded_verified', database, runKey, runId: persisted.id,
    decisionInputHash: persisted.inputHash, resultHash: persisted.resultHash,
    observedUniverseCount: portfolioDecision.observedUniverseCount,
    unavailableSymbolCount: portfolioDecision.unavailableSymbolCount,
    observationCount: persisted.observations.length,
    fsi2Executed: false, schedulerExecuted: false,
    moneyStateUnchanged: true, permissionState,
  }, null, 2))
} finally {
  await prisma.$disconnect()
}
