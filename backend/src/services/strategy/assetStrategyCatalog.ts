/**
 * FAMS asset strategy catalog.
 *
 * The catalog is the single source of truth for which strategies exist, what
 * lifecycle each one is in, and what research evidence backs it. It deliberately
 * contains no database access: the catalog is static, versioned next to the research
 * binding it came from, and the API, MCP and UI all read the same definitions.
 *
 * FSI-1 registers one new strategy:
 *
 *   a_share_industry_leader_c4_shadow  A股行业龙头个股（C4影子）
 *
 * It is a FORWARD SHADOW strategy. Its historical research is accepted; its forward
 * validation has not started; and it is not live. Nothing in this file may be used to
 * justify an order.
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type AssetStrategyLifecycle =
  | 'live'
  | 'forward_shadow'
  | 'research'
  | 'planned'
  | 'blocked'

export type AssetStrategyReadiness =
  | 'ready'
  | 'pending_first_post_freeze_trading_day'
  | 'awaiting_configuration'
  | 'blocked'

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
  materializedConfig: Record<string, unknown>
}

export interface AssetStrategyEntry {
  strategyId: string
  displayName: string
  accountScope: 'tonghuashun' | 'alipay' | 'hk_us' | 'any'
  assetClass: string
  strategyFamily: string
  lifecycle: AssetStrategyLifecycle
  executionMode: 'read_only' | 'research_only'
  /** Whether a caller may actually execute this strategy. Only an implemented slot may. */
  runnable: boolean
  researchBaselineId: string | null
  candidateId: string | null
  historicalValidation: 'completed' | 'incomplete' | 'not_started'
  forwardValidation: 'pending' | 'in_progress' | 'completed' | 'not_applicable'
  // The full permission surface. Every flag is false for every strategy in this catalog:
  // nothing here can be traded, auto-traded or manually ordered.
  liveEligible: false
  autoTradeEligible: false
  manualOrderEligible: false
  formalTradingUnlocked: false
  autoTradeUnlocked: false
  canCreateOrder: false
  orderCreateAllowed: false
  createsOrder: false
  readiness: AssetStrategyReadiness
  blockingReasons: string[]
  researchEvidence: {
    available: boolean
    source: AssetStrategyResearchSource | null
    historicalMetrics: Record<string, unknown> | null
    robustness: Record<string, unknown> | null
    limitations: string[]
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const bindingPath = resolve(here, '../../../config/asset-strategies/c4-overheat-only-stock-ablation.json')

interface C4ResearchBinding {
  strategyId: string
  displayName: string
  accountScope: 'tonghuashun'
  assetClass: string
  strategyFamily: string
  lifecycle: 'forward_shadow'
  executionMode: 'read_only'
  researchBaselineId: string
  candidateId: string
  historicalValidation: 'completed'
  forwardValidation: 'pending'
  researchSource: AssetStrategyResearchSource
  historicalMetrics: Record<string, unknown>
  robustness: Record<string, unknown>
  limitations: string[]
  rejectedCandidates: unknown[]
}

const binding = JSON.parse(readFileSync(bindingPath, 'utf8')) as C4ResearchBinding

/** SHA-256 of the research binding file as it sits in the repository. */
export const C4_RESEARCH_BINDING_SHA256 = createHash('sha256')
  .update(readFileSync(bindingPath))
  .digest('hex')

/** The accepted research freeze. No forward observation may exist on or before it. */
export const C4_RESEARCH_FREEZE_DATE = binding.researchSource.researchFreezeDate

export const C4_CANDIDATE_ID = binding.researchSource.materializedConfig.id as string
export const C4_BASELINE_ID = 'r15-band6'

const c4Shadow: AssetStrategyEntry = {
  strategyId: binding.strategyId,
  displayName: binding.displayName,
  accountScope: binding.accountScope,
  assetClass: binding.assetClass,
  strategyFamily: binding.strategyFamily,
  lifecycle: binding.lifecycle,
  executionMode: binding.executionMode,
  runnable: false,
  researchBaselineId: binding.researchBaselineId,
  candidateId: binding.candidateId,
  historicalValidation: binding.historicalValidation,
  forwardValidation: binding.forwardValidation,
  liveEligible: false,
  autoTradeEligible: false,
  manualOrderEligible: false,
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
  createsOrder: false,
  readiness: 'pending_first_post_freeze_trading_day',
  blockingReasons: [
    'forward_shadow_validation_not_started',
    `no_complete_trading_day_after_research_freeze_${C4_RESEARCH_FREEZE_DATE}`,
  ],
  researchEvidence: {
    available: true,
    source: binding.researchSource,
    historicalMetrics: binding.historicalMetrics,
    robustness: binding.robustness,
    limitations: binding.limitations,
  },
}

/**
 * The catalog also carries the strategies that already exist, so a caller can resolve
 * an effective strategy across the whole product rather than only the new one. They are
 * declared here, not migrated, so nothing about the existing workflows changes.
 */
const existing: AssetStrategyEntry[] = [
  {
    strategyId: 'defensive_permanent_portfolio',
    displayName: '支付宝10/30/30/30投资组合策略',
    accountScope: 'alipay',
    assetClass: 'multi_asset_portfolio',
    strategyFamily: 'portfolio_policy',
    lifecycle: 'live',
    executionMode: 'read_only',
    runnable: true,
    researchBaselineId: 'approved_allocation_plan',
    candidateId: null,
    historicalValidation: 'completed',
    forwardValidation: 'completed',
    liveEligible: false,
    autoTradeEligible: false,
    manualOrderEligible: false,
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    createsOrder: false,
    readiness: 'ready',
    blockingReasons: [],
    researchEvidence: {
      available: true,
      source: null,
      historicalMetrics: null,
      robustness: null,
      limitations: ['沿用已批准的支付宝组合政策与既有组合回测；建议运行不代表订单执行。'],
    },
  },
  {
    strategyId: 'industry_etf_rotation',
    displayName: '行业ETF轮动',
    accountScope: 'tonghuashun',
    assetClass: 'a_share_etf',
    strategyFamily: 'industry_etf_rotation',
    lifecycle: 'live',
    executionMode: 'read_only',
    runnable: true,
    researchBaselineId: null,
    candidateId: null,
    historicalValidation: 'completed',
    forwardValidation: 'completed',
    liveEligible: false,
    autoTradeEligible: false,
    manualOrderEligible: false,
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    createsOrder: false,
    readiness: 'ready',
    blockingReasons: [],
    researchEvidence: { available: false, source: null, historicalMetrics: null, robustness: null, limitations: [] },
  },
  {
    strategyId: 'dividend_low_vol',
    displayName: 'A股红利低波',
    accountScope: 'tonghuashun',
    assetClass: 'a_share_equity',
    strategyFamily: 'dividend_low_vol',
    // FSI-1 does not implement this slot. It is declared so the UI can show it as
    // planned rather than pretending the workflow has three runnable strategies.
    lifecycle: 'research',
    executionMode: 'research_only',
    runnable: false,
    researchBaselineId: null,
    candidateId: null,
    historicalValidation: 'incomplete',
    forwardValidation: 'not_applicable',
    liveEligible: false,
    autoTradeEligible: false,
    manualOrderEligible: false,
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    createsOrder: false,
    readiness: 'blocked',
    blockingReasons: ['forward_validation_not_completed'],
    researchEvidence: { available: true, source: null, historicalMetrics: null, robustness: null, limitations: ['研究产物已存在，但前向验证和晋升门槛尚未完成，不得当作可运行策略。'] },
  },
  {
    strategyId: 'hk_us_portfolio',
    displayName: '港美股投资组合',
    accountScope: 'hk_us',
    assetClass: 'hk_us_multi_asset',
    strategyFamily: 'hk_us_portfolio',
    lifecycle: 'planned',
    executionMode: 'research_only',
    runnable: false,
    researchBaselineId: null,
    candidateId: null,
    historicalValidation: 'not_started',
    forwardValidation: 'not_applicable',
    liveEligible: false,
    autoTradeEligible: false,
    manualOrderEligible: false,
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    createsOrder: false,
    readiness: 'blocked',
    blockingReasons: ['research_protocol_not_defined', 'account_data_contract_not_ready'],
    researchEvidence: { available: false, source: null, historicalMetrics: null, robustness: null, limitations: ['当前仅冻结产品入口；没有真实研究证据，不生成建议。'] },
  },
]

export const assetStrategyCatalog: AssetStrategyEntry[] = [c4Shadow, ...existing]

export const findAssetStrategy = (strategyId: string | null | undefined) => (
  assetStrategyCatalog.find((entry) => entry.strategyId === strategyId) || null
)

export const listAssetStrategies = () => assetStrategyCatalog

export const c4ShadowStrategy = c4Shadow

/** The strategy the forward shadow ledger is allowed to write. Nothing else. */
export const FORWARD_SHADOW_STRATEGY_IDS = assetStrategyCatalog
  .filter((entry) => entry.lifecycle === 'forward_shadow')
  .map((entry) => entry.strategyId)
