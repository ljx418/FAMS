import type { C1TPlan } from '../contracts.js';
import type { OpeningEvidence, executeFirstOpeningSlice } from './opening-slice.js';

const D = '2025-12-31', X = '2026-01-05', CAPITAL = 10_000_000;
const fen = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
function render(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(render).join(',') + ']';
  return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([k, v]) => JSON.stringify(k) + ':' + render(v)).join(',') + '}';
}
function need(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(`C1T_INDEPENDENT_OPENING_${reason}`);
}

/** Independent first-day book proof; intentionally imports no production evaluator,
 * reducer, quantity normalizer, fill helper, or cost implementation at runtime. */
export function verifyIndependentFirstOpening(plan: C1TPlan, quotes: ReadonlyMap<string, OpeningEvidence>,
  evidence: ReturnType<typeof executeFirstOpeningSlice>) {
  need(plan.decisionAt === D && evidence.close.date === X, 'CLOCK');
  const targets = [...plan.targets].sort((a, b) => a.symbol.localeCompare(b.symbol));
  need(quotes.size === targets.length && new Set(targets.map(t => t.symbol)).size === targets.length, 'DENOMINATOR');
  const total = targets.reduce((sum, t) => sum + t.weight, 0);
  need(total <= .70 + 1e-12, 'EQUITY_CAP');
  const industry = new Map<string, number>();
  const { events, execution, close } = evidence;
  need(events.length >= 2 && events.every((event, i) => event.seq === i + 1 &&
      event.eventId === [event.type, event.date, event.symbol ?? '', render(event.payload)].join('|')) &&
    new Set(events.map(e => e.eventId)).size === events.length, 'JOURNAL_IDENTITY');
  const start = events[0]!, end = events.at(-1)!;
  need(start.type === 'capital_contributed' && start.date === D && start.payload.amountFen === CAPITAL &&
    end.type === 'mark_to_market' && end.date === X, 'CAPITAL_OR_MARK');
  const marks = end.payload.closesFen as Record<string, number> | undefined;
  need(marks && Object.keys(marks).length === targets.length, 'MARK_DENOMINATOR');
  let pointer = 1, cash = BigInt(CAPITAL), marketValue = 0n, totalFee = 0n;
  const outcomeState: Array<{ symbol: string; orderId: string; quantity: number; reason: string; waited: number; state: 'filled' | 'cancelled' | 'not_filled' }> = [];
  const pendingSymbols: Array<{ symbol: string; orderId: string; quantity: number }> = [];
  for (const t of targets) {
    const q = quotes.get(t.symbol);
    need(q && q.date === X && q.basis === 'raw_unadjusted' && fen(q.openFen) && fen(q.closeFen) &&
      marks[t.symbol] === q.closeFen && (q.actionCoverage === 'valid' || q.actionCoverage === 'valid_empty') &&
      ['normal', 'limit_down_locked', 'limit_up_locked', 'suspended'].includes(q.state), 'UNPROVED_QUOTE');
    need(Number.isFinite(t.weight) && t.weight > 0 && t.weight <= .05 + 1e-12, 'NAME_CAP');
    const sector = (industry.get(t.industryCode) ?? 0) + t.weight;
    need(Boolean(t.industryCode) && sector <= .25 + 1e-12, 'INDUSTRY_CAP');
    industry.set(t.industryCode, sector);
    const requested = Math.floor(CAPITAL * t.weight / q.openFen);
    if (requested === 0) continue; // execution creates no order for zero requested shares
    const orderId = `modeled-${plan.planHash}-${X}-${t.symbol}-buy`;
    const star = t.symbol.startsWith('688');
    const bounded = Math.min(star ? 100_000 : 1_000_000, requested);
    const quantity = !/^(?:00[0-3]|30[01]|60[0135]|688)\d{3}$/u.test(t.symbol) ? 0
      : star ? (bounded >= 200 ? bounded : 0) : Math.floor(bounded / 100) * 100;
    const gross = BigInt(quantity) * BigInt(q.openFen);
    const proportional = (gross * 5n + 5000n) / 10000n;
    const fee = proportional > 1000n ? proportional : 1000n;
    if (!quantity || gross + fee > cash + 1n) {
      outcomeState.push({ symbol: t.symbol, orderId, quantity: 0, state: 'cancelled', waited: 0,
        reason: `order_constraint_refused:${quantity ? 'DLV3_LEDGER_INSUFFICIENT_CASH' : 'DLV3_LEDGER_LOT_SIZE'}` });
      continue;
    }
    const submit = events[pointer++];
    need(submit?.type === 'order_submitted' && submit.date === D && submit.symbol === t.symbol &&
      submit.payload.symbol === t.symbol && submit.payload.side === 'buy' && submit.payload.quantity === quantity &&
      submit.payload.decisionDate === D && submit.payload.bucket === 'core' && submit.payload.orderId === orderId, 'SUBMISSION');
    if (q.state === 'limit_up_locked' || q.state === 'suspended') {
      outcomeState.push({ symbol: t.symbol, orderId, quantity, state: 'not_filled', waited: 1,
        reason: q.state === 'suspended' ? 'suspended' : 'limit_up_blocks_buy' });
      pendingSymbols.push({ symbol: t.symbol, orderId, quantity });
      continue;
    }
    const fill = events[pointer++];
    need(fill?.type === 'fill_executed' && fill.date === X && fill.symbol === t.symbol &&
      fill.payload.orderId === submit.payload.orderId && fill.payload.symbol === t.symbol &&
      fill.payload.side === 'buy' && fill.payload.bucket === 'core' && fill.payload.quantity === quantity &&
      fill.payload.referencePriceFen === q.openFen && fill.payload.grossFen === Number(gross) &&
      fill.payload.commissionFen === Number(fee) && fill.payload.stampDutyFen === 0 &&
      fill.payload.slippageFen === 0 && fill.payload.slippageBps === 0, 'FILL_OR_COST');
    cash -= gross + fee;
    totalFee += fee;
    marketValue += BigInt(quantity) * BigInt(q.closeFen);
    outcomeState.push({ symbol: t.symbol, orderId, quantity, state: 'filled', reason: 'filled', waited: 0 });
  }
  need(pointer === events.length - 1, 'EXTRA_JOURNAL_EVENT');
  need(outcomeState.length === execution.orders.length && outcomeState.every((o, i) => {
    const r = execution.orders[i]!;
    return o.symbol === r.symbol && o.quantity === r.quantity && o.state === r.state && r.side === 'buy' &&
      o.orderId === r.orderId && o.reason === r.reason && o.waited === r.waitedTradingDays &&
      r.executionDate === X && r.decisionDate === D;
  }), 'OUTCOMES');
  need(pendingSymbols.length === execution.pending.length && pendingSymbols.every((s, i) => {
    const p = execution.pending[i]!;
    return p.symbol === s.symbol && p.orderId === s.orderId && p.quantity === s.quantity &&
      p.side === 'buy' && p.waitedTradingDays === 1 && p.decisionDate === D;
  }), 'PENDING');
  need(cash >= 0n && close.cashFen === Number(cash) && execution.cashFen === Number(cash) &&
    close.marketValueFen === Number(marketValue) && close.totalEquityFen === Number(cash + marketValue) &&
    close.profitPathEquityFen === Number(cash + marketValue) && close.feesFen === Number(totalFee) &&
    close.dividendReceivableFen === 0 && close.conservationErrorFen === 0, 'RECONCILIATION');
  return { status: 'FIRST_OPENING_INDEPENDENTLY_RECOMPUTED' as const, cashFen: Number(cash),
    marketValueFen: Number(marketValue), totalFeesFen: Number(totalFee), closingNavFen: Number(cash + marketValue),
    modeledFills: outcomeState.filter(o => o.state === 'filled').length };
}
