/** Independent journal proof. No runtime imports from new positions/execution/session logic. */
import {
  ARC1_C4_CONFIG, ARC1_R15_CONFIG, canonicalSha256, cloneShareArmState, rational, rationalAdd,
  rationalSub, rationalMul, rationalDiv, rationalCompare, rationalFromDecimal, rationalIsInteger,
  rationalToDecimalString, resolveApplicableLimit, resolveLimitFor, shareDatasetCanonicalObject,
} from '../daily-control-v2/contracts.js';
import type { Rational, ShareLifecycleAction } from '../daily-control-v2/contracts.js';
import { computeShareDecision } from '../daily-control-v2/decision.js';
import {
  advanceSignalPeaksShare, buyCashCostFen, commitBuyFillShare, commitSellFillShare,
  createReservationShare, dividendAssetFenShare, economicQtyOf, feeFen, releaseReservationShare,
  reservedFenShare, settleT1Share, shareTaxLiabilityFen, parseRationalText,
} from '../daily-control-v2/state.js';
import {
  applyListingUnlocks, cashDividendClosePhaseShare, cashDividendOpenPhaseShare,
  confirmExIssuanceShare, hasShareComponent, listingUnlocksForSession, payShareTaxesShare,
  recogniseShareTaxShare, recordEntitlementShare,
} from '../daily-control-v2/actions.js';
import { convertOrderAtEx } from '../daily-control-v2/session.js';
import { encodeWiredValue } from './contracts.js';
import type { SessionInput, WiredState, WiringPolicy, TimedRightsCommand, Phase } from './contracts.js';
import type { ParentExecution, ExecutionLeg } from './execution.js';

export interface AuditBindings {
  initialStateSha256: string;
  sessionInputsSha256: string;
  replayBindingSha256: string;
}
export interface WiredAudit {
  ok: boolean;
  findings: string[];
  sessionsReconstructed: number;
  journalRowsReconstructed: number;
  expectedCashFen: number | null;
  economicPerformanceClaimed: false;
}
const hash = (v: unknown) => canonicalSha256(encodeWiredValue(v));
function need(value: unknown, reason: string): asserts value { if (!value) throw new Error(reason); }
function eq(a: unknown, b: unknown, reason: string) { need(hash(a) === hash(b), reason); }
function auditPolicy(p: WiringPolicy | null): asserts p is WiringPolicy {
  const proof = (e: WiringPolicy['evidence'] | null | undefined) => e && ['SOURCE_FACT', 'MODEL_ASSUMPTION', 'SYNTHETIC'].includes(e.classification) && /^[a-f0-9]{64}$/.test(e.sha256) && typeof e.locator === 'string' && e.locator.length > 0 && typeof e.quote === 'string' && e.quote.length > 0;
  need(p && typeof p.policyId === 'string' && p.policyId.length > 0 && ['SOURCE_FACT', 'MODEL_ASSUMPTION', 'SYNTHETIC'].includes(p.classification) && proof(p.evidence), 'AUDIT_EXPLICIT_POLICY_REQUIRED');
  need(['ORDINARY_FIRST', 'RIGHTS_FIRST'].includes(p.mixedSellAllocation) && p.parentFeeAllocation === 'PRO_RATA_QUANTITY_LAST_LEG_REMAINDER' && p.rightsLotDisposal === 'FIFO_ISSUED_DATE_LOT_ID'
    && p.signalBuyCost === 'COMBINED_QUANTITY_WEIGHTED_QFQ' && ['EXCLUDE_UNLISTED', 'INCLUDE_WITH_EXPLICIT_EVIDENCE'].includes(p.pendingRightsRecordEligibility)
    && Object.hasOwn(p, 'pendingRightsRecordEvidence'), 'AUDIT_POLICY_ENUMS_REQUIRED');
  if (p.pendingRightsRecordEligibility === 'INCLUDE_WITH_EXPLICIT_EVIDENCE') need(proof(p.pendingRightsRecordEvidence), 'AUDIT_PENDING_RECORD_EVIDENCE');
  need(p.signalMetadataBySymbol && typeof p.signalMetadataBySymbol === 'object' && !Array.isArray(p.signalMetadataBySymbol), 'AUDIT_SIGNAL_POLICY_MAP');
  for (const m of Object.values(p.signalMetadataBySymbol)) need(m && Number.isFinite(m.signalCost) && m.signalCost > 0 && Number.isFinite(m.signalPeak) && m.signalPeak > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(m.firstEntryDate) && (m.lastBuyDate === null || /^\d{4}-\d{2}-\d{2}$/.test(m.lastBuyDate))
    && typeof m.tier20Filled === 'boolean' && typeof m.tier35Filled === 'boolean', 'AUDIT_SIGNAL_POLICY_FIELDS');
}
function whole(q: Rational): number { need(rationalIsInteger(q), 'AUDIT_FRACTIONAL_QTY'); const n = Number(q.numerator); need(Number.isSafeInteger(n) && n >= 0, 'AUDIT_INTEGER_RANGE'); return n; }
function rightsReserve(s: WiredState): number { return [...s.kernel.entries.values()].reduce((n, e) => n + e.reservedFen, 0); }
function free(s: WiredState): number {
  const n = s.kernel.base.cashFen - reservedFenShare(s.kernel.base) - rightsReserve(s);
  need(Number.isSafeInteger(n) && n >= 0, 'AUDIT_SHARED_CASH_OVERCOMMITTED'); return n;
}
function quantity(s: WiredState, symbol: string, bucket: 'all' | 'tradable' | 'pending' | 't1' = 'all'): Rational {
  const h = s.kernel.base.holdings.get(symbol);
  let q = h ? bucket === 'all' ? economicQtyOf(h) : bucket === 'tradable' ? h.tradableQty : bucket === 'pending' ? h.pendingListingQty : h.buyT1Qty : rational(0);
  if (bucket !== 't1') for (const lot of s.rightsLots.values()) if (lot.symbol === symbol) {
    eq(lot.quantity, rationalAdd(lot.tradableQty, lot.pendingListingQty), 'AUDIT_RIGHTS_BUCKETS');
    q = rationalAdd(q, bucket === 'all' ? lot.quantity : bucket === 'tradable' ? lot.tradableQty : lot.pendingListingQty);
  }
  return q;
}
function symbols(s: WiredState): string[] { return [...new Set([...s.kernel.base.holdings.keys(), ...[...s.rightsLots.values()].map(l => l.symbol)])].sort(); }
function projection(s: WiredState, p: WiringPolicy, eligible = false) {
  const v = cloneShareArmState(s.kernel.base);
  for (const symbol of symbols(s)) {
    const h = v.holdings.get(symbol); const metadata = s.combinedSignalMetadata.get(symbol) ?? p.signalMetadataBySymbol[symbol] ?? h;
    const overlay = [...s.rightsLots.values()].some(l => l.symbol === symbol && l.quantity.numerator > 0n);
    if (!eligible && overlay) need(metadata && metadata.signalCost > 0 && metadata.signalPeak > 0, 'AUDIT_SIGNAL_POLICY_MISSING');
    if (!eligible && !overlay && !s.combinedSignalMetadata.has(symbol)) continue;
    if (!eligible && quantity(s, symbol).numerator === 0n) continue;
    const all = quantity(s, symbol); const tradable = quantity(s, symbol, 'tradable'); const t1 = quantity(s, symbol, 't1'); const pending = quantity(s, symbol, 'pending');
    let basis = h?.basisFen ?? rational(0); for (const lot of s.rightsLots.values()) if (lot.symbol === symbol) basis = rationalAdd(basis, lot.basisFen);
    const recordQ = p.pendingRightsRecordEligibility === 'EXCLUDE_UNLISTED' ? rationalAdd(tradable, t1) : all;
    if (eligible && p.pendingRightsRecordEligibility === 'INCLUDE_WITH_EXPLICIT_EVIDENCE' && pending.numerator > 0n) need(p.pendingRightsRecordEvidence, 'AUDIT_PENDING_RECORD_POLICY');
    v.holdings.set(symbol, { symbol, tradableQty: eligible ? recordQ : tradable, buyT1Qty: eligible ? rational(0) : t1, pendingListingQty: eligible ? rational(0) : pending, basisFen: basis, signalCost: metadata?.signalCost ?? 0, signalPeak: metadata?.signalPeak ?? 0, firstEntryDate: metadata?.firstEntryDate ?? '', lastBuyDate: metadata?.lastBuyDate ?? null, tier20Filled: metadata?.tier20Filled ?? false, tier35Filled: metadata?.tier35Filled ?? false, lots: h?.lots ?? [] });
  }
  return v;
}
function price(cny: string | null): number { need(cny, 'AUDIT_RIGHTS_PRICE'); return whole(rationalMul(rationalFromDecimal(cny), rational(100))); }
function unlock(s: WiredState, date: string) {
  for (const l of s.rightsLots.values()) if (l.listingDate <= date && s.kernel.entries.get(l.rootActionId)?.phase === 'LISTED') { l.tradableQty = rationalAdd(l.tradableQty, l.pendingListingQty); l.pendingListingQty = rational(0); }
}
function rights(s: WiredState, timed: TimedRightsCommand, p: WiringPolicy) {
  const c = timed.command; need(c.policy, 'AUDIT_RIGHTS_POLICY'); const policy = c.policy; const event = c.event; const amount = price(event.subscriptionPriceCny);
  need(event.status === 'IMPLEMENTED' && event.ratio !== null && event.recordDate && event.exDate && event.paymentStart && event.paymentEnd && event.allotmentDate && event.listingDate, 'AUDIT_RIGHTS_EVENT_FIELDS');
  need(event.recordDate < event.exDate && event.recordDate <= event.paymentStart && event.paymentStart <= event.paymentEnd && event.paymentEnd <= event.allotmentDate && event.allotmentDate <= event.listingDate && policy.paymentDate >= event.paymentStart && policy.paymentDate <= event.paymentEnd, 'AUDIT_RIGHTS_CHRONOLOGY');
  need(!s.kernel.receipts.has(c.commandId), 'AUDIT_DUPLICATE_RIGHTS_COMMAND'); const before = s.kernel.base.cashFen;
  let e = s.kernel.entries.get(event.actionId);
  if (c.kind === 'RECORD') {
    need(!e && c.date === event.recordDate && timed.phase === 70, 'AUDIT_RECORD_PHASE_DATE');
    const recordView = projection(s, p, true); const held = recordView.holdings.get(event.symbol); const eligible = held ? whole(economicQtyOf(held)) : 0;
    const entitled = rationalMul(rational(eligible), rationalFromDecimal(event.ratio)); let integer = 0;
    if (rationalIsInteger(entitled)) integer = whole(entitled);
    else { const allocation = policy.fractionalAllocation; need(policy.fractionalPolicy === 'PROVEN_ALLOCATION' && allocation && allocation.disposition && allocation.evidence, 'AUDIT_FRACTIONAL_POLICY'); const remainder = parseRationalText(allocation.unallocatedExact); need(remainder.numerator >= 0n, 'AUDIT_NEGATIVE_RESIDUAL'); integer = allocation.integerEntitlement; eq(rationalAdd(rational(integer), remainder), entitled, 'AUDIT_ENTITLEMENT_ALLOCATION'); }
    need(policy.requestedQty >= 0 && policy.requestedQty <= integer, 'AUDIT_ENTITLEMENT_CAP');
    e = { event: structuredClone(event), eventSha256: canonicalSha256(event), policy: structuredClone(policy), policySha256: canonicalSha256(policy), phase: 'ENTITLED', eligibleOldQty: eligible, entitlementExact: rationalToDecimalString(entitled), entitlementInteger: integer, reservedFen: 0, paidQty: 0, paidPrincipalFen: 0, paidFeeFen: 0, allottedQty: 0, soldQty: 0, refundedPrincipalFen: 0, refundedFeeFen: 0, realizedBasisFen: 0 }; s.kernel.entries.set(event.actionId, e);
  } else {
    need(e && e.eventSha256 === canonicalSha256(event) && e.policySha256 === canonicalSha256(policy), 'AUDIT_EVENT_OR_POLICY_DRIFT');
    switch (c.kind) {
      case 'RESERVE': need(e.phase === 'ENTITLED' && policy.intent === 'SUBSCRIBE' && policy.requestedQty > 0 && c.date <= policy.paymentDate, 'AUDIT_RESERVE_STATE'); e.reservedFen = policy.requestedQty * amount + policy.subscriptionFeeFen; e.phase = 'RESERVED'; break;
      case 'PAY': need(e.phase === 'RESERVED' && c.date === policy.paymentDate, 'AUDIT_PAY_STATE'); e.paidQty = policy.requestedQty; e.paidPrincipalFen = amount * e.paidQty; e.paidFeeFen = policy.subscriptionFeeFen; s.kernel.base.cashFen -= e.paidPrincipalFen + e.paidFeeFen; e.reservedFen = 0; e.phase = 'PAID'; break;
      case 'ALLOT': {
        need(e.phase === 'PAID' && c.date === event.allotmentDate && c.fact && Number.isSafeInteger(c.quantity) && c.quantity! > 0 && c.quantity! <= e.paidQty, 'AUDIT_ALLOT_STATE'); e.allottedQty = c.quantity!; e.phase = 'ALLOTTED';
        need(!s.transferredAllotments.has(event.actionId), 'AUDIT_DOUBLE_ALLOTMENT'); s.transferredAllotments.set(event.actionId, e.allottedQty);
        const id = canonicalSha256(['RIGHTS_POSITION', event.actionId, e.eventSha256, e.policySha256]); need(!s.rightsLots.has(id), 'AUDIT_DOUBLE_RIGHTS_LOT');
        s.rightsLots.set(id, { lotId: id, symbol: event.symbol, rootActionId: event.actionId, origin: 'RIGHTS', parentLotIds: [], quantity: rational(e.allottedQty), tradableQty: rational(0), pendingListingQty: rational(e.allottedQty), basisFen: rational(e.allottedQty * amount), issuedDate: c.date, listingDate: event.listingDate, sourceSha256: e.eventSha256 }); break;
      }
      case 'LIST': need(e.phase === 'ALLOTTED' && c.date >= event.listingDate, 'AUDIT_LIST_STATE'); e.phase = 'LISTED'; unlock(s, c.date); break;
      case 'REFUND': need(['PAID', 'ALLOTTED', 'LISTED', 'SOLD', 'CANCELLED'].includes(e.phase) && c.fact && Number.isSafeInteger(c.refundPrincipalFen) && Number.isSafeInteger(c.refundFeeFen) && c.refundPrincipalFen! >= 0 && c.refundFeeFen! >= 0 && c.refundPrincipalFen! + c.refundFeeFen! > 0, 'AUDIT_REFUND_FACT'); e.refundedPrincipalFen += c.refundPrincipalFen!; e.refundedFeeFen += c.refundFeeFen!; s.kernel.base.cashFen += c.refundPrincipalFen! + c.refundFeeFen!; if (e.refundedPrincipalFen === e.paidPrincipalFen && e.refundedFeeFen === e.paidFeeFen) e.phase = 'REFUNDED'; break;
      case 'CANCEL': need(['ENTITLED', 'RESERVED', 'PAID'].includes(e.phase) && c.fact, 'AUDIT_CANCEL_STATE'); e.reservedFen = 0; e.phase = 'CANCELLED'; break;
      case 'DECLINE': need(e.phase === 'ENTITLED' && policy.intent === 'DECLINE' && policy.requestedQty === 0, 'AUDIT_DECLINE_POLICY'); e.phase = 'DECLINED'; break;
      case 'EXPIRE': need(['ENTITLED', 'RESERVED'].includes(e.phase) && c.date > event.paymentEnd, 'AUDIT_EXPIRY_STATE'); e.reservedFen = 0; e.phase = 'EXPIRED'; break;
      default: throw new Error('AUDIT_UNSUPPORTED_DIRECT_RIGHTS_SALE');
    }
  }
  need(e.refundedPrincipalFen <= e.paidPrincipalFen - e.allottedQty * amount && e.refundedFeeFen <= e.paidFeeFen, 'AUDIT_REFUND_EXCEEDS_UNALLOTTED_ASSET');
  const payload = canonicalSha256(c); s.kernel.receipts.set(c.commandId, payload);
  s.kernel.journal.push({ sequence: s.kernel.journal.length + 1, command: structuredClone(c), payloadSha256: payload, cashBeforeFen: before, cashAfterFen: s.kernel.base.cashFen, rightsReservedAfterFen: rightsReserve(s), ordinaryReservedAfterFen: reservedFenShare(s.kernel.base) }); free(s);
}
function recordShares(s: WiredState, action: ShareLifecycleAction, p: WiringPolicy) {
  recordEntitlementShare(s.kernel.base, action);
  const lots = [...s.rightsLots.values()].filter(l => l.symbol === action.symbol && l.quantity.numerator > 0n);
  const roots = new Map<string, { rootActionId: string; quantity: Rational; lotIds: string[] }>(); let total = rational(0); let basis = rational(0);
  for (const lot of lots) {
    const q = p.pendingRightsRecordEligibility === 'EXCLUDE_UNLISTED' ? lot.tradableQty : lot.quantity;
    if (q.numerator === 0n) continue;
    const root = roots.get(lot.rootActionId) ?? { rootActionId: lot.rootActionId, quantity: rational(0), lotIds: [] }; root.quantity = rationalAdd(root.quantity, q); root.lotIds.push(lot.lotId); roots.set(lot.rootActionId, root);
    total = rationalAdd(total, q); basis = rationalAdd(basis, rationalMul(lot.basisFen, rationalDiv(q, lot.quantity)));
  }
  s.overlayEntitlements.set(action.actionId, { action: structuredClone(action), quantity: total, basisFen: basis, lotIds: lots.map(l => l.lotId), roots: [...roots.values()], issued: false });
}
function issueShares(s: WiredState, action: ShareLifecycleAction, input: SessionInput) {
  const existed = s.kernel.base.shareTaxes.has(action.actionId); const ordinary = confirmExIssuanceShare(s.kernel.base, action, input.dataset, input.date);
  const entitlement = s.overlayEntitlements.get(action.actionId); need(entitlement && !entitlement.issued, 'AUDIT_OVERLAY_ENTITLEMENT'); eq(entitlement.action, action, 'AUDIT_OVERLAY_ACTION_IDENTITY'); let added = rational(0);
  for (const root of entitlement.roots) {
    const current = [...s.rightsLots.values()].filter(l => l.rootActionId === root.rootActionId && l.symbol === action.symbol && l.quantity.numerator > 0n);
    let currentQty = rational(0); let currentBasis = rational(0); for (const l of current) { currentQty = rationalAdd(currentQty, l.quantity); currentBasis = rationalAdd(currentBasis, l.basisFen); }
    const bonus = rationalMul(root.quantity, rationalFromDecimal(action.bonusRatio)); const reserve = rationalMul(root.quantity, rationalFromDecimal(action.reserveRatio)); whole(bonus); whole(reserve); const issued = rationalAdd(bonus, reserve);
    if (!issued.numerator) continue; need(action.shareListingDate, 'AUDIT_OVERLAY_LISTING_DATE'); const totalQty = rationalAdd(currentQty, issued);
    for (const l of current) l.basisFen = rationalMul(l.basisFen, rationalDiv(currentQty, totalQty));
    for (const [origin, q] of [['RIGHTS_DESCENDANT_BONUS', bonus], ['RIGHTS_DESCENDANT_RESERVE', reserve]] as const) if (q.numerator > 0n) {
      const id = canonicalSha256([action.actionId, root.rootActionId, origin]); need(!s.rightsLots.has(id), 'AUDIT_DOUBLE_SHARE_ISSUANCE'); s.rightsLots.set(id, { lotId: id, symbol: action.symbol, rootActionId: root.rootActionId, origin, parentLotIds: [...root.lotIds], quantity: q, tradableQty: rational(0), pendingListingQty: q, basisFen: rationalMul(currentBasis, rationalDiv(q, totalQty)), issuedDate: action.exDate, listingDate: action.shareListingDate, sourceSha256: action.sourceSha256 });
    }
    added = rationalAdd(added, issued);
  }
  entitlement.issued = true;
  if (added.numerator > 0n) { need(!existed, 'AUDIT_COMBINED_TAX_DUPLICATE'); s.kernel.base.shareTaxes.delete(action.actionId); recogniseShareTaxShare(s.kernel.base, action, input.date, rationalAdd(ordinary.newQty, added), input.dataset); }
}
function parent(s: WiredState, input: SessionInput, claimed: ParentExecution): ParentExecution {
  const i = input.dataset.calendar.indexOf(input.date); const intent = s.pendingIntents.get(claimed.intent.orderId); need(intent && intent.executionSessionIndex === i && intent.decisionSessionIndex === i - 1, 'AUDIT_PRIOR_DECISION_INTENT'); eq(intent, claimed.intent, 'AUDIT_INTENT_FORGED');
  const actions = input.shareActions.filter(a => a.symbol === intent.symbol && a.exDate === input.date); need(actions.length <= 1, 'AUDIT_EX_ACTION_CONFLICT'); const action = actions[0];
  const requested = action ? convertOrderAtEx(intent, action).quantized : intent.requestedQty;
  const raw = input.dataset.rawOpenFen.get(intent.symbol)?.[i]; const previous = action ? action.exReferencePriceFen : input.dataset.rawCloseFen.get(intent.symbol)?.[i - 1]; const volume = input.dataset.rawVolume.get(intent.symbol)?.[i];
  need(raw && Number.isSafeInteger(raw) && raw > 0 && previous && Number.isSafeInteger(previous) && previous > 0 && volume !== null && volume !== undefined && Number.isFinite(volume) && volume >= 0, 'AUDIT_MARKET_INPUT');
  const rule = resolveApplicableLimit(intent.symbol, input.date, input.dataset.stStatus.get(intent.symbol)?.[i] ?? 'UNKNOWN', input.dataset.priceLimitRules, input.dataset.sessionOverrides); need(rule.ok, 'AUDIT_LIMIT_RULE');
  const limit = resolveLimitFor(intent.side, raw, previous, rule.bandBps); const before = s.kernel.base.cashFen;
  const r: ParentExecution = { intent, date: input.date, requestedQty: requested, filledQty: 0, expiredQty: requested, referenceFen: raw, status: 'REJECTED', reason: 'UNFILLED', feeFen: 0, cashDeltaFen: 0, releasedBasisFen: '0', legs: [] };
  const metadataBefore = (s.combinedSignalMetadata.has(intent.symbol) || [...s.rightsLots.values()].some(l => l.symbol === intent.symbol && l.quantity.numerator > 0n)) ? projection(s, input.policy!).holdings.get(intent.symbol) : undefined;
  if (requested <= 0) r.reason = 'MIN_LOT_NOT_SATISFIED'; else if (volume === 0) r.reason = 'SUSPENDED'; else if (limit.verdict !== 'not_at_limit') r.reason = limit.reason ?? 'PRICE_LIMIT_UNKNOWN';
  else if (intent.side === 'buy') {
    const available = free(s) + (s.kernel.base.reservations.get(intent.orderId)?.reservedFen ?? 0); let q = Math.min(requested, Math.floor(available / raw / 100) * 100); while (q > 0 && buyCashCostFen(raw, q) > available) q -= 100;
    if (q <= 0) r.reason = 'INSUFFICIENT_CASH'; else {
      const close = input.dataset.qfqClose.get(intent.symbol)?.[i]; need(close && close > 0 && q % 100 === 0, 'AUDIT_BUY_COST_INPUT'); const old = metadataBefore ?? null; const oldQty = whole(quantity(s, intent.symbol));
      commitBuyFillShare(s.kernel.base, { symbol: intent.symbol, quantity: q, referenceFen: raw, qfqClose: close, date: input.date, orderId: intent.orderId });
      if (old) s.combinedSignalMetadata.set(intent.symbol, { signalCost: (old.signalCost * oldQty + close * q) / (oldQty + q), signalPeak: Math.max(old.signalPeak, close), firstEntryDate: old.firstEntryDate, lastBuyDate: input.date, tier20Filled: old.tier20Filled, tier35Filled: old.tier35Filled });
      r.filledQty = q; r.feeFen = feeFen(raw, q); r.legs = [{ kind: 'ORDINARY', lotId: `lot|${intent.orderId}`, quantity: q, feeFen: r.feeFen, releasedBasisFen: '0' }];
    }
  } else {
    const all = whole(quantity(s, intent.symbol)); const tradable = whole(quantity(s, intent.symbol, 'tradable')); const pending = whole(quantity(s, intent.symbol, 'pending'));
    if (tradable < requested && !action) r.reason = 'T1_OR_LISTING_NOT_SETTLED'; else {
      let q = Math.min(requested, tradable); if (q % 100 !== 0 && q !== all) q = Math.floor(q / 100) * 100;
      if (q <= 0) r.reason = 'MIN_LOT_NOT_SATISFIED'; else if (q < requested && pending === 0) r.reason = 'T1_NOT_SETTLED'; else {
        let remaining = q; let released = rational(0); const legs: ExecutionLeg[] = [];
        const ordinary = () => { const h = s.kernel.base.holdings.get(intent.symbol); const n = Math.min(remaining, h ? whole(h.tradableQty) : 0); if (!n) return; const sold = commitSellFillShare(s.kernel.base, { symbol: intent.symbol, quantity: n, referenceFen: raw, date: input.date, reasonCode: intent.reasonCode, orderId: intent.orderId }); released = rationalAdd(released, sold.releasedBasisFen); remaining -= n; legs.push({ kind: 'ORDINARY', lotId: null, quantity: n, feeFen: 0, releasedBasisFen: rationalToDecimalString(sold.releasedBasisFen) }); };
        const rightsLots = () => { const lots = [...s.rightsLots.values()].filter(l => l.symbol === intent.symbol).sort((a, b) => a.issuedDate.localeCompare(b.issuedDate) || a.lotId.localeCompare(b.lotId)); for (const l of lots) { const n = Math.min(remaining, whole(l.tradableQty)); if (!n) continue; const basis = rationalMul(l.basisFen, rationalDiv(rational(n), l.quantity)); l.basisFen = rationalSub(l.basisFen, basis); l.quantity = rationalSub(l.quantity, rational(n)); l.tradableQty = rationalSub(l.tradableQty, rational(n)); remaining -= n; released = rationalAdd(released, basis); legs.push({ kind: 'RIGHTS', lotId: l.lotId, quantity: n, feeFen: 0, releasedBasisFen: rationalToDecimalString(basis) }); } };
        if (input.policy!.mixedSellAllocation === 'ORDINARY_FIRST') { ordinary(); rightsLots(); } else { need(input.policy!.mixedSellAllocation === 'RIGHTS_FIRST', 'AUDIT_SELL_POLICY'); rightsLots(); ordinary(); }
        need(remaining === 0, 'AUDIT_TRADABLE_CAPACITY'); const fee = feeFen(raw, q); let allocated = 0;
        legs.forEach((l, index) => { l.feeFen = index + 1 === legs.length ? fee - allocated : Number(BigInt(fee) * BigInt(l.quantity) / BigInt(q)); allocated += l.feeFen; });
        s.kernel.base.cashFen = before + raw * q - fee; r.filledQty = q; r.feeFen = fee; r.releasedBasisFen = rationalToDecimalString(released); r.legs = legs;
      }
    }
  }
  if (intent.side === 'buy') releaseReservationShare(s.kernel.base, intent.orderId);
  if (r.filledQty) {
    if (intent.side === 'sell') {
      if (quantity(s, intent.symbol).numerator === 0n) s.combinedSignalMetadata.delete(intent.symbol);
      else if (metadataBefore) s.combinedSignalMetadata.set(intent.symbol, { signalCost: metadataBefore.signalCost, signalPeak: metadataBefore.signalPeak, firstEntryDate: metadataBefore.firstEntryDate,
        lastBuyDate: metadataBefore.lastBuyDate, tier20Filled: metadataBefore.tier20Filled || intent.reasonCode === 'PROFIT_TIER_1', tier35Filled: metadataBefore.tier35Filled || intent.reasonCode === 'PROFIT_TIER_2' });
      const h = s.kernel.base.holdings.get(intent.symbol); if (h) { if (intent.reasonCode === 'PROFIT_TIER_1') h.tier20Filled = true; if (intent.reasonCode === 'PROFIT_TIER_2') h.tier35Filled = true; }
    }
    r.expiredQty = requested - r.filledQty; r.status = r.expiredQty ? 'PARTIAL_THEN_EXPIRED' : 'FILLED'; r.reason = 'TRADEABLE';
  }
  r.cashDeltaFen = s.kernel.base.cashFen - before; s.pendingIntents.delete(intent.orderId); free(s); return r;
}
function mark(s: WiredState, input: SessionInput) {
  let ordinary = 0; let rightsValue = 0; let paid = 0;
  for (const symbol of symbols(s)) { const all = whole(quantity(s, symbol)); if (!all) continue; const close = input.dataset.rawCloseFen.get(symbol)?.[input.dataset.calendar.indexOf(input.date)]; need(close && Number.isSafeInteger(close), 'AUDIT_RAW_MARK'); need(input.prices.get(symbol)?.closeFen === close, 'AUDIT_MARK_SOURCE_MISMATCH'); const h = s.kernel.base.holdings.get(symbol); const q = h ? whole(economicQtyOf(h)) : 0; ordinary += close * q; rightsValue += close * (all - q); }
  for (const e of s.kernel.entries.values()) { const asset = e.paidPrincipalFen - e.refundedPrincipalFen - e.allottedQty * price(e.event.subscriptionPriceCny); need(asset >= 0, 'AUDIT_NEGATIVE_SUBSCRIPTION_ASSET'); paid += asset; }
  const dividend = dividendAssetFenShare(s.kernel.base); const tax = shareTaxLiabilityFen(s.kernel.base);
  return { cashFen: s.kernel.base.cashFen, ordinaryReservedFen: reservedFenShare(s.kernel.base), rightsReservedFen: rightsReserve(s), freeCashFen: free(s), ordinaryMarketValueFen: ordinary, rightsMarketValueFen: rightsValue, paidSubscriptionAssetFen: paid, dividendAssetFen: dividend, shareTaxLiabilityFen: tax, equityFen: s.kernel.base.cashFen + ordinary + rightsValue + paid + dividend - tax };
}

/** Bindings are frozen independently of the output under review, not extracted from it. */
export function auditWired(initial: WiredState, inputs: readonly SessionInput[], actual: WiredState, bindings: AuditBindings): WiredAudit {
  const result: WiredAudit = { ok: false, findings: [], sessionsReconstructed: 0, journalRowsReconstructed: 0, expectedCashFen: null, economicPerformanceClaimed: false };
  try {
    need(bindings && /^[a-f0-9]{64}$/.test(bindings.initialStateSha256) && hash(initial) === bindings.initialStateSha256
      && hash(inputs) === bindings.sessionInputsSha256 && hash(initial.binding) === bindings.replayBindingSha256, 'AUDIT_EXTERNAL_BASELINE_OR_FACTS_BINDING');
    eq(actual.binding, initial.binding, 'AUDIT_REPLAY_BINDING'); need(initial.binding.executionCapability === 'SYNTHETIC_ENGINEERING_ONLY', 'AUDIT_HISTORICAL_EXECUTION_BOUNDARY'); const reference = structuredClone(initial); let cursor = initial.journal.length;
    eq(actual.journal.slice(0, cursor), initial.journal, 'AUDIT_INITIAL_JOURNAL_PREFIX');
    for (const input of inputs) {
      const { inputSha256: _ignored, ...payload } = input; need(hash(payload) === input.inputSha256, 'AUDIT_INPUT_SIGNATURE');
      auditPolicy(input.policy);
      need(hash(input.policy) === reference.binding.policySha256 && input.dataset.kind !== 'REAL_PROJECTION' && input.evidenceClass === 'SYNTHETIC_ENGINEERING_ONLY', 'AUDIT_POLICY_OR_EXECUTION_BOUNDARY');
      eq(canonicalSha256(shareDatasetCanonicalObject(input.dataset)), reference.binding.inputSha256, 'AUDIT_DATASET_BINDING');
      const index = input.dataset.calendar.indexOf(input.date); need(index > 0 && input.dataset.calendar[index - 1] === input.previousSessionDate && (input.dataset.calendar[index + 1] ?? null) === input.nextSessionDate && (reference.lastSessionDate === null || reference.lastSessionDate === input.previousSessionDate), 'AUDIT_SESSION_CHAIN');
      const rows = actual.journal.slice(cursor).filter(r => r.sessionDate === input.date); need(rows.length > 0, 'AUDIT_MISSING_SESSION'); const start = reference.journal.length;
      const expectedParents = [...reference.pendingIntents.values()].filter(i => i.executionSessionIndex === index).sort((a, b) => (a.side === 'buy' ? 2 : a.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0) - (b.side === 'buy' ? 2 : b.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0) || a.symbol.localeCompare(b.symbol) || a.orderId.localeCompare(b.orderId));
      const seenRights = new Set<string>(); const phaseCounts = new Map<number, number>(); let parentIndex = 0; let previousPhase = -1; let recordDone = false; const timedSeen: TimedRightsCommand[] = [];
      for (const row of rows) {
        need(row.sequence === reference.journal.length + 1 && row.phase >= previousPhase && row.sessionDate === input.date, 'AUDIT_JOURNAL_SEQUENCE_OR_PHASE'); previousPhase = row.phase;
        let expectedSource: unknown = null; let expectedFee = 0; let expectedBasis = '0'; let changes: Record<string, string> = {}; let commandId = `${input.date}:${row.phase}:${row.kind}`; const cashBefore = reference.kernel.base.cashFen;
        if (row.phase === 70 && !recordDone) { for (const a of input.shareActions) if (a.recordDate === input.date) recordShares(reference, a, input.policy); const v = projection(reference, input.policy, true); cashDividendClosePhaseShare(v, input.dataset, input.date); reference.kernel.base.dividends = v.dividends; recordDone = true; }
        if (row.kind === 'RIGHTS_COMMAND') {
          const t = input.rightsCommands.find(t => t.command.commandId === row.commandId); need(t && !seenRights.has(row.commandId) && t.phase === row.phase && (t.command.kind === 'RECORD') === (t.phase === 70), 'AUDIT_RIGHTS_COMMAND_EXTERNAL_SET'); eq(row.source, t, 'AUDIT_RIGHTS_COMMAND_PAYLOAD');
          for (const prior of timedSeen.filter(p => p.phase === t.phase)) if (prior.command.event.actionId !== t.command.event.actionId && ['PAY', 'REFUND', 'RESERVE'].includes(prior.command.kind) && ['PAY', 'REFUND', 'RESERVE'].includes(t.command.kind)) need(prior.effectiveAt && t.effectiveAt ? prior.effectiveAt <= t.effectiveAt : prior.timingEvidence.classification === 'SYNTHETIC' && t.timingEvidence.classification === 'SYNTHETIC' && prior.syntheticOrder !== null && t.syntheticOrder !== null && prior.syntheticOrder < t.syntheticOrder, 'AUDIT_CASH_TIMING_ORDER');
          rights(reference, t, input.policy); eq(actual.kernel.journal.slice(0, reference.kernel.journal.length), reference.kernel.journal, 'AUDIT_KERNEL_JOURNAL_GLOBAL_RESERVATIONS'); seenRights.add(row.commandId); timedSeen.push(t); expectedSource = t; expectedFee = t.command.kind === 'PAY' ? t.command.policy!.subscriptionFeeFen : 0; commandId = t.command.commandId;
        } else if (row.kind === 'PARENT_EXECUTION') {
          need(row.phase === 40 && expectedParents[parentIndex]?.orderId === row.commandId, 'AUDIT_PARENT_ORDER_EXACT_SET'); parentIndex++;
          const p = parent(reference, input, row.source as ParentExecution); expectedSource = p; expectedFee = p.feeFen; expectedBasis = p.releasedBasisFen; changes = { [p.intent.symbol]: String((p.intent.side === 'buy' ? 1 : -1) * p.filledQty) }; commandId = p.intent.orderId;
        } else {
          phaseCounts.set(row.phase, (phaseCounts.get(row.phase) ?? 0) + 1);
          switch (row.kind) {
            case 'OPEN_MIGRATIONS': need(row.phase === 0, 'AUDIT_OPEN_PHASE'); settleT1Share(reference.kernel.base, input.date); expectedSource = cashDividendOpenPhaseShare(reference.kernel.base, input.date); break;
            case 'SHARE_EX_AND_LIST': need(row.phase === 20, 'AUDIT_SHARE_PHASE'); for (const a of input.shareActions) if (a.exDate === input.date && hasShareComponent(a)) issueShares(reference, a, input); applyListingUnlocks(reference.kernel.base, listingUnlocksForSession(reference.kernel.base, input.dataset, input.date)); unlock(reference, input.date); expectedSource = input.shareActions.filter(a => a.exDate === input.date); break;
            case 'SHARE_TAX': need(row.phase === 30, 'AUDIT_TAX_PHASE'); expectedSource = payShareTaxesShare(reference.kernel.base, input.dataset, input.date, free(reference)); break;
            case 'CLOSE_MARK': { need(row.phase === 60, 'AUDIT_MARK_PHASE'); const marked = mark(reference, input); expectedSource = marked; advanceSignalPeaksShare(reference.kernel.base, input.dataset.qfqClose, index); for (const [symbol, metadata] of reference.combinedSignalMetadata) { if (quantity(reference, symbol).numerator === 0n) { reference.combinedSignalMetadata.delete(symbol); continue; } const close = input.dataset.qfqClose.get(symbol)?.[index]; if (close !== null && close !== undefined && close > metadata.signalPeak) metadata.signalPeak = close; } reference.kernel.base.reportingPeakFen = Math.max(reference.kernel.base.reportingPeakFen, marked.equityFen); break; }
            case 'RECORD_CLOSE': need(row.phase === 70, 'AUDIT_RECORD_PHASE'); expectedSource = input.shareActions.filter(a => a.recordDate === input.date); break;
            case 'CLOSE_DECISION': {
              need(row.phase === 80 && input.dataset.decisionIndices.includes(index) && input.nextSessionDate !== null, 'AUDIT_DECISION_SCHEDULE'); const view = projection(reference, input.policy); const equity = mark(reference, input).equityFen; const decision = computeShareDecision({ dataset: input.dataset, config: reference.binding.strategy === 'C4' ? ARC1_C4_CONFIG : ARC1_R15_CONFIG, state: view, decisionSessionIndex: index, executionSessionIndex: index + 1, windowIndex: input.windowIndex, equityFen: equity });
              for (const k of ['recoveryCounter', 'localPeakFen', 'cooldownUntilIndex'] as const) reference.kernel.base[k] = view[k]; reference.decisions.push(decision);
              for (const i of decision.intents) { need(!reference.pendingIntents.has(i.orderId), 'AUDIT_DUPLICATE_PENDING_INTENT'); reference.pendingIntents.set(i.orderId, i); if (i.side === 'buy') { const close = input.dataset.rawCloseFen.get(i.symbol)?.[index]; need(close && Number.isSafeInteger(close), 'AUDIT_RESERVATION_REFERENCE'); createReservationShare(reference.kernel.base, i.orderId, i.symbol, i.requestedQty, Math.min(buyCashCostFen(close, i.requestedQty), free(reference)), input.windowIndex); } }
              expectedSource = decision; break;
            }
            case 'NO_DECISION_SCHEDULED': need(row.phase === 80 && (!input.dataset.decisionIndices.includes(index) || input.nextSessionDate === null), 'AUDIT_UNEXPECTED_NO_DECISION'); expectedSource = null; break;
            default: throw new Error('AUDIT_UNKNOWN_JOURNAL_KIND');
          }
        }
        eq(row.source, expectedSource, `AUDIT_SOURCE_OR_ECONOMIC_EFFECT:${row.kind}`); eq(row.quantityChanges, changes, 'AUDIT_QUANTITY_DELTA'); need(row.commandId === commandId && row.cashBeforeFen === cashBefore && row.cashAfterFen === reference.kernel.base.cashFen && row.feeFen === expectedFee && row.releasedBasisFen === expectedBasis, 'AUDIT_MONEY_FEE_BASIS_OR_IDENTITY'); free(reference); reference.journal.push(structuredClone(row)); result.journalRowsReconstructed++;
      }
      need([0, 20, 30, 60, 70, 80].every(p => phaseCounts.get(p) === 1) && parentIndex === expectedParents.length && seenRights.size === input.rightsCommands.length, 'AUDIT_PHASE_OR_COMMAND_COVERAGE');
      reference.lastSessionDate = input.date; reference.kernel.base.sessionIndex = input.windowIndex;
      const receipt = { inputSha256: input.inputSha256, outputStateSha256: hash({ ...reference, sessionReceipts: new Map() }), journalStart: start, journalEnd: reference.journal.length }; reference.sessionReceipts.set(input.date, receipt);
      eq(actual.sessionReceipts.get(input.date), receipt, `AUDIT_SESSION_RECEIPT:${input.date}`); cursor += rows.length; result.sessionsReconstructed++;
    }
    need(cursor === actual.journal.length, 'AUDIT_UNEXPLAINED_JOURNAL_SUFFIX'); eq(actual, reference, 'AUDIT_FINAL_COMPLETE_STATE'); result.expectedCashFen = reference.kernel.base.cashFen; result.ok = true;
  } catch (error) { result.findings.push(error instanceof Error ? error.message : String(error)); }
  return result;
}
