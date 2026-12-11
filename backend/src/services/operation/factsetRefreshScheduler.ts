import cron, { type ScheduledTask } from 'node-cron'
import { prisma } from '../../db/prisma.js'
import { operationService } from './operationService.js'
import { marketDataFreshnessService } from '../market-data/marketDataFreshnessService.js'
import {
  c4ForwardDailyCycleService,
  cycleIdempotencyKey,
  C4_DAILY_CYCLE_OPERATION_TYPE,
  C4_DAILY_CYCLE_STAGES,
} from '../investment-workflow/c4ForwardDailyCycleService.js'

const SCHEDULER_NAME = 'factset_refresh'
const SCHEDULER_LEASE_MS = 10 * 60 * 1000
const SCHEDULER_OWNER = `fams-scheduler:${process.pid}:${Math.random().toString(36).slice(2, 10)}`

interface FactsetRefreshSchedulerConfig {
  enabled: boolean
  cronExpression: string
  timezone: string
  userId: string
  horizonMinutes: number
  limit: number
  allowTradingHours: boolean
  dividendLowVolDailyScanEnabled: boolean
  dividendLowVolDailyScanLimit: number
  dividendLowVolDailyScanAfterMinutes: number
  marketBarDailyRefreshEnabled: boolean
  marketBarDailyRefreshLimit: number
  marketBarDailyRefreshDays: number
  marketBarDailyRefreshChunkSize: number
  marketBarDailyRefreshConcurrency: number
  marketBarDailyRefreshAfterMinutes: number
  marketBarDailyRefreshForce: boolean
  volatilitySleeveDailyAnalysisEnabled: boolean
  volatilitySleeveDailyAnalysisAfterMinutes: number
  c4ForwardDailyCycleEnabled: boolean
  /**
   * Whether the scheduled cycle may ask the formal tradeability providers for listing /
   * suspend / limit facts. It is OFF by default and must be turned on explicitly: a
   * scheduled run that starts hitting formal providers on its own is exactly the surprise
   * this flag exists to prevent. With it off, the cycle still refreshes qfq / raw /
   * benchmark and FSI-2 simply stays blocked on the order path.
   */
  c4ForwardDailyCycleRefreshTradeability: boolean
  c4ForwardDailyCycleAfterMinutes: number
  c4ForwardDailyCycleAccountKey: string
  c4ForwardDailyCycleBasketId: string
}

const parseBooleanEnv = (value: string | undefined, fallback: boolean) => {
  if (value === undefined) return fallback
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

const parseNumberEnv = (value: string | undefined, fallback: number) => {
  if (value === undefined) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

const getTimeParts = (date: Date, timezone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value || ''
  return {
    weekday: part('weekday'),
    hour: Number(part('hour')),
    minute: Number(part('minute')),
  }
}

const isAshareTradingWindow = (date: Date, timezone: string) => {
  const { weekday, hour, minute } = getTimeParts(date, timezone)
  if (weekday === 'Sat' || weekday === 'Sun') return false
  const minutes = hour * 60 + minute
  return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30
}

const isAshareWeekday = (date: Date, timezone: string) => {
  const { weekday } = getTimeParts(date, timezone)
  return weekday !== 'Sat' && weekday !== 'Sun'
}

const localDateKey = (date: Date, timezone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const value = (type: string) => parts.find((item) => item.type === type)?.value || ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

const localMinutes = (date: Date, timezone: string) => {
  const { hour, minute } = getTimeParts(date, timezone)
  return hour * 60 + minute
}

class FactsetRefreshScheduler {
  private task: ScheduledTask | null = null
  private running = false

  private getLeaseExpiry(now = new Date()) {
    return new Date(now.getTime() + SCHEDULER_LEASE_MS)
  }

  private async hasActiveFivdRRefresh() {
    const active = await prisma.operation.findFirst({
      where: {
        type: 'fivd_r_portfolio_refresh',
        status: { in: ['queued', 'running'] },
        cancelRequested: false,
      },
      select: { id: true, status: true, requestedAt: true },
      orderBy: { requestedAt: 'desc' },
    })
    return active
  }

  async acquireLease(now = new Date()) {
    await prisma.schedulerLease.upsert({
      where: { name: SCHEDULER_NAME },
      create: {
        name: SCHEDULER_NAME,
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
      },
      update: {},
    })

    const result = await prisma.schedulerLease.updateMany({
      where: {
        name: SCHEDULER_NAME,
        OR: [
          { leaseOwner: null },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: now } },
          { leaseOwner: SCHEDULER_OWNER },
        ],
      },
      data: {
        leaseOwner: SCHEDULER_OWNER,
        leaseExpiresAt: this.getLeaseExpiry(now),
        heartbeatAt: now,
      },
    })

    return result.count > 0
  }

  async releaseLease(result: Record<string, unknown> = {}) {
    await prisma.schedulerLease.updateMany({
      where: {
        name: SCHEDULER_NAME,
        leaseOwner: SCHEDULER_OWNER,
      },
      data: {
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: new Date(),
        lastRunAt: new Date(),
        lastResultJson: JSON.stringify(result),
      },
    })
  }

  async getStatus(now = new Date()) {
    const config = this.getConfig()
    const lease = await prisma.schedulerLease.findUnique({ where: { name: SCHEDULER_NAME } })
    const lastResult = (() => {
      if (!lease?.lastResultJson) return {}
      try {
        return JSON.parse(lease.lastResultJson)
      } catch {
        return {}
      }
    })()

    return {
      name: SCHEDULER_NAME,
      config,
      runtime: {
        localRunning: this.running,
        taskStarted: Boolean(this.task),
      },
      lease: lease ? {
        leaseOwner: lease.leaseOwner,
        leaseExpiresAt: lease.leaseExpiresAt,
        heartbeatAt: lease.heartbeatAt,
        locked: Boolean(lease.leaseOwner && lease.leaseExpiresAt && lease.leaseExpiresAt > now),
        expired: Boolean(lease.leaseExpiresAt && lease.leaseExpiresAt <= now),
      } : null,
      lastRunAt: lease?.lastRunAt || null,
      lastResult,
    }
  }

  getConfig(): FactsetRefreshSchedulerConfig {
    return {
      // The desktop app shares this Node process with interactive APIs. A scheduled
      // refresh can perform minutes of SQLite/indicator work and starve every request,
      // so local installations opt in after assigning a separate maintenance window.
      enabled: parseBooleanEnv(process.env.FAMS_FACTSET_SCHEDULER_ENABLED, false),
      cronExpression: process.env.FAMS_FACTSET_SCHEDULER_CRON || '*/15 * * * *',
      timezone: process.env.FAMS_FACTSET_SCHEDULER_TIMEZONE || 'Asia/Shanghai',
      userId: process.env.FAMS_FACTSET_SCHEDULER_USER_ID || 'default',
      horizonMinutes: parseNumberEnv(process.env.FAMS_FACTSET_SCHEDULER_HORIZON_MINUTES, 60),
      limit: Math.max(1, parseNumberEnv(process.env.FAMS_FACTSET_SCHEDULER_LIMIT, 20)),
      allowTradingHours: parseBooleanEnv(process.env.FAMS_FACTSET_SCHEDULER_ALLOW_TRADING_HOURS, false),
      dividendLowVolDailyScanEnabled: parseBooleanEnv(process.env.FAMS_DIVIDEND_LOW_VOL_DAILY_SCHEDULER_ENABLED, true),
      dividendLowVolDailyScanLimit: Math.max(1, parseNumberEnv(process.env.FAMS_DIVIDEND_LOW_VOL_DAILY_SCHEDULER_LIMIT, 6000)),
      dividendLowVolDailyScanAfterMinutes: Math.max(15 * 60 + 31, parseNumberEnv(process.env.FAMS_DIVIDEND_LOW_VOL_DAILY_SCHEDULER_AFTER_MINUTES, 16 * 60)),
      marketBarDailyRefreshEnabled: parseBooleanEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_ENABLED, true),
      marketBarDailyRefreshLimit: Math.max(1, parseNumberEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_LIMIT, 300)),
      marketBarDailyRefreshDays: Math.max(30, parseNumberEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_DAYS, 120)),
      marketBarDailyRefreshChunkSize: Math.max(1, parseNumberEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_CHUNK_SIZE, 100)),
      marketBarDailyRefreshConcurrency: Math.max(1, parseNumberEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_CONCURRENCY, 4)),
      marketBarDailyRefreshAfterMinutes: Math.max(15 * 60 + 31, parseNumberEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_AFTER_MINUTES, 17 * 60)),
      marketBarDailyRefreshForce: parseBooleanEnv(process.env.FAMS_MARKET_BAR_DAILY_REFRESH_FORCE, true),
      volatilitySleeveDailyAnalysisEnabled: parseBooleanEnv(process.env.FAMS_VOLATILITY_SLEEVE_DAILY_ENABLED, true),
      volatilitySleeveDailyAnalysisAfterMinutes: Math.max(17 * 60, parseNumberEnv(process.env.FAMS_VOLATILITY_SLEEVE_DAILY_AFTER_MINUTES, 17 * 60 + 30)),
      // FSI-3. Off by default: the daily cycle fetches 201 bounded units and writes shadow
      // rows, so it is opt-in until an operator has the provider budget and the scope.
      c4ForwardDailyCycleEnabled: parseBooleanEnv(process.env.FAMS_C4_FORWARD_DAILY_CYCLE_ENABLED, false),
      // Conservative by default: formal tradeability is opt-in on both the scheduler and
      // the UI, and a missing credential still fails closed.
      c4ForwardDailyCycleRefreshTradeability: parseBooleanEnv(process.env.FAMS_C4_FORWARD_DAILY_CYCLE_REFRESH_TRADEABILITY, false),
      // Never earlier than the close-finality boundary the cycle itself enforces at 17:00.
      c4ForwardDailyCycleAfterMinutes: Math.max(17 * 60, parseNumberEnv(process.env.FAMS_C4_FORWARD_DAILY_CYCLE_AFTER_MINUTES, 17 * 60 + 30)),
      c4ForwardDailyCycleAccountKey: process.env.FAMS_C4_FORWARD_DAILY_CYCLE_ACCOUNT_KEY || '',
      c4ForwardDailyCycleBasketId: process.env.FAMS_C4_FORWARD_DAILY_CYCLE_BASKET_ID || '',
    }
  }

  start(logger: { info: (...args: any[]) => void; warn: (...args: any[]) => void; error: (...args: any[]) => void } = console) {
    const config = this.getConfig()
    if (!config.enabled) {
      logger.info({ scheduler: 'factset_refresh' }, 'Factset refresh scheduler disabled')
      return { started: false, reason: 'disabled', config }
    }
    if (this.task) {
      return { started: false, reason: 'already_started', config }
    }

    this.task = cron.schedule(
      config.cronExpression,
      () => {
        void this.runOnce('cron_tick', logger)
      },
      { timezone: config.timezone }
    )
    logger.info({ scheduler: 'factset_refresh', config }, 'Factset refresh scheduler started')
    return { started: true, reason: 'started', config }
  }

  stop() {
    if (!this.task) return
    this.task.stop()
    this.task = null
  }

  async runOnce(
    reason = 'manual',
    logger: { info: (...args: any[]) => void; warn: (...args: any[]) => void; error: (...args: any[]) => void } = console,
    now = new Date()
  ): Promise<any> {
    const config = this.getConfig()
    if (!config.enabled && reason !== 'manual') {
      return { submitted: false, skipped: true, reason: 'disabled', config }
    }
    if (this.running) {
      return { submitted: false, skipped: true, reason: 'scheduler_already_running', config }
    }
    if (!config.allowTradingHours && isAshareTradingWindow(now, config.timezone)) {
      logger.info({ scheduler: 'factset_refresh', reason, now: now.toISOString() }, 'Factset refresh scheduler skipped during trading window')
      return { submitted: false, skipped: true, reason: 'trading_window', config }
    }
    const activeFivdR = await this.hasActiveFivdRRefresh()
    if (activeFivdR) {
      logger.info({
        scheduler: 'factset_refresh',
        reason,
        activeOperationId: activeFivdR.id,
        activeStatus: activeFivdR.status,
      }, 'Factset refresh scheduler skipped while FIVD-R refresh is active')
      return {
        submitted: false,
        skipped: true,
        reason: 'fivd_r_refresh_active',
        activeOperationId: activeFivdR.id,
        config,
      }
    }
    const leaseAcquired = await this.acquireLease(now)
    if (!leaseAcquired) {
      return { submitted: false, skipped: true, reason: 'scheduler_lease_not_acquired', config }
    }

    this.running = true
    let tickResult: Record<string, unknown> = { reason: 'unknown' }
    try {
      const result = await operationService.scheduleDueFactsetRefresh({
        userId: config.userId,
        scope: 'all',
        horizonMinutes: config.horizonMinutes,
        limit: config.limit,
      })
      logger.info({
        scheduler: 'factset_refresh',
        reason,
        submitted: result.submitted,
        resultReason: result.reason,
        operationId: result.operation?.id || null,
        due: result.due,
      }, 'Factset refresh scheduler tick completed')
      tickResult = {
        submitted: result.submitted,
        reason: result.reason,
        operationId: result.operation?.id || null,
        dueCount: result.due.dueCount,
      }
      const marketBarDailyRefresh = await this.maybeScheduleMarketBarDailyRefresh(config, now)
      const marketBarFreshness = await marketDataFreshnessService.buildReport({
        userId: config.userId,
        scope: 'active_strategy',
        limit: config.marketBarDailyRefreshLimit,
        now,
        timezone: config.timezone,
      })
      const dividendLowVolDailyScan = await this.maybeScheduleDividendLowVolDailyScan(config, now, marketBarFreshness)
      const volatilitySleeveDailyAnalysis = await this.maybeScheduleVolatilitySleeveDailyAnalysis(config, now, marketBarFreshness)
      // FSI-3 never runs inline. It only SUBMITS its Operation here; the long flow runs
      // under the cycle operation's own lease and its own recovery, so it neither holds
      // nor depends on this tick's short scheduler lease.
      const c4ForwardDailyCycle = await this.maybeSubmitC4ForwardDailyCycle(config, now, logger)
      tickResult = {
        ...tickResult,
        marketBarDailyRefresh,
        marketBarFreshness: {
          status: marketBarFreshness.status,
          expectedLatestTradeDate: marketBarFreshness.expectedLatestTradeDate,
          latestTradeDate: marketBarFreshness.latestTradeDate,
          lagTradingDays: marketBarFreshness.lagTradingDays,
          blockers: marketBarFreshness.blockers,
        },
        dividendLowVolDailyScan,
        volatilitySleeveDailyAnalysis,
        c4ForwardDailyCycle,
      }
      return { ...result, marketBarDailyRefresh, marketBarFreshness, dividendLowVolDailyScan, volatilitySleeveDailyAnalysis, c4ForwardDailyCycle, skipped: false, schedulerReason: reason, config }
    } catch (error) {
      tickResult = { reason: 'failed', error: error instanceof Error ? error.message : String(error) }
      logger.error({
        scheduler: 'factset_refresh',
        reason,
        error: error instanceof Error ? error.message : String(error),
      }, 'Factset refresh scheduler tick failed')
      throw error
    } finally {
      await this.releaseLease(tickResult).catch(() => undefined)
      this.running = false
    }
  }

  private async maybeScheduleMarketBarDailyRefresh(config: FactsetRefreshSchedulerConfig, now: Date) {
    if (!config.marketBarDailyRefreshEnabled) {
      return { submitted: false, skipped: true, reason: 'disabled' }
    }
    if (!isAshareWeekday(now, config.timezone)) {
      return { submitted: false, skipped: true, reason: 'non_trading_day' }
    }
    if (localMinutes(now, config.timezone) < config.marketBarDailyRefreshAfterMinutes) {
      return { submitted: false, skipped: true, reason: 'before_after_close_window' }
    }
    const freshness = await marketDataFreshnessService.buildReport({
      userId: config.userId,
      scope: 'active_strategy',
      limit: config.marketBarDailyRefreshLimit,
      now,
      timezone: config.timezone,
    })
    if (freshness.status === 'fresh') {
      return {
        submitted: false,
        skipped: true,
        reason: 'market_bar_fresh',
        freshness: {
          status: freshness.status,
          expectedLatestTradeDate: freshness.expectedLatestTradeDate,
          latestTradeDate: freshness.latestTradeDate,
          lagTradingDays: freshness.lagTradingDays,
        },
      }
    }
    const symbols = await marketDataFreshnessService.collectRelevantSymbols({
      userId: config.userId,
      scope: 'active_strategy',
      limit: config.marketBarDailyRefreshLimit,
    })
    const tradeDate = localDateKey(now, config.timezone)
    const idempotencyKey = `market-bar-daily-refresh:${config.userId}:${tradeDate}:active_strategy`
    const operation = await operationService.startMarketBarCachePreheatOperation({
      userId: config.userId,
      symbols,
      limit: config.marketBarDailyRefreshLimit,
      days: config.marketBarDailyRefreshDays,
      chunkSize: config.marketBarDailyRefreshChunkSize,
      concurrency: config.marketBarDailyRefreshConcurrency,
      forceRefresh: config.marketBarDailyRefreshForce,
      executionMode: 'queued',
      createdBy: 'scheduler',
      idempotencyKey,
    })
    return {
      submitted: true,
      skipped: false,
      reason: 'submitted_or_existing',
      tradeDate,
      operationId: operation?.id || operation?.operationId || null,
      idempotencyKey,
      requestedSymbols: symbols.length,
      freshness: {
        status: freshness.status,
        expectedLatestTradeDate: freshness.expectedLatestTradeDate,
        latestTradeDate: freshness.latestTradeDate,
        lagTradingDays: freshness.lagTradingDays,
        blockers: freshness.blockers,
      },
    }
  }

  private async maybeScheduleDividendLowVolDailyScan(
    config: FactsetRefreshSchedulerConfig,
    now: Date,
    marketBarFreshness?: Awaited<ReturnType<typeof marketDataFreshnessService.buildReport>>
  ) {
    if (!config.dividendLowVolDailyScanEnabled) {
      return { submitted: false, skipped: true, reason: 'disabled' }
    }
    if (!isAshareWeekday(now, config.timezone)) {
      return { submitted: false, skipped: true, reason: 'non_trading_day' }
    }
    if (localMinutes(now, config.timezone) < config.dividendLowVolDailyScanAfterMinutes) {
      return { submitted: false, skipped: true, reason: 'before_after_close_window' }
    }
    if (marketBarFreshness && !['fresh', 'delayed'].includes(marketBarFreshness.status)) {
      return {
        submitted: false,
        skipped: true,
        reason: 'market_bar_refresh_required',
        marketBarFreshness: {
          status: marketBarFreshness.status,
          expectedLatestTradeDate: marketBarFreshness.expectedLatestTradeDate,
          latestTradeDate: marketBarFreshness.latestTradeDate,
          lagTradingDays: marketBarFreshness.lagTradingDays,
          blockers: marketBarFreshness.blockers,
          recommendedAction: marketBarFreshness.recommendedAction,
        },
      }
    }
    const tradeDate = localDateKey(now, config.timezone)
    const idempotencyKey = `dividend-low-vol-daily-scan:${config.userId}:${tradeDate}:all_a`
    const operation = await operationService.startDividendLowVolDailyScanOperation({
      userId: config.userId,
      universe: 'all_a',
      limit: config.dividendLowVolDailyScanLimit,
      executionMode: 'queued',
      createdBy: 'scheduler',
      idempotencyKey,
    })
    return {
      submitted: true,
      skipped: false,
      reason: 'submitted_or_existing',
      tradeDate,
      operationId: operation?.id || operation?.operationId || null,
      idempotencyKey,
      limit: config.dividendLowVolDailyScanLimit,
    }
  }

  private async maybeScheduleVolatilitySleeveDailyAnalysis(
    config: FactsetRefreshSchedulerConfig,
    now: Date,
    marketBarFreshness?: Awaited<ReturnType<typeof marketDataFreshnessService.buildReport>>,
  ) {
    if (!config.volatilitySleeveDailyAnalysisEnabled) {
      return { submitted: false, skipped: true, reason: 'disabled' }
    }
    if (!isAshareWeekday(now, config.timezone)) {
      return { submitted: false, skipped: true, reason: 'non_trading_day' }
    }
    if (localMinutes(now, config.timezone) < config.volatilitySleeveDailyAnalysisAfterMinutes) {
      return { submitted: false, skipped: true, reason: 'before_after_close_window' }
    }
    if (marketBarFreshness && !['fresh', 'delayed'].includes(marketBarFreshness.status)) {
      return {
        submitted: false,
        skipped: true,
        reason: 'market_bar_refresh_required',
        marketBarFreshness: {
          status: marketBarFreshness.status,
          expectedLatestTradeDate: marketBarFreshness.expectedLatestTradeDate,
          latestTradeDate: marketBarFreshness.latestTradeDate,
          blockers: marketBarFreshness.blockers,
        },
      }
    }
    const tradeDate = localDateKey(now, config.timezone)
    const idempotencyKey = `volatility-sleeve-daily-analysis:${config.userId}:${tradeDate}:current_holdings`
    const operation = await operationService.startVolatilitySleeveDailyAnalysisOperation({
      userId: config.userId,
      refresh: true,
      executionMode: 'queued',
      createdBy: 'scheduler',
      idempotencyKey,
    })
    return {
      submitted: true,
      skipped: false,
      reason: 'submitted_or_existing',
      tradeDate,
      operationId: operation?.id || operation?.operationId || null,
      idempotencyKey,
    }
  }

  /**
   * Submit ONE C4 forward daily cycle for today, if the close window allows it.
   *
   * Three properties this method deliberately has:
   *
   *  - It SUBMITS. The Operation row is created `queued`, and the flow itself is started
   *    detached. The scheduler's own 10-minute tick lease is never reused for the long run,
   *    because the cycle holds the cycle Operation's own lease and does its own recovery.
   *  - It is ISOLATED. Every step is inside its own try/catch, so an FSI-3 failure — including
   *    a provider outage on one of the 201 units — can never abort this tick or prevent any
   *    other scheduled job from being submitted.
   *  - It is IDEMPOTENT through the same server-derived key the manual trigger uses. A second
   *    tick, a manual trigger and the scheduler therefore all land on ONE operation instead
   *    of three.
   */
  private async maybeSubmitC4ForwardDailyCycle(
    config: FactsetRefreshSchedulerConfig,
    now: Date,
    logger: { info: (...args: any[]) => void; warn: (...args: any[]) => void; error: (...args: any[]) => void },
  ) {
    try {
      if (!config.c4ForwardDailyCycleEnabled) return { submitted: false, skipped: true, reason: 'disabled' }
      if (!config.c4ForwardDailyCycleAccountKey) {
        return { submitted: false, skipped: true, reason: 'account_scope_not_configured' }
      }
      if (!isAshareWeekday(now, config.timezone)) {
        return { submitted: false, skipped: true, reason: 'non_trading_day' }
      }
      if (localMinutes(now, config.timezone) < config.c4ForwardDailyCycleAfterMinutes) {
        return { submitted: false, skipped: true, reason: 'before_after_close_window' }
      }

      const tradeDate = localDateKey(now, config.timezone)
      const idempotencyKey = cycleIdempotencyKey({
        userId: config.userId,
        accountKey: config.c4ForwardDailyCycleAccountKey,
        basketId: config.c4ForwardDailyCycleBasketId,
      }, tradeDate)

      // Create it queued. If a row already exists for this key the manual trigger or a
      // previous tick got there first, and that is exactly the idempotency we want.
      let operationId: string | null = null
      try {
        const created = await prisma.operation.create({
          data: {
            userId: config.userId,
            type: C4_DAILY_CYCLE_OPERATION_TYPE,
            status: 'queued',
            createdBy: 'scheduler',
            idempotencyKey,
            inputJson: JSON.stringify({
              userId: config.userId,
              accountKey: config.c4ForwardDailyCycleAccountKey,
              basketId: config.c4ForwardDailyCycleBasketId,
              tradeDate,
              stageContract: C4_DAILY_CYCLE_STAGES,
              submittedBy: 'scheduler',
              refreshTradeability: config.c4ForwardDailyCycleRefreshTradeability,
            }),
          },
          select: { id: true },
        })
        operationId = created.id
      } catch (error: any) {
        if (error?.code !== 'P2002') throw error
        const existing = await prisma.operation.findFirst({
          where: { type: C4_DAILY_CYCLE_OPERATION_TYPE, idempotencyKey },
          orderBy: { requestedAt: 'desc' },
          select: { id: true },
        })
        operationId = existing?.id ?? null
      }

      // Detached on purpose: the tick returns immediately and releases its own lease. The
      // cycle takes the operation lease below and is responsible for its own heartbeat,
      // resume and recovery.
      void c4ForwardDailyCycleService.run({
        userId: config.userId,
        accountKey: config.c4ForwardDailyCycleAccountKey,
        basketId: config.c4ForwardDailyCycleBasketId,
        tradeDate,
        // The scheduler's own configuration decides this, never the caller's payload.
        refreshTradeability: config.c4ForwardDailyCycleRefreshTradeability,
      }, {
        // Who started the run is the trusted adapter's statement, not a payload field. The
        // public input schema is strict, so this could not be smuggled in even if asked.
        createdBy: 'scheduler',
      }).catch((error) => {
        logger.error({
          scheduler: 'factset_refresh',
          job: 'c4_forward_daily_cycle',
          tradeDate,
          error: error instanceof Error ? error.message : String(error),
        }, 'C4 forward daily cycle failed; other scheduled jobs are unaffected')
      })

      return {
        submitted: true,
        skipped: false,
        reason: 'submitted_or_existing',
        tradeDate,
        operationId,
        idempotencyKey,
      }
    } catch (error) {
      // Isolation is the whole point: swallow, report, and let every other job proceed.
      logger.error({
        scheduler: 'factset_refresh',
        job: 'c4_forward_daily_cycle',
        error: error instanceof Error ? error.message : String(error),
      }, 'C4 forward daily cycle submission failed; other scheduled jobs are unaffected')
      return { submitted: false, skipped: true, reason: 'submission_failed' }
    }
  }
}

export const factsetRefreshScheduler = new FactsetRefreshScheduler()
export { isAshareTradingWindow, localDateKey }
