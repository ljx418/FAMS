/**
 * ELG-E1 — the engine type contracts.
 *
 * Every amount is an INTEGER number of fen. Every quantity is an INTEGER number of
 * shares. Every ratio is an INTEGER number of parts per million until it crosses a
 * declared formula boundary, where it becomes a finite number.
 *
 * The R1 correction of review 41 F6 requires the CLOSED, FLAT event records of contract
 * §9.3: the envelope fields plus the exact kind-specific fields, with no extra field and
 * no nested detail object.
 */

/** The schema version of the E1 artifact envelope. */
export const ELG_E1_SCHEMA_VERSION = 'fams.elg-e1.fixture-engine.v1' as const;

/** The schema version of the fixture bundle. */
export const ELG_E1_FIXTURE_SCHEMA_VERSION = 'fams.elg-e1.fixture-bundle.v1' as const;

/** The strategy identity of the bounded context. */
export const ELG_E1_STRATEGY_ID = 'equity_leader_grid_backtest_v1' as const;

/** The stage identity of every E1 record. */
export const ELG_E1_STAGE_ID = 'ELG-E1' as const;

/** The initial capital of every cohort, in fen. */
export const ELG_E1_INITIAL_CAPITAL_FEN = 10_000_000;

/** The buy lot size, in shares. */
export const ELG_E1_BUY_LOT_SIZE = 100;

/** The minimum sell quantity that is not an odd-lot close, in shares. */
export const ELG_E1_SELL_LOT_SIZE = 100;

/** The cost slices. The cost is an ALL-IN one-way bps of the raw-open notional. */
export const ELG_E1_COST_SLICE_IDS = Object.freeze(['5bp', '20bp', '50bp'] as const);

/** One cost slice identity. */
export type ElgE1CostSliceId = (typeof ELG_E1_COST_SLICE_IDS)[number];

/** The one-way all-in cost of each slice, in basis points. */
export const ELG_E1_COST_SLICE_BPS: Readonly<Record<ElgE1CostSliceId, number>> = Object.freeze({
  '5bp': 5,
  '20bp': 20,
  '50bp': 50,
});

/**
 * The frozen cash-dividend tax reserve.
 *
 * The tax is the EXACT rational 20/100 of the gross receivable. It is never computed
 * from a decimal fraction: `roundHalfUp(gross * 0.2, 100)` would compute 0.2%, not 20%.
 */
export const ELG_E1_DIVIDEND_TAX_NUMERATOR = 20;
export const ELG_E1_DIVIDEND_TAX_DENOMINATOR = 100;

/** The arms of the campaign. */
export const ELG_E1_ARM_IDS = Object.freeze([
  'ELG-R15-CONTROL',
  'ELG-C4-CONTROL',
  'ELG-C4-D3-ATR15',
  'ELG-C4-D4-ATR20',
] as const);

/** One arm identity. */
export type ElgE1ArmId = (typeof ELG_E1_ARM_IDS)[number];

/** The depth profiles of the campaign. */
export const ELG_E1_DEPTH_PROFILE_IDS = Object.freeze(['BASE', 'MODERATE', 'RELAXED'] as const);

/** The duration policies of the campaign. */
export const ELG_E1_DURATION_POLICY_IDS = Object.freeze(['OFF', '30', '60', '90'] as const);

/** The order sides. */
export type ElgE1Side = 'buy' | 'sell';

/** The order types. */
export type ElgE1OrderType =
  | 'MARKETABLE_RAW_OPEN_BUY'
  | 'MARKETABLE_RAW_OPEN_SELL'
  | 'LIMIT_RAW_OPEN_BUY'
  | 'LIMIT_RAW_OPEN_SELL';

/** The sleeves of one symbol position. */
export type ElgE1Sleeve = 'core' | 'tactical';

/**
 * The order states.
 *
 * `BLOCKED` is NEVER an order state: a blocked attempt is an attempt outcome, and a
 * blocked CELL is a cell evidence status.
 */
export type ElgE1OrderState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The attempt outcomes. */
export type ElgE1AttemptOutcome = 'FILLED' | 'PARTIAL' | 'NO_FILL' | 'BLOCKED';

/** The cell evidence statuses. */
export type ElgE1CellEvidenceStatus = 'COMPLETE' | 'BLOCKED_REQUIRED_FACT';

/** The grid levels. */
export type ElgE1GridLevel = 0 | 1 | 2;

/** The chain kinds. */
export type ElgE1ChainKind = 'parent_buy' | 'child_sell' | 'conditional_rebuy';

/** The chain states. */
export type ElgE1ChainState =
  | 'INTENT'
  | 'RESERVED'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** The order intent reasons. */
export type ElgE1OrderReason =
  | 'REBALANCE_BUY'
  | 'REBALANCE_SELL'
  | 'REBALANCE_EXIT'
  | 'HARD_STOP'
  | 'TRAILING_STOP'
  | 'PROFIT_TIER_1'
  | 'PROFIT_TIER_2'
  | 'INVALIDATION'
  | 'GRID_SEED'
  | 'GRID_PARENT'
  | 'GRID_CHILD'
  | 'GRID_REBUY'
  | 'PORTFOLIO_DEPTH_EXIT'
  | 'PORTFOLIO_DURATION_EXIT';

/** The decision priority ranks, in the accepted ER0 order. */
export const ELG_E1_DECISION_PRIORITY_ORDER: readonly ElgE1OrderReason[] = Object.freeze([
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
export function decisionPriorityRank(reason: ElgE1OrderReason): number {
  const index = ELG_E1_DECISION_PRIORITY_ORDER.indexOf(reason);
  return index < 0 ? ELG_E1_DECISION_PRIORITY_ORDER.length : index;
}

/** One per-symbol, per-session FACT of a fixture. */
export interface ElgE1Fact {
  /** the deterministic identity of the fact */
  factId: string;
  symbol: string;
  /** when the provider produced the fact; never later than the decision boundary */
  observedAt: string;
  /** when the fact became true for the market; never later than the decision boundary */
  effectiveAt: string;
  /** the completeness grade of the fact */
  grade: 'A' | 'B' | 'C' | 'U';
  /** the QFQ signal lineage, in fen per share */
  qfqOpenFen: number | null;
  qfqHighFen: number | null;
  qfqLowFen: number | null;
  qfqCloseFen: number | null;
  qfqAtr20Fen: number | null;
  /** the RAW execution lineage, in fen per share */
  rawOpenFen: number | null;
  rawHighFen: number | null;
  rawLowFen: number | null;
  rawCloseFen: number | null;
  rawVolume: number | null;
  /** the explicit fill quantity of the eligible attempt of this session */
  maxFillQty: number | null;
  isSuspended: boolean | null;
  isSt: boolean | null;
  upperLimitFen: number | null;
  lowerLimitFen: number | null;
  /** the provenance identity of the QFQ lineage */
  qfqProvenanceId: string;
  /** the provenance identity of the RAW lineage */
  rawProvenanceId: string;
  /** the trend validity of the symbol for this session */
  trendValid: boolean | null;
}

/** The regime of the accepted ARC-1 signal. */
export type ElgE1Regime = 'strong' | 'riskOn' | 'recovery' | 'riskOff';

/** One canonical session of a fixture. */
export interface ElgE1FixtureSession {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  /** the deterministic identity of the session fact */
  readonly factId: string;
  /** whether the session is a canonical trading session */
  readonly isCanonicalSession: boolean;
  /** the instant of the close of this session, in RFC 3339 */
  readonly sessionCloseAt: string;
  readonly regime: ElgE1Regime;
  readonly breadth20: number | null;
  readonly breadth60: number | null;
  readonly selectedSymbols: readonly string[];
  /** the accepted target weight of every selected symbol, in parts per million */
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly facts: readonly ElgE1Fact[];
}

/** One company action of a fixture. */
export interface ElgE1FixtureCompanyAction {
  /** the deterministic identity of this company-action fact */
  readonly factId: string;
  readonly actionId: string;
  readonly symbol: string;
  readonly actionType: 'CASH_DIVIDEND' | 'STOCK_DIVIDEND' | 'SPLIT';
  /** when the action was announced */
  readonly announcedAt: string;
  readonly recordDate: string | null;
  readonly exDate: string | null;
  readonly payDate: string | null;
  /** the dividend per share, in fen */
  readonly dividendPerShareFen: number | null;
  /** the share factor as an exact rational */
  readonly shareFactorNumerator: number | null;
  readonly shareFactorDenominator: number | null;
}

/** One fixture bundle. */
export interface ElgE1FixtureBundle {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly armId: ElgE1ArmId;
  readonly cellId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: ElgE1CostSliceId;
  readonly description: string;
  readonly initialCapitalFen: number;
  readonly sessions: readonly ElgE1FixtureSession[];
  readonly companyActions: readonly ElgE1FixtureCompanyAction[];
  readonly symbols: readonly string[];
}

/** One lot of a symbol position. */
export interface ElgE1Lot {
  lotId: string;
  symbol: string;
  sleeve: ElgE1Sleeve;
  chainId: string | null;
  qty: number;
  settledQty: number;
  acquiredSessionIndex: number;
  settlesAtSessionIndex: number | null;
  /** the raw cost basis of the lot, in fen */
  rawCostBasisFen: number;
  /** the allocated buy cost of the lot, in fen */
  allocatedBuyCostFen: number;
  /** the qfq signal cost carried by the lot, in fen */
  signalCostFen: number;
  /** the realized P&L of the lot, in fen */
  realizedPnlFen: number;
}

/** One cash reservation. */
export interface ElgE1Reservation {
  reservationId: string;
  orderId: string;
  amountFen: number;
  releasedFen: number;
  state: 'ACTIVE' | 'RELEASED';
  createdAtSessionIndex: number;
  releasedAtSessionIndex: number | null;
  releaseReason: 'fill' | 'cancel' | 'expiry' | null;
}

/** One order record. */
export interface ElgE1Order {
  orderId: string;
  chainId: string | null;
  generation: number;
  symbol: string;
  sleeve: ElgE1Sleeve;
  side: ElgE1Side;
  orderType: ElgE1OrderType;
  requestedQty: number;
  filledQty: number;
  remainingQty: number;
  limitPriceFen: number | null;
  state: ElgE1OrderState;
  reason: ElgE1OrderReason;
  priorityRank: number;
  decisionSessionIndex: number;
  earliestSessionIndex: number;
  attemptNo: number;
  attemptOutcome: ElgE1AttemptOutcome | null;
  attemptReason: string | null;
  reservationId: string | null;
  createdSessionIndex: number;
  terminalSessionIndex: number | null;
  liquidationObligation: boolean;
  /** the amount this order's reservation ACTUALLY released, in fen */
  releasedReservationFen: number;
}

/** One attempt of one order. */
export interface ElgE1Attempt {
  attemptId: string;
  orderId: string;
  attemptNo: number;
  sessionIndex: number;
  sessionDate: string;
  side: ElgE1Side;
  requestedQty: number;
  remainingQty: number;
  maxFillQty: number | null;
  filledQty: number;
  rawOpenFen: number | null;
  outcome: ElgE1AttemptOutcome;
  reason: string | null;
  sequence: number;
}

/** One fill. */
export interface ElgE1Fill {
  fillId: string;
  orderId: string;
  chainId: string | null;
  symbol: string;
  sleeve: ElgE1Sleeve;
  side: ElgE1Side;
  qty: number;
  rawOpenFen: number;
  rawNotionalFen: number;
  costBps: number;
  costFen: number;
  cashDeltaFen: number;
  boundLotIds: string[];
  /** the allocated parent basis consumed by this fill, in fen */
  allocatedBasisFen: number;
  /** the realized P&L of this fill, in fen */
  realizedPnlFen: number;
  sessionIndex: number;
  sequence: number;
}

/** One order chain. */
export interface ElgE1Chain {
  chainId: string;
  symbol: string;
  gridLevel: ElgE1GridLevel;
  generation: number;
  kind: ElgE1ChainKind;
  state: ElgE1ChainState;
  /** the chain this chain descends from; it is INTERNAL and it is not published */
  parentChainId: string | null;
  /** the order that CREATED this chain */
  parentOrderId: string | null;
  childOrderId: string | null;
  rebuyOrderId: string | null;
  boundLotIds: string[];
  anchorRawFen: number | null;
  realizedPnlFen: number;
  /** the exact parent basis of the chain, in fen */
  parentBasisFen: number;
  /** the cumulative raw fill notional of the chain, in fen */
  parentNotionalFen: number;
  parentFilledQty: number;
  /** the cumulative quantity the chain SOLD, in shares */
  soldQty: number;
  /** the child sell limit of the chain, in fen */
  childSellLimitFen: number | null;
  /** the parent buy limit of the chain, in fen */
  parentBuyLimitFen: number | null;
}

/** One receivable. */
export interface ElgE1Receivable {
  receivableId: string;
  symbol: string;
  actionId: string;
  grossFen: number;
  taxFen: number;
  netFen: number;
  state: 'OPEN' | 'PENDING_CASH_CREDIT' | 'CREDITED';
  exSessionIndex: number;
  paySessionIndex: number | null;
}

/** The account ledger state. */
export interface ElgE1AccountState {
  availableCashFen: number;
  reservedCashFen: number;
  pendingCashCreditFen: number;
  receivablesNetFen: number;
  liabilitiesFen: number;
  lots: ElgE1Lot[];
  reservations: ElgE1Reservation[];
  orders: ElgE1Order[];
  chains: ElgE1Chain[];
  attempts: ElgE1Attempt[];
  fills: ElgE1Fill[];
  receivables: ElgE1Receivable[];
  appliedActionIds: string[];
  /** the fact digest of every applied company action, for the idempotency and conflict rules */
  appliedActionDigests: Record<string, string>;
  entitlements: Record<string, number>;
  navFen: number;
  coreMarketValueFen: number;
  tacticalMarketValueFen: number;
}

/** The risk state of the account. */
export interface ElgE1RiskState {
  reportingPeakFen: number;
  localPolicyPeakFen: number;
  accountDrawdown: number;
  globalDrawdown: number;
  localRiskScale: number;
  globalRiskScale: number;
  globalState: 'NORMAL' | 'DEFENSIVE' | 'REBUILD';
  localState: 'LOCAL_NORMAL' | 'LOCAL_BRAKE_SCALED' | 'EXIT_PENDING' | 'DURATION_RECOVERY_HOLD';
  recoveryCounter: number;
  recovering: boolean;
  rebuildCounter: number;
  cooldownUntilSessionIndex: number;
  durationCounter: number;
  durationPolicyLimit: number | null;
  targetExposureRatio: number;
  triggerKind: string;
  triggerPriorityRank: number;
}

/** The envelope of every engine event. */
export interface ElgE1EventEnvelope {
  schemaVersion: string;
  strategyId: string;
  stageId: string;
  fixtureId: string;
  armId: string;
  cellId: string;
  eventId: string;
  sessionIndex: number;
  sessionDate: string;
  sequence: number;
  kind: string;
  /** the exact facts this event was derived from */
  sourceFactIds: string[];
}

/** The RISK_DECISION event. */
export interface ElgE1RiskDecisionEvent extends ElgE1EventEnvelope {
  kind: 'RISK_DECISION';
  priorCloseNavFen: number;
  reportingPeakFen: number;
  localPolicyPeakFen: number;
  accountDrawdown: number;
  globalDrawdown: number;
  localRiskScale: number;
  globalRiskScale: number;
  targetExposureRatio: number;
  localState: string;
  globalState: string;
  durationCounter: number;
  cooldownUntilIndex: number | null;
  triggerKind: string;
  priorityRank: number;
}

/** The ORDER_INTENT event. */
export interface ElgE1OrderIntentEvent extends ElgE1EventEnvelope {
  kind: 'ORDER_INTENT';
  orderId: string;
  chainId: string | null;
  generation: number;
  symbol: string;
  sleeve: string;
  side: string;
  orderType: string;
  requestedQty: number;
  limitPriceFen: number | null;
  reason: string;
  earliestSessionIndex: number;
}

/** The RESERVATION event. */
export interface ElgE1ReservationEvent extends ElgE1EventEnvelope {
  kind: 'RESERVATION';
  reservationId: string;
  orderId: string;
  amountFen: number;
  state: string;
  releasedFen: number;
}

/** The ATTEMPT event. */
export interface ElgE1AttemptEvent extends ElgE1EventEnvelope {
  kind: 'ATTEMPT';
  attemptId: string;
  orderId: string;
  attemptNo: number;
  outcome: string;
  reason: string | null;
  requestedQty: number;
  remainingQty: number;
  maxFillQty: number | null;
  filledQty: number;
  rawOpenFen: number | null;
}

/**
 * The FILL event.
 *
 * The fields are EXACTLY the contract §9.3 fields. The allocated parent basis and the
 * realized P&L of the fill are NOT event fields: they are recomputed independently by the
 * verifier from the bound lot ids and are recorded in the state snapshot of the lots and
 * the chains.
 */
export interface ElgE1FillEvent extends ElgE1EventEnvelope {
  kind: 'FILL';
  fillId: string;
  orderId: string;
  chainId: string | null;
  symbol: string;
  sleeve: string;
  side: string;
  qty: number;
  rawOpenFen: number;
  rawNotionalFen: number;
  costBps: number;
  costFen: number;
  cashDeltaFen: number;
  boundLotIds: string[];
}

/** The ORDER_TERMINAL event. */
export interface ElgE1OrderTerminalEvent extends ElgE1EventEnvelope {
  kind: 'ORDER_TERMINAL';
  orderId: string;
  terminalState: string;
  filledQty: number;
  expiredOrCancelledQty: number;
  releasedReservationFen: number;
}

/** The COMPANY_ACTION event. */
export interface ElgE1CompanyActionEvent extends ElgE1EventEnvelope {
  kind: 'COMPANY_ACTION';
  actionId: string;
  symbol: string;
  actionType: string;
  entitlementQty: number;
  shareFactorNumerator: number | null;
  shareFactorDenominator: number | null;
  dividendPerShareFen: number | null;
  grossReceivableFen: number | null;
  taxLiabilityFen: number | null;
  netReceivableFen: number | null;
  state: string;
}

/** The SETTLEMENT event. */
export interface ElgE1SettlementEvent extends ElgE1EventEnvelope {
  kind: 'SETTLEMENT';
  symbol: string | null;
  lotId: string | null;
  receivableId: string | null;
  settlementType: string;
  qty: number | null;
  amountFen: number | null;
}

/** The NAV event. */
export interface ElgE1NavEvent extends ElgE1EventEnvelope {
  kind: 'NAV';
  availableCashFen: number;
  reservedCashFen: number;
  pendingCashCreditFen: number;
  receivablesNetFen: number;
  liabilitiesFen: number;
  coreMarketValueFen: number;
  tacticalMarketValueFen: number;
  navFen: number;
  rawMarks: Record<string, number>;
}

/** The drawdown episode event emitted after the session replay is complete. */
export interface ElgE1EpisodeEvent extends ElgE1EventEnvelope {
  kind: 'EPISODE';
  episodeId: string;
  peakSessionIndex: number;
  troughSessionIndex: number;
  recoverySessionIndex: number | null;
  peakValue: number;
  troughValue: number;
  recoveryValue: number | null;
  canonicalSessions: number;
  censored: boolean;
}

/** Every engine event. */
export type ElgE1Event =
  | ElgE1RiskDecisionEvent
  | ElgE1OrderIntentEvent
  | ElgE1ReservationEvent
  | ElgE1AttemptEvent
  | ElgE1FillEvent
  | ElgE1OrderTerminalEvent
  | ElgE1CompanyActionEvent
  | ElgE1SettlementEvent
  | ElgE1NavEvent
  | ElgE1EpisodeEvent;

/** The complete engine state after a session. */
export interface ElgE1EngineState {
  fixtureId: string;
  armId: string;
  cellId: string;
  sessionIndex: number;
  account: ElgE1AccountState;
  risk: ElgE1RiskState;
  events: ElgE1Event[];
  sequence: number;
  blockedFactCount: number;
  liquidationGenerations: Record<string, number>;
  lastVerifiedRawCloseFen: Record<string, number>;
  signalPeakFen: Record<string, number>;
  tier20Filled: Record<string, boolean>;
  tier35Filled: Record<string, boolean>;
}

/**
 * The authority of the attempt.
 *
 * The R1 seal carries the FULL authority: the stage, the attempt, the owner, the window
 * and the exact digests of the contract, the prompt, the activation receipt, the review and
 * the checkpoint state, plus the preserved C0 identities.
 */
export interface ElgE1Authority {
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly implementationWindow: string;
  readonly contractSha256: string;
  readonly promptSha256: string;
  readonly activationReceiptSha256: string;
  readonly reviewSha256: string;
  readonly checkpointState: string;
  readonly c0Preserved: {
    readonly payloadTreeHash: string;
    readonly sha256SumsSha256: string;
    readonly sealSha256: string;
    readonly reservationSha256: string;
  };
}

/**
 * The execution permissions of every E1 artifact.
 *
 * They are all FALSE: an E1 order record is a research ledger record and can never be
 * translated into a broker order, a capital allocation or a live capability.
 */
export const ELG_E1_PERMISSIONS = Object.freeze({
  canCreateOrder: false,
  orderCreateAllowed: false,
  autoTradeUnlocked: false,
  formalTradingUnlocked: false,
  liveStrategyActivated: false,
  manualPlanningEligibility: false,
  frontendIntegrated: false,
  mcpIntegrated: false,
  schedulerAllowed: false,
  capitalDeploymentAllowed: false,
  networkAcquisitionAllowed: false,
  performanceCalculationAllowed: false,
  productionAccessAllowed: false,
  deploymentAllowed: false,
  historicalPerformanceClaimed: false,
});
