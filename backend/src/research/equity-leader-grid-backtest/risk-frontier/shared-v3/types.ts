/**
 * ELG-E3 — the structural types of the atomic fill-commit kernel.
 *
 * This module belongs to the SHARED closure. It carries structural TypeScript interfaces
 * ONLY: no defaulting, no normalization, no proposal, no allocation, no fee, no rounding,
 * no lifecycle, no transition, no reducer, no projector, no expected-event, no state digest
 * and no decision function may live here. The producer and the verifier implement their own
 * economic rules.
 */

/** The schema version of an E3 fixture. */
export type E3FixtureSchemaVersion = 'fams.elg-e3.fixture.v1';

/** The schema version of an E3 event envelope. */
export type E3EventSchemaVersion = 'fams.elg-e3.event.v1';

/** The schema version of an E3 projected state. */
export type E3ProjectedStateSchemaVersion = 'fams.elg-e3.projected-state.v1';

/** The accounting sleeve of one symbol position. */
export type E3Sleeve = 'core' | 'tactical';

/** The side of one order. */
export type E3Side = 'buy' | 'sell';

/** The frozen order state machine of contract 36 §7.4. */
export type E3OrderState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The frozen chain kinds of contract 70 §9. */
export type E3ChainKind = 'parent_buy' | 'child_sell' | 'conditional_rebuy';

/** The frozen reservation states. */
export type E3ReservationState = 'ACTIVE' | 'RELEASED';

/** The frozen receivable states. */
export type E3ReceivableState = 'RECEIVABLE' | 'PENDING_CREDIT' | 'CREDITED';

/** The frozen chain states. */
export type E3ChainState = 'INTENT' | 'OPEN' | 'FILLED' | 'EXPIRED' | 'CANCELLED';

/** The frozen local risk states. */
export type E3LocalRiskState =
  | 'LOCAL_NORMAL'
  | 'LOCAL_BRAKE_SCALED'
  | 'EXIT_PENDING'
  | 'DURATION_RECOVERY_HOLD';

/** The frozen global risk states. */
export type E3GlobalRiskState = 'NORMAL' | 'DEFENSIVE' | 'REBUILD';

/** The frozen order reasons of contract 36 §7.4 and §7.5. */
export type E3OrderReason =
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

/** The seven frozen order classes of contract 92 §7. */
export type E3OrderClass =
  | 'BUY_ORDINARY'
  | 'BUY_GRID'
  | 'SELL_ORDINARY'
  | 'SELL_GRID'
  | 'SELL_TIER1'
  | 'SELL_TIER2'
  | 'SELL_RISK_LIQUIDATION';

/** The frozen proposal classes of contract 92 §7. */
export type E3ProposalClass = 'ZERO' | 'POSITIVE_PARTIAL' | 'POSITIVE_FULL';

/** The frozen funding classes of contract 92 §7. */
export type E3FundingClass = 'FUNDING_SUFFICIENT' | 'FUNDING_INSUFFICIENT' | 'NOT_APPLICABLE';

/** The frozen allocation classes of contract 92 §7. */
export type E3AllocationClass =
  | 'ALLOCATION_SUFFICIENT'
  | 'ALLOCATION_INSUFFICIENT'
  | 'NOT_APPLICABLE';

/** The two exclusive resolution kinds of contract 92 §5. */
export type E3ResolutionKind = 'NO_FILL_TERMINATED' | 'FILL_COMMITTED';

/** The frozen reason codes of the atomic resolution. */
export type E3ResolutionReasonCode =
  | 'ZERO_PROPOSAL'
  | 'FUNDING_INSUFFICIENT'
  | 'ALLOCATION_INSUFFICIENT'
  | 'PROPOSAL_ACCEPTED';

/** One order row of the projected state. */
export interface E3Order {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: E3Sleeve;
  readonly side: E3Side;
  readonly orderType: string;
  readonly reason: E3OrderReason;
  readonly requestedQty: number;
  readonly filledQty: number;
  readonly remainingQty: number;
  readonly limitPriceFen: number | null;
  readonly createdSessionIndex: number;
  readonly earliestSessionIndex: number;
  readonly state: E3OrderState;
}

/** One reservation row of the projected state. */
export interface E3Reservation {
  readonly reservationId: string;
  readonly orderId: string;
  readonly initialAmountFen: number;
  readonly remainingAmountFen: number;
  readonly state: E3ReservationState;
}

/** One resolution row of the projected state. */
export interface E3Resolution {
  readonly resolutionId: string;
  readonly orderId: string;
  readonly attemptNo: number;
  readonly sessionIndex: number;
  readonly kind: E3ResolutionKind;
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly reasonCode: E3ResolutionReasonCode;
  readonly fillId: string | null;
}

/** One fill row of the projected state. */
export interface E3Fill {
  readonly fillId: string;
  readonly orderId: string;
  readonly declaredChainId: string | null;
  readonly symbol: string;
  readonly sleeve: E3Sleeve;
  readonly side: E3Side;
  readonly qty: number;
  readonly rawOpenFen: number;
  readonly rawNotionalFen: number;
  readonly costBps: number;
  readonly costFen: number;
  readonly cashDeltaFen: number;
  readonly allocationIds: readonly string[];
}

/** One lot row of the projected state. */
export interface E3Lot {
  readonly lotId: string;
  readonly symbol: string;
  readonly sleeve: E3Sleeve;
  readonly owningChainId: string | null;
  readonly acquiredSessionIndex: number;
  readonly settlesAtSessionIndex: number | null;
  readonly qty: number;
  readonly settledQty: number;
  readonly remainingRawBasisFen: number;
  readonly allocatedBuyCostFen: number;
  readonly realizedPnlFen: number;
}

/** One chain row of the projected state. */
export interface E3Chain {
  readonly chainId: string;
  readonly kind: E3ChainKind;
  readonly parentChainId: string | null;
  readonly owningChainId: string;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: E3Sleeve;
  readonly gridLevel: number;
  readonly state: E3ChainState;
  readonly memberLotIds: readonly string[];
  readonly anchorRawFen: number | null;
  readonly executionRealizedPnlFen: number;
  readonly ownedRealizedPnlFen: number;
}

/** One receivable row of the projected state. */
export interface E3Receivable {
  readonly receivableId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
  readonly state: E3ReceivableState;
  readonly createdSessionIndex: number;
  readonly paySessionIndex: number | null;
  readonly pendingSessionIndex: number | null;
  readonly creditedSessionIndex: number | null;
}

/** One liability row of the projected state. */
export interface E3Liability {
  readonly liabilityId: string;
  readonly sourceId: string;
  readonly amountFen: number;
  readonly state: string;
}

/** One applied company action row of the projected state. */
export interface E3AppliedAction {
  readonly actionId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly actionType: string;
  readonly effectiveSessionIndex: number;
  readonly appliedEventId: string;
}

/** One market fact row of the projected state. */
export interface E3MarketFact {
  readonly sessionIndex: number;
  readonly sessionFactSha256: string;
  readonly symbolFactBindings: readonly { readonly symbol: string; readonly factSha256: string }[];
  readonly rawMarksFen: readonly { readonly symbol: string; readonly rawCloseFen: number }[];
  readonly qfqSignalBindings: readonly {
    readonly symbol: string;
    readonly factSha256: string;
    readonly qfqCloseFen: number;
  }[];
  readonly navMarkFactIds: readonly string[];
}

/** One position policy row of the projected state. */
export interface E3PositionPolicy {
  readonly symbol: string;
  readonly lastVerifiedRawCloseFen: number | null;
  readonly signalPeakRawFen: number | null;
  readonly profitTier1Taken: boolean;
  readonly profitTier2Taken: boolean;
  readonly liquidationGeneration: number;
}

/** One risk state row of the projected state. */
export interface E3RiskState {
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

/** One session close row of the projected state. */
export interface E3SessionClose {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly preCloseStateSha256: string;
  readonly priorJournalPrefixSha256: string;
  readonly navFen: number;
  readonly markedCoreFen: number;
  readonly markedTacticalFen: number;
  readonly closedByEventId: string;
}

/** The complete projected economic state of one fixture. */
export interface E3ProjectedState {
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
  readonly orders: readonly E3Order[];
  readonly reservations: readonly E3Reservation[];
  readonly attemptResolutions: readonly E3Resolution[];
  readonly fills: readonly E3Fill[];
  readonly lots: readonly E3Lot[];
  readonly chains: readonly E3Chain[];
  readonly receivables: readonly E3Receivable[];
  readonly liabilities: readonly E3Liability[];
  readonly appliedActions: readonly E3AppliedAction[];
  readonly marketFacts: readonly E3MarketFact[];
  readonly positionPolicies: readonly E3PositionPolicy[];
  readonly riskStates: readonly E3RiskState[];
  readonly sessionCloses: readonly E3SessionClose[];
}

/** The symbol fact of one session. */
export interface E3SymbolFact {
  readonly factId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly observedAt: string;
  readonly effectiveAt: string;
  readonly isSt: boolean;
  readonly isSuspended: boolean;
  readonly grade: string;
  readonly trendValid: boolean;
  readonly rawOpenFen: number;
  readonly rawHighFen: number;
  readonly rawLowFen: number;
  readonly rawCloseFen: number;
  readonly rawVolume: number;
  readonly rawProvenanceId: string;
  readonly qfqOpenFen: number;
  readonly qfqHighFen: number;
  readonly qfqLowFen: number;
  readonly qfqCloseFen: number;
  readonly qfqAtr20Fen: number;
  readonly qfqProvenanceId: string;
  readonly upperLimitFen: number;
  readonly lowerLimitFen: number;
  readonly maxFillQty: number;
}

/** The session fact of one session. */
export interface E3SessionFact {
  readonly factId: string;
  readonly factSha256: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sessionCloseAt: string;
  readonly isCanonicalSession: boolean;
  readonly regime: string;
  readonly breadth20Ppm: number;
  readonly breadth60Ppm: number;
  readonly selectedSymbols: readonly string[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
}

/** The company action fact of one session. */
export interface E3CompanyActionFact {
  readonly factId: string;
  readonly factSha256: string;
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
}

/** One session of one fixture. */
export interface E3Session {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sessionCloseAt: string;
  readonly isCanonicalSession: boolean;
  readonly sessionFact: E3SessionFact;
  readonly symbolFacts: readonly E3SymbolFact[];
  readonly companyActionFacts: readonly E3CompanyActionFact[];
  readonly expectedVectorId: string;
}

/** The opening state of one fixture. */
export interface E3Initialization {
  readonly initialCashFen: number;
  readonly orders: readonly E3Order[];
  readonly reservations: readonly E3Reservation[];
  readonly attemptResolutions: readonly E3Resolution[];
  readonly fills: readonly E3Fill[];
  readonly lots: readonly E3Lot[];
  readonly chains: readonly E3Chain[];
  readonly receivables: readonly E3Receivable[];
  readonly liabilities: readonly E3Liability[];
  readonly appliedActions: readonly E3AppliedAction[];
  readonly positionPolicies: readonly E3PositionPolicy[];
  readonly riskStates: readonly E3RiskState[];
}

/** One sealed fixture of the E3 suite. */
export interface E3Fixture {
  readonly schemaVersion: E3FixtureSchemaVersion;
  readonly fixtureId: string;
  readonly sourceFixturePath: string;
  readonly sourceFixtureSha256: string;
  readonly armId: string;
  readonly cellId: string;
  readonly costSliceId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly initialization: E3Initialization;
  readonly sessions: readonly E3Session[];
}

/** The envelope of one E3 event. */
export interface E3Event {
  readonly schemaVersion: E3EventSchemaVersion;
  readonly eventId: string;
  readonly fixtureId: string;
  readonly sequence: number;
  readonly previousEventSha256: string;
  readonly eventSha256: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly kind: string;
  readonly sourceFactIds: readonly string[];
  readonly payload: Record<string, unknown>;
}

/** One allocation of a committed sell fill. */
export interface E3Allocation {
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

/** One owning chain delta of a committed sell fill. */
export interface E3OwningChainDelta {
  readonly owningChainId: string;
  readonly qty: number;
  readonly basisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
}

/** The lot transform of one company action. */
export interface E3LotTransform {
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

/** The closed schema description of one JSON value. */
export interface E3SchemaNode {
  readonly kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'map' | 'any';
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, E3SchemaNode>>;
  readonly items?: E3SchemaNode;
  readonly nullable?: boolean;
  readonly enum?: readonly (string | number)[];
  readonly const?: string | number | boolean;
  readonly minimum?: number;
  readonly minLength?: number;
  readonly pattern?: string;
  readonly value?: 'string' | 'number' | 'boolean' | 'string[]' | 'number[]';
}
