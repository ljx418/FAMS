import {
  canonicalSha256, cloneShareArmState, rational, rationalAdd, rationalCompare,
  rationalFromDecimal, rationalIsInteger, rationalMul, rationalSub,
} from '../daily-control-v2/contracts.js';
import {
  dividendAssetFenShare, economicQtyOf, freeCashFenShare, reservedFenShare,
  shareTaxLiabilityFen,
} from '../daily-control-v2/state.js';
import { rightsReservedFen } from '../rights-lifecycle-v1/state.js';
import type { VerifiedRawPrice } from '../rights-lifecycle-v1/contracts.js';
import type { CombinedPosition, SignalProjection, WiredMark, WiredState, WiringPolicy } from './contracts.js';

export function requireWired(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}
/** JSON/restored policies have no TypeScript runtime guarantees. Unknown never means EXCLUDE. */
export function validateWiringPolicy(policy: WiringPolicy | null): asserts policy is WiringPolicy {
  const evidence = (e: WiringPolicy['evidence'] | null | undefined) => !!e && ['SOURCE_FACT', 'SYNTHETIC', 'MODEL_ASSUMPTION'].includes(e.classification)
    && /^[a-f0-9]{64}$/.test(e.sha256) && typeof e.locator === 'string' && e.locator.length > 0 && typeof e.quote === 'string' && e.quote.length > 0;
  requireWired(policy && typeof policy.policyId === 'string' && policy.policyId.length > 0 && ['SOURCE_FACT', 'SYNTHETIC', 'MODEL_ASSUMPTION'].includes(policy.classification)
    && evidence(policy.evidence), 'POLICY_REQUIRED:EXPLICIT_WIRING_POLICY');
  requireWired(['ORDINARY_FIRST', 'RIGHTS_FIRST'].includes(policy.mixedSellAllocation) && policy.parentFeeAllocation === 'PRO_RATA_QUANTITY_LAST_LEG_REMAINDER'
    && policy.rightsLotDisposal === 'FIFO_ISSUED_DATE_LOT_ID' && policy.signalBuyCost === 'COMBINED_QUANTITY_WEIGHTED_QFQ'
    && ['EXCLUDE_UNLISTED', 'INCLUDE_WITH_EXPLICIT_EVIDENCE'].includes(policy.pendingRightsRecordEligibility)
    && Object.hasOwn(policy, 'pendingRightsRecordEvidence'), 'POLICY_REQUIRED:WIRING_ENUMS');
  if (policy.pendingRightsRecordEligibility === 'INCLUDE_WITH_EXPLICIT_EVIDENCE') requireWired(evidence(policy.pendingRightsRecordEvidence), 'POLICY_REQUIRED:PENDING_RECORD_ELIGIBILITY');
  requireWired(policy.signalMetadataBySymbol && typeof policy.signalMetadataBySymbol === 'object' && !Array.isArray(policy.signalMetadataBySymbol), 'POLICY_REQUIRED:SIGNAL_METADATA_MAP');
  for (const m of Object.values(policy.signalMetadataBySymbol)) requireWired(m && Number.isFinite(m.signalCost) && m.signalCost > 0 && Number.isFinite(m.signalPeak) && m.signalPeak > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(m.firstEntryDate) && (m.lastBuyDate === null || /^\d{4}-\d{2}-\d{2}$/.test(m.lastBuyDate))
    && typeof m.tier20Filled === 'boolean' && typeof m.tier35Filled === 'boolean', 'POLICY_REQUIRED:SIGNAL_METADATA_FIELDS');
}
export function exactInteger(value: ReturnType<typeof rational>, label: string): number {
  requireWired(rationalIsInteger(value), `FRACTIONAL_ALLOCATION_UNPROVEN:${label}`);
  const n = Number(value.numerator);
  requireWired(Number.isSafeInteger(n) && n >= 0, `NONNEGATIVE_SAFE_INTEGER_REQUIRED:${label}`);
  return n;
}
function safe(value: number, label: string): number {
  requireWired(Number.isSafeInteger(value) && value >= 0, `NONNEGATIVE_SAFE_FEN_REQUIRED:${label}`); return value;
}
export function combinedPosition(state: WiredState, symbol: string): CombinedPosition {
  const base = state.kernel.base.holdings.get(symbol); const zero = rational(0);
  const result: CombinedPosition = {
    symbol, economicQty: base ? economicQtyOf(base) : zero,
    tradableQty: base?.tradableQty ?? zero, buyT1Qty: base?.buyT1Qty ?? zero,
    pendingListingQty: base?.pendingListingQty ?? zero, basisFen: base?.basisFen ?? zero,
  };
  for (const lot of state.rightsLots.values()) {
    if (lot.symbol !== symbol) continue;
    requireWired(rationalCompare(lot.quantity, rationalAdd(lot.tradableQty, lot.pendingListingQty)) === 0, 'RIGHTS_POSITION_BUCKET_CONSERVATION');
    for (const [key, value] of Object.entries({ quantity: lot.quantity, tradable: lot.tradableQty, pending: lot.pendingListingQty, basis: lot.basisFen })) {
      requireWired(rationalCompare(value, zero) >= 0, `NEGATIVE_RIGHTS_LOT:${key}`);
    }
    result.economicQty = rationalAdd(result.economicQty, lot.quantity);
    result.tradableQty = rationalAdd(result.tradableQty, lot.tradableQty);
    result.pendingListingQty = rationalAdd(result.pendingListingQty, lot.pendingListingQty);
    result.basisFen = rationalAdd(result.basisFen, lot.basisFen);
  }
  // Kernel allotments are historical receipts. Every allotment must have been
  // transferred exactly once before a combined position can be consumed.
  for (const [id, entry] of state.kernel.entries) if (entry.event.symbol === symbol && entry.allottedQty > 0) {
    requireWired(state.transferredAllotments.get(id) === entry.allottedQty, 'UNTRANSFERRED_OR_DUPLICATE_ALLOTMENT');
  }
  requireWired(rationalCompare(result.economicQty, rationalAdd(rationalAdd(result.tradableQty, result.buyT1Qty), result.pendingListingQty)) === 0, 'COMBINED_BUCKET_CONSERVATION');
  return result;
}
export function positionSymbols(state: WiredState): string[] {
  return [...new Set([...state.kernel.base.holdings.keys(), ...[...state.rightsLots.values()].map(l => l.symbol), ...[...state.kernel.entries.values()].filter(e => e.allottedQty > 0).map(e => e.event.symbol)])].sort();
}
export function combinedFreeCash(state: WiredState): number {
  return safe(freeCashFenShare(state.kernel.base) - rightsReservedFen(state.kernel), 'free_cash_after_both_reservations');
}
export function markWired(state: WiredState, prices: ReadonlyMap<string, VerifiedRawPrice>): WiredMark {
  let ordinary = 0; let rights = 0; let paidAsset = 0;
  for (const symbol of positionSymbols(state)) {
    const position = combinedPosition(state, symbol); const qty = exactInteger(position.economicQty, symbol);
    if (qty === 0) continue;
    const price = prices.get(symbol);
    requireWired(price && Number.isSafeInteger(price.closeFen) && price.closeFen > 0
      && /^[a-f0-9]{64}$/.test(price.evidence.sha256) && price.evidence.locator.length > 0
      && price.evidence.quote.length > 0 && ['SYNTHETIC', 'SOURCE_FACT', 'MODEL_ASSUMPTION'].includes(price.evidence.classification), `RAW_REFERENCE_REQUIRED:${symbol}`);
    const base = state.kernel.base.holdings.get(symbol); const baseQty = base ? exactInteger(economicQtyOf(base), symbol) : 0;
    ordinary = safe(ordinary + baseQty * price.closeFen, 'ordinary_market_value');
    rights = safe(rights + (qty - baseQty) * price.closeFen, 'rights_market_value');
  }
  for (const entry of state.kernel.entries.values()) {
    requireWired(entry.event.subscriptionPriceCny !== null, 'RIGHTS_PRICE_REQUIRED');
    const price = exactInteger(rationalMul(rationalFromDecimal(entry.event.subscriptionPriceCny), rational(100)), 'subscription_price_fen');
    // Paid, unallotted principal remains an asset; fees never become an asset.
    const asset = entry.paidPrincipalFen - entry.refundedPrincipalFen - entry.allottedQty * price;
    paidAsset = safe(paidAsset + safe(asset, 'paid_unallotted_principal'), 'total_paid_asset');
  }
  const base = state.kernel.base; const dividend = dividendAssetFenShare(base); const tax = shareTaxLiabilityFen(base);
  const result: WiredMark = { cashFen: safe(base.cashFen, 'cash'), ordinaryReservedFen: reservedFenShare(base), rightsReservedFen: rightsReservedFen(state.kernel), freeCashFen: combinedFreeCash(state), ordinaryMarketValueFen: ordinary, rightsMarketValueFen: rights, paidSubscriptionAssetFen: paidAsset, dividendAssetFen: dividend, shareTaxLiabilityFen: tax, equityFen: safe(base.cashFen + ordinary + rights + paidAsset + dividend - tax, 'combined_equity') };
  return result;
}
/** Read-only scalar projection for the unchanged strategy. No invented V2 lot is persisted. */
export function signalProjection(state: WiredState, policy: WiringPolicy | null): SignalProjection {
  const projected = cloneShareArmState(state.kernel.base);
  for (const symbol of positionSymbols(state)) {
    const overlay = [...state.rightsLots.values()].some(l => l.symbol === symbol && rationalCompare(l.quantity, rational(0)) > 0);
    if (!overlay && !state.combinedSignalMetadata.has(symbol)) continue;
    if (combinedPosition(state, symbol).economicQty.numerator === 0n) continue;
    const metadata = state.combinedSignalMetadata.get(symbol) ?? policy?.signalMetadataBySymbol[symbol];
    requireWired(metadata && Number.isFinite(metadata.signalCost) && metadata.signalCost > 0 && Number.isFinite(metadata.signalPeak) && metadata.signalPeak > 0, `POLICY_REQUIRED:RIGHTS_SIGNAL_METADATA:${symbol}`);
    const position = combinedPosition(state, symbol); const previous = projected.holdings.get(symbol);
    projected.holdings.set(symbol, { ...metadata, symbol, tradableQty: position.tradableQty, buyT1Qty: position.buyT1Qty, pendingListingQty: position.pendingListingQty, basisFen: position.basisFen, lots: previous?.lots ?? [] });
  }
  return projected;
}
export function unlockRightsPositions(state: WiredState, date: string): void {
  for (const lot of state.rightsLots.values()) if (lot.listingDate <= date
    && state.kernel.entries.get(lot.rootActionId)?.phase === 'LISTED'
    && rationalCompare(lot.pendingListingQty, rational(0)) > 0) {
    lot.tradableQty = rationalAdd(lot.tradableQty, lot.pendingListingQty); lot.pendingListingQty = rational(0);
  }
}
/** Transfer preserves original kernel history and records a distinct position once. */
export function transferAllotment(state: WiredState, actionId: string, date: string): void {
  const entry = state.kernel.entries.get(actionId); requireWired(entry && entry.allottedQty > 0 && entry.event.listingDate && entry.event.allotmentDate === date, 'ALLOTMENT_FACT_REQUIRED');
  const previous = state.transferredAllotments.get(actionId);
  if (previous !== undefined) { requireWired(previous === entry.allottedQty, 'ALLOTMENT_PAYLOAD_CONFLICT'); return; }
  requireWired(entry.event.subscriptionPriceCny !== null, 'RIGHTS_PRICE_REQUIRED');
  const basis = rationalMul(rational(entry.allottedQty), rationalMul(rationalFromDecimal(entry.event.subscriptionPriceCny), rational(100)));
  const lotId = canonicalSha256(['RIGHTS_POSITION', actionId, entry.eventSha256, entry.policySha256]); requireWired(!state.rightsLots.has(lotId), 'RIGHTS_LOT_CONFLICT');
  state.rightsLots.set(lotId, { lotId, symbol: entry.event.symbol, rootActionId: actionId, origin: 'RIGHTS', parentLotIds: [], quantity: rational(entry.allottedQty), tradableQty: rational(0), pendingListingQty: rational(entry.allottedQty), basisFen: basis, issuedDate: date, listingDate: entry.event.listingDate, sourceSha256: entry.eventSha256 });
  state.transferredAllotments.set(actionId, entry.allottedQty);
}
