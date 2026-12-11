/** Independent journal reconstruction; never calls the adapter's transition functions. */
import {
  canonicalJson, canonicalSha256, rationalAdd, rationalFromDecimal, rationalMul,
  rationalIsInteger, rationalToDecimalString, normalizeSellQty,
} from '../daily-control-v2/contracts.js';
import { restoreShareArmState, economicQtyOf, parseRationalText, feeFen } from '../daily-control-v2/state.js';
import type { Evidence, RightsEntry, RightsEvent, RightsPolicy } from './contracts.js';
import type { ReservationState } from '../daily-control-v2/contracts.js';
import type { snapshotRights } from './state.js';

export interface RightsAudit {
  ok: boolean;
  findings: { id: string; detail: string }[];
  commandsReconstructed: number;
  expectedCashFen: number | null;
  reconstructedPrincipalPaidFen: number;
  reconstructedPrincipalRefundedFen: number;
  reconstructedSoldBasisFen: number;
  legacyControllerWired: false;
  economicPerformanceClaimed: false;
}
/** These identities come from the caller's separately frozen inputs, not journal entries. */
export interface RightsAuditBindings {
  eventSha256s: readonly string[];
  policySha256s: readonly string[];
  evidenceSha256s: readonly string[];
}
function demand(value: unknown, detail: string): asserts value { if (!value) throw new Error(detail); }
function integer(value: unknown, detail: string, positive = false): asserts value is number {
  demand(typeof value === 'number' && Number.isSafeInteger(value) && value >= (positive ? 1 : 0), detail);
}
function priceCents(value: string | null): number {
  demand(value !== null, 'PRICE_MISSING'); const exact = rationalMul(rationalFromDecimal(value), rationalFromDecimal('100'));
  demand(rationalIsInteger(exact), 'PRICE_FEN_PRECISION'); const price = Number(exact.numerator); integer(price, 'PRICE_RANGE', true); return price;
}
/** expectedInitialBaseSha256 comes from the separately persisted baseline, not a report boolean. */
export function auditRights(snapshot: ReturnType<typeof snapshotRights>, expectedInitialBaseSha256: string, bindings: RightsAuditBindings): RightsAudit {
  const result: RightsAudit = { ok: false, findings: [], commandsReconstructed: 0, expectedCashFen: null,
    reconstructedPrincipalPaidFen: 0, reconstructedPrincipalRefundedFen: 0, reconstructedSoldBasisFen: 0,
    legacyControllerWired: false, economicPerformanceClaimed: false };
  try {
    demand(bindings && Array.isArray(bindings.eventSha256s) && Array.isArray(bindings.policySha256s) && Array.isArray(bindings.evidenceSha256s), 'EXTERNAL_AUDIT_BINDINGS_REQUIRED');
    const iso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
      && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
    const evidence = (v: Evidence | undefined): void => {
      demand(v && ['SOURCE_FACT', 'SYNTHETIC', 'MODEL_ASSUMPTION'].includes(v.classification)
        && /^[a-f0-9]{64}$/.test(v.sha256) && typeof v.locator === 'string' && v.locator.length > 0
        && typeof v.quote === 'string' && v.quote.length > 0, 'EVIDENCE_QUALIFICATION');
      demand(bindings.evidenceSha256s.includes(canonicalSha256(v)), 'EXTERNAL_EVIDENCE_IDENTITY');
    };
    const qualify = (event: RightsEvent, policy: RightsPolicy): void => {
      demand(bindings.eventSha256s.includes(canonicalSha256(event)) && bindings.policySha256s.includes(canonicalSha256(policy)), 'EXTERNAL_EVENT_POLICY_IDENTITY');
      demand(event.actionId.length > 0 && /^\d{6}$/.test(event.symbol) && event.status === 'IMPLEMENTED'
        && event.ratio !== null && rationalFromDecimal(event.ratio).numerator > 0n, 'EVENT_QUALIFICATION');
      for (const date of [event.recordDate, event.exDate, event.paymentStart, event.paymentEnd, event.allotmentDate, event.listingDate]) demand(iso(date), 'EVENT_CALENDAR_DATE');
      demand(Array.isArray(event.evidence) && event.evidence.length > 0, 'EVENT_SOURCE_EVIDENCE'); event.evidence.forEach(evidence);
      demand(typeof policy.policyId === 'string' && policy.policyId.length > 0 && ['SOURCE_FACT', 'MODEL_ASSUMPTION', 'SYNTHETIC'].includes(policy.classification)
        && ['SUBSCRIBE', 'DECLINE'].includes(policy.intent) && ['BLOCK', 'EXPLICIT_QTY_ONLY'].includes(policy.insufficientFunds)
        && ['BLOCK_UNLESS_INTEGER', 'PROVEN_ALLOCATION'].includes(policy.fractionalPolicy)
        && policy.valuation === 'PAID_COST_UNTIL_ALLOTMENT_RAW_PRICE_AFTER' && iso(policy.paymentDate), 'EXPLICIT_POLICY_QUALIFICATION');
      integer(policy.requestedQty, 'POLICY_REQUEST_QTY'); integer(policy.subscriptionFeeFen, 'POLICY_SUBSCRIPTION_FEE');
    };
    demand(canonicalSha256(snapshot.initialBase) === expectedInitialBaseSha256, 'INITIAL_BASE_BINDING');
    demand(snapshot.legacyControllerWired === false && snapshot.requiresCombinedAccess === true, 'CONTROLLER_CAPABILITY_TRUTH');
    const initial = restoreShareArmState(snapshot.initialBase as Parameters<typeof restoreShareArmState>[0]);
    let cash = initial.cashFen; integer(cash, 'INITIAL_CASH_RANGE');
    const orders = new Map<string, ReservationState>([...initial.reservations].map(([id, r]) => [id, { ...r }]));
    const book = new Map<string, RightsEntry>(); const seen = new Map<string, string>(); let lastDate = '';
    for (const row of snapshot.journal) {
      const c = row.command; const hash = canonicalSha256(c);
      demand(row.sequence === seen.size + 1 && !seen.has(c.commandId) && row.payloadSha256 === hash, 'JOURNAL_SEQUENCE_OR_PAYLOAD');
      demand(iso(c.date) && c.date >= lastDate && c.commandId.length > 0, 'JOURNAL_DATE_ORDER'); lastDate = c.date;
      demand(row.cashBeforeFen === cash, 'CASH_BEFORE_RECONSTRUCTION');
      if (c.kind === 'ORDINARY_RESERVE') {
        integer(c.amountFen, 'ORDINARY_RESERVATION_AMOUNT', true); integer(c.quantity, 'ORDINARY_RESERVATION_QUANTITY', true); demand(!orders.has(c.orderId), 'DUPLICATE_ORDINARY_RESERVATION');
        orders.set(c.orderId, { orderId: c.orderId, symbol: c.symbol, requestedQty: c.quantity, reservedFen: c.amountFen, createdAtSessionIndex: initial.sessionIndex });
      } else if (c.kind === 'ORDINARY_RELEASE') {
        demand(orders.has(c.orderId), 'RELEASE_UNKNOWN_ORDINARY_RESERVATION'); orders.delete(c.orderId);
      } else {
        demand('event' in c && c.policy !== null, 'RIGHTS_POLICY_REQUIRED');
        const event = c.event; const policy = c.policy; const eventHash = canonicalSha256(event); const policyHash = canonicalSha256(policy);
        qualify(event, policy);
        demand(event.status === 'IMPLEMENTED' && event.ratio !== null && event.recordDate && event.paymentStart && event.paymentEnd && event.exDate && event.allotmentDate && event.listingDate, 'EVENT_FIELDS_REQUIRED');
        demand(event.recordDate < event.exDate && event.recordDate <= event.paymentStart && event.paymentStart <= event.paymentEnd
          && event.paymentEnd <= event.allotmentDate && event.allotmentDate <= event.listingDate && event.exDate <= event.listingDate, 'EVENT_CHRONOLOGY');
        demand(policy.paymentDate >= event.paymentStart && policy.paymentDate <= event.paymentEnd && c.date >= event.recordDate, 'PAYMENT_POLICY_CHRONOLOGY');
        integer(policy.requestedQty, 'REQUESTED_QUANTITY'); integer(policy.subscriptionFeeFen, 'SUBSCRIPTION_FEE');
        const price = priceCents(event.subscriptionPriceCny); let e = book.get(event.actionId);
        if (c.kind === 'RECORD') {
          demand(!e && c.date === event.recordDate, 'RECORD_IDENTITY_OR_DATE');
          const holding = initial.holdings.get(event.symbol); const base = holding ? economicQtyOf(holding) : rationalFromDecimal('0');
          let total = base;
          for (const prior of book.values()) if (prior.event.symbol === event.symbol) total = rationalAdd(total, rationalFromDecimal(String(prior.allottedQty - prior.soldQty)));
          demand(rationalIsInteger(total), 'RECORD_BASE_QUANTITY'); const eligible = Number(total.numerator);
          const entitlement = rationalMul(total, rationalFromDecimal(event.ratio)); let allocation: number;
          if (rationalIsInteger(entitlement)) allocation = Number(entitlement.numerator);
          else {
            demand(policy.fractionalPolicy === 'PROVEN_ALLOCATION' && policy.fractionalAllocation, 'FRACTIONAL_DISPOSITION_REQUIRED');
            evidence(policy.fractionalAllocation.evidence); demand(typeof policy.fractionalAllocation.disposition === 'string' && policy.fractionalAllocation.disposition.length > 0, 'FRACTIONAL_DISPOSITION_REQUIRED');
            allocation = policy.fractionalAllocation.integerEntitlement;
            demand(parseRationalText(policy.fractionalAllocation.unallocatedExact).numerator >= 0n, 'NEGATIVE_FRACTIONAL_DISPOSITION');
            const exact = rationalAdd(rationalFromDecimal(String(allocation)), parseRationalText(policy.fractionalAllocation.unallocatedExact));
            demand(rationalToDecimalString(exact) === rationalToDecimalString(entitlement), 'FRACTIONAL_QTY_RECONSTRUCTION');
          }
          integer(allocation, 'ENTITLEMENT_INTEGER'); demand(policy.requestedQty <= allocation, 'ENTITLEMENT_CAP');
          book.set(event.actionId, { event: structuredClone(event), eventSha256: eventHash, policy: structuredClone(policy), policySha256: policyHash,
            phase: 'ENTITLED', eligibleOldQty: eligible, entitlementExact: rationalToDecimalString(entitlement), entitlementInteger: allocation,
            reservedFen: 0, paidQty: 0, paidPrincipalFen: 0, paidFeeFen: 0, allottedQty: 0, soldQty: 0, refundedPrincipalFen: 0, refundedFeeFen: 0, realizedBasisFen: 0 });
        } else {
          demand(e && e.eventSha256 === eventHash && e.policySha256 === policyHash, 'EVENT_OR_POLICY_RECONSTRUCTION');
          if (c.kind === 'RESERVE') {
            demand(e.phase === 'ENTITLED' && policy.intent === 'SUBSCRIBE' && c.date <= policy.paymentDate, 'RESERVE_STATE'); integer(policy.requestedQty, 'SUBSCRIBE_POSITIVE_QUANTITY', true);
            e.reservedFen = policy.requestedQty * price + policy.subscriptionFeeFen; integer(e.reservedFen, 'RESERVE_AMOUNT', true); e.phase = 'RESERVED';
          } else if (c.kind === 'PAY') {
            demand(e.phase === 'RESERVED' && c.date === policy.paymentDate, 'PAY_STATE_OR_DATE');
            e.paidQty = policy.requestedQty; e.paidPrincipalFen = policy.requestedQty * price; e.paidFeeFen = policy.subscriptionFeeFen;
            cash -= e.paidPrincipalFen + e.paidFeeFen; e.reservedFen = 0; e.phase = 'PAID';
          } else if (c.kind === 'ALLOT') {
            demand(e.phase === 'PAID' && c.date === event.allotmentDate && c.fact, 'ALLOT_STATE_DATE_FACT'); evidence(c.fact); integer(c.quantity, 'ALLOT_QTY', true);
            demand(c.quantity <= e.paidQty, 'ALLOTMENT_EXCEEDS_PAYMENT'); e.allottedQty = c.quantity; e.phase = 'ALLOTTED';
          } else if (c.kind === 'LIST') {
            demand(e.phase === 'ALLOTTED' && c.date >= event.listingDate, 'LISTING_DATE_OR_STATE'); e.phase = 'LISTED';
          } else if (c.kind === 'SELL') {
            demand(e.phase === 'LISTED' && c.date >= event.listingDate && c.fact, 'SELL_DATE_OR_FACT'); integer(c.quantity, 'SELL_QTY', true); integer(c.rawPriceFen, 'SELL_PRICE', true);
            evidence(c.fact);
            demand(normalizeSellQty(c.quantity, e.allottedQty - e.soldQty) === c.quantity, 'SELL_LOT_RECONSTRUCTION');
            cash += c.quantity * c.rawPriceFen - feeFen(c.rawPriceFen, c.quantity); e.soldQty += c.quantity; e.realizedBasisFen += c.quantity * price;
            if (e.soldQty === e.allottedQty) e.phase = 'SOLD';
          } else if (c.kind === 'CANCEL') {
            demand(['ENTITLED', 'RESERVED', 'PAID'].includes(e.phase) && c.fact, 'CANCEL_STATE_OR_FACT'); evidence(c.fact); e.reservedFen = 0; e.phase = 'CANCELLED';
          } else if (c.kind === 'REFUND') {
            demand(['PAID', 'ALLOTTED', 'LISTED', 'SOLD', 'CANCELLED'].includes(e.phase) && c.fact, 'REFUND_STATE_OR_FACT'); evidence(c.fact); integer(c.refundPrincipalFen, 'REFUND_PRINCIPAL'); integer(c.refundFeeFen, 'REFUND_FEE'); demand(c.refundPrincipalFen + c.refundFeeFen > 0, 'NONZERO_REFUND_REQUIRED');
            e.refundedPrincipalFen += c.refundPrincipalFen; e.refundedFeeFen += c.refundFeeFen; cash += c.refundPrincipalFen + c.refundFeeFen;
            if (e.refundedPrincipalFen === e.paidPrincipalFen && e.refundedFeeFen === e.paidFeeFen) e.phase = 'REFUNDED';
          } else if (c.kind === 'DECLINE') {
            demand(e.phase === 'ENTITLED' && policy.intent === 'DECLINE' && policy.requestedQty === 0, 'DECLINE_POLICY'); e.phase = 'DECLINED';
          } else if (c.kind === 'EXPIRE') {
            demand(['ENTITLED', 'RESERVED'].includes(e.phase) && c.date > event.paymentEnd, 'EXPIRY_DATE_OR_STATE'); e.reservedFen = 0; e.phase = 'EXPIRED';
          } else throw new Error('UNKNOWN_JOURNAL_COMMAND');
        }
      }
      integer(cash, 'RECONSTRUCTED_CASH');
      const rightsReserve = [...book.values()].reduce((sum, e) => sum + e.reservedFen, 0); const ordinaryReserve = [...orders.values()].reduce((sum, v) => sum + v.reservedFen, 0);
      demand(cash >= rightsReserve + ordinaryReserve, 'COMBINED_RESERVATION_RECONSTRUCTION');
      demand(row.cashAfterFen === cash && row.rightsReservedAfterFen === rightsReserve && row.ordinaryReservedAfterFen === ordinaryReserve, 'JOURNAL_MONEY_RECONSTRUCTION');
      seen.set(c.commandId, hash); result.commandsReconstructed++;
    }
    demand(cash === snapshot.base.cashFen, 'FINAL_BASE_CASH_RECONSTRUCTION'); result.expectedCashFen = cash;
    demand(canonicalJson([...seen].sort(([a], [b]) => a.localeCompare(b))) === canonicalJson(snapshot.receipts), 'RECEIPT_EXACT_SET');
    demand(canonicalJson([...book].sort(([a], [b]) => a.localeCompare(b))) === canonicalJson(snapshot.entries), 'FINAL_RIGHTS_STATE_RECONSTRUCTION');
    const initialPlain = snapshot.initialBase as Record<string, unknown>;
    const finalPlain = snapshot.base as unknown as Record<string, unknown>;
    demand(canonicalJson({ ...initialPlain, cashFen: 0, reservations: [] }) === canonicalJson({ ...finalPlain, cashFen: 0, reservations: [] }), 'UNJOURNALED_LEGACY_BASE_MUTATION');
    demand(canonicalJson([...orders].sort(([a], [b]) => a.localeCompare(b))) === canonicalJson([...restoreShareArmState(snapshot.base).reservations].sort(([a], [b]) => a.localeCompare(b))), 'ORDINARY_RESERVATION_RECONSTRUCTION');
    for (const e of book.values()) {
      demand(e.refundedPrincipalFen <= e.paidPrincipalFen - e.allottedQty * priceCents(e.event.subscriptionPriceCny) && e.refundedFeeFen <= e.paidFeeFen && e.soldQty <= e.allottedQty, 'PRINCIPAL_SHARES_BASIS_CONSERVATION');
      result.reconstructedPrincipalPaidFen += e.paidPrincipalFen; result.reconstructedPrincipalRefundedFen += e.refundedPrincipalFen; result.reconstructedSoldBasisFen += e.realizedBasisFen;
    }
    result.ok = true;
  } catch (error) { result.findings.push({ id: 'RIGHTS_INDEPENDENT_RECONSTRUCTION_FAILED', detail: error instanceof Error ? error.message : String(error) }); }
  return result;
}
