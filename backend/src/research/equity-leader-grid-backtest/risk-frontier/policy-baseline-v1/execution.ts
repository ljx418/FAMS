/** One narrow delta: explicit RIGHTS reference, no invented dividend or historical-price mutation. */
import { canonicalSha256, cloneShareArmState, resolveApplicableLimit, resolveLimitFor, rationalToDecimalString, shareDatasetCanonicalObject } from '../daily-control-v2/contracts.js';
import { executeDueOrdersShare } from '../daily-control-v2/session.js';
import type { ShareExecutionContext, ShareOrderAttempt, ShareFillRecord } from '../daily-control-v2/session.js';
import { reservedFenShare, feeFen, buyCashCostFen, sellCashProceedsFen, commitBuyFillShare, commitSellFillShare, releaseReservationShare, integerQtyOf, economicQtyOf } from '../daily-control-v2/state.js';
import { need, evidenceOK, iso } from './contracts.js';
import type { Evidence } from './contracts.js';
export interface RightsReference { eventId: string; symbol: string; exDate: string; intent: 'DECLINE'; referenceFen: number | null; evidence: Evidence | null; }
export function executeReferenceAware(context: ShareExecutionContext, references: readonly RightsReference[], expectedReferenceHashes: Readonly<Record<string, string>>) {
 const { dataset, date, sessionIndex } = context; need(dataset.calendar[sessionIndex] === date && sessionIndex > 0, 'CONFIRMED_EXECUTION_SESSION');
 need(canonicalSha256([...references.map(r=>r.eventId)].sort())===canonicalSha256(Object.keys(expectedReferenceHashes).sort()),'EXACT_REFERENCE_EVENT_SET');
 const index = new Map<string, RightsReference>();
 for (const r of references) {
  need(r.intent === 'DECLINE' && r.eventId.length > 0 && /^[0-9]{6}$/.test(r.symbol) && r.exDate === date && !index.has(r.symbol), 'RIGHTS_REFERENCE_IDENTITY');
  need(canonicalSha256(r) === expectedReferenceHashes[r.eventId], 'EXTERNAL_REFERENCE_BINDING');
  need(Number.isSafeInteger(r.referenceFen) && Number(r.referenceFen) > 0 && evidenceOK(r.evidence) && r.evidence.role === 'RIGHTS_EX_REFERENCE' && iso(r.evidence.availableAt)
    && r.evidence.availableAt <= dataset.calendar[sessionIndex - 1], 'RIGHTS_REFERENCE_REQUIRED');
  need(!dataset.shareActions.some(a => a.symbol === r.symbol && a.exDate === date), 'COINCIDENT_ACTION_UNRESOLVED'); index.set(r.symbol, r);
 }
 const originalDataHash = canonicalSha256(shareDatasetCanonicalObject(dataset)); const draft = cloneShareArmState(context.state);
 const attempts: ShareOrderAttempt[] = []; const fills: ShareFillRecord[] = [];
 const ordered = [...context.intents].sort((a,b) => (a.side === 'buy' ? 2 : a.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0) - (b.side === 'buy' ? 2 : b.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0) || a.symbol.localeCompare(b.symbol) || a.orderId.localeCompare(b.orderId));
 for (const intent of ordered) {
  need(intent.decisionSessionIndex === sessionIndex - 1 && intent.executionSessionIndex === sessionIndex, 'NO_SAME_BAR');
  const r = index.get(intent.symbol);
  if (!r) { const result = executeDueOrdersShare({ ...context, state: draft, intents: [intent], progress: undefined }); attempts.push(...result.attempts); fills.push(...result.fills); continue; }
  need(Number.isSafeInteger(intent.requestedQty) && intent.requestedQty > 0, 'VALID_ORDER_QUANTITY');
  const st = dataset.stStatus.get(intent.symbol)?.[sessionIndex] ?? 'UNKNOWN'; const rule = resolveApplicableLimit(intent.symbol, date, st, dataset.priceLimitRules, dataset.sessionOverrides); need(rule.ok, 'DATED_LIMIT_RULE_REQUIRED');
  const open = dataset.rawOpenFen.get(intent.symbol)?.[sessionIndex] ?? null; const volume = dataset.rawVolume.get(intent.symbol)?.[sessionIndex] ?? null;
  need(open !== null && Number.isSafeInteger(open) && open > 0 && volume !== null && Number.isFinite(volume) && volume >= 0, 'RIGHTS_EXECUTION_MARKET_FACT_REQUIRED');
  const before = draft.cashFen; const reserved = draft.reservations.get(intent.orderId)?.reservedFen ?? 0;
  let qty = 0; let reason = 'UNFILLED'; let released = '0'; let realized = '0';
  const verdict = resolveLimitFor(intent.side, open, r.referenceFen, rule.bandBps);
  if (intent.side === 'sell') {
   const h = draft.holdings.get(intent.symbol); const tradable = h ? integerQtyOf(h.tradableQty) : 0; const economic = h ? integerQtyOf(economicQtyOf(h)) : 0;
   if (!h) reason = 'NO_POSITION';
   else if (tradable === null || economic === null || tradable < intent.requestedQty) reason = 'T1_NOT_SETTLED';
   else { qty = intent.requestedQty; if (qty % 100 !== 0 && qty !== economic) qty = Math.floor(qty/100)*100; if (qty<=0) reason='MIN_LOT_NOT_SATISFIED'; }
  } else {
   const available = reserved + Math.max(0,draft.cashFen-reservedFenShare(draft)); let lots = Math.floor(available/open/100); while(lots>0 && buyCashCostFen(open,lots*100)>available) lots--;
   qty = Math.min(intent.requestedQty,lots*100); if (qty<=0) reason='INSUFFICIENT_CASH';
  }
  if (qty>0 && volume===0) { qty=0;reason='SUSPENDED'; }
  else if (qty>0 && verdict.verdict!=='not_at_limit') { qty=0;reason=verdict.reason??'PRICE_LIMIT_UNKNOWN'; }
  if (qty>0) {
   if (intent.side==='sell') { const sold=commitSellFillShare(draft,{symbol:intent.symbol,quantity:qty,referenceFen:open,date,reasonCode:intent.reasonCode,orderId:intent.orderId});released=rationalToDecimalString(sold.releasedBasisFen);realized=rationalToDecimalString(sold.realizedPnlFen); }
   else { need(qty%100===0,'BUY_WHOLE_LOT');const qfq=dataset.qfqClose.get(intent.symbol)?.[sessionIndex]??null;need(qfq!==null && Number.isFinite(qfq) && qfq>0,'BUY_SIGNAL_COST_REQUIRED');commitBuyFillShare(draft,{symbol:intent.symbol,quantity:qty,referenceFen:open,qfqClose:qfq,date,orderId:intent.orderId}); }
   reason='TRADEABLE';
  }
  if(intent.side==='buy')releaseReservationShare(draft,intent.orderId);
  const fee=qty>0?feeFen(open,qty):0;const cashDelta=qty>0?(intent.side==='sell'?sellCashProceedsFen(open,qty):-buyCashCostFen(open,qty)):0;
  need(draft.cashFen-before===cashDelta,'PARENT_CASH_CLOSURE');
  attempts.push({orderId:intent.orderId,symbol:intent.symbol,side:intent.side,requestedQty:intent.requestedQty,outcome:qty===0?'REJECTED':qty<intent.requestedQty?'PARTIAL_THEN_EXPIRED':'FILLED',reasonCode:reason,strategyReasonCode:intent.reasonCode,referenceOpenFen:open,prevCloseFen:r.referenceFen,fillPriceFen:qty>0?open:null,filledQty:qty,feeFen:fee,cashDeltaFen:cashDelta,reservedFen:intent.side==='buy'?reserved:0,limitRuleId:rule.ruleId,limitBandBps:rule.bandBps,stStatus:st,conversion:null});
  if(qty>0)fills.push({orderId:intent.orderId,symbol:intent.symbol,side:intent.side,quantity:qty,referenceOpenFen:open,fillPriceFen:open,notionalFen:open*qty,feeFen:fee,cashDeltaFen:cashDelta,realizedPnlFen:realized,releasedBasisFen:released,strategyReasonCode:intent.reasonCode,date,sessionIndex});
 }
 need(canonicalSha256(shareDatasetCanonicalObject(dataset))===originalDataHash,'DATASET_MUTATED'); Object.assign(context.state,draft);
 return {attempts,fills,referencesUsed:references.map(r=>({eventId:r.eventId,sha256:canonicalSha256(r)}))};
}
