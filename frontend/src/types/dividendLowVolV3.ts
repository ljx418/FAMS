export type Dlv3PageState = 'loading' | 'empty' | 'ready' | 'partial' | 'blocked' | 'failed' | 'stale' | 'unauthorized'

export type Dlv3ArtifactEntry = {
  path: string
  sha256: string
  bytes: number
  downloadUrl: string
}

export type Dlv3ArtifactManifest = {
  schemaVersion: string
  studyId: string
  generation: string
  parentArtifactHash: string | null
  artifactHash: string
  entries: Dlv3ArtifactEntry[]
}

export type Dlv3Metrics = {
  totalReturn: number | null
  cagr: number | null
  annualizedVolatility: number | null
  sharpe: number | null
  sortino: number | null
  maxDrawdown: number | null
  calmar: number | null
  dailyReturns?: number[]
  dailyReturnDates?: string[]
}

export type Dlv3PerformanceArm = {
  arm: 'R0' | 'R1' | 'R2'
  center: {
    capitalCny: number
    slippageBps: number
    metrics: Dlv3Metrics
    turnover: { grossTurnover: number; oneWayTurnover: number; fillCount: number }
    averageCashWeight: number
    fills: number
    fees: { commissionFen: number; stampDutyFen: number; slippageFen: number; dividendTaxFen: number }
  }
  uncertainty?: Record<string, unknown>
  exposure?: Record<string, unknown>
}

export type Dlv3Study = {
  userId: string
  studyId: string
  artifactGeneration: string
  parentArtifactHash: string | null
  status: string
  promotionDecision: string
  performance: Dlv3PerformanceArm[]
  coverage: Record<string, number>
  artifactManifest: Dlv3ArtifactManifest
}

export type Dlv3ReleaseState = {
  userId: string
  state: string
  status: string
  lastEventHash: string | null
  release: {
    strategyId: string
    releaseId: string
    version: string
    protocolHash: string
    codeHash: string
    dataContractHash: string
    createdAt: string
    auditHash: string
    researchContractHash: string
    evidenceRefs: Array<{ path: string; sha256: string; downloadUrl: string }>
    bundle: Record<string, unknown>
  }
  transitions: Array<Record<string, unknown>>
}

export type Dlv3MaintenanceVersion = {
  versionId: 'U2' | 'V3' | 'X2' | 'X2Q'
  role: string
  lifecycle: 'research_baseline' | 'descriptive_comparator' | 'retired_qualification'
  eligibility: 'production_ineligible'
  artifactPath: string
  artifactSha256: string
  metrics: { annualizedReturn: number; sharpe: number; sortino: number; calmar: number; maxDrawdown: number }
  failedGates: string[]
  interpretation: string
}

export type Dlv3MaintenanceCatalog = {
  schemaVersion: string
  userId: string
  status: 'research_evidence_only'
  catalog: Dlv3MaintenanceVersion[]
  capabilities: { production: false; scheduler: false; mcp: false; broker: false; orders: false; capital: false }
}

export type Dlv3U2EvidencePoint = {
  date: string
  value: number
  cumulativeReturn: number
  drawdown: number
  equityExposure: number
  cashExposure: number
  oneWayTurnover: number
  cost: number
  dividendCash: number
}

export type Dlv3ComparisonSeries = {
  id: 'B0' | 'B1' | 'P0'
  label: string
  role: 'formal_total_return' | 'proxy_only'
  proxyOnly: boolean
  sourceSha256: string
  points: Array<{ date: string; cumulativeReturn: number }>
}

export type Dlv3CompactMetricRow = {
  totalReturn: number | null
  cagr: number | null
  annualizedVolatility: number | null
  sharpe: number | null
  sortino: number | null
  maxDrawdown: number | null
  calmar: number | null
  averageCashWeight: number | null
}

export type Dlv3U2Analytics = {
  identity: { runId: string; generation: string }
  rolling: Array<{ identity: string; family: string; arm: 'R0' | 'R1' | 'R2'; status: string; startDate: string; endDate: string; observations: number; metrics: Dlv3CompactMetricRow }>
  stress: Array<{ identity: string; arm: 'R0' | 'R1' | 'R2'; status: string; dimension: string; value: string | number; metrics: Dlv3CompactMetricRow }>
  regime: {
    rule: string
    dayCount: number
    arms: Array<{ arm: 'R0' | 'R1' | 'R2'; cells: Array<{ label: string; status: string; days: number; totalReturn: number; sharpe: { value: number | null; reason: string | null }; excessVsB0: number; excessVsB1: number; averageCashWeight: number }> }>
  }
  concentration: {
    centers: Array<{ arm: 'R0' | 'R1' | 'R2'; concentration: { concentration: number | null; status: string; largestPositiveKey: string | null } }>
    structures: Array<{ identity: string; status: string; arm: 'R0' | 'R1' | 'R2'; metrics: Dlv3CompactMetricRow; concentration: number | null }>
    pairedFullWindowBootstrap: Record<string, unknown>
  }
  attribution: Array<{ arm: 'R0' | 'R1' | 'R2'; symbolContributions: Array<{ key: string; netContributionFen: number }>; industryContributions: Array<{ key: string; netContributionFen: number }> }>
}

export type Dlv3U2Evidence = {
  schemaVersion: 'dlv3.maintenance-version-evidence.v1'
  userId: string
  version: Dlv3MaintenanceVersion
  status: 'research_evidence_only'
  resultStatus: string
  artifactSha256: string
  summary: {
    metrics: Dlv3Metrics & {
      annualizedReturn: number
      omega: number
      maxDrawdownPeak: string
      maxDrawdownTrough: string
      recoveryDate: string | null
      drawdownDurationDays: number
      worstDay: number
      worstWeek: number
      worstMonth: number
    }
    averageEquityExposure: number
    annualizedTurnover: number
    capitalEfficiency: number
    turnoverEfficiency: number
    maxNameWeight: number
    maxIndustryWeight: number
    transactionCost: number
  }
  path: Dlv3U2EvidencePoint[]
  benchmarkSeries: Dlv3ComparisonSeries[]
  analytics: Dlv3U2Analytics | null
  analyticsWarning: string | null
  startSensitivity: Record<string, {
    annualizedReturn: { count: number; median: number; p10: number; worst: number; iqr: number }
    positiveShare: number
    b1OutperformanceShare: number
    medianSharpe: number
    p90Drawdown: number
    worstDrawdown: number
    heatmap: Array<{ startDate: string; anchor: string; annualizedReturn: number; sharpe: number; maxDrawdown: number }>
  }>
  gates: Array<{ id: number; pass: boolean; observed: unknown }>
  capabilities: { production: false; scheduler: false; mcp: false; broker: false; orders: false; capital: false }
}

export type Dlv3BacktestArm = 'U0' | 'U1' | 'U2' | 'U3'
export type Dlv3BacktestHolding = { symbol: string; name: string; industryCode: string; industryName: string; value: number; weight: number }
export type Dlv3BacktestCurvePoint = { date: string; value: number; cumulativeReturn: number; equityExposure: number; cashExposure: number; turnover: number }
export type Dlv3BacktestStrategy = {
  arm: Dlv3BacktestArm
  label: string
  role: 'research_baseline' | 'mechanism_comparator'
  summary: {
    metrics: { totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number; sortino: number; maxDrawdown: number; calmar: number }
    averageEquityExposure: number
    annualizedTurnover: number
    transactionCost: number
    dividends: number
    stockActionValue: number
    pricePnl: number
  }
  passedGates: number
  totalGates: number
  symbols: string[]
  curve: Dlv3BacktestCurvePoint[]
  riskSeries: Array<{ date: string; drawdown: number; recoveryTradingDays: number; rollingAnnualizedReturn: number | null }>
  returnBlocks: Record<'61' | '122', Array<{ from: string; to: string; tradingDays: number; return: number }>>
  annualReturns: Array<{ year: string; return: number }>
  grossContributions: Array<{ symbol: string; grossContribution: number; priceContribution: number; dividendContribution: number; stockActionContribution: number }>
}
export type Dlv3BacktestDashboard = {
  schemaVersion: string
  userId: string
  status: 'research_evidence_only'
  sourceIdentity: Record<string, string>
  scope: { from: string; to: string; tradingDays: number; factMaximumDate: string; holdoutReads: number; startingCapitalCny: number }
  process: Array<{ step: number; title: string; detail: string }>
  conclusion: { baseline: 'U2'; productionEligible: false; text: string }
  strategies: Dlv3BacktestStrategy[]
  entryHeatmap: Array<{ arm: Dlv3BacktestArm; horizon: number; startDate: string; anchor: string; annualizedReturn: number; sharpe: number; maxDrawdown: number }>
  rollingDistributions: Array<{ arm: Dlv3BacktestArm; horizon: number; startDate: string; annualizedReturn: number | null; sharpe: number | null; maxDrawdown: number | null }>
  instrumentRiskReturn: Array<{ symbol: string; totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number }>
  instrumentMetadata: Array<{ symbol: string; name: string; industryCode: string; industryName: string }>
  longHorizon: {
    requestedFrom: string
    requestedTo: string
    status: 'implementation_pending' | 'partial_verified_replay' | 'ready'
    availableCompleteFrom: string
    availableCompleteTo: string
    physicalStatus?: 'official_core_verified'
    physicalFrom?: string
    physicalThrough?: string
    replayStatus?: 'implementation_pending' | 'ready'
    blockerCode?: string | null
    cashflowCoverage?: number
    cashflowDerivedCandidateCoverage?: number
    appendix?: { from: string; through: string; status: string; promotionEligible: false }
    currentDelta?: { from: string; through: string; status: 'pending_non_severe_delta' | 'verified' }
    verifiedReplay?: {
      from: string
      through: string
      excludedPrefix: Record<string, unknown>
      exposedDiagnosticWindow: string
      sealedCurrentWindow: string
      pendingCurrentDelta: string
      strategy: { arm: string; overlay: string; costBps: number; parameterSearches: number; futureFactsUsed: number }
      denominators: { tradingDays: number; targets: number; startCases: number; earlyBreakerCoverage: Record<string, number> }
      totalReturn: number
      annualizedReturn: number
      averageEquityExposure: number
      conservationResidual: number
      starts: Array<{ startDate: string; endDate: string; tradingDays: number; startingValue: number; endingValue: number; totalReturn: number; annualizedReturn: number; maxConservationResidual: number }>
    }
    strategy?: Dlv3BacktestStrategy
    holdingPeriodStarts?: Array<{ startDate: string; endDate: string; holdingDays: 126 | 252 | 504; totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpeZeroRate: number | null; maxDrawdown: number; endingValue: number; conservationResidual: number }>
    reason: string
  }
  availableEntryDates: string[]
  capabilities: { production: false; scheduler: false; mcp: false; broker: false; orders: false; capital: false }
}
export type Dlv3BacktestCohort = {
  schemaVersion: string
  userId: string
  entryDate: string
  through: string
  startingCapitalCny: number
  sourceIdentity: Record<string, string>
  simulations: Array<{
    arm: Dlv3BacktestArm
    metrics: { totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number }
    riskSeries: Array<{ date: string; drawdown: number; recoveryTradingDays: number; rollingAnnualizedReturn: number | null }>
    records: Array<{ date: string; value: number; dailyReturn: number; equityExposure: number; cashExposure: number; oneWayTurnover: number; cost: number; dividendCash: number; holdings: Dlv3BacktestHolding[]; reason: string; event: boolean }>
  }>
  analytics: {
    annualReturns: Array<{ year: string; return: number }>
    returnBlocks: Record<'61' | '122', Array<{ from: string; to: string; tradingDays: number; return: number }>>
    grossContributions: Array<{ symbol: string; grossContribution: number; priceContribution: number; dividendContribution: number; stockActionContribution: number }>
    instrumentRiskReturn: Array<{ symbol: string; totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number }>
  }
}

