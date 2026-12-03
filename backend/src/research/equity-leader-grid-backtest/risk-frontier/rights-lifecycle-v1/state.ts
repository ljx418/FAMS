/** Atomic adapter on the real accepted V2 cash/reservation state. No strategy policy defaults. */
import {
  canonicalJson, canonicalSha256, cloneShareArmState, normalizeSellQty,
  rationalFromDecimal, rationalMul, rationalAdd, rationalCompare, rationalIsInteger, rationalToDecimalString,
} from '../daily-control-v2/contracts.js';
import {
  createReservationShare, releaseReservationShare, freeCashFenShare, economicQtyOf,
  snapshotShareArmState, restoreShareArmState, parseRationalText, markToMarketShare,
  dividendAssetFenShare, shareTaxLiabilityFen, feeFen,
} from '../daily-control-v2/state.js';
import type {
  AdapterCommand, CombinedMark, Evidence, RightsAdapterState, RightsCommand,
  RightsEntry, RightsEvent, RightsPolicy, ShareArmState, TransitionResult, VerifiedRawPrice,
} from './contracts.js';
import { RIGHTS_VERSION } from './contracts.js';

class Refused extends Error {
  constructor(readonly status: 'POLICY_REQUIRED' | 'BLOCKED_REQUIRED_FACT', reason: string) { super(reason); }
}
function need(value: unknown, reason: string): asserts value {
  if (!value) throw new Refused('BLOCKED_REQUIRED_FACT', reason);
}
function integer(value: unknown, positive = false): asserts value is number {
  need(typeof value === 'number' && Number.isSafeInteger(value) && value >= (positive ? 1 : 0), 'EXACT_NONNEGATIVE_INTEGER_REQUIRED');
}
function iso(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function evidence(value: Evidence | undefined): void {
  need(value && ['SOURCE_FACT', 'SYNTHETIC', 'MODEL_ASSUMPTION'].includes(value.classification)
    && /^[a-f0-9]{64}$/.test(value.sha256) && value.locator.length > 0 && value.quote.length > 0, 'EXPLICIT_EVENT_EVIDENCE_REQUIRED');
}
function validateEvent(event: RightsEvent): void {
  need(event.actionId.length > 0 && /^[0-9]{6}$/.test(event.symbol), 'EVENT_IDENTITY_REQUIRED');
  need(event.status === 'IMPLEMENTED', 'IMPLEMENTED_RIGHTS_REQUIRED');
  for (const key of ['recordDate', 'exDate', 'paymentStart', 'paymentEnd', 'allotmentDate', 'listingDate'] as const) need(iso(event[key]), `MISSING_EVENT_DATE:${key}`);
  need(event.recordDate! < event.exDate! && event.recordDate! <= event.paymentStart!
    && event.paymentStart! <= event.paymentEnd! && event.paymentEnd! <= event.allotmentDate!
    && event.allotmentDate! <= event.listingDate! && event.exDate! <= event.listingDate!, 'EVENT_DATE_ORDER');
  need(event.evidence.length > 0, 'EVENT_SOURCE_REQUIRED'); event.evidence.forEach(evidence);
  need(event.ratio !== null && event.subscriptionPriceCny !== null, 'MISSING_RIGHTS_RATIO_OR_PRICE');
  need(rationalFromDecimal(event.ratio).numerator > 0n && rationalFromDecimal(event.subscriptionPriceCny).numerator > 0n, 'POSITIVE_RATIO_AND_PRICE_REQUIRED');
}
function validatePolicy(policy: RightsPolicy | null): asserts policy is RightsPolicy {
  const keys = ['policyId', 'classification', 'intent', 'requestedQty', 'paymentDate', 'insufficientFunds', 'subscriptionFeeFen', 'fractionalPolicy', 'valuation'] as const;
  if (!policy || keys.some((key) => policy[key] === undefined || policy[key] === null)) throw new Refused('POLICY_REQUIRED', 'EXPLICIT_RIGHTS_POLICY_REQUIRED');
  need(policy.policyId.length > 0 && ['SOURCE_FACT', 'MODEL_ASSUMPTION', 'SYNTHETIC'].includes(policy.classification), 'POLICY_IDENTITY');
  need(['SUBSCRIBE', 'DECLINE'].includes(policy.intent) && ['BLOCK', 'EXPLICIT_QTY_ONLY'].includes(policy.insufficientFunds), 'POLICY_BRANCH_REQUIRED');
  integer(policy.requestedQty); integer(policy.subscriptionFeeFen);
  need(iso(policy.paymentDate) && policy.valuation === 'PAID_COST_UNTIL_ALLOTMENT_RAW_PRICE_AFTER', 'EXPLICIT_DATE_AND_VALUATION_POLICY_REQUIRED');
  need(['BLOCK_UNLESS_INTEGER', 'PROVEN_ALLOCATION'].includes(policy.fractionalPolicy), 'FRACTIONAL_POLICY_REQUIRED');
}
function priceFen(event: RightsEvent): number {
  need(event.subscriptionPriceCny !== null, 'MISSING_SUBSCRIPTION_PRICE');
  const price = rationalMul(rationalFromDecimal(event.subscriptionPriceCny), rationalFromDecimal('100'));
  need(rationalIsInteger(price), 'SUBSCRIPTION_PRICE_NOT_INTEGER_FEN');
  const number = Number(price.numerator); integer(number, true); return number;
}
export function createRightsAdapter(base: ShareArmState): RightsAdapterState {
  integer(base.cashFen);
  return { base, initialBase: structuredClone(snapshotShareArmState(base)), entries: new Map(), receipts: new Map(), journal: [], requiresCombinedAccess: true, legacyControllerWired: false };
}
export function snapshotRights(state: RightsAdapterState) {
  return {
    version: RIGHTS_VERSION, base: snapshotShareArmState(state.base), initialBase: structuredClone(state.initialBase),
    entries: [...state.entries].sort(([a], [b]) => a.localeCompare(b)).map(([id, e]) => [id, structuredClone(e)] as [string, RightsEntry]),
    receipts: [...state.receipts].sort(([a], [b]) => a.localeCompare(b)), journal: structuredClone(state.journal),
    requiresCombinedAccess: true as const, legacyControllerWired: false as const,
  };
}
export function rightsStateHash(state: RightsAdapterState): string { return canonicalSha256(snapshotRights(state)); }
export function restoreRights(snapshot: ReturnType<typeof snapshotRights>, expectedSha256: string): RightsAdapterState {
  need(snapshot.version === RIGHTS_VERSION && canonicalSha256(snapshot) === expectedSha256, 'RESTORE_SOURCE_IDENTITY');
  const state: RightsAdapterState = {
    base: restoreShareArmState(snapshot.base), initialBase: structuredClone(snapshot.initialBase),
    entries: new Map(structuredClone(snapshot.entries)), receipts: new Map(snapshot.receipts),
    journal: structuredClone(snapshot.journal), requiresCombinedAccess: true, legacyControllerWired: false,
  };
  assertFunding(state); return state;
}
function clone(state: RightsAdapterState): RightsAdapterState {
  return { ...state, base: cloneShareArmState(state.base), initialBase: structuredClone(state.initialBase),
    entries: new Map([...state.entries].map(([id, entry]) => [id, structuredClone(entry)])), receipts: new Map(state.receipts), journal: structuredClone(state.journal) };
}
export function rightsReservedFen(state: RightsAdapterState): number {
  const sum = [...state.entries.values()].reduce((total, e) => total + e.reservedFen, 0); integer(sum); return sum;
}
export function combinedFreeCashFen(state: RightsAdapterState): number { return freeCashFenShare(state.base) - rightsReservedFen(state); }
function assertFunding(state: RightsAdapterState): void {
  integer(state.base.cashFen); need(Number.isSafeInteger(combinedFreeCashFen(state)) && combinedFreeCashFen(state) >= 0, 'CASH_RESERVATION_COMPETITION');
  for (const e of state.entries.values()) {
    for (const n of [e.reservedFen, e.paidQty, e.allottedQty, e.soldQty, e.paidPrincipalFen, e.paidFeeFen, e.refundedPrincipalFen, e.refundedFeeFen, e.realizedBasisFen]) integer(n);
    need(e.soldQty <= e.allottedQty && e.allottedQty <= e.paidQty, 'SHARE_CONSERVATION');
    need(e.refundedPrincipalFen <= e.paidPrincipalFen - e.allottedQty * priceFen(e.event)
      && e.refundedFeeFen <= e.paidFeeFen, 'SUBSCRIPTION_ASSET_CONSERVATION');
  }
}
export function combinedEconomicQty(state: RightsAdapterState, symbol: string): number {
  const holding = state.base.holdings.get(symbol); const base = holding ? economicQtyOf(holding) : rationalFromDecimal('0');
  need(rationalIsInteger(base), 'BASE_ALLOCATION_NOT_INTEGER');
  const value = Number(base.numerator) + [...state.entries.values()].filter((e) => e.event.symbol === symbol).reduce((sum, e) => sum + e.allottedQty - e.soldQty, 0);
  integer(value); return value;
}
export function combinedTradableQty(state: RightsAdapterState, symbol: string): number {
  const base = state.base.holdings.get(symbol)?.tradableQty ?? rationalFromDecimal('0'); need(rationalIsInteger(base), 'BASE_TRADABLE_NOT_INTEGER');
  const value = Number(base.numerator) + [...state.entries.values()].filter((e) => e.event.symbol === symbol && e.phase === 'LISTED').reduce((sum, e) => sum + e.allottedQty - e.soldQty, 0);
  integer(value); return value;
}
export function markCombined(state: RightsAdapterState, prices: ReadonlyMap<string, VerifiedRawPrice>): CombinedMark {
  assertFunding(state); const symbols = new Set([...state.base.holdings.keys(), ...[...state.entries.values()].filter((e) => e.allottedQty > e.soldQty).map((e) => e.event.symbol)]);
  const raw = new Map<string, number[]>();
  for (const symbol of symbols) { const price = prices.get(symbol); need(price, `RAW_REFERENCE_REQUIRED:${symbol}`); integer(price.closeFen, true); evidence(price.evidence); raw.set(symbol, [price.closeFen]); }
  const baseMark = markToMarketShare(state.base, raw, 0, new Map());
  let rightsValue = 0; let paidAsset = 0;
  for (const e of state.entries.values()) {
    const quantity = e.allottedQty - e.soldQty;
    if (quantity > 0) rightsValue += quantity * prices.get(e.event.symbol)!.closeFen;
    paidAsset += e.paidPrincipalFen - e.refundedPrincipalFen - e.allottedQty * priceFen(e.event);
  }
  const dividend = dividendAssetFenShare(state.base); const tax = shareTaxLiabilityFen(state.base);
  const equity = state.base.cashFen + baseMark.marketValueFen + rightsValue + paidAsset + dividend - tax;
  for (const n of [rightsValue, paidAsset, equity]) integer(n);
  return { cashFen: state.base.cashFen, baseMarketValueFen: baseMark.marketValueFen, rightsMarketValueFen: rightsValue,
    paidSubscriptionAssetFen: paidAsset, dividendAssetFen: dividend, shareTaxLiabilityFen: tax, combinedEquityFen: equity, legacyControllerWired: false };
}

function transition(state: RightsAdapterState, command: RightsCommand): void {
  validatePolicy(command.policy); validateEvent(command.event);
  const event = command.event; const policy = command.policy;
  need(policy.paymentDate >= event.paymentStart! && policy.paymentDate <= event.paymentEnd!, 'PAYMENT_POLICY_OUTSIDE_WINDOW');
  need(command.date >= event.recordDate!, 'BEFORE_RECORD_DATE');
  let e = state.entries.get(event.actionId);
  if (command.kind === 'RECORD') {
    need(!e && command.date === event.recordDate, 'RECORD_DATE_OR_DUPLICATE_EVENT');
    const eligible = combinedEconomicQty(state, event.symbol); const entitled = rationalMul(rationalFromDecimal(String(eligible)), rationalFromDecimal(event.ratio!));
    let allocated: number;
    if (rationalIsInteger(entitled)) { allocated = Number(entitled.numerator); integer(allocated); }
    else {
      need(policy.fractionalPolicy === 'PROVEN_ALLOCATION' && policy.fractionalAllocation, 'FRACTIONAL_ALLOCATION_UNPROVEN');
      const fact = policy.fractionalAllocation; integer(fact.integerEntitlement); evidence(fact.evidence); need(fact.disposition.length > 0, 'FRACTIONAL_DISPOSITION_REQUIRED');
      const remainder = parseRationalText(fact.unallocatedExact);
      need(rationalCompare(entitled, rationalAdd(rationalFromDecimal(String(fact.integerEntitlement)), remainder)) === 0, 'FRACTIONAL_ALLOCATION_CONSERVATION');
      need(remainder.numerator >= 0n, 'NEGATIVE_FRACTIONAL_DISPOSITION'); allocated = fact.integerEntitlement;
    }
    need(policy.requestedQty <= allocated, 'REQUEST_EXCEEDS_ENTITLEMENT');
    state.entries.set(event.actionId, { event: structuredClone(event), eventSha256: canonicalSha256(event), policy: structuredClone(policy), policySha256: canonicalSha256(policy),
      phase: 'ENTITLED', eligibleOldQty: eligible, entitlementExact: rationalToDecimalString(entitled), entitlementInteger: allocated,
      reservedFen: 0, paidQty: 0, paidPrincipalFen: 0, paidFeeFen: 0, allottedQty: 0, soldQty: 0, refundedPrincipalFen: 0, refundedFeeFen: 0, realizedBasisFen: 0 }); return;
  }
  need(e && e.eventSha256 === canonicalSha256(event) && e.policySha256 === canonicalSha256(policy), 'EVENT_OR_POLICY_CONFLICT');
  if (command.kind === 'RESERVE') {
    need(policy.intent === 'SUBSCRIBE' && e.phase === 'ENTITLED' && command.date <= policy.paymentDate, 'RESERVATION_STATE'); integer(policy.requestedQty, true);
    const amount = policy.requestedQty * priceFen(event) + policy.subscriptionFeeFen; integer(amount, true); need(combinedFreeCashFen(state) >= amount, 'INSUFFICIENT_FREE_CASH');
    e.reservedFen = amount; e.phase = 'RESERVED';
  } else if (command.kind === 'PAY') {
    need(e.phase === 'RESERVED' && command.date === policy.paymentDate, 'PAYMENT_DATE_OR_STATE');
    need(e.reservedFen === policy.requestedQty * priceFen(event) + policy.subscriptionFeeFen, 'RESERVATION_AMOUNT_CHANGED');
    state.base.cashFen -= e.reservedFen; e.reservedFen = 0; e.paidQty = policy.requestedQty;
    e.paidPrincipalFen = e.paidQty * priceFen(event); e.paidFeeFen = policy.subscriptionFeeFen; e.phase = 'PAID';
  } else if (command.kind === 'ALLOT') {
    need(e.phase === 'PAID' && command.date === event.allotmentDate, 'ALLOTMENT_DATE_OR_STATE'); integer(command.quantity, true); evidence(command.fact);
    need(command.quantity <= e.paidQty, 'ALLOCATION_EXCEEDS_PAID_QUANTITY'); e.allottedQty = command.quantity; e.phase = 'ALLOTTED';
  } else if (command.kind === 'LIST') {
    need(e.phase === 'ALLOTTED' && command.date >= event.listingDate!, 'LISTING_DATE_OR_STATE'); e.phase = 'LISTED';
  } else if (command.kind === 'SELL') {
    need(e.phase === 'LISTED' && command.date >= event.listingDate!, 'UNLISTED_RIGHTS_NOT_SELLABLE'); integer(command.quantity, true); integer(command.rawPriceFen, true); evidence(command.fact);
    const available = e.allottedQty - e.soldQty; need(normalizeSellQty(command.quantity, available) === command.quantity, 'LEGACY_SELL_LOT_RULE');
    const gross = command.quantity * command.rawPriceFen; integer(gross, true); const fees = feeFen(command.rawPriceFen, command.quantity);
    state.base.cashFen += gross - fees; e.soldQty += command.quantity; e.realizedBasisFen += command.quantity * priceFen(event); if (e.soldQty === e.allottedQty) e.phase = 'SOLD';
  } else if (command.kind === 'CANCEL') {
    need(['ENTITLED', 'RESERVED', 'PAID'].includes(e.phase), 'CANCELLATION_STATE'); evidence(command.fact); e.reservedFen = 0; e.phase = 'CANCELLED';
  } else if (command.kind === 'REFUND') {
    need(['PAID', 'ALLOTTED', 'LISTED', 'SOLD', 'CANCELLED'].includes(e.phase), 'REFUND_STATE'); evidence(command.fact); integer(command.refundPrincipalFen); integer(command.refundFeeFen);
    need(command.refundPrincipalFen + command.refundFeeFen > 0, 'NONZERO_REFUND_REQUIRED');
    e.refundedPrincipalFen += command.refundPrincipalFen; e.refundedFeeFen += command.refundFeeFen; state.base.cashFen += command.refundPrincipalFen + command.refundFeeFen;
    if (e.refundedPrincipalFen === e.paidPrincipalFen && e.refundedFeeFen === e.paidFeeFen) e.phase = 'REFUNDED';
  } else if (command.kind === 'DECLINE') {
    need(policy.intent === 'DECLINE' && policy.requestedQty === 0 && e.phase === 'ENTITLED', 'DECLINE_POLICY_OR_STATE'); e.phase = 'DECLINED';
  } else if (command.kind === 'EXPIRE') {
    need(['ENTITLED', 'RESERVED'].includes(e.phase) && command.date > event.paymentEnd!, 'EXPIRY_DATE_OR_STATE'); e.reservedFen = 0; e.phase = 'EXPIRED';
  }
}

/** Synchronous, clone/check/commit. Direct legacy mutations while overlay is active are not supported. */
export function applyRightsCommand(state: RightsAdapterState, command: AdapterCommand): TransitionResult {
  const before = rightsStateHash(state);
  try {
    need(command.commandId.length > 0 && iso(command.date), 'COMMAND_ID_OR_DATE');
    const payload = canonicalSha256(command); const recorded = state.receipts.get(command.commandId);
    if (recorded !== undefined) { need(recorded === payload, 'COMMAND_PAYLOAD_CONFLICT'); return { status: 'ALREADY_RECORDED', reason: null, stateSha256: before }; }
    need(state.journal.length === 0 || command.date >= state.journal[state.journal.length - 1].command.date, 'NON_MONOTONIC_COMMAND_DATE');
    const draft = clone(state); assertFunding(draft); const cashBefore = draft.base.cashFen;
    if (command.kind === 'ORDINARY_RESERVE') {
      integer(command.quantity, true); integer(command.amountFen, true); need(!draft.base.reservations.has(command.orderId), 'ORDINARY_ORDER_CONFLICT');
      need(combinedFreeCashFen(draft) >= command.amountFen, 'ORDINARY_RESERVATION_USES_RIGHTS_CASH');
      createReservationShare(draft.base, command.orderId, command.symbol, command.quantity, command.amountFen, draft.base.sessionIndex);
    } else if (command.kind === 'ORDINARY_RELEASE') {
      need(draft.base.reservations.has(command.orderId), 'ORDINARY_RESERVATION_MISSING'); releaseReservationShare(draft.base, command.orderId);
    } else {
      need('event' in command && ['RECORD', 'RESERVE', 'PAY', 'ALLOT', 'LIST', 'SELL', 'DECLINE', 'EXPIRE', 'CANCEL', 'REFUND'].includes(command.kind), 'UNKNOWN_COMMAND_KIND');
      transition(draft, command);
    }
    assertFunding(draft); draft.receipts.set(command.commandId, payload);
    draft.journal.push({ sequence: draft.journal.length + 1, command: structuredClone(command), payloadSha256: payload,
      cashBeforeFen: cashBefore, cashAfterFen: draft.base.cashFen, rightsReservedAfterFen: rightsReservedFen(draft), ordinaryReservedAfterFen: draft.base.cashFen - freeCashFenShare(draft.base) });
    // Keep the caller's actual base object: ordinary and rights cash are not two ledgers.
    Object.assign(state.base, draft.base); state.entries = draft.entries; state.receipts = draft.receipts; state.journal = draft.journal;
    return { status: 'APPLIED', reason: null, stateSha256: rightsStateHash(state) };
  } catch (error) {
    need(rightsStateHash(state) === before, 'FAILED_TRANSITION_MUTATED_STATE');
    return { status: error instanceof Refused ? error.status : 'BLOCKED_REQUIRED_FACT', reason: error instanceof Error ? error.message : String(error), stateSha256: before };
  }
}
