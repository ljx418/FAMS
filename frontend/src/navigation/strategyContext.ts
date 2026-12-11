/**
 * The shared task and strategy metadata for the normal FAMS application.
 *
 * The sidebar, the page H1, the breadcrumb, the top workflow map, the in-page strategy
 * selector and the result cards all read the names from this one module. No page writes its
 * own copy of a strategy name.
 *
 * The five canonical product names come from the confirmed experience contract
 * (FAMS_MAINLINE_UX_ALIGNMENT_2026-11-23, section 3.2). A legacy alias only maps to a
 * strategy when it is an explicit alias: anything else is refused instead of being silently
 * resolved to another strategy.
 */

export type StrategyKey =
  | 'permanent_portfolio'
  | 'industry_etf_rotation_cn'
  | 'dividend_low_vol_cn'
  | 'equity_leader_policy_cycle_cn'
  | 'qqq_us_index_research'

export type AccountWorkbench = 'alipay' | 'tonghuashun' | 'hk_us'

export type StrategyMeta = {
  key: StrategyKey
  /** The canonical product name used by the navigation, the H1 and the selector. */
  productName: string
  accountWorkbench: AccountWorkbench
  accountLabel: string
  /** The legacy deep link of the running view; null when the strategy has no running view. */
  runPath: string | null
  /** The legacy deep link of the research view; null when there is none. */
  researchPath: string | null
  /** The read-only archived detail of the accepted history. */
  archivePath: string
  /** @deprecated Advice eligibility must come from the scoped readiness check. */
  adviceEligible: boolean
  /** What the strategy currently offers, in plain words. */
  capability: string
}

export const STRATEGY_CATALOG: readonly StrategyMeta[] = Object.freeze([
  {
    key: 'permanent_portfolio',
    productName: '高防御向永久组合',
    accountWorkbench: 'alipay',
    accountLabel: '支付宝工作台',
    runPath: '/strategy-run/portfolio',
    researchPath: null,
    archivePath: '/strategy-research/history?strategy=permanent_portfolio',
    adviceEligible: false,
    capability: '运行页按账户和版本检查适用性。历史档案提供已接受的只读曲线和证据。',
  },
  {
    key: 'industry_etf_rotation_cn',
    productName: 'A股行业ETF轮动',
    accountWorkbench: 'tonghuashun',
    accountLabel: '同花顺工作台',
    runPath: '/relative-rotation',
    researchPath: null,
    archivePath: '/strategy-research/history?strategy=industry_etf_rotation_cn',
    adviceEligible: false,
    capability: '运行页按账户和版本检查适用性。历史档案提供已接受的只读曲线和证据。',
  },
  {
    key: 'dividend_low_vol_cn',
    productName: 'A股红利低波动态',
    accountWorkbench: 'tonghuashun',
    accountLabel: '同花顺工作台',
    runPath: '/strategy-run/dividend-low-vol-v3',
    researchPath: '/dividend-low-vol',
    archivePath: '/strategy-research/history?strategy=dividend_low_vol_cn',
    adviceEligible: false,
    capability: '提供原运行与研究入口，档案提供交接报告和清单。',
  },
  {
    key: 'equity_leader_policy_cycle_cn',
    productName: 'A股政策周期行业龙头',
    accountWorkbench: 'tonghuashun',
    accountLabel: '同花顺工作台',
    runPath: null,
    researchPath: '/strategy-research/equity-grid',
    archivePath: '/strategy-research/history?strategy=equity_leader_policy_cycle_cn',
    adviceEligible: false,
    capability: '原龙头个股网格是旧版结果；正式研究未准入，不产生选股、排名或行情结果。',
  },
  {
    key: 'qqq_us_index_research',
    productName: 'QQQ美股指数策略',
    accountWorkbench: 'hk_us',
    accountLabel: '港美股工作台',
    runPath: null,
    researchPath: '/strategy-research/us-index',
    archivePath: '/strategy-research/history?strategy=qqq_us_index_research',
    adviceEligible: false,
    capability: '保留原QQQ隔离规则与已接受报告；未准入逐点数据，不合成曲线。',
  },
])

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}

const STRATEGY_BY_KEY = new Map<string, StrategyMeta>(STRATEGY_CATALOG.map((item) => [item.key, item]))

/**
 * The explicit legacy aliases. An alias only maps when it is listed here: a value that is
 * neither a canonical key nor an explicit alias is refused.
 */
const STRATEGY_ALIASES: Readonly<Record<string, StrategyKey>> = Object.freeze({
  pp: 'permanent_portfolio',
  'permanent-portfolio': 'permanent_portfolio',
  'permanent_portfolio': 'permanent_portfolio',
  'classic-permanent-portfolio': 'permanent_portfolio',
  etf: 'industry_etf_rotation_cn',
  'industry-etf-rotation': 'industry_etf_rotation_cn',
  'industry_etf_rotation_cn': 'industry_etf_rotation_cn',
  dividend: 'dividend_low_vol_cn',
  'dividend-low-vol': 'dividend_low_vol_cn',
  'dividend-low-vol-v3': 'dividend_low_vol_cn',
  'dividend_low_vol_cn': 'dividend_low_vol_cn',
  leader: 'equity_leader_policy_cycle_cn',
  'equity-grid': 'equity_leader_policy_cycle_cn',
  'equity-leader-grid': 'equity_leader_policy_cycle_cn',
  'equity_leader_policy_cycle_cn': 'equity_leader_policy_cycle_cn',
  qqq: 'qqq_us_index_research',
  'us-index': 'qqq_us_index_research',
  'qqq_us_index_research': 'qqq_us_index_research',
})

export function isStrategyKey(value: unknown): value is StrategyKey {
  return typeof value === 'string' && STRATEGY_BY_KEY.has(value)
}

/**
 * Resolves a strategy reference. It returns null for an unknown value; the caller must then
 * refuse the request instead of falling back to another strategy.
 */
export function resolveStrategyKey(value: string | null | undefined): StrategyKey | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (STRATEGY_BY_KEY.has(trimmed)) return trimmed as StrategyKey
  return hasOwn(STRATEGY_ALIASES, trimmed) ? STRATEGY_ALIASES[trimmed] : null
}

export function strategyMeta(key: string | null | undefined): StrategyMeta | null {
  if (!key) return null
  return STRATEGY_BY_KEY.get(key) ?? null
}

/** The canonical product name, or the raw value when the strategy is unknown. */
export function strategyLabel(key: string | null | undefined): string {
  const meta = strategyMeta(key)
  if (meta) return meta.productName
  return typeof key === 'string' && key.length > 0 ? key : '未选择策略'
}

/** The account workbench of a strategy, or null when the strategy is unknown. */
export function strategyAccountWorkbench(key: string | null | undefined): AccountWorkbench | null {
  return strategyMeta(key)?.accountWorkbench ?? null
}

/** The account label of a strategy, or null when the strategy is unknown. */
export function strategyAccountLabel(key: string | null | undefined): string | null {
  return strategyMeta(key)?.accountLabel ?? null
}

/**
 * The strategy reference of a query string, with the raw value kept.
 *
 * `known` is false for a value that is neither a canonical key nor an explicit alias. The
 * caller then refuses the request: it never falls back to another strategy.
 */
export type WorkspaceStrategyReference = {
  /** The value the caller wrote, alias included. */
  raw: string | null
  /** The canonical key, or null when the value is unknown. */
  key: StrategyKey | null
  /** True when the raw value is a canonical key. */
  canonical: boolean
  /** True when the raw value is an explicit legacy alias. */
  alias: boolean
  /** True when the raw value can be resolved at all. */
  known: boolean
  meta: StrategyMeta | null
}

export function workspaceStrategyReference(raw: string | null | undefined): WorkspaceStrategyReference {
  if (typeof raw !== 'string') {
    return { raw: null, key: null, canonical: false, alias: false, known: false, meta: null }
  }
  const trimmed = raw.trim()
  const canonical = isStrategyKey(trimmed)
  const key = resolveStrategyKey(raw)
  return {
    raw: trimmed,
    key,
    canonical,
    alias: !canonical && key !== null,
    known: key !== null,
    meta: key ? strategyMeta(key) : null,
  }
}

/* --------------------------------------------------------------- context */

export type WorkspaceContext = {
  accountId: string | null
  strategyKey: string | null
  /** The strategy value exactly as the caller wrote it. */
  strategyRaw: string | null
  version: string | null
  scenario: string | null
  start: string | null
  end: string | null
  basketId: string | null
  currency: string | null
  runId: string | null
}

/** The only parameters that may travel between pages. */
export const WORKSPACE_CONTEXT_KEYS = [
  'accountId',
  'strategy',
  'version',
  'scenario',
  'start',
  'end',
  'basketId',
  'currency',
  'runId',
] as const

export type WorkspaceContextKey = typeof WORKSPACE_CONTEXT_KEYS[number]

const EMPTY_CONTEXT: WorkspaceContext = {
  accountId: null,
  strategyKey: null,
  strategyRaw: null,
  version: null,
  scenario: null,
  start: null,
  end: null,
  basketId: null,
  currency: null,
  runId: null,
}

/**
 * Reads the travelling context out of a query string. Only known parameters are read; an
 * unknown parameter is ignored and never forwarded.
 */
export function readWorkspaceContext(search: string): WorkspaceContext {
  const params = new URLSearchParams(search)
  const read = (key: WorkspaceContextKey) => {
    const value = params.get(key)
    return value && value.length > 0 ? value : null
  }
  const references = params.getAll('strategy')
  const strategyRaw = references.length > 1 ? references.join(', ') : params.get('strategy')
  return {
    accountId: read('accountId'),
    // Only an explicit alias resolves; an unknown strategy stays unknown and is refused.
    strategyKey: references.length > 1 ? null : resolveStrategyKey(strategyRaw),
    strategyRaw,
    version: read('version'),
    scenario: read('scenario'),
    start: read('start'),
    end: read('end'),
    basketId: read('basketId'),
    currency: read('currency'),
    runId: read('runId'),
  }
}

/** The strategy reference exactly as the caller wrote it (alias included). */
export function readStrategyParam(search: string): string | null {
  const references = new URLSearchParams(search).getAll('strategy')
  return references.length > 1 ? references.join(', ') : references[0] ?? null
}

/**
 * Builds a path that carries the known context. The caller never receives a parameter it did
 * not ask for, and a context value never authorises anything.
 */
export function withWorkspaceContext(path: string, context: Partial<WorkspaceContext>): string {
  const [pathname, existingSearch = ''] = path.split('?')
  const params = new URLSearchParams(existingSearch)
  for (const key of WORKSPACE_CONTEXT_KEYS) {
    // The URL parameter of the strategy is `strategy`. The context carries the resolved
    // key and the raw value; the raw value wins when the caller did not resolve it.
    const value = key === 'strategy'
      ? (context.strategyKey !== undefined ? context.strategyKey : context.strategyRaw)
      : context[key]
    if (value === undefined) continue
    if (value === null || value === '') params.delete(key)
    else params.set(key, value)
  }
  const query = params.toString()
  return query.length > 0 ? `${pathname}?${query}` : pathname
}

export const EMPTY_WORKSPACE_CONTEXT: WorkspaceContext = EMPTY_CONTEXT

/* ---------------------------------------------------------------- navigation */

/**
 * The context keys that apply to a target.
 *
 * A legacy deep link carries its own strategy identity: the context may never add a
 * different strategy to it. The sealed history modes carry their identity as well.
 */
const PATH_CONTEXT_KEYS: Record<string, WorkspaceContextKey[]> = {
  '/strategy-research/history': ['strategy', 'version', 'scenario', 'start', 'end'],
  '/backtest': ['strategy'],
  '/actual-performance': ['accountId', 'currency', 'start', 'end', 'basketId', 'strategy'],
  '/strategy-run': ['strategy', 'accountId'],
  '/strategy-research': ['strategy', 'version', 'scenario', 'start', 'end'],
  '/assets': ['accountId'],
  '/positions': ['accountId', 'strategy'],
  '/investment-policy': ['accountId', 'strategy'],
  '/daily-reviews': ['accountId'],
  '/transactions': ['accountId'],
  '/alerts': ['accountId'],
  '/operations': ['accountId'],
  '/analysis': ['accountId', 'strategy'],
  '/relative-rotation': ['accountId'],
  '/strategy-run/portfolio': ['accountId'],
  '/strategy-run/dividend-low-vol-v3': ['accountId'],
  '/dividend-low-vol': ['accountId'],
  '/strategy-research/equity-grid': ['accountId'],
  '/strategy-research/hk-us': ['accountId'],
  '/strategy-research/us-index': ['accountId'],
}

/** The strategy a path implies. The path itself is the identity of that strategy. */
export const IMPLIED_STRATEGY_BY_PATH: Readonly<Record<string, StrategyKey>> = Object.freeze({
  '/strategy-run/portfolio': 'permanent_portfolio',
  '/strategy-run/dividend-low-vol-v3': 'dividend_low_vol_cn',
  '/relative-rotation': 'industry_etf_rotation_cn',
  '/dividend-low-vol': 'dividend_low_vol_cn',
  '/strategy-research/equity-grid': 'equity_leader_policy_cycle_cn',
  '/strategy-research/us-index': 'qqq_us_index_research',
})

/** The strategy a backtest mode implies. */
export const IMPLIED_STRATEGY_BY_BACKTEST_MODE: Readonly<Record<string, StrategyKey>> = Object.freeze({
  'permanent-history': 'permanent_portfolio',
  'industry-etf-history': 'industry_etf_rotation_cn',
  'dividend-low-vol-v3': 'dividend_low_vol_cn',
})

function impliedStrategy(pathname: string, mode: string | null): StrategyKey | null {
  const route = pathname.replace(/\/+$/, '').toLowerCase()
  if (hasOwn(IMPLIED_STRATEGY_BY_PATH, route)) return IMPLIED_STRATEGY_BY_PATH[route]
  if (route === '/backtest' && mode && hasOwn(IMPLIED_STRATEGY_BY_BACKTEST_MODE, mode)) {
    return IMPLIED_STRATEGY_BY_BACKTEST_MODE[mode]
  }
  return null
}

function isHistoryReader(pathname: string, mode: string | null): boolean {
  const route = pathname.replace(/\/+$/, '').toLowerCase()
  return route === '/strategy-research' || route === '/strategy-research/history'
    || (route === '/backtest' && (mode === 'permanent-history' || mode === 'industry-etf-history'))
}

/** The context keys that may travel to a target. */
export function applicableContextKeys(path: string): WorkspaceContextKey[] {
  const [pathname, search = ''] = path.split('?')
  const mode = new URLSearchParams(search).get('mode')
  if (pathname === '/backtest' && isHistoryReader(pathname, mode)) {
    return ['version', 'scenario', 'start', 'end']
  }
  const keys = hasOwn(PATH_CONTEXT_KEYS, pathname) ? PATH_CONTEXT_KEYS[pathname] : ['accountId' as const]
  return impliedStrategy(pathname, mode) ? keys.filter((key) => key !== 'strategy') : keys
}

/**
 * Builds a navigation target that carries the applicable context.
 *
 * WorkspaceContext carries values only. Use the active URL to establish provenance
 * before transferring dates or archive identifiers across mainline links.
 */
export function navigationTarget(path: string, context: WorkspaceContext): string {
  const [pathname, search = ''] = path.split('?')
  const existing = new URLSearchParams(search)
  const mode = existing.get('mode')
  const location = typeof window === 'undefined' ? null : window.location
  const source = location ? new URLSearchParams(location.search) : null
  const sourceMode = source?.get('mode') ?? null
  const sourceResearch = location !== null && isHistoryReader(location.pathname, sourceMode)
  const sourcePerformance = location?.pathname.replace(/\/+$/, '') === '/actual-performance'
  const sourceConflict = location ? strategyConflict(location.pathname, location.search).conflict : false
  const sourceKey = sourceConflict ? null : context.strategyKey
    ?? (sourceResearch && location && context.strategyRaw === null ? impliedStrategy(location.pathname, sourceMode) : null)
  const targetKey = impliedStrategy(pathname, mode)
    ?? (existing.has('strategy') ? resolveStrategyKey(readStrategyParam(search)) : sourceKey)
  const sameResearchDomain = sourceResearch && !sourceConflict && isHistoryReader(pathname, mode)
  const samePerformanceDomain = sourcePerformance && pathname === '/actual-performance'
  const explicitSourceValue = (key: 'version' | 'scenario' | 'start' | 'end') =>
    source?.getAll(key).length === 1 && source.get(key) === context[key]
  const subset: Partial<WorkspaceContext> = {}
  for (const key of applicableContextKeys(path)) {
    if (existing.has(key)) continue
    if (key === 'strategy') {
      const value = sourceKey ?? context.strategyRaw
      if (value !== null && !sourceConflict && (context.strategyRaw !== null || isHistoryReader(pathname, mode))) subset.strategyKey = value
      continue
    }
    if (key === 'version' || key === 'scenario') {
      if (!sameResearchDomain || !sourceKey || sourceKey !== targetKey || !explicitSourceValue(key)) continue
    }
    if (key === 'start' || key === 'end') {
      if ((!sameResearchDomain && !samePerformanceDomain) || !explicitSourceValue(key)) continue
    }
    subset[key] = context[key]
  }
  return withWorkspaceContext(path, subset)
}

export type StrategyConflict = {
  /** True when the requested strategy contradicts the identity of the path. */
  conflict: boolean
  /** The strategy the path implies. */
  implied: StrategyKey | null
  /** The strategy the caller asked for. */
  requested: string | null
}

/** Refuses explicit unknown or contradictory strategy values on fixed routes. */
export function strategyConflict(pathname: string, search: string): StrategyConflict {
  const params = new URLSearchParams(search)
  const modes = params.getAll('mode')
  const implied = modes.map((mode) => impliedStrategy(pathname, mode)).find(Boolean)
    ?? impliedStrategy(pathname, null)
  const requested = readStrategyParam(search)
  const conflict = implied !== null && (
    (pathname.replace(/\/+$/, '').toLowerCase() === '/backtest' && modes.length > 1)
    || (requested !== null && resolveStrategyKey(requested) !== implied)
  )
  return { conflict, implied, requested }
}
