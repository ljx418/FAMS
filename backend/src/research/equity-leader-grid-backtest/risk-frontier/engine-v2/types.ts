/**
 * ELG-E2 — the closed type contracts of the event-sourced engine.
 *
 * Every shape here is closed: the published artifact carries exactly these fields, nullable
 * fields are present and explicit, and every economic number is a signed integer.
 *
 * The producer and the verifier do NOT share this file: the verifier owns its own
 * structurally identical contracts so that the two source closures stay disjoint.
 */

/** The schema version of the E2 fixture. */
export const E2_FIXTURE_SCHEMA_VERSION = 'fams.elg-e2.fixture.v1';

/** The schema version of the E2 event. */
export const E2_EVENT_SCHEMA_VERSION = 'fams.elg-e2.event.v1';

/** The schema version of the E2 projected state. */
export const E2_STATE_SCHEMA_VERSION = 'fams.elg-e2.projected-state.v1';

/** The schema version of the E2 engine contract. */
export const E2_ENGINE_CONTRACT_SCHEMA_VERSION = 'fams.elg-e2.engine-contract.v1';

/** The schema version of the E2 input manifest. */
export const E2_INPUT_MANIFEST_SCHEMA_VERSION = 'fams.elg-e2.input-manifest.v1';

/** The schema version of the E2 source closures. */
export const E2_SOURCE_CLOSURES_SCHEMA_VERSION = 'fams.elg-e2.source-closures.v1';

/** The schema version of the E2 root artifact. */
export const E2_ROOT_ARTIFACT_SCHEMA_VERSION = 'fams.elg-e2.root-artifact.v1';

/** The schema version of the E2 verification report. */
export const E2_VERIFICATION_REPORT_SCHEMA_VERSION = 'fams.elg-e2.verification-report.v1';

/** The schema version of the E2 candidate report. */
export const E2_CANDIDATE_REPORT_SCHEMA_VERSION = 'fams.elg-e2.candidate-report.v1';

/** The schema version of the E2 fixture manifest. */
export const E2_FIXTURE_MANIFEST_SCHEMA_VERSION = 'fams.elg-e2.fixture-manifest.v1';

/** The schema version of the E2 command evidence. */
export const E2_COMMAND_EVIDENCE_SCHEMA_VERSION = 'fams.elg-e2.command-evidence.v1';

/** The stage identity of every E2 record. */
export const E2_STAGE_ID = 'ELG-E2-LEDGER';

/** The initial cash of every E2 cohort, in fen. */
export const E2_INITIAL_CASH_FEN = 10_000_000;

/** The buy lot size, in shares. */
export const E2_BUY_LOT_SIZE = 100;

/** The one-way all-in cost of every cost slice, in basis points. */
export const E2_COST_SLICE_BPS: Readonly<Record<string, number>> = Object.freeze({
  '5bp': 5,
  '20bp': 20,
  '50bp': 50,
});

/** The sleeves of one symbol position. */
export type E2Sleeve = 'core' | 'tactical';

/** The order sides. */
export type E2Side = 'buy' | 'sell';

/** The order types. */
export type E2OrderType =
  | 'MARKETABLE_RAW_OPEN_BUY'
  | 'MARKETABLE_RAW_OPEN_SELL'
  | 'LIMIT_RAW_OPEN_BUY'
  | 'LIMIT_RAW_OPEN_SELL';

/** The order states. */
export type E2OrderState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The reservation states. */
export type E2ReservationState = 'ACTIVE' | 'RELEASED';

/** The attempt outcomes. */
export type E2AttemptOutcome = 'FILLED' | 'PARTIAL' | 'NO_FILL' | 'BLOCKED';

/** The chain kinds. */
export type E2ChainKind = 'parent_buy' | 'child_sell' | 'conditional_rebuy';

/** The chain states. */
export type E2ChainState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The receivable states. */
export type E2ReceivableState = 'RECEIVABLE' | 'PENDING_CREDIT' | 'CREDITED';

/** The liability states. */
export type E2LiabilityState = 'OPEN' | 'SETTLED';

/** The order decision reasons. */
export type E2OrderReason =
  | 'REBALANCE_BUY'
  | 'REBALANCE_SELL'
  | 'REBALANCE_EXIT'
  | 'HARD_STOP'
  | 'TRAILING_STOP'
  | 'INVALIDATION'
  | 'PROFIT_TIER_1'
  | 'PROFIT_TIER_2'
  | 'GRID_SEED'
  | 'GRID_PARENT'
  | 'GRID_CHILD'
  | 'GRID_REBUY'
  | 'PORTFOLIO_DEPTH_EXIT'
  | 'PORTFOLIO_DURATION_EXIT';

/** The frozen decision priority order. */
export const E2_DECISION_PRIORITY: readonly E2OrderReason[] = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
  'HARD_STOP',
  'TRAILING_STOP',
  'INVALIDATION',
  'PROFIT_TIER_1',
  'PROFIT_TIER_2',
  'GRID_SEED',
  'GRID_PARENT',
  'GRID_CHILD',
  'GRID_REBUY',
  'REBALANCE_EXIT',
  'REBALANCE_SELL',
  'REBALANCE_BUY',
]);

/** The rank of one decision reason. */
export function e2DecisionRank(reason: E2OrderReason): number {
  const index = E2_DECISION_PRIORITY.indexOf(reason);
  return index < 0 ? E2_DECISION_PRIORITY.length : index;
}

/** One sealed symbol fact of one session. */
export interface E2SymbolFact {
  readonly factId: string;
  readonly symbol: string;
  readonly observedAt: string;
  readonly effectiveAt: string;
  readonly grade: 'A' | 'B' | 'C' | 'U';
  readonly qfqOpenFen: number | null;
  readonly qfqHighFen: number | null;
  readonly qfqLowFen: number | null;
  readonly qfqCloseFen: number | null;
  readonly qfqAtr20Fen: number | null;
  readonly rawOpenFen: number | null;
  readonly rawHighFen: number | null;
  readonly rawLowFen: number | null;
  readonly rawCloseFen: number | null;
  readonly rawVolume: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly isSt: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly qfqProvenanceId: string;
  readonly rawProvenanceId: string;
  readonly trendValid: boolean | null;
  readonly factSha256: string;
}

/** One sealed company-action fact of one session. */
export interface E2CompanyActionFact {
  readonly factId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly actionType: 'CASH_DIVIDEND' | 'STOCK_DIVIDEND' | 'SPLIT';
  readonly announcedAt: string;
  readonly recordDate: string | null;
  readonly exDate: string | null;
  readonly payDate: string | null;
  readonly dividendPerShareFen: number | null;
  readonly shareFactorNumerator: number | null;
  readonly shareFactorDenominator: number | null;
  readonly factSha256: string;
}

/** The initialization of one E2 cohort. */
export interface E2Initialization {
  readonly initialCashFen: number;
  readonly orders: readonly E2Order[];
  readonly reservations: readonly E2Reservation[];
  readonly attempts: readonly E2Attempt[];
  readonly fills: readonly E2Fill[];
  readonly lots: readonly E2Lot[];
  readonly chains: readonly E2Chain[];
  readonly receivables: readonly E2Receivable[];
  readonly liabilities: readonly E2Liability[];
  readonly appliedActions: readonly E2AppliedAction[];
  readonly positionPolicies: readonly E2PositionPolicy[];
  readonly riskStates: readonly E2RiskState[];
}

/** One session of one E2 fixture. */
export interface E2Session {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly isCanonicalSession: boolean;
  readonly sessionCloseAt: string;
  readonly sessionFact: E2SessionFact;
  readonly symbolFacts: readonly E2SymbolFact[];
  readonly companyActionFacts: readonly E2CompanyActionFact[];
  readonly expectedVectorId: string;
}

/** The sealed session fact. */
export interface E2SessionFact {
  readonly factId: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sessionCloseAt: string;
  readonly isCanonicalSession: boolean;
  readonly regime: 'strong' | 'riskOn' | 'recovery' | 'riskOff';
  readonly breadth20Ppm: number | null;
  readonly breadth60Ppm: number | null;
  readonly selectedSymbols: readonly string[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly factSha256: string;
}

/** One E2 fixture. */
export interface E2Fixture {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly sourceFixturePath: string;
  readonly sourceFixtureSha256: string;
  readonly armId: string;
  readonly cellId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: string;
  readonly initialization: E2Initialization;
  readonly sessions: readonly E2Session[];
}

/** One order row. */
export interface E2Order {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: E2Sleeve;
  readonly side: E2Side;
  readonly orderType: E2OrderType;
  readonly reason: E2OrderReason;
  readonly requestedQty: number;
  readonly filledQty: number;
  readonly remainingQty: number;
  readonly limitPriceFen: number | null;
  readonly createdSessionIndex: number;
  readonly earliestSessionIndex: number;
  readonly state: E2OrderState;
}

/** One reservation row. */
export interface E2Reservation {
  readonly reservationId: string;
  readonly orderId: string;
  readonly initialAmountFen: number;
  readonly remainingAmountFen: number;
  readonly state: E2ReservationState;
}

/** One attempt row. */
export interface E2Attempt {
  readonly attemptId: string;
  readonly orderId: string;
  readonly attemptNo: number;
  readonly sessionIndex: number;
  readonly outcome: E2AttemptOutcome;
  readonly reasonCode: string | null;
  readonly requestedQty: number;
  readonly remainingBeforeQty: number;
  readonly maxFillQty: number | null;
  readonly filledQty: number;
  readonly rawOpenFen: number | null;
}

/** One fill row. */
export interface E2Fill {
  readonly fillId: string;
  readonly orderId: string;
  readonly declaredChainId: string | null;
  readonly symbol: string;
  readonly sleeve: E2Sleeve;
  readonly side: E2Side;
  readonly qty: number;
  readonly rawOpenFen: number;
  readonly rawNotionalFen: number;
  readonly costBps: number;
  readonly costFen: number;
  readonly cashDeltaFen: number;
  readonly allocationIds: readonly string[];
}

/** One lot row. */
export interface E2Lot {
  readonly lotId: string;
  readonly symbol: string;
  readonly sleeve: E2Sleeve;
  readonly owningChainId: string | null;
  readonly acquiredSessionIndex: number;
  readonly settlesAtSessionIndex: number | null;
  readonly qty: number;
  readonly settledQty: number;
  readonly remainingRawBasisFen: number;
  readonly allocatedBuyCostFen: number;
  readonly realizedPnlFen: number;
}

/** One chain row. */
export interface E2Chain {
  readonly chainId: string;
  readonly kind: E2ChainKind;
  readonly parentChainId: string | null;
  readonly owningChainId: string;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: E2Sleeve;
  readonly gridLevel: number;
  readonly state: E2ChainState;
  readonly memberLotIds: readonly string[];
  readonly anchorRawFen: number | null;
  readonly executionRealizedPnlFen: number;
  readonly ownedRealizedPnlFen: number;
}

/** One receivable row. */
export interface E2Receivable {
  readonly receivableId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
  readonly state: E2ReceivableState;
  readonly createdSessionIndex: number;
  readonly paySessionIndex: number | null;
  readonly pendingSessionIndex: number | null;
  readonly creditedSessionIndex: number | null;
}

/** One liability row. */
export interface E2Liability {
  readonly liabilityId: string;
  readonly sourceId: string;
  readonly amountFen: number;
  readonly state: E2LiabilityState;
}

/** One applied-action row. */
export interface E2AppliedAction {
  readonly actionId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly actionType: string;
  readonly effectiveSessionIndex: number;
  readonly appliedEventId: string;
}

/** One market-facts row. */
export interface E2MarketFacts {
  readonly sessionIndex: number;
  readonly sessionFactSha256: string;
  readonly symbolFactBindings: readonly { readonly symbol: string; readonly factSha256: string }[];
  readonly rawMarksFen: readonly { readonly symbol: string; readonly rawCloseFen: number }[];
  readonly qfqSignalBindings: readonly { readonly symbol: string; readonly qfqCloseFen: number }[];
  readonly navMarkFactIds: readonly string[];
}

/** One position-policy row. */
export interface E2PositionPolicy {
  readonly symbol: string;
  readonly lastVerifiedRawCloseFen: number | null;
  readonly signalPeakRawFen: number | null;
  readonly profitTier1Taken: boolean;
  readonly profitTier2Taken: boolean;
  readonly liquidationGeneration: number;
}

/** One risk-state row. */
export interface E2RiskState {
  readonly scopeId: string;
  readonly localOrGlobal: 'LOCAL' | 'GLOBAL';
  readonly state: string;
  readonly reportingPeakFen: number;
  readonly policyPeakFen: number;
  readonly drawdownPpm: number;
  readonly durationCounter: number;
  readonly cooldownUntilIndex: number | null;
  readonly recoveryCounter: number;
  readonly targetExposurePpm: number;
  readonly scalePpm: number;
}

/** One session-close row. */
export interface E2SessionClose {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly preCloseStateSha256: string;
  readonly priorJournalPrefixSha256: string;
  readonly navFen: number;
  readonly markedCoreFen: number;
  readonly markedTacticalFen: number;
  readonly closedByEventId: string;
}

/** The complete projected economic state. */
export interface E2ProjectedState {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly armId: string;
  readonly cellId: string;
  readonly lastSequence: number;
  readonly lastEventSha256: string;
  readonly lastClosedSessionIndex: number;
  readonly availableCashFen: number;
  readonly reservedCashFen: number;
  readonly pendingCashCreditFen: number;
  readonly receivablesFen: number;
  readonly liabilitiesFen: number;
  readonly unassignedRealizedPnlFen: number;
  readonly cumulativeCostFen: number;
  readonly orders: readonly E2Order[];
  readonly reservations: readonly E2Reservation[];
  readonly attempts: readonly E2Attempt[];
  readonly fills: readonly E2Fill[];
  readonly lots: readonly E2Lot[];
  readonly chains: readonly E2Chain[];
  readonly receivables: readonly E2Receivable[];
  readonly liabilities: readonly E2Liability[];
  readonly appliedActions: readonly E2AppliedAction[];
  readonly marketFacts: readonly E2MarketFacts[];
  readonly positionPolicies: readonly E2PositionPolicy[];
  readonly riskStates: readonly E2RiskState[];
  readonly sessionCloses: readonly E2SessionClose[];
}

/** The event kinds of the E2 journal. */
export const E2_EVENT_KINDS = Object.freeze([
  'ENGINE_INITIALIZED',
  'MARKET_FACTS_BOUND',
  'CHAIN_CREATED',
  'CHAIN_STATE_CHANGED',
  'ORDER_CREATED',
  'RESERVATION_CREATED',
  'ATTEMPT_RECORDED',
  'BUY_FILL_APPLIED',
  'SELL_FILL_APPLIED',
  'ORDER_TERMINATED',
  'LOT_SETTLED',
  'COMPANY_ACTION_APPLIED',
  'RECEIVABLE_TO_PENDING',
  'PENDING_CASH_CREDITED',
  'POSITION_POLICY_CHANGED',
  'RISK_STATE_CHANGED',
  'SESSION_CLOSED',
] as const);

/** One event kind. */
export type E2EventKind = (typeof E2_EVENT_KINDS)[number];

/** One journal event. */
export interface E2Event {
  readonly schemaVersion: string;
  readonly eventId: string;
  readonly fixtureId: string;
  readonly sequence: number;
  readonly previousEventSha256: string;
  readonly eventSha256: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly kind: E2EventKind;
  readonly sourceFactIds: readonly string[];
  readonly payload: Readonly<Record<string, unknown>>;
}

/** One allocation of a sell fill. */
export interface E2Allocation {
  readonly allocationId: string;
  readonly lotId: string;
  readonly owningChainId: string | null;
  readonly qty: number;
  readonly rawBasisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
  readonly lotQtyAfter: number;
  readonly lotBasisAfterFen: number;
  readonly lotBuyCostAfterFen: number;
}

/** One owning-chain delta of a sell fill. */
export interface E2OwningChainDelta {
  readonly owningChainId: string;
  readonly qty: number;
  readonly basisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
}

/** One lot transform of a company action. */
export interface E2LotTransform {
  readonly lotId: string;
  readonly qtyBefore: number;
  readonly qtyAfter: number;
  readonly settledQtyBefore: number;
  readonly settledQtyAfter: number;
  readonly basisBeforeFen: number;
  readonly basisAfterFen: number;
  readonly buyCostBeforeFen: number;
  readonly buyCostAfterFen: number;
}
