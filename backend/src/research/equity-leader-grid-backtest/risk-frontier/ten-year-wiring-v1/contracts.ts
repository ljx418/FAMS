/** New orchestration boundary; accepted V1/V2 and rights-v1 remain immutable. */
import type { Rational, ShareArmState, ShareLifecycleAction, ShareDataset } from '../daily-control-v2/contracts.js';
import type { ShareOrderIntent, ShareDecisionResult } from '../daily-control-v2/decision.js';
import type { Evidence, RightsAdapterState, RightsCommand, VerifiedRawPrice } from '../rights-lifecycle-v1/contracts.js';

export const WIRING_VERSION = 'leader.ten-year-wiring.v1' as const;
export const HISTORICAL_EXECUTION_AUTHORIZED = false as const;
/** Serialization only; no financial transition is shared with the independent auditor. */
export function encodeWiredValue(value: unknown): unknown {
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (value instanceof Map) return { $map: [...value].sort(([a], [b]) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0).map(([k, v]) => [encodeWiredValue(k), encodeWiredValue(v)]) };
  if (Array.isArray(value)) return value.map(encodeWiredValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeWiredValue(v)]));
  return value;
}
export const PHASES = [0, 10, 20, 30, 40, 50, 60, 70, 80] as const;
export type Phase = typeof PHASES[number];
export type Status = 'APPLIED' | 'ALREADY_RECORDED' | 'BLOCKED_REQUIRED_FACT' | 'BLOCKED_TIMING' | 'POLICY_REQUIRED' | 'IDENTITY_CONFLICT';

/** A source fact can be exercised by a fixture without making the investor historical. */
export interface ReplayBinding {
  version: typeof WIRING_VERSION;
  sourceSha256: string;
  inputSha256: string;
  policySha256: string;
  calendarSha256: string;
  universeSha256: string;
  strategy: 'C4' | 'R15';
  requestedStart: string;
  requestedEnd: string;
  initialCashFen: 10000000;
  initialPositions: 'EMPTY';
  universeMode: 'FIXED_100_NON_PIT_NON_OOS';
  executionCapability: 'SYNTHETIC_ENGINEERING_ONLY';
}
export interface SignalMetadata {
  signalCost: number;
  firstEntryDate: string;
  lastBuyDate: string | null;
  tier20Filled: boolean;
  tier35Filled: boolean;
  signalPeak: number;
}
export interface WiringPolicy {
  policyId: string;
  classification: 'SYNTHETIC' | 'MODEL_ASSUMPTION' | 'SOURCE_FACT';
  evidence: Evidence;
  mixedSellAllocation: 'ORDINARY_FIRST' | 'RIGHTS_FIRST';
  parentFeeAllocation: 'PRO_RATA_QUANTITY_LAST_LEG_REMAINDER';
  rightsLotDisposal: 'FIFO_ISSUED_DATE_LOT_ID';
  /** No cost convention is inferred from a rights subscription price or raw price. */
  signalMetadataBySymbol: Record<string, SignalMetadata>;
  signalBuyCost: 'COMBINED_QUANTITY_WEIGHTED_QFQ';
  pendingRightsRecordEligibility: 'EXCLUDE_UNLISTED' | 'INCLUDE_WITH_EXPLICIT_EVIDENCE';
  pendingRightsRecordEvidence: Evidence | null;
}
/** These lots never masquerade as a V2 PURCHASE/BONUS/RESERVE lot. */
export interface RightsPositionLot {
  lotId: string;
  symbol: string;
  rootActionId: string;
  origin: 'RIGHTS' | 'RIGHTS_DESCENDANT_BONUS' | 'RIGHTS_DESCENDANT_RESERVE';
  parentLotIds: string[];
  quantity: Rational;
  tradableQty: Rational;
  pendingListingQty: Rational;
  basisFen: Rational;
  issuedDate: string;
  listingDate: string;
  sourceSha256: string;
}
export interface WiredJournalRow {
  sequence: number;
  sessionDate: string;
  phase: Phase;
  commandId: string;
  kind: string;
  source: unknown;
  cashBeforeFen: number;
  cashAfterFen: number;
  quantityChanges: Record<string, string>;
  feeFen: number;
  releasedBasisFen: string;
}
export interface SessionReceipt {
  inputSha256: string;
  outputStateSha256: string;
  journalStart: number;
  journalEnd: number;
}
export interface WiredState {
  version: typeof WIRING_VERSION;
  binding: ReplayBinding;
  /** The only cash/reservation state is kernel.base. */
  kernel: RightsAdapterState;
  rightsLots: Map<string, RightsPositionLot>;
  /** Original kernel allotment history remains, but is not an active second position. */
  transferredAllotments: Map<string, number>;
  overlayEntitlements: Map<string, { action: ShareLifecycleAction; quantity: Rational; basisFen: Rational; lotIds: string[]; roots: { rootActionId: string; quantity: Rational; lotIds: string[] }[]; issued: boolean }>;
  sessionReceipts: Map<string, SessionReceipt>;
  journal: WiredJournalRow[];
  pendingIntents: Map<string, ShareOrderIntent>;
  lastSessionDate: string | null;
  decisions: ShareDecisionResult[];
  combinedSignalMetadata: Map<string, SignalMetadata>;
}
export interface TimedRightsCommand {
  command: RightsCommand;
  phase: 10 | 50 | 70;
  timingEvidence: Evidence;
  effectiveAt: string | null;
  syntheticOrder: number | null;
}
export interface ParentFill {
  orderId: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  referenceFen: number;
  qfqClose: number | null;
  decisionDate: string;
  executionDate: string;
  evidence: Evidence;
}
export interface SessionInput {
  date: string;
  previousSessionDate: string;
  nextSessionDate: string | null;
  inputSha256: string;
  policy: WiringPolicy | null;
  rightsCommands: TimedRightsCommand[];
  shareActions: ShareLifecycleAction[];
  parentFills: ParentFill[];
  prices: ReadonlyMap<string, VerifiedRawPrice>;
  evidenceClass: 'SYNTHETIC_ENGINEERING_ONLY';
  dataset: ShareDataset;
  windowIndex: number;
}
export interface CombinedPosition {
  symbol: string;
  economicQty: Rational;
  tradableQty: Rational;
  buyT1Qty: Rational;
  pendingListingQty: Rational;
  basisFen: Rational;
}
export interface WiredMark {
  cashFen: number;
  ordinaryReservedFen: number;
  rightsReservedFen: number;
  freeCashFen: number;
  ordinaryMarketValueFen: number;
  rightsMarketValueFen: number;
  paidSubscriptionAssetFen: number;
  dividendAssetFen: number;
  shareTaxLiabilityFen: number;
  equityFen: number;
}
export type SignalProjection = ShareArmState;
