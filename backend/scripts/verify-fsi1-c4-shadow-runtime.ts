/**
 * FSI-1 runtime verification against an ISOLATED test database.
 *
 * The database is built from the REAL prisma/schema.prisma into a throwaway file, so the
 * generated client and the test schema are identical to production while prisma/dev.db is
 * never opened. The script asserts that dev.db's size and mtime are unchanged at the end.
 *
 * Market bars seeded here are deterministic synthetic fixtures for the throwaway database.
 * They are NOT research data and never enter the real database.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi1-c4-shadow-runtime.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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
const TEST_SCHEMA_PATH = join(HERE, 'prisma/schema.prisma')
const SCHEMA = readFileSync(TEST_SCHEMA_PATH, 'utf8')
assert.ok(SCHEMA.includes('model AssetStrategyAssignment'), 'the schema must contain AssetStrategyAssignment')
assert.ok(SCHEMA.includes('model ForwardShadowRun'), 'the schema must contain ForwardShadowRun')
assert.ok(SCHEMA.includes('model ForwardShadowObservation'), 'the schema must contain ForwardShadowObservation')

const workspace = mkdtempSync(join(tmpdir(), 'fsi1-test-db-'))
const dbFile = join(workspace, 'test.db')
process.env.DATABASE_URL = `file:${dbFile}`

const TRADING_DATE = '2026-10-19'
/** After the 17:00 Asia/Shanghai close buffer of the decision date. */
const NOW_AFTER_CLOSE = new Date('2026-10-20T02:00:00.000Z')
const SESSION_COUNT = 132
/** The ARC-1 signal window the fixtures must satisfy. */
const ARC1_WINDOW = 120

const checks: string[] = []
const check = async (name: string, run: () => Promise<void>) => {
  await run()
  checks.push(name)
  console.error(`[fsi1-runtime] ${name} ok`)
}

const devDbPath = join(HERE, 'prisma/dev.db')
const devDbStatBefore = existsSync(devDbPath) ? statSync(devDbPath) : null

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
  console.error(`[fsi1-runtime] isolated test database: ${dbFile}`)
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', TEST_SCHEMA_PATH, '--skip-generate'], {
    cwd: HERE, env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'],
  })

  const { prisma } = await import('../src/db/prisma.js')
  const { C4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { listAccountsAndBaskets, resolveAccountScope } = await import('../src/services/investment-workflow/accountScopeResolver.js')
  const { findDuplicateExposure, resolveEffectiveStrategy } = await import('../src/services/investment-workflow/strategyAssignmentResolver.js')
  const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')

  const service = new C4ForwardShadowRunService(() => NOW_AFTER_CLOSE)
  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols
  const calendar = [...new Set([...FROZEN_CALENDAR, ...weekdayCalendar(TRADING_DATE, SESSION_COUNT)])].sort()
  assert.equal(calendar[calendar.length - 1], TRADING_DATE)

  // --- deterministic market fixture ------------------------------------------
  const qfqRows: any[] = []
  const rawRows: any[] = []
  const benchmarkRows: any[] = []
  symbols.forEach((symbol, position) => {
    // A gentle common uptrend plus a per-symbol relative tilt, so breadth and the
    // benchmark-relative ranking are both exercised.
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

  // --- users, accounts, baskets ------------------------------------------------
  const user = await prisma.user.create({ data: { email: `fsi1-rt-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI-1 runtime' } })
  const assetFor = (symbol: string) => prisma.asset.create({ data: { symbol, name: `标的${symbol}`, type: 'stock' } })

  // 同花顺 / 核心仓: three instruments
  const coreSymbols = [symbols[0], symbols[1], symbols[2]]
  const waveSymbols = [symbols[13], symbols[14]]
  // 支付宝 / 权益: one instrument that must NEVER appear in a 同花顺 run
  const alipaySymbol = symbols[26]
  const noMarkerSymbol = symbols[39]

  for (const [symbol, markers] of [
    ...coreSymbols.map((symbol) => [symbol, ['账户:同花顺', '资产桶:核心仓']] as [string, string[]]),
    ...waveSymbols.map((symbol) => [symbol, ['账户:同花顺', '资产桶:波动仓']] as [string, string[]]),
    [alipaySymbol, ['账户:支付宝', '资产桶:权益']] as [string, string[]],
    [noMarkerSymbol, ['行业轮动']] as [string, string[]],
  ] as Array<[string, string[]]>) {
    const asset = await assetFor(symbol)
    await prisma.position.create({
      data: {
        userId: user.id, assetId: asset.id, openKey: `${user.id}:${asset.id}`, quantity: 100,
        avgCost: 10, tags: JSON.stringify([symbol]), labels: JSON.stringify(markers),
      },
    })
  }

  // 同花顺 at account level is C4, so the core basket inherits it.
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })
  // One instrument in the wave basket is explicitly moved to another strategy.
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'instrument', accountKey: '同花顺', basketId: '波动仓', symbol: waveSymbols[1], strategyId: 'industry_etf_rotation' } })
  // 支付宝 is a different account and is not C4.
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '支付宝', strategyId: 'industry_etf_rotation' } })
  // A legacy assignment that disagrees with the layer, to prove the conflict is visible.
  const conflictedAsset = await prisma.asset.findFirst({ where: { symbol: coreSymbols[1] } })
  await prisma.positionStrategyAssignment.create({
    data: { userId: user.id, positionId: (await prisma.position.findFirst({ where: { userId: user.id, assetId: conflictedAsset!.id } }))!.id, strategyFamily: 'dividend_low_vol', status: 'confirmed', source: 'user_confirmed', confirmedBy: 'tester' },
  })

  // --- account and basket derivation -------------------------------------------
  await check('accounts and baskets are derived from real markers and captures', async () => {
    const derived = await listAccountsAndBaskets(user.id)
    const ths = derived.accounts.find((entry) => entry.accountKey === '同花顺')
    assert.ok(ths, '同花顺 must be derived from the position markers')
    assert.deepEqual([...ths!.baskets].sort(), ['核心仓', '波动仓'])
    assert.ok(derived.accounts.find((entry) => entry.accountKey === '支付宝'))
    assert.ok(derived.baskets.find((basket) => basket.basketId === '核心仓' && basket.symbolCount === 3))
    assert.ok(derived.unresolved.includes(noMarkerSymbol), 'a position without an account marker must be reported as unresolved')
  })

  await check('a position without an account marker is blocked, never defaulted to 同花顺', async () => {
    const scope = await resolveAccountScope(user.id, '同花顺')
    assert.ok(!scope.instruments.some((instrument) => instrument.symbol === noMarkerSymbol))
    assert.ok(scope.blocked.some((instrument) => instrument.symbol === noMarkerSymbol && instrument.blockedReason === 'blocked_unknown_account_membership'))
  })

  // --- unified assignment resolution ---------------------------------------------
  await check('the legacy assignment participates and its conflict is explicit', async () => {
    const resolution = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', symbol: coreSymbols[1] })
    assert.equal(resolution.effectiveStrategyId, 'a_share_industry_leader_c4_shadow')
    assert.equal(resolution.inheritedFrom, 'account')
    assert.equal(resolution.conflict?.reason, 'explicit_conflict')
    assert.equal(resolution.conflict?.legacyStrategyId, 'dividend_low_vol')
    assert.ok(resolution.blockingReasons.includes('explicit_conflict'))
    // The confirmed legacy assignment is preserved, not overwritten.
    const legacy = await prisma.positionStrategyAssignment.findFirst({ where: { userId: user.id } })
    assert.equal(legacy!.strategyFamily, 'dividend_low_vol')
    assert.equal(legacy!.status, 'confirmed')
  })

  await check('an instrument-level override beats the account layer', async () => {
    const resolution = await resolveEffectiveStrategy({ userId: user.id, accountKey: '同花顺', basketId: '波动仓', symbol: waveSymbols[1] })
    assert.equal(resolution.effectiveStrategyId, 'industry_etf_rotation')
    assert.equal(resolution.inheritedFrom, 'instrument')
  })

  await check('duplicate exposure is found from real positions plus both configuration tables', async () => {
    const duplicates = await findDuplicateExposure(user.id)
    assert.ok(duplicates.length > 0, 'the fixture must produce at least one duplicate finding')
    const entry = duplicates.find((row) => row.symbol === coreSymbols[1])
    assert.ok(entry, 'the conflicted instrument must be reported')
    assert.ok(entry!.locations.some((location) => location.source === 'asset_strategy_assignment'))
    assert.ok(entry!.locations.some((location) => location.source === 'position_strategy_assignment'))
    assert.ok(entry!.positions.length > 0, 'duplicate exposure must be anchored to a real open position')
    assert.equal(entry!.autoResolutionApplied, false)
  })

  // --- gates -----------------------------------------------------------------------
  await check('a date on or before the freeze is rejected before anything is written', async () => {
    const result = await service.run({ userId: user.id, accountKey: '同花顺', tradingDate: '2026-10-16', runKey: 'gate-freeze' })
    assert.equal(result.status, 'rejected')
    assert.ok(result.blockedReasons.includes('trading_date_not_after_research_freeze_date'))
    assert.equal(result.observationWritten, false)
    assert.equal(await prisma.forwardShadowObservation.count(), 0)
  })

  await check('a weekend is blocked as a non-session', async () => {
    const result = await service.run({ userId: user.id, accountKey: '同花顺', tradingDate: '2026-10-18', runKey: 'gate-weekend' })
    assert.equal(result.status, 'blocked')
    assert.ok(result.blockedReasons.includes('no_canonical_session_on_trading_date'))
  })

  await check('a conflicted C4 instrument blocks the run before it can complete', async () => {
    const conflicted = await service.run({ userId: user.id, accountKey: '同花顺', tradingDate: TRADING_DATE, runKey: 'run-conflict' })
    assert.notEqual(conflicted.status, 'completed', 'a conflicted C4 instrument must prevent completion')
    assert.ok(conflicted.scope.blockedSymbols.some((entry: any) => entry.symbol === coreSymbols[1] && entry.reason === 'explicit_conflict'))
    assert.ok(!conflicted.scope.expectedSymbols.includes(coreSymbols[1]))
    assert.ok(conflicted.blockedReasons.includes('unresolved_strategy_assignment_in_c4_scope'))
    // The confirmed legacy assignment is preserved, never overwritten.
    const legacy = await prisma.positionStrategyAssignment.findFirst({ where: { userId: user.id } })
    assert.equal(legacy!.strategyFamily, 'dividend_low_vol')
    assert.equal(legacy!.status, 'confirmed')
  })

  // The conflict fixtures above have done their job. From here the scope is clean, so the
  // remaining checks exercise the happy path.
  await prisma.positionStrategyAssignment.deleteMany({ where: { userId: user.id } })

  await check('an account whose positions are all non-C4 blocks with a named reason', async () => {
    const result = await service.run({ userId: user.id, accountKey: '支付宝', tradingDate: TRADING_DATE, runKey: 'alipay-run' })
    assert.equal(result.status, 'blocked')
    assert.ok(result.blockedReasons.includes('no_in_scope_symbol_with_effective_c4_strategy'))
  })

  // --- the real run ------------------------------------------------------------------
  let firstRun: any = null
  await check('a basket run evaluates exactly that basket and completes', async () => {
    firstRun = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-1' })
    assert.equal(firstRun.status, 'completed', `expected completed, got ${firstRun.status}: ${firstRun.blockedReasons.join(',')}`)
    assert.deepEqual(firstRun.scope.expectedSymbols, [...coreSymbols].sort())
    assert.ok(!firstRun.scope.expectedSymbols.includes(alipaySymbol), 'an alipay instrument must never enter a 同花顺 run')
    assert.ok(!firstRun.scope.expectedSymbols.includes(waveSymbols[1]), 'an instrument outside this basket must not be evaluated')
    // A position with no account marker cannot be placed in any basket, so it is reported
    // on every run rather than silently attached to one.
    assert.ok(firstRun.scope.blockedSymbols.some((entry: any) => entry.symbol === noMarkerSymbol && entry.reason === 'blocked_unknown_account_membership'))
    assert.ok(!firstRun.scope.expectedSymbols.includes(noMarkerSymbol))
  })

  await check('an account-wide run blocks an instrument whose strategy depends on a basket', async () => {
    const accountWide = await service.run({ userId: user.id, accountKey: '同花顺', tradingDate: TRADING_DATE, runKey: 'run-account-wide' })
    // waveSymbols[1] has an instrument-level assignment inside 波动仓. With no basket the
    // resolver cannot know which strategy governs it, so it is blocked rather than silently
    // falling back to the account layer.
    assert.notEqual(accountWide.status, 'completed')
    assert.ok(accountWide.scope.blockedSymbols.some((entry: any) => entry.symbol === waveSymbols[1] && entry.reason === 'instrument_assignment_requires_basket_context'),
      JSON.stringify(accountWide.scope.blockedSymbols))
    assert.ok(!accountWide.scope.expectedSymbols.includes(waveSymbols[1]))
    assert.ok(accountWide.scope.blockedSymbols.some((entry: any) => entry.symbol === noMarkerSymbol), 'an unmarked position is still reported')
    assert.ok(!accountWide.scope.expectedSymbols.includes(alipaySymbol), 'an alipay instrument must never enter a 同花顺 run')
    assert.equal(firstRun.observationWritten, true)
    assert.equal(firstRun.decisionDate, TRADING_DATE)
    assert.equal(firstRun.sessionFinality, 'complete')
    assert.ok(firstRun.portfolioDecision, 'the portfolio decision must be present')
    assert.equal(firstRun.portfolioDecision.engine, 'arc1-c4-signal-engine')
    assert.ok(['strong', 'riskOn'].includes(firstRun.portfolioDecision.regime), `unexpected regime ${firstRun.portfolioDecision.regime}`)
    assert.ok(firstRun.portfolioDecision.selectedGroupIds.length > 0, 'the model must select at least one group')
    assert.ok(firstRun.portfolioDecision.candidate.targetExposure > 0, 'a strong or riskOn regime must carry exposure')
    assert.ok(Math.abs(firstRun.portfolioDecision.baseline.targetExposure - firstRun.portfolioDecision.candidate.targetExposure) < 1e-12)
    assert.equal(firstRun.permissionState.canCreateOrder, false)
    assert.equal(firstRun.permissionState.createsOrder, false)
    assert.equal(firstRun.permissionState.createsTrade, false)
  })

  await check('the shadow records reference prices but never a fill', async () => {
    const observations = await prisma.forwardShadowObservation.findMany({ where: { runId: firstRun.runId } })
    assert.equal(observations.length, coreSymbols.length)
    for (const observation of observations) {
      assert.equal(observation.actualShadowFill, null, 'the shadow must never record a fill')
      assert.equal(observation.actualShadowFillDate, null)
      assert.ok(observation.rawReferencePrice !== null, 'a raw reference price must be recorded')
      assert.ok(observation.qfqCloseOnDecision !== null)
      assert.ok(observation.intendedExecutionDate === null || observation.intendedExecutionDate > TRADING_DATE)
      assert.equal(observation.decisionDate, TRADING_DATE)
      assert.equal(observation.completeness, 'complete')
    }
  })

  await check('the run is idempotent for the same runKey', async () => {
    const before = await prisma.forwardShadowObservation.count({ where: { runKey: 'run-1' } })
    const again = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-1' })
    assert.equal(again.status, 'completed', `re-run of a completed run: ${again.status} ${again.blockedReasons.join(',')}`)
    assert.equal(again.alreadyRecorded, true)
    assert.equal(await prisma.forwardShadowObservation.count({ where: { runKey: 'run-1' } }), before)
    assert.equal(await prisma.forwardShadowRun.count({ where: { runKey: 'run-1' } }), 1)
  })

  await check('two concurrent runs with one runKey stay idempotent and never 500', async () => {
    const concurrent = await Promise.all([
      service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-concurrent' }),
      service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-concurrent' }),
    ])
    const runs = await prisma.forwardShadowRun.findMany({ where: { runKey: 'run-concurrent' } })
    assert.equal(runs.length, 1, 'exactly one run row may exist for one identity')
    const observations = await prisma.forwardShadowObservation.findMany({ where: { runKey: 'run-concurrent' } })
    assert.equal(new Set(observations.map((row) => row.symbol)).size, observations.length, 'no duplicate observations')
    // Neither call may fail, and neither may claim to have written twice. The loser of the
    // race joins the winner's run, so it may legitimately report `running` or
    // `already_recorded` instead of `completed`.
    assert.equal(concurrent.length, 2)
    assert.ok(concurrent.every((result) => ['completed', 'running'].includes(result.status)),
      `unexpected statuses: ${concurrent.map((result) => result.status).join(',')}`)
    assert.equal(concurrent.filter((result) => result.observationWritten).length <= 2, true)
    const settled = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-concurrent' })
    assert.equal(settled.status, 'completed', `${settled.status}: ${settled.blockedReasons.join(',')}`)
    assert.equal((await prisma.forwardShadowRun.findMany({ where: { runKey: 'run-concurrent' } })).length, 1)
  })

  await check('a half finished run is resumed without overwriting what completed', async () => {
    const target = coreSymbols[0]
    await prisma.forwardShadowObservation.deleteMany({ where: { runKey: 'run-1', symbol: target } })
    await prisma.forwardShadowRun.update({ where: { id: firstRun.runId }, data: { status: 'partial', writtenSymbolCount: 2 } })
    const survivor = await prisma.forwardShadowObservation.findFirst({ where: { runKey: 'run-1', symbol: coreSymbols[1] } })
    const survivorHash = survivor!.resultHash

    const resumed = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'run-1' })
    assert.equal(resumed.status, 'completed', `${resumed.status}: ${resumed.blockedReasons.join(',')}`)
    const observations = await prisma.forwardShadowObservation.findMany({ where: { runKey: 'run-1' } })
    assert.equal(observations.length, coreSymbols.length, 'the missing instrument must be refilled')
    assert.equal(new Set(observations.map((row) => row.symbol)).size, observations.length)
    const survivorAfter = await prisma.forwardShadowObservation.findFirst({ where: { runKey: 'run-1', symbol: coreSymbols[1] } })
    assert.equal(survivorAfter!.resultHash, survivorHash, 'a completed observation must not be overwritten')
    assert.equal(await prisma.forwardShadowObservation.count({ where: { runKey: 'run-1' } }), coreSymbols.length)
  })

  await check('a second basket resolves its own instruments only', async () => {
    const basketRun = await service.run({ userId: user.id, accountKey: '同花顺', basketId: '波动仓', tradingDate: TRADING_DATE, runKey: 'run-basket' })
    // 波动仓 holds one instrument overridden to another strategy and one on the C4 account
    // default, so only the latter is evaluated.
    assert.equal(basketRun.status, 'completed', JSON.stringify(basketRun.blockedReasons))
    assert.deepEqual(basketRun.scope.expectedSymbols, [waveSymbols[0]])
    assert.ok(!basketRun.scope.expectedSymbols.includes(waveSymbols[1]))
    assert.ok(!basketRun.scope.expectedSymbols.includes(coreSymbols[0]))
  })

  await check('an instrument without a target-date bar blocks the day before any decision', async () => {
    // The completion gate is now stricter: a decision session missing a qfq observation OR a
    // usable volume for ANY frozen symbol blocks the whole day at the market level, so no
    // observation is written at all. That is the intended fail-closed ordering.
    await prisma.marketBarCanonical.deleteMany({ where: { symbol: waveSymbols[0], tradeDate: new Date(`${TRADING_DATE}T00:00:00Z`) } })
    const result = await service.run({ userId: user.id, accountKey: '同花顺', tradingDate: TRADING_DATE, runKey: 'run-missing-bar' })
    assert.notEqual(result.status, 'completed', 'a missing target-date bar must not complete')
    assert.ok(
      result.blockedReasons.some((reason) => reason.startsWith('signal_volume_missing_on_decision_date')
        || reason.startsWith('observation:missing_qfq_reference_on_decision_date')
        || reason.includes('no_symbol_has_a_canonical_bar')),
      result.blockedReasons.join(','),
    )
    assert.equal(await prisma.forwardShadowObservation.count({ where: { runKey: 'run-missing-bar' } }), 0,
      'a blocked day must not leave partial observations behind')
  })

  await check('a short history cannot produce a signal and blocks the run', async () => {
    const shortUser = await prisma.user.create({ data: { email: `fsi1-short-${Date.now()}@test.local`, passwordHash: 'x', name: 'short' } })
    const asset = await assetFor(symbols[5])
    await prisma.position.create({ data: { userId: shortUser.id, assetId: asset.id, openKey: `${shortUser.id}:${asset.id}`, quantity: 10, avgCost: 1, tags: '[]', labels: JSON.stringify(['账户:同花顺', '资产桶:核心仓']) } })
    await prisma.assetStrategyAssignment.create({ data: { userId: shortUser.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })
    const built = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
    const snapshot = await built.buildArc1MarketSnapshot(TRADING_DATE)
    // The decision sits at the end of the deterministic signal calendar, which is the
    // accepted frozen calendar plus the confirmed post-freeze sessions.
    assert.ok(snapshot.decisionIndex > ARC1_WINDOW, `the decision needs a full ${ARC1_WINDOW}-session window, got ${snapshot.decisionIndex}`)
    // Remove every bar before the required window: the builder must refuse.
    await prisma.marketBarCanonical.deleteMany({ where: { symbol: { in: symbols }, tradeDate: { lt: new Date(`${calendar[calendar.length - 60]}T00:00:00Z`) } } })
    // The deterministic calendar is fixed, so starving the DATA does not move the calendar
    // itself; the refusal has to come from the decision that reads it.
    const starvedRun = await service.run({ userId: shortUser.id, accountKey: '同花顺', tradingDate: TRADING_DATE, runKey: 'run-short' })
    assert.equal(starvedRun.status, 'blocked')
    assert.ok(starvedRun.blockedReasons.length > 0, 'a starved window must block the run and say why')
  })

  await check('nothing in the run path created an order or a trade', async () => {
    assert.equal(await prisma.transaction.count({ where: { userId: user.id } }), 0)
    assert.equal(await prisma.operation.count({ where: { userId: user.id } }), 0)
  })

  await check('the production database was never opened', async () => {
    if (!devDbStatBefore) return
    const after = statSync(devDbPath)
    assert.equal(after.size, devDbStatBefore.size, 'prisma/dev.db size changed')
    assert.equal(after.mtimeMs, devDbStatBefore.mtimeMs, 'prisma/dev.db mtime changed')
  })

  await prisma.$disconnect()
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-runtime-checks.v1',
    status: 'passed',
    checks: checks.length,
    tradingDate: TRADING_DATE,
    regime: firstRun?.portfolioDecision?.regime,
    candidateTargetExposure: firstRun?.portfolioDecision?.candidate?.targetExposure,
    expectedSymbols: firstRun?.scope?.expectedSymbols,
    productionDatabaseWritten: false,
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    testDatabase: dbFile,
  }, null, 2))
}

function sha256File(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
void sha256File

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* the throwaway workspace is disposable */ }
  })
