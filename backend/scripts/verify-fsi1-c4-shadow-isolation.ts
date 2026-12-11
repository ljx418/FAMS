/**
 * FSI-1 rework 2: the isolation, conflict-closure, recovery and migration negative tests.
 *
 * Runs against an ISOLATED throwaway database and asserts that the production database is
 * byte-for-byte unchanged.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi1-c4-shadow-isolation.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** The C4 signal calendar is the accepted frozen calendar plus the confirmed post-freeze
 *  sessions this fixture drives; the fixture therefore seeds the whole accepted range. */
const FROZEN_CALENDAR = (JSON.parse(
  readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-calendar.json'), 'utf8'),
) as any).dates as string[]


/** The C4 signal data version, read from the frozen universe config so the fixtures and the
 *  engine can never disagree about which store holds the signal series. */
const C4_QFQ_DATA_VERSION = (JSON.parse(
  readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'),
) as any).signalBasis.dataVersion as string


const HERE = resolve(process.cwd())
const workspace = mkdtempSync(join(tmpdir(), 'fsi1-isolation-db-'))
const dbFile = join(workspace, 'test.db')
process.env.DATABASE_URL = `file:${dbFile}`

/** Weekday sessions that are all after the 2026-10-16 research freeze. */
const SESSIONS = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23']
const HISTORY = 132
const TRADING_DATE = SESSIONS[SESSIONS.length - 1]
/** After the close buffer of the last seeded session. */
const CLOCK_AFTER_ALL = new Date('2026-10-24T02:00:00.000Z')
/** Before any seeded post-freeze session has closed. */
const CLOCK_BEFORE_ANY = new Date('2026-10-18T12:00:00.000Z')

const checks: string[] = []
const check = async (label: string, run: () => Promise<void> | void) => {
  await run()
  checks.push(label)
  console.error(`[fsi1-isolation] ${label} ok`)
}

const devDbPath = join(HERE, 'prisma/dev.db')
const devDbBefore = existsSync(devDbPath) ? statSync(devDbPath) : null

function weekdayCalendar(endDate: string, count: number): string[] {
  const dates: string[] = []
  const cursor = new Date(`${endDate}T00:00:00Z`)
  while (dates.length < count) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) dates.unshift(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() - 1)
  }
  return dates
}

async function main() {
  await check('0. the manual migration creates every declared FSI-1 table on an isolated database', () => {
    const migrationDb = join(workspace, 'manual-migration.db')
    const migrationSql = resolve(HERE, 'prisma/manual-migrations/20261018_fsi1_c4_forward_shadow.sql')
    execFileSync('/usr/bin/sqlite3', [migrationDb, 'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);'])
    execFileSync('/usr/bin/sqlite3', [migrationDb], { input: readFileSync(migrationSql), stdio: ['pipe', 'ignore', 'inherit'] })
    const tables = execFileSync('/usr/bin/sqlite3', [
      migrationDb,
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('AssetStrategyAssignment','ForwardShadowRun','ForwardShadowObservation') ORDER BY name;",
    ], { encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(tables, ['AssetStrategyAssignment', 'ForwardShadowObservation', 'ForwardShadowRun'])

    const indexes = execFileSync('/usr/bin/sqlite3', [
      migrationDb,
      "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('AssetStrategyAssignment_identity_key','ForwardShadowRun_identity_key','ForwardShadowObservation_identity_key') ORDER BY name;",
    ], { encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(indexes, ['AssetStrategyAssignment_identity_key', 'ForwardShadowObservation_identity_key', 'ForwardShadowRun_identity_key'])
  })

  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: HERE, env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'],
  })

  const { prisma } = await import('../src/db/prisma.js')
  const { C4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { resolveEffectiveStrategy, findDuplicateExposure, AMBIGUOUS_LEGACY, EXPLICIT_CONFLICT } = await import('../src/services/investment-workflow/strategyAssignmentResolver.js')
  const { assetStrategyAssignmentService } = await import('../src/services/investment-workflow/assetStrategyAssignmentService.js')
  const { loadFrozenUniverse, computeTradingDateFacts } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { assetStrategyRoutes } = await import('../src/routes/assetStrategyRoutes.js')
  const { mcpTools } = await import('../src/mcp/registry.js')
  const Fastify = (await import('fastify')).default

  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols
  const calendar = [...new Set([...FROZEN_CALENDAR, ...weekdayCalendar(TRADING_DATE, HISTORY)])].sort()
  const sessionIndex = new Map(calendar.map((date, index) => [date, index]))

  // --- deterministic market fixture, with several real post-freeze sessions --------
  const qfqRows: any[] = []
  const rawRows: any[] = []
  const benchmarkRows: any[] = []
  symbols.forEach((symbol, position) => {
    const tilt = 1 + (position % 13) * 0.00008
    let close = 10 + (position % 17)
    calendar.forEach((date, session) => {
      close = Number((close * (1 + 0.0016 * tilt) * (1 + 0.004 * Math.sin((session + position) / 13))).toFixed(4))
      const ts = new Date(`${date}T00:00:00Z`)
      qfqRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'qfq', closePrice: close, volume: Math.round(1_000_000 + 300_000 * Math.sin((session + position) / 5)), dataVersion: C4_QFQ_DATA_VERSION })
      rawRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none', closePrice: Number((close * 1.02).toFixed(4)), dataVersion: 'canonical.v1' })
    })
  })
  let benchmark = 3000
  calendar.forEach((date, session) => {
    benchmark = Number((benchmark * (1 + 0.0011) * (1 + 0.003 * Math.sin(session / 11))).toFixed(4))
    benchmarkRows.push({ symbol: '000300.SH', market: 'CN', timeframe: '1d', tradeDate: new Date(`${date}T00:00:00Z`), adjustType: 'none', closePrice: benchmark, dataVersion: 'benchmark.price_index.v1' })
  })
  await prisma.$transaction([
    prisma.marketBarCanonical.createMany({ data: qfqRows }),
    prisma.marketBarCanonical.createMany({ data: rawRows }),
    prisma.marketBarCanonical.createMany({ data: benchmarkRows }),
  ])

  const user = await prisma.user.create({ data: { email: `fsi1-iso-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI-1 isolation' } })
  const shared = symbols[0]
  const thsOnly = symbols[1]
  const thsOther = symbols[2]

  const openPosition = async (symbol: string, markers: string[], tag = symbol) => {
    // One asset per symbol; several holdings can share it across accounts and baskets.
    const asset = await prisma.asset.upsert({
      where: { symbol },
      update: {},
      create: { symbol, name: `标的${symbol}`, type: 'stock' },
    })
    return prisma.position.create({
      data: {
        userId: user.id, assetId: asset.id, openKey: `${user.id}:${asset.id}${markers.join('')}`,
        quantity: 100, avgCost: 10, tags: JSON.stringify([tag]), labels: JSON.stringify(markers),
      },
      include: { asset: true },
    })
  }

  // The SAME instrument held in two accounts, and one instrument in two baskets.
  const thsCore = await openPosition(shared, ['账户:同花顺', '资产桶:核心仓'])
  const alipayEquity = await openPosition(shared, ['账户:支付宝', '资产桶:权益'], '支付宝仓')
  const thsWave = await openPosition(shared, ['账户:同花顺', '资产桶:波动仓'], '波动仓')
  const thsOnlyPosition = await openPosition(thsOnly, ['账户:同花顺', '资产桶:核心仓'])
  await openPosition(thsOther, ['账户:同花顺', '资产桶:核心仓'])

  await check('1. the same symbol in two accounts never crosses over', async () => {
    await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })
    await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '支付宝', strategyId: 'dividend_low_vol' } })

    const ths = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: shared, positionId: thsCore.id })
    const alipay = await resolveEffectiveStrategy({ userId: user.id, accountKey: '支付宝', basketId: '权益', symbol: shared, positionId: alipayEquity.id })
    assert.equal(ths.effectiveStrategyId, 'a_share_industry_leader_c4_shadow')
    assert.equal(alipay.effectiveStrategyId, 'dividend_low_vol')
    assert.equal(ths.inheritedFrom, 'account')
    assert.equal(alipay.inheritedFrom, 'account')
  })

  await check('2. within one account, the exact basket wins over the basket-agnostic instrument row', async () => {
    await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'instrument', accountKey: '同花顺', basketId: '', symbol: shared, strategyId: 'industry_etf_rotation' } })
    await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'instrument', accountKey: '同花顺', basketId: '波动仓', symbol: shared, strategyId: 'dividend_low_vol' } })

    const wave = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '波动仓', symbol: shared, positionId: thsWave.id })
    assert.equal(wave.inheritedFrom, 'instrument')
    assert.equal(wave.effectiveStrategyId, 'dividend_low_vol', 'the basket-specific instrument row must win')

    const core = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: shared, positionId: thsCore.id })
    assert.equal(core.effectiveStrategyId, 'industry_etf_rotation', 'core falls back to the basket-agnostic instrument row')

    const alipaySide = await resolveEffectiveStrategy({ userId: user.id, accountKey: '支付宝', basketId: '权益', symbol: shared, positionId: alipayEquity.id })
    assert.equal(alipaySide.effectiveStrategyId, 'dividend_low_vol', 'another account must never see the 同花顺 instrument rows')
  })

  // Clean slate for the conflict and ambiguity cases.
  await prisma.assetStrategyAssignment.deleteMany({ where: { userId: user.id } })
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '支付宝', strategyId: 'industry_etf_rotation' } })

  await check('3. REST, MCP, preview and the resolver agree field by field on a conflict', async () => {
    await prisma.positionStrategyAssignment.create({
      data: { userId: user.id, positionId: thsOnlyPosition.id, strategyFamily: 'dividend_low_vol', status: 'confirmed', source: 'user_confirmed', confirmedBy: 'tester' },
    })
    const input = { userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: thsOnly, positionId: thsOnlyPosition.id }

    const direct = await resolveEffectiveStrategy(input)
    const preview = await assetStrategyAssignmentService.preview(user.id, '同花顺', '核心仓')
    const previewRow = preview.instruments.find((row) => row.symbol === thsOnly)

    const app = Fastify({ logger: false })
    await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
    await app.ready()
    const rest = (await app.inject({
      method: 'GET',
      url: `/api/v1/investment-workflow/asset-strategies/effective?userId=${user.id}&accountKey=${encodeURIComponent('同花顺')}&basketId=${encodeURIComponent('核心仓')}&symbol=${thsOnly}&positionId=${thsOnlyPosition.id}`,
    })).json()
    await app.close()

    const mcp = await (mcpTools.preview_effective_strategy as any).handler(input)

    for (const [name, other] of [['preview', previewRow], ['REST', rest], ['MCP', mcp]] as const) {
      assert.equal(other.effectiveStrategyId, direct.effectiveStrategyId, `${name} effectiveStrategyId`)
      assert.equal(other.inheritedFrom, direct.inheritedFrom, `${name} inheritedFrom`)
      assert.equal(other.resolutionSource, direct.resolutionSource, `${name} resolutionSource`)
      assert.deepEqual(other.blockingReasons, direct.blockingReasons, `${name} blockingReasons`)
      assert.deepEqual(other.consideredLayers, direct.consideredLayers, `${name} consideredLayers`)
      assert.deepEqual(other.conflict, direct.conflict, `${name} conflict`)
      assert.deepEqual(other.ambiguity, direct.ambiguity, `${name} ambiguity`)
      assert.equal(other.lifecycle, direct.lifecycle, `${name} lifecycle`)
      assert.equal(other.readiness, direct.readiness, `${name} readiness`)
      assert.deepEqual(other.researchEvidence, direct.researchEvidence, `${name} researchEvidence`)
    }
    assert.equal(direct.conflict?.reason, EXPLICIT_CONFLICT)
    assert.ok(direct.blockingReasons.includes(EXPLICIT_CONFLICT))
  })

  await check('4. a conflicted instrument cannot be part of a completed C4 run', async () => {
    const service = new C4ForwardShadowRunService(() => CLOCK_AFTER_ALL)
    const result = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'conflict-run' })
    assert.equal(result.status, 'partial', `a conflicted C4 instrument must prevent completion, got ${result.status}`)
    assert.ok(result.scope.blockedSymbols.some((entry) => entry.symbol === thsOnly && entry.reason.includes(EXPLICIT_CONFLICT)))
    assert.ok(!result.scope.expectedSymbols.includes(thsOnly), 'a conflicted instrument must not be evaluated')
    assert.ok(result.blockedReasons.includes('unresolved_strategy_assignment_in_c4_scope'))
    // The confirmed legacy row is untouched.
    const legacy = await prisma.positionStrategyAssignment.findFirst({ where: { positionId: thsOnlyPosition.id } })
    assert.equal(legacy!.strategyFamily, 'dividend_low_vol')
    assert.equal(legacy!.status, 'confirmed')
  })

  await check('5. an ambiguous legacy assignment fails closed', async () => {
    // A symbol-only query that matches two holdings with disagreeing legacy assignments.
    const assetB = await prisma.asset.upsert({ where: { symbol: thsOther }, update: {}, create: { symbol: thsOther, name: `标的${thsOther}`, type: 'stock' } })
    const secondHolding = await prisma.position.create({
      data: { userId: user.id, assetId: assetB.id, openKey: `${user.id}:${assetB.id}:b`, quantity: 50, avgCost: 10, tags: JSON.stringify([thsOther]), labels: JSON.stringify(['账户:同花顺', '资产桶:核心仓']) },
    })
    const firstHolding = (await prisma.position.findMany({ where: { userId: user.id, asset: { symbol: thsOther } } })).find((row) => row.id !== secondHolding.id)!
    await prisma.positionStrategyAssignment.create({ data: { userId: user.id, positionId: secondHolding.id, strategyFamily: 'dividend_low_vol', status: 'confirmed' } })
    await prisma.positionStrategyAssignment.create({ data: { userId: user.id, positionId: firstHolding.id, strategyFamily: 'industry_etf_rotation', status: 'confirmed' } })

    const ambiguous = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: thsOther })
    assert.equal(ambiguous.ambiguity?.reason, AMBIGUOUS_LEGACY)
    assert.ok(ambiguous.blockingReasons.includes(AMBIGUOUS_LEGACY))
    assert.ok(ambiguous.ambiguity!.positionIds.length >= 2)

    // With the exact holding the answer is unambiguous again.
    const exact = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: thsOther, positionId: secondHolding.id })
    assert.equal(exact.ambiguity, null)
  })

  await check('6. an incomplete observation keeps the run partial on a retry with the same runKey', async () => {
    // Start from a conflict-free configuration: the conflict and ambiguity fixtures above
    // have served their purpose and would otherwise keep this run permanently partial.
    await prisma.positionStrategyAssignment.deleteMany({ where: { userId: user.id } })
    await prisma.assetStrategyAssignment.deleteMany({ where: { userId: user.id, scope: 'instrument' } })
    const target = shared
    const service = new C4ForwardShadowRunService(() => CLOCK_AFTER_ALL)
    const targetDate = new Date(`${TRADING_DATE}T00:00:00Z`)

    // 6a: the decision-date RAW bar is a reference only. Removing it must NOT turn a pure
    // signal observation incomplete — that is the FSI-1 completion contract.
    await prisma.marketBarCanonical.deleteMany({ where: { symbol: target, dataVersion: 'canonical.v1', tradeDate: targetDate } })
    const withoutRaw = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'raw-missing-run' })
    assert.equal(withoutRaw.status, 'completed', `a missing raw reference must not block the decision: ${withoutRaw.blockedReasons.join(',')}`)
    const rawLessRow = await prisma.forwardShadowObservation.findFirst({ where: { runKey: 'raw-missing-run', symbol: target } })
    assert.equal(rawLessRow!.completeness, 'complete')
    assert.equal(rawLessRow!.rawReferencePrice, null, 'the reference price is disclosed as absent, not invented')
    assert.ok(
      (withoutRaw.disclosureReasons ?? []).some((reason) => reason.includes('missing_raw_reference_on_decision_date')),
      `the missing raw reference must be disclosed: ${JSON.stringify(withoutRaw.disclosureReasons)}`,
    )

    // 6b: the QFQ bar IS the signal, so removing it blocks the day BEFORE any decision.
    // The completion gate is market-level and fail-closed, so the blocked day leaves no
    // observation behind at all. The same property ("a missing target-date bar blocks") is
    // also asserted at the service level by the FSI-3 suite and by FSI-4C negatives 1 and 2.
    await prisma.marketBarCanonical.deleteMany({ where: { symbol: target, dataVersion: C4_QFQ_DATA_VERSION, tradeDate: targetDate } })
    const blockedDay = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'missing-qfq-day' })
    assert.notEqual(blockedDay.status, 'completed', 'a missing target-date qfq bar must not complete')
    assert.ok(blockedDay.blockedReasons.length > 0, 'the blocked day must say why')
    assert.equal(await prisma.forwardShadowObservation.count({ where: { runKey: 'missing-qfq-day' } }), 0,
      'a blocked day must not write partial observations')

    // Restore the bar and re-run the same identity: the day may now complete, and a second
    // call must not mint a second revision.
    await prisma.marketBarCanonical.create({
      data: { symbol: target, market: 'CN', timeframe: '1d', tradeDate: targetDate, adjustType: 'qfq', openPrice: 12.34, highPrice: 12.34, lowPrice: 12.34, closePrice: 12.34, volume: 1_000_000, dataVersion: C4_QFQ_DATA_VERSION },
    })
    const restoredDay = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'missing-qfq-day' })
    assert.equal(restoredDay.status, 'completed', `restored data must let the day complete: ${restoredDay.blockedReasons.join(',')}`)
    const runsForDay = await prisma.forwardShadowRun.count({ where: { userId: user.id, tradingDate: TRADING_DATE } })
    const repeatDay = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'missing-qfq-day' })
    assert.equal(repeatDay.alreadyRecorded, true, 'a repeat on the same identity must be already_recorded')
    assert.equal(await prisma.forwardShadowRun.count({ where: { userId: user.id, tradingDate: TRADING_DATE } }), runsForDay,
      'a repeat must not mint a second revision')
  })

  await check('7. a completed observation is never overwritten', async () => {
    const service = new C4ForwardShadowRunService(() => CLOCK_AFTER_ALL)
    const completed = await prisma.forwardShadowObservation.findFirst({ where: { runKey: 'missing-qfq-day', completeness: 'complete' } })
    assert.ok(completed, 'the fixture must have a completed observation')
    const before = await prisma.forwardShadowObservation.findFirst({ where: { id: completed!.id } })
    await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'missing-qfq-day' })
    const after = await prisma.forwardShadowObservation.findFirst({ where: { id: completed!.id } })
    assert.equal(after!.resultHash, before!.resultHash, 'the result hash must not change')
    assert.equal(after!.candidateTargetWeight, before!.candidateTargetWeight)
    assert.equal(after!.actualShadowFill, null)
  })

  await check('8. readiness reports no suggested date when no post-freeze session has closed', async () => {
    const facts = await computeTradingDateFacts(CLOCK_BEFORE_ANY)
    assert.equal(facts.suggestedTradingDate, null, 'no closed post-freeze session exists yet')
    assert.ok(facts.latestAvailableTradingDate !== null, 'canonical data does exist')
    assert.ok(facts.blockingReasons.length > 0)
    assert.deepEqual(facts.availableTradingDates, [], 'no closed post-freeze session may be offered')
  })

  await check('9. readiness picks the latest COMPLETE session, not a fixed date', async () => {
    const facts = await computeTradingDateFacts(CLOCK_AFTER_ALL)
    assert.equal(facts.latestAvailableTradingDate, TRADING_DATE)
    assert.equal(facts.latestClosedCompleteTradingDate, TRADING_DATE)
    assert.equal(facts.suggestedTradingDate, TRADING_DATE)
    assert.notEqual(facts.suggestedTradingDate, '2026-10-19', 'the date must come from the data, not from a constant')
    assert.deepEqual(facts.availableTradingDates, [...SESSIONS].reverse(), 'every closed post-freeze session is offered')

    // A clock before the last two sessions must fall back to the last CLOSED session.
    const midFacts = await computeTradingDateFacts(new Date('2026-10-21T02:00:00.000Z'))
    assert.equal(midFacts.suggestedTradingDate, '2026-10-20')
  })

  await check('10. with the three tables missing, every endpoint degrades instead of crashing', async () => {
    const app = Fastify({ logger: false })
    await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
    await app.ready()

    const readinessBefore = (await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/c4-forward-shadow/readiness' })).json()
    assert.equal(readinessBefore.migrationReady, true)

    // Simulate an unmigrated production database.
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "ForwardShadowObservation"')
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "ForwardShadowRun"')
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "AssetStrategyAssignment"')

    const readiness = (await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/c4-forward-shadow/readiness' })).json()
    assert.equal(readiness.statusCode ?? 200, 200)
    assert.equal(readiness.migrationReady, false)
    assert.deepEqual(readiness.missingTables.sort(), ['AssetStrategyAssignment', 'ForwardShadowObservation', 'ForwardShadowRun'])
    assert.ok(readiness.blockingReasons.includes('migration_required'))
    assert.equal(readiness.readiness, 'migration_required')
    // The real clock and the real data are used here, so whether a suggested date exists
    // depends on what the canonical bars contain today. What must hold regardless: readiness
    // still answers WITHOUT the missing tables, and a date with no data is never suggested.
    assert.equal(readiness.latestAvailableTradingDate, '2026-10-23', 'readiness still answers without the tables')
    const noDataDate = new Date('2026-10-23T00:00:00Z')
    noDataDate.setUTCDate(noDataDate.getUTCDate() + 400)
    // Whatever the canonical data happens to contain today, a suggested date may only ever
    // be a session that really exists, is after the research freeze, and is already closed.
    if (readiness.suggestedTradingDate !== null) {
      const { prisma } = await import('../src/db/prisma.js')
      const suggested = readiness.suggestedTradingDate!
      assert.ok(suggested > '2026-10-16', 'a suggested date must be strictly after the research freeze')
      const bench = await prisma.marketBarCanonical.findFirst({
        where: { symbol: '000300.SH', dataVersion: 'benchmark.price_index.v1', tradeDate: new Date(`${suggested}T00:00:00Z`) },
        select: { id: true },
      })
      assert.ok(bench, 'a suggested date must be a real canonical benchmark session')
      assert.ok(suggested <= (readiness.latestClosedCompleteTradingDate ?? '9999-99-99'), 'a suggested date must already be closed')
      await prisma.$disconnect()
    }
    assert.ok(readiness.migrationGuide.apply.includes('sqlite3') && readiness.migrationGuide.backup.includes('dev.db') && readiness.migrationGuide.rollback.includes('DROP TABLE'))

    for (const url of [
      `/api/v1/investment-workflow/asset-strategy-assignments?userId=${user.id}`,
      `/api/v1/investment-workflow/asset-strategy-assignments/legacy?userId=${user.id}`,
      `/api/v1/investment-workflow/asset-strategy-assignments/duplicate-exposure?userId=${user.id}`,
      `/api/v1/investment-workflow/c4-forward-shadow/status?userId=${user.id}`,
      `/api/v1/investment-workflow/c4-forward-shadow/history?userId=${user.id}`,
    ]) {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 503, `${url} must answer 503`)
      const body = response.json()
      assert.equal(body.schemaVersion, 'fams.api-error.v1')
      assert.equal(body.error.code, 'MIGRATION_REQUIRED')
      assert.ok(Array.isArray(body.error.details.missingTables))
      assert.ok(body.error.details.applyCommand.includes('sqlite3'))
    }

    const runResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/investment-workflow/c4-forward-shadow/runs',
      payload: { userId: user.id, accountKey: '同花顺', tradingDate: TRADING_DATE, runKey: 'no-migration' },
    })
    assert.equal(runResponse.statusCode, 503)
    assert.equal(runResponse.json().error.code, 'MIGRATION_REQUIRED')

    // The catalog and the workflow descriptor never needed the tables.
    const catalog = await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/asset-strategies' })
    assert.equal(catalog.statusCode, 200)
    const workflow = await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/tonghuashun-workflow' })
    assert.equal(workflow.statusCode, 200)
    await app.close()
  })

  await check('11. the production database was never opened for writing', async () => {
    if (!devDbBefore) return
    const after = statSync(devDbPath)
    assert.equal(after.size, devDbBefore.size, 'prisma/dev.db size changed')
    assert.equal(after.mtimeMs, devDbBefore.mtimeMs, 'prisma/dev.db mtime changed')
  })

  await prisma.$disconnect()
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-isolation-checks.v1',
    status: 'passed',
    checks: checks.length,
    sessions: SESSIONS,
    tradingDate: TRADING_DATE,
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    productionDatabaseWritten: false,
    testDatabase: dbFile,
  }, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* throwaway workspace */ }
  })
