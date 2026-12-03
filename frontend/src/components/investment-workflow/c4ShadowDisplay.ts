import type { AssetStrategyLifecycle } from '../../services/assetStrategyService'

/**
 * Display helpers for the strategy assignment and C4 shadow UI.
 *
 * These are pure functions so the presentation rules can be verified without a browser.
 *
 * Two different kinds of number appear on this page and they must never share a formatter:
 *
 *   - PERCENT POINTS. The research metrics are already expressed in percent points, so
 *     18.2689074535 means 18.27%. Formatting it again as a ratio would print 1826.89%.
 *   - RATIO. A target weight is a ratio, so 0.10 means 10.00%. Printing it as percent
 *     points would print 0.10%.
 */

export const LIFECYCLE_BADGE: Record<AssetStrategyLifecycle, { label: string; color: string }> = {
  live: { label: 'live', color: 'green' },
  forward_shadow: { label: 'shadow', color: 'blue' },
  research: { label: 'research', color: 'purple' },
  planned: { label: 'planned', color: 'default' },
  blocked: { label: 'blocked', color: 'red' },
}

export const INHERITANCE_LABEL: Record<string, string> = {
  instrument: '标的级配置',
  basket: '策略篮子配置',
  account: '账户默认配置',
  legacy_position: '旧持仓策略（兼容适配）',
  none: '未配置',
}

export function lifecycleBadge(lifecycle: AssetStrategyLifecycle | null | undefined) {
  const key = (lifecycle || 'blocked') as AssetStrategyLifecycle
  return LIFECYCLE_BADGE[key] || LIFECYCLE_BADGE.blocked
}

export function inheritanceText(inheritedFrom: string | null | undefined) {
  return INHERITANCE_LABEL[inheritedFrom || 'none'] || INHERITANCE_LABEL.none
}

/**
 * The waiting state is NOT a failure. It is the expected condition until the first
 * complete trading session after the research freeze exists, and the UI must say so
 * plainly instead of showing an error or implying data is missing.
 */
export function pendingMessage(freezeDate: string, pending: boolean) {
  return pending
    ? `等待 ${freezeDate} 之后首个完整交易日，不能使用历史数据补写前瞻记录。`
    : ''
}

const UNAVAILABLE = 'unavailable'

function isUsable(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** A value that is ALREADY in percent points: 18.2689 -> "18.27%". */
export function formatPercentPoints(value: number | null | undefined, digits = 2) {
  if (!isUsable(value)) return UNAVAILABLE
  return `${value.toFixed(digits)}%`
}

/** A value that is ALREADY a percent-point difference: 4.15 -> "4.15pp". */
export function formatPercentPointDelta(value: number | null | undefined, digits = 2) {
  if (!isUsable(value)) return UNAVAILABLE
  return `${value.toFixed(digits)}pp`
}

/** A ratio that must be shown as a percentage: 0.10 -> "10.00%". */
export function formatRatioAsPercent(value: number | null | undefined, digits = 2) {
  if (!isUsable(value)) return UNAVAILABLE
  return `${(value * 100).toFixed(digits)}%`
}

export function formatNumber(value: number | null | undefined, digits = 2) {
  if (!isUsable(value)) return UNAVAILABLE
  return value.toFixed(digits)
}

/** Actual account PnL is never inferred from the shadow ledger. */
export function actualPnlText(available: boolean) {
  return available ? '见对账页' : `${UNAVAILABLE}（影子账本不推断实际盈亏）`
}

/**
 * Robustness limits, rendered from the accepted research. Each entry names what the
 * evidence actually showed; none of them is softened.
 */
export function robustnessRows(robustness: Record<string, any> | null | undefined) {
  if (!robustness) return []
  return [
    {
      key: 'rolling504',
      label: 'rolling-504 跑赢基线',
      value: `${robustness.rolling504?.beatsBaselineCount ?? 0}/${robustness.rolling504?.count ?? 0}`,
    },
    {
      key: 'rolling252',
      label: 'rolling-252 跑赢基线',
      value: `${robustness.rolling252?.beatsBaselineCount ?? 0}/${robustness.rolling252?.count ?? 0}`,
    },
    {
      key: 'monthlyStart',
      label: '月度起点跑赢基线',
      value: `${robustness.monthlyStart?.beatsBaselineCount ?? 0}/${robustness.monthlyStart?.count ?? 0}`,
    },
    {
      key: 'leaveOneStock',
      label: 'leave-one-stock 最差退化',
      value: formatPercentPointDelta(robustness.leaveOneStock?.worstDeltaVsDefaultPercent),
    },
    {
      key: 'leaveOneGroup',
      label: 'leave-one-group 最差退化',
      value: formatPercentPointDelta(robustness.leaveOneGroup?.worstDeltaVsDefaultPercent),
    },
  ]
}

/** The historical metric rows. These are percent points, never ratios. */
export function historicalMetricRows(metrics: Record<string, any> | null | undefined) {
  if (!metrics) return []
  return [
    { key: 'totalReturnPercent', label: '历史总收益', value: formatPercentPoints(metrics.totalReturnPercent) },
    { key: 'annualizedReturnPercent', label: '历史年化收益', value: formatPercentPoints(metrics.annualizedReturnPercent) },
    { key: 'maxDrawdownPercent', label: '历史最大回撤', value: formatPercentPoints(metrics.maxDrawdownPercent) },
  ]
}

/**
 * The per-instrument comparison between C4, the r15 control and the real account.
 * Target weights are ratios; the reference price is a plain number.
 */
export function comparisonRows(observation: {
  candidateTargetWeight: number | null
  baselineTargetWeight: number | null
  rawReferencePrice: number | null
  actualShadowFill: number | null
  intendedExecutionDate: string | null
  groupId: string | null
  selectedByCandidate: boolean
  selectedByBaseline: boolean
} | null | undefined, actualPnlAvailable: boolean) {
  if (!observation) return []
  return [
    { key: 'selected', label: '模型选中', value: observation.selectedByCandidate ? '是' : '否' },
    { key: 'group', label: '行业分组', value: observation.groupId || UNAVAILABLE },
    { key: 'candidate', label: 'C4 影子目标权重', value: formatRatioAsPercent(observation.candidateTargetWeight) },
    { key: 'baseline', label: 'r15 基线目标权重', value: formatRatioAsPercent(observation.baselineTargetWeight) },
    {
      key: 'delta',
      label: 'C4 - 基线',
      value: formatRatioAsPercent(isUsable(observation.candidateTargetWeight) && isUsable(observation.baselineTargetWeight)
        ? (observation.candidateTargetWeight as number) - (observation.baselineTargetWeight as number)
        : null),
    },
    { key: 'rawPrice', label: '参考价格（raw，非成交价）', value: formatNumber(observation.rawReferencePrice) },
    { key: 'intendedExecution', label: '预定执行日', value: observation.intendedExecutionDate || UNAVAILABLE },
    { key: 'fill', label: '影子实际成交', value: formatNumber(observation.actualShadowFill) },
    { key: 'actual', label: '实际账户盈亏', value: actualPnlText(actualPnlAvailable) },
  ]
}

export function duplicateWarningText(locations: Array<{ scope: string; accountKey: string; basketId: string }>) {
  if (locations.length === 0) return ''
  return `重复出现在：${locations.map((item) => [item.scope, item.accountKey, item.basketId].filter(Boolean).join('/')).join('，')}。仅提示，不删除、不迁移、不合并。`
}

/** The layer form requires exactly the identity its layer is defined by. */
export function layerRequirementText(scope: 'account' | 'basket' | 'instrument') {
  if (scope === 'account') return '账户层：需要选择账户，不需要代码。'
  if (scope === 'basket') return '篮子层：需要选择账户与篮子，不需要代码。'
  return '标的层：需要选择账户并填写代码。'
}

export function missingLayerFields(scope: 'account' | 'basket' | 'instrument', values: { accountKey: string; basketId: string; symbol: string }) {
  const missing: string[] = []
  if (!values.accountKey) missing.push('账户')
  if (scope === 'basket' && !values.basketId) missing.push('篮子')
  if (scope === 'instrument' && !values.symbol) missing.push('代码')
  return missing
}

/** The C4 shadow may only be run where the effective strategy really is C4. */
export function c4ScopeEligible(effectiveStrategyId: string | null | undefined) {
  return effectiveStrategyId === 'a_share_industry_leader_c4_shadow'
}

/**
 * The FSI-3 aggregate stage, in the operator's language.
 *
 * Every string here mirrors the backend stage contract exactly. The panel deliberately has
 * no local "is this runnable" logic: `ready` comes from the readiness endpoint, never from a
 * guess about the clock or the calendar.
 */
export const C4_DAILY_CYCLE_STAGE_TEXT: Record<string, string> = {
  ready: '就绪（可触发）',
  before_close: '未收盘（零网络零写入）',
  non_trading_day: '非交易日（provider 终局确认无 session）',
  data_refresh_required: '需要补数据（provider 未给出终局响应，或覆盖不完整）',
  partial: '部分完成',
  completed: '已完成',
  blocked: '已阻断',
  already_running: '正在运行中',
}

export function cycleStageText(stage: string | null | undefined) {
  if (!stage) return '未运行'
  return C4_DAILY_CYCLE_STAGE_TEXT[stage] ?? stage
}

export function cycleTriggerReason(reason: string | null | undefined) {
  switch (reason) {
    case 'session_not_closed_yet': return '目标交易日尚未进入收盘确认窗口（Asia/Shanghai 17:00）。'
    case 'trade_date_is_not_a_confirmed_trading_session': return '该日不是已确认的真实交易日（周末或本地休市日历）。'
    case 'migration_required': return 'FSI-1/FSI-2 迁移尚未执行。'
    // `qfq_raw_or_benchmark_coverage_incomplete` used to be a blocked trigger. It no longer
    // exists: incomplete coverage is exactly what a bounded refresh is for, so it never
    // disables the button — the panel states what will be fetched instead.
    case null:
    case undefined: return '暂不可触发。'
    default: return reason
  }
}

/** One coverage axis as "97/100（97%）", or an explicit absence rather than a silent zero. */
export function cycleAxisText(axis: { expected: number; complete: number } | null | undefined) {
  if (!axis || axis.expected === 0) return '不适用'
  return `${axis.complete}/${axis.expected}（${((axis.complete / axis.expected) * 100).toFixed(1)}%）`
}
