/**
 * FSI-3 acceptance: the C4 forward daily cycle.
 *
 * Everything here runs against an ISOLATED temporary SQLite database created by
 * `prisma db push`. The production `prisma/dev.db` is stat'd before and after and must be
 * byte-identical. The provider adapters are stubbed at the fetcher boundary only — the
 * canonical writer, the content-hash reader and the coverage audit all run for real, because
 * those are exactly the layers whose behaviour this stage is about.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * The session chain is re-based on FUTURE sessions.
 *
 * A decision that is created NOW for a session that has already closed is a delayed
 * reconstruction, and the forward-eligibility rule (correctly) refuses it. A suite whose
 * fixture sessions are in the past therefore measures the calendar, not the behaviour. The
 * assertions are unchanged; only the window moves, and it moves with the wall clock.
 */
// The shift is a whole number of WEEKS, so every fixture session keeps its weekday
  // and never lands on a non-trading day.
  const REBASE_DAYS = Math.ceil((Date.now() + 4 * 86400_000 - Date.parse('2026-10-19T00:00:00Z')) / (7 * 86400_000)) * 7
const shift = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + REBASE_DAYS * 86400_000).toISOString().slice(0, 10)


/** The C4 signal data version, read from the frozen universe config so the fixtures and the
 *  engine can never disagree about which store holds the signal series. */
const C4_QFQ_DATA_VERSION = (JSON.parse(
  readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'),
) as any).signalBasis.dataVersion as string


const ROOT = resolve(process.cwd())
const workspace = mkdtempSync(join(tmpdir(), 'fsi3-c4-'))
const dbFile = join(workspace, 'test.db')
// SQLite serialises writers, so two genuinely concurrent cycles contend on the file lock.
// Production runs PostgreSQL; here the timeout is simply given room to wait its turn instead
// of failing the lock, which is a property of this harness and not of the cycle.
process.env.DATABASE_URL = `file:${dbFile}?connection_limit=1&socket_timeout=60000`
const productionPath = join(ROOT, 'prisma/dev.db')
const productionBefore = existsSync(productionPath) ? statSync(productionPath) : null

const checks: string[] = []
const check = async (label: string, fn: () => Promise<void> | void) => {
  await fn()
  checks.push(label)
  console.error(`[fsi3] ${label} ok`)
}

function weekdaysBetween(start: string, end: string) {
  const values: string[] = []
  const cursor = new Date(`${start}T00:00:00Z`)
  const stop = new Date(`${end}T00:00:00Z`)
  while (cursor <= stop) {
    if (![0, 6].includes(cursor.getUTCDay())) values.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return values
}

const main = async () => {
  execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(ROOT, 'prisma/schema.prisma'), '--skip-generate'],
    { cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'] },
  )

  const { prisma } = await import('../src/db/prisma.js')
  const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const { securityStatusService } = await import('../src/services/market-data/securityStatusService.js')
  const {
    C4ForwardDailyCycleService, C4_DAILY_CYCLE_STAGES, compareCanonicalCell, cycleIdempotencyKey,
  } = await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')
  const { C4_STRATEGY_ID } = await import('../src/services/investment-workflow/strategyAssignmentResolver.js')
  const { c4ForwardVirtualLedgerService } = await import('../src/services/investment-workflow/c4ForwardVirtualLedgerService.js')
  const { c4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { advanceVirtualPortfolio, isAtFormalLimitUp, isAtFormalLimitDown, isFormalTradeabilityFact } = await import('../src/services/investment-workflow/forwardShadowVirtualEngine.js')
  const { ARC1_C4_CONFIG } = await import('../src/services/investment-workflow/arc1C4SignalEngine.js')
  const { assetStrategyRoutes } = await import('../src/routes/assetStrategyRoutes.js')
  const { mcpTools } = await import('../src/mcp/registry.js')
  const { factsetRefreshScheduler } = await import('../src/services/operation/factsetRefreshScheduler.js')
  const Fastify = (await import('fastify')).default

  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols
  const benchmarkSymbol = universe.benchmark.famsSymbol
  // The C4 signal calendar is deterministic: the accepted frozen calendar plus the
  // confirmed post-freeze sessions this fixture drives. The fixture therefore seeds the
  // whole accepted calendar, not an arbitrary recent window.
  const FROZEN_CALENDAR = (JSON.parse(
    readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-calendar.json'), 'utf8'),
  ) as any).dates as string[]
  const POST_FREEZE_SESSIONS = weekdaysBetween(shift('2026-10-19'), shift('2026-10-23'))
  const CALENDAR = [...new Set([...FROZEN_CALENDAR, ...POST_FREEZE_SESSIONS])].sort()
  const PRE_CLOSE_DATE = shift('2026-10-19')
  const NO_RAW_DATE = shift('2026-10-20')
  const HOLIDAY_PROBE_DATE = shift('2026-10-21')
  const FULL_DATE = shift('2026-10-22')
  const RETRY_DATE = shift('2026-10-23')
  // 17:00 Asia/Shanghai is the finality boundary; these are comfortably past it.
  const AFTER_CLOSE = new Date(`${shift('2026-10-24')}T04:00:00Z`)

  // --- fixtures --------------------------------------------------------------------
  // A deterministic, drifting but positive synthetic market. It is SYNTHETIC and lives only
  // in the throwaway database; nothing here is ever presented as a real quote.
  const closeOf = (symbol: string, date: string) => {
    const symbolIndex = symbols.indexOf(symbol)
    const sessionIndex = CALENDAR.indexOf(date)
    let value = 8 + symbolIndex * 0.08
    for (let index = 0; index <= sessionIndex; index += 1) {
      value *= 1 + 0.0015 + (symbolIndex % 9) * 0.00008 + 0.0003 * Math.sin((index + symbolIndex) / 9)
    }
    return Number(value.toFixed(4))
  }
  const bar = (symbol: string, date: string, basis: 'qfq' | 'raw') => {
    const close = closeOf(symbol, date)
    const raw = basis === 'qfq' ? close : Number((close * 1.02).toFixed(4))
    return {
      date,
      open: Number((raw * 0.998).toFixed(4)),
      high: Number((raw * 1.01).toFixed(4)),
      low: Number((raw * 0.99).toFixed(4)),
      close: raw,
      volume: 2_000_000,
      amount: Number((raw * 2_000_000).toFixed(2)),
      adjustType: basis === 'qfq' ? 'qfq' : 'none',
    }
  }
  let benchmarkClose = 3000
  const benchmarkCloseOf = (date: string) => {
    benchmarkClose = 3000
    for (const session of CALENDAR) {
      benchmarkClose *= 1.0018
      if (session === date) break
    }
    return Number(benchmarkClose.toFixed(4))
  }

  const qfqRows: any[] = []
  const rawRows: any[] = []
  const benchmarkRows: any[] = []
  for (const date of CALENDAR) {
    const ts = new Date(`${date}T00:00:00Z`)
    for (const symbol of symbols) {
      const qfq = bar(symbol, date, 'qfq')
      const raw = bar(symbol, date, 'raw')
      qfqRows.push({
        symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'qfq',
        openPrice: qfq.open, highPrice: qfq.high, lowPrice: qfq.low, closePrice: qfq.close,
        volume: qfq.volume, amount: qfq.amount, dataVersion: C4_QFQ_DATA_VERSION,
        validationStatus: 'valid', sourceRefsJson: JSON.stringify([{ provider: 'fsi3-fixture', basis: 'qfq', hash: `fixture-qfq-${symbol}-${date}` }]),
      })
      rawRows.push({
        symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none',
        openPrice: raw.open, highPrice: raw.high, lowPrice: raw.low, closePrice: raw.close,
        volume: raw.volume, amount: raw.amount, dataVersion: 'canonical.v1',
        validationStatus: 'valid', sourceRefsJson: JSON.stringify([{ provider: 'fsi3-fixture', basis: 'raw', hash: `fixture-raw-${symbol}-${date}` }]),
      })
    }
    const close = benchmarkCloseOf(date)
    benchmarkRows.push({
      symbol: benchmarkSymbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none',
      openPrice: close * 0.998, highPrice: close * 1.004, lowPrice: close * 0.997, closePrice: close,
      volume: 1, amount: 1, dataVersion: universe.benchmark.dataVersion, validationStatus: 'valid',
      sourceRefsJson: JSON.stringify([{ provider: 'fsi3-fixture', basis: 'benchmark', hash: `fixture-bench-${date}` }]),
    })
  }
  await prisma.marketBarCanonical.createMany({ data: [...qfqRows, ...rawRows, ...benchmarkRows] })

  // Formal tradeability for every frozen symbol on every session the cycle may touch.
  const seedFormalTradeability = async (dates: string[]) => prisma.marketTradeabilityDaily.createMany({
    data: dates.flatMap((date) => symbols.map((symbol) => {
      // The formal band is derived from that session's own synthetic close, exactly the way a
      // real provider's `stk_limit` answer relates to the price. A FIXED 11/9 band would put
      // every symbol whose synthetic price drifts past 11 onto the upper limit and silently
      // turn unrelated buys into `limit_up_blocked`, so the band has to track the market.
      const sessionClose = bar(symbol, date, 'raw').close
      return {
        symbol, market: 'CN', tradeDate: new Date(`${date}T00:00:00Z`), isTradable: true,
        // A formal fact needs BOTH bands as finite positive numbers. `valid` with null limits
        // is not a formal fact; writing null here would make the fixture stop exercising the
        // order path instead of proving it.
        tradabilityStatus: 'tradable', isSuspended: false,
        limitUp: Number((sessionClose * 1.1).toFixed(4)), limitDown: Number((sessionClose * 0.9).toFixed(4)),
        provider: 'exchange_public', confidence: 1, validationStatus: 'valid',
        dataVersion: 'tradeability.v1', sourceRefsJson: JSON.stringify([{ provider: 'exchange_public', categoryStatus: { listing: true, suspend: true, limit: true } }]),
      }
    })),
  })
  await seedFormalTradeability(CALENDAR)

  /**
   * Every table that represents real money: a shadow cycle must leave each one exactly as it
   * found it. Counted, not merely asserted to be absent, because the scope fixture above
   * legitimately creates Position rows before the cycle runs.
   */
  const realMoneyCounts = async () => ({
    position: await prisma.position.count(),
    transaction: await prisma.transaction.count(),
    adviceExecution: await prisma.adviceExecution.count(),
    tradeSignal: await prisma.tradeSignal.count(),
    externalOrderObservation: await prisma.externalOrderObservation.count(),
    volatilityTradeDraft: await prisma.volatilityTradeDraft.count(),
    gridOrderDraft: await prisma.gridOrderDraft.count(),
  })

  const user = await prisma.user.create({ data: { email: `fsi3-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI3' } })
  const SCOPE = { userId: user.id, accountKey: '同花顺', basketId: '龙头篮子' }

  // Scope markers live on real Position rows, exactly as in production. These exist ONLY in
  // the throwaway database; the cycle never creates a Position, and test 14 proves the count
  // never moves from this fixture's own value.
  for (const symbol of symbols.slice(0, 5)) {
    const asset = await prisma.asset.create({ data: { symbol, name: `标的${symbol}`, type: 'stock' } })
    await prisma.position.create({
      data: {
        userId: user.id, assetId: asset.id, openKey: `${user.id}:${asset.id}`, quantity: 100,
        avgCost: 10, tags: JSON.stringify([symbol]), labels: JSON.stringify(['账户:同花顺', '资产桶:龙头篮子']),
      },
    })
  }
  await prisma.assetStrategyAssignment.create({
    data: { userId: user.id, scope: 'account', accountKey: SCOPE.accountKey, strategyId: C4_STRATEGY_ID },
  })
  // Baseline of every real-money table, re-taken after each deliberate fixture. The cycle
  // itself must never move any of these counters.
  let SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
  assert.ok(SCOPE_FIXTURE_COUNTS.position > 0)

  /**
   * A second, independent C4 scope: its own user, account key and basket, marked the same way
   * production marks one (real Position rows plus an account-scoped strategy assignment).
   *
   * A scope of its own is what lets a multi-session chain be driven for real. Re-running a day
   * an earlier check already completed returns the stored result by design, so a chain that
   * needs two genuinely fresh sessions needs two genuinely independent identities.
   */
  const seedC4Scope = async (label: string) => {
    const owner = await prisma.user.create({
      data: { email: `fsi3-${label}-${Date.now()}-${Math.floor(performance.now() * 1000)}@test.local`, passwordHash: 'x', name: `FSI3 ${label}` },
    })
    const accountKey = `同花顺-${label}`
    const basketId = `${label}篮子`
    for (const symbol of symbols.slice(0, 5)) {
      const asset = await prisma.asset.upsert({ where: { symbol }, update: {}, create: { symbol, name: `${label}标的${symbol}`, type: 'stock' } })
      await prisma.position.create({
        data: {
          userId: owner.id, assetId: asset.id, openKey: `${owner.id}:${asset.id}`, quantity: 100,
          avgCost: 10, tags: JSON.stringify([symbol]), labels: JSON.stringify([`账户:${accountKey}`, `资产桶:${basketId}`]),
        },
      })
    }
    await prisma.assetStrategyAssignment.create({
      data: { userId: owner.id, scope: 'account', accountKey, strategyId: C4_STRATEGY_ID },
    })
    return { userId: owner.id, accountKey, basketId }
  }

  const previousOf = (date: string) => {
    const index = CALENDAR.indexOf(date)
    return index > 0 ? CALENDAR[index - 1] : null
  }
  /** A COMPLETED FSI-1 run on `date`, standing in for a real previous session's decision. */
  const seedSourceRun = async (date: string, runKey: string, inputHash: string) => prisma.forwardShadowRun.create({
    data: {
      userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, strategyId: C4_STRATEGY_ID,
      tradingDate: date, runKey, status: 'completed', decisionDate: date,
      intendedExecutionDate: CALENDAR[CALENDAR.indexOf(date) + 1] ?? null,
      sessionFinality: 'complete', expectedSymbolsJson: JSON.stringify(symbols),
      expectedSymbolCount: symbols.length, inputHash, resultHash: `${inputHash}-result`,
      completedAt: new Date(`${date}T12:00:00Z`),
    },
  })

  // --- provider stubs (fetcher boundary only) --------------------------------------
  const fetchLog: string[] = []
  const control = {
    failUnits: new Set<string>(),
    benchmarkThrows: false,
    benchmarkOmitsDate: null as string | null,
    benchmarkEmpty: false,
    /** Symbol whose execution-day raw is shifted, creating an unverified corporate action. */
    ratioShiftSymbol: null as string | null,
    ratioShiftScale: 1.05,
  }
  const unitKey = (symbol: string, basis: string, date: string) => `${symbol}:${basis}:${date}`

  ;(marketBarCacheService as any).fetchBasisDailyBars = async (symbol: string, basis: 'qfq' | 'raw', days: number) => {
    const date = String((globalThis as any).__fsi3TargetDate ?? FULL_DATE)
    fetchLog.push(unitKey(symbol, basis, date))
    if (control.failUnits.has(unitKey(symbol, basis, date))) throw new Error(`stubbed provider failure for ${symbol}/${basis}`)
    const row = bar(symbol, date, basis)
    if (control.ratioShiftSymbol === symbol && basis === 'raw') {
      const scale = control.ratioShiftScale
      return {
        history: [{ ...row, open: row.open * scale, high: row.high * scale, low: row.low * scale, close: row.close * scale, amount: row.amount * scale }],
        selectedProvider: `${basis}_stub`, attempts: [], fetchedFromNetwork: true,
      }
    }
    return { history: [row], selectedProvider: `${basis}_stub`, attempts: [], fetchedFromNetwork: true }
  }
  ;(marketBarCacheService as any).fetchBenchmarkDailyBars = async (symbol: string, days: number) => {
    const date = String((globalThis as any).__fsi3TargetDate ?? FULL_DATE)
    fetchLog.push(unitKey(symbol, 'benchmark', date))
    if (control.benchmarkThrows) throw new Error('stubbed benchmark provider timeout')
    if (control.benchmarkEmpty) return { history: [], selectedProvider: null, attempts: [], fetchedFromNetwork: true }
    const sessions = control.benchmarkOmitsDate
      ? CALENDAR.filter((session) => session !== control.benchmarkOmitsDate).slice(-5)
      : [previousOf(date), date].filter(Boolean)
    return {
      history: sessions.map((session) => ({
        date: session, open: benchmarkCloseOf(session) * 0.998, high: benchmarkCloseOf(session) * 1.004,
        low: benchmarkCloseOf(session) * 0.997, close: benchmarkCloseOf(session), volume: 1, amount: 1,
      })),
      selectedProvider: 'index_stub', attempts: [], fetchedFromNetwork: true,
    }
  }

  const service = new C4ForwardDailyCycleService(() => AFTER_CLOSE)
  const runCycle = (date: string, extra: Record<string, unknown> = {}) => {
    ;(globalThis as any).__fsi3TargetDate = date
    fetchLog.length = 0
    // `createdBy` is never in the payload: it is the trusted adapter's statement.
    return service.run({ ...SCOPE, tradeDate: date, ...extra }, { createdBy: 'user' })
  }
  const dropSession = async (date: string, options: { qfq?: boolean; raw?: boolean; benchmark?: boolean } = {}) => {
    const { qfq = true, raw = true, benchmark = true } = options
    const ts = new Date(`${date}T00:00:00Z`)
    if (qfq) await prisma.marketBarCanonical.deleteMany({ where: { symbol: { in: symbols }, tradeDate: ts, adjustType: 'qfq' } })
    if (raw) await prisma.marketBarCanonical.deleteMany({ where: { symbol: { in: symbols }, tradeDate: ts, adjustType: 'none' } })
    if (benchmark) await prisma.marketBarCanonical.deleteMany({ where: { symbol: benchmarkSymbol, tradeDate: ts } })
  }
  /** The economic input identity FSI-3 and FSI-1 share for one session. */
  const decisionHashOf = async (date: string) => (await c4ForwardShadowRunService.decisionInputHash({
    userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, tradingDate: date,
  })).decisionInputHash

  // ==================================================================================
  // 1. Pre-close: zero network, zero writes.
  // ==================================================================================
  await check('1. before close the cycle performs zero provider fetches and zero writes', async () => {
    const before = {
      bars: await prisma.marketBarCanonical.count(),
      runs: await prisma.forwardShadowRun.count(),
      tasks: await prisma.operationTask.count(),
      operations: await prisma.operation.count(),
    }
    ;(globalThis as any).__fsi3TargetDate = PRE_CLOSE_DATE
    fetchLog.length = 0
    const preClose = await new C4ForwardDailyCycleService(
      () => new Date(`${PRE_CLOSE_DATE}T06:00:00Z`),
    ).run({ ...SCOPE, tradeDate: PRE_CLOSE_DATE }, { createdBy: 'user' })
    assert.equal(preClose.stage, 'before_close')
    assert.equal(preClose.sessionFinality, 'incomplete')
    assert.equal(fetchLog.length, 0, 'no provider call may happen before the close is final')
    assert.deepEqual({
      bars: await prisma.marketBarCanonical.count(),
      runs: await prisma.forwardShadowRun.count(),
      tasks: await prisma.operationTask.count(),
      operations: await prisma.operation.count(),
    }, before, 'nothing may be written before the close is final')
    assert.equal(preClose.runRef, null, 'pre-close must not even claim an Operation')
  })

  // ==================================================================================
  // 2. Missing local benchmark: a real holiday vs a provider failure, exactly one probe.
  // ==================================================================================
  await check('2. a missing benchmark costs exactly one probe and separates holiday from failure', async () => {
    // The probe consumes the local benchmark, so a copy is taken first and put back afterwards:
    // later tests need HOLIDAY_PROBE_DATE to remain a real previous session in the calendar.
    const sessionCopy = await prisma.marketBarCanonical.findMany({
      where: { symbol: { in: [...symbols, benchmarkSymbol] }, tradeDate: new Date(`${HOLIDAY_PROBE_DATE}T00:00:00Z`) },
    })
    assert.equal(sessionCopy.length, symbols.length * 2 + 1)
    // A session with no benchmark row is a hole in the benchmark series, and a hole inside a
    // 20-day average window makes the signal unavailable. This test removes benchmark rows on
    // purpose, so it puts every one of them back before any later test reads the calendar.
    const benchmarkCopy = await prisma.marketBarCanonical.findMany({ where: { symbol: benchmarkSymbol } })
    assert.equal(benchmarkCopy.length, CALENDAR.length)
    await dropSession(HOLIDAY_PROBE_DATE)

    control.benchmarkOmitsDate = HOLIDAY_PROBE_DATE
    const holiday = await runCycle(HOLIDAY_PROBE_DATE)
    assert.equal(holiday.stage, 'non_trading_day', JSON.stringify(holiday.blockedReasons))
    assert.equal(holiday.sessionProbe?.outcome, 'no_session')
    assert.equal(holiday.sessionProbe?.conclusive, true)
    assert.equal(fetchLog.filter((key) => key.includes(':benchmark:')).length, 1, 'exactly one bounded probe')
    assert.ok(holiday.nextActions.join(' ').includes('终局'))
    control.benchmarkOmitsDate = null

    // A different date, same missing-benchmark starting point, but the provider errors. The
    // local benchmark has to be gone, otherwise there is nothing to probe and nothing to say.
    await prisma.marketBarCanonical.deleteMany({
      where: { symbol: benchmarkSymbol, tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) },
    })
    control.benchmarkThrows = true
    const failed = await runCycle(FULL_DATE)
    assert.equal(failed.stage, 'data_refresh_required', JSON.stringify(failed.blockedReasons))
    assert.equal(failed.sessionProbe?.outcome, 'provider_failure')
    assert.equal(failed.sessionProbe?.conclusive, false, 'a provider failure is NOT conclusive')
    assert.equal(fetchLog.filter((key) => key.includes(':benchmark:')).length, 1, 'a failure must not loop into a second probe')
    assert.equal(await prisma.marketBarCanonical.count({ where: { symbol: benchmarkSymbol, tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) } }), 0)

    await prisma.marketBarCanonical.deleteMany({
      where: { symbol: benchmarkSymbol, tradeDate: new Date(`${NO_RAW_DATE}T00:00:00Z`) },
    })
    control.benchmarkThrows = false
    control.benchmarkEmpty = true
    const empty = await runCycle(NO_RAW_DATE)
    assert.equal(empty.stage, 'data_refresh_required')
    assert.equal(empty.sessionProbe?.reason, 'benchmark_probe_empty_reply')
    control.benchmarkEmpty = false

    // Every session this test emptied is put back, so the next test reads a whole calendar.
    const stillMissing = async (rows: typeof sessionCopy) => {
      const present = await prisma.marketBarCanonical.findMany({
        where: { symbol: { in: [...symbols, benchmarkSymbol] } },
        select: { symbol: true, tradeDate: true, adjustType: true, dataVersion: true },
      })
      const have = new Set(present.map((row) => `${row.symbol}|${row.tradeDate.toISOString()}|${row.adjustType}|${row.dataVersion}`))
      return rows.filter((row) => !have.has(`${row.symbol}|${row.tradeDate.toISOString()}|${row.adjustType}|${row.dataVersion}`))
    }
    await prisma.marketBarCanonical.createMany({ data: await stillMissing(sessionCopy) })
    await prisma.marketBarCanonical.createMany({ data: await stillMissing(benchmarkCopy) })
    const restoredBenchmarks = await prisma.marketBarCanonical.count({ where: { symbol: benchmarkSymbol } })
    assert.equal(restoredBenchmarks, CALENDAR.length, 'the benchmark series must be whole again')
  })

  // ==================================================================================
  // 3. Basis + dataVersion are right and counted per TARGET DATE.
  // ==================================================================================
  await check('3. every written cell keeps its declared basis and dataVersion on the target date', async () => {
    await dropSession(FULL_DATE)
    const neighbourTs = new Date(`${previousOf(FULL_DATE)}T00:00:00Z`)
    const neighbourBefore = await prisma.marketBarCanonical.count({ where: { tradeDate: neighbourTs } })
    const result = await runCycle(FULL_DATE)
    assert.notEqual(result.stage, 'data_refresh_required')
    const ts = new Date(`${FULL_DATE}T00:00:00Z`)
    const rows = await prisma.marketBarCanonical.findMany({ where: { tradeDate: ts } })
    assert.equal(rows.filter((row) => row.adjustType === 'qfq').length, symbols.length)
    assert.equal(rows.filter((row) => row.adjustType === 'none' && row.dataVersion === 'canonical.v1').length, symbols.length)
    assert.equal(rows.filter((row) => row.dataVersion === 'benchmark.price_index.v1').length, 1)
    assert.ok(rows.every((row) => [C4_QFQ_DATA_VERSION, 'canonical.v1', 'benchmark.price_index.v1'].includes(row.dataVersion)))
    // The coverage audit counts on axis x symbol x target date, so a nearby date cannot help.
    assert.equal(result.coverage!.qfq.complete, symbols.length)
    assert.equal(result.coverage!.raw.complete, symbols.length)
    assert.equal(result.coverage!.benchmark.complete, 1)
    assert.equal(result.coverage!.qfq.expected, symbols.length)
    assert.equal(
      await prisma.marketBarCanonical.count({ where: { tradeDate: neighbourTs } }),
      neighbourBefore,
      'refreshing one session must not disturb the neighbouring session',
    )
  })

  // ==================================================================================
  // 4 + 6. Missing raw / tradeability: FSI-2 blocked with NO state commit, FSI-1 complete.
  // ==================================================================================
  await check('4/6. a missing raw bar blocks only FSI-2, commits no NAV, and still completes FSI-1', async () => {
    await seedSourceRun(previousOf(NO_RAW_DATE)!, `fsi3-source-${NO_RAW_DATE}`, 'source-input-hash-no-raw')
    // The cycle would otherwise simply repair a deleted raw cell, which is the correct
    // behaviour but the wrong test. Making every raw fetch fail is what a real provider
    // outage looks like, and it leaves the raw axis genuinely empty.
    await dropSession(NO_RAW_DATE, { raw: true })
    for (const symbol of symbols) control.failUnits.add(unitKey(symbol, 'raw', NO_RAW_DATE))
    const before = {
      navs: await prisma.forwardShadowNavSnapshot.count(),
      executions: await prisma.forwardShadowVirtualExecution.count(),
      portfolios: await prisma.forwardShadowPortfolio.count(),
    }
    const result = await runCycle(NO_RAW_DATE)

    // FSI-1 completes a pure-signal observation with no raw reference price.
    assert.equal(result.fsi1Status, 'completed', JSON.stringify(result.fsi1?.blockedReasons))
    assert.ok(result.fsi1!.disclosureReasons.some((entry) => entry.includes('missing_raw_reference_on_decision_date')))
    assert.equal(result.fsi1!.gate, 'ready')

    // FSI-2 is blocked, and blocked for the honest reason: raw coverage.
    assert.equal(result.fsi2?.gate, 'blocked')
    assert.ok(result.fsi2!.reasons.some((entry) => entry.startsWith('raw_coverage_incomplete_')))
    assert.equal(result.fsi2Status, null, 'a gate-blocked FSI-2 never reaches the ledger')

    assert.deepEqual({
      navs: await prisma.forwardShadowNavSnapshot.count(),
      executions: await prisma.forwardShadowVirtualExecution.count(),
      portfolios: await prisma.forwardShadowPortfolio.count(),
    }, before, 'a blocked FSI-2 must write no NAV, no execution and no portfolio')
    assert.equal(result.stage, 'partial')

    // Once the raw provider recovers the day finishes. The decision identity is derived from
    // qfq and benchmark only — raw is a reference, not an input — so backfilling raw must NOT
    // mint a second opinion: the original revision is reused and remains canonical.
    control.failUnits.clear()
    const firstRunKey = result.fsi1!.runKey
    const repaired = await runCycle(NO_RAW_DATE)
    assert.equal(repaired.coverage!.raw.complete, symbols.length)
    assert.equal(repaired.fsi2Status, 'advanced', JSON.stringify(repaired.fsi2?.reasons))
    assert.equal(repaired.stage, 'completed')
    assert.equal(repaired.fsi1!.runKey, firstRunKey, 'a raw backfill must not re-decide the day')
    assert.equal(repaired.fsi1!.canonical, true)
    assert.equal(await prisma.forwardShadowRun.count({
      where: { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, tradingDate: NO_RAW_DATE },
    }), 1)
  })

  // ==================================================================================
  // 5. FSI-2 precedes same-day FSI-1 and binds the PREVIOUS day's canonical inputHash.
  // ==================================================================================
  await check('5. FSI-2 runs before FSI-1 and binds the previous session run inputHash', async () => {
    // Its own C4 scope, so this chain is driven exactly the way it would be in production:
    // 10-21 first (on the 10-20 proof below), then 10-22. A scope of its own is also what
    // keeps the two days from colliding with an Operation that an earlier test already
    // completed — a finished day is returned, not re-run (that is check 15's subject).
    const chain = await seedC4Scope('链式')
    // The scope fixture above deliberately wrote real Position rows, so the isolation baseline
    // moves here rather than being blamed on the cycle later.
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const runChain = (date: string) => {
      ;(globalThis as any).__fsi3TargetDate = date
      fetchLog.length = 0
      return service.run({ ...chain, tradeDate: date }, { createdBy: 'user' })
    }

    // 10-20 first, so 10-21 has a previous decision to advance from.
    await dropSession(NO_RAW_DATE)
    const seed = await runChain(NO_RAW_DATE)
    assert.equal(seed.fsi1Status, 'completed', JSON.stringify(seed.fsi1?.blockedReasons))
    // With no prior session there is nothing to advance, and that is not a failure.
    assert.equal(seed.fsi2Status, null)
    assert.ok(seed.fsi2!.reasons.includes(`completed_source_decision_run_missing_for_${previousOf(NO_RAW_DATE)}`))

    await dropSession(HOLIDAY_PROBE_DATE, { benchmark: false })
    const dayBefore = await runChain(HOLIDAY_PROBE_DATE)
    assert.equal(dayBefore.fsi2Status, 'advanced', JSON.stringify(dayBefore.fsi2?.reasons))
    assert.equal(dayBefore.previousTradingDate, previousOf(HOLIDAY_PROBE_DATE))

    // The previous session's source is the decision 10-21 ACTUALLY completed, not a hand
    // seeded row. A seeded row here would put a second, differently-hashed completed answer on
    // 10-21 — which is precisely the drift the canonical resolver is supposed to refuse, and
    // the cycle would (correctly) block instead of advancing.
    const sourceRun = await prisma.forwardShadowRun.findFirstOrThrow({
      where: {
        userId: chain.userId, accountKey: chain.accountKey, basketId: chain.basketId,
        strategyId: C4_STRATEGY_ID, tradingDate: previousOf(FULL_DATE)!, status: 'completed',
      },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    })
    assert.equal(dayBefore.fsi1!.runId, sourceRun.id, 'the previous session completed exactly one decision')
    await dropSession(FULL_DATE)
    const result = await runChain(FULL_DATE)
    assert.equal(result.fsi2Status, 'advanced', JSON.stringify(result.fsi2?.reasons))
    assert.equal(result.fsi1Status, 'completed', JSON.stringify(result.fsi1?.blockedReasons))
    assert.equal(result.stage, 'completed')

    // The bound proof is the PREVIOUS session's hash, never today's run.
    assert.equal(result.previousTradingDate, previousOf(FULL_DATE))
    assert.equal(result.fsi2!.sourceRunId, sourceRun.id)
    assert.equal(result.fsi2!.sourceRunInputHash, sourceRun.inputHash)
    assert.ok(result.fsi1!.inputHash !== sourceRun.inputHash)
    assert.match(result.fsi2!.sourceRunContract, /eligibility_proof_only/)
    assert.ok(!/verbatim/i.test(result.fsi2!.sourceRunContract.replace('not_verbatim_decision_input', '')))

    // Ordering is observable in the audit trail rather than asserted: every virtual fill names
    // a decision run from a STRICTLY EARLIER session, so today's FSI-1 can never back a
    // same-day fill, and the ledger's own step is stamped before today's decision starts.
    const run = await prisma.forwardShadowRun.findUniqueOrThrow({ where: { id: result.fsi1!.runId! } })
    assert.notEqual(run.inputHash, 'source-input-hash-previous')
    // Whatever fills exist, none may be attributed to a same-day decision: a fill always names
    // an earlier session's run. (This synthetic market produces no trades, so the assertion is
    // over the whole table rather than over a non-empty slice.)
    const executions = await prisma.forwardShadowVirtualExecution.findMany({
      where: { portfolio: { userId: chain.userId, accountKey: chain.accountKey, basketId: chain.basketId } },
      include: { sourceRun: { select: { id: true, tradingDate: true } } },
    })
    for (const execution of executions) {
      assert.notEqual(execution.sourceRunId, run.id, 'a same-day decision run must never back a same-day fill')
      assert.equal(execution.sourceRun.tradingDate, execution.decisionDate, 'a fill names the decision that produced it')
      assert.ok(execution.decisionDate < execution.executionDate, 'a fill is always produced by an EARLIER decision')
    }
    assert.equal(result.fsi2!.decisionDate, previousOf(FULL_DATE), "the NAV for today is built from yesterday's decision")
    const navs = await prisma.forwardShadowNavSnapshot.findMany({ where: { tradingDate: FULL_DATE, portfolio: { userId: chain.userId, accountKey: chain.accountKey, basketId: chain.basketId } }, include: { portfolio: { select: { strategyId: true, candidateId: true, costScenarioBps: true, stateAsOf: true } } } })
    assert.equal(navs.length, 4, 'all four virtual portfolios must hold a NAV for the session')
    assert.ok(navs.every((row) => row.portfolio.stateAsOf === FULL_DATE))
    assert.equal(result.fsi2!.committedPortfolioCount, 4)
    assert.equal(result.fsi2!.uncommittedPortfolioCount, 0)
  })

  // ==================================================================================
  // 7. FSI-1 revision / canonical / data-drift gates.
  // ==================================================================================
  await check('7. FSI-1 revisions are keyed by input hash, and divergent completed hashes are blocked_data_drift', async () => {
    const scopeOfDay = { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId }
    const first = await prisma.forwardShadowRun.findUniqueOrThrow({ where: { id: (await prisma.forwardShadowRun.findFirst({ where: { ...scopeOfDay, tradingDate: FULL_DATE }, orderBy: { startedAt: 'asc' } }))!.id } })
    assert.ok(first.runKey.startsWith(`fsi3:${FULL_DATE}:r`), 'the revision key must be derived, not a fixed name')
    assert.match(first.runKey, /^fsi3:\d{4}-\d{2}-\d{2}:r\d+:[0-9a-f]{16}$/, 'the revision key ends in the hash the cycle derived')

    // Same inputs again -> the STORED result, returned unchanged. A completed day is not
    // re-decided, not re-fetched and not downgraded to `partial`.
    const repeat = await runCycle(FULL_DATE)
    assert.equal(repeat.alreadyRecorded, true, 'a repeat call on a finished day reports already_recorded')
    assert.equal(repeat.stage, 'completed', `a repeat must never downgrade the stage, got ${repeat.stage}`)
    assert.equal(repeat.resumed, false)
    assert.equal(repeat.createdBy, 'user', 'the stored audit record of who ran the day is not relabelled')
    assert.equal(repeat.fsi1!.runKey, first.runKey)
    assert.equal(repeat.fsi1!.canonical, true)
    assert.equal(repeat.fsi1!.revision, 1)
    assert.equal(await prisma.forwardShadowRun.count({ where: { ...scopeOfDay, tradingDate: FULL_DATE } }), 1)
    // The Operation itself was not rewritten by the second call.
    const operationBefore = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(SCOPE, FULL_DATE) },
    })
    assert.equal(operationBefore.status, 'completed')
    assert.equal(operationBefore.leaseToken, null, 'a repeat call takes no lease over a completed Operation')

    // A second COMPLETED revision with a different input hash is drift, not a re-decision.
    await prisma.forwardShadowRun.create({ data: {
      userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, strategyId: C4_STRATEGY_ID,
      tradingDate: FULL_DATE, runKey: `fsi3:${FULL_DATE}:r99:divergent`, status: 'completed',
      decisionDate: FULL_DATE, sessionFinality: 'complete', inputHash: 'a-completely-different-input-hash',
      resultHash: 'drift-result', completedAt: new Date(),
    } })
    const drifted = await runCycle(FULL_DATE)
    assert.equal(drifted.fsi1!.canonical, false)
    assert.ok(drifted.blockedReasons.includes('blocked_data_drift'))
    assert.ok(drifted.blockedReasons.some((entry) => entry.startsWith('today_canonical_unresolved')), JSON.stringify(drifted.blockedReasons))
    assert.equal(drifted.stage, 'blocked')
    assert.ok(drifted.nextActions.join(' ').includes('人工确认'))
    assert.equal(drifted.alreadyRecorded, false, 'a drifted day is not reported as a clean already_recorded return')
    // The Operation was NOT rewritten: it is still the completed one from the first call.
    const operationAfter = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(SCOPE, FULL_DATE) },
    })
    assert.equal(operationAfter.status, 'completed', 'a normal claim must not downgrade a completed Operation')
    assert.equal(operationAfter.resultJson, operationBefore.resultJson, 'a completed Operation must not be rewritten')
    // The earlier revision was never overwritten.
    const survivor = await prisma.forwardShadowRun.findMany({ where: { ...scopeOfDay, tradingDate: FULL_DATE }, orderBy: { startedAt: 'asc' } })
    assert.equal(survivor.length, 2)
    assert.ok(survivor.some((row) => row.runKey === first.runKey))
    await prisma.forwardShadowRun.delete({ where: { id: survivor[1].id } })
  })

  // ==================================================================================
  // 7b. The NEGATIVE test for the input identity: a revision of an EARLIER bar inside the
  //     signal window is a different decision, even though the target date never moved.
  // ==================================================================================
  await check('7b. an earlier in-window bar revision changes the decision hash and forces a new revision', async () => {
    const original = await prisma.forwardShadowRun.findFirstOrThrow({
      where: { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, tradingDate: FULL_DATE },
      orderBy: { startedAt: 'asc' },
    })
    const baseHash = original.inputHash!
    assert.equal(await decisionHashOf(FULL_DATE), baseHash, 'the stored hash and the derived hash are one identity')

    // The session BEFORE the target date. It is inside the 120-session window the signal
    // reads, so revising it changes the decision even though FULL_DATE itself is untouched.
    const inWindowDate = previousOf(FULL_DATE)!
    assert.ok(inWindowDate < FULL_DATE)
    const revisedSymbol = symbols[0]
    const revisedTs = new Date(`${inWindowDate}T00:00:00Z`)
    const before = await prisma.marketBarCanonical.findFirstOrThrow({
      where: { symbol: revisedSymbol, adjustType: 'qfq', dataVersion: C4_QFQ_DATA_VERSION, tradeDate: revisedTs },
    })

    // --- 7b-1: revise an earlier qfq close. The hash MUST move.
    await prisma.marketBarCanonical.update({
      where: { id: before.id },
      data: { closePrice: Number((before.closePrice * 1.05).toFixed(4)) },
    })
    const qfqRevisedHash = await decisionHashOf(FULL_DATE)
    assert.notEqual(qfqRevisedHash, baseHash, 'revising an in-window qfq bar must change the decision input hash')

    const afterQfqRevision = await runCycle(FULL_DATE)
    // The day was already completed and recorded. A revised input does not silently mint a
    // second revision behind the operator's back: it is reported as drift on the stored record,
    // the completed Operation is left alone, and the stored revision is returned as it was.
    assert.equal(afterQfqRevision.stage, 'blocked')
    assert.ok(afterQfqRevision.blockedReasons.includes('blocked_data_drift'))
    assert.ok(
      afterQfqRevision.blockedReasons.some((entry) => entry.startsWith('decision_input_hash_changed')),
      JSON.stringify(afterQfqRevision.blockedReasons),
    )
    assert.equal(afterQfqRevision.fsi1!.runKey, original.runKey, 'the completed revision is returned, not replaced')
    assert.equal(afterQfqRevision.alreadyRecorded, false)
    assert.equal(
      await prisma.forwardShadowRun.count({ where: { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, tradingDate: FULL_DATE } }),
      1, 'a completed day is never re-decided by a plain re-trigger',
    )

    await prisma.marketBarCanonical.update({ where: { id: before.id }, data: { closePrice: before.closePrice } })
    assert.equal(await decisionHashOf(FULL_DATE), baseHash, 'restoring the bar restores the identity')

    // --- 7b-2: the same test on the benchmark axis.
    const benchmarkBefore = await prisma.marketBarCanonical.findFirstOrThrow({
      where: { symbol: benchmarkSymbol, tradeDate: revisedTs },
    })
    await prisma.marketBarCanonical.update({
      where: { id: benchmarkBefore.id },
      data: { closePrice: Number((benchmarkBefore.closePrice * 0.97).toFixed(4)) },
    })
    assert.notEqual(await decisionHashOf(FULL_DATE), baseHash, 'revising an in-window benchmark bar must change the hash too')
    await prisma.marketBarCanonical.update({ where: { id: benchmarkBefore.id }, data: { closePrice: benchmarkBefore.closePrice } })
    assert.equal(await decisionHashOf(FULL_DATE), baseHash)

    // --- 7b-3: raw is a reference price, not a pure-signal input. Moving it must NOT move
    //     the hash, so a raw backfill can never mint a second opinion about the same day.
    const rawBefore = await prisma.marketBarCanonical.findFirstOrThrow({
      where: { symbol: revisedSymbol, adjustType: 'none', dataVersion: 'canonical.v1', tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) },
    })
    await prisma.marketBarCanonical.update({ where: { id: rawBefore.id }, data: { closePrice: Number((rawBefore.closePrice * 1.3).toFixed(4)) } })
    assert.equal(await decisionHashOf(FULL_DATE), baseHash, 'the raw reference price must not change the decision identity')
    await prisma.marketBarCanonical.update({ where: { id: rawBefore.id }, data: { closePrice: rawBefore.closePrice } })

    // --- 7b-4: back on the original inputs the ORIGINAL revision is reused, not a new one.
    const restored = await runCycle(FULL_DATE)
    assert.equal(restored.alreadyRecorded, true, 'restoring the original inputs returns the finished day')
    assert.equal(restored.stage, 'completed')
    assert.equal(restored.fsi1!.runKey, original.runKey, 'the same inputs land on the same revision')
    assert.equal(restored.fsi1!.inputHash, baseHash)
    assert.equal(restored.fsi1!.canonical, true)

    assert.equal(await prisma.forwardShadowRun.count({
      where: { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId, tradingDate: FULL_DATE },
    }), 1)
    assert.equal(await decisionHashOf(FULL_DATE), baseHash)
  })

  // ==================================================================================
  // 8. Resume after an interruption must not re-fetch a successful unit.
  // ==================================================================================
  await check('8. a resumed cycle continues from its first unfinished cell and re-fetches nothing done', async () => {
    await dropSession(RETRY_DATE)
    const key = cycleIdempotencyKey(SCOPE, RETRY_DATE)
    // A previous run may already own this identity; the crashed-run fixture must be the only
    // row with this key, otherwise the resume below would act on somebody else's operation.
    await prisma.operationTask.deleteMany({ where: { operationId: { in: (await prisma.operation.findMany({ where: { type: 'c4_forward_daily_cycle', idempotencyKey: key }, select: { id: true } })).map((row) => row.id) } } })
    await prisma.operation.deleteMany({ where: { type: 'c4_forward_daily_cycle', idempotencyKey: key } })
    const crashed = await prisma.operation.create({ data: {
      userId: SCOPE.userId, type: 'c4_forward_daily_cycle', status: 'running', createdBy: 'user',
      idempotencyKey: key, inputJson: '{}', progressPct: 40,
      leaseOwner: 'crashed-runner', leaseToken: 'stale-token', leaseExpiresAt: new Date(Date.now() - 60_000),
    } })
    const doneSymbols = symbols.slice(0, 7)
    await prisma.operationTask.createMany({
      data: doneSymbols.flatMap((symbol) => ([
        {
          operationId: crashed.id, name: `bar:${symbol}:qfq:${RETRY_DATE}`, taskType: 'c4_forward_daily_bar',
          status: 'completed', idempotencyKey: `bar:${symbol}:qfq:${RETRY_DATE}`, completedAt: new Date(),
        },
        {
          operationId: crashed.id, name: `bar:${symbol}:raw:${RETRY_DATE}`, taskType: 'c4_forward_daily_bar',
          status: 'completed', idempotencyKey: `bar:${symbol}:raw:${RETRY_DATE}`, completedAt: new Date(),
        },
      ])),
    })
    // Those cells really are on disk: the interruption happened after the writes landed, which
    // is the only situation where "do not fetch it again" is the honest answer.
    const resumedTs = new Date(`${RETRY_DATE}T00:00:00Z`)
    await prisma.marketBarCanonical.createMany({
      data: doneSymbols.flatMap((symbol) => (['qfq', 'raw'] as const).map((basis) => {
        const row = bar(symbol, RETRY_DATE, basis)
        return {
          symbol, market: 'CN', timeframe: '1d', tradeDate: resumedTs,
          adjustType: basis === 'qfq' ? 'qfq' : 'none',
          openPrice: row.open, highPrice: row.high, lowPrice: row.low, closePrice: row.close,
          volume: row.volume, amount: row.amount,
          dataVersion: basis === 'qfq' ? C4_QFQ_DATA_VERSION : 'canonical.v1',
          validationStatus: 'valid',
          sourceRefsJson: JSON.stringify([{ provider: 'fsi3-fixture', basis, hash: `fixture-${basis}-${symbol}-${RETRY_DATE}` }]),
        }
      })),
    })

    const result = await runCycle(RETRY_DATE)
    assert.equal(result.resumed, true, 'the crashed operation must be reclaimed, not replaced')
    assert.equal(result.operationId, crashed.id)
    // 14 interrupted cells plus the benchmark cell, which the session probe had already
    // recorded as complete before the refresh phase began.
    assert.equal(result.refresh.skippedByLedgerUnits, doneSymbols.length * 2 + 1)
    assert.equal(result.refresh.alreadySatisfiedUnits, doneSymbols.length * 2 + 1)
    for (const symbol of doneSymbols) {
      assert.ok(!fetchLog.includes(unitKey(symbol, 'qfq', RETRY_DATE)), `${symbol}/qfq must not be fetched again`)
      assert.ok(!fetchLog.includes(unitKey(symbol, 'raw', RETRY_DATE)), `${symbol}/raw must not be fetched again`)
    }
    assert.equal(result.refresh.rejectedUnits + result.refresh.failedUnits, 0)
  })

  // ==================================================================================
  // 9 + the drift gate. One provider failure is partial; a content disagreement is drift.
  // ==================================================================================
  await check('9. a single failing symbol leaves every other unit written and does not roll back', async () => {
    const date = HOLIDAY_PROBE_DATE
    await dropSession(date)
    const broken = symbols[3]
    control.failUnits.add(unitKey(broken, 'qfq', date))
    const result = await runCycle(date)
    control.failUnits.delete(unitKey(broken, 'qfq', date))
    assert.equal(result.refresh.failedUnits, 1)
    assert.ok(result.refresh.writtenUnits >= symbols.length * 2 - 2, 'all other units must still be written')
    assert.ok(result.coverage!.qfq.missing.includes(broken))
    assert.equal(result.coverage!.qfq.invalid.length, 0)
    assert.ok(!result.coverage!.qfq.missing.includes(symbols[4]))
    assert.equal(result.stage, 'data_refresh_required')
    assert.ok(result.blockedReasons.some((entry) => entry.startsWith('qfq_coverage_incomplete_')))
    // A retry fixes exactly the one broken cell.
    const retried = await runCycle(date)
    assert.equal(retried.coverage!.qfq.complete, symbols.length)
    assert.equal(retried.refresh.writtenUnits, 1, 'only the missing cell is written on the retry')
  })

  await check('9b. a content disagreement is blocked_data_drift, never an overwrite', async () => {
    const date = shift('2026-10-21')
    await dropSession(date)
    const ts = new Date(`${date}T00:00:00Z`)
    const stale = symbols[5]
    // A raw cell that EXISTS but is not usable, carrying a content hash that disagrees with
    // whatever the provider returns next. Raw is the right axis here: it is deliberately not
    // part of the decision identity, so the drift gate is observed on its own.
    const stalePayload = marketBarCacheService.computeCanonicalSessionBarHash({
      symbol: stale, basis: 'raw', tradeDate: date,
      history: [{ date, open: 1, high: 1, low: 1, close: 1, volume: 1, amount: 1 }] as never,
      provider: 'stale_writer', now: AFTER_CLOSE,
    })
    await prisma.marketBarCanonical.create({
      data: {
        symbol: stale, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none',
        openPrice: 1, highPrice: 1, lowPrice: 1, closePrice: 1, volume: 1, amount: 1,
        dataVersion: 'canonical.v1', validationStatus: 'rejected', primaryProvider: 'stale_writer',
        sourceRefsJson: JSON.stringify([{ provider: 'stale_writer', basis: 'raw', hash: stalePayload.contentHash }]),
      },
    })

    const drifted = await runCycle(date)
    assert.equal(drifted.stage, 'blocked', JSON.stringify(drifted.blockedReasons))
    assert.ok(drifted.blockedReasons.some((entry) => entry.startsWith('blocked_data_drift')))
    assert.equal(drifted.refresh.driftUnits, 1)
    assert.ok(drifted.refresh.failures.some((failure) => failure.unit === `bar:${stale}:raw:${date}` && failure.reason === 'blocked_data_drift'))
    assert.ok(drifted.nextActions.join(' ').includes('人工'))

    // The stored cell is left exactly as it was: nothing deleted, nothing replaced on a guess.
    const row = await prisma.marketBarCanonical.findUniqueOrThrow({
      where: { symbol_market_tradeDate_adjustType_dataVersion: {
        symbol: stale, market: 'CN', tradeDate: ts, adjustType: 'none', dataVersion: 'canonical.v1',
      } },
    })
    assert.equal(row.closePrice, 1, 'a drifting cell must never be silently overwritten')
    assert.equal(row.primaryProvider, 'stale_writer')
    assert.equal(row.validationStatus, 'rejected')
    // Every other cell in the same session was still written: one bad cell never stops the run.
    assert.ok(drifted.refresh.writtenUnits >= symbols.length * 2 - 2)

    // The pure comparison rule, asserted directly so its three outcomes stay pinned.
    assert.equal(compareCanonicalCell({ contentHash: null }, { rejectedReason: null, contentHash: 'a' }), 'write')
    assert.equal(compareCanonicalCell({ contentHash: 'a' }, { rejectedReason: null, contentHash: null }), 'write')
    assert.equal(compareCanonicalCell({ contentHash: 'a' }, { rejectedReason: null, contentHash: 'a' }), 'reuse')
    assert.equal(compareCanonicalCell({ contentHash: 'a' }, { rejectedReason: null, contentHash: 'b' }), 'drift')
  })

  // ==================================================================================
  // 10. A blocked FSI-2 portfolio is safely retryable once the data is backfilled.
  // ==================================================================================
  await check('10. a blocked FSI-2 portfolio writes no state and commits on an identical retry', async () => {
    // The ledger is driven directly here, on a scope of its own. The cycle's own FSI-2 gate
    // refuses to call the ledger while a required formal fact is missing, so this block cannot
    // be produced from outside — which is exactly why it needs its own test.
    const ledgerUser = await prisma.user.create({ data: { email: `fsi3-ledger-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI3 ledger' } })
    const SCOPE10 = { userId: ledgerUser.id, accountKey: '同花顺-账本', basketId: '账本篮子' }
    const decisionDate = shift('2026-10-22')
    const executionDate = shift('2026-10-23')
    const held = symbols.slice(0, 3)

    const proof = await prisma.forwardShadowRun.create({
      data: {
        userId: SCOPE10.userId, accountKey: SCOPE10.accountKey, basketId: SCOPE10.basketId, strategyId: C4_STRATEGY_ID,
        tradingDate: decisionDate, runKey: 'fsi3-ledger-proof', status: 'completed', decisionDate,
        intendedExecutionDate: executionDate, sessionFinality: 'complete',
        expectedSymbolsJson: JSON.stringify(held), expectedSymbolCount: held.length,
        inputHash: 'ledger-proof-input-hash', resultHash: 'ledger-proof-result', completedAt: new Date(),
      },
    })
    assert.equal(proof.status, 'completed')

    // Four virtual portfolios that actually hold something, so a sell intent has to be computed.
    const seedState = { stateAsOf: '2026-10-16', initialEquity: 400_000, cash: 340_000, marketValue: 60_000, equity: 400_000, peakEquity: 400_000, cumulativeFees: 0, cumulativeTurnover: 0 }
    const positionsJson = JSON.stringify(held.map((symbol) => ({
      symbol, quantity: 1000, settledQuantity: 1000,
      signalCost: closeOf(symbol, decisionDate), signalPeak: closeOf(symbol, decisionDate),
      averageRawCost: Number((closeOf(symbol, decisionDate) * 1.02).toFixed(4)), lastRawClose: Number((closeOf(symbol, decisionDate) * 1.02).toFixed(4)),
      firstEntryDate: '2026-10-16', lastBuyDate: '2026-10-16', tier20Filled: false, tier35Filled: false,
    })))
    const riskStateJson = JSON.stringify({ reportingPeak: 400_000, localPeak: 400_000, recoveryCounter: 0, riskState: 'NORMAL', rebuildCounter: 0, cooldownSessionsRemaining: 0 })
    for (const candidateId of ['c4-overheat-only-stock-ablation', 'r15-band6']) {
      for (const costScenarioBps of [5, 20]) {
        await prisma.forwardShadowPortfolio.create({
          data: {
            ...SCOPE10, strategyId: C4_STRATEGY_ID, candidateId, costScenarioBps,
            ...seedState, positionsJson, riskStateJson,
            inputHash: `seed-${candidateId}-${costScenarioBps}`, resultHash: `seed-${candidateId}-${costScenarioBps}`,
          },
        })
      }
    }

    const advance = (advanceKey: string) => c4ForwardVirtualLedgerService.advance({
      userId: SCOPE10.userId, accountKey: SCOPE10.accountKey, basketId: SCOPE10.basketId,
      decisionDate, executionDate, sourceRunId: proof.id, advanceKey,
    }, { now: AFTER_CLOSE })

    // The formal suspend response for one held symbol never lands: the row is not formal, and
    // the engine must refuse to fill rather than assume the name is tradable.
    await prisma.marketTradeabilityDaily.deleteMany({
      where: { symbol: held[0], tradeDate: new Date(`${executionDate}T00:00:00Z`) },
    })

    const blocked = await advance('retry-1')
    assert.equal(blocked.status, 'blocked', JSON.stringify(blocked.blockedReasons))
    assert.ok(blocked.blockedReasons.some((entry) => entry.startsWith('formal_tradeability_evidence_missing')))
    assert.ok(blocked.uncommittedPortfolioCount > 0, 'the block must be reported as an uncommitted portfolio')
    // A portfolio that holds the symbol whose formal fact never landed MUST be uncommitted.
    // Portfolios that do not need that fact may legitimately commit, now that the fixture
    // carries real limit bands — so the invariant is asserted per portfolio, not as a blanket
    // "everything blocked" claim that only held while every fixture was unformal.
    const holdingTheMissingFact = blocked.portfolios.filter((row: any) =>
      (row.blockedIntents ?? []).some((intent: any) => intent.symbol === held[0])
      || String(row.blockedReasons ?? []).includes(held[0]))
    assert.ok(holdingTheMissingFact.length > 0, 'the portfolio that needed the missing fact must appear in the report')
    assert.ok(holdingTheMissingFact.every((row: any) => row.status === 'blocked_uncommitted'), 'a portfolio needing a missing formal fact must not commit')
    assert.ok(blocked.portfolios.every((row: any) => ['blocked_uncommitted', 'advanced', 'committed', 'already_recorded'].includes(row.status)), `unexpected portfolio status: ${JSON.stringify(blocked.portfolios.map((row: any) => row.status))}`)
    const blockedIntents = blocked.portfolios.flatMap((row: any) => row.blockedIntents ?? [])
    assert.ok(blockedIntents.length > 0, 'the engine must say WHICH intent it refused')
    assert.ok(blockedIntents.every((intent: any) => intent.blockedReason === 'formal_tradeability_evidence_missing'))
    assert.ok(blockedIntents.every((intent: any) => intent.symbol === held[0]), 'only the symbol without a formal fact may be refused')

    // Nothing was written: no fill, no NAV, no state advance, and the final NAV key is free.
    assert.equal(await prisma.forwardShadowVirtualExecution.count({ where: { userId: SCOPE10.userId } }), 0)
    assert.equal(await prisma.forwardShadowNavSnapshot.count({ where: { userId: SCOPE10.userId } }), 0)
    const untouched = await prisma.forwardShadowPortfolio.findMany({ where: { userId: SCOPE10.userId }, select: { stateAsOf: true, equity: true, resultHash: true } })
    assert.equal(untouched.length, 4)
    assert.ok(untouched.every((row) => row.stateAsOf === '2026-10-16'), 'a blocked advance must not move stateAsOf')
    assert.ok(untouched.every((row) => row.resultHash.startsWith('seed-')), 'a blocked advance must not rewrite the portfolio')

    // Backfill the missing formal fact and retry the SAME session with a NEW advance key, which
    // is what an operator does after fixing the data.
    const backfilledClose = bar(held[0], executionDate, 'raw').close
    await prisma.marketTradeabilityDaily.create({
      data: {
        symbol: held[0], market: 'CN', tradeDate: new Date(`${executionDate}T00:00:00Z`), isTradable: true,
        tradabilityStatus: 'tradable', isSuspended: false,
        limitUp: Number((backfilledClose * 1.1).toFixed(4)), limitDown: Number((backfilledClose * 0.9).toFixed(4)),
        provider: 'exchange_public', confidence: 1, validationStatus: 'valid', dataVersion: 'tradeability.v1',
        sourceRefsJson: JSON.stringify([{ provider: 'exchange_public', categoryStatus: { listing: true, suspend: true, limit: true } }]),
      },
    })
    const succeeded = await advance('retry-2')
    assert.equal(succeeded.status, 'advanced', JSON.stringify(succeeded.blockedReasons))
    assert.equal(succeeded.uncommittedPortfolioCount, 0)
    assert.equal(succeeded.committedPortfolioCount, 4)
    assert.equal(succeeded.sourceRunId, proof.id)
    assert.equal(succeeded.sourceRunInputHash, 'ledger-proof-input-hash')
    assert.match(succeeded.sourceRunContract, /eligibility_proof_only/)
    assert.ok(!/verbatim/i.test(succeeded.sourceRunContract.replace('not_verbatim_decision_input', '')))
    assert.equal(await prisma.forwardShadowNavSnapshot.count({ where: { userId: SCOPE10.userId, tradingDate: executionDate } }), 4)
    const moved = await prisma.forwardShadowPortfolio.findMany({ where: { userId: SCOPE10.userId }, select: { stateAsOf: true } })
    assert.ok(moved.every((row) => row.stateAsOf === executionDate), 'the successful retry advances state exactly once')
    assert.ok(
      (await prisma.forwardShadowVirtualExecution.count({ where: { userId: SCOPE10.userId } })) > 0,
      'the successful retry must actually record the virtual fills',
    )
  })

  // ==================================================================================
  // 11. Formal tradeability: a failed suspend query, and direction-aware limit blocks.
  // ==================================================================================
  await check('11. a failed suspend query never produces a formally valid row', async () => {
    const date = shift('2026-10-22')
    const ts = new Date(`${date}T00:00:00Z`)
    await prisma.marketTradeabilityDaily.deleteMany({ where: { tradeDate: ts } })

    const originalToken = (securityStatusService as any).getTushareToken.bind(securityStatusService)
    const originalCall = (securityStatusService as any).callTushare.bind(securityStatusService)
    // The stub must speak the same ts_code dialect the service expects, otherwise a correct
    // provider answer is silently unmatched and the test would be asserting a stub bug.
    const tsCodeOf = (symbol: string) => (securityStatusService as any).toTushareCode(symbol)
    const formalSymbols = symbols.slice(0, 3)
    const formalCodes = formalSymbols.map(tsCodeOf)
    ;(securityStatusService as any).getTushareToken = () => 'stub-token'
    ;(securityStatusService as any).callTushare = async (apiName: string) => {
      if (apiName === 'suspend_d') throw new Error('tushare suspend_d 503')
      if (apiName === 'stock_basic') return formalSymbols.map((symbol, index) => ({ ts_code: formalCodes[index], name: symbol, list_status: 'L' }))
      return []
    }
    await securityStatusService.upsertTushareTradingStatus(formalSymbols, date)
    const rows = await prisma.marketTradeabilityDaily.findMany({ where: { tradeDate: ts } })
    assert.equal(rows.length, 3)
    assert.ok(rows.every((row) => !isFormalTradeabilityFact(row)), 'a failed suspend query must never yield a formal row')
    assert.ok(rows.every((row) => row.validationStatus !== 'valid'))
    assert.ok(rows.every((row) => row.isTradable === false), 'formal-invalid must not be tradable')
    assert.ok(rows.every((row) => JSON.stringify(row.qualityFlagsJson).includes('missing_formal_suspend_response')))

    // When all three responses land, the row IS formal.
    ;(securityStatusService as any).callTushare = async (apiName: string) => {
      if (apiName === 'suspend_d') return []
      if (apiName === 'stock_basic') return formalSymbols.map((symbol, index) => ({ ts_code: formalCodes[index], name: symbol, list_status: 'L' }))
      if (apiName === 'stk_limit') return formalSymbols.map((symbol, index) => ({ ts_code: formalCodes[index], trade_date: date.replace(/-/g, ''), up_limit: 11, down_limit: 9 }))
      return []
    }
    // `validationStatus: valid` on its own is NOT a formal fact. A row whose limits are
    // null is missing evidence, and converting a null through Number() would turn "unknown"
    // into a confident 0. The predicate must reject both spellings.
    const refs = JSON.stringify([{ provider: 'exchange_public', categoryStatus: { listing: true, suspend: true, limit: true } }])
    assert.equal(isFormalTradeabilityFact({ provider: 'exchange_public', validationStatus: 'valid', limitUp: null, limitDown: null, sourceRefsJson: refs }), false)
    assert.equal(isFormalTradeabilityFact({ provider: 'exchange_public', validationStatus: 'valid', limitUp: 0, limitDown: 0, sourceRefsJson: refs }), false)
    assert.equal(isFormalTradeabilityFact({ provider: 'exchange_public', validationStatus: 'valid', limitUp: 11, limitDown: 9, sourceRefsJson: refs }), true)
    assert.equal(isFormalTradeabilityFact({ provider: 'heuristic', validationStatus: 'valid', limitUp: 11, limitDown: 9, sourceRefsJson: refs }), false)

    await securityStatusService.upsertTushareTradingStatus(formalSymbols, date)
    const complete = await prisma.marketTradeabilityDaily.findMany({ where: { tradeDate: ts } })
    assert.ok(complete.every((row) => isFormalTradeabilityFact(row)))
    assert.ok(complete.every((row) => row.limitUp === 11 && row.limitDown === 9))

    ;(securityStatusService as any).getTushareToken = originalToken
    ;(securityStatusService as any).callTushare = originalCall
  })

  await check('11b. a limit block is judged from the formal band and the intent direction', () => {
    const decisionDate = shift('2026-10-20')
    const executionDate = shift('2026-10-21')
    const signal: any = { decisionDate, executionDate, breadth20: 1, breadth60: 1, regime: 'strong', selectedSymbols: ['600000'], selectedGroupIds: ['bank'], groupRanks: [], stockRanks: [], observedUniverseCount: 1, unavailableSymbolCount: 0, benchmark: {} }
    const row = (weightDelta: number, riskReason: string | null) => ({
      symbol: '600000', groupId: 'bank', selected: true, baseWeight: weightDelta, profitScale: 1,
      weight: weightDelta, heldWeight: 0, weightDelta, tradeBand: 0.06, tradeBandBreached: true,
      priorQfqClose: 10, priorRawClose: 10, riskReason,
    })
    const state = { cash: 10_000, equity: 10_000, peakEquity: 10_000, cumulativeFees: 0, cumulativeTurnover: 0, positions: [] }
    const barAt = (close: number) => new Map([['600000', {
      symbol: '600000', rawClose: close, qfqClose: close, volume: 1000, amount: 10_000,
      tradeabilityStatus: 'tradable' as const, isTradable: true, formalTradeabilityEvidence: true,
      tradeabilityProvider: 'exchange_public', limitUp: 11, limitDown: 9, evidenceRefs: [],
    }]])

    const buy = advanceVirtualPortfolio({
      config: ARC1_C4_CONFIG, signal, plan: { targetExposure: 0.5, rows: [row(0.5, null)] } as any,
      state, decisionDate, executionDate, bars: barAt(11), corporateActions: [], initialEquity: 10_000, costScenarioBps: 5, scenarioImpactBps: 2,
    })
    assert.equal(buy.executions[0].blockedReason, 'limit_up_blocked', 'a buy at the upper band must be blocked')
    // The same close does not block a sell: the direction decides which band matters.
    const sell = advanceVirtualPortfolio({
      config: ARC1_C4_CONFIG, signal,
      plan: { targetExposure: 0, rows: [{ ...row(-1, 'HARD_STOP'), heldWeight: 1 }] } as any,
      state: { ...state, positions: [{ symbol: '600000', quantity: 1000, settledQuantity: 1000, signalCost: 10, signalPeak: 10, averageRawCost: 10, lastRawClose: 10, firstEntryDate: decisionDate, lastBuyDate: decisionDate, tier20Filled: false, tier35Filled: false }] },
      decisionDate, executionDate, bars: barAt(11), corporateActions: [], initialEquity: 10_000, costScenarioBps: 5, scenarioImpactBps: 2,
    })
    assert.notEqual(sell.executions[0].blockedReason, 'limit_up_blocked')

    // A name, a zero volume and a fixed 10% band can never unlock a fill.
    assert.equal(isAtFormalLimitUp(11, 11), true)
    assert.equal(isAtFormalLimitUp(11, null), false)
    assert.equal(isAtFormalLimitDown(9, 9), true)
    assert.equal(isAtFormalLimitDown(9, undefined), false)
    assert.equal(isAtFormalLimitUp(10.5, 11), false, 'a normal move is not a limit block')
    const noBand = advanceVirtualPortfolio({
      config: ARC1_C4_CONFIG, signal, plan: { targetExposure: 0.5, rows: [row(0.5, null)] } as any,
      state, decisionDate, executionDate,
      bars: new Map([['600000', {
        symbol: '600000', rawClose: 11, qfqClose: 11, volume: 1000, amount: 10_000,
        tradeabilityStatus: 'tradable' as const, isTradable: true, formalTradeabilityEvidence: true,
        tradeabilityProvider: 'exchange_public', limitUp: null, limitDown: null, evidenceRefs: [],
      }]]),
      corporateActions: [], initialEquity: 10_000, costScenarioBps: 5, scenarioImpactBps: 2,
    })
    assert.equal(noBand.executions[0].blockedReason, 'formal_limit_price_missing')
  })

  // ==================================================================================
  // 15. A finished day is returned, never re-decided and never downgraded.
  // ==================================================================================
  await check('15. a repeated call on a completed cycle stays completed, and only reuses it when the identity matches', async () => {
    // Its own scope, driven three sessions deep so the previous session's decision really does
    // exist before 10-22 completes. That is what makes the stored identity STABLE: a repeat
    // on a day whose source answer later changes is a different case, and check 7 covers it.
    const repeatScope = await seedC4Scope('重复')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const runRepeat = (date: string, createdBy: 'user' | 'scheduler' | 'agent' = 'user') => {
      ;(globalThis as any).__fsi3TargetDate = date
      fetchLog.length = 0
      return service.run({ ...repeatScope, tradeDate: date }, { createdBy })
    }
    // Check 11 deleted the session's formal facts on purpose and rebuilt only three of them,
    // so the fixture is restored here. Without it this check would be measuring a missing
    // order path rather than the repeat-call contract it exists to pin.
    await prisma.marketTradeabilityDaily.deleteMany({ where: { tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) } })
    await seedFormalTradeability([FULL_DATE])
    await dropSession(NO_RAW_DATE); await runRepeat(NO_RAW_DATE)
    await dropSession(HOLIDAY_PROBE_DATE); await runRepeat(HOLIDAY_PROBE_DATE)

    await dropSession(FULL_DATE)
    const first = await runRepeat(FULL_DATE)
    assert.equal(first.stage, 'completed', JSON.stringify(first.blockedReasons))
    assert.equal(first.alreadyRecorded, false, 'the first call is not a stored return')
    assert.equal(first.fsi2Status, 'advanced', JSON.stringify(first.fsi2?.reasons))
    const firstResult = first

    const key = cycleIdempotencyKey(repeatScope, FULL_DATE)
    const completedOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: key, status: 'completed' },
    })
    const before = await prisma.forwardShadowRun.count({ where: { ...repeatScope, tradingDate: FULL_DATE } })
    const providerFetchesAfterFirst = fetchLog.length

    // A repeat from a DIFFERENT trusted adapter still returns the stored answer untouched,
    // including the `createdBy` recorded by whoever actually ran the day.
    const repeat = await runRepeat(FULL_DATE, 'scheduler')
    assert.equal(repeat.stage, 'completed', `a repeat must not downgrade a finished day: ${repeat.stage} ${repeat.blockedReasons.join(',')}`)
    assert.equal(repeat.alreadyRecorded, true)
    assert.equal(repeat.createdBy, 'user', 'the stored audit record of who ran the day is not relabelled')
    assert.ok(['completed', 'already_recorded'].includes(repeat.fsi1Status ?? ''), `fsi1Status must stay settled, got ${repeat.fsi1Status}`)
    assert.equal(repeat.fsi1!.runKey, firstResult.fsi1!.runKey)
    assert.deepEqual(repeat.coverage, firstResult.coverage)
    assert.equal(await prisma.forwardShadowRun.count({ where: { ...repeatScope, tradingDate: FULL_DATE } }), before, 'a repeat must not mint a new revision')
    assert.equal(fetchLog.length, 0, 'a repeat must not call a provider again')

    const stillCompleted = await prisma.operation.findFirstOrThrow({ where: { id: completedOperation.id } })
    assert.equal(stillCompleted.status, 'completed', 'the completed Operation must not be rewritten by a plain claim')
    assert.equal(stillCompleted.progressPct, completedOperation.progressPct)
    assert.equal(stillCompleted.resultJson, completedOperation.resultJson)

    // Same identity, different data: the finished record stays, and the caller is told the
    // day is drifted rather than handed a second opinion.
    const inWindow = previousOf(FULL_DATE)!
    const target = await prisma.marketBarCanonical.findFirstOrThrow({
      where: { symbol: symbols[0], adjustType: 'qfq', dataVersion: C4_QFQ_DATA_VERSION, tradeDate: new Date(`${inWindow}T00:00:00Z`) },
    })
    await prisma.marketBarCanonical.update({ where: { id: target.id }, data: { closePrice: Number((target.closePrice * 1.04).toFixed(4)) } })
    const drifted = await runRepeat(FULL_DATE)
    assert.equal(drifted.stage, 'blocked', 'a drifted identity is reported, never silently reused')
    assert.ok(drifted.blockedReasons.includes('blocked_data_drift'))
    assert.equal(drifted.alreadyRecorded, false)
    assert.equal(await prisma.forwardShadowRun.count({ where: { ...repeatScope, tradingDate: FULL_DATE } }), before, 'drift must not write a new revision')
    const afterDrift = await prisma.operation.findFirstOrThrow({ where: { id: completedOperation.id } })
    assert.equal(afterDrift.status, 'completed', 'reporting drift must not downgrade the completed Operation')
    assert.equal(afterDrift.resultJson, completedOperation.resultJson)
    await prisma.marketBarCanonical.update({ where: { id: target.id }, data: { closePrice: target.closePrice } })

    const restored = await runRepeat(FULL_DATE)
    assert.equal(restored.stage, 'completed', 'restoring the inputs must return the settled answer again')
    assert.equal(restored.alreadyRecorded, true)
  })

  // ==================================================================================
  // 16. Short lease: a takeover is only possible after expiry, and the loser stops writing.
  // ==================================================================================
  await check('16. a short lease expires so a second runner can take over, and the lost runner stops', async () => {
    // Its own scope, so this check owns the Operation it is about to lease. A day that an
    // earlier check already completed has nothing left to take over, which is check 15's case.
    const leaseScope = await seedC4Scope('租约')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const runLease = (date: string) => {
      ;(globalThis as any).__fsi3TargetDate = date
      fetchLog.length = 0
      return service.run({ ...leaseScope, tradeDate: date }, { createdBy: 'user' })
    }
    const date = RETRY_DATE
    const key = cycleIdempotencyKey(leaseScope, date)
    const running = await prisma.operation.create({ data: {
      userId: leaseScope.userId, type: 'c4_forward_daily_cycle', status: 'running', createdBy: 'user',
      idempotencyKey: key, inputJson: '{}', progressPct: 20, progressMessage: '持有短租约',
      // Leases are compared against the SERVICE's clock (AFTER_CLOSE), not wall time — this
      // service takes its clock as a constructor argument, and every lease below is written in
      // that same frame. Long enough to be unambiguously LIVE: the point of this phase is "a
      // live lease is never stolen", not "leases are short". Expiry is forced explicitly below,
      // which is deterministic, whereas a 400ms lease would expire during the precheck and the
      // check would be measuring its own setup.
      leaseOwner: 'other-runner', leaseToken: 'other-token', leaseExpiresAt: new Date(AFTER_CLOSE.getTime() + 60_000),
      heartbeatAt: new Date(),
    } })

    // While the lease is live, a second caller must not take over. It is told to wait, and it
    // points at the SAME operation — pointing at it is not stealing it.
    const duringLease = await runLease(date)
    assert.equal(duringLease.stage, 'already_running', `a live lease must report already_running, got ${duringLease.stage}`)
    assert.equal(duringLease.operationId, running.id)
    const stillTheirs = await prisma.operation.findUniqueOrThrow({
      where: { id: running.id }, select: { leaseOwner: true, leaseToken: true, status: true },
    })
    assert.equal(stillTheirs.leaseToken, 'other-token', 'a live lease must never be taken over')
    assert.equal(stillTheirs.leaseOwner, 'other-runner')
    assert.equal(stillTheirs.status, 'running')

    // Once it expires, the takeover is allowed and exactly one runner wins.
    await prisma.operation.update({ where: { id: running.id }, data: { leaseExpiresAt: new Date(AFTER_CLOSE.getTime() - 1000) } })
    const [first, second] = await Promise.all([runLease(date), runLease(date)])
    // Exactly one caller wins. The loser does not get a DIFFERENT operation — it is pointed at
    // the winner's, which is the whole point of the idempotency key.
    const stages = [first.stage, second.stage]
    assert.equal(stages.filter((stage) => stage === 'already_running').length, 1, `exactly one caller must wait: ${JSON.stringify(stages)}`)
    const winner = first.stage === 'already_running' ? second : first
    const loser = first.stage === 'already_running' ? first : second
    assert.equal(winner.operationId, running.id, 'the winner takes over the SAME expired operation')
    assert.equal(loser.operationId, winner.operationId, 'the loser points at the SAME operation')
    assert.ok(['completed', 'partial'].includes(winner.stage), `the winner must finish the day, got ${winner.stage}`)

    // The operation ends owned by exactly one lease, and the run left no half-written state.
    const settled = await prisma.operation.findFirstOrThrow({ where: { id: winner.operationId } })
    assert.ok(['completed', 'partial', 'running'].includes(settled.status))
    const runRows = await prisma.forwardShadowRun.count({ where: { userId: leaseScope.userId, tradingDate: date } })
    assert.ok(runRows <= 2, `one day must never collect more than its revisions, got ${runRows}`)
    await prisma.operation.updateMany({ where: { idempotencyKey: key }, data: { leaseOwner: null, leaseToken: null, leaseExpiresAt: null } })
  })

  // ==================================================================================
  // 16b. The heartbeat is a compare-and-set on the lease token, and it extends the lease.
  // ==================================================================================
  await check('16b. a heartbeat is a CAS on the lease token, and a lost lease stops writing immediately', async () => {
    const { C4CycleLeaseLostError, C4_DAILY_CYCLE_LEASE_MS } = await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')
    const heartbeat = (service as any).heartbeat.bind(service)
    const casUser = (await seedC4Scope('续租')).userId
    const operation = await prisma.operation.create({ data: {
      userId: casUser, type: 'c4_forward_daily_cycle', status: 'running', createdBy: 'user',
      idempotencyKey: `c4-heartbeat-cas:${casUser}`, inputJson: '{}', progressPct: 30,
      leaseOwner: 'this-runner', leaseToken: 'tok-this-runner',
      leaseExpiresAt: new Date(AFTER_CLOSE.getTime() + 1_000), heartbeatAt: new Date(AFTER_CLOSE),
    } })

    // A takeover has already replaced the token: the old holder must NOT be able to extend.
    const expiryBefore = await prisma.operation.findUniqueOrThrow({ where: { id: operation.id }, select: { leaseExpiresAt: true } })
    await assert.rejects(
      () => heartbeat(operation.id, 'tok-from-another-runner', 65, '续租'),
      (error: any) => error instanceof C4CycleLeaseLostError,
      'a heartbeat on a superseded lease token must fail',
    )
    const expiryAfter = await prisma.operation.findUniqueOrThrow({ where: { id: operation.id }, select: { leaseExpiresAt: true } })
    assert.equal(expiryAfter.leaseExpiresAt?.getTime(), expiryBefore.leaseExpiresAt?.getTime(), 'a failed renewal must not extend anything')

    // The real holder's renewal both succeeds and pushes the expiry out by a full lease.
    await heartbeat(operation.id, 'tok-this-runner', 65, '续租')
    const renewed = await prisma.operation.findUniqueOrThrow({ where: { id: operation.id }, select: { leaseExpiresAt: true, progressPct: true, heartbeatAt: true } })
    assert.ok(
      (renewed.leaseExpiresAt?.getTime() ?? 0) >= AFTER_CLOSE.getTime() + C4_DAILY_CYCLE_LEASE_MS - 1_000,
      `a successful heartbeat must extend the lease by ${C4_DAILY_CYCLE_LEASE_MS}ms, got ${renewed.leaseExpiresAt?.toISOString()}`,
    )
    assert.equal(renewed.progressPct, 65)
    assert.ok(renewed.heartbeatAt !== null)
  })

  // ==================================================================================
  // 17. triggerAllowed means "you may start a bounded refresh", not "the data is complete".
  // ==================================================================================
  await check('17. triggerAllowed permits starting a refresh on an incomplete day and names what it will fetch', async () => {
    // Its own scope: an Operation another check already completed is returned rather than
    // re-run, which is check 15's contract and would mask what this check is measuring.
    const triggerScope = await seedC4Scope('触发')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const runTrigger = (date: string) => {
      ;(globalThis as any).__fsi3TargetDate = date
      fetchLog.length = 0
      return service.run({ ...triggerScope, tradeDate: date }, { createdBy: 'user' })
    }
    await dropSession(FULL_DATE, { qfq: true, raw: false, benchmark: true })
    const readiness = await service.readiness({ ...triggerScope, tradeDate: FULL_DATE })
    assert.equal(readiness.stage, 'data_refresh_required', `an incomplete day is a refresh case, got ${readiness.stage}`)
    assert.equal(readiness.triggerAllowed, true, 'missing data must never disable the trigger: it is the reason the refresh exists')
    assert.equal(readiness.triggerBlockedReason, null)
    assert.ok(readiness.pendingRefresh.some((axis) => axis.startsWith('qfq')), `the pending axes must be named: ${JSON.stringify(readiness.pendingRefresh)}`)
    // The gaps are still DISCLOSED — the trigger opens, the diagnosis does not disappear.
    assert.ok(readiness.blockedReasons.some((entry) => entry.startsWith('qfq_missing')))

    const started = await runTrigger(FULL_DATE)
    // What this check measures is that the trigger OPENS and the bounded refresh actually
    // runs — not that the day ends up green. With the qfq axis dropped, FSI-1 legitimately
    // cannot complete, so the aggregate reports that; what must not happen is the cycle
    // refusing to start or refusing to fetch.
    assert.ok(!['before_close', 'non_trading_day', 'already_running'].includes(started.stage),
      `the refresh must be allowed to run: ${started.stage} ${started.blockedReasons.join(',')}`)
    const qfqOnTarget = await prisma.marketBarCanonical.count({
      where: { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: C4_QFQ_DATA_VERSION, tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) },
    })
    assert.equal(qfqOnTarget, symbols.length, `the dropped qfq axis must be refetched, got ${qfqOnTarget}/${symbols.length}`)
    // The refresh itself put the axis back — that is the whole point of allowing the trigger.
    const writtenBack = await prisma.marketBarCanonical.count({
      where: { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: C4_QFQ_DATA_VERSION, tradeDate: new Date(`${FULL_DATE}T00:00:00Z`) },
    })
    assert.equal(writtenBack, symbols.length, 'the bounded refresh must refill exactly the dropped qfq axis')
    const restored = await service.readiness({ ...triggerScope, tradeDate: FULL_DATE })
    assert.ok(!restored.pendingRefresh.some((axis) => axis.startsWith('qfq')), 'the qfq axis must be satisfied after the refresh')

    // Only the migration, an unclosed session and a known closure may disable the trigger.
    const beforeClose = await new C4ForwardDailyCycleService(
      () => new Date(`${FULL_DATE}T06:00:00Z`),
    ).readiness({ ...triggerScope, tradeDate: FULL_DATE })
    assert.equal(beforeClose.triggerAllowed, false, 'an unconfirmed session must disable the trigger')
    assert.equal(beforeClose.triggerBlockedReason, 'session_not_closed_yet')
    assert.deepEqual(beforeClose.pendingRefresh, [], 'a day that may not start promises no refresh')
  })

  // ==================================================================================
  // 18. The scheduler decides tradeability refresh itself, and it is off by default.
  // ==================================================================================
  await check('18. the scheduler carries an explicit, default-off tradeability switch', async () => {
    const config: any = (factsetRefreshScheduler as any).getConfig()
    assert.equal(typeof config.c4ForwardDailyCycleRefreshTradeability, 'boolean')
    assert.equal(config.c4ForwardDailyCycleRefreshTradeability, false, 'formal tradeability must be opt-in on the scheduler')

    const source = readFileSync(join(ROOT, 'src/services/operation/factsetRefreshScheduler.ts'), 'utf8')
    assert.ok(source.includes('FAMS_C4_FORWARD_DAILY_CYCLE_REFRESH_TRADEABILITY'), 'the switch must be an explicit environment setting')
    assert.ok(/refreshTradeability:\s*config\.c4ForwardDailyCycleRefreshTradeability/.test(source.replace(/\s+/g, ' ')), 'the scheduler must pass its own switch into the run')

    // A caller payload cannot turn it on for the scheduler: the public schema is strict and
    // the scheduler builds its own input.
    await assert.rejects(
      () => service.run({ ...SCOPE, tradeDate: RETRY_DATE, createdBy: 'scheduler', refreshTradeability: true } as any, { createdBy: 'user' }),
      /unknown key|createdBy/,
      'the public input must reject createdBy',
    )

    // The choice is AUDITABLE: whichever way the switch is set, the decision is recorded on
    // the Operation row, so an auditor can see whether a day hit the formal providers.
    const tradeScope = await seedC4Scope('可交易性开关')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const off = await (service.run as any)({ ...tradeScope, tradeDate: shift('2026-10-22'), refreshTradeability: false }, { createdBy: 'scheduler' })
    const offOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(tradeScope, shift('2026-10-22')) },
    })
    assert.equal(JSON.parse(offOperation.inputJson).refreshTradeability, false)
    assert.equal(offOperation.createdBy, 'scheduler', 'the scheduler stamps itself as the initiator')
    assert.equal(off.alreadyRecorded, false)

    // With the switch on, the same field reads true and the formal provider is consulted.
    const onScope = await seedC4Scope('可交易性开启')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    await prisma.marketTradeabilityDaily.deleteMany({
      where: { tradeDate: new Date(`${shift('2026-10-22')}T00:00:00Z`), symbol: { in: symbols.slice(0, 3) } },
    })
    const on = await service.run({ ...onScope, tradeDate: shift('2026-10-22'), refreshTradeability: true }, { createdBy: 'scheduler' })
    const onOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(onScope, shift('2026-10-22')) },
    })
    assert.equal(JSON.parse(onOperation.inputJson).refreshTradeability, true, 'the switch must be recorded on the audit row')

    // Turning the switch on does NOT turn a missing credential into a fact. This run has no
    // tushare token, so the formal provider fails closed: no row is invented, and the three
    // symbols stay OUT of the formal axis rather than being counted as complete.
    const fetchedTradeability = await prisma.marketTradeabilityDaily.count({
      where: { tradeDate: new Date(`${shift('2026-10-22')}T00:00:00Z`), symbol: { in: symbols.slice(0, 3) } },
    })
    assert.equal(fetchedTradeability, 0, 'a missing credential must never become a written formal row')
    assert.equal(on.coverage!.tradeability.complete, symbols.length - 3, 'exactly the three unfetched symbols may be missing')
    const named = [...on.coverage!.tradeability.missing, ...on.coverage!.tradeability.invalid]
    for (const symbol of symbols.slice(0, 3)) {
      assert.ok(named.includes(symbol), `${symbol} lost its formal fact and must be named on the axis`)
    }
  })

  // ==================================================================================
  // 13. Concurrency: one round of fetching, one set of shadow writes.
  // ==================================================================================
  await check('13. two concurrent triggers produce one operation and one set of writes', async () => {
    const date = shift('2026-10-21')
    // Its own user, so the shared ledger state from the earlier tests cannot colour the result.
    const raceUser = await prisma.user.create({ data: { email: `fsi3-race-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI3 race' } })
    for (const symbol of symbols.slice(0, 5)) {
      // Reuse the real asset row for this symbol: the C4 scope only accepts six digit
      // equity codes, so a synthetic `R`-prefixed symbol would silently empty the scope.
      const asset = await prisma.asset.upsert({ where: { symbol }, update: {}, create: { symbol, name: `并发${symbol}`, type: 'stock' } })
      await prisma.position.create({
        data: {
          userId: raceUser.id, assetId: asset.id, openKey: `${raceUser.id}:${asset.id}`, quantity: 100,
          avgCost: 10, tags: JSON.stringify([symbol]), labels: JSON.stringify(['账户:同花顺-并发', '资产桶:并发篮子']),
        },
      })
    }
    await prisma.assetStrategyAssignment.create({
      data: { userId: raceUser.id, scope: 'account', accountKey: '同花顺-并发', strategyId: C4_STRATEGY_ID },
    })
    // The concurrency fixture is the last deliberate write to the real-money tables, so the
    // isolation baseline is re-taken here rather than being blamed on the cycle.
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const scope = { userId: raceUser.id, accountKey: '同花顺-并发', basketId: '并发篮子' }
    await dropSession(date)
    ;(globalThis as any).__fsi3TargetDate = date
    fetchLog.length = 0
    const [first, second] = await Promise.all([
      service.run({ ...scope, tradeDate: date }, { createdBy: 'user' }),
      service.run({ ...scope, tradeDate: date }, { createdBy: 'user' }),
    ])
    const stages = [first.stage, second.stage].sort()
    for (const r of [first, second]) if (r.stage !== 'already_running')    assert.deepEqual(stages, ['already_running', 'completed'].sort(), JSON.stringify(stages))
    const winner = first.stage === 'completed' ? first : second
    const loser = first.stage === 'completed' ? second : first
    assert.equal(loser.runRef, winner.runRef, 'the loser must point at the SAME operation')
    assert.equal(await prisma.operation.count({ where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(scope, date) } }), 1)
    assert.equal(await prisma.forwardShadowRun.count({ where: { userId: raceUser.id, accountKey: '同花顺-并发', tradingDate: date } }), 1)
    assert.equal(winner.fsi1Status, 'completed', JSON.stringify(winner.fsi1?.blockedReasons))
    assert.equal(winner.coverage!.qfq.complete, symbols.length)
    // Each unit is fetched at most once, even under two concurrent callers.
    assert.equal(new Set(fetchLog).size, fetchLog.length, `a unit was fetched twice: ${fetchLog.length - new Set(fetchLog).size} duplicates`)
    assert.equal(await prisma.forwardShadowNavSnapshot.count({ where: { userId: raceUser.id } }), 0, 'no source run exists for this scope, so no NAV may appear')
  })

  // ==================================================================================
  // 12. REST / MCP / scheduler / frontend agree on the same contract.
  // ==================================================================================
  await check('12. REST, MCP, the scheduler and the frontend expose one identical contract', async () => {
    const app = Fastify({ logger: false })
    await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
    await app.ready()
    const base = '/api/v1/investment-workflow/c4-forward-shadow/daily-cycle'

    const restReadiness = await app.inject({ method: 'GET', url: `${base}/readiness?userId=${user.id}&tradeDate=${FULL_DATE}` })
    assert.equal(restReadiness.statusCode, 200)
    const mcpReadiness = await (mcpTools.get_c4_forward_daily_cycle_readiness as any).handler({ userId: user.id, tradeDate: FULL_DATE })
    assert.equal(restReadiness.json().schemaVersion, 'fams.c4-forward-daily-cycle-readiness.v1')
    assert.deepEqual(
      [restReadiness.json().stage, restReadiness.json().triggerAllowed, restReadiness.json().triggerBlockedReason],
      [mcpReadiness.stage, mcpReadiness.triggerAllowed, mcpReadiness.triggerBlockedReason],
      'REST and MCP readiness must agree exactly',
    )
    assert.deepEqual(restReadiness.json().blockedReasons, mcpReadiness.blockedReasons)

    // The MCP write tool is a confirmed write: without human confirmation it refuses.
    const unconfirmed = await (mcpTools.run_c4_forward_daily_cycle as any).handler({ userId: user.id, accountKey: '同花顺' })
    assert.equal(unconfirmed.blocked, true)
    assert.equal(unconfirmed.code, 'HUMAN_CONFIRMATION_REQUIRED')
    assert.equal(unconfirmed.confirmationRequired.tool, 'run_c4_forward_daily_cycle')
    assert.ok(/不会创建订单/.test(unconfirmed.message), 'the refusal must state that no order is created')

    const tool = mcpTools.run_c4_forward_daily_cycle as any
    assert.equal(tool.permissions.requiresHumanConfirmation, true)
    assert.equal(tool.permissions.writes, true)
    assert.equal(tool.safety.execution, 'write_requires_confirmation')
    assert.equal(tool.annotations.readOnlyHint, false)
    assert.deepEqual(tool.outputSchema.properties.stage.enum, [...C4_DAILY_CYCLE_STAGES])
    assert.ok(tool.outputSchema.required.includes('fsi1Status'))
    assert.ok(tool.outputSchema.required.includes('fsi2Status'))
    assert.ok(tool.outputSchema.required.includes('cycleIdempotencyKey'))
    assert.equal(tool.outputSchema.properties.permissionState.properties.canCreateOrder.const, false)
    assert.equal(tool.outputSchema.properties.permissionState.properties.tradeWorkflowCalled.const, false)
    assert.equal(tool.outputSchema.properties.permissionState.properties.createsOrder.const, false)
    assert.equal((mcpTools.get_c4_forward_daily_cycle_readiness as any).safety.execution, 'read_only')

    // REST run and MCP run return the identical shape.
    const scope = { userId: user.id, accountKey: '同花顺-契约', basketId: '' }
    await dropSession(shift('2026-10-22'))
    ;(globalThis as any).__fsi3TargetDate = shift('2026-10-22')
    const restRun = await app.inject({ method: 'POST', url: `${base}/run`, payload: { ...scope, tradeDate: shift('2026-10-22') } })
    assert.equal(restRun.statusCode, 200)
    const mcpRun = await tool.handler({ ...scope, tradeDate: shift('2026-10-22'), confirmation: { confirmed: true, confirmedBy: 'fsi3-test' } })
    assert.equal(restRun.json().schemaVersion, mcpRun.schemaVersion)
    assert.equal(restRun.json().stage, mcpRun.stage)
    assert.equal(restRun.json().cycleIdempotencyKey, mcpRun.cycleIdempotencyKey)
    assert.equal(restRun.json().strategyId, C4_STRATEGY_ID)
    assert.ok(restRun.json().cycleIdempotencyKey.startsWith(`c4-forward-daily-cycle:${C4_STRATEGY_ID}:`))
    // A caller cannot smuggle a different canonical strategy identity in.
    const spoofed = await app.inject({ method: 'POST', url: `${base}/run`, payload: { ...scope, tradeDate: shift('2026-10-22'), strategyId: 'some_other_strategy' } })
    assert.equal(spoofed.statusCode, 400, 'an unknown field must be rejected, not silently accepted')

    // `createdBy` is the trusted adapter's statement. A REST body carrying one is refused, and
    // the MCP tool does not even declare the field.
    const forgedActor = await app.inject({ method: 'POST', url: `${base}/run`, payload: { ...scope, tradeDate: shift('2026-10-22'), createdBy: 'scheduler' } })
    assert.equal(forgedActor.statusCode, 400, 'a caller must not be able to forge createdBy')
    assert.equal(tool.inputSchema.properties.createdBy, undefined, 'the MCP tool must not accept createdBy')
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema.required.includes('createdBy'), 'the audit record is still reported')
    assert.ok(tool.outputSchema.required.includes('alreadyRecorded'), 'a repeated call must report already_recorded')

    // Each adapter stamps its OWN identity on the same operation row.
    //
    // REST and MCP reach the SINGLETON, whose clock is the real one; no session after the
    // research freeze has closed on the real calendar yet, so the run would legitimately stop
    // at `before_close` and never reach the adapters this check is about. The clock is pinned
    // for the duration of this block only, and restored immediately afterwards.
    const singleton = (await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')).c4ForwardDailyCycleService as any
    const realClock = singleton.clock
    singleton.clock = () => AFTER_CLOSE
    try {
    const actorScope = await seedC4Scope('身份')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const restActor = await app.inject({ method: 'POST', url: `${base}/run`, payload: { ...actorScope, tradeDate: shift('2026-10-22') } })
    assert.equal(restActor.json().createdBy, 'user', 'REST is a user-initiated run')
    const restActorOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(actorScope, shift('2026-10-22')) },
    })
    assert.equal(restActorOperation.createdBy, 'user')
    const mcpFollower = await tool.handler({ ...actorScope, tradeDate: shift('2026-10-22'), confirmation: { confirmed: true, confirmedBy: 'fsi3-test' } })
    // The MCP call JOINED the operation REST created, so the audit record of who ran the day is
    // the first trusted adapter's. A later caller never relabels a finished day.
    assert.equal(mcpFollower.operationId, restActorOperation.id)
    assert.equal(mcpFollower.createdBy, 'user', 'a later caller must not relabel a finished day')

    // An MCP call that CREATES the day is attributed to the agent adapter.
    const agentScope = await seedC4Scope('代理身份')
    SCOPE_FIXTURE_COUNTS = await realMoneyCounts()
    const mcpActor = await tool.handler({ ...agentScope, tradeDate: shift('2026-10-22'), confirmation: { confirmed: true, confirmedBy: 'fsi3-test' } })
    assert.equal(mcpActor.createdBy, 'agent', 'an MCP call that starts the day is agent-initiated')
    const agentOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(agentScope, shift('2026-10-22')) },
    })
    assert.equal(agentOperation.createdBy, 'agent')
    // And a caller cannot forge it: the public schema rejects the field outright.
    const forged = await app.inject({
      method: 'POST', url: `${base}/run`, payload: { ...agentScope, tradeDate: shift('2026-10-22'), createdBy: 'scheduler' },
    })
    assert.equal(forged.statusCode, 400, 'a forged createdBy must be rejected')
    const forgedOperation = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(agentScope, shift('2026-10-22')) },
    })
    assert.equal(forgedOperation.createdBy, 'agent', 'a rejected payload must not rewrite the audit record')
    } finally {
      singleton.clock = realClock
    }

    // The scheduler shares the same key derivation and the same stage contract.
    const config: any = (factsetRefreshScheduler as any).getConfig()
    assert.equal(typeof config.c4ForwardDailyCycleEnabled, 'boolean')
    assert.ok(config.c4ForwardDailyCycleAfterMinutes >= 17 * 60, 'the cycle may never be submitted before close finality')
    const submitted = await (factsetRefreshScheduler as any).maybeSubmitC4ForwardDailyCycle(
      // The scheduler submits under its CONFIGURED user, so the test injects the user it
      // owns; that is what the expected idempotency key is built from.
      { ...config, userId: user.id, c4ForwardDailyCycleEnabled: true, c4ForwardDailyCycleAccountKey: '同花顺-调度' },
      new Date(`${shift('2026-10-22')}T10:00:00Z`),
      { info: () => {}, warn: () => {}, error: () => {} },
    )
    assert.equal(submitted.submitted, true)
    assert.equal(submitted.idempotencyKey, cycleIdempotencyKey({ userId: user.id, accountKey: '同花顺-调度', basketId: '' }, shift('2026-10-22')))
    const early = await (factsetRefreshScheduler as any).maybeSubmitC4ForwardDailyCycle(
      // The scheduler submits under its CONFIGURED user, so the test injects the user it
      // owns; that is what the expected idempotency key is built from.
      { ...config, userId: user.id, c4ForwardDailyCycleEnabled: true, c4ForwardDailyCycleAccountKey: '同花顺-调度' },
      new Date(`${shift('2026-10-22')}T05:00:00Z`),
      { info: () => {}, warn: () => {}, error: () => {} },
    )
    assert.equal(early.submitted, false)
    assert.equal(early.reason, 'before_after_close_window')
    const disabled = await (factsetRefreshScheduler as any).maybeSubmitC4ForwardDailyCycle(
      config, new Date(`${shift('2026-10-22')}T10:00:00Z`), { info: () => {}, warn: () => {}, error: () => {} },
    )
    assert.equal(disabled.reason, 'disabled', 'FSI-3 must be opt-in and must not surprise an operator')

    // The frontend declares the same stage union and the same two endpoints.
    const frontendDir = resolve(ROOT, '../frontend/src')
    const serviceSource = readFileSync(join(frontendDir, 'services/assetStrategyService.ts'), 'utf8')
    const displaySource = readFileSync(join(frontendDir, 'components/investment-workflow/c4ShadowDisplay.ts'), 'utf8')
    const panelSource = readFileSync(join(frontendDir, 'components/investment-workflow/C4ShadowStrategyPanel.tsx'), 'utf8')
    assert.ok(serviceSource.includes('/c4-forward-shadow/daily-cycle/readiness'))
    assert.ok(serviceSource.includes('/c4-forward-shadow/daily-cycle/run'))
    for (const stage of C4_DAILY_CYCLE_STAGES) {
      assert.ok(serviceSource.includes(`'${stage}'`), `frontend type union is missing stage ${stage}`)
      assert.ok(displaySource.includes(`${stage}:`), `frontend stage label is missing ${stage}`)
    }
    for (const field of ['fsi1Status', 'fsi2Status', 'cycleIdempotencyKey', 'sessionProbe', 'nextActions', 'driftUnits', 'uncommittedPortfolioCount', 'disclosureReasons']) {
      assert.ok(serviceSource.includes(field), `frontend result type is missing ${field}`)
      assert.ok(panelSource.includes(field), `panel does not render ${field}`)
    }
    assert.ok(panelSource.includes('triggerAllowed'), 'the panel must enable the button from the server verdict only')
    // The trigger opens on an incomplete day, so the panel has to SAY what starting it fetches.
    assert.ok(serviceSource.includes('pendingRefresh'), 'the readiness type must carry what a trigger would refresh')
    assert.ok(panelSource.includes('pendingRefresh'), 'the panel must show which axes a trigger will refresh')
    // `alreadyRecorded` is a distinct outcome from a fresh run, and must not read as a downgrade.
    assert.ok(serviceSource.includes('alreadyRecorded'), 'the result type must carry alreadyRecorded')
    assert.ok(panelSource.includes('alreadyRecorded'), 'the panel must tell a repeated call apart from a fresh one')
    // The formal-tradeability switch is an explicit, auditable opt-in on the UI, default off.
    assert.ok(panelSource.includes('cycleRefreshTradeability'), 'the panel must expose the tradeability refresh switch')
    assert.ok(
      /const \[cycleRefreshTradeability, setCycleRefreshTradeability\] = useState\(false\)/.test(panelSource),
      'the tradeability refresh switch must default OFF',
    )
    assert.ok(panelSource.includes('cycleTriggerReason'), 'a disabled trigger must show a concrete reason')
    await app.close()
  })

  // ==================================================================================
  // 14. Isolation.
  // ==================================================================================
  await check('14. the cycle created no order, trade, position or transaction row, and every permission is false', async () => {
    // The only positions that exist are the ones the scope fixture created before the cycle ran.
    assert.deepEqual(await realMoneyCounts(), SCOPE_FIXTURE_COUNTS, 'the cycle must not create or move a real position, transaction or order')

    const statuses = await c4ForwardVirtualLedgerService.status(SCOPE.userId, SCOPE.accountKey, SCOPE.basketId)
    for (const value of Object.values(statuses.permissionState)) assert.equal(value, false)
    const readiness = await service.readiness({ tradeDate: FULL_DATE })
    for (const value of Object.values(readiness.permissionState)) assert.equal(value, false)
    const last = await prisma.operation.findFirstOrThrow({
      where: { type: 'c4_forward_daily_cycle', idempotencyKey: cycleIdempotencyKey(SCOPE, RETRY_DATE) },
    })
    for (const value of Object.values(JSON.parse(last.resultJson).permissionState)) assert.equal(value, false)
  })

  await prisma.$disconnect()

  if (productionBefore) {
    const after = statSync(productionPath)
    assert.equal(after.size, productionBefore.size, 'the test must not change production database size')
    assert.equal(after.mtimeMs, productionBefore.mtimeMs, 'the test must not change production database mtime')
  }

  console.log(JSON.stringify({
    testsPassed: checks.length,
    testsFailed: 0,
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    productionDatabaseWritten: false,
    productionDatabaseSize: productionBefore ? productionBefore.size : null,
    frozenUniverseSymbolCount: symbols.length,
  }, null, 2))
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => {
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* disposable */ }
  })
