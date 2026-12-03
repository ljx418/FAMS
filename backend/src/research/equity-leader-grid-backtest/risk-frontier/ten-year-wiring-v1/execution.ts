/** Parent-level execution bridge. Typed rights positions never enter V2's lot ledger. */
import {
  canonicalSha256, rational, rationalAdd, rationalDiv, rationalMul, rationalSub,
  rationalToDecimalString, resolveApplicableLimit, resolveLimitFor,
} from '../daily-control-v2/contracts.js';
import type { Rational, ShareDataset } from '../daily-control-v2/contracts.js';
import type { ShareOrderIntent } from '../daily-control-v2/decision.js';
import { convertOrderAtEx } from '../daily-control-v2/session.js';
import {
  buyCashCostFen, commitBuyFillShare, commitSellFillShare, feeFen,
  releaseReservationShare,
} from '../daily-control-v2/state.js';
import { combinedPosition, combinedFreeCash, exactInteger, requireWired, signalProjection, validateWiringPolicy } from './positions.js';
import type { WiredState, WiringPolicy } from './contracts.js';

export interface ExecutionLeg {
  kind: 'ORDINARY' | 'RIGHTS';
  lotId: string | null;
  quantity: number;
  feeFen: number;
  releasedBasisFen: string;
}
export interface ParentExecution {
  intent: ShareOrderIntent;
  date: string;
  requestedQty: number;
  filledQty: number;
  expiredQty: number;
  referenceFen: number | null;
  status: 'FILLED' | 'PARTIAL_THEN_EXPIRED' | 'REJECTED';
  reason: string;
  feeFen: number;
  cashDeltaFen: number;
  releasedBasisFen: string;
  legs: ExecutionLeg[];
}
function integer(n: number, label: string, minimum = 0): number {
  requireWired(Number.isSafeInteger(n) && n >= minimum, `INVALID_EXECUTION_INTEGER:${label}`); return n;
}
function executionClass(intent: ShareOrderIntent): number {
  return intent.side === 'buy' ? 2 : intent.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0;
}
function sellLegs(state: WiredState, symbol: string, quantity: number, reference: number, date: string,
  intent: ShareOrderIntent, policy: WiringPolicy): { legs: ExecutionLeg[]; basis: Rational } {
  requireWired(['ORDINARY_FIRST', 'RIGHTS_FIRST'].includes(policy.mixedSellAllocation)
    && policy.rightsLotDisposal === 'FIFO_ISSUED_DATE_LOT_ID'
    && policy.parentFeeAllocation === 'PRO_RATA_QUANTITY_LAST_LEG_REMAINDER', 'POLICY_REQUIRED:MIXED_SELL_ALLOCATION');
  const lots = [...state.rightsLots.values()].filter(l => l.symbol === symbol)
    .sort((a, b) => a.issuedDate.localeCompare(b.issuedDate) || a.lotId.localeCompare(b.lotId));
  const legs: ExecutionLeg[] = []; let remaining = quantity; let basis = rational(0);
  function ordinary() {
    const h = state.kernel.base.holdings.get(symbol); if (!h || remaining <= 0) return;
    const qty = Math.min(remaining, exactInteger(h.tradableQty, symbol)); if (!qty) return;
    const commit = commitSellFillShare(state.kernel.base, { symbol, quantity: qty, referenceFen: reference, date, reasonCode: intent.reasonCode, orderId: intent.orderId });
    basis = rationalAdd(basis, commit.releasedBasisFen); remaining -= qty;
    legs.push({ kind: 'ORDINARY', lotId: null, quantity: qty, feeFen: 0, releasedBasisFen: rationalToDecimalString(commit.releasedBasisFen) });
  }
  function rights() {
    for (const lot of lots) {
      if (remaining <= 0) break;
      const qty = Math.min(remaining, exactInteger(lot.tradableQty, lot.lotId)); if (!qty) continue;
      const released = rationalMul(lot.basisFen, rationalDiv(rational(qty), lot.quantity));
      lot.quantity = rationalSub(lot.quantity, rational(qty)); lot.tradableQty = rationalSub(lot.tradableQty, rational(qty)); lot.basisFen = rationalSub(lot.basisFen, released);
      basis = rationalAdd(basis, released); remaining -= qty;
      legs.push({ kind: 'RIGHTS', lotId: lot.lotId, quantity: qty, feeFen: 0, releasedBasisFen: rationalToDecimalString(released) });
    }
  }
  if (policy.mixedSellAllocation === 'ORDINARY_FIRST') { ordinary(); rights(); } else { rights(); ordinary(); }
  requireWired(remaining === 0, 'COMBINED_TRADABLE_ALLOCATION_FAILED');
  return { legs, basis };
}

/** Called on the enclosing session's draft; this boundary also clones for standalone atomicity. */
export function executeWiredOrders(state: WiredState, dataset: ShareDataset, date: string,
  policy: WiringPolicy | null): ParentExecution[] {
  requireWired(dataset.kind !== 'REAL_PROJECTION' && state.binding.executionCapability === 'SYNTHETIC_ENGINEERING_ONLY', 'HISTORICAL_EXECUTION_NOT_AUTHORIZED');
  validateWiringPolicy(policy);
  const draft = structuredClone(state); const index = dataset.calendar.indexOf(date);
  requireWired(index > 0, 'CONFIRMED_PREVIOUS_SESSION_REQUIRED');
  const intents = [...draft.pendingIntents.values()].filter(i => i.executionSessionIndex === index)
    .sort((a, b) => executionClass(a) - executionClass(b) || a.symbol.localeCompare(b.symbol) || a.orderId.localeCompare(b.orderId));
  requireWired(![...draft.pendingIntents.values()].some(i => i.executionSessionIndex < index), 'UNPROCESSED_EARLIER_INTENT');
  // Ex conversion, dates and rule lookup are checked for all peers before a draft fill.
  const prepared = intents.map(intent => {
    requireWired(intent.decisionSessionIndex === index - 1 && intent.executionSessionIndex === index, 'NO_SAME_BAR_OR_SKIPPED_SESSION');
    integer(intent.requestedQty, 'requestedQty', 1);
    const actions = dataset.shareActions.filter(a => a.symbol === intent.symbol && a.exDate === date);
    requireWired(actions.length <= 1, 'AMBIGUOUS_EX_ACTION_SET');
    const action = actions[0];
    if (action) requireWired(Number.isSafeInteger(action.exReferencePriceFen) && Number(action.exReferencePriceFen) > 0
      && /^[a-f0-9]{64}$/.test(action.exReferenceSourceSha256 ?? '') && action.exReferenceAvailableAt
      && action.exReferenceAvailableAt <= dataset.calendar[index - 1], 'EX_REFERENCE_UNPROVEN');
    const requested = action ? convertOrderAtEx(intent, action).quantized : intent.requestedQty;
    const status = dataset.stStatus.get(intent.symbol)?.[index] ?? 'UNKNOWN';
    const rule = resolveApplicableLimit(intent.symbol, date, status, dataset.priceLimitRules, dataset.sessionOverrides);
    requireWired(rule.ok, 'DATED_LIMIT_RULE_REQUIRED');
    const open = dataset.rawOpenFen.get(intent.symbol)?.[index] ?? null;
    const volume = dataset.rawVolume.get(intent.symbol)?.[index] ?? null;
    const previous = action ? action.exReferencePriceFen : dataset.rawCloseFen.get(intent.symbol)?.[index - 1] ?? null;
    requireWired(open !== null && Number.isSafeInteger(open) && open > 0 && volume !== null && Number.isFinite(volume) && volume >= 0
      && previous !== null && Number.isSafeInteger(previous) && previous > 0, 'EXECUTION_MARKET_FACT_REQUIRED');
    return { intent, requested, open, volume, previous, rule };
  });
  const results: ParentExecution[] = [];
  for (const p of prepared) {
    const { intent, requested, open, volume, previous, rule } = p; const beforeCash = draft.kernel.base.cashFen;
    const result: ParentExecution = { intent, date, requestedQty: requested, filledQty: 0, expiredQty: requested, referenceFen: open,
      status: 'REJECTED', reason: 'UNFILLED', feeFen: 0, cashDeltaFen: 0, releasedBasisFen: '0', legs: [] };
    const limit = resolveLimitFor(intent.side, open, previous, rule.bandBps);
    const hadCombinedMetadata = draft.combinedSignalMetadata.has(intent.symbol) || [...draft.rightsLots.values()].some(l => l.symbol === intent.symbol && l.quantity.numerator > 0n);
    const signalBefore = hadCombinedMetadata ? signalProjection(draft, policy).holdings.get(intent.symbol) : undefined;
    let qty = requested;
    if (requested <= 0) result.reason = 'MIN_LOT_NOT_SATISFIED';
    else if (volume === 0) result.reason = 'SUSPENDED';
    else if (limit.verdict !== 'not_at_limit') result.reason = limit.reason ?? 'PRICE_LIMIT_UNKNOWN';
    else if (intent.side === 'sell') {
      const position = combinedPosition(draft, intent.symbol);
      const economic = exactInteger(position.economicQty, intent.symbol); const tradable = exactInteger(position.tradableQty, intent.symbol);
      if (tradable < requested && !dataset.shareActions.some(a => a.symbol === intent.symbol && a.exDate === date)) result.reason = 'T1_OR_LISTING_NOT_SETTLED';
      else {
        qty = Math.min(requested, tradable);
        if (qty % 100 && qty !== economic) qty = Math.floor(qty / 100) * 100;
        if (!qty) result.reason = 'MIN_LOT_NOT_SATISFIED';
        else if (qty < requested && position.pendingListingQty.numerator <= 0n) result.reason = 'T1_NOT_SETTLED';
        else {
          requireWired(policy, 'POLICY_REQUIRED:MIXED_SELL_ALLOCATION');
          const allocated = sellLegs(draft, intent.symbol, qty, open, date, intent, policy);
          const fee = feeFen(open, qty); let allocatedFee = 0;
          for (let i = 0; i < allocated.legs.length; i++) {
            const leg = allocated.legs[i]; leg.feeFen = i === allocated.legs.length - 1 ? fee - allocatedFee : Number(BigInt(fee) * BigInt(leg.quantity) / BigInt(qty)); allocatedFee += leg.feeFen;
          }
          // Ordinary commit's internal fee is superseded by the ONE parent fee.
          // No intermediate leg cash value is published or used to fund a peer.
          draft.kernel.base.cashFen = integer(beforeCash + open * qty - fee, 'cash_after_parent_sell');
          result.filledQty = qty; result.feeFen = fee; result.legs = allocated.legs; result.releasedBasisFen = rationalToDecimalString(allocated.basis);
        }
      }
    } else {
      const own = draft.kernel.base.reservations.get(intent.orderId)?.reservedFen ?? 0;
      const available = own + combinedFreeCash(draft);
      qty = Math.min(requested, Math.floor(available / open / 100) * 100);
      while (qty > 0 && buyCashCostFen(open, qty) > available) qty -= 100;
      if (!qty) result.reason = 'INSUFFICIENT_CASH';
      else {
        requireWired(qty % 100 === 0, 'BUY_WHOLE_LOT_REQUIRED');
        const qfq = dataset.qfqClose.get(intent.symbol)?.[index] ?? null;
        requireWired(qfq !== null && Number.isFinite(qfq) && qfq > 0, 'BUY_SIGNAL_COST_FACT_REQUIRED');
        const overlay = hadCombinedMetadata;
        const previous = overlay ? signalProjection(draft, policy).holdings.get(intent.symbol)! : null;
        const previousQty = overlay ? exactInteger(combinedPosition(draft, intent.symbol).economicQty, intent.symbol) : 0;
        if (overlay) requireWired(policy?.signalBuyCost === 'COMBINED_QUANTITY_WEIGHTED_QFQ', 'POLICY_REQUIRED:COMBINED_SIGNAL_BUY_COST');
        commitBuyFillShare(draft.kernel.base, { symbol: intent.symbol, quantity: qty, referenceFen: open, qfqClose: qfq, date, orderId: intent.orderId });
        if (previous) draft.combinedSignalMetadata.set(intent.symbol, { signalCost: (previous.signalCost * previousQty + qfq * qty) / (previousQty + qty), firstEntryDate: previous.firstEntryDate, lastBuyDate: date, tier20Filled: previous.tier20Filled, tier35Filled: previous.tier35Filled, signalPeak: Math.max(previous.signalPeak, qfq) });
        result.filledQty = qty; result.feeFen = feeFen(open, qty); result.legs = [{ kind: 'ORDINARY', lotId: `lot|${intent.orderId}`, quantity: qty, feeFen: result.feeFen, releasedBasisFen: '0' }];
      }
    }
    if (intent.side === 'buy') releaseReservationShare(draft.kernel.base, intent.orderId);
    if (result.filledQty > 0) {
      if (intent.side === 'sell') {
        if (combinedPosition(draft, intent.symbol).economicQty.numerator === 0n) draft.combinedSignalMetadata.delete(intent.symbol);
        else if (signalBefore) {
          const metadata = { signalCost: signalBefore.signalCost, signalPeak: signalBefore.signalPeak, firstEntryDate: signalBefore.firstEntryDate, lastBuyDate: signalBefore.lastBuyDate,
            tier20Filled: signalBefore.tier20Filled || intent.reasonCode === 'PROFIT_TIER_1', tier35Filled: signalBefore.tier35Filled || intent.reasonCode === 'PROFIT_TIER_2' };
          draft.combinedSignalMetadata.set(intent.symbol, metadata);
        }
        const ordinary = draft.kernel.base.holdings.get(intent.symbol);
        if (ordinary) { if (intent.reasonCode === 'PROFIT_TIER_1') ordinary.tier20Filled = true; if (intent.reasonCode === 'PROFIT_TIER_2') ordinary.tier35Filled = true; }
      }
      result.expiredQty = requested - result.filledQty;
      result.status = result.expiredQty > 0 ? 'PARTIAL_THEN_EXPIRED' : 'FILLED'; result.reason = 'TRADEABLE';
    }
    result.cashDeltaFen = draft.kernel.base.cashFen - beforeCash;
    combinedFreeCash(draft); draft.pendingIntents.delete(intent.orderId); results.push(result);
    draft.journal.push({ sequence: draft.journal.length + 1, sessionDate: date, phase: 40, commandId: intent.orderId, kind: 'PARENT_EXECUTION', source: result,
      cashBeforeFen: beforeCash, cashAfterFen: draft.kernel.base.cashFen, quantityChanges: { [intent.symbol]: String((intent.side === 'buy' ? 1 : -1) * result.filledQty) }, feeFen: result.feeFen, releasedBasisFen: result.releasedBasisFen });
  }
  const actualBase = state.kernel.base; Object.assign(actualBase, draft.kernel.base); draft.kernel.base = actualBase; Object.assign(state, draft);
  return results;
}

export function executionIdentity(results: readonly ParentExecution[]): string { return canonicalSha256(results); }
