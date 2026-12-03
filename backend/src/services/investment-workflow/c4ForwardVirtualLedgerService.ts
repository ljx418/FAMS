/**
 * FSI-2 C4 forward virtual ledger.
 *
 * It advances four independent virtual portfolios (C4/control x 5bp/20bp) from an
 * already-recorded FSI-1 decision. It writes only ForwardShadow* tables. It never reads
 * or writes a broker order, Transaction, Position, Operation or trade workflow.
 *
 * What the source run IS, and what it is not
 * -----------------------------------------
 * The source FSI-1 run is the PREVIOUS session's proof that a decision was taken on a
 * closed session with complete data for this scope. It is an eligibility gate, nothing
 * more. FSI-2 does NOT execute that run's stored target weights and never claims to: the
 * four portfolios evolve independently and continuously, so their current holdings and
 * risk state are not the state the previous session's decision was written against.
 *
 * That is why the plan is RECOMPUTED here from the same frozen snapshot plus each
 * portfolio's own live state, and why the portfolio-level isolation is preserved. The
 * `sourceRun` contributes its `inputHash` to this advance's own input hash as evidence of
 * which decision was eligible — alongside the market input hash and the portfolio's prior
 * result hash. Any interface that described this as consuming FSI-1's decision JSON
 * verbatim would be describing a contract this service does not implement.
 *
 * Commit is atomic and only on success
 * ------------------------------------
 * A portfolio whose advance has ANY execution- or NAV-affecting block is not committed at
 * all: no VirtualExecution row, no NavSnapshot, no `stateAsOf` advance, and no occupation
 * of the `(portfolioId, tradingDate)` NAV key. Consuming that key on a blocked result would
 * make the date permanently un-retryable after the missing data arrives. The block is
 * returned as evidence instead, and the owner records it (FSI-3 writes it to an
 * OperationTask), so the caller can supply the data and retry safely.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../db/prisma.js'
import {
  ARC1_BASELINE_CONFIG,
  ARC1_C4_CONFIG,
  computeArc1Signal,
  computeArc1TargetPlan,
  type Arc1CandidateConfig,
  type Arc1PortfolioState,
} from './arc1C4SignalEngine.js'
import { buildArc1MarketSnapshot, loadFrozenUniverse, loadModelPortfolioState } from './arc1MarketSnapshot.js'
import { C4_STRATEGY_ID } from './strategyAssignmentResolver.js'
import { decisionCompletedBeforeSessionOpen, evaluateForwardDateGate, evaluateSessionFinality, permissionState, resolveCanonicalCompletedRun } from './c4ForwardShadowRunService.js'
import {
  advanceVirtualPortfolio,
  isFormalTradeabilityFact,
  type VirtualCorporateAction,
  type VirtualExecutionBar,
  type VirtualPortfolioState,
  type VirtualPosition,
} from './forwardShadowVirtualEngine.js'

export const forwardVirtualAdvanceSchema = z.object({
  userId: z.string().min(1),
  accountKey: z.string().min(1),
  basketId: z.string().default(''),
  executionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  advanceKey: z.string().min(1).max(120),
  /**
   * Where this advance's evidence comes from.
   *
   * `forward` is the default and is what every production advance uses: the session is real
   * forward evidence. `historical_bootstrap` is reserved for isolated rehearsals that seed
   * the frozen model state; it is recorded on the execution evidence so the performance
   * read model can keep it out of forward samples permanently, whatever its date is.
   */
  provenance: z.enum(['forward', 'historical_bootstrap']).default('forward'),
})

type AdvanceInput = z.infer<typeof forwardVirtualAdvanceSchema>
type AdvanceStatus = 'advanced' | 'partial' | 'already_recorded' | 'blocked' | 'rejected'

const FSI2_TABLES = ['ForwardShadowPortfolio', 'ForwardShadowVirtualExecution', 'ForwardShadowNavSnapshot'] as const
const COST_SCENARIOS = [5, 20] as const
const SCENARIO_IMPACT_BPS = 2

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const stable = (value: unknown): string => {
  const canonical = (input: unknown): unknown => Array.isArray(input)
    ? input.map(canonical)
    : input && typeof input === 'object'
      ? Object.fromEntries(Object.entries(input as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
      : input
  return JSON.stringify(canonical(value))
}
/**
 * A price-band check that never coerces.
 *
 * `Number(null)` is `0` and `Number.isFinite(0)` is true, so the obvious `Number(x)` guard
 * silently turns a MISSING limit into a real-looking band of zero. Every nullable numeric
 * field that crosses from the database into the engine goes through this instead, so "absent"
 * stays absent all the way to the block decision.
 */
const isPositiveFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

const parse = <T>(value: string | null | undefined, fallback: T): T => {  try { return JSON.parse(value ?? '') as T } catch { return fallback }
}
const iso = (value: Date) => value.toISOString().slice(0, 10)

export interface ForwardVirtualAdvanceResult {
  schemaVersion: 'fams.c4-forward-virtual-ledger.v1'
  status: AdvanceStatus
  executionDate: string
  decisionDate: string | null
  sourceRunId: string | null
  /** The previous session's run input hash: proof of WHICH decision was eligible. */
  sourceRunInputHash: string | null
  /**
   * How the source run participated. Fixed wording, because the difference between
   * "eligibility proof" and "verbatim decision consumer" is the whole contract.
   */
  sourceRunContract: 'previous_session_eligibility_proof_only_not_verbatim_decision_input'
  advancedPortfolioCount: number
  /** Portfolios that computed successfully and were committed. */
  committedPortfolioCount: number
  /** Portfolios that computed but were NOT committed, with the reason. */
  uncommittedPortfolioCount: number
  portfolioCount: number
  blockedReasons: string[]
  portfolios: Array<Record<string, unknown>>
  permissionState: typeof permissionState
}

function result(input: AdvanceInput, status: AdvanceStatus, patch: Partial<ForwardVirtualAdvanceResult> = {}): ForwardVirtualAdvanceResult {
  return {
    schemaVersion: 'fams.c4-forward-virtual-ledger.v1', status,
    executionDate: input.executionDate, decisionDate: null, sourceRunId: null, sourceRunInputHash: null,
    sourceRunContract: 'previous_session_eligibility_proof_only_not_verbatim_decision_input',
    advancedPortfolioCount: 0, committedPortfolioCount: 0, uncommittedPortfolioCount: 0,
    portfolioCount: 4, blockedReasons: [], portfolios: [],
    permissionState, ...patch,
  }
}

async function detectFsi2Schema() {
  const placeholders = FSI2_TABLES.map(() => '?').join(',')
  const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`,
    ...FSI2_TABLES,
  )
  const found = new Set(rows.map((row) => row.name))
  const missingTables = FSI2_TABLES.filter((name) => !found.has(name))
  return { migrationReady: missingTables.length === 0, missingTables }
}

function seedPosition(row: any): VirtualPosition {
  return {
    symbol: row.symbol,
    quantity: Number(row.quantity),
    settledQuantity: Number(row.quantity),
    signalCost: Number(row.signalCost),
    signalPeak: Number(row.signalPeak),
    averageRawCost: 0,
    lastRawClose: 0,
    firstEntryDate: row.firstEntryDate ?? '2026-10-16',
    lastBuyDate: null,
    tier20Filled: row.tier20Filled === true,
    tier35Filled: row.tier35Filled === true,
  }
}

function portfolioState(row: any): VirtualPortfolioState {
  return {
    cash: Number(row.cash), equity: Number(row.equity), peakEquity: Number(row.peakEquity),
    cumulativeFees: Number(row.cumulativeFees), cumulativeTurnover: Number(row.cumulativeTurnover),
    positions: parse<VirtualPosition[]>(row.positionsJson, []),
  }
}

function arcState(state: VirtualPortfolioState, risk: any): Arc1PortfolioState {
  return {
    equity: state.equity,
    reportingPeak: Number(risk.reportingPeak ?? state.peakEquity),
    localPeak: Number(risk.localPeak ?? state.peakEquity),
    recoveryCounter: Number(risk.recoveryCounter ?? 0),
    riskState: String(risk.riskState ?? 'NORMAL'),
    rebuildCounter: Number(risk.rebuildCounter ?? 0),
    cooldownUntilDate: Number(risk.cooldownSessionsRemaining ?? 0) > 0 ? '9999-12-31' : null,
    holdings: state.positions.map((position) => ({
      symbol: position.symbol, quantity: position.quantity, signalCost: position.signalCost,
      signalPeak: position.signalPeak, tier20Filled: position.tier20Filled, tier35Filled: position.tier35Filled,
    })),
  }
}

function nextRiskState(current: any, signal: ReturnType<typeof computeArc1Signal>, advanced: VirtualPortfolioState, config: Arc1CandidateConfig) {
  const recoveringSession = signal.breadth60 >= 0.60 && signal.regime !== 'riskOff'
  const recoveryCounter = recoveringSession ? Number(current.recoveryCounter ?? 0) + 1 : 0
  let cooldownSessionsRemaining = Math.max(0, Number(current.cooldownSessionsRemaining ?? 0) - 1)
  const localPeak = Math.max(Number(current.localPeak ?? advanced.peakEquity), advanced.equity)
  const accountDrawdown = localPeak > 0 ? (localPeak - advanced.equity) / localPeak : 0
  if (accountDrawdown >= config.portfolioExit && cooldownSessionsRemaining === 0) cooldownSessionsRemaining = 20
  return {
    reportingPeak: Math.max(Number(current.reportingPeak ?? advanced.peakEquity), advanced.equity),
    localPeak,
    recoveryCounter,
    riskState: String(current.riskState ?? 'NORMAL'),
    rebuildCounter: Number(current.rebuildCounter ?? 0),
    cooldownSessionsRemaining,
  }
}

export class C4ForwardVirtualLedgerService {
  constructor(private readonly clock: () => Date = () => new Date()) {}

  /**
   * `options.now` lets the orchestrator that has ALREADY judged session finality hand the
   * same instant down, so the cycle and the ledger can never disagree about whether the
   * execution session has closed. It is never settable over REST or MCP.
   */
  async advance(rawInput: unknown, options: { now?: Date } = {}): Promise<ForwardVirtualAdvanceResult> {
    const input = forwardVirtualAdvanceSchema.parse(rawInput)
    const schema = await detectFsi2Schema()
    if (!schema.migrationReady) return result(input, 'blocked', { blockedReasons: schema.missingTables.map((table) => `migration_required:${table}`) })

    const gate = evaluateForwardDateGate(input.executionDate)
    if (!gate.allowed) return result(input, 'rejected', { blockedReasons: [gate.reason as string] })
    if (evaluateSessionFinality(input.executionDate, options.now ?? this.clock()) !== 'complete') return result(input, 'blocked', { blockedReasons: ['execution_session_not_closed'] })

    const universe = await loadFrozenUniverse()
    const executionDateValue = new Date(`${input.executionDate}T00:00:00.000Z`)
    const benchmarkSessions = await prisma.marketBarCanonical.findMany({
      where: {
        symbol: universe.benchmark.famsSymbol,
        market: universe.benchmark.market,
        dataVersion: universe.benchmark.dataVersion,
        tradeDate: { lte: executionDateValue },
      },
      select: { tradeDate: true }, orderBy: { tradeDate: 'desc' }, take: 2,
    })
    if (benchmarkSessions.length < 2 || iso(benchmarkSessions[0].tradeDate) !== input.executionDate) {
      return result(input, 'blocked', { blockedReasons: ['execution_date_is_not_a_complete_canonical_session'] })
    }
    const decisionDate = iso(benchmarkSessions[1].tradeDate)
    // The canonical resolver, not `completedAt desc`. Taking the most recently completed row
    // would advance the ledger from a revision that nobody is willing to call canonical: on a
    // day with two different completed answers the ledger would silently consume whichever
    // happened to finish last.
    const canonicalSource = await resolveCanonicalCompletedRun({
      userId: input.userId, accountKey: input.accountKey, basketId: input.basketId, tradingDate: decisionDate,
    })
    if (canonicalSource.status === 'drift') {
      return result(input, 'blocked', {
        decisionDate,
        blockedReasons: [`source_decision_canonical_unresolved:${decisionDate}`, ...canonicalSource.reasons],
      })
    }
    // The decision JSON is deliberately NOT read: FSI-2 recomputes the signal and plan from
    // its own portfolio state. This row is a previous-session eligibility proof and nothing
    // more, which is why only its identity and hashes are used.
    const sourceRun = canonicalSource.canonical
    if (!sourceRun) return result(input, 'blocked', { decisionDate, blockedReasons: ['completed_source_decision_run_missing'] })
    if (input.provenance === 'forward' && !decisionCompletedBeforeSessionOpen(sourceRun.completedAt, input.executionDate)) {
      return result(input, 'blocked', {
        decisionDate,
        sourceRunId: sourceRun.id,
        sourceRunInputHash: sourceRun.inputHash,
        blockedReasons: [`source_decision_not_forward_eligible:${decisionDate}->${input.executionDate}`],
      })
    }

    const built = await buildArc1MarketSnapshot(decisionDate)
    if (!built.snapshot || built.blockedReasons.length > 0) {
      return result(input, 'blocked', { decisionDate, sourceRunId: sourceRun.id, sourceRunInputHash: sourceRun.inputHash, blockedReasons: built.blockedReasons.length ? built.blockedReasons : ['decision_snapshot_unavailable'] })
    }
    const snapshot = built.snapshot
    const decisionIndex = built.decisionIndex

    const symbols = universe.universe.symbols
    const [rawRows, qfqRows, tradeabilityRows, actionRows] = await Promise.all([
      prisma.marketBarCanonical.findMany({
        where: { symbol: { in: symbols }, market: 'CN', timeframe: '1d', adjustType: 'none', dataVersion: 'canonical.v1', tradeDate: executionDateValue },
        select: { symbol: true, closePrice: true, volume: true, amount: true, sourceRefsJson: true, validationStatus: true, primaryProvider: true },
      }),
      prisma.marketBarCanonical.findMany({
        where: { symbol: { in: symbols }, market: 'CN', timeframe: '1d', adjustType: 'qfq', dataVersion: 'canonical.qfq.v1', tradeDate: executionDateValue },
        select: { symbol: true, closePrice: true, sourceRefsJson: true },
      }),
      prisma.marketTradeabilityDaily.findMany({
        where: { symbol: { in: symbols }, market: 'CN', dataVersion: 'tradeability.v1', tradeDate: executionDateValue },
      }),
      prisma.dlv3CorporateActionFact.findMany({
        where: {
          symbol: { in: symbols },
          OR: [{ exDate: executionDateValue }, { payoutDate: executionDateValue }],
        },
      }).catch(() => []),
    ])

    const qfqBySymbol = new Map(qfqRows.map((row) => [row.symbol, row]))
    const tradeabilityBySymbol = new Map(tradeabilityRows.map((row) => [row.symbol, row]))
    const bars = new Map<string, VirtualExecutionBar>()
    for (const row of rawRows) {
      const tradeability = tradeabilityBySymbol.get(row.symbol)
      const qfq = qfqBySymbol.get(row.symbol)
      // The formal limits only count when the whole listing/suspend/limit response set
      // landed for this symbol and date; a partially answered query contributes no price.
      const formal = isFormalTradeabilityFact(tradeability)
      bars.set(row.symbol, {
        symbol: row.symbol,
        rawClose: row.closePrice,
        qfqClose: qfq?.closePrice ?? null,
        volume: row.volume,
        amount: row.amount,
        tradeabilityStatus: (tradeability?.tradabilityStatus ?? 'unknown') as VirtualExecutionBar['tradeabilityStatus'],
        isTradable: tradeability?.isTradable === true,
        formalTradeabilityEvidence: formal,
        tradeabilityProvider: tradeability?.provider ?? null,
        // A missing limit stays missing. `Number(null)` is 0, and a "formal" band at zero
        // would report every close as a limit move — so the nullable field is passed through
        // only when it already IS a finite positive number.
        limitUp: formal && isPositiveFiniteNumber(tradeability?.limitUp) ? tradeability!.limitUp : null,
        limitDown: formal && isPositiveFiniteNumber(tradeability?.limitDown) ? tradeability!.limitDown : null,
        evidenceRefs: [
          ...parse<string[]>(row.sourceRefsJson, []),
          ...parse<string[]>(qfq?.sourceRefsJson, []),
          ...parse<string[]>(tradeability?.sourceRefsJson, []),
        ],
      })
    }

    const corporateActions: VirtualCorporateAction[] = actionRows.map((row: any) => ({
      symbol: row.symbol,
      actionId: row.actionIdentity,
      cashPerShare: iso(row.payoutDate ?? row.exDate ?? executionDateValue) === input.executionDate ? Number(row.grossCashPerShare ?? 0) : 0,
      quantityDeltaPerShare: iso(row.exDate ?? executionDateValue) === input.executionDate
        ? Number(row.bonusSharesPerShare ?? 0) + Math.max(0, Number(row.splitRatio ?? 1) - 1)
        : 0,
      verified: String(row.verificationStatus).toLowerCase().startsWith('verified'),
      evidenceRefs: parse<string[]>(row.sourceRefsJson, []),
    }))

    const modelSeed = await loadModelPortfolioState()
    const definitions = [
      { config: ARC1_C4_CONFIG, seed: modelSeed.strategies[ARC1_C4_CONFIG.id] },
      { config: ARC1_BASELINE_CONFIG, seed: modelSeed.strategies[ARC1_BASELINE_CONFIG.id] },
    ]
    const portfolioSummaries: Array<Record<string, unknown>> = []
    let advancedPortfolioCount = 0
    let uncommittedPortfolioCount = 0

    for (const definition of definitions) {
      if (!definition.seed) return result(input, 'blocked', { decisionDate, sourceRunId: sourceRun.id, sourceRunInputHash: sourceRun.inputHash, blockedReasons: [`model_seed_missing:${definition.config.id}`] })
      for (const costScenarioBps of COST_SCENARIOS) {
        const identity = {
          userId: input.userId, accountKey: input.accountKey, basketId: input.basketId,
          strategyId: C4_STRATEGY_ID, candidateId: definition.config.id, costScenarioBps,
        }
        let portfolio = await prisma.forwardShadowPortfolio.findUnique({
          where: { userId_accountKey_basketId_strategyId_candidateId_costScenarioBps: identity },
        })
        if (!portfolio) {
          const positions = definition.seed.holdings.map(seedPosition)
          const initialState = {
            stateAsOf: definition.seed.stateAsOf,
            initialEquity: Number(definition.seed.equity), cash: Number(definition.seed.cash),
            marketValue: Number(definition.seed.positionsMarketValue), equity: Number(definition.seed.equity),
            peakEquity: Number(definition.seed.reportingPeak), cumulativeFees: 0, cumulativeTurnover: 0,
            positionsJson: stable(positions),
            riskStateJson: stable({
              reportingPeak: definition.seed.reportingPeak, localPeak: definition.seed.localPeak,
              recoveryCounter: definition.seed.recoveryCounter, riskState: definition.seed.riskState,
              rebuildCounter: definition.seed.rebuildCounter, cooldownSessionsRemaining: 0,
            }),
          }
          const inputHash = sha256(stable({ identity, seed: initialState, modelSeed: modelSeed.stateAsOf }))
          try {
            portfolio = await prisma.forwardShadowPortfolio.create({ data: {
              ...identity, ...initialState, inputHash, resultHash: sha256(stable(initialState)),
            } })
          } catch (error: any) {
            if (error?.code !== 'P2002') throw error
            portfolio = await prisma.forwardShadowPortfolio.findUnique({ where: { userId_accountKey_basketId_strategyId_candidateId_costScenarioBps: identity } })
          }
        }
        if (!portfolio) throw new Error('forward shadow portfolio could not be created or joined')

        const existingNav = await prisma.forwardShadowNavSnapshot.findUnique({
          where: { portfolioId_tradingDate: { portfolioId: portfolio.id, tradingDate: input.executionDate } },
        })
        if (existingNav) {
          portfolioSummaries.push({ candidateId: definition.config.id, costScenarioBps, status: 'already_recorded', portfolioId: portfolio.id, navSnapshotId: existingNav.id, equity: existingNav.equity })
          continue
        }

        const firstAdvance = portfolio.stateAsOf === modelSeed.stateAsOf
        if ((!firstAdvance && portfolio.stateAsOf !== decisionDate) || portfolio.stateAsOf > decisionDate) {
          portfolioSummaries.push({ candidateId: definition.config.id, costScenarioBps, status: 'blocked', portfolioId: portfolio.id, reason: `non_contiguous_state:${portfolio.stateAsOf}->${decisionDate}` })
          continue
        }

        const currentState = portfolioState(portfolio)
        const currentRisk = parse<Record<string, unknown>>(portfolio.riskStateJson, {})
        const signal = computeArc1Signal(snapshot, decisionIndex, definition.config, new Set(currentState.positions.map((position) => position.symbol)))
        const plan = computeArc1TargetPlan(signal, definition.config, arcState(currentState, currentRisk), snapshot, decisionIndex)

        // A detected qfq/raw ratio change on an already-held symbol requires a verified
        // action row. This prevents a split or dividend from silently corrupting NAV.
        const actionsForCandidate = [...corporateActions]
        const actionSymbols = new Set(actionsForCandidate.filter((action) => action.verified).map((action) => action.symbol))
        for (const position of currentState.positions) {
          const decisionQfq = snapshot.qfqClose.get(position.symbol)?.[decisionIndex]
          const decisionRaw = snapshot.rawClose.get(position.symbol)?.[decisionIndex]
          const executionQfq = bars.get(position.symbol)?.qfqClose
          const executionRaw = bars.get(position.symbol)?.rawClose
          if (![decisionQfq, decisionRaw, executionQfq, executionRaw].every((value) => value !== null && value !== undefined && Number.isFinite(value))) continue
          const beforeRatio = Number(decisionQfq) / Number(decisionRaw)
          const afterRatio = Number(executionQfq) / Number(executionRaw)
          if (Math.abs(beforeRatio / afterRatio - 1) > 0.0001 && !actionSymbols.has(position.symbol)) {
            actionsForCandidate.push({ symbol: position.symbol, actionId: `unresolved-ratio-change-${input.executionDate}`, cashPerShare: 0, quantityDeltaPerShare: 0, verified: false, evidenceRefs: [] })
          }
        }

        const advanced = advanceVirtualPortfolio({
          config: definition.config, signal, plan, state: currentState,
          decisionDate, executionDate: input.executionDate, bars, corporateActions: actionsForCandidate,
          initialEquity: portfolio.initialEquity, costScenarioBps, scenarioImpactBps: SCENARIO_IMPACT_BPS,
        })
        const nextRisk = nextRiskState(currentRisk, signal, advanced.state, definition.config)

        // The market input is hashed once per advance, sorted, so two calls that read the
        // same bars in a different insertion order produce the same hash. `advanceKey` is
        // deliberately NOT part of any hash: it is a caller idempotency handle, not data,
        // and letting it vary would make identical inputs look like different ones.
        const marketInputHash = sha256(stable({ bars: [...bars.entries()].map(([symbol, bar]) => [symbol, bar]).sort((left, right) => String(left[0]).localeCompare(String(right[0]))), corporateActions: actionsForCandidate, executionDate: input.executionDate }))
        const inputHash = sha256(stable({
          identity,
          sourceRunId: sourceRun.id,
          sourceRunInputHash: sourceRun.inputHash,
          marketInputHash,
          priorPortfolioResultHash: portfolio.resultHash,
          decisionDate,
          executionDate: input.executionDate,
        }))
        const resultHash = sha256(stable({ state: advanced.state, nextRisk, executions: advanced.executions, metrics: { equity: advanced.equity, drawdown: advanced.drawdown, turnover: advanced.turnover } }))

        // Atomic commit, success only. A blocked intent means this portfolio's execution or
        // NAV is not trustworthy, so nothing at all is written for it: no execution row, no
        // NAV snapshot, no `stateAsOf` move, and crucially no claim on the
        // (portfolioId, tradingDate) NAV unique key. After the missing data arrives the same
        // call can therefore succeed where this one could not.
        if (advanced.completeness !== 'complete') {
          uncommittedPortfolioCount += 1
          portfolioSummaries.push({
            candidateId: definition.config.id, costScenarioBps, status: 'blocked_uncommitted',
            portfolioId: portfolio.id, stateAsOfBefore: portfolio.stateAsOf,
            committed: false,
            blockedReasons: advanced.blockedReasons,
            blockedIntents: advanced.executions
              .filter((row) => row.status === 'blocked')
              .map((row) => ({ symbol: row.symbol, side: row.side, blockedReason: row.blockedReason, requestedQuantity: row.requestedQuantity })),
            evidence: { marketInputHash, inputHash },
          })
          continue
        }

        try {
          await prisma.$transaction(async (tx) => {
            for (const execution of advanced.executions) {
              await tx.forwardShadowVirtualExecution.create({ data: {
                portfolioId: portfolio!.id, sourceRunId: sourceRun.id, userId: input.userId,
                accountKey: input.accountKey, basketId: input.basketId, strategyId: C4_STRATEGY_ID,
                candidateId: definition.config.id, costScenarioBps, symbol: execution.symbol,
                decisionDate, executionDate: input.executionDate, side: execution.side, status: execution.status,
                blockedReason: execution.blockedReason, targetWeight: execution.targetWeight,
                beforeQuantity: execution.beforeQuantity, requestedQuantity: execution.requestedQuantity,
                filledQuantity: execution.filledQuantity, afterQuantity: execution.afterQuantity,
                rawExecutionPrice: execution.rawExecutionPrice, adjustedFillPrice: execution.adjustedFillPrice,
                grossAmount: execution.grossAmount, feeAmount: execution.feeAmount,
                evidenceJson: stable({ ...execution.evidence, advanceKey: input.advanceKey, provenance: input.provenance }), inputHash,
                resultHash: sha256(stable(execution)),
              } })
            }
            await tx.forwardShadowNavSnapshot.create({ data: {
              portfolioId: portfolio!.id, userId: input.userId, accountKey: input.accountKey,
              basketId: input.basketId, strategyId: C4_STRATEGY_ID, candidateId: definition.config.id,
              costScenarioBps, tradingDate: input.executionDate, cash: advanced.state.cash,
              marketValue: advanced.marketValue, equity: advanced.equity, peakEquity: advanced.state.peakEquity,
              dailyReturn: advanced.dailyReturn, cumulativeReturn: advanced.cumulativeReturn,
              drawdown: advanced.drawdown, turnover: advanced.turnover, feeAmount: advanced.feeAmount,
              positionsJson: stable(advanced.state.positions), completeness: advanced.completeness,
              provenance: input.provenance,
              blockedReasonsJson: stable(advanced.blockedReasons), inputHash, resultHash,
            } })
            const updated = await tx.forwardShadowPortfolio.updateMany({
              where: { id: portfolio!.id, version: portfolio!.version },
              data: {
                cash: advanced.state.cash, marketValue: advanced.marketValue, equity: advanced.equity,
                peakEquity: advanced.state.peakEquity, cumulativeFees: advanced.state.cumulativeFees,
                cumulativeTurnover: advanced.state.cumulativeTurnover, stateAsOf: input.executionDate,
                positionsJson: stable(advanced.state.positions), riskStateJson: stable(nextRisk),
                inputHash, resultHash, version: { increment: 1 },
              },
            })
            if (updated.count !== 1) throw new Error('forward_shadow_portfolio_concurrent_update')
          })
        } catch (error: any) {
          if (error?.code === 'P2002') {
            const raced = await prisma.forwardShadowNavSnapshot.findUnique({ where: { portfolioId_tradingDate: { portfolioId: portfolio.id, tradingDate: input.executionDate } } })
            if (raced) {
              portfolioSummaries.push({ candidateId: definition.config.id, costScenarioBps, status: 'already_recorded', portfolioId: portfolio.id, navSnapshotId: raced.id, equity: raced.equity })
              continue
            }
          }
          throw error
        }

        advancedPortfolioCount += 1
        portfolioSummaries.push({
          candidateId: definition.config.id, costScenarioBps, status: 'advanced',
          portfolioId: portfolio.id, committed: true, equity: advanced.equity, cumulativeReturn: advanced.cumulativeReturn,
          drawdown: advanced.drawdown, turnover: advanced.turnover, feeAmount: advanced.feeAmount,
          fillCount: advanced.executions.filter((row) => row.status === 'filled').length,
          blockedAttemptCount: advanced.executions.filter((row) => row.status === 'blocked').length,
          evidence: { marketInputHash, inputHash },
        })
      }
    }

    const blockers = portfolioSummaries.flatMap((row) => Array.isArray(row.blockedReasons) ? row.blockedReasons as string[] : row.reason ? [String(row.reason)] : [])
    const finalStatus: AdvanceStatus = advancedPortfolioCount === 0 && portfolioSummaries.every((row) => row.status === 'already_recorded')
      ? 'already_recorded'
      : advancedPortfolioCount > 0
        ? uncommittedPortfolioCount > 0 ? 'partial' : 'advanced'
        : 'blocked'
    return result(input, finalStatus, {
      decisionDate, sourceRunId: sourceRun.id, sourceRunInputHash: sourceRun.inputHash,
      advancedPortfolioCount, committedPortfolioCount: advancedPortfolioCount,
      uncommittedPortfolioCount,
      blockedReasons: [...new Set(blockers)].sort(), portfolios: portfolioSummaries,
    })
  }

  async status(userId: string, accountKey?: string, basketId?: string) {
    const schema = await detectFsi2Schema()
    if (!schema.migrationReady) return { schemaVersion: 'fams.c4-forward-virtual-status.v1', migrationReady: false, missingTables: schema.missingTables, portfolios: [], permissionState }
    const portfolios = await prisma.forwardShadowPortfolio.findMany({
      where: { userId, ...(accountKey ? { accountKey } : {}), ...(basketId !== undefined ? { basketId } : {}) },
      orderBy: [{ candidateId: 'asc' }, { costScenarioBps: 'asc' }],
      include: { navSnapshots: { orderBy: { tradingDate: 'desc' }, take: 1 }, _count: { select: { executions: true, navSnapshots: true } } },
    })
    return {
      schemaVersion: 'fams.c4-forward-virtual-status.v1', migrationReady: true,
      portfolios: portfolios.map((portfolio) => ({
        portfolioId: portfolio.id, accountKey: portfolio.accountKey, basketId: portfolio.basketId || null,
        candidateId: portfolio.candidateId, costScenarioBps: portfolio.costScenarioBps,
        stateAsOf: portfolio.stateAsOf, equity: portfolio.equity,
        cumulativeReturn: portfolio.initialEquity > 0 ? portfolio.equity / portfolio.initialEquity - 1 : 0,
        peakEquity: portfolio.peakEquity, cumulativeFees: portfolio.cumulativeFees,
        cumulativeTurnover: portfolio.cumulativeTurnover, positionCount: parse<unknown[]>(portfolio.positionsJson, []).length,
        executionCount: portfolio._count.executions, navCount: portfolio._count.navSnapshots,
        latestNav: portfolio.navSnapshots[0] ?? null,
      })),
      permissionState,
    }
  }
}

export const c4ForwardVirtualLedgerService = new C4ForwardVirtualLedgerService()
