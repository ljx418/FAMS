/**
 * FSI-2 pure virtual execution engine.
 *
 * This module has no database, network, broker or order-workflow dependency. It turns a
 * close-confirmed ARC-1 target plan into a virtual next-session ledger. The frozen ARC-1
 * execution convention is preserved: the execution reference is the next session's RAW
 * close, and the configured all-in impact is applied adversely to that price.
 */
import type { Arc1CandidateConfig, Arc1Signal, Arc1TargetPlan } from './arc1C4SignalEngine.js'

/**
 * The ONLY provider/validation combinations that count as formal execution evidence.
 *
 * This is a closed list on purpose. A name-derived ST flag, a zero-volume heuristic or a
 * fixed 10% band is not an exchange fact and must never unlock a virtual fill. FSI-2 and
 * FSI-3 both read this definition so the ledger and the daily-cycle audit can never disagree
 * about what counts as formal.
 */
export const FORMAL_TRADEABILITY_PROVIDERS: ReadonlySet<string> = new Set(['exchange_public', 'tushare'])

/**
 * The three question classes a formal tradeability fact has to answer.
 *
 * A row that only says "tradable" has not established that the instrument is LISTED, that the
 * suspension query SUCCEEDED, or what the formal price band is. Without all three the engine
 * cannot distinguish "not suspended" from "we never found out", and it cannot judge a limit
 * block from a raw close at all.
 */
export const REQUIRED_TRADEABILITY_EVIDENCE_CATEGORIES = ['listing', 'suspend', 'limit'] as const

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * Whether `sourceRefsJson` carries a `categoryStatus` covering all three required classes.
 *
 * A malformed or unreadable payload is NOT an absence of evidence that happens to read as
 * success — it fails, which is the whole point.
 */
export function hasCompleteTradeabilityEvidence(sourceRefsJson: string | null | undefined): boolean {
  if (!sourceRefsJson) return false
  let parsed: unknown
  try {
    parsed = JSON.parse(sourceRefsJson)
  } catch {
    return false
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed]
  const confirmed = new Set<string>()
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const categories = (entry as { categoryStatus?: unknown }).categoryStatus
    if (!categories || typeof categories !== 'object') continue
    for (const category of REQUIRED_TRADEABILITY_EVIDENCE_CATEGORIES) {
      if ((categories as Record<string, unknown>)[category] === true) confirmed.add(category)
    }
  }
  return REQUIRED_TRADEABILITY_EVIDENCE_CATEGORIES.every((category) => confirmed.has(category))
}

/**
 * The single definition of "this row is an exchange fact", shared by FSI-2 and FSI-3.
 *
 * Four requirements, all necessary:
 *   1. a provider from the CLOSED formal set — never a name, a volume or a fixed 10% band;
 *   2. `validationStatus === 'valid'` — `valid_with_warnings` is a warning, not a fact;
 *   3. BOTH limits present as finite POSITIVE numbers. A null limit is the absence of an
 *      answer, and it must stay absent: coercing `Number(null)` to `0` would manufacture a
 *      "formal" band at zero and make every close look like a limit move;
 *   4. listing / suspend / limit evidence all present in the source references.
 */
export function isFormalTradeabilityFact(
  row: {
    provider?: string | null
    validationStatus?: string | null
    limitUp?: number | null
    limitDown?: number | null
    sourceRefsJson?: string | null
  } | null | undefined,
): boolean {
  if (!row) return false
  if (!row.provider || !FORMAL_TRADEABILITY_PROVIDERS.has(row.provider)) return false
  if (row.validationStatus !== 'valid') return false
  if (!isPositiveFinite(row.limitUp) || !isPositiveFinite(row.limitDown)) return false
  return hasCompleteTradeabilityEvidence(row.sourceRefsJson)
}

export interface VirtualPosition {
  symbol: string
  quantity: number
  settledQuantity: number
  signalCost: number
  signalPeak: number
  averageRawCost: number
  lastRawClose: number
  firstEntryDate: string
  lastBuyDate: string | null
  tier20Filled: boolean
  tier35Filled: boolean
}

export interface VirtualPortfolioState {
  cash: number
  equity: number
  peakEquity: number
  cumulativeFees: number
  cumulativeTurnover: number
  positions: VirtualPosition[]
}

export interface VirtualExecutionBar {
  symbol: string
  rawClose: number | null
  qfqClose: number | null
  volume: number | null
  amount: number | null
  tradeabilityStatus: 'tradable' | 'suspended' | 'limit_up_blocked' | 'limit_down_blocked' | 'unknown'
  isTradable: boolean
  formalTradeabilityEvidence: boolean
  tradeabilityProvider: string | null
  /** Formal daily price limits, straight from the exchange-state response. Never derived. */
  limitUp: number | null
  limitDown: number | null
  evidenceRefs: string[]
}

/**
 * The limit band is compared with a relative tolerance rather than an equality.
 *
 * A board's official limit is rounded to the tick, so a close that sits exactly on it can
 * differ from the provider's float by a few ulps. One ten-thousandth of the limit is wide
 * enough to absorb that rounding and far too narrow to admit an ordinary session move, so
 * a real move to within 0.01% of the limit is still treated as blocked.
 */
const LIMIT_TICK_TOLERANCE = 1e-4

export function isAtFormalLimitUp(close: number, limitUp: number | null | undefined): boolean {
  if (limitUp === null || limitUp === undefined || !Number.isFinite(limitUp) || limitUp <= 0) return false
  return close >= limitUp * (1 - LIMIT_TICK_TOLERANCE)
}

export function isAtFormalLimitDown(close: number, limitDown: number | null | undefined): boolean {
  if (limitDown === null || limitDown === undefined || !Number.isFinite(limitDown) || limitDown <= 0) return false
  return close <= limitDown * (1 + LIMIT_TICK_TOLERANCE)
}

export interface VirtualCorporateAction {
  symbol: string
  actionId: string
  cashPerShare: number
  quantityDeltaPerShare: number
  verified: boolean
  evidenceRefs: string[]
}

export interface VirtualExecutionRow {
  symbol: string
  side: 'buy' | 'sell'
  status: 'filled' | 'blocked'
  blockedReason: string | null
  targetWeight: number
  beforeQuantity: number
  requestedQuantity: number
  filledQuantity: number
  afterQuantity: number
  rawExecutionPrice: number | null
  adjustedFillPrice: number | null
  grossAmount: number
  feeAmount: number
  evidence: Record<string, unknown>
}

export interface VirtualAdvanceResult {
  completeness: 'complete' | 'blocked'
  blockedReasons: string[]
  state: VirtualPortfolioState
  executions: VirtualExecutionRow[]
  marketValue: number
  equity: number
  dailyReturn: number
  cumulativeReturn: number
  drawdown: number
  turnover: number
  feeAmount: number
  corporateActionCash: number
}

const round = (value: number) => Number(value.toFixed(10))
const lotFloor = (quantity: number) => quantity < 100 ? 0 : 100 + Math.floor((quantity - 100) / 100) * 100

/**
 * Advance one candidate/cost portfolio by one real session.
 *
 * Missing execution evidence blocks the affected intent. Missing valuation evidence for
 * a held position marks the whole NAV as blocked and uses only its last observed RAW
 * close; it is never valued at zero and a stale mark is never used as a fill price.
 */
export function advanceVirtualPortfolio(input: {
  config: Arc1CandidateConfig
  signal: Arc1Signal
  plan: Arc1TargetPlan
  state: VirtualPortfolioState
  decisionDate: string
  executionDate: string
  bars: Map<string, VirtualExecutionBar>
  corporateActions: VirtualCorporateAction[]
  initialEquity: number
  costScenarioBps: number
  scenarioImpactBps: number
}): VirtualAdvanceResult {
  const positions = new Map(input.state.positions.map((position) => [position.symbol, { ...position }]))
  let cash = input.state.cash
  let corporateActionCash = 0
  const blockedReasons: string[] = []

  // T+1 settlement happens before today's virtual attempts.
  for (const position of positions.values()) {
    if (position.lastBuyDate && position.lastBuyDate < input.executionDate) position.settledQuantity = position.quantity
  }

  // Apply only verified actions. An unverified action on a held symbol blocks the NAV.
  for (const action of input.corporateActions) {
    const position = positions.get(action.symbol)
    if (!position) continue
    if (!action.verified) {
      blockedReasons.push(`unverified_corporate_action:${action.symbol}:${action.actionId}`)
      continue
    }
    const baseQuantity = position.quantity
    const quantityDelta = Math.round(baseQuantity * action.quantityDeltaPerShare)
    const cashDelta = baseQuantity * action.cashPerShare
    position.quantity += quantityDelta
    position.settledQuantity = Math.max(0, position.settledQuantity + quantityDelta)
    cash += cashDelta
    corporateActionCash += cashDelta
  }

  const rowsBySymbol = new Map(input.plan.rows.map((row) => [row.symbol, row]))
  const intents: Array<{ symbol: string; side: 'buy' | 'sell'; requestedQuantity: number; targetWeight: number; reason: string }> = []
  const symbols = [...new Set([...rowsBySymbol.keys(), ...positions.keys()])].sort()

  for (const symbol of symbols) {
    const row = rowsBySymbol.get(symbol)
    const currentQuantity = positions.get(symbol)?.quantity ?? 0
    const qfq = row?.priorQfqClose ?? null
    if (!row || qfq === null || !Number.isFinite(qfq) || qfq <= 0) continue
    const targetQuantity = lotFloor(Math.floor(input.state.equity * row.weight / qfq))
    const delta = targetQuantity - currentQuantity
    const riskSell = ['HARD_STOP', 'TRAILING_STOP', 'PROFIT_TIER_1', 'PROFIT_TIER_2'].includes(row.riskReason ?? '')
    const bandBreached = Math.abs(delta) * qfq >= input.state.equity * input.config.tradeBand
    if (delta < 0 && (riskSell || targetQuantity === 0 || bandBreached)) {
      const raw = Math.abs(delta)
      const quantity = targetQuantity === 0 ? raw : lotFloor(raw)
      if (quantity > 0) intents.push({ symbol, side: 'sell', requestedQuantity: quantity, targetWeight: row.weight, reason: row.riskReason ?? (targetQuantity === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_REDUCE') })
    } else if (delta > 0 && !riskSell && bandBreached) {
      const quantity = lotFloor(delta)
      if (quantity > 0) intents.push({ symbol, side: 'buy', requestedQuantity: quantity, targetWeight: row.weight, reason: 'REBALANCE_BUY' })
    }
  }

  const executions: VirtualExecutionRow[] = []
  let dayFees = 0
  let dayTurnover = 0
  const totalImpactBps = input.costScenarioBps + input.scenarioImpactBps

  // Sells before buys matches a cash-constrained rebalance without borrowing.
  intents.sort((left, right) => left.side === right.side ? left.symbol.localeCompare(right.symbol) : left.side === 'sell' ? -1 : 1)
  for (const intent of intents) {
    const bar = input.bars.get(intent.symbol)
    const before = positions.get(intent.symbol)?.quantity ?? 0
    // The limit block is judged mechanically from the RAW close against the FORMAL limits.
    // A provider-declared `limit_*_blocked` status can only ever add a block, never remove
    // one: the raw close and the official band are the authority, never a name, a zero
    // volume or a fixed 10% heuristic.
    const atLimitUp = bar ? isAtFormalLimitUp(bar.rawClose ?? Number.NaN, bar.limitUp) : false
    const atLimitDown = bar ? isAtFormalLimitDown(bar.rawClose ?? Number.NaN, bar.limitDown) : false
    const evidence = {
      priceBasis: 'raw_close_next_session',
      signalBasis: 'qfq_close_decision_session',
      totalImpactBps,
      strategyReasonCode: intent.reason,
      tradeabilityProvider: bar?.tradeabilityProvider ?? null,
      formalLimitUp: bar?.limitUp ?? null,
      formalLimitDown: bar?.limitDown ?? null,
      rawClose: bar?.rawClose ?? null,
      atFormalLimitUp: atLimitUp,
      atFormalLimitDown: atLimitDown,
      evidenceRefs: bar?.evidenceRefs ?? [],
    }
    const block = (reason: string) => {
      blockedReasons.push(`${reason}:${intent.symbol}`)
      executions.push({
        symbol: intent.symbol, side: intent.side, status: 'blocked', blockedReason: reason,
        targetWeight: intent.targetWeight, beforeQuantity: before, requestedQuantity: intent.requestedQuantity,
        filledQuantity: 0, afterQuantity: before, rawExecutionPrice: bar?.rawClose ?? null,
        adjustedFillPrice: null, grossAmount: 0, feeAmount: 0, evidence,
      })
    }

    if (!bar || bar.rawClose === null || !Number.isFinite(bar.rawClose) || bar.rawClose <= 0) { block('raw_execution_price_missing'); continue }
    if (!bar.formalTradeabilityEvidence) { block('formal_tradeability_evidence_missing'); continue }
    // Formal validity already implies a complete listing/suspend/limit response, so a
    // missing band here means the evidence and the bar disagree. Fail closed.
    if (bar.limitUp === null || bar.limitDown === null) { block('formal_limit_price_missing'); continue }
    if (!bar.isTradable || bar.tradeabilityStatus === 'suspended' || !Number.isFinite(bar.volume) || (bar.volume ?? 0) <= 0 || (bar.amount !== null && bar.amount <= 0)) { block('suspended_or_not_tradable'); continue }
    // Direction decides which band matters: a buy cannot get through at the upper limit,
    // a sell cannot get through at the lower one. The opposite band is not a block.
    if (intent.side === 'buy' && (atLimitUp || bar.tradeabilityStatus === 'limit_up_blocked')) { block('limit_up_blocked'); continue }
    if (intent.side === 'sell' && (atLimitDown || bar.tradeabilityStatus === 'limit_down_blocked')) { block('limit_down_blocked'); continue }

    const position = positions.get(intent.symbol)
    if (intent.side === 'sell' && (!position || position.quantity <= 0)) { block('no_position'); continue }
    if (intent.side === 'sell' && (position?.settledQuantity ?? 0) < intent.requestedQuantity) { block('t1_not_settled'); continue }

    const reference = bar.rawClose
    const fillPrice = reference * (1 + (intent.side === 'buy' ? 1 : -1) * totalImpactBps / 10_000)
    let filledQuantity = intent.requestedQuantity
    if (intent.side === 'buy') filledQuantity = Math.min(filledQuantity, lotFloor(Math.floor(cash / fillPrice)))
    if (filledQuantity <= 0) { block('insufficient_cash'); continue }

    const gross = fillPrice * filledQuantity
    const fee = Math.abs(fillPrice - reference) * filledQuantity
    dayFees += fee
    dayTurnover += reference * filledQuantity

    if (intent.side === 'buy') {
      const existing = positions.get(intent.symbol)
      const nextQuantity = (existing?.quantity ?? 0) + filledQuantity
      const qfq = bar.qfqClose ?? rowsBySymbol.get(intent.symbol)?.priorQfqClose ?? 0
      const nextSignalCost = nextQuantity > 0
        ? (((existing?.signalCost ?? 0) * (existing?.quantity ?? 0)) + qfq * filledQuantity) / nextQuantity
        : 0
      const nextAverageCost = nextQuantity > 0
        ? (((existing?.averageRawCost ?? 0) * (existing?.quantity ?? 0)) + fillPrice * filledQuantity) / nextQuantity
        : 0
      positions.set(intent.symbol, {
        symbol: intent.symbol,
        quantity: nextQuantity,
        settledQuantity: existing?.settledQuantity ?? 0,
        signalCost: nextSignalCost,
        signalPeak: Math.max(existing?.signalPeak ?? qfq, qfq),
        averageRawCost: nextAverageCost,
        lastRawClose: reference,
        firstEntryDate: existing?.firstEntryDate ?? input.executionDate,
        lastBuyDate: input.executionDate,
        tier20Filled: existing?.tier20Filled ?? false,
        tier35Filled: existing?.tier35Filled ?? false,
      })
      cash -= gross
    } else {
      const existing = position as VirtualPosition
      existing.quantity -= filledQuantity
      existing.settledQuantity -= filledQuantity
      if (intent.reason === 'PROFIT_TIER_1') existing.tier20Filled = true
      if (intent.reason === 'PROFIT_TIER_2') existing.tier35Filled = true
      cash += gross
      if (existing.quantity <= 0) positions.delete(intent.symbol)
    }

    executions.push({
      symbol: intent.symbol, side: intent.side, status: 'filled', blockedReason: null,
      targetWeight: intent.targetWeight, beforeQuantity: before, requestedQuantity: intent.requestedQuantity,
      filledQuantity, afterQuantity: positions.get(intent.symbol)?.quantity ?? 0,
      rawExecutionPrice: reference, adjustedFillPrice: fillPrice, grossAmount: gross,
      feeAmount: fee, evidence,
    })
  }

  let marketValue = 0
  for (const position of positions.values()) {
    const bar = input.bars.get(position.symbol)
    const mark = bar?.rawClose !== null && Number.isFinite(bar?.rawClose) ? Number(bar?.rawClose) : position.lastRawClose
    if (!bar || bar.rawClose === null || !Number.isFinite(bar.rawClose)) blockedReasons.push(`stale_valuation:${position.symbol}`)
    position.lastRawClose = mark
    const qfq = bar?.qfqClose
    if (qfq !== null && qfq !== undefined && Number.isFinite(qfq)) position.signalPeak = Math.max(position.signalPeak, qfq)
    marketValue += position.quantity * mark
  }

  const equity = cash + marketValue
  const peakEquity = Math.max(input.state.peakEquity, equity)
  const dailyReturn = input.state.equity > 0 ? equity / input.state.equity - 1 : 0
  const cumulativeReturn = input.initialEquity > 0 ? equity / input.initialEquity - 1 : 0
  const drawdown = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0
  const turnover = input.state.equity > 0 ? dayTurnover / input.state.equity : 0

  return {
    completeness: blockedReasons.length === 0 ? 'complete' : 'blocked',
    blockedReasons: [...new Set(blockedReasons)].sort(),
    state: {
      cash: round(cash), equity: round(equity), peakEquity: round(peakEquity),
      cumulativeFees: round(input.state.cumulativeFees + dayFees),
      cumulativeTurnover: round(input.state.cumulativeTurnover + turnover),
      positions: [...positions.values()].sort((left, right) => left.symbol.localeCompare(right.symbol)),
    },
    executions,
    marketValue: round(marketValue), equity: round(equity), dailyReturn: round(dailyReturn),
    cumulativeReturn: round(cumulativeReturn), drawdown: round(drawdown), turnover: round(turnover),
    feeAmount: round(dayFees), corporateActionCash: round(corporateActionCash),
  }
}
