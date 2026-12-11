import type { Stage13Overlay, TargetSnapshot } from './contracts.js';
import { drawdownBrake, staticOverlayTargets, volatilityMultiplier } from './overlays.js';

export type CorporateAction = { symbol: string; exDate: string; cashDividendPerShare: number; stockDividendPerShare: number; reserveToStockPerShare: number };
export type SimulationInput = {
  calendar: string[];
  closes: Map<string, Map<string, number>>;
  b1Close: Map<string, number>;
  targets: TargetSnapshot[];
  actions: CorporateAction[];
  verifiedTradeState: Map<string, boolean>;
};
export type SimulationConfig = { costBps: number; delayDays: 0 | 1 | 3 | 5; dividendHaircut: number; dividendDelayDays: 0 | 20; startDate?: string; endDate?: string; acquireLatestTargetAtStart?: boolean; externalMultiplierByDate?: ReadonlyMap<string, number>; externalReasonByDate?: ReadonlyMap<string, string> };
export type DailyRecord = {
  date: string; value: number; dailyReturn: number; grossSleeveReturn: number; oneWayTurnover: number;
  equityExposure: number; cashExposure: number; cost: number; dividendCash: number; multiplier: number;
  holdings: Array<{ symbol: string; industryCode: string; value: number; weight: number }>;
  reason: string;
};
export type SimulationResult = {
  overlay: Stage13Overlay; records: DailyRecord[]; transactionCost: number; dividendCash: number;
  stockActionValue: number; pricePnl: number; conservationResidual: number;
  triggerDates: string[]; releaseDates: string[];
};

const STARTING_CAPITAL = 30_000_000;

function delayedTargets(input: SimulationInput, delay: number): Map<string, TargetSnapshot> {
  const result = new Map<string, TargetSnapshot>();
  for (const snapshot of input.targets) {
    const original = input.calendar.indexOf(snapshot.date); if (original < 0) throw new Error(`STAGE13_TARGET_DATE_NOT_IN_CALENDAR:${snapshot.date}`);
    const index = original + delay; if (index >= input.calendar.length) continue;
    const effective = input.calendar[index]!; const prior = result.get(effective);
    if (!prior || prior.date <= snapshot.date) result.set(effective, snapshot);
  }
  return result;
}

function simulateWithMultipliers(input: SimulationInput, overlay: Stage13Overlay, config: SimulationConfig, multiplierByDate: Map<string, number>, reasonByDate: Map<string, string>): SimulationResult {
  const calendar = input.calendar.filter((date) => date >= (config.startDate ?? input.calendar[0]!) && date <= (config.endDate ?? input.calendar.at(-1)!));
  const targetEvents = delayedTargets(input, config.delayDays); const actions = new Map<string, CorporateAction[]>();
  for (const action of input.actions) actions.set(action.exDate, [...(actions.get(action.exDate) ?? []), action]);
  const units = new Map<string, number>(); const marks = new Map<string, number>(); const industries = new Map<string, string>();
  const receivables = new Map<string, number>(); let cash = STARTING_CAPITAL; let priorValue = STARTING_CAPITAL; let activeTarget: TargetSnapshot | null = null;
  let totalCost = 0; let totalDividends = 0; let stockActionValue = 0; let pricePnl = 0; const records: DailyRecord[] = [];
  if (config.acquireLatestTargetAtStart && config.startDate) activeTarget = [...input.targets].filter((row) => row.date <= config.startDate!).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  for (const date of calendar) {
    const beforeMark = cash + [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0) + [...receivables.values()].reduce((a, b) => a + b, 0);
    for (const [symbol, quantity] of units) { const close = input.closes.get(symbol)?.get(date); if (close === undefined) throw new Error(`STAGE13_MISSING_CLOSE:${symbol}:${date}`); const prior = marks.get(symbol); if (prior !== undefined) pricePnl += quantity * (close - prior); marks.set(symbol, close); }
    let dividendToday = 0;
    for (const action of actions.get(date) ?? []) { const quantity = units.get(action.symbol) ?? 0; if (quantity <= 0) continue; const cashAmount = quantity * action.cashDividendPerShare * (1 - config.dividendHaircut); if (cashAmount > 0) { const receiptIndex = input.calendar.indexOf(date) + config.dividendDelayDays; const receiptDate = input.calendar[Math.min(receiptIndex, input.calendar.length - 1)]!; if (config.dividendDelayDays === 0) cash += cashAmount; else receivables.set(receiptDate, (receivables.get(receiptDate) ?? 0) + cashAmount); dividendToday += cashAmount; totalDividends += cashAmount; } const stock = action.stockDividendPerShare + action.reserveToStockPerShare; if (stock > 0) { stockActionValue += quantity * stock * (marks.get(action.symbol) ?? 0); units.set(action.symbol, quantity * (1 + stock)); } }
    const payable = receivables.get(date) ?? 0; if (payable > 0) { cash += payable; receivables.delete(date); }
    const event = targetEvents.get(date); if (event) activeTarget = event;
    const internalMultiplier = multiplierByDate.get(date) ?? 1; const externalMultiplier = config.externalMultiplierByDate?.get(date) ?? 1; const multiplier = internalMultiplier * externalMultiplier;
    const dynamic = overlay === 'T3' || overlay === 'T4'; let cost = 0; let turnover = 0;
    if (activeTarget && (event || dynamic || (config.acquireLatestTargetAtStart === true && records.length === 0))) {
      const staticTarget = staticOverlayTargets(activeTarget, overlay); const rows = staticTarget.allocations.map((row) => ({ ...row, weight: row.weight * multiplier }));
      for (const row of rows) industries.set(row.symbol, row.industryCode);
      const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const receivable = [...receivables.values()].reduce((a, b) => a + b, 0); const equity = cash + market + receivable;
      const current = new Map([...units].map(([symbol, quantity]) => [symbol, quantity * (marks.get(symbol) ?? 0)])); const target = new Map(rows.map((row) => [row.symbol, row.weight])); const symbols = new Set([...current.keys(), ...target.keys()]); const desired = new Map<string, number>();
      for (const symbol of symbols) { const value = current.get(symbol) ?? 0; const next = equity * (target.get(symbol) ?? 0); desired.set(symbol, next); turnover += Math.abs(next - value) / Math.max(equity, 1); }
      cost = turnover * equity * config.costBps / 10_000; const totalDesired = [...desired.values()].reduce((a, b) => a + b, 0); const scale = totalDesired + cost > equity - receivable && totalDesired > 0 ? Math.max(0, (equity - receivable - cost) / totalDesired) : 1;
      units.clear(); for (const [symbol, value] of desired) { const close = input.closes.get(symbol)?.get(date); if (close === undefined) throw new Error(`STAGE13_TARGET_CLOSE_MISSING:${symbol}:${date}`); if (value * scale > 1e-9) { units.set(symbol, value * scale / close); marks.set(symbol, close); } }
      const invested = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * marks.get(symbol)!, 0); cash = equity - receivable - invested - cost; if (cash < -1e-6) throw new Error('STAGE13_NEGATIVE_CASH'); totalCost += cost;
    }
    const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const receivable = [...receivables.values()].reduce((a, b) => a + b, 0); const value = cash + market + receivable;
    const grossValue = value + cost; const grossReturn = beforeMark > 0 ? grossValue / beforeMark - 1 : 0; const dailyReturn = priorValue > 0 ? value / priorValue - 1 : 0; priorValue = value;
    const holdings = [...units].map(([symbol, quantity]) => ({ symbol, industryCode: industries.get(symbol) ?? 'UNKNOWN', value: quantity * (marks.get(symbol) ?? 0), weight: value > 0 ? quantity * (marks.get(symbol) ?? 0) / value : 0 })).sort((a, b) => a.symbol.localeCompare(b.symbol));
    records.push({ date, value, dailyReturn, grossSleeveReturn: grossReturn, oneWayTurnover: turnover, equityExposure: value > 0 ? market / value : 0, cashExposure: value > 0 ? cash / value : 1, cost, dividendCash: dividendToday, multiplier, holdings, reason: event ? 'scheduled_target' : config.externalReasonByDate?.get(date) ?? reasonByDate.get(date) ?? (dynamic ? 'controller_maintenance' : 'hold') });
  }
  const endMinusStart = (records.at(-1)?.value ?? STARTING_CAPITAL) - STARTING_CAPITAL; const explained = pricePnl + totalDividends + stockActionValue - totalCost;
  const triggerDates = [...reasonByDate].filter(([, reason]) => reason === 'b1_drawdown_brake_enter').map(([date]) => date); const releaseDates = [...reasonByDate].filter(([, reason]) => reason === 'b1_drawdown_brake_release').map(([date]) => date);
  return { overlay, records, transactionCost: totalCost, dividendCash: totalDividends, stockActionValue, pricePnl, conservationResidual: endMinusStart - explained, triggerDates, releaseDates };
}

export function simulateOverlay(input: SimulationInput, overlay: Stage13Overlay, config: SimulationConfig): SimulationResult {
  const actionIdentities = input.actions.map((row) => `${row.symbol}|${row.exDate}|${row.cashDividendPerShare}|${row.stockDividendPerShare}|${row.reserveToStockPerShare}`);
  if (new Set(actionIdentities).size !== actionIdentities.length) throw new Error('STAGE13_DUPLICATE_CORPORATE_ACTION');
  if (input.actions.some((row) => row.exDate > input.calendar.at(-1)! || row.cashDividendPerShare < 0 || row.stockDividendPerShare < 0 || row.reserveToStockPerShare < 0)) throw new Error('STAGE13_CORPORATE_ACTION_INVALID');
  if (input.targets.some((row) => row.date > input.calendar.at(-1)!)) throw new Error('STAGE13_FUTURE_TARGET');
  for (const target of input.targets) { if (target.allocations.some((row) => !Number.isFinite(row.weight) || row.weight < 0 || !Number.isFinite(row.score))) throw new Error('STAGE13_TARGET_WEIGHT_INVALID'); if (target.allocations.reduce((sum, row) => sum + row.weight, 0) > 1 + 1e-9) throw new Error('STAGE13_TARGET_EXPOSURE_INVALID'); }
  for (const target of input.targets) {
    const targetIndex = input.calendar.indexOf(target.date);
    const executionDate = targetIndex < 0 ? target.date : input.calendar[targetIndex + config.delayDays];
    if (!executionDate && target.allocations.length) throw new Error(`STAGE13_TARGET_EXECUTION_OUTSIDE_CALENDAR:${target.date}`);
    for (const row of target.allocations) if (input.verifiedTradeState.get(`${row.symbol}|${executionDate}`) !== true) throw new Error(`STAGE13_UNKNOWN_TRADE_STATE:${row.symbol}:${executionDate}`);
  }
  if (config.costBps < 0) throw new Error('STAGE13_NEGATIVE_COST');
  if (![0, 1, 3, 5].includes(config.delayDays)) throw new Error('STAGE13_REBALANCE_DELAY_INVALID');
  if (config.dividendHaircut < 0 || config.dividendHaircut > 1) throw new Error('STAGE13_DIVIDEND_HAIRCUT_INVALID');
  if (overlay === 'T0' || overlay === 'T1' || overlay === 'T2') return simulateWithMultipliers(input, overlay, config, new Map(), new Map());
  const reference = simulateWithMultipliers(input, 'T2', { ...config, costBps: 5, dividendHaircut: 0, dividendDelayDays: 0 }, new Map(), new Map());
  const multipliers = new Map<string, number>(); const reasons = new Map<string, string>(); const priorReturns: number[] = []; const priorB1: number[] = []; let riskOff = false;
  for (const record of reference.records) {
    const vol = volatilityMultiplier(priorReturns.slice(-60)); let multiplier = vol; let reason = vol < 1 ? 'volatility_controller' : 'full_exposure';
    if (overlay === 'T4') { const nextRiskOff = drawdownBrake(priorB1, riskOff); if (nextRiskOff !== riskOff) reason = nextRiskOff ? 'b1_drawdown_brake_enter' : 'b1_drawdown_brake_release'; riskOff = nextRiskOff; if (riskOff) multiplier = Math.min(multiplier, .5); }
    multipliers.set(record.date, multiplier); reasons.set(record.date, reason); priorReturns.push(record.dailyReturn);
    if (overlay === 'T4') { const close = input.b1Close.get(record.date); if (close === undefined) throw new Error(`STAGE13_B1_MISSING:${record.date}`); priorB1.push(close); }
  }
  return simulateWithMultipliers(input, overlay, config, multipliers, reasons);
}
