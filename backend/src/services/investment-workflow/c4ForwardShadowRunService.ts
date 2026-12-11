/**
 * C4 forward shadow run — portfolio-level, account/basket scoped, atomic and idempotent.
 *
 * What a run is
 * -------------
 * For one account (optionally narrowed to one basket) and one closed trading date, the run
 * evaluates the ARC-1 C4 model portfolio and records the result:
 *
 *   - the portfolio decision: regime, breadth, selected industry groups, selected symbols
 *     and the target weight of every instrument, for C4 AND for the r15-band6 control,
 *     computed independently from the same input;
 *   - one observation per in-scope instrument, with its target weight, the reference raw
 *     price and the model's stance on it.
 *
 * What a run is not
 * -----------------
 * It never creates an Order, never creates a Trade, never calls a trading workflow and
 * never changes a real position. `actualShadowFill` is always null because the shadow
 * never fills: the decision is taken at the close of the decision date and the reference
 * price is not an execution price.
 *
 * Date discipline
 * ---------------
 *   decisionDate          the session whose close the decision is based on
 *   intendedExecutionDate the NEXT session, which is when a real strategy would trade
 *   signalAsOf            the timestamp of the data actually read (bounded by decisionDate)
 *   rawReferencePrice     the raw close of the decision date, a reference only
 *   actualShadowFill      always null until an intended execution date has passed AND the
 *                         shadow was allowed to fill, which it never is
 *
 * Atomicity and idempotency
 * --------------------------
 * A run row is created first, keyed by (user, account, basket, strategy, date, runKey).
 * A concurrent second call finds that row and returns `already_recorded` or
 * `in_progress` instead of writing twice or failing. Observations are written inside one
 * transaction per batch and completed instruments are never overwritten, so a run that
 * died half way can be resumed and will only fill what is missing.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../db/prisma.js'
import {
  ARC1_BASELINE_CONFIG,
  ARC1_C4_CONFIG,
  ARC1_MINIMUM_SESSION_WINDOW,
  Arc1SignalUnavailable,
  computeArc1Signal,
  computeArc1TargetPlan,
  type Arc1PortfolioState,
  type Arc1Signal,
  type Arc1TargetPlan,
} from './arc1C4SignalEngine.js'
import { buildArc1MarketSnapshot, computeTradingDateFacts, loadFrozenUniverse, loadModelPortfolioState } from './arc1MarketSnapshot.js'
import { normalizeSymbol, resolveAccountScope } from './accountScopeResolver.js'
import { AMBIGUOUS_LEGACY, BASKET_CONTEXT_REQUIRED, C4_STRATEGY_ID, EXPLICIT_CONFLICT, resolveEffectiveStrategy } from './strategyAssignmentResolver.js'
import { assertSchemaReady, detectSchemaReadiness } from './migrationReadiness.js'

/** The research freeze date. Only a strictly later session can be a forward observation. */
export const FORWARD_SHADOW_FREEZE_DATE = '2026-10-16'
/** CN close is treated as final this many minutes after Asia/Shanghai local midnight. */
export const SESSION_FINALITY_MINUTES = 17 * 60

export const forwardShadowRunSchema = z.object({
  userId: z.string().min(1),
  accountKey: z.string().min(1),
  basketId: z.string().default(''),
  tradingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  runKey: z.string().min(1).max(120),
})
export type ForwardShadowRunInput = z.infer<typeof forwardShadowRunSchema>

export type RunStatus = 'running' | 'completed' | 'partial' | 'blocked' | 'rejected'

export interface ForwardShadowRunResult {
  schemaVersion: 'fams.c4-forward-shadow-run.v1'
  status: RunStatus
  runId: string | null
  /** The revision key this run was stored under. Two revisions of one day never collide. */
  runKey: string | null
  /**
   * The economic input hash — see `composeDecisionInputHash`. FSI-3 names the revision, picks
   * the canonical completed result and decides drift from this one field, so a completed run is
   * always identifiable by the exact market window and scope that produced it.
   */
  inputHash: string | null
  observationWritten: boolean
  alreadyRecorded: boolean
  inProgress: boolean
  tradingDate: string
  decisionDate: string
  intendedExecutionDate: string | null
  sessionFinality: 'complete' | 'incomplete'
  signalAsOf: string
  accountKey: string
  basketId: string | null
  scope: {
    expectedSymbols: string[]
    consideredSymbols: string[]
    blockedSymbols: Array<{ symbol: string; reason: string }>
    symbolsOutsideFrozenUniverse: string[]
  }
  portfolioDecision: {
    engine: 'arc1-c4-signal-engine'
    regime: string
    breadth20: number
    breadth60: number
    observedUniverseCount: number
    unavailableSymbolCount: number
    selectedGroupIds: string[]
    candidate: { candidateId: string; targetExposure: number; totalTargetWeight: number; rows: unknown[] }
    baseline: { candidateId: string; targetExposure: number; totalTargetWeight: number; rows: unknown[] }
    modelPortfolioState: { stateAsOf: string; holdings: number; equity: number }
  } | null
  coverage: Record<string, unknown> | null
  blockedReasons: string[]
  /**
   * Non-blocking data gaps that are reported but did not stop the run, e.g. a decision-date
   * raw reference price that was absent while the qfq signal was complete.
   */
  disclosureReasons: string[]
  permissionState: {
    liveStrategyActivated: false
    formalTradingUnlocked: false
    autoTradeUnlocked: false
    canCreateOrder: false
    orderCreateAllowed: false
    createsOrder: false
    createsTrade: false
    tradeWorkflowCalled: false
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const stable = (value: unknown): string => {
  const canonical = (input: unknown): unknown => (Array.isArray(input)
    ? input.map(canonical)
    : input && typeof input === 'object'
      ? Object.fromEntries(Object.entries(input as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
      : input)
  return JSON.stringify(canonical(value))
}

/**
 * THE economic input identity of one C4 decision.
 *
 * This is the only hash in the forward-shadow surface that names "the facts this decision was
 * made from", and it is composed from two parts and nothing else:
 *
 *   - `marketInputHash`: every qfq and benchmark row the signal actually reads across its whole
 *     rolling window, plus the frozen universe, the ARC-1 configs and the model seed. Hashing
 *     only the decision-date row would let a revision of an EARLIER bar silently reuse a stale
 *     completed decision.
 *   - the resolved C4 scope: who was asked, in which account and basket, and which instruments
 *     the single assignment resolver actually put under C4.
 *
 * Explicitly excluded: `runKey`, `operationId`, every timestamp, and the raw reference price.
 * Two runs that would compute the same decision must produce the same hash, which is what makes
 * both "reuse the completed revision" and "a different input is a new revision" mechanical.
 */
export function composeDecisionInputHash(parts: {
  marketInputHash: string
  userId: string
  accountKey: string
  basketId: string
  tradingDate: string
  expectedSymbols: string[]
}): string {
  return sha256(stable({
    schema: 'fams.c4-forward-decision-input.v1',
    marketInputHash: parts.marketInputHash,
    scope: {
      userId: parts.userId,
      accountKey: parts.accountKey,
      basketId: parts.basketId,
      strategyId: C4_STRATEGY_ID,
      tradingDate: parts.tradingDate,
      expectedSymbols: parts.expectedSymbols,
    },
  }))
}

export const permissionState = {
  liveStrategyActivated: false,
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
  createsOrder: false,
  createsTrade: false,
  tradeWorkflowCalled: false,
} as const

export interface CanonicalCompletedRun {
  /**
   *   `none`      no completed revision exists for this scope and date
   *   `canonical` exactly one distinct input hash was completed; `canonical` is that answer
   *   `drift`     two different completed answers exist and the system refuses to pick
   */
  status: 'none' | 'canonical' | 'drift'
  canonical: { id: string; runKey: string; inputHash: string | null; resultHash: string | null; tradingDate: string; completedAt: Date | null } | null
  completed: Array<{ id: string; runKey: string; inputHash: string | null; resultHash: string | null; tradingDate: string; completedAt: Date | null }>
  distinctInputHashes: number
  reasons: string[]
}

export function decisionCompletedBeforeSessionOpen(completedAt: Date | null, executionDate: string) {
  if (!completedAt) return false
  // China has no daylight-saving time: 09:30 Asia/Shanghai is 01:30 UTC.
  return completedAt < new Date(`${executionDate}T01:30:00.000Z`)
}

/**
 * THE canonical completed-decision resolver for one scope and session.
 *
 * FSI-3 needs a previous session's eligibility proof for FSI-2, and it needs the same answer
 * for today's revision and drift gate. Those two used to be answered differently — one took
 * `completedAt desc` and called it the source, the other compared hashes — which meant a day
 * could be advanced from a revision nobody would have called canonical. They now ask this.
 *
 * The rule is mechanical and has no tie-breaker:
 *
 *   0 completed                     -> `none`     callers must block
 *   1 distinct input hash           -> `canonical`, the earliest recorded one
 *   >1 distinct input hashes        -> `drift`    `canonical` is null and a human must decide
 *
 * "Earliest" is only an ordering of records that are already provably identical; it is never a
 * choice between different answers.
 */
export async function resolveCanonicalCompletedRun(scope: {
  userId: string
  accountKey: string
  basketId: string
  tradingDate: string
}): Promise<CanonicalCompletedRun> {
  const rows = await prisma.forwardShadowRun.findMany({
    where: {
      userId: scope.userId,
      accountKey: scope.accountKey,
      basketId: scope.basketId,
      strategyId: C4_STRATEGY_ID,
      tradingDate: scope.tradingDate,
      status: 'completed',
    },
    select: { id: true, runKey: true, inputHash: true, resultHash: true, tradingDate: true, completedAt: true },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
  })
  const completed = rows.map((row) => ({
    id: row.id,
    runKey: row.runKey,
    inputHash: row.inputHash,
    resultHash: row.resultHash,
    tradingDate: row.tradingDate,
    completedAt: row.completedAt,
  }))
  const distinctInputHashes = new Set(completed.map((row) => row.inputHash)).size
  if (completed.length === 0) {
    return { status: 'none', canonical: null, completed, distinctInputHashes: 0, reasons: ['no_completed_decision_run'] }
  }
  if (distinctInputHashes > 1) {
    return {
      status: 'drift', canonical: null, completed, distinctInputHashes,
      reasons: [`multiple_completed_revisions_with_divergent_input_hashes:${distinctInputHashes}`],
    }
  }
  return { status: 'canonical', canonical: completed[0], completed, distinctInputHashes, reasons: [] }
}

/** Freeze gate: a forward observation must be strictly after the research freeze date. */export function evaluateForwardDateGate(tradingDate: string): { allowed: boolean; reason: string | null } {
  if (tradingDate <= FORWARD_SHADOW_FREEZE_DATE) {
    return { allowed: false, reason: 'trading_date_not_after_research_freeze_date' }
  }
  return { allowed: true, reason: null }
}

/** Session finality: the CN close is final this many minutes after local midnight. */
export function evaluateSessionFinality(tradingDate: string, now: Date = new Date()): 'complete' | 'incomplete' {
  const close = new Date(`${tradingDate}T00:00:00+08:00`)
  close.setMinutes(close.getMinutes() + SESSION_FINALITY_MINUTES)
  return now.getTime() >= close.getTime() ? 'complete' : 'incomplete'
}

/** The next session strictly after the decision date, from the snapshot calendar. */
export function intendedExecutionDateFor(calendar: string[], decisionDate: string): string | null {
  const position = calendar.indexOf(decisionDate)
  if (position < 0) return null
  return calendar[position + 1] ?? null
}

function emptyResult(input: ForwardShadowRunInput, status: RunStatus, blockedReasons: string[], extra: Partial<ForwardShadowRunResult> = {}): ForwardShadowRunResult {
  return {
    schemaVersion: 'fams.c4-forward-shadow-run.v1',
    status,
    runId: null,
    runKey: null,
    inputHash: null,
    observationWritten: false,
    alreadyRecorded: false,
    inProgress: false,
    tradingDate: input.tradingDate,
    decisionDate: input.tradingDate,
    intendedExecutionDate: null,
    sessionFinality: 'incomplete',
    signalAsOf: '',
    accountKey: input.accountKey,
    basketId: input.basketId || null,
    scope: { expectedSymbols: [], consideredSymbols: [], blockedSymbols: [], symbolsOutsideFrozenUniverse: [] },
    portfolioDecision: null,
    coverage: null,
    blockedReasons,
    disclosureReasons: [],
    permissionState,
    ...extra,
  }
}

export class C4ForwardShadowRunService {
  /**
   * The clock is injected so a test can evaluate session finality for a closed session
   * without pretending the wall clock moved. It is never settable over REST or MCP.
   */
  constructor(private readonly clock: () => Date = () => new Date()) {}

  /**
   * The instruments whose EFFECTIVE strategy is C4 for this account / basket.
   *
   * Scope markers are read from real Position rows and every instrument goes through the one
   * shared assignment resolver, so "which symbols does this decision cover" is answered in
   * exactly one place — here — for the run itself and for the identity hash alike.
   */
  private async resolveC4Scope(input: Pick<ForwardShadowRunInput, 'userId' | 'accountKey' | 'basketId'>) {
    const universe = await loadFrozenUniverse()
    const universeSymbols = new Set(universe.universe.symbols)
    const scope = await resolveAccountScope(input.userId, input.accountKey, input.basketId || undefined)
    const blockedSymbols: Array<{ symbol: string; reason: string }> = scope.blocked
      .map((instrument) => ({ symbol: instrument.symbol, reason: instrument.blockedReason as string }))

    const considered: Array<{ symbol: string; positionId: string; quantity: number; marketValue: number | null }> = []
    const outsideUniverse: string[] = []
    /** A conflicted instrument that C4 should manage: the run must not report completed. */
    let conflictOverC4 = false
    for (const instrument of scope.instruments) {
      const resolution = await resolveEffectiveStrategy({
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        symbol: instrument.symbol,
        positionId: instrument.positionId,
      })
      const conflictReasons = resolution.blockingReasons.filter(
        (reason) => reason === EXPLICIT_CONFLICT || reason === AMBIGUOUS_LEGACY || reason === BASKET_CONTEXT_REQUIRED,
      )
      if (conflictReasons.length > 0) {
        // A conflict or an ambiguous legacy assignment fails closed. The instrument is
        // reported as blocked and never evaluated, even when the resolved id happens to be C4.
        // Only the conflict reason is reported: the strategy's own readiness reasons are not
        // a statement about this run's scope.
        blockedSymbols.push({ symbol: instrument.symbol, reason: conflictReasons.join(',') })
        if (resolution.effectiveStrategyId === C4_STRATEGY_ID || resolution.consideredLayers.some((layer) => layer.strategyId === C4_STRATEGY_ID)) conflictOverC4 = true
        continue
      }
      if (resolution.effectiveStrategyId !== C4_STRATEGY_ID) continue
      if (!universeSymbols.has(instrument.symbol)) {
        outsideUniverse.push(instrument.symbol)
        continue
      }
      considered.push(instrument)
    }
    return { considered, blockedSymbols, outsideUniverse, conflictOverC4, expectedSymbols: considered.map((instrument) => instrument.symbol).sort() }
  }

  /**
   * The economic input hash for one decision, WITHOUT running the decision.
   *
   * An orchestrator has to name a revision before a run exists, and the only honest name is the
   * hash of the inputs — so this reads exactly what `run()` reads and composes the hash with
   * the same function. It exists so the revision key, the stored `inputHash` and the drift gate
   * cannot drift apart into two different notions of "the same input".
   *
   * It never writes anything and never judges session finality: naming a revision is not a
   * decision.
   */
  async decisionInputHash(rawInput: unknown): Promise<{ decisionInputHash: string; expectedSymbols: string[] }> {
    // `runKey` is dropped on purpose: it names WHERE a decision is stored, and this hash
    // answers WHAT the decision was made from. Requiring it here would invite a caller to
    // think the name has anything to do with the identity.
    const input = forwardShadowRunSchema.omit({ runKey: true }).parse(rawInput)
    const built = await buildArc1MarketSnapshot(input.tradingDate)
    const { expectedSymbols } = await this.resolveC4Scope(input)
    return {
      decisionInputHash: composeDecisionInputHash({
        marketInputHash: built.marketInputHash,
        userId: input.userId,
        accountKey: input.accountKey,
        basketId: input.basketId,
        tradingDate: input.tradingDate,
        expectedSymbols,
      }),
      expectedSymbols,
    }
  }

  /**
   * `options.now` lets an orchestrator that has ALREADY judged session finality hand the very
   * same instant down. Without it a caller that keeps its own clock (the FSI-3 daily cycle
   * does) could be told the session is closed here and not closed one layer up, or the reverse.
   * It is never settable over REST or MCP.
   */
  async run(rawInput: unknown, options: { now?: Date } = {}): Promise<ForwardShadowRunResult> {
    const input = forwardShadowRunSchema.parse(rawInput)

    // 0. the FSI-1 tables must exist; otherwise the caller gets MIGRATION_REQUIRED
    //    instead of an unhandled Prisma error. The production migration is never run here.
    await assertSchemaReady()

    // 1. the freeze gate — nothing before the research snapshot can be a forward observation
    const gate = evaluateForwardDateGate(input.tradingDate)
    if (!gate.allowed) return emptyResult(input, 'rejected', [gate.reason as string])

    // 2. the session must be a closed trading session
    const finality = evaluateSessionFinality(input.tradingDate, options.now ?? this.clock())
    if (finality !== 'complete') return emptyResult(input, 'blocked', ['session_not_closed'])

    // 3. the date must be a real CN session in the canonical bars, never a weekend
    const built = await buildArc1MarketSnapshot(input.tradingDate)
    if (!built.snapshot) {
      return emptyResult(input, 'blocked', [...built.blockedReasons, 'trading_date_is_not_a_canonical_session'], { coverage: built.coverage as unknown as Record<string, unknown> })
    }
    if (built.blockedReasons.length > 0) {
      return emptyResult(input, 'blocked', built.blockedReasons, { coverage: built.coverage as unknown as Record<string, unknown> })
    }

    const snapshot = built.snapshot
    const decisionIndex = built.decisionIndex
    const universe = await loadFrozenUniverse()

    // 4 + 5. account / basket scope and the C4-effective instruments inside it.
    const resolvedScope = await this.resolveC4Scope(input)
    const { considered, expectedSymbols, outsideUniverse, conflictOverC4 } = resolvedScope
    const blockedSymbols = resolvedScope.blockedSymbols

    const inputHash = composeDecisionInputHash({
      marketInputHash: built.marketInputHash,
      userId: input.userId,
      accountKey: input.accountKey,
      basketId: input.basketId,
      tradingDate: input.tradingDate,
      expectedSymbols,
    })

    // 6. create or find the run row. The unique identity is what makes concurrency safe.
    const existing = await prisma.forwardShadowRun.findUnique({
      where: { userId_accountKey_basketId_strategyId_tradingDate_runKey: {
        userId: input.userId, accountKey: input.accountKey, basketId: input.basketId, strategyId: C4_STRATEGY_ID, tradingDate: input.tradingDate, runKey: input.runKey,
      } },
      include: { observations: true },
    })
    if (existing && existing.status === 'completed') {
      return this.serializeRun(existing, { alreadyRecorded: true, observationWritten: existing.observations.length > 0 })
    }
    if (existing && existing.status === 'running' && Date.now() - existing.startedAt.getTime() < 5 * 60_000) {
      return this.serializeRun(existing, { inProgress: true, alreadyRecorded: true })
    }

    // After this block `runRow` is always a persisted run row: either an existing one
    // that is safe to resume, or the one this call created.
    let runRow: any = existing && existing.status !== 'completed' ? existing : null
    if (!runRow) {
      const created = await this.createOrJoinRun(input, expectedSymbols, finality, inputHash)
      if (created.kind === 'existing') {
        // Another call created the same identity first. That call is the single writer;
        // this one reports the state it found instead of racing it.
        return this.serializeRun(created.row, {
          alreadyRecorded: true,
          inProgress: created.row.status === 'running',
          observationWritten: false,
          scope: {
            expectedSymbols,
            consideredSymbols: expectedSymbols,
            blockedSymbols,
            symbolsOutsideFrozenUniverse: outsideUniverse,
          },
          coverage: built.coverage as unknown as Record<string, unknown>,
        })
      }
      runRow = created.row
    }

    // 7. the portfolio decision, computed independently for C4 and for the control
    const modelState = await loadModelPortfolioState()
    const c4State = modelState.strategies[ARC1_C4_CONFIG.id]
    const baselineState = modelState.strategies[ARC1_BASELINE_CONFIG.id]
    if (!c4State || !baselineState) {
      const blocked = ['model_portfolio_state_seed_missing']
      await this.finalize(runRow.id, 'blocked', blocked, inputHash, { expectedSymbolsJson: JSON.stringify(expectedSymbols), expectedSymbolCount: expectedSymbols.length })
      return emptyResult(input, 'blocked', blocked)
    }

    const c4Portfolio = portfolioStateFrom(c4State)
    const baselinePortfolio = portfolioStateFrom(baselineState)

    let candidateSignal: Arc1Signal
    let baselineSignal: Arc1Signal
    try {
      candidateSignal = computeArc1Signal(snapshot, decisionIndex, ARC1_C4_CONFIG, new Set(c4Portfolio.holdings.map((holding) => holding.symbol)))
      baselineSignal = computeArc1Signal(snapshot, decisionIndex, ARC1_BASELINE_CONFIG, new Set(baselinePortfolio.holdings.map((holding) => holding.symbol)))
    } catch (error) {
      const reason = error instanceof Arc1SignalUnavailable ? error.reason : 'signal_computation_failed'
      const blocked = [`signal_unavailable:${reason}`]
      await this.finalize(runRow.id, 'blocked', blocked, inputHash, { expectedSymbolsJson: JSON.stringify(expectedSymbols), expectedSymbolCount: expectedSymbols.length })
      return emptyResult(input, 'blocked', blocked, { coverage: built.coverage as unknown as Record<string, unknown> })
    }

    const candidatePlan = computeArc1TargetPlan(candidateSignal, ARC1_C4_CONFIG, c4Portfolio, snapshot, decisionIndex)
    const baselinePlan = computeArc1TargetPlan(baselineSignal, ARC1_BASELINE_CONFIG, baselinePortfolio, snapshot, decisionIndex)

    const intendedExecutionDate = intendedExecutionDateFor(snapshot.calendar, input.tradingDate)
    const portfolioDecision = {
      engine: 'arc1-c4-signal-engine' as const,
      regime: candidateSignal.regime,
      breadth20: candidateSignal.breadth20,
      breadth60: candidateSignal.breadth60,
      observedUniverseCount: candidateSignal.observedUniverseCount,
      unavailableSymbolCount: candidateSignal.unavailableSymbolCount,
      selectedGroupIds: candidateSignal.selectedGroupIds,
      candidate: summarizePlan(candidatePlan, ARC1_C4_CONFIG.id),
      baseline: summarizePlan(baselinePlan, ARC1_BASELINE_CONFIG.id),
      modelPortfolioState: { stateAsOf: c4State.stateAsOf, holdings: c4Portfolio.holdings.length, equity: c4State.equity },
    }
    const portfolioDecisionJson = stable(portfolioDecision)
    const resultHash = sha256(portfolioDecisionJson)

    // 8. one observation per expected instrument, transactionally, never overwriting.
    //
    //    A record that already exists is NEVER rewritten. Its persisted completeness is
    //    what counts: an observation still marked incomplete in the database keeps the run
    //    partial, even on a retry with the same runKey. Once the data is there, the caller
    //    starts a NEW run with a new runKey rather than mutating history.
    const persistedBySymbol = new Map((existing?.observations ?? []).map((row) => [row.symbol, row]))
    const writtenRows: Array<{ symbol: string; completeness: 'complete' | 'incomplete' | 'blocked'; blockedReason: string | null }> = []
    /** Disclosed, non-blocking data gaps. Never counted as blockers. */
    const disclosures: string[] = []

    for (const instrument of considered) {
      const persisted = persistedBySymbol.get(instrument.symbol)
      if (persisted) {
        writtenRows.push({
          symbol: instrument.symbol,
          completeness: persisted.completeness as 'complete' | 'incomplete' | 'blocked',
          blockedReason: persisted.blockedReason,
        })
        continue
      }
      const candidateRow = candidatePlan.rows.find((row) => row.symbol === instrument.symbol) ?? null
      const baselineRow = baselinePlan.rows.find((row) => row.symbol === instrument.symbol) ?? null
      const qfqClose = snapshot.qfqClose.get(instrument.symbol)?.[decisionIndex]
      const rawClose = snapshot.rawClose.get(instrument.symbol)?.[decisionIndex]
      const hasQfq = qfqClose !== undefined && Number.isFinite(qfqClose)
      const hasRaw = rawClose !== undefined && Number.isFinite(rawClose)

      // qfq on the decision date is what the signal is made of, so a missing qfq bar is a
      // hard incompleteness. The decision-date RAW bar is a REFERENCE only: it never enters
      // the signal, the plan or the target weights, so its absence is disclosed and the
      // pure signal observation still completes. The raw axis gates FSI-2's execution, not
      // FSI-1's decision.
      const completeness: 'complete' | 'incomplete' = hasQfq ? 'complete' : 'incomplete'
      const blockedReason = !hasQfq ? 'missing_qfq_reference_on_decision_date' : null
      if (!hasRaw) disclosures.push(`missing_raw_reference_on_decision_date:${instrument.symbol}`)

      const signalForSymbol = {
        decisionDate: input.tradingDate,
        signalAsOf: `${input.tradingDate}T23:59:59+08:00`,
        intendedExecutionDate,
        actualShadowFill: null,
        actualShadowFillDate: null,
        regime: candidateSignal.regime,
        groupRanks: candidateSignal.groupRanks,
        stockRank: candidateSignal.stockRanks.find((row) => row.symbol === instrument.symbol) ?? null,
        candidate: candidateRow,
        baseline: baselineRow,
        modelSelectedByCandidate: candidateSignal.selectedSymbols.includes(instrument.symbol),
        modelSelectedByBaseline: baselineSignal.selectedSymbols.includes(instrument.symbol),
      }
      const observationHash = sha256(stable({ ...signalForSymbol, inputHash }))

      await prisma.$transaction(async (tx) => {
        const created = await tx.forwardShadowObservation.create({
          data: {
            runId: runRow.id,
            userId: input.userId,
            accountKey: input.accountKey,
            basketId: input.basketId,
            symbol: instrument.symbol,
            strategyId: C4_STRATEGY_ID,
            candidateId: ARC1_C4_CONFIG.id,
            baselineCandidateId: ARC1_BASELINE_CONFIG.id,
            tradingDate: input.tradingDate,
            decisionDate: input.tradingDate,
            intendedExecutionDate,
            signalAsOf: `${input.tradingDate}T23:59:59+08:00`,
            groupId: universe.universe.groupOf[instrument.symbol] ?? null,
            inFrozenUniverse: true,
            selectedByCandidate: candidateSignal.selectedSymbols.includes(instrument.symbol),
            selectedByBaseline: baselineSignal.selectedSymbols.includes(instrument.symbol),
            sessionFinality: finality,
            qfqCloseOnDecision: hasQfq ? qfqClose : null,
            rawReferencePrice: hasRaw ? rawClose : null,
            actualShadowFill: null,
            actualShadowFillDate: null,
            candidateTargetWeight: candidateRow?.weight ?? null,
            baselineTargetWeight: baselineRow?.weight ?? null,
            candidateHeldWeight: candidateRow?.heldWeight ?? null,
            tradeBand: candidateRow?.tradeBand ?? null,
            tradeBandBreached: candidateRow?.tradeBandBreached ?? false,
            signalJson: stable(signalForSymbol),
            inputHash,
            resultHash: observationHash,
            completeness,
            blockedReason,
            runKey: input.runKey,
          },
        }).catch((error: any) => {
          // A concurrent writer already created this exact observation: that is the
          // idempotent outcome, not a failure.
          if (error?.code === 'P2002') return null
          throw error
        })
        return created
      })

      writtenRows.push({ symbol: instrument.symbol, completeness, blockedReason })
    }

    // 9. the run completes only when every expected observation is persisted as COMPLETE.
    //    An instrument that C4 should manage but that is blocked by a strategy conflict
    //    also prevents completion: the run reports what it could not decide.
    const blockedCount = writtenRows.filter((row) => row.completeness !== 'complete').length
    const allComplete = blockedCount === 0 && writtenRows.length === expectedSymbols.length && !conflictOverC4
    const runStatus: RunStatus = expectedSymbols.length === 0 ? 'blocked' : allComplete ? 'completed' : 'partial'
    const runBlockedReasons = [
      ...blockedSymbols.map((entry) => `scope:${entry.reason}:${entry.symbol}`),
      ...outsideUniverse.map((symbol) => `symbol_outside_frozen_universe:${symbol}`),
      ...(expectedSymbols.length === 0 ? ['no_in_scope_symbol_with_effective_c4_strategy'] : []),
      ...(conflictOverC4 ? ['unresolved_strategy_assignment_in_c4_scope'] : []),
      ...writtenRows.filter((row) => row.blockedReason).map((row) => `observation:${row.blockedReason}:${row.symbol}`),
    ]
    // Disclosures ride along in the same immutable list but are prefixed so a consumer can
    // never mistake a disclosed reference gap for a blocker.
    const persistedReasons = [...runBlockedReasons, ...disclosures.map((entry) => `disclosure:${entry}`)]

    const finalized = await this.finalize(runRow.id, runStatus, persistedReasons, inputHash, {
      expectedSymbolsJson: JSON.stringify(expectedSymbols),
      expectedSymbolCount: expectedSymbols.length,
      writtenSymbolCount: writtenRows.length,
      blockedSymbolCount: blockedCount,
      portfolioDecisionJson,
      decisionDate: input.tradingDate,
      intendedExecutionDate,
      sessionFinality: finality,
      resultHash,
    })

    return this.serializeRun(finalized, {
      observationWritten: writtenRows.length > 0,
      scope: {
        expectedSymbols,
        consideredSymbols: expectedSymbols,
        blockedSymbols,
        symbolsOutsideFrozenUniverse: outsideUniverse,
      },
      portfolioDecision,
      coverage: built.coverage as unknown as Record<string, unknown>,
      disclosureReasons: disclosures,
    })
  }

  /**
   * Create the run row, or join the one a concurrent call already created.
   *
   * The unique identity is what makes a concurrent second call safe: instead of a 500 on
   * the unique violation, the loser of the race joins the winner's run.
   */
  private async createOrJoinRun(
    input: ForwardShadowRunInput,
    expectedSymbols: string[],
    finality: 'complete' | 'incomplete',
    inputHash: string,
  ): Promise<{ kind: 'created'; row: any } | { kind: 'existing'; row: any }> {
    try {
      const row = await prisma.forwardShadowRun.create({
        data: {
          userId: input.userId,
          accountKey: input.accountKey,
          basketId: input.basketId,
          strategyId: C4_STRATEGY_ID,
          tradingDate: input.tradingDate,
          runKey: input.runKey,
          status: 'running',
          decisionDate: input.tradingDate,
          sessionFinality: finality,
          expectedSymbolsJson: JSON.stringify(expectedSymbols),
          expectedSymbolCount: expectedSymbols.length,
          inputHash,
          startedAt: new Date(),
        },
      })
      return { kind: 'created', row }
    } catch (error: any) {
      if (error?.code !== 'P2002') throw error
      const row = await prisma.forwardShadowRun.findUnique({
        where: { userId_accountKey_basketId_strategyId_tradingDate_runKey: {
          userId: input.userId, accountKey: input.accountKey, basketId: input.basketId, strategyId: C4_STRATEGY_ID, tradingDate: input.tradingDate, runKey: input.runKey,
        } },
        include: { observations: true },
      })
      if (!row) throw error
      return { kind: 'existing', row }
    }
  }

  private async finalize(runId: string, status: RunStatus, blockedReasons: string[], inputHash: string, patch: Record<string, unknown>) {
    return prisma.forwardShadowRun.update({
      where: { id: runId },
      data: {
        status,
        blockedReasonsJson: JSON.stringify(blockedReasons),
        inputHash,
        completedAt: new Date(),
        ...patch,
      } as any,
    })
  }

  private serializeRun(
    row: any,
    extra: Partial<ForwardShadowRunResult> & { portfolioDecision?: unknown; coverage?: unknown; scope?: unknown },
  ): ForwardShadowRunResult {
    const parse = <T>(value: string | null, fallback: T): T => {
      try { return JSON.parse(value ?? '') as T } catch { return fallback }
    }
    const expectedSymbols = parse<string[]>(row.expectedSymbolsJson, [])
    const portfolioDecision = (extra.portfolioDecision as ForwardShadowRunResult['portfolioDecision'])
      ?? parse<ForwardShadowRunResult['portfolioDecision']>(row.portfolioDecisionJson, null)
    // Disclosures are stored inside the same immutable reasons list, tagged, so one
    // persisted field carries both and neither can be silently reordered.
    const persistedReasons = parse<string[]>(row.blockedReasonsJson, [])
    const disclosures = extra.disclosureReasons ?? persistedReasons
      .filter((reason) => reason.startsWith('disclosure:'))
      .map((reason) => reason.slice('disclosure:'.length))
    return {
      schemaVersion: 'fams.c4-forward-shadow-run.v1',
      status: row.status as RunStatus,
      runId: row.id,
      runKey: row.runKey ?? null,
      inputHash: row.inputHash ?? null,
      observationWritten: extra.observationWritten ?? false,
      alreadyRecorded: extra.alreadyRecorded ?? false,
      inProgress: extra.inProgress ?? false,
      tradingDate: row.tradingDate,
      decisionDate: row.decisionDate,
      intendedExecutionDate: row.intendedExecutionDate ?? null,
      sessionFinality: row.sessionFinality as 'complete' | 'incomplete',
      signalAsOf: row.decisionDate ? `${row.decisionDate}T23:59:59+08:00` : '',
      accountKey: row.accountKey,
      basketId: row.basketId || null,
      scope: (extra.scope as ForwardShadowRunResult['scope']) ?? {
        expectedSymbols,
        consideredSymbols: expectedSymbols,
        blockedSymbols: [],
        symbolsOutsideFrozenUniverse: [],
      },
      portfolioDecision,
      coverage: (extra.coverage as Record<string, unknown> | undefined) ?? null,
      blockedReasons: persistedReasons.filter((reason) => !reason.startsWith('disclosure:')),
      disclosureReasons: disclosures,
      permissionState,
    }
  }

  async status(userId: string) {
    await assertSchemaReady()
    const runs = await prisma.forwardShadowRun.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: 20,
      include: { _count: { select: { observations: true } } },
    })
    const latest = runs[0] ?? null
    return {
      schemaVersion: 'fams.c4-forward-shadow-status.v1',
      runCount: runs.length,
      observationCount: runs.reduce((total, run) => total + run._count.observations, 0),
      latest: latest
        ? {
          runId: latest.id,
          status: latest.status,
          tradingDate: latest.tradingDate,
          accountKey: latest.accountKey,
          basketId: latest.basketId || null,
          expectedSymbolCount: latest.expectedSymbolCount,
          writtenSymbolCount: latest.writtenSymbolCount,
          blockedSymbolCount: latest.blockedSymbolCount,
          observationCount: latest._count.observations,
          startedAt: latest.startedAt,
          completedAt: latest.completedAt,
          blockedReasons: parseList(latest.blockedReasonsJson),
        }
        : null,
      readiness: await this.readiness(),
      permissionState,
    }
  }

  async history(userId: string, limit = 50) {
    await assertSchemaReady()
    const runs = await prisma.forwardShadowRun.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: Math.max(1, Math.min(200, limit)),
      include: { observations: { orderBy: { symbol: 'asc' } } },
    })
    return {
      schemaVersion: 'fams.c4-forward-shadow-history.v1',
      runCount: runs.length,
      runs: runs.map((run) => ({
        runId: run.id,
        status: run.status,
        tradingDate: run.tradingDate,
        accountKey: run.accountKey,
        basketId: run.basketId || null,
        runKey: run.runKey,
        expectedSymbols: parseList(run.expectedSymbolsJson),
        writtenSymbolCount: run.writtenSymbolCount,
        blockedSymbolCount: run.blockedSymbolCount,
        blockedReasons: parseList(run.blockedReasonsJson),
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        observations: run.observations.map((observation) => ({
          symbol: observation.symbol,
          groupId: observation.groupId,
          selectedByCandidate: observation.selectedByCandidate,
          selectedByBaseline: observation.selectedByBaseline,
          candidateTargetWeight: observation.candidateTargetWeight,
          baselineTargetWeight: observation.baselineTargetWeight,
          rawReferencePrice: observation.rawReferencePrice,
          actualShadowFill: observation.actualShadowFill,
          intendedExecutionDate: observation.intendedExecutionDate,
          completeness: observation.completeness,
          blockedReason: observation.blockedReason,
        })),
      })),
      permissionState,
    }
  }

  /**
   * Readiness: what the research froze, what data exists, and which real trading date the
   * C4 shadow may be run for.
   *
   * The date is never guessed here or by the caller. `suggestedTradingDate` is a real
   * canonical session that is strictly after the research freeze, already closed, has a
   * benchmark bar and satisfies the minimum signal window; when no such session exists it
   * is null and the caller must not run.
   *
   * `migrationReady` is a read-only check of whether the FSI-1 tables exist. This endpoint
   * always answers, even when they do not, so an unmigrated database degrades into a clear
   * message instead of an exception.
   */
  async readiness() {
    const universe = await loadFrozenUniverse()
    const modelState = await loadModelPortfolioState()
    const [schema, dates] = await Promise.all([
      detectSchemaReadiness(),
      computeTradingDateFacts(this.clock()),
    ])

    const readiness: string = !schema.migrationReady
      ? 'migration_required'
      : dates.suggestedTradingDate
        ? 'ready_for_forward_shadow_run'
        : 'pending_first_post_freeze_trading_day'

    return {
      schemaVersion: 'fams.c4-forward-research-readiness.v1',
      strategyId: C4_STRATEGY_ID,
      candidateId: ARC1_C4_CONFIG.id,
      baselineCandidateId: ARC1_BASELINE_CONFIG.id,
      researchFreezeDate: FORWARD_SHADOW_FREEZE_DATE,
      lifecycle: 'forward_shadow',
      executionMode: 'read_only',
      engine: 'arc1-c4-signal-engine',
      frozenUniverse: {
        symbolCount: universe.universe.symbolCount,
        groupCount: universe.universe.groupCount,
        benchmark: universe.benchmark,
        evidenceDatasetHash: universe.evidenceDatasetHash,
        universeVersion: universe.universeVersion,
      },
      minimumSessionWindow: ARC1_MINIMUM_SESSION_WINDOW,
      modelPortfolioState: {
        stateAsOf: modelState.stateAsOf,
        c4: summarizeState(modelState.strategies[ARC1_C4_CONFIG.id]),
        baseline: summarizeState(modelState.strategies[ARC1_BASELINE_CONFIG.id]),
      },
      forwardValidation: 'pending',
      // Real trading dates from the canonical bars.
      latestAvailableTradingDate: dates.latestAvailableTradingDate,
      latestClosedCompleteTradingDate: dates.latestClosedCompleteTradingDate,
      suggestedTradingDate: dates.suggestedTradingDate,
      availableTradingDates: dates.availableTradingDates,
      dataReadiness: dates.dataReadiness,
      migrationReady: schema.migrationReady,
      missingTables: schema.missingTables,
      migrationGuide: schema.guide,
      blockingReasons: [
        ...(schema.migrationReady ? [] : ['migration_required']),
        ...dates.blockingReasons,
      ],
      readiness,
      // FSI-1 is a single-session decision shadow: it has no virtual fill and no
      // cross-session portfolio evolution, so it cannot produce a forward return.
      scopeStatement: 'single_session_decision_shadow_only_no_virtual_fill_no_cross_session_ledger',
      permissionState,
    }
  }
}

function summarizeState(state: any) {
  if (!state) return null
  return {
    stateAsOf: state.stateAsOf,
    equity: state.equity,
    cash: state.cash,
    reportingPeak: state.reportingPeak,
    holdingCount: state.holdingCount,
    portfolioCooldownUntilDate: state.portfolioCooldownUntilDate,
  }
}

function summarizePlan(plan: Arc1TargetPlan, candidateId: string) {
  return {
    candidateId,
    targetExposure: plan.targetExposure,
    marketBudget: plan.marketBudget,
    globalRiskScale: plan.globalRiskScale,
    localRiskScale: plan.localRiskScale,
    fundedGroupCount: plan.fundedGroupCount,
    totalTargetWeight: plan.totalTargetWeight,
    rows: plan.rows.map((row) => ({
      symbol: row.symbol,
      groupId: row.groupId,
      selected: row.selected,
      baseWeight: row.baseWeight,
      profitScale: row.profitScale,
      weight: row.weight,
      heldWeight: row.heldWeight,
      weightDelta: row.weightDelta,
      tradeBand: row.tradeBand,
      tradeBandBreached: row.tradeBandBreached,
      riskReason: row.riskReason,
    })),
  }
}

function portfolioStateFrom(seed: any): Arc1PortfolioState {
  return {
    equity: seed.equity,
    reportingPeak: seed.reportingPeak,
    localPeak: seed.localPeak,
    recoveryCounter: seed.recoveryCounter,
    riskState: seed.riskState,
    rebuildCounter: seed.rebuildCounter,
    cooldownUntilDate: seed.portfolioCooldownUntilDate ?? null,
    holdings: (seed.holdings ?? []).map((holding: any) => ({
      symbol: normalizeSymbol(holding.symbol),
      quantity: holding.quantity,
      signalCost: holding.signalCost,
      signalPeak: holding.signalPeak,
      tier20Filled: holding.tier20Filled === true,
      tier35Filled: holding.tier35Filled === true,
    })),
  }
}

function parseList(value: string | null): string[] {
  try {
    const parsed = JSON.parse(value ?? '[]')
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export const c4ForwardShadowRunService = new C4ForwardShadowRunService()
export { C4_STRATEGY_ID }
