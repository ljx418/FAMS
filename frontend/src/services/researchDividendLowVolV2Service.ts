import { API_BASE } from '../config/api'

export type ResearchExecutionBoundary = {
  formalTradingUnlocked: false
  autoTradeUnlocked: false
  canCreateOrder: false
  orderCreateAllowed: false
  databaseWrites: false
  brokerApiCalls: false
}

export type FixedWindowMetric = {
  windowId: string
  scheme: 'H0' | 'H1' | 'H2' | 'H3'
  coreRatio: number
  endingEquityCny: number
  totalReturnPct: number
  cagrPct: number
  maxDrawdownPct: number
  annualizedVolatilityPct: number
  sharpe: number | null
  sortino: number | null
  calmar: number | null
  tradeCount: number
  totalFeesCny: number
  realizedTradingPnlNetCny: number
  netCashDividendsCny: number | null
  cashDividendStatus: string
  zeroCostTargetStatus: string
}

export type OverlayDecision = {
  scheme: 'H1' | 'H2' | 'H3'
  evaluationWindowCount: number
  beatH0Count: number
  beatRatePct: number
  medianExcessTotalReturnPctPoints: number
  medianMaxDrawdownImprovementPctPoints: number
  medianCagrGiveUpPctPoints: number
  medianAnnualizedTurnoverPct: number
  earningsEnhanced: { pass: boolean }
  riskControlled: { pass: boolean; failClosedReason?: string }
  accepted: boolean
}

export type ResearchSpec = {
  schemaVersion: string
  profile: 'frozen_stage4_v1'
  stage4Acceptance: 'pass_with_gates'
  evidenceLevel: string
  headlineConclusion: string
  acceptedSchemes: { primaryPreFrozenHoldout: string[]; finalTestAnnualWindows: string[] }
  frozenValidationConfiguration: {
    frozenAt: string
    execution: Record<string, unknown>
    schemes: Array<{ id: 'H0' | 'H1' | 'H2' | 'H3'; coreRatio: number }>
    baseline: Record<string, unknown>
    acceptance: Record<string, unknown>
  }
  fixedWindows: { fullHistory: FixedWindowMetric[]; recentFiveYear: FixedWindowMetric[] }
  dataSources: Record<string, { rows: number; firstDate: string; lastDate: string; mode: string; name?: string }>
  inputHashes: Record<string, string>
  mechanicalAcceptance: {
    primaryHoldout: { windowIds: string[]; decisions: OverlayDecision[] }
    finalTestAnnualWindows: { windowIds: string[]; decisions: OverlayDecision[] }
    caveat: string
  }
  capitalRecovery: Record<string, { status?: string; reason?: string } | string>
  blockers: Array<{ id: string; status: string; effect: string }>
  indexSemantics: Record<string, string>
  artifactIds: string[]
  executionBoundary: ResearchExecutionBoundary
}

export type ResearchRun = {
  schemaVersion: string
  jobId: string
  profile: 'frozen_stage4_v1'
  status: 'queued' | 'running' | 'completed' | 'failed'
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  failure: { code: string; message: string; details?: Record<string, unknown> } | null
  artifactCount: number
  executionBoundary: ResearchExecutionBoundary
}

export type ResearchArtifact = {
  artifactId: string
  fileName: string
  mediaType: string
  sha256: string
  sizeBytes: number
}

export type DividendLowVolScheme = 'H0' | 'H1' | 'H2' | 'H3'

export type DividendLowVolInteractiveBacktestRequest = {
  startDate: string
  endDate: string
  observationDate: string
  initialCapital: number
}

export type DividendLowVolEquityPoint = {
  date: string
  totalEquityCny: number
  cumulativeReturnPct: number
  drawdownPct: number
}

export type DividendLowVolPositionPoint = {
  date: string
  totalEquityCny: number
  cashCny: number
  coreQuantity: number
  coreValueCny: number
  satelliteQuantity: number
  satelliteValueCny: number
  coreWeightPct: number
  satelliteWeightPct: number
  cashWeightPct: number
  totalInvestedWeightPct: number
  holdings: DividendLowVolHoldingPoint[]
}

export type DividendLowVolBacktestInstrument = {
  instrumentId: 'SSE:512890'
  symbol: '512890'
  displayName: '红利低波ETF华泰柏瑞'
  exchange: '上交所'
  assetClass: 'cn_etf'
  currency: 'CNY'
  priceMode: 'qfqTotalReturnProxy'
  sourceLabel: '腾讯证券冻结前复权行情'
  sleeveUsage: 'core_and_satellite'
}

export type DividendLowVolHoldingPoint = {
  instrumentId: 'SSE:512890' | 'CASH:CNY'
  symbol: '512890' | 'CNY'
  displayName: '红利低波ETF华泰柏瑞' | '人民币现金'
  sleeve: 'core' | 'satellite' | 'cash'
  sleeveLabel: '核心底仓' | '卫星波段' | '现金'
  quantity: number | null
  marketValueCny: number
  weightPct: number
}

export type DividendLowVolSensitivityPoint = {
  startDate: string
  endDate: string
  observations: number
  endingEquityCny: number
  totalReturnPct: number
  annualizedReturnPct: number | null
  maxDrawdownPct: number
  peakReturnPct: number
  terminalCoreWeightPct: number
  terminalSatelliteWeightPct: number
  terminalCashWeightPct: number
  terminalInvestedWeightPct: number
}

export type DividendLowVolInteractiveBacktest = {
  schemaVersion: 'fams.dividend-low-vol-v2.interactive-backtest.v1'
  generatedAt: string
  request: DividendLowVolInteractiveBacktestRequest
  availablePeriod: { startDate: string; endDate: string; tradingDays: number }
  actualPeriod: { startDate: string; endDate: string; tradingDays: number }
  observation: { requestedDate: string; actualDate: string }
  instruments: DividendLowVolBacktestInstrument[]
  methodology: {
    summary: string
    dataMode: 'qfqTotalReturnProxy'
    executionTiming: string
    feeRateBps: number
    minimumCommissionCny: number
    slippageBps: number
    lotSize: number
    liquidateAtEnd: boolean
    frozenSchemes: string
  }
  strategies: Array<{
    strategyId: DividendLowVolScheme
    displayName: string
    coreRatio: number
    satelliteRatio: number
    metrics: {
      endingEquityCny: number
      totalReturnPct: number
      cagrPct: number
      maxDrawdownPct: number
      annualizedVolatilityPct: number
      tradeCount: number
      totalFeesCny: number
      turnoverPct: number
    }
    equityCurve: DividendLowVolEquityPoint[]
    positionCurve: DividendLowVolPositionPoint[]
    observationSlice: DividendLowVolPositionPoint
    sensitivity: DividendLowVolSensitivityPoint[]
    tradeCount: number
  }>
  sensitivityConfig: {
    sampling: 'weekly_first_trading_day'
    minimumTradingDaysForAnnualization: number
    startPointCount: number
  }
  dataTruthAudit: {
    status: 'passed'
    datasetId: string
    source: string
    rowCount: number
    firstDate: string
    lastDate: string
    inputSha256: string
    configSha256: string
    verifiedAgainstFrozenManifest: true
  }
  blockers: Array<{ id: string; status: 'blocked'; effect: string }>
  executionBoundary: ResearchExecutionBoundary
}

export class ResearchApiError extends Error {
  constructor(readonly code: string, message: string, readonly details?: Record<string, unknown>) {
    super(message)
    this.name = 'ResearchApiError'
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  })
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    throw new ResearchApiError(
      typeof payload.code === 'string' ? payload.code : `HTTP_${response.status}`,
      typeof payload.message === 'string' ? payload.message : '研究服务请求失败',
      typeof payload.details === 'object' && payload.details !== null ? payload.details as Record<string, unknown> : undefined,
    )
  }
  return payload as T
}

const BASE_PATH = '/api/v1/research/dividend-low-vol-v2'

export const researchDividendLowVolV2Api = {
  getSpec: (signal?: AbortSignal) => requestJson<ResearchSpec>(`${BASE_PATH}/spec`, { signal }),
  runInteractiveBacktest: (request: DividendLowVolInteractiveBacktestRequest, signal?: AbortSignal) => requestJson<DividendLowVolInteractiveBacktest>(`${BASE_PATH}/interactive-backtest`, {
    method: 'POST',
    body: JSON.stringify(request),
    signal,
  }),
  listRuns: (signal?: AbortSignal) => requestJson<{ runs: ResearchRun[]; executionBoundary: ResearchExecutionBoundary }>(`${BASE_PATH}/runs`, { signal }),
  startRun: () => requestJson<ResearchRun>(`${BASE_PATH}/runs`, {
    method: 'POST',
    body: JSON.stringify({ profile: 'frozen_stage4_v1' }),
  }),
  getRun: (jobId: string, signal?: AbortSignal) => requestJson<ResearchRun>(`${BASE_PATH}/runs/${encodeURIComponent(jobId)}`, { signal }),
  listArtifacts: (jobId: string, signal?: AbortSignal) => requestJson<{ artifacts: ResearchArtifact[]; executionBoundary: ResearchExecutionBoundary }>(`${BASE_PATH}/runs/${encodeURIComponent(jobId)}/artifacts`, { signal }),
  getArtifact: (jobId: string, artifactId: string, signal?: AbortSignal) => requestJson<{ artifact: ResearchArtifact; content: unknown; executionBoundary: ResearchExecutionBoundary }>(`${BASE_PATH}/runs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(artifactId)}`, { signal }),
  verifyArtifacts: (jobId: string) => requestJson<{ verified: boolean; checkedArtifactCount: number; failures: Array<{ artifactId: string; code: string }>; verifiedAt: string; executionBoundary: ResearchExecutionBoundary }>(`${BASE_PATH}/runs/${encodeURIComponent(jobId)}/verify`, {
    method: 'POST',
    body: JSON.stringify({}),
  }),
}
