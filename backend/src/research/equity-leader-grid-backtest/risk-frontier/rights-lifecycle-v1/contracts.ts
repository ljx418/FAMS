/** Versioned rights overlay. This does not modify or replace the accepted V2 runner. */
import type { ShareArmState } from '../daily-control-v2/contracts.js';
export {
  rational, rationalAdd, rationalSub, rationalMul, rationalDiv, rationalCompare,
  rationalFromDecimal, rationalIsInteger, rationalToDecimalString,
} from '../daily-control-v2/contracts.js';
export type { ShareArmState, Rational } from '../daily-control-v2/contracts.js';

export const RIGHTS_VERSION = 'leader.rights-lifecycle.v1';
export const LEGACY_CONTROLLER_WIRED = false;
export type EvidenceClass = 'SOURCE_FACT' | 'SYNTHETIC' | 'MODEL_ASSUMPTION';
export interface Evidence {
  classification: EvidenceClass;
  sha256: string;
  locator: string;
  quote: string;
}
export interface RightsEvent {
  actionId: string;
  symbol: string;
  ratio: string | null;
  subscriptionPriceCny: string | null;
  recordDate: string | null;
  exDate: string | null;
  paymentStart: string | null;
  paymentEnd: string | null;
  allotmentDate: string | null;
  listingDate: string | null;
  status: 'IMPLEMENTED' | 'CANCELLED' | 'UNKNOWN';
  evidence: Evidence[];
}
/** There is deliberately no implicit policy. Tests do not set a production policy. */
export interface RightsPolicy {
  policyId: string;
  classification: EvidenceClass;
  intent: 'SUBSCRIBE' | 'DECLINE';
  requestedQty: number;
  paymentDate: string;
  insufficientFunds: 'BLOCK' | 'EXPLICIT_QTY_ONLY';
  subscriptionFeeFen: number;
  fractionalPolicy: 'BLOCK_UNLESS_INTEGER' | 'PROVEN_ALLOCATION';
  fractionalAllocation?: {
    integerEntitlement: number;
    unallocatedExact: string;
    disposition: string;
    evidence: Evidence;
  };
  valuation: 'PAID_COST_UNTIL_ALLOTMENT_RAW_PRICE_AFTER';
}
export type RightsPhase = 'ENTITLED' | 'RESERVED' | 'PAID' | 'ALLOTTED' | 'LISTED' | 'SOLD'
  | 'DECLINED' | 'EXPIRED' | 'CANCELLED' | 'REFUNDED';
export interface RightsEntry {
  event: RightsEvent;
  eventSha256: string;
  policy: RightsPolicy;
  policySha256: string;
  phase: RightsPhase;
  eligibleOldQty: number;
  entitlementExact: string;
  entitlementInteger: number;
  reservedFen: number;
  paidQty: number;
  paidPrincipalFen: number;
  paidFeeFen: number;
  allottedQty: number;
  soldQty: number;
  refundedPrincipalFen: number;
  refundedFeeFen: number;
  realizedBasisFen: number;
}
export type RightsCommandKind = 'RECORD' | 'RESERVE' | 'PAY' | 'ALLOT' | 'LIST' | 'SELL'
  | 'DECLINE' | 'EXPIRE' | 'CANCEL' | 'REFUND';
export interface RightsCommand {
  commandId: string;
  kind: RightsCommandKind;
  date: string;
  event: RightsEvent;
  policy: RightsPolicy | null;
  quantity?: number;
  rawPriceFen?: number;
  refundPrincipalFen?: number;
  refundFeeFen?: number;
  fact?: Evidence;
}
export interface OrdinaryReservationCommand {
  commandId: string;
  kind: 'ORDINARY_RESERVE' | 'ORDINARY_RELEASE';
  date: string;
  orderId: string;
  symbol: string;
  quantity: number;
  amountFen: number;
}
export type AdapterCommand = RightsCommand | OrdinaryReservationCommand;
export interface JournalRow {
  sequence: number;
  command: AdapterCommand;
  payloadSha256: string;
  cashBeforeFen: number;
  cashAfterFen: number;
  rightsReservedAfterFen: number;
  ordinaryReservedAfterFen: number;
}
export interface RightsAdapterState {
  base: ShareArmState;
  /** Accepted V2 snapshot, kept for independent cash/share/basis reconstruction. */
  initialBase: unknown;
  entries: Map<string, RightsEntry>;
  receipts: Map<string, string>;
  journal: JournalRow[];
  requiresCombinedAccess: true;
  legacyControllerWired: false;
}
export type TransitionStatus = 'APPLIED' | 'ALREADY_RECORDED' | 'POLICY_REQUIRED' | 'BLOCKED_REQUIRED_FACT';
export interface TransitionResult {
  status: TransitionStatus;
  reason: string | null;
  stateSha256: string;
}
export interface VerifiedRawPrice {
  closeFen: number;
  evidence: Evidence;
}
export interface CombinedMark {
  cashFen: number;
  baseMarketValueFen: number;
  rightsMarketValueFen: number;
  paidSubscriptionAssetFen: number;
  dividendAssetFen: number;
  shareTaxLiabilityFen: number;
  combinedEquityFen: number;
  legacyControllerWired: false;
}
