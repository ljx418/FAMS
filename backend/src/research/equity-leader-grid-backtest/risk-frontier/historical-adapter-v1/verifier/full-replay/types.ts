/** PHASE41 independent replay fork. Origin verifier-v3/types.ts SHA256 1b3e9442d10a6ecaa676c4d6dd08d2b347b1229014164ac1319bfeea5ca1f80c.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the verifier's own structural interfaces.
 *
 * This module belongs to the VERIFIER closure. It declares structural TypeScript interfaces
 * ONLY: no defaulting, no normalization, no proposal, no allocation, no fee, no rounding,
 * no lifecycle, no transition, no reducer, no projector, no expected-event, no state digest
 * and no decision function may live here.
 *
 * The shapes MIRROR the closed rows of contract 92 §4 and §5 and contract 70 §6, but they
 * are declared INDEPENDENTLY: the verifier never borrows a producer type, so a change of
 * the producer's declarations can never silently change the verifier's expectations.
 */

/** The schema version of an E3 fixture. */
export type V3FixtureSchemaVersion = 'fams.elg-e3.fixture.v1';

/** The schema version of an E3 event envelope. */
export type V3EventSchemaVersion = 'fams.elg-e3.event.v1';

/** The schema version of an E3 projected state. */
export type V3ProjectedStateSchemaVersion = 'fams.elg-e3.projected-state.v1';

/** The accounting sleeve of one symbol position. */
export type V3Sleeve = 'core' | 'tactical';

/** The side of one order. */
export type V3Side = 'buy' | 'sell';

/** The frozen order state machine of contract 36 §7.4. */
export type V3OrderState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The frozen chain kinds of contract 70 §9. */
export type V3ChainKind = 'parent_buy' | 'child_sell' | 'conditional_rebuy';

/** The frozen reservation states. */
export type V3ReservationState = 'ACTIVE' | 'RELEASED';

/** The frozen receivable states. */
export type V3ReceivableState = 'RECEIVABLE' | 'PENDING_CREDIT' | 'CREDITED';

/** The frozen chain states. */
export type V3ChainState = 'INTENT' | 'OPEN' | 'FILLED' | 'EXPIRED' | 'CANCELLED';

/** The two exclusive resolution kinds of contract 92 §5. */
export type V3ResolutionKind = 'NO_FILL_TERMINATED' | 'FILL_COMMITTED';

/**
 * The four frozen ATOMIC-OUTCOME reason codes of contract 92 §4.
 *
 * A market block carries a market-block code instead; the two sets are disjoint.
 */
export type V3AtomicReasonCode =
  | 'ZERO_PROPOSAL'
  | 'FUNDING_INSUFFICIENT'
  | 'ALLOCATION_INSUFFICIENT'
  | 'PROPOSAL_ACCEPTED';

/** The frozen market-block reason codes of contract 36 §7.4. */
export type V3MarketBlockReasonCode =
  | 'UNKNOWN_FACT'
  | 'SUSPENDED'
  | 'NO_MARKET'
  | 'NO_LIQUIDITY'
  | 'NO_RESERVATION'
  | 'PRICE_LIMIT_UNKNOWN'
  | 'LIMIT_UP'
  | 'LIMIT_DOWN'
  | 'ABOVE_LIMIT'
  | 'BELOW_LIMIT';

/** Every reason code that a resolution row may carry. */
export type V3ReasonCode = V3AtomicReasonCode | V3MarketBlockReasonCode;

/** The frozen order reasons of contract 36 §7.4 and §7.5. */
export type V3OrderReason =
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

/** One order row of the projected state. */
export interface V3Order {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: V3Sleeve;
  readonly side: V3Side;
  readonly orderType: string;
  readonly reason: V3OrderReason;
  readonly requestedQty: number;
  readonly filledQty: number;
  readonly remainingQty: number;
  readonly limitPriceFen: number | null;
  readonly createdSessionIndex: number;
  readonly earliestSessionIndex: number;
  readonly state: V3OrderState;
}

/** One reservation row of the projected state. */
export interface V3Reservation {
  readonly reservationId: string;
  readonly orderId: string;
  readonly initialAmountFen: number;
  readonly remainingAmountFen: number;
  readonly state: V3ReservationState;
}

/** One resolution row of the projected state. */
export interface V3Resolution {
  readonly resolutionId: string;
  readonly orderId: string;
  readonly attemptNo: number;
  readonly sessionIndex: number;
  readonly kind: V3ResolutionKind;
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly reasonCode: V3ReasonCode;
  readonly fillId: string | null;
}

/** One fill row of the projected state. */
export interface V3Fill {
  readonly fillId: string;
  readonly orderId: string;
  readonly declaredChainId: string | null;
  readonly symbol: string;
  readonly sleeve: V3Sleeve;
  readonly side: V3Side;
  readonly qty: number;
  readonly rawOpenFen: number;
  readonly rawNotionalFen: number;
  readonly costBps: number;
  readonly costFen: number;
  readonly cashDeltaFen: number;
  readonly allocationIds: readonly string[];
}

/** One lot row of the projected state. */
export interface V3Lot {
  readonly lotId: string;
  readonly symbol: string;
  readonly sleeve: V3Sleeve;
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
export interface V3Chain {
  readonly chainId: string;
  readonly kind: V3ChainKind;
  readonly parentChainId: string | null;
  readonly owningChainId: string;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: V3Sleeve;
  readonly gridLevel: number;
  readonly state: V3ChainState;
  readonly memberLotIds: readonly string[];
  readonly anchorRawFen: number | null;
  readonly executionRealizedPnlFen: number;
  readonly ownedRealizedPnlFen: number;
}

/** One receivable row of the projected state. */
export interface V3Receivable {
  readonly receivableId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
  readonly state: V3ReceivableState;
  readonly createdSessionIndex: number;
  readonly paySessionIndex: number | null;
  readonly pendingSessionIndex: number | null;
  readonly creditedSessionIndex: number | null;
}

/** One liability row of the projected state. */
export interface V3Liability {
  readonly liabilityId: string;
  readonly sourceId: string;
  readonly amountFen: number;
  readonly state: string;
}

/** One applied company action row of the projected state. */
export interface V3AppliedAction {
  readonly actionId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly actionType: string;
  readonly effectiveSessionIndex: number;
  readonly appliedEventId: string;
}

/** One market fact row of the projected state. */
export interface V3MarketFact {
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
export interface V3PositionPolicy {
  readonly symbol: string;
  readonly lastVerifiedRawCloseFen: number | null;
  readonly signalPeakRawFen: number | null;
  readonly profitTier1Taken: boolean;
  readonly profitTier2Taken: boolean;
  readonly liquidationGeneration: number;
}

/** One risk state row of the projected state. */
export interface V3RiskState {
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
export interface V3SessionClose {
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
export interface V3ProjectedState {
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
  readonly orders: readonly V3Order[];
  readonly reservations: readonly V3Reservation[];
  readonly attemptResolutions: readonly V3Resolution[];
  readonly fills: readonly V3Fill[];
  readonly lots: readonly V3Lot[];
  readonly chains: readonly V3Chain[];
  readonly receivables: readonly V3Receivable[];
  readonly liabilities: readonly V3Liability[];
  readonly appliedActions: readonly V3AppliedAction[];
  readonly marketFacts: readonly V3MarketFact[];
  readonly positionPolicies: readonly V3PositionPolicy[];
  readonly riskStates: readonly V3RiskState[];
  readonly sessionCloses: readonly V3SessionClose[];
}

/** The symbol fact of one session. */
export interface V3SymbolFact {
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
export interface V3SessionFact {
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
export interface V3CompanyActionFact {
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
export interface V3Session {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sessionCloseAt: string;
  readonly isCanonicalSession: boolean;
  readonly sessionFact: V3SessionFact;
  readonly symbolFacts: readonly V3SymbolFact[];
  readonly companyActionFacts: readonly V3CompanyActionFact[];
  readonly expectedVectorId: string;
}

/** The opening state of one fixture. */
export interface V3Initialization {
  readonly initialCashFen: number;
  readonly orders: readonly V3Order[];
  readonly reservations: readonly V3Reservation[];
  readonly attemptResolutions: readonly V3Resolution[];
  readonly fills: readonly V3Fill[];
  readonly lots: readonly V3Lot[];
  readonly chains: readonly V3Chain[];
  readonly receivables: readonly V3Receivable[];
  readonly liabilities: readonly V3Liability[];
  readonly appliedActions: readonly V3AppliedAction[];
  readonly positionPolicies: readonly V3PositionPolicy[];
  readonly riskStates: readonly V3RiskState[];
}

/** One sealed fixture of the E3 suite. */
export interface V3Fixture {
  readonly quantityRulesBySession?: Readonly<Record<number, Readonly<Record<string, V3QuantityRule>>>>;
  readonly schemaVersion: V3FixtureSchemaVersion;
  readonly fixtureId: string;
  readonly sourceFixturePath: string;
  readonly sourceFixtureSha256: string;
  readonly armId: string;
  readonly cellId: string;
  readonly costSliceId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly initialization: V3Initialization;
  readonly sessions: readonly V3Session[];
}

/** Sealed date-rule values only. The verifier owns all legality/rounding decisions. */
export interface V3QuantityRule {
  readonly minBuyQty: number;
  readonly buyQtyStep: number;
  readonly minSellQty: number;
  readonly sellQtyStep: number;
  readonly oddLotSellPolicy: string;
  readonly tickSizeFen: number;
  readonly priceLimitMode: string;
}

/** The envelope of one E3 event. */
export interface V3Event {
  readonly schemaVersion: V3EventSchemaVersion;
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
export interface V3Allocation {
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

/** One owning-chain delta of a committed sell fill. */
export interface V3OwningChainDelta {
  readonly owningChainId: string;
  readonly qty: number;
  readonly basisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
}

/** The lot transform of one company action. */
export interface V3LotTransform {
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

/** One verification check of the verifier. */
export interface V3Check {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}
