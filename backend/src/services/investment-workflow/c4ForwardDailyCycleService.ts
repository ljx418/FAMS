/**
 * FSI-3 — the C4 forward-shadow daily cycle.
 *
 * One orchestration, seven steps, one set of semantics:
 *
 *   1. precheck    is the session closed, and did this date trade at all?
 *   2. probe       ONE bounded benchmark/session probe when the local bar cannot settle it
 *   3. refresh     bounded incremental refresh of the frozen 100 + CSI 300
 *   4. audit       four-axis coverage: qfq / raw / benchmark / formal tradeability
 *   5. FSI-2       advance the virtual ledger from the PREVIOUS session's eligibility proof
 *   6. FSI-1       produce today's decision shadow as an immutable revision
 *   7. report      one stage, the coverage, the blockers and the next action
 *
 * What it deliberately is not:
 *
 *   - It creates no second signal engine. FSI-1's business calculation stays in
 *     C4ForwardShadowRunService and FSI-2's in C4ForwardVirtualLedgerService. This file
 *     decides whether they may run, in which order, and reports what happened.
 *   - It creates no second assignment resolver. Account and basket scope still come from the
 *     single strategyAssignmentResolver, through those two services.
 *   - It creates no new task table. Concurrency, resume and idempotency ride on the existing
 *     Operation / OperationTask / lease infrastructure that already exists.
 *   - It never touches Position, Transaction, a broker order or a trade workflow, and every
 *     live permission stays false.
 *
 * Two independent gates
 * ---------------------
 * The FSI-1 gate needs today's qfq and the benchmark. The FSI-2 gate additionally needs the
 * previous session's COMPLETED FSI-1 run, today's raw bars, and FORMAL tradeability on the
 * symbols that could actually reach the order path. A gap in the FSI-2 chain therefore blocks
 * FSI-2 only. It must never block a legally completable FSI-1.
 *
 * Order matters
 * -------------
 * FSI-2 runs before FSI-1 on purpose. FSI-2 consumes the PREVIOUS session's eligibility
 * proof, and running it after today's FSI-1 would put a same-day signal in front of the
 * virtual ledger, which is the exact look-ahead this stage exists to prevent.
 *
 * Identity is derived, never chosen
 * ---------------------------------
 * A caller supplies a scope (user, account, basket) and a date. The canonical cycle identity
 * — including the strategy, which the caller never names — is derived here. Two concurrent
 * triggers therefore collide on one unique (type, idempotencyKey) row, and one of them
 * becomes `already_running` instead of duplicating a single provider fetch or shadow write.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { prisma } from '../../db/prisma.js'
import {
  CANONICAL_BAR_BASIS_CONTRACT,
  marketBarCacheService,
  type CanonicalBarBasis,
} from '../market-data/marketBarCacheService.js'
import { securityStatusService } from '../market-data/securityStatusService.js'
import {
  c4ForwardShadowRunService,
  C4_STRATEGY_ID,
  evaluateSessionFinality,
  permissionState,
  resolveCanonicalCompletedRun,
} from './c4ForwardShadowRunService.js'
import { c4ForwardVirtualLedgerService } from './c4ForwardVirtualLedgerService.js'
import { isFormalTradeabilityFact } from './forwardShadowVirtualEngine.js'
import { loadFrozenUniverse } from './arc1MarketSnapshot.js'

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CN_CLOSURE_PATH = resolve(BACKEND_ROOT, 'config/asset-strategies/cn-market-closures.json')

export const C4_DAILY_CYCLE_OPERATION_TYPE = 'c4_forward_daily_cycle'
export const C4_DAILY_CYCLE_TIMEZONE = 'Asia/Shanghai'
/** Long enough to cover a bounded refresh of 201 units, short enough that a crash recovers. */
export const C4_DAILY_CYCLE_LEASE_MS = 20 * 60 * 1000
/** How many refresh writes may land between two lease re-assertions. */
export const C4_DAILY_CYCLE_LEASE_CHECK_EVERY = 16

/**
 * The lease is no longer ours.
 *
 * Another runner claimed the operation — or the row was cancelled — between two heartbeats.
 * The correct response is to STOP writing immediately and report, never to "finish anyway":
 * every write after this point would race the new owner.
 */
export class C4CycleLeaseLostError extends Error {
  constructor(public readonly operationId: string) {
    super(`cycle lease lost for operation ${operationId}; another runner owns it`)
    this.name = 'C4CycleLeaseLostError'
  }
}

/**
 * The stages every surface may observe. REST, MCP, the scheduler and the frontend all render
 * exactly these strings, so a state can never mean one thing on the panel and another in the
 * API.
 *
 * `ready` is a readiness-only stage: it means "a trigger would be legal right now", which is
 * what lets the frontend enable its button without guessing.
 */
export const C4_DAILY_CYCLE_STAGES = [
  'ready',
  'before_close',
  'non_trading_day',
  'data_refresh_required',
  'partial',
  'completed',
  'blocked',
  'already_running',
] as const
export type C4DailyCycleStage = (typeof C4_DAILY_CYCLE_STAGES)[number]

export const c4DailyCycleInputSchema = z.object({
  userId: z.string().min(1),
  accountKey: z.string().min(1),
  basketId: z.string().default(''),
  /** YYYY-MM-DD. Defaults to today in Asia/Shanghai. A weekday is never assumed to trade. */
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /**
   * Opt-in only. When true the cycle asks the security-status service — which already owns
   * the formal provider adapters — for formal tradeability. It is never inferred, and it
   * stays off unless a caller explicitly asks for it.
   */
  refreshTradeability: z.boolean().default(false),
  /** Bounded parallelism for the refresh step. */
  concurrency: z.number().int().min(1).max(8).default(4),
  /** Provider history depth per unit. The cycle only ever keeps the target session. */
  lookbackDays: z.number().int().min(2).max(600).default(30),
  // `.strict()` on purpose: the canonical cycle identity (strategy, and therefore which
  // strategy the day belongs to) is DERIVED on the server, and `createdBy` is NOT a public
  // input at all. A caller that tries to smuggle `strategyId`, `createdBy` or any other
  // unknown field in is rejected, not silently ignored — `createdBy` is the audit record of
  // which trusted adapter started the run, so it has to be injected by that adapter.
}).strict()
export type C4DailyCycleInput = z.infer<typeof c4DailyCycleInputSchema>

/**
 * Who started the run, as recorded on the audit row.
 *
 * NOT part of `c4DailyCycleInputSchema`: it is injected by the trusted adapter layer (REST →
 * `user`, MCP → `agent`, scheduler → `scheduler`), never by the payload a caller supplies.
 * Otherwise anyone could file a cycle as having been started by the scheduler.
 */
export const C4_DAILY_CYCLE_CREATED_BY = ['user', 'scheduler', 'system', 'agent'] as const
export type C4DailyCycleCreatedBy = (typeof C4_DAILY_CYCLE_CREATED_BY)[number]

export interface C4DailyCycleAxis {
  axis: 'qfq' | 'raw' | 'benchmark' | 'tradeability'
  expected: number
  complete: number
  coverageRatio: number
  missing: string[]
  invalid: string[]
}

export interface C4ForwardDailyCycleResult {
  schemaVersion: 'fams.c4-forward-daily-cycle.v1'
  stage: C4DailyCycleStage
  tradeDate: string
  timezone: typeof C4_DAILY_CYCLE_TIMEZONE
  /** Derived server-side. A caller can never name a different canonical identity. */
  strategyId: typeof C4_STRATEGY_ID
  cycleIdempotencyKey: string
  sessionFinality: 'complete' | 'incomplete'
  /** Stable handle of this cycle run. Identical across every surface and every retry. */
  runRef: string | null
  operationId: string | null
  idempotencyKey: string
  createdBy: C4DailyCycleCreatedBy
  resumed: boolean
  /**
   * The day was already finished under this exact identity and the stored result is being
   * returned unchanged. Nothing was re-fetched, re-written, or downgraded.
   */
  alreadyRecorded: boolean
  providerFetchCount: number
  coverage: {
    qfq: C4DailyCycleAxis
    raw: C4DailyCycleAxis
    benchmark: C4DailyCycleAxis
    tradeability: C4DailyCycleAxis
  } | null
  sessionProbe: {
    attempted: boolean
    conclusive: boolean
    reason: string | null
    outcome: 'session_confirmed' | 'no_session' | 'provider_failure' | 'already_present_locally' | 'not_needed'
  } | null
  refresh: {
    requiredUnits: number
    alreadySatisfiedUnits: number
    attemptedUnits: number
    writtenUnits: number
    reusedUnits: number
    rejectedUnits: number
    failedUnits: number
    driftUnits: number
    skippedByLedgerUnits: number
    failures: Array<{ unit: string; reason: string; retryable: boolean; detail?: string }>
  }
  previousTradingDate: string | null
  /**
   * Per-chain status, never a proxy for each other. A cycle can complete FSI-1 while FSI-2
   * stays blocked, and both facts have to be visible without reading the aggregate stage.
   */
  fsi1Status: string | null
  fsi2Status: string | null
  fsi2: {
    gate: 'ready' | 'blocked'
    reasons: string[]
    status: string | null
    sourceRunId: string | null
    sourceRunInputHash: string | null
    sourceRunContract: string
    decisionDate: string | null
    advancedPortfolioCount: number
    committedPortfolioCount: number
    uncommittedPortfolioCount: number
    orderPath: { required: number; complete: number; missing: string[] } | null
  } | null
  fsi1: {
    gate: 'ready' | 'blocked'
    reasons: string[]
    status: string | null
    runId: string | null
    runKey: string | null
    inputHash: string | null
    revision: number | null
    canonical: boolean | null
    blockedReasons: string[]
    disclosureReasons: string[]
  } | null
  blockedReasons: string[]
  nextActions: string[]
  permissionState: typeof permissionState
}

/**
 * The ONLY rejection that may promote a weekday to `non_trading_day`.
 *
 * This is the whole point of the probe. A timeout, a rate limit, an empty body, a non-positive
 * close or a provider error means the cycle FAILED TO LEARN whether the market traded, and
 * that must surface as `data_refresh_required` so the date is retried. Treating an unanswered
 * question as "the exchange was closed" would silently drop real trading days out of the
 * forward record, permanently and invisibly.
 */
const CONCLUSIVE_NO_SESSION_REASON = 'session_absent_from_provider_history'

/**
 * A stored canonical bar counts as covered when it exists, carries a positive close, and its
 * validation status is one the downstream consumers actually accept.
 *
 * `valid_with_warnings` is included on purpose. Both FSI-1's snapshot builder and FSI-2's
 * bar reader consume `closePrice` without filtering on status, and the warnings this writer
 * raises (`missing_open`, `missing_high`, …) do not touch the close. Excluding them would
 * mean the cycle refetches the same cell on every single run and never converges.
 */
const USABLE_VALIDATION_STATUSES = new Set(['valid', 'valid_with_warnings'])
const isUsableCanonicalBar = (row: { closePrice: number | null; validationStatus: string } | null | undefined): boolean =>
  Boolean(row) && USABLE_VALIDATION_STATUSES.has(row!.validationStatus) && Number.isFinite(row!.closePrice) && row!.closePrice! > 0

/**
 * The pre-write comparison for one canonical cell.
 *
 * Extracted as a pure function so the rule can be read, and tested, without a database:
 *
 *   no stored cell            -> write      nothing to disagree with
 *   stored hash absent        -> write      the row predates content hashing; it is not
 *                                        comparable, and a hash it does not carry can
 *                                        never be treated as agreement or as drift
 *   stored hash == fetched    -> reuse      identical content; do not touch the row
 *   stored hash != fetched    -> drift      two different contents claim one cell, and the
 *                                        system is not entitled to pick a winner
 */
export type CanonicalCellVerdict = 'write' | 'reuse' | 'drift'
export function compareCanonicalCell(
  stored: { contentHash: string | null },
  fetched: { rejectedReason: string | null; contentHash: string | null },
): CanonicalCellVerdict {
  if (fetched.rejectedReason || !fetched.contentHash) return 'write'
  if (!stored.contentHash) return 'write'
  return stored.contentHash === fetched.contentHash ? 'reuse' : 'drift'
}

const shanghaiDateKey = (now: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: C4_DAILY_CYCLE_TIMEZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const value = (type: string) => parts.find((item) => item.type === type)?.value || ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

const isWeekend = (dateKey: string) => {
  const weekday = new Date(`${dateKey}T00:00:00.000Z`).getUTCDay()
  return weekday === 0 || weekday === 6
}

let closureCache: Set<string> | null = null

/**
 * Locally KNOWN exchange closure dates, beyond Saturdays and Sundays.
 *
 * Absent or unreadable is treated as "unknown", never as "closed". An unknown weekday falls
 * through to the bounded conclusive probe instead of being suppressed on the strength of a
 * missing file, and the file never infers a date from a holiday rule — a wrong entry here
 * would suppress a real trading session, while an empty list can only cost one probe.
 */
export async function loadKnownCnMarketClosures(): Promise<Set<string>> {
  if (closureCache) return closureCache
  try {
    const parsed = JSON.parse(await readFile(CN_CLOSURE_PATH, 'utf8')) as { closedDates?: unknown }
    closureCache = new Set(
      (Array.isArray(parsed.closedDates) ? parsed.closedDates : [])
        .filter((entry): entry is string => typeof entry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry)),
    )
  } catch {
    closureCache = new Set()
  }
  return closureCache
}

const emptyAxis = (axis: C4DailyCycleAxis['axis'], expected: number): C4DailyCycleAxis => ({
  axis, expected, complete: 0, coverageRatio: 0, missing: [], invalid: [],
})

const settleAxis = (axis: C4DailyCycleAxis): C4DailyCycleAxis => ({
  ...axis,
  missing: axis.missing.slice(0, 200),
  invalid: axis.invalid.slice(0, 200),
  coverageRatio: axis.expected > 0 ? Number((axis.complete / axis.expected).toFixed(4)) : 0,
})

/**
 * The canonical cycle identity, derived on the server.
 *
 * The strategy id is part of the key and is deliberately NOT an input: a caller may narrow
 * the scope to an account or a basket, but it can never claim a different canonical identity
 * for the same scope and date, and it cannot make two different strategies collide either.
 */
export const cycleIdempotencyKey = (
  scope: { userId: string; accountKey: string; basketId?: string },
  tradeDate: string,
): string =>
  `c4-forward-daily-cycle:${C4_STRATEGY_ID}:${scope.userId}:${scope.accountKey}:${scope.basketId || ''}:${tradeDate}`

export class C4ForwardDailyCycleService {
  /** Injected so a test can evaluate a closed session without moving the wall clock. */
  constructor(
    private readonly clock: () => Date = () => new Date(),
    /** Test seam for the local closure calendar; production reads the config file. */
    private readonly knownClosures: () => Promise<Set<string>> = loadKnownCnMarketClosures,
  ) {}

  /**
   * Read-only. What would happen if the cycle ran right now, and why it would not.
   *
   * This never fetches and never writes. It is what the frontend renders so the trigger
   * button can be disabled with a concrete reason instead of a guess.
   */
  async readiness(rawInput: Partial<C4DailyCycleInput> = {}) {
    const now = this.clock()
    const today = shanghaiDateKey(now)
    const tradeDate = rawInput.tradeDate ?? today
    const schema = await this.detectSchema()

    const universe = schema.migrationReady ? await loadFrozenUniverse().catch(() => null) : null
    const symbols = universe?.universe.symbols ?? []
    const benchmarkSymbol = universe?.benchmark.famsSymbol ?? '000300.SH'
    const benchmarkDataVersion = universe?.benchmark.dataVersion ?? 'benchmark.price_index.v1'
    const signalDataVersion = universe?.signalBasis.dataVersion ?? 'canonical.qfq.v1'
    const cutoff = new Date(`${tradeDate}T00:00:00.000Z`)
    const finality = evaluateSessionFinality(tradeDate, now)
    const closures = await this.knownClosures()
    const locallyClosed = isWeekend(tradeDate) || closures.has(tradeDate)

    const [barRows, benchmarkRow] = await Promise.all([
      symbols.length > 0
        ? prisma.marketBarCanonical.findMany({
          where: {
            market: 'CN',
            timeframe: '1d',
            tradeDate: cutoff,
            OR: [
              // The signal series lives in the version C4 is configured to read, never in
              // the shared canonical store.
              { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: signalDataVersion },
              { symbol: { in: symbols }, adjustType: 'none', dataVersion: 'canonical.v1' },
            ],
          },
          select: { symbol: true, adjustType: true, closePrice: true, validationStatus: true },
        })
        : Promise.resolve([]),
      prisma.marketBarCanonical.findFirst({
        where: {
          symbol: benchmarkSymbol,
          market: 'CN',
          timeframe: '1d',
          adjustType: universe?.benchmark.adjustType ?? 'none',
          dataVersion: benchmarkDataVersion,
          tradeDate: cutoff,
        },
        select: { validationStatus: true, closePrice: true },
      }),
    ])

    const usableQfq = new Set(
      barRows.filter((row) => row.adjustType === 'qfq' && isUsableCanonicalBar(row)).map((row) => row.symbol),
    )
    const usableRaw = new Set(
      barRows.filter((row) => row.adjustType === 'none' && isUsableCanonicalBar(row)).map((row) => row.symbol),
    )
    const qfqMissing = symbols.filter((symbol) => !usableQfq.has(symbol))
    const rawMissing = symbols.filter((symbol) => !usableRaw.has(symbol))
    // A benchmark row that exists but is not usable does not settle the question either; it
    // still needs the probe, and the probe is what tells a holiday from a broken provider.
    const benchmarkUsable = isUsableCanonicalBar(benchmarkRow)

    let stage: C4DailyCycleStage
    if (!schema.migrationReady) stage = 'blocked'
    else if (finality !== 'complete') stage = 'before_close'
    else if (locallyClosed) stage = 'non_trading_day'
    else if (!benchmarkUsable) stage = 'data_refresh_required'
    else if (qfqMissing.length > 0 || rawMissing.length > 0) stage = 'data_refresh_required'
    else stage = 'ready'

    // "Can I start a bounded refresh?" is a DIFFERENT question from "is the data already
    // complete?". Missing cells are the reason the refresh exists, so they cannot disable the
    // trigger — only the session being unconfirmed, a closure, or the migration can.
    const triggerAllowed = schema.migrationReady && finality === 'complete' && !locallyClosed
    const pendingRefresh: string[] = []
    if (triggerAllowed) {
      if (!benchmarkUsable) pendingRefresh.push('benchmark')
      if (qfqMissing.length > 0) pendingRefresh.push(`qfq:${qfqMissing.length}`)
      if (rawMissing.length > 0) pendingRefresh.push(`raw:${rawMissing.length}`)
    }

    return {
      schemaVersion: 'fams.c4-forward-daily-cycle-readiness.v1',
      strategyId: C4_STRATEGY_ID,
      todayInShanghai: today,
      tradeDate,
      timezone: C4_DAILY_CYCLE_TIMEZONE,
      sessionFinality: finality,
      sessionFinalityRule: 'the CN close is treated as final 17:00 Asia/Shanghai',
      isWeekend: isWeekend(tradeDate),
      knownLocalClosure: closures.has(tradeDate),
      benchmarkPresentOnTradeDate: benchmarkUsable,
      universeSymbolCount: symbols.length,
      benchmarkSymbol,
      coverage: {
        qfq: { expected: symbols.length, complete: usableQfq.size, missingCount: qfqMissing.length, missing: qfqMissing.slice(0, 20) },
        raw: { expected: symbols.length, complete: usableRaw.size, missingCount: rawMissing.length, missing: rawMissing.slice(0, 20) },
        benchmark: { expected: 1, complete: benchmarkUsable ? 1 : 0 },
        tradeability: {
          expected: symbols.length,
          complete: 0,
          missingCount: symbols.length,
          note: 'formal tradeability is audited at run time; the provider set is closed and never inferred',
        },
      },
      stage,
      triggerAllowed,
      /** Axes this trigger would fetch. Empty means the day is already fully covered. */
      pendingRefresh,
      triggerBlockedReason: triggerAllowed ? null
        : !schema.migrationReady ? 'migration_required'
          : finality !== 'complete' ? 'session_not_closed_yet'
            : 'trade_date_is_not_a_confirmed_trading_session',
      migrationReady: schema.migrationReady,
      missingTables: schema.missingTables,
      blockedReasons: [
        ...(schema.migrationReady ? [] : ['migration_required']),
        ...(finality !== 'complete' ? ['session_not_closed'] : []),
        ...(isWeekend(tradeDate) ? ['calendar_weekend'] : []),
        ...(closures.has(tradeDate) ? ['calendar_known_closure'] : []),
        ...(!benchmarkUsable && finality === 'complete' && !locallyClosed ? ['benchmark_absent_or_unusable_on_trade_date'] : []),
        ...(qfqMissing.length > 0 ? [`qfq_missing:${qfqMissing.length}`] : []),
        ...(rawMissing.length > 0 ? [`raw_missing:${rawMissing.length}`] : []),
      ],
      permissionState,
    }
  }

  /**
   * Run the cycle for one trade date.
   *
   * Safe to call repeatedly, in three different ways:
   *   - the day is already FINISHED under the same identity -> the stored result is returned
   *     unchanged (`alreadyRecorded`), and the Operation is never rewritten;
   *   - a run is in flight -> `already_running` with the SAME operation reference;
   *   - a crashed run left an expired lease -> reclaimed and resumed from its first
   *     unfinished cell.
   *
   * `options.createdBy` is REQUIRED and comes from the trusted adapter, never from the
   * payload — see `C4_DAILY_CYCLE_CREATED_BY`.
   */
  async run(rawInput: unknown, options: { createdBy: C4DailyCycleCreatedBy }): Promise<C4ForwardDailyCycleResult> {
    const input = c4DailyCycleInputSchema.parse(rawInput)
    const createdBy = options.createdBy
    const now = this.clock()
    const today = shanghaiDateKey(now)
    const tradeDate = input.tradeDate ?? today
    const idempotencyKey = cycleIdempotencyKey(input, tradeDate)
    const finality = evaluateSessionFinality(tradeDate, now)

    const shell = (patch: Partial<C4ForwardDailyCycleResult>): C4ForwardDailyCycleResult => ({
      schemaVersion: 'fams.c4-forward-daily-cycle.v1',
      stage: 'blocked',
      tradeDate,
      timezone: C4_DAILY_CYCLE_TIMEZONE,
      strategyId: C4_STRATEGY_ID,
      cycleIdempotencyKey: idempotencyKey,
      sessionFinality: finality,
      runRef: null,
      operationId: null,
      idempotencyKey,
      createdBy,
      resumed: false,
      alreadyRecorded: false,
      providerFetchCount: 0,
      coverage: null,
      sessionProbe: null,
      refresh: {
        requiredUnits: 0, alreadySatisfiedUnits: 0, attemptedUnits: 0, writtenUnits: 0, reusedUnits: 0,
        rejectedUnits: 0, failedUnits: 0, driftUnits: 0, skippedByLedgerUnits: 0, failures: [],
      },
      previousTradingDate: null,
      fsi1Status: null,
      fsi2Status: null,
      fsi2: null,
      fsi1: null,
      blockedReasons: [],
      nextActions: [],
      permissionState,
      ...patch,
    })

    // --- step 1: precheck. Before this point nothing is fetched and nothing is written. ---
    const schema = await this.detectSchema()
    if (!schema.migrationReady) {
      return shell({
        stage: 'blocked',
        blockedReasons: ['migration_required', ...schema.missingTables.map((table) => `missing_table:${table}`)],
        nextActions: ['执行 FSI-1/FSI-2 迁移后重试'],
      })
    }
    if (finality !== 'complete') {
      return shell({
        stage: 'before_close',
        blockedReasons: ['session_not_closed'],
        nextActions: [`等待 ${tradeDate} 收盘确认窗口后重试（Asia/Shanghai 17:00）`],
      })
    }
    if (isWeekend(tradeDate)) {
      return shell({
        stage: 'non_trading_day',
        blockedReasons: ['calendar_weekend'],
        nextActions: ['改为最近一个真实交易日；系统不会把自然日当作交易日'],
      })
    }
    const closures = await this.knownClosures()
    if (closures.has(tradeDate)) {
      return shell({
        stage: 'non_trading_day',
        blockedReasons: ['calendar_known_closure'],
        nextActions: ['该日在本地权威休市日历中；零网络零写入，请选择下一个交易日'],
      })
    }

    // --- a finished day is returned, never re-decided and never downgraded -----------
    //
    // The check happens BEFORE the precheck chain and before the claim on purpose. Re-claiming
    // a completed Operation would set it back to `running`, which is exactly the "a repeat call
    // degraded a finished day" failure this replaces.
    const recorded = await this.reuseCompletedOperation({ input, idempotencyKey, shell })
    if (recorded) return recorded

    // --- claim the run ---------------------------------------------------------------
    const claim = await this.claimRun({ input, tradeDate, idempotencyKey, createdBy, now })
    if (claim.kind === 'already_running') {
      return shell({
        stage: 'already_running',
        operationId: claim.row.id,
        runRef: claim.row.id,
        blockedReasons: ['cycle_already_running_for_this_trade_date'],
        nextActions: ['等待当前日终闭环结束后查看结果；无需重复触发'],
      })
    }

    const { operation, leaseToken, leaseOwner, resumed } = claim
    const runRef = operation.id

    try {
      const universe = await loadFrozenUniverse()
      const benchmarkSymbol = universe.benchmark.famsSymbol
      const cutoff = new Date(`${tradeDate}T00:00:00.000Z`)

      // --- step 2: ONE bounded benchmark/session probe -------------------------------
      //
      // A missing local benchmark bar is an open question, not an answer. One probe is made
      // and only its outcome decides the stage. A final response that lists sessions and
      // omits this date is `non_trading_day`; anything else is `data_refresh_required`, so
      // the cycle is retried instead of looping, or quietly skipping a real session.
      const storedBenchmark = await prisma.marketBarCanonical.findFirst({
        where: {
          symbol: benchmarkSymbol,
          market: 'CN',
          timeframe: '1d',
          adjustType: universe.benchmark.adjustType,
          dataVersion: universe.benchmark.dataVersion,
          tradeDate: cutoff,
        },
        select: { closePrice: true, validationStatus: true },
      })
      let sessionProbe: C4ForwardDailyCycleResult['sessionProbe'] = isUsableCanonicalBar(storedBenchmark)
        ? { attempted: false, conclusive: true, reason: null, outcome: 'already_present_locally' }
        : { attempted: true, conclusive: false, reason: null, outcome: 'provider_failure' }
      let probeFetchCount = 0

      if (!isUsableCanonicalBar(storedBenchmark)) {
        const probe = await this.probeBenchmarkSession({
          benchmarkSymbol, tradeDate, now, lookbackDays: input.lookbackDays,
        })
        probeFetchCount = probe.fetchedFromNetwork ? 1 : 0
        if (probe.outcome !== 'session_confirmed') {
          const result = shell({
            stage: probe.outcome === 'no_session' ? 'non_trading_day' : 'data_refresh_required',
            operationId: operation.id,
            runRef,
            resumed,
            providerFetchCount: probeFetchCount,
            sessionProbe: {
              attempted: true,
              conclusive: probe.outcome === 'no_session',
              reason: probe.reason,
              outcome: probe.outcome,
            },
            blockedReasons: probe.outcome === 'no_session'
              ? ['benchmark_absent_on_trade_date_confirmed_by_provider']
              : ['benchmark_probe_inconclusive', probe.reason].filter(Boolean) as string[],
            nextActions: probe.outcome === 'no_session'
              ? ['provider 的终局响应确认该日无沪深300 bar：目标日不是已确认真实交易日；请选择下一个交易日']
              : ['按同一幂等键退避后重试；在 provider 给出终局响应前不会判定休市'],
          })
          await this.finish(operation.id, leaseToken, 'partial', result)
          return result
        }
        sessionProbe = { attempted: true, conclusive: true, reason: null, outcome: 'session_confirmed' }
        await this.recordUnit(operation.id, `bar:${benchmarkSymbol}:benchmark:${tradeDate}`, {
          status: 'completed',
          output: { written: true, provider: probe.provider },
          metrics: { contentHash: probe.contentHash, probe: true },
        })
      }

      // --- step 3: bounded incremental refresh ---------------------------------------
      await this.heartbeat(operation.id, leaseToken, 55, '增量刷新冻结股票池行情')
      const refresh = await this.refreshUnits({
        operationId: operation.id,
        tradeDate,
        now,
        concurrency: input.concurrency,
        lookbackDays: input.lookbackDays,
        ensureLease: () => this.heartbeat(operation.id, leaseToken, 65, '增量刷新冻结股票池行情'),
      })

      // Formal tradeability is never inferred here. It is only ever asked of the security
      // status service that already owns the formal provider adapters, and only on request.
      if (input.refreshTradeability) {
        await securityStatusService
          .upsertTushareTradingStatus(universe.universe.symbols, tradeDate)
          .catch(() => undefined)
      }

      // --- step 4: the four axes are counted independently on their own keys ----------
      const coverage = await this.auditCoverage(universe, tradeDate)
      const previousTradingDate = await this.previousSession(
        benchmarkSymbol,
        universe.benchmark.dataVersion,
        tradeDate,
      )

      const fsi1Gate = this.decideFsi1Gate(coverage)
      const fsi2Decision = await this.decideFsi2Gate({
        input, universe, tradeDate, previousTradingDate, coverage,
      })

      // --- step 5: FSI-2 first, so the ledger can never consume today's own signal -----
      let fsi2 = fsi2Decision.summary
      if (fsi2Decision.gate === 'ready' && previousTradingDate) {
        await this.heartbeat(operation.id, leaseToken, 75, '推进 FSI-2 虚拟账本')
        const advanced = await c4ForwardVirtualLedgerService.advance({
          userId: input.userId,
          accountKey: input.accountKey,
          basketId: input.basketId,
          executionDate: tradeDate,
          // Deterministic on purpose: a repeat or a concurrent call joins the same result
          // rather than running the ledger twice.
          advanceKey: `fsi3-cycle:${C4_STRATEGY_ID}:${tradeDate}`,
        }, { now })
        fsi2 = {
          ...fsi2,
          status: advanced.status,
          sourceRunId: advanced.sourceRunId,
          sourceRunInputHash: advanced.sourceRunInputHash,
          sourceRunContract: advanced.sourceRunContract,
          decisionDate: advanced.decisionDate,
          advancedPortfolioCount: advanced.advancedPortfolioCount,
          committedPortfolioCount: advanced.committedPortfolioCount,
          uncommittedPortfolioCount: advanced.uncommittedPortfolioCount,
          reasons: [...new Set([...fsi2.reasons, ...advanced.blockedReasons])].sort(),
        }
        if (advanced.status === 'blocked' || advanced.status === 'rejected') fsi2 = { ...fsi2, gate: 'blocked' }
        // A portfolio that computed but was not committed has left evidence, not state. That
        // evidence goes to OperationTask so the block is auditable and retryable once the
        // data lands, and so no `(portfolioId, tradingDate)` NAV key has been consumed.
        await this.recordFsi2Evidence(operation.id, advanced.portfolios)
      }

      // --- step 6: today's FSI-1, only if its own gate is satisfied -------------------
      let fsi1: NonNullable<C4ForwardDailyCycleResult['fsi1']> = fsi1Gate.summary
      if (fsi1Gate.gate === 'ready') {
        await this.heartbeat(operation.id, leaseToken, 90, '生成当日 FSI-1 决策')
        fsi1 = await this.produceFsi1Revision({ input, tradeDate })
      }

      // --- step 7: one stage, one set of reasons, one next action --------------------
      const stage = this.resolveStage({ coverage, fsi1, fsi2, refresh: refresh.summary })
      const blockedReasons = [
        ...(fsi1.gate === 'blocked' ? fsi1.reasons : []),
        ...(fsi1.status && fsi1.status !== 'completed' ? [`fsi1_${fsi1.status}`] : []),
        ...(fsi1.canonical === false ? ['blocked_data_drift'] : []),
        ...(fsi2 && fsi2.gate === 'blocked' ? ['fsi2_blocked', ...fsi2.reasons] : []),
        ...(refresh.summary.driftUnits > 0 ? [`blocked_data_drift:${refresh.summary.driftUnits}_units`] : []),
      ]

      const result = shell({
        stage,
        operationId: operation.id,
        runRef,
        resumed,
        providerFetchCount: probeFetchCount + refresh.providerFetchCount,
        coverage,
        sessionProbe,
        refresh: refresh.summary,
        previousTradingDate,
        fsi2,
        fsi1,
        fsi1Status: fsi1.status,
        fsi2Status: fsi2.status,
        blockedReasons: [...new Set(blockedReasons)],
        nextActions: nextActionsFor(stage, fsi1, fsi2, coverage, refresh.summary),
      })
      await this.finish(operation.id, leaseToken, stage === 'completed' ? 'completed' : 'partial', result)
      return result
    } catch (error) {
      // The lease went to another runner. This process stops writing at the next check and
      // reports; it must NOT mark the operation failed, because the operation is no longer
      // its own to finish.
      if (error instanceof C4CycleLeaseLostError) {
        return shell({
          stage: 'already_running',
          operationId: operation.id,
          runRef,
          resumed,
          blockedReasons: ['cycle_lease_lost_to_another_runner'],
          nextActions: ['本进程的租约已被另一个运行者接管，已停止后续写入；请查看该 operation 的当前持有者与结果'],
        })
      }
      const message = error instanceof Error ? error.message : String(error)
      await prisma.operation.updateMany({
        where: { id: operation.id, leaseOwner, leaseToken },
        data: {
          status: 'failed',
          completedAt: new Date(),
          errorSummary: message,
          errorJson: JSON.stringify({ message }),
          leaseOwner: null, leaseToken: null, leaseExpiresAt: null,
        },
      }).catch(() => undefined)
      throw error
    } finally {
      await prisma.operation.updateMany({
        where: { id: operation.id, leaseOwner, leaseToken },
        data: { leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: new Date() },
      }).catch(() => undefined)
    }
  }

  // ---------------------------------------------------------------------------
  // Schema / claim
  // ---------------------------------------------------------------------------

  private async detectSchema() {
    const tables = [
      'ForwardShadowRun', 'ForwardShadowObservation', 'ForwardShadowPortfolio',
      'ForwardShadowVirtualExecution', 'ForwardShadowNavSnapshot',
    ]
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${tables.map(() => '?').join(',')})`,
      ...tables,
    ).catch(() => [] as Array<{ name: string }>)
    const found = new Set(rows.map((row) => row.name))
    const missingTables = tables.filter((name) => !found.has(name))
    return { migrationReady: missingTables.length === 0, missingTables }
  }

  /**
   * Return the stored result of an already-FINISHED day, or null when there is nothing to reuse.
   *
   * Three questions, all mechanical:
   *   is there a `completed` Operation for this exact canonical identity?
   *   does the decision input hash still match the one it was decided from?
   *   is the previous session's canonical source still the same decision?
   *
   * All three yes -> the stored result is returned with `alreadyRecorded`, and NOTHING is
   * written: not the Operation, not the audit rows, not the market cells. Any mismatch is
   * `blocked_data_drift` rather than a re-decision, because a finished day that no longer
   * matches its inputs is a fact about the DATA, not a request to try again.
   */
  private async reuseCompletedOperation(params: {
    input: C4DailyCycleInput
    idempotencyKey: string
    shell: (patch: Partial<C4ForwardDailyCycleResult>) => C4ForwardDailyCycleResult
  }): Promise<C4ForwardDailyCycleResult | null> {
    const { input, idempotencyKey, shell } = params
    const row = await prisma.operation.findFirst({
      where: { type: C4_DAILY_CYCLE_OPERATION_TYPE, idempotencyKey, status: 'completed' },
      orderBy: { completedAt: 'desc' },
      select: { id: true, resultJson: true },
    })
    if (!row?.resultJson) return null
    let stored: C4ForwardDailyCycleResult
    try {
      stored = JSON.parse(row.resultJson) as C4ForwardDailyCycleResult
    } catch {
      return null
    }
    if (stored?.schemaVersion !== 'fams.c4-forward-daily-cycle.v1') return null

    const identity = await this.storedIdentityMismatches(input, stored)
    if (identity.reasons.length > 0) {
      // The stored verdict is NOT downgraded to `partial` and NOT rewritten. It is reported as
      // blocked, because a completed day whose inputs or sources no longer match its record is
      // exactly the situation a human has to resolve — not one to paper over with a `partial`.
      // `fsi1.canonical` becomes false ONLY when today's own canonical answer is the thing that
      // broke; a change in the previous session's source says nothing about today's revision.
      const fsi1 = stored.fsi1 && identity.todayCanonicalBroken
        ? { ...stored.fsi1, canonical: false as const }
        : stored.fsi1 ?? null
      return shell({
        stage: 'blocked',
        operationId: row.id,
        runRef: row.id,
        fsi1,
        fsi2: stored.fsi2 ?? null,
        fsi1Status: stored.fsi1Status ?? null,
        fsi2Status: stored.fsi2Status ?? null,
        blockedReasons: ['blocked_data_drift', ...identity.reasons],
        nextActions: ['该交易日的闭环已完成，但其决策输入身份与当前数据不再一致；已完成记录不会被覆盖或降级，请人工确认应以哪一组输入为准'],
      })
    }
    // `createdBy` stays the stored one: it is the audit record of WHO ran the day, and a later
    // caller does not get to relabel it.
    return { ...stored, resumed: false, alreadyRecorded: true }
  }

  /** The identity checks that decide whether a finished day may simply be returned. */
  private async storedIdentityMismatches(
    input: C4DailyCycleInput,
    stored: C4ForwardDailyCycleResult,
  ): Promise<{ reasons: string[]; todayCanonicalBroken: boolean }> {
    const mismatches: string[] = []
    let todayCanonicalBroken = false
    // 1. today's decision inputs: the same economic input must produce the same decision.
    if (stored.fsi1?.inputHash) {
      const { decisionInputHash } = await c4ForwardShadowRunService.decisionInputHash({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: stored.tradeDate,
      })
      if (decisionInputHash !== stored.fsi1.inputHash) {
        mismatches.push(`decision_input_hash_changed:${stored.fsi1.inputHash}->${decisionInputHash}`)
      }
    }
    // 2. the previous session's canonical source FSI-2 was bound to.
    //
    //    This runs even when the stored answer recorded NO source, because "there was no
    //    completed previous decision" is itself an answer about the world. Once that day's
    //    decision completes, the stored verdict ("FSI-2 could not advance") is no longer what
    //    the facts say, and returning it as `alreadyRecorded` would be a false record.
    if (stored.fsi2?.decisionDate) {
      const canonical = await resolveCanonicalCompletedRun({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: stored.fsi2.decisionDate,
      })
      const date = stored.fsi2.decisionDate
      const hadSource = Boolean(stored.fsi2.sourceRunId)
      if (!hadSource) {
        // The stored answer was "there was no completed previous decision". That stays true
        // only while it is still true; a decision completing afterwards invalidates it.
        if (canonical.status === 'canonical') mismatches.push(`source_decision_appeared:${date}:${canonical.canonical?.id}`)
        else if (canonical.status === 'drift') mismatches.push(`source_decision_canonical_unresolved:${date}:drift`)
      } else if (canonical.status !== 'canonical') {
        mismatches.push(`source_decision_canonical_unresolved:${date}:${canonical.status}`)
      } else if (canonical.canonical?.id !== stored.fsi2.sourceRunId) {
        mismatches.push(`source_decision_run_changed:${date}:${stored.fsi2.sourceRunId}->${canonical.canonical?.id ?? 'none'}`)
      } else if (canonical.canonical?.inputHash !== stored.fsi2.sourceRunInputHash) {
        mismatches.push(`source_decision_input_hash_changed:${date}`)
      }
    }
    // 3. today's OWN canonical answer. A second completed revision with a different input hash
    //    appearing later does not make the stored one wrong, but it does mean there is no
    //    canonical answer for today any more — and a stored `canonical: true` would then be a
    //    claim the system can no longer make.
    if (stored.fsi1?.runId) {
      const canonical = await resolveCanonicalCompletedRun({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: stored.tradeDate,
      })
      if (canonical.status !== 'canonical') {
        todayCanonicalBroken = true
        mismatches.push(`today_canonical_unresolved:${stored.tradeDate}:${canonical.status}`)
      } else if (canonical.canonical?.id !== stored.fsi1.runId) {
        todayCanonicalBroken = true
        mismatches.push(`today_canonical_run_changed:${stored.tradeDate}:${stored.fsi1.runId}->${canonical.canonical?.id ?? 'none'}`)
      }
    }
    return { reasons: mismatches, todayCanonicalBroken }
  }

  /**
   * Create the cycle's Operation, or take the lease on the one that already exists.
   *
   * The create carries the lease, so there is no window in which a concurrent second caller
   * could claim a fresh row and duplicate its fetches. That caller instead gets
   * `already_running` with the SAME run reference. A crashed run leaves an expired lease that
   * the next caller reclaims and resumes from its first unfinished cell.
   */
  private async claimRun(params: {
    input: C4DailyCycleInput
    tradeDate: string
    idempotencyKey: string
    createdBy: C4DailyCycleCreatedBy
    now: Date
  }): Promise<
    | { kind: 'claimed'; operation: { id: string }; leaseToken: string; leaseOwner: string; resumed: boolean }
    | { kind: 'already_running'; row: { id: string } }
  > {
    const { input, tradeDate, idempotencyKey, createdBy, now } = params
    const leaseOwner = `c4-forward-daily-cycle:${process.pid}:${randomUUID()}`
    const leaseToken = randomUUID()
    const leaseExpiresAt = new Date(now.getTime() + C4_DAILY_CYCLE_LEASE_MS)
    const inputJson = JSON.stringify({
      userId: input.userId,
      accountKey: input.accountKey,
      basketId: input.basketId,
      strategyId: C4_STRATEGY_ID,
      tradeDate,
      concurrency: input.concurrency,
      lookbackDays: input.lookbackDays,
      refreshTradeability: input.refreshTradeability,
      stageContract: C4_DAILY_CYCLE_STAGES,
    })

    let row: { id: string; startedAt: Date | null; progressPct: number | null } | null = null
    try {
      const created = await prisma.operation.create({
        data: {
          userId: input.userId,
          type: C4_DAILY_CYCLE_OPERATION_TYPE,
          status: 'running',
          createdBy,
          idempotencyKey,
          inputJson,
          startedAt: now,
          progressPct: 1,
          progressMessage: '日终闭环进行中',
          leaseOwner,
          leaseToken,
          leaseExpiresAt,
          heartbeatAt: now,
        },
      })
      return { kind: 'claimed', operation: created, leaseToken, leaseOwner, resumed: false }
    } catch (error: any) {
      if (error?.code !== 'P2002') throw error
      row = await prisma.operation.findFirst({
        where: { type: C4_DAILY_CYCLE_OPERATION_TYPE, idempotencyKey },
        orderBy: { requestedAt: 'desc' },
        select: { id: true, startedAt: true, progressPct: true },
      })
      if (!row) throw error
    }

    // Resume only when no live lease is held on it AND the operation has not already
    // finished. A `completed` row is a finished day: re-claiming it would put a settled
    // record back into `running` and let a repeat call rewrite settled history.
    const claimed = await prisma.operation.updateMany({
      where: {
        id: row.id,
        cancelRequested: false,
        status: { notIn: ['cancelled', 'cancelling', 'completed'] },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }],
      },
      data: {
        status: 'running',
        startedAt: row.startedAt ?? now,
        progressPct: Math.min(50, row.progressPct ?? 0),
        progressMessage: '日终闭环续跑中',
        leaseOwner,
        leaseToken,
        leaseExpiresAt,
        heartbeatAt: now,
      },
    })
    if (claimed.count === 0) return { kind: 'already_running', row }
    return { kind: 'claimed', operation: { id: row.id }, leaseToken, leaseOwner, resumed: true }
  }

  /**
   * Renew the lease with a compare-and-set on the lease token, and push the expiry out.
   *
   * The CAS is the whole point. A heartbeat that only wrote `heartbeatAt` would let a run whose
   * lease had already been taken over keep going and believe it still owned the operation —
   * two runners writing the same cells. When the CAS matches nothing, this runner has lost the
   * operation and must stop at its next check rather than keep writing into it.
   *
   * The clock is the injected one, like everywhere else in this service, so a test can state a
   * lease window in the same frame the run uses.
   */
  private async heartbeat(operationId: string, leaseToken: string, progressPct: number, progressMessage: string) {
    const now = this.clock()
    const renewed = await prisma.operation.updateMany({
      where: { id: operationId, leaseToken },
      data: {
        progressPct,
        progressMessage,
        heartbeatAt: now,
        leaseExpiresAt: new Date(now.getTime() + C4_DAILY_CYCLE_LEASE_MS),
      },
    })
    if (renewed.count === 0) throw new C4CycleLeaseLostError(operationId)
  }

  private async finish(
    operationId: string,
    leaseToken: string,
    status: 'completed' | 'partial',
    result: C4ForwardDailyCycleResult,
  ) {
    await prisma.operation.updateMany({
      where: { id: operationId, leaseToken },
      data: {
        status,
        completedAt: new Date(),
        progressPct: 100,
        progressCurrent: 100,
        progressTotal: 100,
        progressMessage: `日终闭环 ${result.stage}`,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: new Date(),
        resultJson: JSON.stringify(result),
      },
    })
  }

  // ---------------------------------------------------------------------------
  // Step 2 — the one bounded benchmark/session probe
  // ---------------------------------------------------------------------------

  /**
   * Ask the benchmark provider exactly once whether the target date traded.
   *
   * The distinction this method exists to make:
   *
   *   session_absent_from_provider_history   a FINAL response listing sessions, with this
   *                                           date among none of them  ->  no session
   *   anything else                          timeout, rate limit, provider error, an empty
   *                                           body, a non-positive close, or an adjustment
   *                                           mismatch               ->  we did not learn
   *
   * Only the first becomes `non_trading_day`. The second stays retryable, because calling an
   * unanswered question "the market was closed" would silently drop real trading days out of
   * the forward record forever.
   */
  private async probeBenchmarkSession(params: {
    benchmarkSymbol: string
    tradeDate: string
    now: Date
    lookbackDays: number
  }) {
    const { benchmarkSymbol, tradeDate, now, lookbackDays } = params
    let fetchedFromNetwork = false
    let provider: string | null = null
    let history: Array<{ date: string; close: number }> = []
    try {
      const fetched = await marketBarCacheService.fetchBenchmarkDailyBars(benchmarkSymbol, lookbackDays)
      fetchedFromNetwork = fetched.fetchedFromNetwork
      provider = fetched.selectedProvider ?? null
      history = fetched.history as Array<{ date: string; close: number }>
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        outcome: 'provider_failure' as const,
        reason: /timeout|timed out/i.test(message) ? 'benchmark_probe_provider_timeout' : 'benchmark_probe_provider_error',
        written: false, contentHash: null, fetchedFromNetwork, provider,
      }
    }
    if (!Array.isArray(history) || history.length === 0) {
      return {
        outcome: 'provider_failure' as const, reason: 'benchmark_probe_empty_reply',
        written: false, contentHash: null, fetchedFromNetwork, provider,
      }
    }

    const prepared = marketBarCacheService.computeCanonicalSessionBarHash({
      symbol: benchmarkSymbol, basis: 'benchmark', tradeDate, history: history as never, provider, now,
    })
    if (prepared.rejectedReason === CONCLUSIVE_NO_SESSION_REASON) {
      return {
        outcome: 'no_session' as const, reason: prepared.rejectedReason,
        written: false, contentHash: null, fetchedFromNetwork, provider,
      }
    }
    if (prepared.rejectedReason) {
      return {
        outcome: 'provider_failure' as const, reason: prepared.rejectedReason,
        written: false, contentHash: null, fetchedFromNetwork, provider,
      }
    }

    const written = await marketBarCacheService.writeCanonicalSessionBar({
      symbol: benchmarkSymbol, basis: 'benchmark', tradeDate, history: history as never, provider, now,
    })
    return {
      outcome: 'session_confirmed' as const, reason: null,
      written: written.written, contentHash: written.contentHash, fetchedFromNetwork, provider,
    }
  }

  // ---------------------------------------------------------------------------
  // Step 3 — bounded incremental refresh
  // ---------------------------------------------------------------------------

  private async completedUnitKeys(operationId: string) {
    const tasks = await prisma.operationTask.findMany({
      where: { operationId, status: 'completed' },
      select: { idempotencyKey: true },
    })
    return new Set(tasks.map((task) => task.idempotencyKey).filter((key): key is string => Boolean(key)))
  }

  /**
   * Record one refresh unit.
   *
   * The unique `(operationId, idempotencyKey)` is what makes a resumed run skip a unit whose
   * provider fetch already succeeded. The unit is one symbol+basis+date cell, so a retry
   * after an interruption never re-fetches a cell that is already stored.
   */
  private async recordUnit(
    operationId: string,
    unitKey: string,
    patch: { status: string; output?: unknown; reason?: string | null; metrics?: Record<string, unknown> },
  ) {
    const payload = {
      status: patch.status,
      outputJson: JSON.stringify(patch.output ?? {}),
      warningsJson: JSON.stringify(patch.reason ? [patch.reason] : []),
      metricsJson: JSON.stringify(patch.metrics ?? {}),
      completedAt: new Date(),
    }
    await prisma.operationTask.upsert({
      where: { operationId_idempotencyKey: { operationId, idempotencyKey: unitKey } },
      create: { operationId, name: unitKey, taskType: 'c4_forward_daily_bar', idempotencyKey: unitKey, ...payload },
      update: payload,
    })
  }

  /**
   * Persist the failure evidence of an uncommitted FSI-2 portfolio.
   *
   * The portfolio wrote nothing — no execution row, no NAV snapshot, no `stateAsOf` move — so
   * this OperationTask is the only durable record of why. Keeping it under the cycle
   * operation makes a retry after the data lands auditable against the exact blocked intents,
   * while the final unique keys stay free.
   */
  private async recordFsi2Evidence(operationId: string, portfolios: Array<Record<string, unknown>>) {
    for (const portfolio of portfolios) {
      if (portfolio.committed !== false) continue
      const key = `fsi2-evidence:${String(portfolio.candidateId)}:${String(portfolio.costScenarioBps)}`
      const reasons = Array.isArray(portfolio.blockedReasons) ? (portfolio.blockedReasons as string[]) : []
      const payload = {
        status: 'failed',
        outputJson: JSON.stringify({ committed: false, ...portfolio }),
        warningsJson: JSON.stringify(reasons),
        completedAt: new Date(),
      }
      await prisma.operationTask.upsert({
        where: { operationId_idempotencyKey: { operationId, idempotencyKey: key } },
        create: { operationId, name: key, taskType: 'c4_forward_daily_fsi2_evidence', idempotencyKey: key, ...payload },
        update: payload,
      })
    }
  }

  private async refreshUnits(params: {
    operationId: string
    tradeDate: string
    now: Date
    concurrency: number
    lookbackDays: number
    /**
     * Re-assert the lease. Throws `C4CycleLeaseLostError` the moment another runner owns the
     * operation, which aborts the refresh before the next cell is written.
     */
    ensureLease: () => Promise<void>
  }) {
    const universe = await loadFrozenUniverse()
    const symbols = universe.universe.symbols
    const benchmarkSymbol = universe.benchmark.famsSymbol
    const cutoff = new Date(`${params.tradeDate}T00:00:00.000Z`)

    const units: Array<{ key: string; symbol: string; basis: CanonicalBarBasis }> = [
      ...symbols.flatMap((symbol) => ([
        { key: `bar:${symbol}:qfq:${params.tradeDate}`, symbol, basis: 'qfq' as const },
        { key: `bar:${symbol}:raw:${params.tradeDate}`, symbol, basis: 'raw' as const },
      ])),
      { key: `bar:${benchmarkSymbol}:benchmark:${params.tradeDate}`, symbol: benchmarkSymbol, basis: 'benchmark' as const },
    ]

    // Only what is not already a usable fact on this exact session is fetched. A cell that
    // already succeeded is never force-refreshed, so re-asking the cycle cannot rewrite a
    // good fact just because it was asked again.
    const existing = await prisma.marketBarCanonical.findMany({
      where: {
        market: 'CN',
        timeframe: '1d',
        tradeDate: cutoff,
        OR: [
          // The signal series lives in the version C4 is configured to read, never in the
          // shared canonical store.
          { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: universe.signalBasis.dataVersion },
          { symbol: { in: symbols }, adjustType: 'none', dataVersion: 'canonical.v1' },
          { symbol: benchmarkSymbol, adjustType: universe.benchmark.adjustType, dataVersion: universe.benchmark.dataVersion },
        ],
      },
      select: { symbol: true, dataVersion: true, closePrice: true, validationStatus: true },
    })
    const satisfied = new Set(
      existing.filter(isUsableCanonicalBar).map((row) => `${row.symbol}:${row.dataVersion}`),
    )
    // A qfq unit is satisfied by a row in the version C4 is CONFIGURED to read. Taking the
    // global contract constant here would make every qfq cell look unsatisfied the moment
    // the signal series moves to its own store, and the cycle would silently re-fetch it.
    const dataVersionFor = (basis: CanonicalBarBasis) =>
      (basis === 'qfq' ? universe.signalBasis.dataVersion : CANONICAL_BAR_BASIS_CONTRACT[basis].dataVersion)

    const alreadyDone = await this.completedUnitKeys(params.operationId)
    const pending = units.filter((unit) => !satisfied.has(`${unit.symbol}:${dataVersionFor(unit.basis)}`))
    const requiredUnits = pending.length
    const alreadySatisfiedUnits = units.length - requiredUnits
    // A unit recorded complete in this operation is not re-fetched WHILE ITS CELL IS STILL
    // THERE. The task log is evidence that a cell was written once; it is not proof that the
    // row still exists. If the row is gone the data was changed from outside, and skipping it
    // would let a deleted cell stay deleted behind a green audit trail.
    const resumedUnits = units.filter((unit) => alreadyDone.has(unit.key) && satisfied.has(`${unit.symbol}:${dataVersionFor(unit.basis)}`))

    let providerFetchCount = 0
    let writtenUnits = 0
    let reusedUnits = 0
    let rejectedUnits = 0
    let failedUnits = 0
    let driftUnits = 0
    let skippedByLedgerUnits = 0
    const failures: Array<{ unit: string; reason: string; retryable: boolean; detail?: string }> = []

    /**
     * Fetches run in parallel; the short canonical-bar write that follows runs serialized.
     * Overlapping network calls are where the wall-clock win is, and a database that
     * serialises writers (SQLite, a small pool) gains nothing from four simultaneous
     * upserts — it just loses cells to lock timeouts that look like provider faults.
     */
    let persistChain: Promise<unknown> = Promise.resolve()
    let writesSinceLeaseCheck = 0
    const persist = <T>(job: () => Promise<T>): Promise<T> => {
      const guarded = async () => {
        // The lease is re-asserted on a bounded cadence rather than once per cell: a
        // heartbeat per unit would double the write traffic, but checking nothing would let
        // a taken-over operation keep writing under a lease it no longer holds.
        writesSinceLeaseCheck += 1
        if (writesSinceLeaseCheck >= C4_DAILY_CYCLE_LEASE_CHECK_EVERY) {
          writesSinceLeaseCheck = 0
          await params.ensureLease()
        }
        return job()
      }
      const next = persistChain.then(guarded, guarded)
      persistChain = next.then(() => undefined, () => undefined)
      return next
    }

    const runUnit = async (unit: { key: string; symbol: string; basis: CanonicalBarBasis }) => {
      // --- fetch (parallel) -----------------------------------------------------------
      let fetched: Awaited<ReturnType<typeof marketBarCacheService.fetchBasisDailyBars>>
      try {
        fetched = unit.basis === 'benchmark'
          ? await marketBarCacheService.fetchBenchmarkDailyBars(unit.symbol, params.lookbackDays)
          : await marketBarCacheService.fetchBasisDailyBars(unit.symbol, unit.basis, params.lookbackDays)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        failedUnits += 1
        failures.push({
          unit: unit.key,
          reason: /timeout|timed out/i.test(message) ? 'provider_timeout' : 'provider_error',
          retryable: true,
          // The raw text is kept so an operator can see WHICH provider failed; the
          // category alone cannot tell a slow provider from a rejected request.
          detail: message.slice(0, 200),
        })
        await persist(() => this.recordUnit(params.operationId, unit.key, { status: 'failed', reason: message.slice(0, 200) }))
        return
      }
      if (fetched.fetchedFromNetwork) providerFetchCount += 1

      // --- decide and store (serialized) ------------------------------------------------
      try {
        // The drift gate, evaluated BEFORE anything is written. Identical content is reused
        // untouched; different content is reported as `blocked_data_drift` and the stored row
        // is left exactly as it was. Nothing is deleted, and nothing already successful is
        // overwritten on a guess.
        const prepared = marketBarCacheService.computeCanonicalSessionBarHash({
          symbol: unit.symbol, basis: unit.basis, tradeDate: params.tradeDate,
          history: fetched.history, provider: fetched.selectedProvider, now: params.now,
        })
        const stored = await marketBarCacheService.readCanonicalSessionBarHash({
          symbol: unit.symbol, basis: unit.basis, tradeDate: params.tradeDate,
        })
        const verdict = compareCanonicalCell(stored, prepared)

        if (verdict === 'drift') {
          await persist(async () => {
            driftUnits += 1
            failures.push({ unit: unit.key, reason: 'blocked_data_drift', retryable: false })
            await this.recordUnit(params.operationId, unit.key, {
              status: 'failed',
              reason: 'blocked_data_drift',
              metrics: { storedContentHash: stored.contentHash, fetchedContentHash: prepared.contentHash },
            })
          })
          return
        }
        if (verdict === 'reuse') {
          await persist(async () => {
            reusedUnits += 1
            await this.recordUnit(params.operationId, unit.key, {
              status: 'completed',
              output: { written: false, reused: true },
              metrics: { contentHash: prepared.contentHash },
            })
          })
          return
        }
        if (prepared.rejectedReason) {
          await persist(async () => {
            rejectedUnits += 1
            failures.push({ unit: unit.key, reason: prepared.rejectedReason!, retryable: isRetryableRejection(prepared.rejectedReason!) })
            await this.recordUnit(params.operationId, unit.key, { status: 'failed', reason: prepared.rejectedReason! })
          })
          return
        }

        await persist(async () => {
          const written = await marketBarCacheService.writeCanonicalSessionBar({
            symbol: unit.symbol, basis: unit.basis, tradeDate: params.tradeDate,
            history: fetched.history, provider: fetched.selectedProvider, now: params.now,
            // A qfq refresh is a SIGNAL fact: it goes to the configured C4 signal version.
            ...(unit.basis === 'qfq' ? { dataVersion: universe.signalBasis.dataVersion } : {}),
          })
          if (!written.written) {
            rejectedUnits += 1
            failures.push({
              unit: unit.key,
              reason: written.rejectedReason ?? 'rejected',
              retryable: isRetryableRejection(written.rejectedReason),
            })
            await this.recordUnit(params.operationId, unit.key, { status: 'failed', reason: written.rejectedReason })
            return
          }
          writtenUnits += 1
          await this.recordUnit(params.operationId, unit.key, {
            status: 'completed',
            output: written,
            metrics: {
              provider: written.provider,
              bars: fetched.history.length,
              contentHash: written.contentHash,
            },
          })
        })
      } catch (error) {
        // Storage, not the provider. Reporting this as a provider fault would send an
        // operator to re-fetch a cell that was never the problem.
        const message = error instanceof Error ? error.message : String(error)
        failedUnits += 1
        failures.push({ unit: unit.key, reason: 'storage_error', retryable: true, detail: message.slice(0, 200) })
        await persist(() => this.recordUnit(params.operationId, unit.key, { status: 'failed', reason: `storage_error:${message.slice(0, 160)}` })
          .catch(() => undefined))
      }
    }

    // Bounded parallelism: a slow provider delays only its own cells. One failed cell never
    // rolls back, and never poisons a sibling that already succeeded.
    skippedByLedgerUnits = resumedUnits.length

    const queue = [...pending]
    const workerCount = Math.max(1, Math.min(params.concurrency, queue.length))
    await Promise.all(Array.from({ length: workerCount }, async () => {
      for (;;) {
        const unit = queue.shift()
        if (!unit) return
        await runUnit(unit)
      }
    }))

    return {
      providerFetchCount,
      summary: {
        requiredUnits, alreadySatisfiedUnits,
        attemptedUnits: writtenUnits + reusedUnits + rejectedUnits + failedUnits + driftUnits,
        writtenUnits, reusedUnits, rejectedUnits, failedUnits, driftUnits, skippedByLedgerUnits,
        failures: failures.slice(0, 100),
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Step 4 — per-axis coverage audit
  // ---------------------------------------------------------------------------

  private async auditCoverage(universe: Awaited<ReturnType<typeof loadFrozenUniverse>>, tradeDate: string) {
    const symbols = universe.universe.symbols
    const cutoff = new Date(`${tradeDate}T00:00:00.000Z`)
    const [barRows, benchmarkRow, tradeabilityRows] = await Promise.all([
      prisma.marketBarCanonical.findMany({
        where: {
          market: 'CN', timeframe: '1d', tradeDate: cutoff,
        OR: [
          // The signal series lives in the version C4 is configured to read, never in the
          // shared canonical store.
          { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: universe.signalBasis.dataVersion },
          { symbol: { in: symbols }, adjustType: 'none', dataVersion: 'canonical.v1' },
        ],
        },
        select: { symbol: true, adjustType: true, closePrice: true, validationStatus: true },
      }),
      prisma.marketBarCanonical.findFirst({
      where: {
        symbol: universe.benchmark.famsSymbol, market: 'CN', timeframe: '1d',
        adjustType: universe.benchmark.adjustType, dataVersion: universe.benchmark.dataVersion,
        tradeDate: cutoff,
      },
      select: { closePrice: true, validationStatus: true },
    }),
      symbols.length > 0
        ? prisma.marketTradeabilityDaily.findMany({
          where: { symbol: { in: symbols }, market: 'CN', dataVersion: 'tradeability.v1', tradeDate: cutoff },
          select: { symbol: true, provider: true, validationStatus: true, limitUp: true, limitDown: true, sourceRefsJson: true },
        })
        : Promise.resolve([]),
    ])

    // Each axis is counted on its own key, so a window row count can never mask a tail gap
    // on any other axis.
    const qfq = emptyAxis('qfq', symbols.length)
    const raw = emptyAxis('raw', symbols.length)
    const seenQfq = new Set<string>()
    const seenRaw = new Set<string>()
    for (const row of barRows) {
      const axis = row.adjustType === 'qfq' ? qfq : raw
      const seen = row.adjustType === 'qfq' ? seenQfq : seenRaw
      if (seen.has(row.symbol)) continue
      seen.add(row.symbol)
      if (isUsableCanonicalBar(row)) axis.complete += 1
      else axis.invalid.push(row.symbol)
    }
    for (const symbol of symbols) {
      if (!seenQfq.has(symbol)) qfq.missing.push(symbol)
      if (!seenRaw.has(symbol)) raw.missing.push(symbol)
    }

    const benchmark = emptyAxis('benchmark', 1)
    if (!benchmarkRow) benchmark.missing.push(universe.benchmark.famsSymbol)
    else if (!isUsableCanonicalBar(benchmarkRow)) benchmark.invalid.push(universe.benchmark.famsSymbol)
    else benchmark.complete = 1

    // Only a formal provider/validation pair counts. A heuristic row is reported, never used.
    const formalSymbols = new Set(
      tradeabilityRows.filter((row) => isFormalTradeabilityFact(row)).map((row) => row.symbol),
    )
    const seenTradeability = new Set(tradeabilityRows.map((row) => row.symbol))
    const tradeability = emptyAxis('tradeability', symbols.length)
    for (const symbol of symbols) {
      if (formalSymbols.has(symbol)) tradeability.complete += 1
      else if (seenTradeability.has(symbol)) tradeability.invalid.push(symbol)
      else tradeability.missing.push(symbol)
    }

    return { qfq: settleAxis(qfq), raw: settleAxis(raw), benchmark: settleAxis(benchmark), tradeability: settleAxis(tradeability) }
  }

  // ---------------------------------------------------------------------------
  // The two gates
  // ---------------------------------------------------------------------------

  /**
   * The FSI-1 gate.
   *
   * qfq + benchmark + the signal window is the whole completion criterion. The decision-date
   * raw bar is deliberately NOT in it: the signal, the plan and the target weights are all
   * computed from qfq, so a missing raw reference is disclosed on the observation and cannot
   * turn a legally completable pure-signal decision into an incomplete one. Raw gates FSI-2's
   * execution, not FSI-1's decision.
   */
  private decideFsi1Gate(coverage: { qfq: C4DailyCycleAxis; benchmark: C4DailyCycleAxis }) {
    const reasons: string[] = []
    if (coverage.benchmark.complete < 1) reasons.push('benchmark_not_complete_on_trade_date')
    if (coverage.qfq.complete < coverage.qfq.expected) {
      reasons.push(`qfq_coverage_incomplete_${coverage.qfq.complete}_of_${coverage.qfq.expected}`)
    }
    const ready = reasons.length === 0
    return {
      gate: ready ? 'ready' as const : 'blocked' as const,
      summary: {
        gate: ready ? 'ready' as const : 'blocked' as const,
        reasons,
        status: null,
        runId: null,
        runKey: null,
        inputHash: null,
        revision: null,
        canonical: null as boolean | null,
        blockedReasons: [] as string[],
        disclosureReasons: [] as string[],
      },
    }
  }

  /**
   * The FSI-2 gate. It needs the previous session's COMPLETED FSI-1 run, today's raw bars,
   * and formal tradeability on the symbols that could actually reach the order path.
   *
   * "Order path" is deliberately concrete rather than "all 100": it is the C4-scoped
   * instruments of the source run plus everything the virtual portfolios currently hold.
   * Those are the only symbols for which a virtual fill could ever be attempted, so they are
   * the only symbols whose execution evidence has to be formal.
   */
  private async decideFsi2Gate(params: {
    input: C4DailyCycleInput
    universe: Awaited<ReturnType<typeof loadFrozenUniverse>>
    tradeDate: string
    previousTradingDate: string | null
    coverage: { raw: C4DailyCycleAxis }
  }) {
    const { input, universe, tradeDate, previousTradingDate, coverage } = params
    const reasons: string[] = []
    const emptySummary = (
      gate: 'ready' | 'blocked',
      extra: Partial<NonNullable<C4ForwardDailyCycleResult['fsi2']>> = {},
    ) => ({
      gate,
      reasons,
      status: null as string | null,
      sourceRunId: null as string | null,
      sourceRunInputHash: null as string | null,
      sourceRunContract: 'previous_session_eligibility_proof_only_not_verbatim_decision_input' as string,
      decisionDate: previousTradingDate,
      advancedPortfolioCount: 0,
      committedPortfolioCount: 0,
      uncommittedPortfolioCount: 0,
      orderPath: null as { required: number; complete: number; missing: string[] } | null,
      ...extra,
    }) as NonNullable<C4ForwardDailyCycleResult['fsi2']>

    if (!previousTradingDate) {
      return {
        gate: 'blocked' as const,
        summary: emptySummary('blocked'),
        reasons: ['no_previous_canonical_session'],
      }
    }
    if (coverage.raw.complete < coverage.raw.expected) {
      reasons.push(`raw_coverage_incomplete_${coverage.raw.complete}_of_${coverage.raw.expected}`)
    }

    // The source decision is chosen by the SAME canonical resolver the ledger uses — never by
    // `completedAt desc`. Picking the newest row would make FSI-2's input depend on which write
    // happened last, and would happily advance the virtual portfolios off a superseded revision.
    // Zero completed runs, several completed runs with different input hashes, or an explicit
    // `canonical = false` all mean the same thing here: nobody can name THE previous decision.
    const canonicalSource = await resolveCanonicalCompletedRun({
      userId: input.userId,
      accountKey: input.accountKey,
      basketId: input.basketId,
      tradingDate: previousTradingDate,
    })
    if (canonicalSource.status === 'drift') {
      for (const reason of canonicalSource.reasons) reasons.push(`source_decision_${reason}`)
    }
    const sourceRun = canonicalSource.canonical
      ? await prisma.forwardShadowRun.findUnique({
        where: { id: canonicalSource.canonical.id },
        select: { id: true, inputHash: true, expectedSymbolsJson: true },
      })
      : null
    if (canonicalSource.status === 'none') {
      reasons.push(`completed_source_decision_run_missing_for_${previousTradingDate}`)
    }
    if (canonicalSource.status === 'canonical' && !sourceRun) {
      reasons.push(`canonical_source_decision_run_row_missing_for_${previousTradingDate}`)
    }

    // The order path: the source run's C4-scoped instruments plus everything held virtually.
    const orderPath = new Set<string>()
    if (sourceRun) for (const symbol of parseStringList(sourceRun.expectedSymbolsJson)) orderPath.add(symbol)
    const holdings = await prisma.forwardShadowPortfolio.findMany({
      where: { userId: input.userId, accountKey: input.accountKey, basketId: input.basketId },
      select: { positionsJson: true },
    })
    for (const row of holdings) {
      for (const symbol of parsePositionSymbols(row.positionsJson)) orderPath.add(symbol)
    }
    const orderPathSymbols = [...orderPath].filter((symbol) => universe.universe.symbols.includes(symbol)).sort()
    const cutoff = new Date(`${tradeDate}T00:00:00.000Z`)
    const formalRows = orderPathSymbols.length > 0
      ? await prisma.marketTradeabilityDaily.findMany({
        where: { symbol: { in: orderPathSymbols }, market: 'CN', dataVersion: 'tradeability.v1', tradeDate: cutoff },
        select: { symbol: true, provider: true, validationStatus: true, limitUp: true, limitDown: true, sourceRefsJson: true },
      })
      : []
    const formalSet = new Set(formalRows.filter((row) => isFormalTradeabilityFact(row)).map((row) => row.symbol))
    const missingOrderPath = orderPathSymbols.filter((symbol) => !formalSet.has(symbol))
    const orderPathCoverage = {
      required: orderPathSymbols.length,
      complete: orderPathSymbols.length - missingOrderPath.length,
      missing: missingOrderPath.slice(0, 50),
    }
    if (missingOrderPath.length > 0) reasons.push(`formal_tradeability_missing_on_order_path_${missingOrderPath.length}`)

    const ready = reasons.length === 0
    return {
      gate: ready ? 'ready' as const : 'blocked' as const,
      summary: emptySummary(ready ? 'ready' : 'blocked', {
        // Recorded even when the gate said "no source exists": the day the verdict was made
        // about is part of the answer, and it is what a later reuse must re-check.
        decisionDate: previousTradingDate,
        sourceRunId: sourceRun?.id ?? null,
        sourceRunInputHash: sourceRun?.inputHash ?? null,
        orderPath: orderPathCoverage,
      }),
    }
  }

  // ---------------------------------------------------------------------------
  // Step 6 — FSI-1 revision, canonical selection and the drift gate
  // ---------------------------------------------------------------------------

  /**
   * Produce today's FSI-1 as an immutable REVISION, then select the one canonical result.
   *
   * A failed or superseded FSI-1 record is never overwritten in place. Once the missing data
   * arrives the cycle computes a NEW input hash, and that new hash is what names the new
   * revision — so the history stays intact and every completed result remains attributable
   * to the exact inputs that produced it.
   *
   * Selection is mechanical, never a judgement call:
   *
   *   no completed revision      -> nothing is canonical yet
   *   one distinct input hash    -> every completed revision is the same computation recorded
   *                                 more than once; the earliest is canonical
   *   several distinct hashes    -> `blocked_data_drift`. The system cannot know which input
   *                                 set is right, so it refuses to pick and asks a human.
   */
  private async produceFsi1Revision(params: { input: C4DailyCycleInput; tradeDate: string }) {
    const { input, tradeDate } = params
    const scope = {
      userId: input.userId,
      accountKey: input.accountKey,
      basketId: input.basketId,
      strategyId: C4_STRATEGY_ID,
      tradingDate: tradeDate,
    }
    const priorRevisions = await prisma.forwardShadowRun.findMany({
      where: scope,
      select: { id: true, runKey: true, inputHash: true, status: true },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    })

    // ONE hash names the inputs. FSI-1 owns it — the cycle asks for the same composition over
    // the same snapshot and the same resolved C4 scope — so the revision key, the stored
    // `inputHash` and the drift gate can never drift apart into two different notions of
    // "the same decision inputs". It covers the whole rolling window the signal reads, not just
    // the target date, and it deliberately does not cover the raw reference price.
    const { decisionInputHash } = await c4ForwardShadowRunService.decisionInputHash({
      userId: input.userId,
      accountKey: input.accountKey,
      basketId: input.basketId,
      tradingDate: tradeDate,
    })
    const inputHash = decisionInputHash
    // A completed revision is reusable only when it was decided from the SAME inputs. Comparing
    // the stored hash — not a name — is what makes reuse mechanical and drift honest.
    const existingCompleted = priorRevisions.find((row) => row.inputHash === inputHash && row.status === 'completed')

    // The cycle already judged finality for this session with its own clock; it hands that
    // same instant down so FSI-1 cannot reach a different verdict about the same session.
    const now = this.clock()
    const run = existingCompleted
      ? await c4ForwardShadowRunService.run({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: tradeDate,
        runKey: existingCompleted.runKey,
      }, { now })
      : await c4ForwardShadowRunService.run({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: tradeDate,
        // The revision number is positional and the input hash is the identity, so two
        // different input sets can never collide on one runKey.
        runKey: `fsi3:${tradeDate}:r${priorRevisions.length + 1}:${inputHash.slice(0, 16)}`,
      }, { now })

    // Re-read the day's revisions: the run above may itself have created one.
    const allRevisions = await prisma.forwardShadowRun.findMany({
      where: scope,
      select: { id: true, runKey: true, inputHash: true, status: true },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    })
    const completed = allRevisions.filter((row) => row.status === 'completed')
    const drift = new Set(completed.map((row) => row.inputHash)).size > 1
    const canonicalRow = drift ? null : completed[0] ?? null
    const revisionIndex = allRevisions.findIndex((row) => row.id === run.runId)

    return {
      gate: 'ready' as const,
      reasons: drift ? ['multiple_completed_revisions_with_divergent_input_hashes'] : [],
      status: run.status,
      runId: run.runId,
      runKey: run.runKey,
      inputHash: run.inputHash,
      revision: revisionIndex >= 0 ? revisionIndex + 1 : null,
      // `false` means exactly one thing: two different completed answers exist for the day.
      // `null` means there is nothing to call canonical yet (this revision has not completed),
      // which is an ordinary partial state and must never be dressed up as drift.
      canonical: drift ? false : canonicalRow ? canonicalRow.id === run.runId : null,
      blockedReasons: run.blockedReasons,
      disclosureReasons: run.disclosureReasons,
    }
  }

  /** The session immediately before `tradeDate` in the canonical benchmark calendar. */
  private async previousSession(benchmarkSymbol: string, dataVersion: string, tradeDate: string): Promise<string | null> {
    const rows = await prisma.marketBarCanonical.findMany({
      where: {
        symbol: benchmarkSymbol,
        market: 'CN',
        dataVersion,
        tradeDate: { lt: new Date(`${tradeDate}T00:00:00.000Z`) },
      },
      select: { tradeDate: true },
      orderBy: { tradeDate: 'desc' },
      take: 1,
    })
    return rows[0] ? rows[0].tradeDate.toISOString().slice(0, 10) : null
  }

  /**
   * One stage for the whole cycle.
   *
   * The two chains are judged separately and then combined. FSI-1 alone completing is
   * `partial`, never `blocked`, because a legally useful pure-signal observation is a real
   * result and must not be held hostage to a ledger gap. FSI-2 alone completing is `partial`
   * for the symmetric reason.
   */
  private resolveStage(params: {
    coverage: { qfq: C4DailyCycleAxis; raw: C4DailyCycleAxis; benchmark: C4DailyCycleAxis; tradeability: C4DailyCycleAxis }
    fsi1: { gate: 'ready' | 'blocked'; status: string | null; canonical: boolean | null }
    fsi2: { gate: 'ready' | 'blocked'; status: string | null; sourceRunId: string | null } | null
    refresh: { driftUnits: number }
  }): C4DailyCycleStage {
    const { coverage, fsi1, fsi2, refresh } = params
    // Drift outranks everything: an unresolved disagreement about what the data IS means no
    // stage verdict can be trusted.
    if (refresh.driftUnits > 0) return 'blocked'
    if (coverage.qfq.complete < coverage.qfq.expected || coverage.benchmark.complete < 1) return 'data_refresh_required'
    // A completed FSI-1 that is not the canonical one means two different completed answers
    // exist for this date. That is drift too, and the cycle must not claim completion.
    if (fsi1.status === 'completed' && fsi1.canonical === false) return 'blocked'

    const fsi1Done = fsi1.gate === 'ready' && fsi1.status === 'completed'
    const fsi2Done = Boolean(fsi2 && fsi2.gate === 'ready' && fsi2.status === 'advanced')
    // FSI-2 with no completed source decision is not a failure of this cycle: there is simply
    // nothing to advance yet, and the cycle must not be held hostage to it.
    const fsi2NotApplicable = fsi2 === null || (fsi2.gate === 'blocked' && fsi2.sourceRunId === null)
    if (fsi1Done && (fsi2Done || fsi2NotApplicable)) return 'completed'
    return 'partial'
  }
}

/** Retriable rejections are the ones where more waiting, or more data, could resolve them. */
function isRetryableRejection(reason: string | null | undefined): boolean {
  return reason === CONCLUSIVE_NO_SESSION_REASON
    || reason === 'non_positive_close_rejected'
    || reason === 'benchmark_probe_empty_reply'
}

function nextActionsFor(
  stage: C4DailyCycleStage,
  fsi1: { gate: 'ready' | 'blocked'; reasons: string[]; canonical: boolean | null },
  fsi2: { gate: 'ready' | 'blocked'; reasons: string[] } | null,
  coverage: { qfq: C4DailyCycleAxis; raw: C4DailyCycleAxis },
  refresh: { driftUnits: number },
): string[] {
  if (stage === 'completed') return ['等待下一个真实交易日的日终闭环']
  if (refresh.driftUnits > 0) {
    return [`${refresh.driftUnits} 个行情单元的内容哈希与已存内容不一致，已停止自动覆盖；请人工审计该单元来源后再重跑`]
  }
  if (stage === 'blocked' && fsi1.canonical === false) {
    return ['同一交易日存在输入哈希不同的多个 completed revision；系统不会自行选择，请人工确认应以哪一组输入为准']
  }
  if (stage === 'data_refresh_required') {
    return [`补齐当日 qfq（缺 ${coverage.qfq.expected - coverage.qfq.complete} 只）与基准后，按同一幂等键重跑`]
  }
  const actions: string[] = []
  if (fsi1.gate === 'blocked') actions.push(`FSI-1 未运行：${fsi1.reasons.join('，')}`)
  if (fsi2 && fsi2.gate === 'blocked') actions.push(`FSI-2 保持阻塞：${fsi2.reasons.join('，')}；不降级为启发式成交`)
  actions.push('以同一 tradeDate + account + basket 幂等键重跑；已成功单元不会重复抓取')
  return actions
}

function parseStringList(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

/** `positionsJson` holds VirtualPosition objects, not bare symbols. */
function parsePositionSymbols(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((entry) => (typeof entry === 'string' ? entry : (entry as { symbol?: unknown } | null)?.symbol))
      .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
  } catch {
    return []
  }
}

export const c4ForwardDailyCycleService = new C4ForwardDailyCycleService()
