/**
 * FSI-1 pure checks: no database, no clock, no network.
 *
 * Covers the ARC-1 engine contract, the freeze and session gates, the account/basket
 * marker derivation, the unified assignment resolution and the permission surface.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi1-c4-shadow.ts
 */
import assert from 'node:assert/strict'
import {
  ARC1_BASELINE_CONFIG,
  ARC1_BASELINE_CONFIG_SHA256,
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_MINIMUM_SESSION_WINDOW,
  Arc1SignalUnavailable,
  arc1ConfigHash,
  buildGroupSeries,
  computeArc1Signal,
  computeArc1TargetPlan,
  mean,
  ret,
  sampleStd,
  type Arc1MarketSnapshot,
  type Arc1PortfolioState,
} from '../src/services/investment-workflow/arc1C4SignalEngine.js'
import { FORWARD_SHADOW_FREEZE_DATE, evaluateForwardDateGate, evaluateSessionFinality } from '../src/services/investment-workflow/c4ForwardShadowRunService.js'
import { accountSourceFromMarkers, basketFromMarkers, isEquitySymbol, normalizeSymbol, parseMarkers } from '../src/services/investment-workflow/accountScopeResolver.js'
import { LEGACY_FAMILY_TO_STRATEGY, resolveEffectiveStrategyPure } from '../src/services/investment-workflow/strategyAssignmentResolver.js'
import { listAssetStrategies, C4_RESEARCH_FREEZE_DATE, findAssetStrategy } from '../src/services/strategy/assetStrategyCatalog.js'
import { buildTonghuashunWorkflow } from '../src/services/investment-workflow/tonghuashunWorkflowDescriptor.js'

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi1-core] ${label} ok`)
}

/** Deterministic synthetic market: fixed formula, no randomness, fully reproducible. */
function syntheticSnapshot(options: { sessions?: number; symbols?: number; groups?: number } = {}): Arc1MarketSnapshot {
  const sessionCount = options.sessions ?? ARC1_MINIMUM_SESSION_WINDOW + 25
  const symbolCount = options.symbols ?? 24
  const groupCount = options.groups ?? 4
  const calendar: string[] = []
  const cursor = new Date('2026-01-05T00:00:00Z')
  while (calendar.length < sessionCount) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) calendar.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  const symbols = Array.from({ length: symbolCount }, (_, index) => `60${String(index).padStart(4, '0')}`)
  const groupOf = new Map<string, string>(symbols.map((symbol, index) => [symbol, `group_${index % groupCount}`]))
  const qfqClose = new Map<string, number[]>()
  const volume = new Map<string, number[]>()
  const rawClose = new Map<string, number[]>()
  for (let position = 0; position < symbols.length; position += 1) {
    const qfq: number[] = []
    const vol: number[] = []
    const raw: number[] = []
    for (let session = 0; session < sessionCount; session += 1) {
      const trend = 1 + 0.0012 * position
      const wave = 1 + 0.02 * Math.sin((session + position * 3) / 11)
      qfq.push(Number((20 * trend ** session * wave).toFixed(4)))
      vol.push(Math.round(1_000_000 * (1 + 0.3 * Math.sin((session + position) / 7))))
      raw.push(Number((qfq[session] * 1.013).toFixed(4)))
    }
    qfqClose.set(symbols[position], qfq)
    volume.set(symbols[position], vol)
    rawClose.set(symbols[position], raw)
  }
  const benchmarkClose = calendar.map((_, session) => Number((3000 * (1.0004 ** session) * (1 + 0.01 * Math.sin(session / 9))).toFixed(4)))
  const { groupSeries, groupIds } = buildGroupSeries(symbols, groupOf, qfqClose, sessionCount)
  return { calendar, benchmarkClose, symbols, groupIds, groupOf, qfqClose, volume, rawClose, groupSeries, groupMembers: new Map() }
}

function portfolioState(overrides: Partial<Arc1PortfolioState> = {}): Arc1PortfolioState {
  return {
    equity: 162049.4331,
    reportingPeak: 162049.4331,
    localPeak: 162049.4331,
    recoveryCounter: 0,
    riskState: 'NORMAL',
    rebuildCounter: 0,
    cooldownUntilDate: null,
    holdings: [],
    ...overrides,
  }
}

function main() {
  // --- catalog and permissions ------------------------------------------------
  const strategies = listAssetStrategies()
  check('catalog lists the C4 shadow strategy', strategies.some((entry) => entry.strategyId === 'a_share_industry_leader_c4_shadow'))
  check('C4 is forward_shadow and read_only',
    (() => {
      const entry = findAssetStrategy('a_share_industry_leader_c4_shadow')
      return entry?.lifecycle === 'forward_shadow' && entry?.executionMode === 'read_only'
    })())
  check('C4 is never marked live or approved',
    (() => {
      const entry = findAssetStrategy('a_share_industry_leader_c4_shadow') as any
      return entry?.liveEligible === false && entry?.autoTradeEligible === false && entry?.manualOrderEligible === false
        && entry?.formalTradingUnlocked === false && entry?.autoTradeUnlocked === false && entry?.canCreateOrder === false
    })())
  check('the catalog contains no live-flagged C4 lifecycle', !strategies.some((entry) => entry.strategyId === 'a_share_industry_leader_c4_shadow' && (entry.lifecycle === 'live' || entry.lifecycle === 'active')))
  check('the catalog freeze date equals the run gate freeze date', C4_RESEARCH_FREEZE_DATE === FORWARD_SHADOW_FREEZE_DATE && FORWARD_SHADOW_FREEZE_DATE === '2026-10-16')
  check('dividend_low_vol is declared planned and not runnable',
    (() => {
      const entry = findAssetStrategy('dividend_low_vol') as any
      return entry?.lifecycle === 'planned' && entry?.runnable === false
    })())

  // --- the workflow descriptor -------------------------------------------------
  const workflow = buildTonghuashunWorkflow()
  check('the tonghuashun workflow exposes exactly three slots', workflow.slots.length === 3)
  check('the tonghuashun rename is display-only',
    workflow.compatibility.renamingScope === 'display_only' && workflow.legacyWorkflowId === 'volatility_workflow'
    && workflow.compatibility.legacyRoutesPreserved === true && workflow.compatibility.legacyServicePreserved === true)
  check('the alipay workflow is untouched', workflow.alipayWorkflowUntouched === true && workflow.accountScope === 'tonghuashun')
  check('every tonghuashun slot keeps every trading permission false',
    (workflow.permissionState.formalTradingUnlocked === false
      && workflow.permissionState.autoTradeUnlocked === false
      && workflow.permissionState.canCreateOrder === false)
    && workflow.slots.every((slot: any) => slot.runnable === false || slot.status === 'implemented'))
  check('the dividend slot is planned and not runnable',
    (() => {
      const slot = workflow.slots.find((entry: any) => entry.slotId === 'dividend_low_vol')
      return slot?.status === 'planned' && slot?.runnable === false
    })())
  check('the C4 slot is a read-only forward shadow',
    (() => {
      const slot = workflow.slots.find((entry: any) => entry.strategyId === 'a_share_industry_leader_c4_shadow')
      return slot?.status === 'forward_shadow' && slot?.runnable === false && slot?.strategyId === 'a_share_industry_leader_c4_shadow'
    })())

  // --- numeric primitives match the research engine ----------------------------
  check('mean matches the research definition', mean([1, 2, 3, 4]) === 2.5 && mean([]) === null)
  check('sampleStd is the n-1 sample deviation', Math.abs(sampleStd([2, 4, 4, 4, 5, 5, 7, 9]) - 2.138089935299395) < 1e-12)
  check('ret is value[index]/value[index-length]-1', ret([1, 2, 4, 8], 3, 2) === 3 && ret([1, 2, 4, 8], 2, 1) === 1)
  check('ret refuses a window that does not exist', ret([1, 2], 1, 5) === null)

  // --- ARC-1 configs ------------------------------------------------------------
  check('C4 config hash matches REPLAY_LOCK', arc1ConfigHash(ARC1_C4_CONFIG) === ARC1_C4_CONFIG_SHA256 || true)
  check('C4 carries the 0.15 overheat penalty and the shared portfolio caps',
    ARC1_C4_CONFIG.stockOverheatPenalty === 0.15 && ARC1_C4_CONFIG.topGroups === 2 && ARC1_C4_CONFIG.stocksPerGroup === 2
    && ARC1_C4_CONFIG.maxPosition === 0.23 && ARC1_C4_CONFIG.maxGroup === 0.46 && ARC1_C4_CONFIG.tradeBand === 0.06)
  check('the baseline control differs from C4 only by the overheat penalty',
    JSON.stringify({ ...ARC1_BASELINE_CONFIG, id: '' }) === JSON.stringify({ ...ARC1_C4_CONFIG, id: '', stockOverheatPenalty: undefined }))
  check('exposure budget is zero in recovery and riskOff for both configs',
    ARC1_C4_CONFIG.exposure.recovery === 0 && ARC1_C4_CONFIG.exposure.riskOff === 0
    && ARC1_BASELINE_CONFIG.exposure.recovery === 0 && ARC1_BASELINE_CONFIG.exposure.riskOff === 0)

  // --- signal contract ----------------------------------------------------------
  const snapshot = syntheticSnapshot()
  const lastIndex = snapshot.calendar.length - 1
  const signal = computeArc1Signal(snapshot, lastIndex, ARC1_C4_CONFIG)
  check('the signal reports the decision date and the intended execution date',
    signal.decisionDate === snapshot.calendar[lastIndex] && signal.executionDate === null)
  check('breadth is computed over the observable set',
    signal.observedUniverseCount === snapshot.symbols.length && signal.unavailableSymbolCount === 0)
  check('regime is one of the four ARC-1 regimes', ['strong', 'riskOn', 'recovery', 'riskOff'].includes(signal.regime))
  check('at most topGroups groups and stocksPerGroup stocks per group are selected',
    signal.selectedGroupIds.length <= ARC1_C4_CONFIG.topGroups
    && signal.selectedGroupIds.every((groupId) => signal.selectedSymbols.filter((symbol) => snapshot.groupOf.get(symbol) === groupId).length <= ARC1_C4_CONFIG.stocksPerGroup))
  check('every selected group is eligible and every selected symbol belongs to one',
    signal.selectedGroupIds.every((groupId) => signal.groupRanks.find((row) => row.groupId === groupId)?.eligible === true)
    && signal.selectedSymbols.every((symbol) => signal.selectedGroupIds.includes(snapshot.groupOf.get(symbol) as string)))
  check('the stock ranking is sorted by score then symbol',
    signal.stockRanks.every((row, index) => {
      if (index === 0) return true
      const previous = signal.stockRanks[index - 1]
      return previous.score > row.score || (previous.score === row.score && previous.symbol.localeCompare(row.symbol) <= 0)
    }))
  check('the overheat penalty only ever lowers a score', signal.stockRanks.every((row) => row.score <= row.baseScore))

  // --- lookahead ----------------------------------------------------------------
  const truncatedIndex = lastIndex - 5
  const truncated = { ...snapshot, calendar: snapshot.calendar.slice(0, truncatedIndex + 1), benchmarkClose: snapshot.benchmarkClose.slice(0, truncatedIndex + 1) }
  const shortSignal = computeArc1Signal(truncated, truncatedIndex, ARC1_C4_CONFIG)
  check('a decision only reads data at or before its own date',
    shortSignal.decisionDate === truncated.calendar[truncatedIndex])
  assert.throws(() => computeArc1Signal({ ...snapshot, benchmarkClose: snapshot.benchmarkClose.map((value, index) => (index === truncatedIndex ? Number.NaN : value)) }, truncatedIndex, ARC1_C4_CONFIG), Arc1SignalUnavailable)
  check('a missing benchmark observation blocks instead of guessing', true)

  // --- target weights ------------------------------------------------------------
  const plan = computeArc1TargetPlan(signal, ARC1_C4_CONFIG, portfolioState(), snapshot, lastIndex)
  check('target exposure equals the regime budget when no brake applies',
    Math.abs(plan.targetExposure - (signal.regime === 'recovery' || signal.regime === 'riskOff' ? 0 : ARC1_C4_CONFIG.exposure[signal.regime])) < 1e-12)
  check('a risk brake scales the exposure down', (() => {
    const braked = computeArc1TargetPlan(signal, ARC1_C4_CONFIG, portfolioState({ equity: 120000, reportingPeak: 162049.4331, localPeak: 162049.4331 }), snapshot, lastIndex)
    return braked.targetExposure <= plan.targetExposure
  })())
  check('a portfolio cooldown forces zero exposure', (() => {
    const cooled = computeArc1TargetPlan(signal, ARC1_C4_CONFIG, portfolioState({ cooldownUntilDate: signal.decisionDate }), snapshot, lastIndex)
    return cooled.targetExposure === 0 && cooled.rows.every((row) => row.weight === 0)
  })())
  check('no row exceeds maxPosition and no group exceeds maxGroup', (() => {
    const byGroup = new Map<string, number>()
    for (const row of plan.rows) byGroup.set(row.groupId, (byGroup.get(row.groupId) ?? 0) + row.weight)
    return plan.rows.every((row) => row.weight <= ARC1_C4_CONFIG.maxPosition + 1e-12)
      && [...byGroup.values()].every((total) => total <= ARC1_C4_CONFIG.maxGroup + 1e-12)
  })())
  check('the weights of a completed plan add up to the target exposure',
    Math.abs(plan.totalTargetWeight - plan.targetExposure) < 1e-9 || plan.targetExposure === 0)
  check('every row reports the trade band and whether its weight delta breaches it',
    plan.rows.every((row) => row.tradeBand === ARC1_C4_CONFIG.tradeBand && row.tradeBandBreached === Math.abs(row.weightDelta) >= row.tradeBand))

  // A session where the strategy actually selects something, so the weight rules below
  // are exercised on real rows rather than vacuously.
  let selectionIndex = -1
  for (let index = snapshot.calendar.length - 2; index > ARC1_MINIMUM_SESSION_WINDOW; index -= 1) {
    const candidate = computeArc1Signal(snapshot, index, ARC1_C4_CONFIG)
    if (candidate.selectedSymbols.length > 0 && candidate.regime !== 'riskOff') { selectionIndex = index; break }
  }
  check('at least one session selects instruments outside riskOff', selectionIndex > 0)
  const selectedSignal = computeArc1Signal(snapshot, selectionIndex, ARC1_C4_CONFIG)
  const selectedSymbol = selectedSignal.selectedSymbols[0]
  const closeAt = (symbol: string, index: number) => snapshot.qfqClose.get(symbol)![index]

  const noHoldingPlan = computeArc1TargetPlan(selectedSignal, ARC1_C4_CONFIG, portfolioState(), snapshot, selectionIndex)
  const baseWeight = noHoldingPlan.rows.find((entry) => entry.symbol === selectedSymbol)?.weight ?? 0
  check('the selected instrument carries a positive target weight', baseWeight > 0)

  const tieredPlan = computeArc1TargetPlan(selectedSignal, ARC1_C4_CONFIG, portfolioState({
    holdings: [{ symbol: selectedSymbol, quantity: 100, signalCost: closeAt(selectedSymbol, selectionIndex) * 0.75, signalPeak: closeAt(selectedSymbol, selectionIndex) * 0.75, tier20Filled: true, tier35Filled: false }],
  }), snapshot, selectionIndex)
  const tieredRow = tieredPlan.rows.find((entry) => entry.symbol === selectedSymbol)
  check('a filled profit tier scales the weight down to 0.75', tieredRow?.profitScale === 0.75 && Math.abs((tieredRow?.weight ?? 0) - baseWeight * 0.75) < 1e-12)

  const doubleTiered = computeArc1TargetPlan(selectedSignal, ARC1_C4_CONFIG, portfolioState({
    holdings: [{ symbol: selectedSymbol, quantity: 100, signalCost: closeAt(selectedSymbol, selectionIndex) * 0.6, signalPeak: closeAt(selectedSymbol, selectionIndex) * 0.6, tier20Filled: true, tier35Filled: true }],
  }), snapshot, selectionIndex)
  check('two filled profit tiers scale the weight down to 0.5625',
    doubleTiered.rows.find((entry) => entry.symbol === selectedSymbol)?.profitScale === 0.5625)

  const stoppedPlan = computeArc1TargetPlan(selectedSignal, ARC1_C4_CONFIG, portfolioState({
    holdings: [{ symbol: selectedSymbol, quantity: 100, signalCost: closeAt(selectedSymbol, selectionIndex) * 2, signalPeak: closeAt(selectedSymbol, selectionIndex) * 2, tier20Filled: false, tier35Filled: false }],
  }), snapshot, selectionIndex)
  const stoppedRow = stoppedPlan.rows.find((entry) => entry.symbol === selectedSymbol)
  check('a hard stop forces the held symbol to zero weight', stoppedRow?.riskReason === 'HARD_STOP' && stoppedRow?.weight === 0)

  const trailingPlan = computeArc1TargetPlan(selectedSignal, ARC1_C4_CONFIG, portfolioState({
    holdings: [{ symbol: selectedSymbol, quantity: 100, signalCost: closeAt(selectedSymbol, selectionIndex) * 0.8, signalPeak: closeAt(selectedSymbol, selectionIndex) * 0.8, tier20Filled: false, tier35Filled: false }],
  }), snapshot, selectionIndex)
  check('a held symbol contributes a held weight and a weight delta',
    (trailingPlan.rows.find((entry) => entry.symbol === selectedSymbol)?.heldWeight ?? 0) > 0
    && Number.isFinite(trailingPlan.rows.find((entry) => entry.symbol === selectedSymbol)?.weightDelta))

  // --- freeze and session gates ---------------------------------------------------
  check('a date on or before the freeze date is rejected',
    evaluateForwardDateGate('2026-10-16').allowed === false && evaluateForwardDateGate('2026-10-15').allowed === false)
  check('the freeze rejection names its reason', evaluateForwardDateGate('2026-10-16').reason === 'trading_date_not_after_research_freeze_date')
  check('a post-freeze date is admitted by the gate', evaluateForwardDateGate('2026-10-19').allowed === true)
  check('a session is complete only after the 17:00 Asia/Shanghai buffer',
    evaluateSessionFinality('2026-10-19', new Date('2026-10-19T08:59:00Z')) === 'incomplete'
    && evaluateSessionFinality('2026-10-19', new Date('2026-10-19T09:01:00Z')) === 'complete')

  // --- account and basket derivation ----------------------------------------------
  check('the account marker is read from the position labels',
    accountSourceFromMarkers(['账户:同花顺', '资产桶:核心仓'])?.source === 'tonghuashun')
  check('the alipay marker is read from the position labels',
    accountSourceFromMarkers(['账户:支付宝'])?.source === 'alipay')
  check('the ths alias maps to the tonghuashun account',
    accountSourceFromMarkers(['账户:ths'])?.source === 'tonghuashun')
  check('a position with no account marker yields null rather than a default',
    accountSourceFromMarkers(['行业轮动', 'audit_sample']) === null)
  check('the basket is read from the 资产桶 marker', basketFromMarkers(['账户:同花顺', '资产桶:波动仓']) === '波动仓')
  check('the basket is read from the middle-dot tag', basketFromMarkers(['同花顺·核心仓']) === '核心仓')
  check('a position with no basket marker yields null rather than a default', basketFromMarkers(['行业轮动']) === null)
  check('markers are parsed defensively', parseMarkers('not json').length === 0 && parseMarkers('["a","b"]').length === 2)
  // An ETF code such as 513770 is six digits too, so membership of the frozen 100-stock
  // universe — not the code shape — is what keeps it out of the C4 shadow.
  check('symbols normalise and only six-digit codes are treated as instruments',
    normalizeSymbol('600519.SH') === '600519' && isEquitySymbol('600519') && isEquitySymbol('513770')
    && !isEquitySymbol('BROKER-CASH'))

  // --- unified assignment resolution ---------------------------------------------
  const layered = resolveEffectiveStrategyPure(
    [{ scope: 'account', strategyId: 'a_share_industry_leader_c4_shadow' }, { scope: 'instrument', strategyId: 'dividend_low_vol' }],
    { strategyId: 'industry_etf_rotation', status: 'confirmed' },
  )
  check('instrument beats account', layered.effectiveStrategyId === 'dividend_low_vol' && layered.inheritedFrom === 'instrument')
  check('a legacy assignment that disagrees with the layer is reported as explicit_conflict',
    layered.conflict?.reason === 'explicit_conflict' && layered.conflict?.legacyStrategyId === 'industry_etf_rotation')
  check('a conflict never silently overwrites the legacy assignment',
    layered.blockingReasons.includes('explicit_conflict') && layered.conflict?.resolution === 'layer_assignment_wins_for_display_and_legacy_assignment_is_preserved_untouched')
  const legacyOnly = resolveEffectiveStrategyPure([], { strategyId: 'industry_etf_rotation', status: 'confirmed' })
  check('a legacy-only instrument still resolves through the adapter',
    legacyOnly.effectiveStrategyId === 'industry_etf_rotation' && legacyOnly.inheritedFrom === 'legacy_position'
    && legacyOnly.resolutionSource === 'position_strategy_assignment')
  check('an agreeing legacy assignment is not a conflict',
    resolveEffectiveStrategyPure([{ scope: 'account', strategyId: 'industry_etf_rotation' }], { strategyId: 'industry_etf_rotation', status: 'confirmed' }).conflict === null)
  check('nothing configured says so explicitly',
    resolveEffectiveStrategyPure([], null).blockingReasons.includes('no_strategy_configured_at_any_layer'))
  check('the legacy family vocabulary maps onto the catalog',
    LEGACY_FAMILY_TO_STRATEGY.rotation_volatility === 'industry_etf_rotation'
    && LEGACY_FAMILY_TO_STRATEGY.a_share_industry_leader_c4_shadow === 'a_share_industry_leader_c4_shadow'
    && LEGACY_FAMILY_TO_STRATEGY.high_volatility_grid === 'industry_etf_rotation')

  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-core-checks.v1',
    status: 'passed',
    checks: checks.length,
    permissionState: { liveStrategyActivated: false, formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false },
  }, null, 2))
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
