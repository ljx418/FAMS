/**
 * Stage 2 core/satellite event-driven backtest engine (rework round 3)
 *
 * Per-day sequence (deterministic):
 *   1. Apply corp actions at bar.date ONCE to core and satellite holdings (BEFORE any order).
 *   2. Process pending order from prior day at today's OPEN (next-open; NO same-bar fill).
 *   3. Dividend events on bar.date: exDate snapshot shares; payDate convert receivable to cash.
 *   4. Mark-to-market slice: cash + coreMtm + satMtm + dividendReceivable.
 *   5. Generate signal on bar.close for the NEXT bar (pending set).
 *
 * Liquidation policy:
 *   - default liquidateAtEnd=false → MTM (final slice from step 4; no force-close).
 *   - liquidateAtEnd=true → after step 4, force-close ALL positions (core + satellite) at the
 *     last bar's close, REPLACE the last slice. Strategy and benchmark MUST agree on the flag.
 *
 * Benchmark:
 *   - buyAndHoldBenchmark runs the same engine with coreRatio=1.0 (H0) so events/calendar/tax/
 *     corp-action pipeline are identical. The benchmark is the strategy's H0 line.
 */

import type {
  BarSeries,
  PITEvents,
  TradingCalendar,
  TradingCalendarEntry,
  CorporateActionEvent,
} from '../contracts/pit-data.schema.js';
import {
  validateBarSeries,
  validatePITEvents,
  validateTradingCalendar,
  assertModeMatch,
  validateEngineConfig,
} from '../contracts/pit-data.schema.js';
import {
  feeFor,
  stampDutyFor,
  applySlippage,
  affordableQuantityWithFees,
  taxForDividend,
  assertSingleDataMode,
  type CommissionSpec,
  type StampDutySpec,
} from '../models/cost.js';
import { assertNoEventsForForbiddenMode } from '../models/events.js';
import {
  createLedger,
  recordBuy,
  recordCashDividend,
  recordExternalPrincipal,
  recordDividendReceivableAccrued,
  recordSell,
  summarizeCostRecovery,
  type SymbolLedger,
} from '../ledger/capital-recovery.js';
import { bollingerPercentBSeries } from '../signals/bollinger.js';

export interface BacktestConfig {
  initialCapitalCny: number;
  coreRatio: number;
  bollinger: { lookback: number; standardDeviations: number; buyThreshold: number; sellThreshold: number };
  commission: CommissionSpec;
  stampDuty: StampDutySpec;
  slippageBps: number;
  lotSize: number;
  startDate: string;
  endDate: string;
  taxPolicyTable: Record<string, { ratePct: number; holdingPeriodBucket: string }>;
  maxUnfilledDelayBars: number;
  forbidden: {
    forbidSameBarExecution: boolean;
    forbidLookAheadRead: boolean;
    noExecutionOnHaltOrLimit: boolean;
  };
  liquidateAtEnd: boolean;
}

export interface Trade {
  signalDate: string;
  executionDate: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  gross: number;
  commissionCny: number;
  dutyCny: number;
  feesTotalCny: number;
  slippageBps: number;
  realizedPnlNet: number | null;
  signalPercentB: number | null;
  reasonIfDelayed?: string;
}

export interface PendingDividendRight {
  dividendId: string;
  exDate: string;
  payDate: string;
  shares: number;
  taxPolicyId: string;
  grossCashPerShare: number;
}

export interface Slice {
  date: string;
  cashCny: number;
  coreQuantity: number;
  coreValueMarkToMarket: number;
  satelliteQuantity: number;
  satelliteValueMarkToMarket: number;
  dividendReceivableCny: number;
  totalEquityCny: number; // = cash + coreMtm + satMtm + dividendReceivable
  cumulativeFeesCny: number;
  cumulativeRealizedTradingPnlNetCny: number;
  cumulativeCashDividendGrossCny: number;
  cumulativeCashDividendTaxCny: number;
  cumulativeCashDistributedRecoveryCny: number;
  cumulativeInternalRecoveryCny: number;
  pendingDividendRights: PendingDividendRight[];
}

export interface BacktestResult {
  config: BacktestConfig;
  metrics: {
    startDate: string;
    endDate: string;
    observations: number;
    endingEquity: number;
    profit: number;
    totalReturnPct: number;
    cagrPct: number;
    maxDrawdownPct: number;
    annualizedVolatilityPct: number;
    sharpe: number | null;
    totalFees: number;
    tradeCount: number;
    turnoverPct: number;
  };
  slices: Slice[];
  trades: Trade[];
  costRecovery: ReturnType<typeof summarizeCostRecovery>;
}

function assertSameBarNotExecuted(signalDate: string, executionDate: string, cfg: BacktestConfig): void {
  if (cfg.forbidden.forbidSameBarExecution && signalDate === executionDate) {
    throw new Error(`forbidden: same-bar execution at ${signalDate}`);
  }
}

function meanStd(vals: number[]): { mean: number; std: number } {
  if (vals.length === 0) return { mean: 0, std: 0 };
  let s = 0;
  for (const v of vals) s += v;
  const m = s / vals.length;
  let acc = 0;
  for (const v of vals) acc += (v - m) ** 2;
  return { mean: m, std: vals.length > 1 ? Math.sqrt(acc / (vals.length - 1)) : 0 };
}

function canTradeOnEntry(side: 'buy' | 'sell', entry: TradingCalendarEntry): { tradable: boolean; reason: string } {
  if (!entry.isTradingDay) return { tradable: false, reason: 'not_a_trading_day' };
  if (entry.session === 'closed') return { tradable: false, reason: 'session_closed' };
  if (entry.halt === 'suspended') return { tradable: false, reason: 'suspended' };
  if (entry.halt === 'limit_up_locked' && side === 'buy') return { tradable: false, reason: 'limit_up_blocks_buy' };
  if (entry.halt === 'limit_down_locked' && side === 'sell') return { tradable: false, reason: 'limit_down_blocks_sell' };
  return { tradable: true, reason: 'allowed' };
}

interface RunState {
  cashCny: number;
  coreQuantity: number;
  coreCostBasisTotal: number;
  satelliteQuantity: number;
  satelliteCostBasisTotal: number;
  cumulativeFees: number;
  cumulativeRealizedPnlNet: number;
  cumulativeDivGross: number;
  cumulativeDivTax: number;
  cumulativeCashDistributedRecovery: number;
  cumulativeInternalRecovery: number;
  grossTurnover: number;
  pending: { side: 'BUY' | 'SELL'; signalDate: string; percentB: number; ageBars: number } | null;
  pendingDividendRights: Map<string, PendingDividendRight>;
  dividendReceivableCny: number;
  appliedCorpActionKeys: Set<string>;
  ledger: SymbolLedger;
}

function applyActionToHoldings(qty: number, costTotal: number, action: CorporateActionEvent): { quantity: number; totalCostCny: number } {
  if (action.actionType === 'split') {
    if (typeof action.ratio !== 'number' || action.ratio <= 0) throw new Error('split requires positive ratio');
    const newQty = qty * action.ratio;
    if (!Number.isInteger(newQty)) {
      throw new Error(`split produces non-integer quantity: ${qty} * ${action.ratio} = ${newQty} (fail-closed in Stage 2)`);
    }
    return { quantity: newQty, totalCostCny: costTotal };
  }
  if (action.actionType === 'merge') {
    if (typeof action.ratio !== 'number' || action.ratio <= 0) throw new Error('merge requires positive ratio');
    const newQty = qty / action.ratio;
    if (!Number.isInteger(newQty)) {
      throw new Error(`merge produces non-integer quantity: ${qty} / ${action.ratio} = ${newQty} (no cash substitution model in Stage 2; fail-closed)`);
    }
    return { quantity: newQty, totalCostCny: costTotal * newQty / qty };
  }
  throw new Error('rights_issue not implemented in Stage 2 skeleton');
}

function executeBuy(state: RunState, series: BarSeries, execPrice: number, signalDate: string, execDate: string, percentB: number | null, cfg: BacktestConfig): Trade | null {
  const aff = affordableQuantityWithFees(execPrice, state.cashCny, 'buy', cfg.lotSize, cfg.commission, cfg.stampDuty, series.assetClass);
  if (aff.quantity <= 0) return null;
  state.cashCny -= aff.gross + aff.feesTotalCny;
  state.satelliteQuantity += aff.quantity;
  state.satelliteCostBasisTotal += aff.gross + aff.feesTotalCny;
  state.cumulativeFees += aff.feesTotalCny;
  state.grossTurnover += aff.gross;
  recordBuy(state.ledger, { date: execDate, gross: aff.gross, commissionCny: aff.commissionCny, dutyCny: aff.dutyCny, source: 'dividend_internal' });
  return {
    signalDate,
    executionDate: execDate,
    side: 'BUY',
    quantity: aff.quantity,
    price: execPrice,
    gross: aff.gross,
    commissionCny: aff.commissionCny,
    dutyCny: aff.dutyCny,
    feesTotalCny: aff.feesTotalCny,
    slippageBps: cfg.slippageBps,
    realizedPnlNet: null,
    signalPercentB: percentB,
  };
}

function executeSell(state: RunState, series: BarSeries, execPrice: number, signalDate: string, execDate: string, percentB: number | null, cfg: BacktestConfig, extraction: 'to_user' | 'stay_in_portfolio'): Trade {
  if (state.satelliteQuantity <= 0) throw new Error('executeSell with empty satellite');
  const qty = state.satelliteQuantity;
  const gross = qty * execPrice;
  const feeC = feeFor(gross, cfg.commission);
  const feeD = stampDutyFor('sell', gross, series.assetClass, cfg.stampDuty);
  const perShareBasis = state.satelliteCostBasisTotal / state.satelliteQuantity;
  const costBasis = perShareBasis * qty;
  const realized = gross - feeC - feeD - costBasis;
  state.cashCny += gross - feeC - feeD;
  state.cumulativeFees += feeC + feeD;
  state.cumulativeRealizedPnlNet += realized;
  state.grossTurnover += gross;
  if (extraction === 'to_user') {
    state.cumulativeCashDistributedRecovery += realized;
  } else {
    state.cumulativeInternalRecovery += realized;
  }
  recordSell(state.ledger, { date: execDate, gross, commissionCny: feeC, dutyCny: feeD, costBasis, extraction });
  state.satelliteQuantity = 0;
  state.satelliteCostBasisTotal = 0;
  return {
    signalDate,
    executionDate: execDate,
    side: 'SELL',
    quantity: qty,
    price: execPrice,
    gross,
    commissionCny: feeC,
    dutyCny: feeD,
    feesTotalCny: feeC + feeD,
    slippageBps: cfg.slippageBps,
    realizedPnlNet: realized,
    signalPercentB: percentB,
  };
}

function executeCoreSell(state: RunState, series: BarSeries, execPrice: number, cfg: BacktestConfig, extraction: 'to_user' | 'stay_in_portfolio'): Trade {
  if (state.coreQuantity <= 0) throw new Error('executeCoreSell with empty core');
  const qty = state.coreQuantity;
  const gross = qty * execPrice;
  const feeC = feeFor(gross, cfg.commission);
  const feeD = stampDutyFor('sell', gross, series.assetClass, cfg.stampDuty);
  const perShareBasis = state.coreCostBasisTotal / state.coreQuantity;
  const costBasis = perShareBasis * qty;
  const realized = gross - feeC - feeD - costBasis;
  state.cashCny += gross - feeC - feeD;
  state.cumulativeFees += feeC + feeD;
  state.cumulativeRealizedPnlNet += realized;
  state.grossTurnover += gross;
  if (extraction === 'to_user') {
    state.cumulativeCashDistributedRecovery += realized;
  } else {
    state.cumulativeInternalRecovery += realized;
  }
  recordSell(state.ledger, { date: 'LIQ', gross, commissionCny: feeC, dutyCny: feeD, costBasis, extraction });
  state.coreQuantity = 0;
  state.coreCostBasisTotal = 0;
  return {
    signalDate: 'LIQ',
    executionDate: 'LIQ',
    side: 'SELL',
    quantity: qty,
    price: execPrice,
    gross,
    commissionCny: feeC,
    dutyCny: feeD,
    feesTotalCny: feeC + feeD,
    slippageBps: cfg.slippageBps,
    realizedPnlNet: realized,
    signalPercentB: null,
    reasonIfDelayed: 'end_of_window_force_close_core',
  };
}

export function runCoreSatelliteBacktest(
  series: BarSeries,
  events: PITEvents | null,
  calendar: TradingCalendar,
  config: BacktestConfig
): BacktestResult {
  validateEngineConfig(config as unknown as Parameters<typeof validateEngineConfig>[0]);
  validateBarSeries(series);
  if (events) validatePITEvents(events);
  validateTradingCalendar(calendar);
  assertModeMatch(series, events, calendar);
  if (events) assertNoEventsForForbiddenMode(series, events.dividends, events.corporateActions);
  assertSingleDataMode(series.symbol, series.mode, new Map());

  const cfg = config;
  const bars = series.bars;
  if (bars.length < 2) throw new Error('not enough bars');
  const inWindow = bars.filter((b) => b.date >= cfg.startDate && b.date <= cfg.endDate);
  if (inWindow.length < 2) throw new Error('not enough bars in window');

  const calMap = new Map<string, TradingCalendarEntry>();
  for (const e of calendar.entries) calMap.set(e.date, e);

  const points = bollingerPercentBSeries(inWindow, cfg.bollinger);

  const firstBar = inWindow[0];
  if (!firstBar) throw new Error('first bar missing');
  const coreBudget = cfg.initialCapitalCny * cfg.coreRatio;
  const satelliteBudget = cfg.initialCapitalCny - coreBudget;

  const state: RunState = {
    cashCny: cfg.initialCapitalCny,
    coreQuantity: 0,
    coreCostBasisTotal: 0,
    satelliteQuantity: 0,
    satelliteCostBasisTotal: 0,
    cumulativeFees: 0,
    cumulativeRealizedPnlNet: 0,
    cumulativeDivGross: 0,
    cumulativeDivTax: 0,
    cumulativeCashDistributedRecovery: 0,
    cumulativeInternalRecovery: 0,
    grossTurnover: 0,
    pending: null,
    pendingDividendRights: new Map(),
    dividendReceivableCny: 0,
    appliedCorpActionKeys: new Set(),
    ledger: createLedger(series.symbol),
  };
  recordExternalPrincipal(state.ledger, firstBar.date, cfg.initialCapitalCny);

  const tradesOut: Trade[] = [];
  const slicesOut: Slice[] = [];

  // Seed buys (first bar)
  const corePrice = cfg.slippageBps > 0 ? applySlippage(firstBar.open, 'buy', cfg.slippageBps) : firstBar.open;
  const coreAff = affordableQuantityWithFees(corePrice, coreBudget, 'buy', cfg.lotSize, cfg.commission, cfg.stampDuty, series.assetClass);
  if (coreAff.quantity <= 0) throw new Error('core initial buy un-affordable');
  state.cashCny -= coreAff.gross + coreAff.feesTotalCny;
  state.coreQuantity += coreAff.quantity;
  state.coreCostBasisTotal += coreAff.gross + coreAff.feesTotalCny;
  state.cumulativeFees += coreAff.feesTotalCny;
  state.grossTurnover += coreAff.gross;
  recordBuy(state.ledger, { date: firstBar.date, gross: coreAff.gross, commissionCny: coreAff.commissionCny, dutyCny: coreAff.dutyCny, source: 'external' });
  tradesOut.push({
    signalDate: firstBar.date,
    executionDate: firstBar.date,
    side: 'BUY',
    quantity: coreAff.quantity,
    price: corePrice,
    gross: coreAff.gross,
    commissionCny: coreAff.commissionCny,
    dutyCny: coreAff.dutyCny,
    feesTotalCny: coreAff.feesTotalCny,
    slippageBps: cfg.slippageBps,
    realizedPnlNet: null,
    signalPercentB: 0,
    reasonIfDelayed: 'seed',
  });

  const satAff = affordableQuantityWithFees(corePrice, satelliteBudget, 'buy', cfg.lotSize, cfg.commission, cfg.stampDuty, series.assetClass);
  if (satAff.quantity > 0) {
    state.cashCny -= satAff.gross + satAff.feesTotalCny;
    state.satelliteQuantity += satAff.quantity;
    state.satelliteCostBasisTotal += satAff.gross + satAff.feesTotalCny;
    state.cumulativeFees += satAff.feesTotalCny;
    state.grossTurnover += satAff.gross;
    recordBuy(state.ledger, { date: firstBar.date, gross: satAff.gross, commissionCny: satAff.commissionCny, dutyCny: satAff.dutyCny, source: 'external' });
    tradesOut.push({
      signalDate: firstBar.date,
      executionDate: firstBar.date,
      side: 'BUY',
      quantity: satAff.quantity,
      price: corePrice,
      gross: satAff.gross,
      commissionCny: satAff.commissionCny,
      dutyCny: satAff.dutyCny,
      feesTotalCny: satAff.feesTotalCny,
      slippageBps: cfg.slippageBps,
      realizedPnlNet: null,
      signalPercentB: 0,
      reasonIfDelayed: 'seed',
    });
  }

  for (let i = 0; i < inWindow.length; i++) {
    const bar = inWindow[i];
    if (!bar) continue;

    // === Step 1: Corp actions at effectiveDate BEFORE any orders ===
    if (events) {
      for (const action of events.corporateActions) {
        if (action.effectiveDate !== bar.date) continue;
        const appliedKey = `${action.effectiveDate}:${action.actionType}:${action.ratio ?? ''}:${action.sharesPerRight ?? ''}`;
        if (state.appliedCorpActionKeys.has(appliedKey)) continue;
        state.appliedCorpActionKeys.add(appliedKey);
        if (state.coreQuantity > 0) {
          const r = applyActionToHoldings(state.coreQuantity, state.coreCostBasisTotal, action);
          state.coreQuantity = r.quantity;
          state.coreCostBasisTotal = r.totalCostCny;
        }
        if (state.satelliteQuantity > 0) {
          const r = applyActionToHoldings(state.satelliteQuantity, state.satelliteCostBasisTotal, action);
          state.satelliteQuantity = r.quantity;
          state.satelliteCostBasisTotal = r.totalCostCny;
        }
      }
    }

    // === Step 2: Pending execution at today's OPEN (next-open; no same-bar fill) ===
    if (state.pending && i > 0) {
      assertSameBarNotExecuted(state.pending.signalDate, bar.date, cfg);
      const calEntry = calMap.get(bar.date);
      const tradeCheck = calEntry ? canTradeOnEntry(state.pending.side === 'BUY' ? 'buy' : 'sell', calEntry) : { tradable: false, reason: 'no_calendar_entry' };
      if (tradeCheck.tradable) {
        if (state.pending.side === 'SELL' && state.satelliteQuantity > 0) {
          const execPrice = cfg.slippageBps > 0 ? applySlippage(bar.open, 'sell', cfg.slippageBps) : bar.open;
          const tr = executeSell(state, series, execPrice, state.pending.signalDate, bar.date, state.pending.percentB, cfg, 'stay_in_portfolio');
          tradesOut.push(tr);
        } else if (state.pending.side === 'BUY' && state.satelliteQuantity === 0) {
          const execPrice = cfg.slippageBps > 0 ? applySlippage(bar.open, 'buy', cfg.slippageBps) : bar.open;
          const tr = executeBuy(state, series, execPrice, state.pending.signalDate, bar.date, state.pending.percentB, cfg);
          if (tr) tradesOut.push(tr);
        }
        state.pending = null;
      } else {
        state.pending.ageBars += 1;
        if (state.pending.ageBars >= cfg.maxUnfilledDelayBars) {
          tradesOut.push({
            signalDate: state.pending.signalDate,
            executionDate: bar.date,
            side: state.pending.side,
            quantity: 0,
            price: 0,
            gross: 0,
            commissionCny: 0,
            dutyCny: 0,
            feesTotalCny: 0,
            slippageBps: cfg.slippageBps,
            realizedPnlNet: null,
            signalPercentB: state.pending.percentB,
            reasonIfDelayed: `expired_unfilled_window:${tradeCheck.reason}`,
          });
          state.pending = null;
        }
      }
    }

    // === Step 3: Dividend events ===
    // exDate: snapshot rights and accrue dividendReceivable (asset).
    // payDate: convert receivable → cash; no equity change.
    if (events && series.mode === 'rawWithExplicitEvents') {
      for (const d of events.dividends) {
        const dividendId = `${d.exDate}:${d.payDate}:${d.cashPerShareOrPoint}:${d.taxPolicyId}`;
        if (d.exDate === bar.date) {
          const shares = state.coreQuantity + state.satelliteQuantity;
          state.pendingDividendRights.set(dividendId, {
            dividendId,
            exDate: d.exDate,
            payDate: d.payDate,
            shares,
            taxPolicyId: d.taxPolicyId,
            grossCashPerShare: d.grossCashPerShareOrPoint,
          });
          if (shares > 0) {
            const tax = taxForDividend(d.grossCashPerShareOrPoint, d.taxPolicyId, cfg.taxPolicyTable);
            const gross = shares * d.grossCashPerShareOrPoint;
            const taxTotal = shares * tax.taxAmount;
            // Ledger accrues dividendReceivable; ASSET side only, no recovery yet.
            recordDividendReceivableAccrued(state.ledger, bar.date, gross, taxTotal, dividendId);
            state.dividendReceivableCny += (gross - taxTotal);
            // cumulativeDivGross/TaxState deferred to payDate so slice matches ledger
            // (ledger.cashDividendGrossCumulative is incremented only by recordCashDividend on payDate).
          }
        }
        if (d.payDate === bar.date) {
          const right = state.pendingDividendRights.get(dividendId);
          if (!right) throw new Error(`payDate ${bar.date}: no right snapshot for ${dividendId} (ex/pay split fail-closed)`);
          const tax = taxForDividend(right.grossCashPerShare, right.taxPolicyId, cfg.taxPolicyTable);
          const gross = right.shares * right.grossCashPerShare;
          const taxTotal = right.shares * tax.taxAmount;
          const net = gross - taxTotal;
          // Ledger: settle receivable → cash + count into internal recovery (single source).
          const recorded = recordCashDividend(state.ledger, bar.date, gross, taxTotal, 'inside', dividendId);
          // Mirror ledger into RunState (lockstep, counted ONCE on payDate).
          // NOTE: ledger.cashDividendGrossCumulative and ledger.cashTaxWithheldCumulative
          // are incremented only here (payDate), by recordCashDividend. The receivable
          // accrual on exDate touches ONLY ledger.dividendReceivableCny (asset side); it does
          // NOT pre-credit into ledger.cashDividendGrossCumulative nor recovery buckets.
          state.dividendReceivableCny -= net;
          if (state.dividendReceivableCny < -1e-9) {
            throw new Error(`dividendReceivableCny went negative on payDate ${bar.date}: ${state.dividendReceivableCny}`);
          }
          state.cashCny += recorded.netCny;
          state.cumulativeInternalRecovery += recorded.netCny;
          // Lockstep with ledger: cumulativeGross/Tax increment on payDate.
          state.cumulativeDivGross += gross;
          state.cumulativeDivTax += taxTotal;
          state.pendingDividendRights.delete(dividendId);
        }
      }
    }

    // === Step 4: Mark-to-market slice ===
    const equityNow = state.cashCny + (state.coreQuantity + state.satelliteQuantity) * bar.close + state.dividendReceivableCny;
    slicesOut.push({
      date: bar.date,
      cashCny: state.cashCny,
      coreQuantity: state.coreQuantity,
      coreValueMarkToMarket: state.coreQuantity * bar.close,
      satelliteQuantity: state.satelliteQuantity,
      satelliteValueMarkToMarket: state.satelliteQuantity * bar.close,
      dividendReceivableCny: state.dividendReceivableCny,
      totalEquityCny: equityNow,
      cumulativeFeesCny: state.cumulativeFees,
      cumulativeRealizedTradingPnlNetCny: state.cumulativeRealizedPnlNet,
      cumulativeCashDividendGrossCny: state.cumulativeDivGross,
      cumulativeCashDividendTaxCny: state.cumulativeDivTax,
      cumulativeCashDistributedRecoveryCny: state.cumulativeCashDistributedRecovery,
      cumulativeInternalRecoveryCny: state.cumulativeInternalRecovery,
      pendingDividendRights: Array.from(state.pendingDividendRights.values()),
    });

    // === Step 5: Generate signal on bar.close for NEXT bar ===
    if (i < inWindow.length - 1) {
      const p = points[i];
      if (p && p.percentB !== null) {
        if (state.satelliteQuantity > 0 && p.percentB >= cfg.bollinger.sellThreshold) {
          state.pending = { side: 'SELL', signalDate: p.date, percentB: p.percentB, ageBars: 0 };
        } else if (state.satelliteQuantity === 0 && p.percentB <= cfg.bollinger.buyThreshold) {
          state.pending = { side: 'BUY', signalDate: p.date, percentB: p.percentB, ageBars: 0 };
        }
      }
    }
  }

  const lastBar = inWindow[inWindow.length - 1];
  if (!lastBar) throw new Error('last bar missing');

  // === Optional liquidation ===
  // liquidateAtEnd=true: force-close ALL (core + satellite) at the last bar's close; replace last slice.
  // Strategy and benchmark both honor this flag identically.
  if (cfg.liquidateAtEnd) {
    let replaced = false;
    if (state.satelliteQuantity > 0) {
      const execPrice = cfg.slippageBps > 0 ? applySlippage(lastBar.close, 'sell', cfg.slippageBps) : lastBar.close;
      const tr = executeSell(state, series, execPrice, lastBar.date, lastBar.date, null, cfg, 'stay_in_portfolio');
      tradesOut.push({ ...tr, reasonIfDelayed: 'end_of_window_force_close' });
      replaced = true;
    }
    if (state.coreQuantity > 0) {
      const execPrice = cfg.slippageBps > 0 ? applySlippage(lastBar.close, 'sell', cfg.slippageBps) : lastBar.close;
      const tr = executeCoreSell(state, series, execPrice, cfg, 'stay_in_portfolio');
      tradesOut.push(tr);
      replaced = true;
    }
    if (replaced) {
      const lastIdx = slicesOut.length - 1;
      const finalCash = state.cashCny;
      const finalEquity = finalCash + state.dividendReceivableCny; // all holdings cleared
      const prev = slicesOut[lastIdx];
      if (prev) {
        slicesOut[lastIdx] = {
          date: prev.date,
          cashCny: finalCash,
          coreQuantity: 0,
          coreValueMarkToMarket: 0,
          satelliteQuantity: 0,
          satelliteValueMarkToMarket: 0,
          dividendReceivableCny: state.dividendReceivableCny,
          totalEquityCny: finalEquity,
          cumulativeFeesCny: state.cumulativeFees,
          cumulativeRealizedTradingPnlNetCny: state.cumulativeRealizedPnlNet,
          cumulativeCashDividendGrossCny: state.cumulativeDivGross,
          cumulativeCashDividendTaxCny: state.cumulativeDivTax,
          cumulativeCashDistributedRecoveryCny: state.cumulativeCashDistributedRecovery,
          cumulativeInternalRecoveryCny: state.cumulativeInternalRecovery,
          pendingDividendRights: Array.from(state.pendingDividendRights.values()),
        };
      }
    }
  }

  // Metrics
  const startSlice = slicesOut[0];
  const endSlice = slicesOut[slicesOut.length - 1];
  if (!startSlice || !endSlice) throw new Error('slices empty');
  const startDate = startSlice.date;
  const endDate = endSlice.date;
  const endingEquity = endSlice.totalEquityCny;
  const totalReturn = endingEquity / cfg.initialCapitalCny - 1;
  const years = Math.max(1 / 365.25, (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  const dailyReturns: number[] = [];
  for (let k = 1; k < slicesOut.length; k++) {
    const prev = slicesOut[k - 1];
    const cur = slicesOut[k];
    if (prev && cur) dailyReturns.push(cur.totalEquityCny / prev.totalEquityCny - 1);
  }
  let peak = startSlice.totalEquityCny;
  let maxDD = 0;
  for (const s of slicesOut) {
    peak = Math.max(peak, s.totalEquityCny);
    maxDD = Math.max(maxDD, (peak - s.totalEquityCny) / peak);
  }
  const { mean: dailyMean, std: dailyStd } = meanStd(dailyReturns);
  const volAnn = dailyStd * Math.sqrt(252);

  // The ledger owns zero-cost / coreHoldingRetained invariants; the engine does NOT overwrite.
  // Pass coreQuantityRetained explicitly so the ledger can compute zero-cost in one shot.
  const costRecovery = summarizeCostRecovery(state.ledger, {
    marketValue: state.coreQuantity * lastBar.close,
    cashBalance: state.cashCny,
    coreQuantityRetained: state.coreQuantity,
    dividendReceivableCny: state.dividendReceivableCny,
  });
  // Internal consistency assertion: ledger snapshot matches slice end-state counters.
  const lastSlice = slicesOut[slicesOut.length - 1];
  if (lastSlice) {
    const expectedGross = state.ledger.cashDividendGrossCumulative;
    const expectedTax = state.ledger.cashTaxWithheldCumulative;
    if (Math.abs(lastSlice.cumulativeCashDividendGrossCny - expectedGross) > 1e-6) {
      throw new Error(`slice.cumulativeCashDividendGrossCny ${lastSlice.cumulativeCashDividendGrossCny} != ledger.cashDividendGrossCumulative ${expectedGross}`);
    }
    if (Math.abs(lastSlice.cumulativeCashDividendTaxCny - expectedTax) > 1e-6) {
      throw new Error(`slice.cumulativeCashDividendTaxCny ${lastSlice.cumulativeCashDividendTaxCny} != ledger.cashTaxWithheldCumulative ${expectedTax}`);
    }
    if (Math.abs(lastSlice.cumulativeInternalRecoveryCny - state.ledger.internalRecoveryCumulative) > 1e-6) {
      throw new Error(`slice.cumulativeInternalRecoveryCny ${lastSlice.cumulativeInternalRecoveryCny} != ledger.internalRecoveryCumulative ${state.ledger.internalRecoveryCumulative}`);
    }
    if (Math.abs(lastSlice.cumulativeCashDistributedRecoveryCny - state.ledger.cashDistributedRecoveryCumulative) > 1e-6) {
      throw new Error(`slice.cumulativeCashDistributedRecoveryCny ${lastSlice.cumulativeCashDistributedRecoveryCny} != ledger.cashDistributedRecoveryCumulative ${state.ledger.cashDistributedRecoveryCumulative}`);
    }
    if (Math.abs(lastSlice.dividendReceivableCny - state.ledger.dividendReceivableCny) > 1e-6) {
      throw new Error(`slice.dividendReceivableCny ${lastSlice.dividendReceivableCny} != ledger.dividendReceivableCny ${state.ledger.dividendReceivableCny}`);
    }
  }

  return {
    config: cfg,
    metrics: {
      startDate,
      endDate,
      observations: slicesOut.length,
      endingEquity,
      profit: endingEquity - cfg.initialCapitalCny,
      totalReturnPct: totalReturn * 100,
      cagrPct: ((endingEquity / cfg.initialCapitalCny) ** (1 / years) - 1) * 100,
      maxDrawdownPct: maxDD * 100,
      annualizedVolatilityPct: volAnn * 100,
      sharpe: dailyStd > 0 ? (dailyMean / dailyStd) * Math.sqrt(252) : null,
      totalFees: state.cumulativeFees,
      tradeCount: tradesOut.length,
      turnoverPct: (state.grossTurnover / cfg.initialCapitalCny) * 100,
    },
    slices: slicesOut,
    trades: tradesOut,
    costRecovery,
  };
}

/**
 * Benchmark = H0 (coreRatio=1.0) via the same engine. Uses identical events/calendar/tax/corp-action path.
 * liquidateAtEnd is honored identically.
 */
export function buyAndHoldBenchmark(series: BarSeries, events: PITEvents | null, calendar: TradingCalendar, cfg: BacktestConfig): BacktestResult {
  return runCoreSatelliteBacktest(series, events, calendar, { ...cfg, coreRatio: 1.0 });
}

export function buildStressSweep(base: BacktestConfig, sweep: number[]): BacktestConfig[] {
  return sweep.map((bps) => ({ ...base, slippageBps: bps }));
}
