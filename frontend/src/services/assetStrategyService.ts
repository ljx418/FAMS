import { API_BASE } from '../config/api'

/**
 * Asset strategy catalog, the unified strategy assignment resolver, the real accounts and
 * baskets, and the ARC-1 C4 forward shadow ledger.
 *
 * Every read and every write here is configuration or shadow AUDIT only. There is no order
 * endpoint in this client, and nothing here can create an order or a trade.
 */

export type AssetStrategyLifecycle = 'live' | 'forward_shadow' | 'research' | 'planned' | 'blocked'

export type AssignmentScope = 'account' | 'basket' | 'instrument'

export type ResolutionSource = 'asset_strategy_assignment' | 'position_strategy_assignment' | 'none'

export interface AssetStrategyResearchSource {
  packagePath: string
  sha256SumsSha256: string
  stageId: string
  runId: string
  gateDecision: string
  recommendation: string
  researchSnapshotAsOf: string
  researchSnapshotId: string
  researchFreezeDate: string
  configSha256: string
  engineHash: string
  evidenceDatasetHash: string
  sourceLockHash: string
}

export interface AssetStrategy {
  strategyId: string
  displayName: string
  accountScope: 'tonghuashun' | 'alipay' | 'hk_us' | 'any'
  assetClass: string
  strategyFamily: string
  lifecycle: AssetStrategyLifecycle
  executionMode: 'read_only' | 'research_only'
  runnable: boolean
  researchBaselineId: string | null
  candidateId: string | null
  historicalValidation: string
  forwardValidation: string
  liveEligible: false
  autoTradeEligible: false
  manualOrderEligible: false
  formalTradingUnlocked: false
  autoTradeUnlocked: false
  canCreateOrder: false
  orderCreateAllowed: false
  createsOrder: false
  readiness: string
  blockingReasons: string[]
  researchEvidence: {
    available: boolean
    source: AssetStrategyResearchSource | null
    historicalMetrics: Record<string, any> | null
    robustness: Record<string, any> | null
    limitations: string[]
  }
}

/** The one answer the UI reads for "which strategy governs this instrument". */
export interface EffectiveStrategy {
  symbol: string
  effectiveStrategyId: string | null
  inheritedFrom: AssignmentScope | 'legacy_position' | 'none'
  resolutionSource: ResolutionSource
  lifecycle: AssetStrategyLifecycle | null
  readiness: string | null
  blockingReasons: string[]
  researchEvidence: AssetStrategy['researchEvidence'] | null
  consideredLayers: Array<{ scope: AssignmentScope | 'legacy_position'; strategyId: string; source: ResolutionSource }>
  accountKey: string
  basketId: string
  positionId: string | null
  runnable: boolean
  ambiguity: {
    reason: 'ambiguous_legacy_assignment'
    positionIds: string[]
    legacyStrategyIds: string[]
    resolution: string
  } | null
  conflict: {
    reason: 'explicit_conflict'
    layerStrategyId: string
    legacyStrategyId: string
    legacyStatus: string
    resolution: string
  } | null
}

export interface AccountBasketOption {
  accountKey: string
  accountSource: string
  symbolCount: number
  baskets: string[]
  source: 'position_markers' | 'screenshot_capture'
}

export interface AccountsAndBaskets {
  accounts: AccountBasketOption[]
  baskets: Array<{ accountKey: string; basketId: string; symbolCount: number }>
  unresolved: string[]
}

export interface LegacyAssignment {
  positionId: string
  symbol: string
  strategyFamily: string
  status: string
  source: string
  confirmedAt: string | null
}

export interface DuplicateExposure {
  symbol: string
  kind: 'configured_in_multiple_scopes' | 'configured_and_held_elsewhere'
  locations: Array<{ scope: string; accountKey: string; basketId: string; strategyId: string; source: ResolutionSource }>
  positions: Array<{ positionId: string; quantity: number }>
  autoResolutionApplied: false
}

export interface ShadowObservation {
  symbol: string
  groupId: string | null
  decisionDate: string
  intendedExecutionDate: string | null
  signalAsOf: string
  selectedByCandidate: boolean
  selectedByBaseline: boolean
  candidateTargetWeight: number | null
  baselineTargetWeight: number | null
  rawReferencePrice: number | null
  actualShadowFill: number | null
  completeness: string
  blockedReason: string | null
}

export interface ShadowTargetRow {
  symbol: string
  groupId: string
  selected: boolean
  weight: number
  heldWeight: number
  weightDelta: number
  tradeBand: number
  tradeBandBreached: boolean
  riskReason: string | null
}

export interface ShadowRunResult {
  schemaVersion: string
  status: 'running' | 'completed' | 'partial' | 'blocked' | 'rejected'
  runId: string | null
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
    engine: string
    regime: string
    breadth20: number
    breadth60: number
    observedUniverseCount: number
    unavailableSymbolCount: number
    selectedGroupIds: string[]
    candidate: { candidateId: string; targetExposure: number; totalTargetWeight: number; rows: ShadowTargetRow[] }
    baseline: { candidateId: string; targetExposure: number; totalTargetWeight: number; rows: ShadowTargetRow[] }
    modelPortfolioState: { stateAsOf: string; holdings: number; equity: number }
  } | null
  coverage: Record<string, any> | null
  blockedReasons: string[]
  permissionState: Record<string, boolean>
}

export interface ForwardVirtualPortfolioStatus {
  portfolioId: string
  accountKey: string
  basketId: string | null
  candidateId: string
  costScenarioBps: number
  stateAsOf: string
  equity: number
  cumulativeReturn: number
  peakEquity: number
  cumulativeFees: number
  cumulativeTurnover: number
  positionCount: number
  executionCount: number
  navCount: number
  latestNav: Record<string, any> | null
}

export interface ForwardVirtualStatus {
  schemaVersion: 'fams.c4-forward-virtual-status.v1'
  migrationReady: boolean
  missingTables?: string[]
  portfolios: ForwardVirtualPortfolioStatus[]
  permissionState: Record<string, boolean>
}

export interface ForwardVirtualAdvanceResult {
  schemaVersion: 'fams.c4-forward-virtual-ledger.v1'
  status: 'advanced' | 'partial' | 'already_recorded' | 'blocked' | 'rejected'
  executionDate: string
  decisionDate: string | null
  sourceRunId: string | null
  /** The previous session's run input hash: proof of WHICH decision was eligible. */
  sourceRunInputHash: string | null
  /** Fixed wording, because "eligibility proof" and "verbatim decision input" differ. */
  sourceRunContract: string
  advancedPortfolioCount: number
  /** Portfolios that computed successfully and were committed. */
  committedPortfolioCount: number
  /** Portfolios that computed but wrote nothing, with the reason on their evidence row. */
  uncommittedPortfolioCount: number
  portfolioCount: 4
  blockedReasons: string[]
  portfolios: Array<Record<string, any>>
  permissionState: Record<string, boolean>
}

/**
 * The FSI-3 daily cycle. These types mirror the backend contract EXACTLY — the panel must
 * not be able to render a stage the API cannot return, or invent a field the panel then
 * treats as real coverage.
 */
export type C4DailyCycleStage =
  | 'ready'
  | 'before_close'
  | 'non_trading_day'
  | 'data_refresh_required'
  | 'partial'
  | 'completed'
  | 'blocked'
  | 'already_running'

export interface C4DailyCycleAxis {
  axis: 'qfq' | 'raw' | 'benchmark' | 'tradeability'
  expected: number
  complete: number
  coverageRatio: number
  missing: string[]
  invalid: string[]
}

export interface C4DailyCycleReadiness {
  schemaVersion: 'fams.c4-forward-daily-cycle-readiness.v1'
  strategyId: string
  todayInShanghai: string
  tradeDate: string
  timezone: 'Asia/Shanghai'
  sessionFinality: 'complete' | 'incomplete'
  sessionFinalityRule: string
  isWeekend: boolean
  knownLocalClosure: boolean
  benchmarkPresentOnTradeDate: boolean
  universeSymbolCount: number
  benchmarkSymbol: string
  coverage: {
    qfq: { expected: number; complete: number; missingCount: number; missing: string[] }
    raw: { expected: number; complete: number; missingCount: number; missing: string[] }
    benchmark: { expected: number; complete: number }
    tradeability: { expected: number; complete: number; missingCount: number; note: string }
  }
  stage: C4DailyCycleStage
  /**
   * Whether a bounded refresh may be STARTED right now. This is deliberately NOT the same
   * question as "is the data already complete": missing cells are the reason the refresh
   * exists, so they can never disable the trigger. Only the migration, an unclosed session
   * or a known local closure can.
   */
  triggerAllowed: boolean
  /** Axes this trigger would fetch. Empty means the day is already fully covered. */
  pendingRefresh: string[]
  triggerBlockedReason: string | null
  migrationReady: boolean
  missingTables: string[]
  blockedReasons: string[]
  permissionState: Record<string, boolean>
}

export interface C4ForwardDailyCycleResult {
  schemaVersion: 'fams.c4-forward-daily-cycle.v1'
  stage: C4DailyCycleStage
  tradeDate: string
  timezone: 'Asia/Shanghai'
  strategyId: string
  /** Derived server-side; the caller can never name a different canonical identity. */
  cycleIdempotencyKey: string
  sessionFinality: 'complete' | 'incomplete'
  runRef: string | null
  operationId: string | null
  idempotencyKey: string
  createdBy: string
  resumed: boolean
  /** The day was already finished under this identity; this is the stored result, unchanged. */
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
    outcome: string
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
    failures: Array<{ unit: string; reason: string; retryable: boolean }>
  }
  previousTradingDate: string | null
  /** Per-chain status. Neither is ever a proxy for the other. */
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
    /** Non-blocking disclosures, e.g. a missing decision-date raw reference price. */
    disclosureReasons: string[]
  } | null
  blockedReasons: string[]
  nextActions: string[]
  permissionState: Record<string, boolean>
}

export interface MigrationGuide {
  sqlPath: string
  backup: string
  dryRun: string
  apply: string
  verify: string
  rollback: string
  note: string
}

export interface TradingDateFacts {
  latestAvailableTradingDate: string | null
  latestClosedCompleteTradingDate: string | null
  /** A real canonical session, or null. The client never constructs a trading date. */
  suggestedTradingDate: string | null
  availableTradingDates: string[]
  dataReadiness: {
    universeQfqLatestDate: string | null
    universeQfqSessions: number
    benchmarkLatestDate: string | null
    benchmarkSessions: number
    symbolsWithQfqOnLatestDate: number
    minimumSessionWindow: number
    rawReferenceSymbols: number
    rawReferenceLatestDate: string | null
  }
  migrationReady: boolean
  missingTables: string[]
  migrationGuide: MigrationGuide
  blockingReasons: string[]
  scopeStatement: string
}

export interface C4ResearchReadiness {
  strategyId: string
  candidateId: string
  baselineCandidateId: string
  engine: string
  researchFreezeDate: string
  lifecycle: AssetStrategyLifecycle
  forwardValidation: string
  minimumSessionWindow: number
  frozenUniverse: {
    symbolCount: number
    groupCount: number
    benchmark: { seriesId: string; famsSymbol: string }
    evidenceDatasetHash: string
  }
  modelPortfolioState: {
    stateAsOf: string
    c4: { stateAsOf: string; equity: number; holdingCount: number } | null
    baseline: { stateAsOf: string; equity: number; holdingCount: number } | null
  }
  latestAvailableTradingDate: string | null
  latestClosedCompleteTradingDate: string | null
  suggestedTradingDate: string | null
  availableTradingDates: string[]
  dataReadiness: TradingDateFacts['dataReadiness']
  migrationReady: boolean
  missingTables: string[]
  migrationGuide: MigrationGuide
  blockingReasons: string[]
  readiness: 'migration_required' | 'ready_for_forward_shadow_run' | 'pending_first_post_freeze_trading_day'
  scopeStatement: string
  permissionState: Record<string, boolean>
}

/** FSI-6A: the persisted database-integrity evidence the readiness view consumed. */
export interface DatabaseIntegrityState {
  status: string
  blockingReason: string | null
  classification: string | null
  indexNames: string[]
  repairEligible: boolean
  /** The shape is repairable. */
  repairCandidate: boolean
  /** The evidence AND the plan were captured in a quiescent window. */
  productionIndexRepairEligibility: boolean
  capturedAt: string | null
  /** The canonical JSON body digest of the record. */
  evidenceBodySha256: string | null
  /** The physical SHA256 of the evidence FILE. A different thing. */
  evidenceFileSha256: string | null
  messageCount: number | null
  evidencePath: string | null
  /** The configured maximum age of an integrity record. */
  evidenceMaxAgeMs: number
  trust: Record<string, any> | null
  details: Record<string, any>
}

/** FSI-5A: the three readiness dimensions are reported separately, never as one boolean. */
export type ReadinessDimension = 'development' | 'production_run' | 'forward_evidence'

export interface ReadinessVerdict {
  ready: boolean
  blockingReasons: string[]
  evidence: Record<string, any>
}

export interface OperationalReadiness {
  schemaVersion: string
  tradeDate: string
  evaluatedAt: string
  developmentReady: ReadinessVerdict
  productionRunReady: ReadinessVerdict
  forwardEvidenceSufficient: ReadinessVerdict
  blockingReasonsByDimension: Record<ReadinessDimension, string[]>
  previousSession: { tradeDate: string | null; canonicalRunId: string | null; canonicalInputHash: string | null; available: boolean }
  forwardCounts: {
    completedDecisionSessions: number
    navSessions: number
    virtualExecutionSessions: number
    historicalBootstrapSessions: number
    minimumForStatement: number
  }
  permissionState: Record<string, boolean>
}

export interface PortfolioPerformance {
  portfolioId: string
  candidateId: string
  costScenarioBps: number
  sessionCount: number
  lastSession: string | null
  latestEquity: number | null
  cumulativeReturn: number | null
  maxDrawdown: number | null
  turnover: number | null
  fees: number | null
}

export interface ForwardPerformanceReport {
  schemaVersion: string
  researchFreezeDate: string
  provenanceSplit: {
    forward: { sessionCount: number; firstSession: string | null; lastSession: string | null }
    historicalBootstrap: { sessionCount: number; firstSession: string | null; lastSession: string | null }
  }
  forward: {
    sessionCount: number
    minimumForStatement: number
    statementEmitted: boolean
    suppressedReason: string | null
    portfolios: PortfolioPerformance[]
  }
  historicalBootstrap: { sessionCount: number; excludedFromForward: true; portfolios: PortfolioPerformance[] }
  blockers: Array<{ portfolioId: string; reason: string }>
  permissionState: Record<string, boolean>
}

export interface FormalProviderPreflight {
  schemaVersion: string
  tradeDate: string
  credentialPresent: boolean
  credentialStatus: 'available' | 'external_credentials_missing'
  networkRequestsIssued: number
  closedProviderSet: string[]
  configuredProviders: Array<{ provider: string; configured: boolean; reason: string | null }>
  requiredEvidenceCategories: Array<{ category: string; present: boolean; provider: string | null }>
  usableForFsi2: boolean
  blockingReasons: string[]
  coverage: { expected: number; rowsPresent: number; formallyValid: number }
  observed: { latestTradeabilityDate: string | null; formallyValidByProvider: Record<string, number>; invalidReasons: Record<string, number> }
  permissionState: Record<string, boolean>
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly details: any

  constructor(message: string, code = 'UNKNOWN', status = 0, details: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
  }
}

/** The database has not been migrated yet: the panel degrades instead of crashing. */
export const MIGRATION_REQUIRED_CODE = 'MIGRATION_REQUIRED'

export function isMigrationRequired(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === MIGRATION_REQUIRED_CODE
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = (payload as any)?.error
    throw new ApiError(error?.message || payload?.message || `HTTP ${response.status}`, error?.code || 'HTTP_ERROR', response.status)
  }
  return payload as T
}

const WORKFLOW = '/api/v1/investment-workflow'

export const assetStrategyService = {
  async listStrategies(): Promise<{ strategies: AssetStrategy[]; permissionState: Record<string, boolean> }> {
    return request(`${WORKFLOW}/asset-strategies`)
  },

  /** The accounts and baskets that really exist for this user. Never a hardcoded list. */
  async getAccounts(userId: string): Promise<AccountsAndBaskets> {
    return request(`${WORKFLOW}/asset-strategy-accounts?userId=${encodeURIComponent(userId)}`)
  },

  async getAssignments(userId: string, scope?: AssignmentScope): Promise<{ assignments: any[] }> {
    const query = new URLSearchParams({ userId })
    if (scope) query.set('scope', scope)
    return request(`${WORKFLOW}/asset-strategy-assignments?${query.toString()}`)
  },

  async getLegacyAssignments(userId: string): Promise<{ assignments: LegacyAssignment[]; migrationNote: string }> {
    return request(`${WORKFLOW}/asset-strategy-assignments/legacy?userId=${encodeURIComponent(userId)}`)
  },

  async saveAssignment(input: {
    userId: string
    scope: AssignmentScope
    accountKey?: string
    basketId?: string
    symbol?: string
    strategyId: string
    note?: string
  }): Promise<{ assignment: any; createsOrder: false }> {
    return request(`${WORKFLOW}/asset-strategy-assignments`, { method: 'POST', body: JSON.stringify(input) })
  },

  async getEffectiveStrategy(input: { userId: string; accountKey?: string; basketId?: string; symbol: string; positionId?: string }): Promise<EffectiveStrategy> {
    const query = new URLSearchParams({ userId: input.userId, symbol: input.symbol })
    if (input.accountKey) query.set('accountKey', input.accountKey)
    if (input.basketId) query.set('basketId', input.basketId)
    if (input.positionId) query.set('positionId', input.positionId)
    return request(`${WORKFLOW}/asset-strategies/effective?${query.toString()}`)
  },

  /** Read-only detection of whether the FSI-1 tables exist. */
  async getMigrationReadiness(): Promise<{ migrationReady: boolean; presentTables: string[]; missingTables: string[]; guide: MigrationGuide }> {
    return request(`${WORKFLOW}/asset-strategy-migration`)
  },

  async getDuplicateExposureWarnings(userId: string): Promise<{ duplicateExposureWarning: DuplicateExposure[]; autoResolutionApplied: false }> {
    return request(`${WORKFLOW}/asset-strategy-assignments/duplicate-exposure?userId=${encodeURIComponent(userId)}`)
  },

  /** Runs the read-only ARC-1 C4 shadow for one account, optionally narrowed to a basket. */
  async runC4ShadowReview(input: { userId: string; accountKey: string; basketId?: string; tradingDate: string; runKey: string }): Promise<ShadowRunResult> {
    return request(`${WORKFLOW}/c4-forward-shadow/runs`, { method: 'POST', body: JSON.stringify(input) })
  },

  async getC4ShadowStatus(userId: string): Promise<{
    schemaVersion: string
    runCount: number
    observationCount: number
    latest: Record<string, any> | null
    readiness: C4ResearchReadiness
    permissionState: Record<string, boolean>
  }> {
    return request(`${WORKFLOW}/c4-forward-shadow/status?userId=${encodeURIComponent(userId)}`)
  },

  async getC4ShadowHistory(userId: string, limit = 50): Promise<{
    schemaVersion: string
    runCount: number
    runs: Array<{
      runId: string
      status: string
      tradingDate: string
      accountKey: string
      basketId: string | null
      runKey: string
      expectedSymbols: string[]
      writtenSymbolCount: number
      blockedSymbolCount: number
      blockedReasons: string[]
      observations: ShadowObservation[]
    }>
    permissionState: Record<string, boolean>
  }> {
    return request(`${WORKFLOW}/c4-forward-shadow/history?userId=${encodeURIComponent(userId)}&limit=${limit}`)
  },

  /** FSI-5A. Read-only. */
  async getOperationalReadiness(input: { userId: string; accountKey: string; basketId?: string; tradeDate?: string }): Promise<OperationalReadiness> {
    const query = new URLSearchParams({ userId: input.userId, accountKey: input.accountKey })
    if (input.basketId) query.set('basketId', input.basketId)
    if (input.tradeDate) query.set('tradeDate', input.tradeDate)
    return request(`${WORKFLOW}/c4-forward-shadow/operational-readiness?${query.toString()}`)
  },

  /** FSI-5A. Read-only. Forward and historical bootstrap are reported separately. */
  async getForwardPerformance(input: { userId: string; accountKey: string; basketId?: string }): Promise<ForwardPerformanceReport> {
    const query = new URLSearchParams({ userId: input.userId, accountKey: input.accountKey })
    if (input.basketId) query.set('basketId', input.basketId)
    return request(`${WORKFLOW}/c4-forward-shadow/forward-performance?${query.toString()}`)
  },

  /** FSI-5A. Read-only. With no credential this issues ZERO network requests. */
  async getFormalProviderPreflight(input: { tradeDate: string }): Promise<FormalProviderPreflight> {
    return request(`${WORKFLOW}/c4-forward-shadow/formal-preflight?tradeDate=${encodeURIComponent(input.tradeDate)}`)
  },

  async getC4ResearchReadiness(): Promise<C4ResearchReadiness> {
    return request(`${WORKFLOW}/c4-forward-shadow/readiness`)
  },

  /** Advances only the isolated FSI-2 virtual ledger; no broker order or real position. */
  async advanceC4VirtualLedger(input: { userId: string; accountKey: string; basketId?: string; executionDate: string; advanceKey: string }): Promise<ForwardVirtualAdvanceResult> {
    return request(`${WORKFLOW}/c4-forward-shadow/virtual-ledger/advance`, { method: 'POST', body: JSON.stringify(input) })
  },

  async getC4VirtualStatus(userId: string, accountKey?: string, basketId?: string): Promise<ForwardVirtualStatus> {
    const query = new URLSearchParams({ userId })
    if (accountKey) query.set('accountKey', accountKey)
    if (basketId !== undefined) query.set('basketId', basketId)
    return request(`${WORKFLOW}/c4-forward-shadow/virtual-ledger/status?${query.toString()}`)
  },

  /**
   * Read-only readiness for the FSI-3 daily cycle. Fetches nothing and writes nothing, which
   * is what lets the panel disable the trigger with a concrete reason.
   */
  async getC4DailyCycleReadiness(params: { userId: string; tradeDate?: string }): Promise<C4DailyCycleReadiness> {
    const query = new URLSearchParams({ userId: params.userId })
    if (params.tradeDate) query.set('tradeDate', params.tradeDate)
    return request(`${WORKFLOW}/c4-forward-shadow/daily-cycle/readiness?${query.toString()}`)
  },

  /**
   * Manually trigger one FSI-3 daily cycle. This is a write audit only: it writes canonical
   * market facts, Operation audit rows and ForwardShadow* shadow rows, and it NEVER places an
   * order, a trade, a Position or a Transaction.
   */
  async runC4DailyCycle(input: {
    userId: string
    accountKey: string
    basketId?: string
    tradeDate?: string
    refreshTradeability?: boolean
  }): Promise<C4ForwardDailyCycleResult> {
    return request(`${WORKFLOW}/c4-forward-shadow/daily-cycle/run`, { method: 'POST', body: JSON.stringify(input) })
  },

  async getTonghuashunWorkflow(): Promise<{
    workflowId: string
    legacyWorkflowId: string
    displayName: string
    legacyDisplayName: string
    compatibility: { legacyRoutesPreserved: boolean; legacyServicePreserved: boolean; renamingScope: string; note: string }
    alipayWorkflowUntouched: boolean
    slots: Array<{
      slotId: string
      displayName: string
      strategyId: string | null
      status: 'implemented' | 'forward_shadow' | 'planned' | 'research_pending'
      runnable: boolean
      note: string
    }>
    permissionState: Record<string, boolean>
  }> {
    return request(`${WORKFLOW}/tonghuashun-workflow`)
  },
}
