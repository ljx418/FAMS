/**
 * ELG-E2 — the verifier's own closed contracts.
 *
 * These declarations are structurally identical to the producer's contracts, but they are a
 * separate source: the verifier never imports `engine-v2`. The source guard proves the two
 * closures are disjoint, and this file is the proof on the verifier side.
 */

/** The verifier's view of one sealed symbol fact. */
export interface VSymbolFact {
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

/** The verifier's view of one sealed company-action fact. */
export interface VCompanyActionFact {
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

/** The verifier's view of the sealed session fact. */
export interface VSessionFact {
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

/** The verifier's view of one session. */
export interface VSession {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly isCanonicalSession: boolean;
  readonly sessionCloseAt: string;
  readonly sessionFact: VSessionFact;
  readonly symbolFacts: readonly VSymbolFact[];
  readonly companyActionFacts: readonly VCompanyActionFact[];
  readonly expectedVectorId: string;
}

/** The verifier's view of the initialization. */
export interface VInitialization {
  readonly initialCashFen: number;
  readonly orders: readonly VOrder[];
  readonly reservations: readonly VReservation[];
  readonly attempts: readonly VAttempt[];
  readonly fills: readonly VFill[];
  readonly lots: readonly VLot[];
  readonly chains: readonly VChain[];
  readonly receivables: readonly VReceivable[];
  readonly liabilities: readonly VLiability[];
  readonly appliedActions: readonly VAppliedAction[];
  readonly positionPolicies: readonly VPositionPolicy[];
  readonly riskStates: readonly VRiskState[];
}

/** The verifier's view of one fixture. */
export interface VFixture {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly sourceFixturePath: string;
  readonly sourceFixtureSha256: string;
  readonly armId: string;
  readonly cellId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: string;
  readonly initialization: VInitialization;
  readonly sessions: readonly VSession[];
}

/** The verifier's view of one order row. */
export interface VOrder {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly reason: string;
  readonly requestedQty: number;
  readonly filledQty: number;
  readonly remainingQty: number;
  readonly limitPriceFen: number | null;
  readonly createdSessionIndex: number;
  readonly earliestSessionIndex: number;
  readonly state: string;
}

/** The verifier's view of one reservation row. */
export interface VReservation {
  readonly reservationId: string;
  readonly orderId: string;
  readonly initialAmountFen: number;
  readonly remainingAmountFen: number;
  readonly state: string;
}

/** The verifier's view of one attempt row. */
export interface VAttempt {
  readonly attemptId: string;
  readonly orderId: string;
  readonly attemptNo: number;
  readonly sessionIndex: number;
  readonly outcome: string;
  readonly reasonCode: string | null;
  readonly requestedQty: number;
  readonly remainingBeforeQty: number;
  readonly maxFillQty: number | null;
  readonly filledQty: number;
  readonly rawOpenFen: number | null;
}

/** The verifier's view of one fill row. */
export interface VFill {
  readonly fillId: string;
  readonly orderId: string;
  readonly declaredChainId: string | null;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly rawOpenFen: number;
  readonly rawNotionalFen: number;
  readonly costBps: number;
  readonly costFen: number;
  readonly cashDeltaFen: number;
  readonly allocationIds: readonly string[];
}

/** The verifier's view of one lot row. */
export interface VLot {
  readonly lotId: string;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly owningChainId: string | null;
  readonly acquiredSessionIndex: number;
  readonly settlesAtSessionIndex: number | null;
  readonly qty: number;
  readonly settledQty: number;
  readonly remainingRawBasisFen: number;
  readonly allocatedBuyCostFen: number;
  readonly realizedPnlFen: number;
}

/** The verifier's view of one chain row. */
export interface VChain {
  readonly chainId: string;
  readonly kind: 'parent_buy' | 'child_sell' | 'conditional_rebuy';
  readonly parentChainId: string | null;
  readonly owningChainId: string;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly gridLevel: number;
  readonly state: string;
  readonly memberLotIds: readonly string[];
  readonly anchorRawFen: number | null;
  readonly executionRealizedPnlFen: number;
  readonly ownedRealizedPnlFen: number;
}

/** The verifier's view of one receivable row. */
export interface VReceivable {
  readonly receivableId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
  readonly state: 'RECEIVABLE' | 'PENDING_CREDIT' | 'CREDITED';
  readonly createdSessionIndex: number;
  readonly paySessionIndex: number | null;
  readonly pendingSessionIndex: number | null;
  readonly creditedSessionIndex: number | null;
}

/** The verifier's view of one liability row. */
export interface VLiability {
  readonly liabilityId: string;
  readonly sourceId: string;
  readonly amountFen: number;
  readonly state: string;
}

/** The verifier's view of one applied-action row. */
export interface VAppliedAction {
  readonly actionId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly actionType: string;
  readonly effectiveSessionIndex: number;
  readonly appliedEventId: string;
}

/** The verifier's view of one market-facts row. */
export interface VMarketFacts {
  readonly sessionIndex: number;
  readonly sessionFactSha256: string;
  readonly symbolFactBindings: readonly { readonly symbol: string; readonly factSha256: string }[];
  readonly rawMarksFen: readonly { readonly symbol: string; readonly rawCloseFen: number }[];
  readonly qfqSignalBindings: readonly { readonly symbol: string; readonly qfqCloseFen: number }[];
  readonly navMarkFactIds: readonly string[];
}

/** The verifier's view of one position-policy row. */
export interface VPositionPolicy {
  readonly symbol: string;
  readonly lastVerifiedRawCloseFen: number | null;
  readonly signalPeakRawFen: number | null;
  readonly profitTier1Taken: boolean;
  readonly profitTier2Taken: boolean;
  readonly liquidationGeneration: number;
}

/** The verifier's view of one risk-state row. */
export interface VRiskState {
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

/** The verifier's view of one session-close row. */
export interface VSessionClose {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly preCloseStateSha256: string;
  readonly priorJournalPrefixSha256: string;
  readonly navFen: number;
  readonly markedCoreFen: number;
  readonly markedTacticalFen: number;
  readonly closedByEventId: string;
}

/** The verifier's view of the complete projected state. */
export interface VProjectedState {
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
  readonly orders: readonly VOrder[];
  readonly reservations: readonly VReservation[];
  readonly attempts: readonly VAttempt[];
  readonly fills: readonly VFill[];
  readonly lots: readonly VLot[];
  readonly chains: readonly VChain[];
  readonly receivables: readonly VReceivable[];
  readonly liabilities: readonly VLiability[];
  readonly appliedActions: readonly VAppliedAction[];
  readonly marketFacts: readonly VMarketFacts[];
  readonly positionPolicies: readonly VPositionPolicy[];
  readonly riskStates: readonly VRiskState[];
  readonly sessionCloses: readonly VSessionClose[];
}

/** The verifier's view of one journal event. */
export interface VEvent {
  readonly schemaVersion: string;
  readonly eventId: string;
  readonly fixtureId: string;
  readonly sequence: number;
  readonly previousEventSha256: string;
  readonly eventSha256: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly kind: string;
  readonly sourceFactIds: readonly string[];
  readonly payload: Readonly<Record<string, unknown>>;
}

/** The verifier's view of one allocation of a sell fill. */
export interface VAllocation {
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

/** The verifier's view of one owning-chain delta. */
export interface VOwningChainDelta {
  readonly owningChainId: string;
  readonly qty: number;
  readonly basisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
}

/** The verifier's view of one lot transform. */
export interface VLotTransform {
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
