/**
 * The synthetic scenarios of the old business surface.
 *
 * Contract: FAMS mainline integration contract v1.1 section 7 and the R1 addendum.
 *
 * These responses are a fixed synthetic control set. They exist so that the real
 * components of the old business pages can be driven end to end inside the isolated
 * profile. They are not production data and they never replace the real G1 read: the
 * accepted research history is always served by the real presentation host out of the
 * admitted inputs.
 *
 * Every scenario carries the synthetic marker, so an answer of this host can never be
 * mistaken for a real one.
 */

export const SYNTHETIC_CONTROL_MARKER = 'x-fams-synthetic-control'
export const SYNTHETIC_CONTROL_SCENARIO_ID = 'mainline-integration-synthetic-001'

/** The operation that the synthetic permanent portfolio run answers with. */
export const SYNTHETIC_OPERATION_ID = 'synthetic-operation-001'
export const SYNTHETIC_BACKTEST_ID = 'synthetic-backtest-001'
export const SYNTHETIC_ADVICE_ID = 'synthetic-advice-001'
export const SYNTHETIC_REVIEW_ID = 'synthetic-review-001'

const OPERATIONS = {
  queued: {
    operation_id: SYNTHETIC_OPERATION_ID,
    operationId: SYNTHETIC_OPERATION_ID,
    status: 'queued',
    progressMessage: '任务已排队',
  },
  running: {
    operation_id: SYNTHETIC_OPERATION_ID,
    operationId: SYNTHETIC_OPERATION_ID,
    status: 'running',
    progressPct: 42,
    progressMessage: '正在读取真实持仓与行情',
  },
  completed: {
    operation_id: SYNTHETIC_OPERATION_ID,
    operationId: SYNTHETIC_OPERATION_ID,
    status: 'completed',
    progressPct: 100,
    progressMessage: '建议已生成',
    result: {
      backtestId: SYNTHETIC_BACKTEST_ID,
      strategyId: 'permanent_portfolio',
      adviceId: SYNTHETIC_ADVICE_ID,
      status: 'completed',
      symbols: ['SYN-000001'],
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      initialCapital: 100000,
    },
  },
  partial: {
    operation_id: SYNTHETIC_OPERATION_ID,
    operationId: SYNTHETIC_OPERATION_ID,
    status: 'partial',
    progressPct: 60,
    progressMessage: '只完成了部分标的：缺少两只标的的合格行情',
    result: {
      backtestId: SYNTHETIC_BACKTEST_ID,
      strategyId: 'permanent_portfolio',
      adviceId: SYNTHETIC_ADVICE_ID,
      status: 'partial',
      symbols: ['SYN-000001'],
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      initialCapital: 100000,
    },
  },
}

const ADVICE_SUMMARIES = [
  {
    adviceId: SYNTHETIC_ADVICE_ID,
    generatedAt: '2026-03-31T07:00:00.000Z',
    summaryText: '合成复盘输入：不执行真实交易', riskLevel: 'low', scope: 'synthetic',
    accountIds: [], accountLabels: [], actionCount: 0, executableActionCount: 0, backtestEligible: true,
    adviceType: 'grid',
    summary: '合成建议：维持当前网格，不新增仓位。',
    status: 'active',
  },
]

const ADVICE_EXECUTION_REVIEW = {
  schemaVersion: 'synthetic.mainline.integration.advice-execution-review.v1',
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  adviceId: SYNTHETIC_ADVICE_ID,
  startDate: '2026-03-31', endDate: '2026-04-01', executableActions: 0, executedActions: 0, pendingActions: 0, executionRate: 0,
  buySide: { suggestedNotional: 0, executedNotional: 0, simulatedEndValue: 0, executedEndValue: 0,
    simulatedPnl: 0, executedPnl: 0, simulatedReturnPct: null, executedReturnPct: null },
  sellSide: { suggestedNotional: 0, executedNotional: 0, suggestedCostBasis: 0, executedCostBasis: 0,
    simulatedRealizedPnl: 0, executedRealizedPnl: 0, simulatedRealizedReturnPct: null, executedRealizedReturnPct: null },
  notes: ['synthetic_control: no actual account or executions'],
  scenarios: [
    { key: 'advice_executed', label: '按建议执行', status: 'available', note: '合成样本：按建议执行的模拟成交' },
    { key: 'advice_not_executed', label: '不按建议执行', status: 'available', note: '合成样本：不执行的对照' },
    { key: 'actual_executed', label: '实际执行', status: 'insufficient', note: '合成样本：没有已确认的实际成交' },
  ],
}

const BACKTEST_RESULT = {
  schemaVersion: 'synthetic.mainline.integration.backtest-result.v1',
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  id: SYNTHETIC_BACKTEST_ID,
  status: 'completed',
  progress: 100,
  initialCapital: 100000,
  finalCapital: 103500,
  metrics: {
    totalReturn: 3.5,
    annualizedReturn: 14.2,
    maxDrawdown: 2.1,
    sharpeRatio: 1.24,
    winRate: 55,
    tradesCount: 12,
  },
  curves: [],
}

/**
 * The saved portfolio runs.
 *
 * The shape is the one the backtest history reads: `runs` with the fields of a saved run.
 */
const PORTFOLIO_HISTORY = {
  runs: [
    {
      operationId: 'synthetic-run-completed',
      runId: 'synthetic-run-completed',
      status: 'completed',
      requestedAt: '2026-03-31T07:00:00.000Z',
      createdAt: '2026-03-31T07:00:00.000Z',
      strategyId: 'permanent_portfolio',
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      initialCapital: 100000,
      resultAvailable: true,
      fixedRuleAvailable: false,
      summary: '合成样本：已完成的一次组合回测。',
    },
    {
      operationId: 'synthetic-run-failed',
      runId: 'synthetic-run-failed',
      status: 'failed',
      requestedAt: '2026-03-30T07:00:00.000Z',
      createdAt: '2026-03-30T07:00:00.000Z',
      strategyId: 'permanent_portfolio',
      startDate: '2026-01-01',
      endDate: '2026-03-30',
      initialCapital: 100000,
      resultAvailable: false,
      fixedRuleAvailable: false,
      summary: '合成样本：一次失败的组合回测，失败原因在折叠里。',
      error: { message: '合成失败：行情缺口' },
    },
  ],
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
}

/**
 * The governance history.
 *
 * The shape is the one the daily reviews read: `items` with the fields of a review.
 */
const DAILY_REVIEWS = [
  {
    id: SYNTHETIC_REVIEW_ID,
    operationId: 'synthetic-review-operation-001',
    sessionType: 'pre_close',
    triggerSource: 'manual',
    status: 'completed',
    generatedAt: '2026-03-31T07:10:00.000Z',
    completedAt: '2026-03-31T07:12:00.000Z',
    portfolio: { totalValue: 100000, cashBudget: 25000, positions: 1, reviewedAssets: 1 },
    strategyAssessment: { status: 'ready', conclusion: '合成样本：没有需要人工处理的变化' },
    counts: { gridPlans: 0, marketSnapshots: 1, positionSnapshots: 1 },
  },
]
DAILY_REVIEWS.push({ ...DAILY_REVIEWS[0], id: 'synthetic-review-002', operationId: 'synthetic-review-operation-002', generatedAt: '2026-03-30T07:10:00.000Z' })

const ALERTS = [
  { id: 'synthetic-alert-001', title: '[合成] 风险告警', message: '合成样本的告警。', level: 'warning', status: 'active' },
]

const TRANSACTIONS = [
  {
    id: 'synthetic-transaction-001',
    symbol: 'SYN-000001',
    type: 'buy',
    quantity: 100,
    price: 10.5,
    fee: 0,
    tradeDate: '2026-03-30',
  },
]

const PORTFOLIO_RUN = {
  schemaVersion: 'synthetic.mainline.integration.portfolio-run.v1',
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  runId: SYNTHETIC_OPERATION_ID,
  strategyId: 'permanent_portfolio',
  status: 'completed',
  items: [
    { symbol: 'SYN-000001', name: '合成标的', allocation: { status: 'active' }, latestDraft: { status: 'pending' } },
  ],
  coverage: { representedCount: 1, totalCount: 1, status: 'sufficient' },
  study: { period: { startDate: '2026-01-01', endDate: '2026-03-31' }, strategies: [],
    conclusion: { headline: '合成运行结果已读回；不代表真实组合建议' } },
}

const PORTFOLIO_TEMPLATES = ['all_weather', 'permanent_portfolio', 'china_60_40', 'china_golden_butterfly',
  'dividend_low_vol_60_40', 'current_holdings_buy_and_hold'].map(strategyId => ({ strategyId, displayName: `[合成] ${strategyId}`, components: [] }))
const SAVED_PORTFOLIO_RESULT = { runId: 'synthetic-run-completed', schemaVersion: 'synthetic.saved-result.v1',
  request: { startDate: '2026-01-01', endDate: '2026-03-31', initialCapital: 100000,
    portfolioStrategyIds: ['permanent_portfolio', 'current_holdings_buy_and_hold'] },
  strategies: [], allowedActions: ['RESEARCH'], prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
  notTradingAdvice: true, formalTradingUnlockChecklist: { formalTradingUnlocked: false, blockers: ['synthetic_control_only'] } }
const SCENARIO_RESULT = { status: 'available', replayMode: 'saved_advice_replay',
  source: { type: 'advice', id: SYNTHETIC_ADVICE_ID },
  inputSnapshot: { snapshotHash: 'b'.repeat(64), startDate: '2026-03-31', endDate: '2026-04-01', observedThrough: '2026-04-01' },
  dataHealth: { status: 'synthetic_control', providers: ['synthetic_control'], observedThrough: '2026-04-01', actualTransactionReconciliation: 'synthetic_control' },
  scenarios: ['follow_advice', 'hold_without_action', 'actual_transactions'].map((id, index) => ({
    id, label: ['按建议执行（合成）', '不执行（合成）', '实际执行（合成）'][index],
    curve: [{ date: '2026-03-31', equity: 100000, cumulativeReturnPercent: 0, drawdownPercent: 0 },
      { date: '2026-04-01', equity: 100000, cumulativeReturnPercent: 0, drawdownPercent: 0 }],
    metrics: { totalReturnPercent: 0, maxDrawdownPercent: 0, startValue: 100000, endValue: 100000 }, executedEvents: [],
  })), evidenceRefs: ['synthetic_control'], blockedReasons: [],
  permissionState: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false } }
const REVIEW_WORKFLOW = { schemaVersion: 'synthetic.review-workflow.v1', reviewId: SYNTHETIC_REVIEW_ID,
  reviewStatus: 'completed', sessionType: 'pre_close', reviewGeneratedAt: '2026-03-31T07:10:00Z',
  nodes: [], edges: [], attentionCandidates: [], snapshotCounts: { positionSnapshots: 0, marketSnapshots: 0, gridPlans: 0, gridOrderDrafts: 0 },
  captureSummary: { confirmedCaptureCount: 0, confirmedRowCount: 0, latestConfirmedAt: null,
    latestDocumentType: null, latestVisionProvider: null, latestCaptureRef: null },
  executionBoundary: { planDraftOnly: true, formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false } }
const C4_READINESS = { migrationReady: false, missingTables: ['synthetic_control_no_business_database'],
  suggestedTradingDate: null, researchFreezeDate: '2026-03-31',
  migrationGuide: { sqlPath: 'synthetic_control_not_a_real_migration.sql', backup: 'not_applicable', dryRun: 'not_applicable',
    apply: 'not_authorized', verify: 'synthetic_control', rollback: 'not_applicable', note: '隔离控制，没有业务数据库' },
  frozenUniverse: { symbolCount: 0, groupCount: 0, benchmark: { seriesId: 'synthetic_control' } }, modelPortfolioState: {} }
const C4_BLOCKED = { ready: false, blockingReasons: ['synthetic_control_no_business_database'] }

const ROTATION_HOLDINGS = {
  schemaVersion: 'synthetic.mainline.integration.rotation-holdings.v1',
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  coverage: { representedCount: 1, totalCount: 1, status: 'sufficient' },
  items: [
    {
      symbol: 'SYN-000002',
      name: '合成轮动标的',
      market: 'CN',
      freshness: 'fresh',
      readiness: 'verified',
      quadrant: 'leading',
      relativeStrength: 1.2,
      allocation: { status: 'active', ratio: 0.1 },
      latestDraft: { status: 'pending' },
    },
  ],
}

const ROTATION_TIMELINE = {
  schemaVersion: 'synthetic.mainline.integration.rotation-timeline.v1',
  synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  dates: ['2026-01-01', '2026-02-01', '2026-03-01'],
  items: [
    { symbol: 'SYN-000002', name: '合成轮动标的', market: 'CN', freshness: 'fresh', readiness: 'verified', quadrant: 'leading', relativeStrength: 1.2, history: [{ date: '2026-01-01', value: 100 }, { date: '2026-02-01', value: 104 }, { date: '2026-03-01', value: 108 }] },
  ],
}

/**
 * The route table of the synthetic host.
 *
 * The order matters: the first match answers.
 */
const ROUTES = [
  { method: 'GET', path: '/api/v1/captures/vision/status', scenario: 'vision-unconfigured', status: 200,
    body: { configured: false, model: null, consentRequiredPerUpload: true, manualStructuredInputAvailable: true, secretsRedacted: true } },
  { method: 'GET', path: '/api/v1/investment-workflow/strategy-assignments', scenario: 'assignments-empty', status: 200, body: { assignments: [] } },
  { method: 'GET', path: '/api/v1/positions/by-tag/default', scenario: 'bins-empty', status: 200, body: { bins: [], totalValue: 0 } },
  { method: 'GET', path: '/api/v1/positions/targets/default', scenario: 'targets-empty', status: 200, body: {} },
  { method: 'GET', path: '/api/v1/positions/allocation-plan/default', scenario: 'allocation-absent', status: 200, body: null },
  { method: 'GET', path: '/api/v1/investment-workflow/c4-forward-shadow/readiness', scenario: 'c4-readiness', status: 200, body: C4_READINESS },
  { method: 'GET', path: '/api/v1/investment-workflow/c4-forward-shadow/daily-cycle/readiness', scenario: 'c4-cycle-unavailable', status: 200,
    body: { schemaVersion: 'fams.c4-forward-daily-cycle-readiness.v1', strategyId: 'synthetic_control',
      todayInShanghai: '2026-03-31', tradeDate: '2026-03-31', timezone: 'Asia/Shanghai', sessionFinality: 'incomplete',
      sessionFinalityRule: 'synthetic_control', isWeekend: false, knownLocalClosure: false, benchmarkPresentOnTradeDate: false,
      universeSymbolCount: 0, benchmarkSymbol: 'synthetic_control',
      coverage: { qfq: { expected: 0, complete: 0, missingCount: 0, missing: [] }, raw: { expected: 0, complete: 0, missingCount: 0, missing: [] },
        benchmark: { expected: 0, complete: 0 }, tradeability: { expected: 0, complete: 0, missingCount: 0, note: 'synthetic_control' } },
      stage: 'blocked', triggerAllowed: false, pendingRefresh: [], triggerBlockedReason: 'synthetic_control_no_business_database',
      migrationReady: false, missingTables: ['synthetic_control_no_business_database'], blockedReasons: ['synthetic_control'], permissionState: {} } },
  { method: 'GET', path: '/api/v1/investment-workflow/c4-forward-shadow/operational-readiness', scenario: 'c4-ops', status: 200,
    body: { developmentReady: C4_BLOCKED, productionRunReady: C4_BLOCKED, forwardEvidenceSufficient: C4_BLOCKED,
      forwardCounts: { completedDecisionSessions: 0, navSessions: 0, minimumForStatement: 20 } } },
  { method: 'GET', path: '/api/v1/investment-workflow/c4-forward-shadow/forward-performance', scenario: 'c4-no-performance', status: 200,
    body: { forward: { sessionCount: 0, minimumForStatement: 20, statementEmitted: false, suppressedReason: 'synthetic_control', portfolios: [] }, historicalBootstrap: { sessionCount: 0 } } },
  { method: 'GET', path: '/api/v1/investment-workflow/c4-forward-shadow/formal-preflight', scenario: 'c4-no-provider', status: 200,
    body: { credentialPresent: false, credentialStatus: 'missing', usableForFsi2: false, networkRequestsIssued: 0, observed: { latestTradeabilityDate: null } } },
  { method: 'GET', path: '/api/v1/daily-reviews/synthetic-review-001/workflow', scenario: 'review-workflow', status: 200, body: REVIEW_WORKFLOW },
  { method: 'GET', path: '/api/v1/daily-reviews/synthetic-review-002/workflow', scenario: 'review-workflow', status: 200, body: { ...REVIEW_WORKFLOW, reviewId: 'synthetic-review-002' } },
  { method: 'GET', path: '/api/v1/portfolio-backtest/lookthrough-long-horizon/runs', scenario: 'long-history-empty', status: 200, body: { runs: [], defaultOperationId: null } },
  { method: 'GET', path: '/health', scenario: 'health', status: 200, body: { status: 'ok', database: 'ok', operations: { runningOperations: 0, queuedOperations: 0 } } },
  { method: 'GET', path: '/api/v1/health', scenario: 'health', status: 200, body: { status: 'ok', database: 'ok', operations: { runningOperations: 0, queuedOperations: 0 } } },
  { method: 'GET', path: '/api/v1/positions', scenario: 'dashboard-positions', status: 200, body: { data: [], summary: { totalValue: 0, totalCost: 0, totalPnl: 0, totalPnlPercent: 0, positionsCount: 0, cashValue: 0, cashWeight: 0 } } },
  { method: 'GET', path: '/api/v1/alerts/stats/active-count', scenario: 'dashboard-alert-count', status: 200, body: { count: 0 } },
  { method: 'GET', path: '/api/v1/analysis/advice-summaries', scenario: 'advice-summaries', status: 200, body: { items: ADVICE_SUMMARIES } },
  { method: 'GET', path: '/api/v1/backtest/scenario-comparison/point-in-time-sources', scenario: 'point-sources', status: 200, body: { sources: [] } },
  { method: 'GET', path: '/api/v1/backtest/grid-replay/sources', scenario: 'grid-sources', status: 200, body: { sources: [] } },
  { method: 'GET', path: '/api/v1/portfolio-backtest/templates', scenario: 'templates', status: 200, body: { templates: PORTFOLIO_TEMPLATES } },
  { method: 'GET', path: '/api/v1/portfolio-backtest/runs/latest-compatible', scenario: 'latest', status: 200, body: { found: false } },
  { method: 'GET', path: '/api/v1/investment-workflow/asset-strategies', scenario: 'catalog', status: 200, body: { strategies: [] } },
  { method: 'GET', path: '/api/v1/investment-workflow/strategy-performance', scenario: 'performance', status: 200, body: { entries: [] } },
  { method: 'GET', path: '/api/v1/investment-workflow/asset-strategy-config/defensive_permanent_portfolio/versions', scenario: 'versions', status: 200, body: { versions: [] } },
  { method: 'GET', path: '/api/v1/investment-policy/current', scenario: 'policy', status: 200, body: { status: 'synthetic_control', policy: null } },
  { method: 'GET', path: '/api/v1/portfolio-backtest/alipay-comparison/active-plan', scenario: 'active-plan', status: 200, body: { plan: null } },
  { method: 'GET', path: '/api/v1/alerts/unread', scenario: 'alerts-unread', status: 200, body: [] },
  { method: 'GET', path: '/api/v1/alerts', scenario: 'alerts', status: 200, body: { data: ALERTS, total: ALERTS.length } },
  { method: 'GET', path: '/api/v1/transactions', scenario: 'transactions', status: 200, body: { data: TRANSACTIONS } },
  { method: 'GET', path: '/api/v1/daily-reviews', scenario: 'daily-reviews', status: 200, body: { schemaVersion: 'synthetic.mainline.integration.daily-reviews.v1', items: DAILY_REVIEWS, nextCursor: null, hasMore: false, synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID } },
  { method: 'GET', path: '/api/v1/backtest/advice-summaries', scenario: 'advice-summaries', status: 200, body: { data: ADVICE_SUMMARIES } },
  { method: 'GET', path: '/api/v1/backtest/advice-execution-review', scenario: 'advice-execution-review', status: 200, body: ADVICE_EXECUTION_REVIEW },
  { method: 'GET', path: '/api/v1/backtest/results', scenario: 'backtest-results', status: 200, body: { data: [BACKTEST_RESULT] } },
  { method: 'GET', path: '/api/v1/operations/queued', scenario: 'operation-queued', status: 200, body: OPERATIONS.queued },
  { method: 'GET', path: '/api/v1/operations/running', scenario: 'operation-running', status: 200, body: OPERATIONS.running },
  { method: 'GET', path: '/api/v1/operations/partial', scenario: 'operation-partial', status: 200, body: OPERATIONS.partial },
  { method: 'GET', path: '/api/v1/operations/completed', scenario: 'operation-completed', status: 200, body: OPERATIONS.completed },
  { method: 'GET', path: '/api/v1/portfolio-backtest/alipay-comparison/runs', scenario: 'portfolio-run-list', status: 200, body: { runs: [] } },
  { method: 'GET', path: '/api/v1/portfolio-backtest/runs', scenario: 'portfolio-history', status: 200, body: PORTFOLIO_HISTORY },
  { method: 'GET', path: '/api/v1/relative-rotation/holdings', scenario: 'rotation-holdings', status: 200, body: ROTATION_HOLDINGS },
  { method: 'GET', path: '/api/v1/relative-rotation/universe/timeline', scenario: 'rotation-timeline', status: 200, body: ROTATION_TIMELINE },
  { method: 'GET', path: '/api/v1/relative-rotation/watchlist', scenario: 'rotation-watchlist', status: 200, body: { data: [] } },
]

/** The dynamic routes: they carry an identifier in the path. */
const DYNAMIC_ROUTES = [
  { method: 'GET', pattern: /^\/api\/v1\/analysis\/advice\/[^/]+$/, scenario: 'advice-detail', status: 200, body: { ...ADVICE_SUMMARIES[0], actions: [], evidenceRefs: [] } },
  { method: 'GET', pattern: /^\/api\/v1\/portfolio-backtest\/runs\/synthetic-run-completed$/, scenario: 'saved-portfolio-result', status: 200, body: { operationId: 'synthetic-run-completed', status: 'completed', result: SAVED_PORTFOLIO_RESULT } },
  { method: 'GET', pattern: /^\/api\/v1\/operations\/([^/]+)$/, scenario: 'operation', status: 200, body: OPERATIONS.completed },
  { method: 'GET', pattern: /^\/api\/v1\/backtest\/results\/([^/]+)$/, scenario: 'backtest-result', status: 200, body: BACKTEST_RESULT },
  { method: 'GET', pattern: /^\/api\/v1\/portfolio-backtest\/alipay-comparison\/runs\/([^/]+)$/, scenario: 'portfolio-run', status: 200, body: PORTFOLIO_RUN },
  { method: 'GET', pattern: /^\/api\/v1\/daily-reviews\/synthetic-review-00[12]$/, scenario: 'daily-review', status: 200,
    body: { ...DAILY_REVIEWS[0], synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
      report: { reviewId: SYNTHETIC_REVIEW_ID, portfolio: { totalValue: 0, cashBudget: 0, positions: 0, reviewedAssets: 0 },
        assets: [], errors: [], strategy: { assessment: { status: 'synthetic_control', conclusion: '合成复盘证据' } } } } },
]

/** The write routes of the synthetic host. */
const WRITE_ROUTES = [
  { method: 'POST', path: '/api/v1/daily-reviews/alipay-one-click/preflight', scenario: 'preflight-blocked', status: 200,
    body: { status: 'blocked', canRun: false, blockers: ['synthetic_control_no_real_input'], warnings: [], sourceSnapshot: null } },
  { method: 'POST', path: '/api/v1/backtest/scenario-comparison', scenario: 'scenario-comparison', status: 200, body: SCENARIO_RESULT },
  { method: 'POST', path: '/api/v1/operations/run-backtest', scenario: 'run-backtest', status: 200, body: OPERATIONS.queued },
  { method: 'POST', path: '/api/v1/portfolio-backtest/alipay-comparison/run', scenario: 'portfolio-run-submit', status: 200, body: OPERATIONS.queued },
  { method: 'POST', path: '/api/v1/relative-rotation/portfolio-universe/refresh', scenario: 'rotation-refresh', status: 200, body: { completedTargets: 1, requestedTargets: 1 } },
]

/** The observable lifecycle of a synthetic operation. */
export const SYNTHETIC_OPERATION_LIFECYCLE = ['queued', 'running', 'completed']

/**
 * The state of a synthetic operation after `step` reads.
 *
 * The lifecycle is real: the first read is queued, the second is running and the third is
 * the terminal state. A UI probe can therefore observe the progress and the stop instead
 * of a constant answer.
 */
export function syntheticOperationState(operationId, step) {
  const index = Math.min(Math.max(0, Number(step) || 0), SYNTHETIC_OPERATION_LIFECYCLE.length - 1)
  const state = SYNTHETIC_OPERATION_LIFECYCLE[index]
  return {
    ...OPERATIONS[state],
    operation_id: operationId,
    operationId,
    synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
  }
}

/**
 * Resolves a request against the route table.
 *
 * The result is `null` when no route matches: the host returns an explicit 404.
 */
export function syntheticRoute(method, pathname) {
  const upper = String(method || 'GET').toUpperCase()
  for (const route of ROUTES) {
    if (route.method === upper && route.path === pathname) return route
  }
  for (const route of WRITE_ROUTES) {
    if (route.method === upper && route.path === pathname) return route
  }
  for (const route of DYNAMIC_ROUTES) {
    if (route.method === upper && route.pattern.test(pathname)) return route
  }
  return null
}

/** The receipt of the route table. It documents what the synthetic host answers. */
export function syntheticRouteReceipt() {
  return {
    synthetic_control: SYNTHETIC_CONTROL_SCENARIO_ID,
    marker: SYNTHETIC_CONTROL_MARKER,
    staticRoutes: ROUTES.map((route) => ({ method: route.method, path: route.path, scenario: route.scenario })),
    dynamicRoutes: DYNAMIC_ROUTES.map((route) => ({ method: route.method, pattern: String(route.pattern), scenario: route.scenario })),
    writeRoutes: WRITE_ROUTES.map((route) => ({ method: route.method, path: route.path, scenario: route.scenario })),
  }
}

export const SYNTHETIC_SCENARIOS = {
  OPERATIONS,
  ADVICE_SUMMARIES,
  ADVICE_EXECUTION_REVIEW,
  BACKTEST_RESULT,
  PORTFOLIO_HISTORY,
  DAILY_REVIEWS,
  ALERTS,
  TRANSACTIONS,
  PORTFOLIO_RUN,
  ROTATION_HOLDINGS,
  ROTATION_TIMELINE,
}
