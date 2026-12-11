/** PHASE41 independent replay fork. Origin verifier-v3/schemas.ts SHA256 aa1a139729df7c7081b66fb5e258640fabfa715b40e7545eeb9f661abc9e46b5.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the VERIFIER's own closed JSON-schema declarations and validator.
 *
 * The verifier owns its schema declarations: it NEVER imports `shared-v3/schemas.js`. Every
 * object of this module is CLOSED, so an unknown key is a failure and a missing key is a
 * failure. The nullable fields are explicit and the integers are safe base-10 integers.
 *
 * The declarations cover the fixture, the event envelope, every event payload kind, the
 * projected state, the root artifact, the final-state and session-state bundles, the
 * verification report, the falsification matrix, the resolution matrix and its coverage, the
 * dual-root report, the legacy regression, the command evidence, the candidate report, the
 * engine contract, the input manifest, the source closures and the fixture manifest.
 */

/** The closed schema description of one JSON value. */
export interface V3SchemaNode {
  readonly kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'map' | 'any';
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, V3SchemaNode>>;
  readonly items?: V3SchemaNode;
  readonly nullable?: boolean;
  readonly enum?: readonly string[];
  readonly minimum?: number;
  readonly minLength?: number;
  readonly pattern?: string;
  readonly value?: 'string' | 'number' | 'boolean' | 'string[]' | 'number[]';
}

/** The result of one closed-schema validation. */
export interface V3SchemaResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

/** A closed text node. */
const TEXT: V3SchemaNode = Object.freeze({ kind: 'string' });

/** A closed integer node. */
const INTEGER: V3SchemaNode = Object.freeze({ kind: 'number' });

/** A closed boolean node. */
const FLAG: V3SchemaNode = Object.freeze({ kind: 'boolean' });

/** A closed array of texts. */
const TEXT_ARRAY: V3SchemaNode = Object.freeze({
  kind: 'array',
  items: Object.freeze({ kind: 'string' }),
});

/** A closed array of integers. */
const INTEGER_ARRAY: V3SchemaNode = Object.freeze({
  kind: 'array',
  items: Object.freeze({ kind: 'number' }),
});

/** A closed map of texts. */
const TEXT_MAP: V3SchemaNode = Object.freeze({ kind: 'map', value: 'string' });

/** A closed map of integers. */
const NUMBER_MAP: V3SchemaNode = Object.freeze({ kind: 'map', value: 'number' });

/** A closed map of booleans. */
const BOOLEAN_MAP: V3SchemaNode = Object.freeze({ kind: 'map', value: 'boolean' });

/** A nullable closed text node. */
const NULLABLE_TEXT: V3SchemaNode = Object.freeze({ kind: 'string', nullable: true });

/** A nullable closed integer node. */
const NULLABLE_INTEGER: V3SchemaNode = Object.freeze({ kind: 'number', nullable: true });

/** Build a closed object node. */
function obj(
  properties: Readonly<Record<string, V3SchemaNode>>,
  required?: readonly string[],
): V3SchemaNode {
  return Object.freeze({
    kind: 'object' as const,
    required: required ?? Object.keys(properties),
    properties: Object.freeze(properties),
  });
}

/** Build a closed array node. */
function arr(items: V3SchemaNode): V3SchemaNode {
  return Object.freeze({ kind: 'array' as const, items: Object.freeze(items) });
}

// ===========================================================================================
// The closed rows
// ===========================================================================================

/** The closed order row. */
export const V3_ORDER_SCHEMA: V3SchemaNode = obj({
  orderId: TEXT,
  chainId: NULLABLE_TEXT,
  generation: INTEGER,
  symbol: TEXT,
  sleeve: TEXT,
  side: TEXT,
  orderType: TEXT,
  reason: TEXT,
  requestedQty: INTEGER,
  filledQty: INTEGER,
  remainingQty: INTEGER,
  limitPriceFen: NULLABLE_INTEGER,
  createdSessionIndex: INTEGER,
  earliestSessionIndex: INTEGER,
  state: TEXT,
});

/** The closed reservation row. */
export const V3_RESERVATION_SCHEMA: V3SchemaNode = obj({
  reservationId: TEXT,
  orderId: TEXT,
  initialAmountFen: INTEGER,
  remainingAmountFen: INTEGER,
  state: TEXT,
});

/** The closed resolution row. */
export const V3_RESOLUTION_SCHEMA: V3SchemaNode = obj({
  resolutionId: TEXT,
  orderId: TEXT,
  attemptNo: INTEGER,
  sessionIndex: INTEGER,
  kind: TEXT,
  proposedQty: INTEGER,
  rawOpenFen: NULLABLE_INTEGER,
  maxFillQty: NULLABLE_INTEGER,
  reasonCode: TEXT,
  fillId: NULLABLE_TEXT,
});

/** The closed fill row. */
export const V3_FILL_SCHEMA: V3SchemaNode = obj({
  fillId: TEXT,
  orderId: TEXT,
  declaredChainId: NULLABLE_TEXT,
  symbol: TEXT,
  sleeve: TEXT,
  side: TEXT,
  qty: INTEGER,
  rawOpenFen: INTEGER,
  rawNotionalFen: INTEGER,
  costBps: INTEGER,
  costFen: INTEGER,
  cashDeltaFen: INTEGER,
  allocationIds: TEXT_ARRAY,
});

/** The closed lot row. */
export const V3_LOT_SCHEMA: V3SchemaNode = obj({
  lotId: TEXT,
  symbol: TEXT,
  sleeve: TEXT,
  owningChainId: NULLABLE_TEXT,
  acquiredSessionIndex: INTEGER,
  settlesAtSessionIndex: NULLABLE_INTEGER,
  qty: INTEGER,
  settledQty: INTEGER,
  remainingRawBasisFen: INTEGER,
  allocatedBuyCostFen: INTEGER,
  realizedPnlFen: INTEGER,
});

/** The closed chain row. */
export const V3_CHAIN_SCHEMA: V3SchemaNode = obj({
  chainId: TEXT,
  kind: TEXT,
  parentChainId: NULLABLE_TEXT,
  owningChainId: TEXT,
  generation: INTEGER,
  symbol: TEXT,
  sleeve: TEXT,
  gridLevel: INTEGER,
  state: TEXT,
  memberLotIds: TEXT_ARRAY,
  anchorRawFen: NULLABLE_INTEGER,
  executionRealizedPnlFen: INTEGER,
  ownedRealizedPnlFen: INTEGER,
});

/** The closed receivable row. */
export const V3_RECEIVABLE_SCHEMA: V3SchemaNode = obj({
  receivableId: TEXT,
  actionId: TEXT,
  symbol: TEXT,
  grossFen: INTEGER,
  taxFen: INTEGER,
  netFen: INTEGER,
  state: TEXT,
  createdSessionIndex: INTEGER,
  paySessionIndex: NULLABLE_INTEGER,
  pendingSessionIndex: NULLABLE_INTEGER,
  creditedSessionIndex: NULLABLE_INTEGER,
});

/** The closed liability row. */
export const V3_LIABILITY_SCHEMA: V3SchemaNode = obj({
  liabilityId: TEXT,
  sourceId: TEXT,
  amountFen: INTEGER,
  state: TEXT,
});

/** The closed applied-action row. */
export const V3_APPLIED_ACTION_SCHEMA: V3SchemaNode = obj({
  actionId: TEXT,
  factSha256: TEXT,
  symbol: TEXT,
  actionType: TEXT,
  effectiveSessionIndex: INTEGER,
  appliedEventId: TEXT,
});

/** The closed market-fact row. */
export const V3_MARKET_FACT_SCHEMA: V3SchemaNode = obj({
  sessionIndex: INTEGER,
  sessionFactSha256: TEXT,
  symbolFactBindings: arr(
    obj({ symbol: TEXT, factSha256: TEXT }),
  ),
  rawMarksFen: arr(obj({ symbol: TEXT, rawCloseFen: INTEGER })),
  qfqSignalBindings: arr(obj({ symbol: TEXT, factSha256: TEXT, qfqCloseFen: INTEGER })),
  navMarkFactIds: TEXT_ARRAY,
});

/** The closed position-policy row. */
export const V3_POSITION_POLICY_SCHEMA: V3SchemaNode = obj({
  symbol: TEXT,
  lastVerifiedRawCloseFen: NULLABLE_INTEGER,
  signalPeakRawFen: NULLABLE_INTEGER,
  profitTier1Taken: FLAG,
  profitTier2Taken: FLAG,
  liquidationGeneration: INTEGER,
});

/** The closed risk-state row. */
export const V3_RISK_STATE_SCHEMA: V3SchemaNode = obj({
  scopeId: TEXT,
  localOrGlobal: TEXT,
  state: TEXT,
  reportingPeakFen: INTEGER,
  policyPeakFen: INTEGER,
  drawdownPpm: INTEGER,
  durationCounter: INTEGER,
  cooldownUntilIndex: NULLABLE_INTEGER,
  recoveryCounter: INTEGER,
  targetExposurePpm: INTEGER,
  scalePpm: INTEGER,
});

/** The closed session-close row. */
export const V3_SESSION_CLOSE_SCHEMA: V3SchemaNode = obj({
  sessionIndex: INTEGER,
  sessionDate: TEXT,
  preCloseStateSha256: TEXT,
  priorJournalPrefixSha256: TEXT,
  navFen: INTEGER,
  markedCoreFen: INTEGER,
  markedTacticalFen: INTEGER,
  closedByEventId: TEXT,
});

/** The closed allocation row. */
export const V3_ALLOCATION_SCHEMA: V3SchemaNode = obj({
  allocationId: TEXT,
  lotId: TEXT,
  owningChainId: NULLABLE_TEXT,
  qty: INTEGER,
  rawBasisFen: INTEGER,
  buyCostFen: INTEGER,
  sellCostFen: INTEGER,
  realizedPnlFen: INTEGER,
  lotQtyAfter: INTEGER,
  lotBasisAfterFen: INTEGER,
  lotBuyCostAfterFen: INTEGER,
});

/** The closed owning-chain delta row. */
export const V3_OWNING_CHAIN_DELTA_SCHEMA: V3SchemaNode = obj({
  owningChainId: TEXT,
  qty: INTEGER,
  basisFen: INTEGER,
  buyCostFen: INTEGER,
  sellCostFen: INTEGER,
  realizedPnlFen: INTEGER,
});

/** The closed lot-transform row. */
export const V3_LOT_TRANSFORM_SCHEMA: V3SchemaNode = obj({
  lotId: TEXT,
  qtyBefore: INTEGER,
  qtyAfter: INTEGER,
  settledQtyBefore: INTEGER,
  settledQtyAfter: INTEGER,
  basisBeforeFen: INTEGER,
  basisAfterFen: INTEGER,
  buyCostBeforeFen: INTEGER,
  buyCostAfterFen: INTEGER,
});

/** The closed symbol-fact row. */
export const V3_SYMBOL_FACT_SCHEMA: V3SchemaNode = obj({
  factId: TEXT,
  factSha256: TEXT,
  symbol: TEXT,
  observedAt: TEXT,
  effectiveAt: TEXT,
  isSt: FLAG,
  isSuspended: FLAG,
  grade: TEXT,
  trendValid: FLAG,
  rawOpenFen: INTEGER,
  rawHighFen: INTEGER,
  rawLowFen: INTEGER,
  rawCloseFen: INTEGER,
  rawVolume: INTEGER,
  rawProvenanceId: TEXT,
  qfqOpenFen: INTEGER,
  qfqHighFen: INTEGER,
  qfqLowFen: INTEGER,
  qfqCloseFen: INTEGER,
  qfqAtr20Fen: INTEGER,
  qfqProvenanceId: TEXT,
  upperLimitFen: INTEGER,
  lowerLimitFen: INTEGER,
  maxFillQty: INTEGER,
});

/** The closed session-fact row. */
export const V3_SESSION_FACT_SCHEMA: V3SchemaNode = obj({
  factId: TEXT,
  factSha256: TEXT,
  sessionIndex: INTEGER,
  sessionDate: TEXT,
  sessionCloseAt: TEXT,
  isCanonicalSession: FLAG,
  regime: TEXT,
  breadth20Ppm: INTEGER,
  breadth60Ppm: INTEGER,
  selectedSymbols: TEXT_ARRAY,
  symbolWeights: arr(obj({ symbol: TEXT, weightPpm: INTEGER })),
});

/** The closed company-action-fact row. */
export const V3_COMPANY_ACTION_FACT_SCHEMA: V3SchemaNode = obj({
  factId: TEXT,
  factSha256: TEXT,
  actionId: TEXT,
  symbol: TEXT,
  actionType: TEXT,
  announcedAt: TEXT,
  recordDate: NULLABLE_TEXT,
  exDate: NULLABLE_TEXT,
  payDate: NULLABLE_TEXT,
  dividendPerShareFen: NULLABLE_INTEGER,
  shareFactorNumerator: NULLABLE_INTEGER,
  shareFactorDenominator: NULLABLE_INTEGER,
});

/** The closed session of a fixture. */
export const V3_SESSION_SCHEMA: V3SchemaNode = obj({
  sessionIndex: INTEGER,
  sessionDate: TEXT,
  sessionCloseAt: TEXT,
  isCanonicalSession: FLAG,
  sessionFact: V3_SESSION_FACT_SCHEMA,
  symbolFacts: arr(V3_SYMBOL_FACT_SCHEMA),
  companyActionFacts: arr(V3_COMPANY_ACTION_FACT_SCHEMA),
  expectedVectorId: TEXT,
});

/** The closed opening state of a fixture. */
export const V3_INITIALIZATION_SCHEMA: V3SchemaNode = obj({
  initialCashFen: INTEGER,
  orders: arr(V3_ORDER_SCHEMA),
  reservations: arr(V3_RESERVATION_SCHEMA),
  attemptResolutions: arr(V3_RESOLUTION_SCHEMA),
  fills: arr(V3_FILL_SCHEMA),
  lots: arr(V3_LOT_SCHEMA),
  chains: arr(V3_CHAIN_SCHEMA),
  receivables: arr(V3_RECEIVABLE_SCHEMA),
  liabilities: arr(V3_LIABILITY_SCHEMA),
  appliedActions: arr(V3_APPLIED_ACTION_SCHEMA),
  positionPolicies: arr(V3_POSITION_POLICY_SCHEMA),
  riskStates: arr(V3_RISK_STATE_SCHEMA),
});

/** The closed fixture schema. */
export const V3_FIXTURE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  fixtureId: TEXT,
  sourceFixturePath: TEXT,
  sourceFixtureSha256: TEXT,
  armId: TEXT,
  cellId: TEXT,
  costSliceId: TEXT,
  depthProfileId: TEXT,
  durationPolicyId: TEXT,
  initialization: V3_INITIALIZATION_SCHEMA,
  sessions: arr(V3_SESSION_SCHEMA),
});

/** The closed projected-state schema. */
export const V3_PROJECTED_STATE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  fixtureId: TEXT,
  armId: TEXT,
  cellId: TEXT,
  lastSequence: INTEGER,
  lastEventSha256: TEXT,
  lastClosedSessionIndex: INTEGER,
  availableCashFen: INTEGER,
  reservedCashFen: INTEGER,
  pendingCashCreditFen: INTEGER,
  receivablesFen: INTEGER,
  liabilitiesFen: INTEGER,
  unassignedRealizedPnlFen: INTEGER,
  cumulativeCostFen: INTEGER,
  orders: arr(V3_ORDER_SCHEMA),
  reservations: arr(V3_RESERVATION_SCHEMA),
  attemptResolutions: arr(V3_RESOLUTION_SCHEMA),
  fills: arr(V3_FILL_SCHEMA),
  lots: arr(V3_LOT_SCHEMA),
  chains: arr(V3_CHAIN_SCHEMA),
  receivables: arr(V3_RECEIVABLE_SCHEMA),
  liabilities: arr(V3_LIABILITY_SCHEMA),
  appliedActions: arr(V3_APPLIED_ACTION_SCHEMA),
  marketFacts: arr(V3_MARKET_FACT_SCHEMA),
  positionPolicies: arr(V3_POSITION_POLICY_SCHEMA),
  riskStates: arr(V3_RISK_STATE_SCHEMA),
  sessionCloses: arr(V3_SESSION_CLOSE_SCHEMA),
});

// ===========================================================================================
// The closed event payloads
// ===========================================================================================

/** The closed genesis payload. */
export const V3_ENGINE_INITIALIZED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  fixtureId: TEXT,
  armId: TEXT,
  cellId: TEXT,
  costSliceId: TEXT,
  depthProfileId: TEXT,
  durationPolicyId: TEXT,
  initialCashFen: INTEGER,
  orders: arr(V3_ORDER_SCHEMA),
  reservations: arr(V3_RESERVATION_SCHEMA),
  attemptResolutions: arr(V3_RESOLUTION_SCHEMA),
  fills: arr(V3_FILL_SCHEMA),
  lots: arr(V3_LOT_SCHEMA),
  chains: arr(V3_CHAIN_SCHEMA),
  receivables: arr(V3_RECEIVABLE_SCHEMA),
  liabilities: arr(V3_LIABILITY_SCHEMA),
  appliedActions: arr(V3_APPLIED_ACTION_SCHEMA),
  positionPolicies: arr(V3_POSITION_POLICY_SCHEMA),
  riskStates: arr(V3_RISK_STATE_SCHEMA),
  initializationSha256: TEXT,
});

/** The closed market-facts payload. */
export const V3_MARKET_FACTS_BOUND_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  sessionFactSha256: TEXT,
  symbolFactBindings: arr(obj({ symbol: TEXT, factSha256: TEXT })),
  rawMarksFen: arr(obj({ symbol: TEXT, rawCloseFen: INTEGER })),
  qfqSignalBindings: arr(obj({ symbol: TEXT, factSha256: TEXT, qfqCloseFen: INTEGER })),
  navMarkFactIds: TEXT_ARRAY,
});

/** The closed chain-created payload. */
export const V3_CHAIN_CREATED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  chain: V3_CHAIN_SCHEMA,
});

/** The closed chain-state-changed payload. */
export const V3_CHAIN_STATE_CHANGED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  chainId: TEXT,
  fromState: TEXT,
  toState: TEXT,
  reasonCode: TEXT,
});

/** The closed order-created payload. */
export const V3_ORDER_CREATED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  order: V3_ORDER_SCHEMA,
});

/** The closed reservation-created payload. */
export const V3_RESERVATION_CREATED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  reservation: V3_RESERVATION_SCHEMA,
  availableCashDecreaseFen: INTEGER,
});

/** The closed no-fill termination payload. */
export const V3_NO_FILL_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  resolution: V3_RESOLUTION_SCHEMA,
  orderBefore: V3_ORDER_SCHEMA,
  orderAfter: V3_ORDER_SCHEMA,
  expiredOrCancelledQty: INTEGER,
  reservationBefore: Object.freeze({ ...V3_RESERVATION_SCHEMA, nullable: true }),
  reservationAfter: Object.freeze({ ...V3_RESERVATION_SCHEMA, nullable: true }),
  availableCashBeforeFen: INTEGER,
  availableCashAfterFen: INTEGER,
  reservedCashBeforeFen: INTEGER,
  reservedCashAfterFen: INTEGER,
  executionChainBefore: Object.freeze({ ...V3_CHAIN_SCHEMA, nullable: true }),
  executionChainAfter: Object.freeze({ ...V3_CHAIN_SCHEMA, nullable: true }),
  positionPolicyBefore: V3_POSITION_POLICY_SCHEMA,
  positionPolicyAfter: V3_POSITION_POLICY_SCHEMA,
  persistentReissueRequired: FLAG,
});

/** The closed fill-commit payload. */
export const V3_FILL_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  resolution: V3_RESOLUTION_SCHEMA,
  fill: V3_FILL_SCHEMA,
  orderBefore: V3_ORDER_SCHEMA,
  orderAfter: V3_ORDER_SCHEMA,
  expiredRemainderQty: INTEGER,
  reservationBefore: Object.freeze({ ...V3_RESERVATION_SCHEMA, nullable: true }),
  reservationAfter: Object.freeze({ ...V3_RESERVATION_SCHEMA, nullable: true }),
  availableCashBeforeFen: INTEGER,
  availableCashAfterFen: INTEGER,
  reservedCashBeforeFen: INTEGER,
  reservedCashAfterFen: INTEGER,
  lotsBefore: arr(V3_LOT_SCHEMA),
  lotsAfter: arr(V3_LOT_SCHEMA),
  allocations: arr(V3_ALLOCATION_SCHEMA),
  chainsBefore: arr(V3_CHAIN_SCHEMA),
  chainsAfter: arr(V3_CHAIN_SCHEMA),
  unassignedRealizedPnlBeforeFen: INTEGER,
  unassignedRealizedPnlAfterFen: INTEGER,
  cumulativeCostBeforeFen: INTEGER,
  cumulativeCostAfterFen: INTEGER,
  positionPolicyBefore: V3_POSITION_POLICY_SCHEMA,
  positionPolicyAfter: V3_POSITION_POLICY_SCHEMA,
  persistentReissueRequired: FLAG,
});

/** The closed order-termination payload. */
export const V3_ORDER_TERMINATED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  orderId: TEXT,
  fromState: TEXT,
  toState: TEXT,
  filledQty: INTEGER,
  expiredOrCancelledQty: INTEGER,
  reservationId: NULLABLE_TEXT,
  reservationReleasedFen: INTEGER,
  reasonCode: TEXT,
});

/** The closed lot-settled payload. */
export const V3_LOT_SETTLED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  lotId: TEXT,
  settledQtyBefore: INTEGER,
  settledQtyAfter: INTEGER,
});

/** The closed company-action payload. */
export const V3_COMPANY_ACTION_APPLIED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  actionId: TEXT,
  factSha256: TEXT,
  symbol: TEXT,
  actionType: TEXT,
  entitledLotIds: TEXT_ARRAY,
  shareFactorNumerator: NULLABLE_INTEGER,
  shareFactorDenominator: NULLABLE_INTEGER,
  dividendPerShareFen: NULLABLE_INTEGER,
  lotTransforms: arr(V3_LOT_TRANSFORM_SCHEMA),
  createdReceivable: Object.freeze({ ...V3_RECEIVABLE_SCHEMA, nullable: true }),
});

/** The closed receivable-to-pending payload. */
export const V3_RECEIVABLE_TO_PENDING_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  receivableId: TEXT,
  netFen: INTEGER,
  fromState: TEXT,
  toState: TEXT,
});

/** The closed pending-cash-credit payload. */
export const V3_PENDING_CASH_CREDITED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  receivableId: TEXT,
  netFen: INTEGER,
  fromState: TEXT,
  toState: TEXT,
});

/** The closed position-policy-changed payload. */
export const V3_POSITION_POLICY_CHANGED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  symbol: TEXT,
  before: V3_POSITION_POLICY_SCHEMA,
  after: V3_POSITION_POLICY_SCHEMA,
  reasonCode: TEXT,
});

/** The closed risk-state-changed payload. */
export const V3_RISK_STATE_CHANGED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  scopeId: TEXT,
  localOrGlobal: TEXT,
  before: V3_RISK_STATE_SCHEMA,
  after: V3_RISK_STATE_SCHEMA,
  triggerKind: TEXT,
  priorityRank: INTEGER,
});

/** The closed session-close payload. */
export const V3_SESSION_CLOSED_PAYLOAD_SCHEMA: V3SchemaNode = obj({
  sessionIndex: INTEGER,
  sessionDate: TEXT,
  priorJournalPrefixSha256: TEXT,
  preCloseStateSha256: TEXT,
  navFen: INTEGER,
  markedCoreFen: INTEGER,
  markedTacticalFen: INTEGER,
});

/** The closed payload schema of every event kind. */
export const V3_EVENT_PAYLOAD_SCHEMAS: Readonly<Record<string, V3SchemaNode>> = Object.freeze({
  ENGINE_INITIALIZED: V3_ENGINE_INITIALIZED_PAYLOAD_SCHEMA,
  MARKET_FACTS_BOUND: V3_MARKET_FACTS_BOUND_PAYLOAD_SCHEMA,
  CHAIN_CREATED: V3_CHAIN_CREATED_PAYLOAD_SCHEMA,
  CHAIN_STATE_CHANGED: V3_CHAIN_STATE_CHANGED_PAYLOAD_SCHEMA,
  ORDER_CREATED: V3_ORDER_CREATED_PAYLOAD_SCHEMA,
  RESERVATION_CREATED: V3_RESERVATION_CREATED_PAYLOAD_SCHEMA,
  ORDER_NO_FILL_TERMINATED: V3_NO_FILL_PAYLOAD_SCHEMA,
  ORDER_FILL_COMMITTED: V3_FILL_PAYLOAD_SCHEMA,
  ORDER_TERMINATED: V3_ORDER_TERMINATED_PAYLOAD_SCHEMA,
  LOT_SETTLED: V3_LOT_SETTLED_PAYLOAD_SCHEMA,
  COMPANY_ACTION_APPLIED: V3_COMPANY_ACTION_APPLIED_PAYLOAD_SCHEMA,
  RECEIVABLE_TO_PENDING: V3_RECEIVABLE_TO_PENDING_PAYLOAD_SCHEMA,
  PENDING_CASH_CREDITED: V3_PENDING_CASH_CREDITED_PAYLOAD_SCHEMA,
  POSITION_POLICY_CHANGED: V3_POSITION_POLICY_CHANGED_PAYLOAD_SCHEMA,
  RISK_STATE_CHANGED: V3_RISK_STATE_CHANGED_PAYLOAD_SCHEMA,
  SESSION_CLOSED: V3_SESSION_CLOSED_PAYLOAD_SCHEMA,
});

/** The closed event envelope schema. */
export const V3_EVENT_ENVELOPE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  eventId: TEXT,
  fixtureId: TEXT,
  sequence: INTEGER,
  previousEventSha256: TEXT,
  eventSha256: TEXT,
  sessionIndex: INTEGER,
  sessionDate: TEXT,
  kind: TEXT,
  sourceFactIds: TEXT_ARRAY,
  payload: Object.freeze({ kind: 'any' }),
});

// ===========================================================================================
// The closed artifacts
// ===========================================================================================

/** The closed root-artifact schema. */
export const V3_ROOT_ARTIFACT_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  fixtureManifestSha256: TEXT,
  resolutionMatrixSha256: TEXT,
  sourceClosureSha256: TEXT,
  permissions: BOOLEAN_MAP,
  counts: NUMBER_MAP,
  journal: arr(
    obj({
      fixtureId: TEXT,
      sourceFixtureSha256: TEXT,
      sessionCount: INTEGER,
      eventCount: INTEGER,
      events: arr(V3_EVENT_ENVELOPE_SCHEMA),
    }),
  ),
  finalState: arr(obj({ fixtureId: TEXT, finalState: V3_PROJECTED_STATE_SCHEMA })),
  sessionStateSha256s: arr(
    obj({ fixtureId: TEXT, sessionStateSha256s: TEXT_ARRAY }),
  ),
  limitations: TEXT_ARRAY,
});

/** The closed final-state bundle schema. */
export const V3_FINAL_STATE_BUNDLE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  fixtures: arr(obj({ fixtureId: TEXT, finalState: V3_PROJECTED_STATE_SCHEMA })),
});

/** The closed session-state bundle schema. */
export const V3_SESSION_STATE_BUNDLE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  fixtures: arr(obj({ fixtureId: TEXT, sessionStateSha256s: TEXT_ARRAY })),
});

/** The closed verification-report schema. */
export const V3_VERIFICATION_REPORT_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  status: TEXT,
  observedFixtureIds: TEXT_ARRAY,
  expectedEventCount: INTEGER,
  observedEventCount: INTEGER,
  verifiedBoundaryCount: INTEGER,
  failedCheckIds: TEXT_ARRAY,
  checks: arr(
    obj({ checkId: TEXT, name: TEXT, ok: FLAG, detail: TEXT }),
  ),
  hashes: TEXT_MAP,
  permissions: BOOLEAN_MAP,
});

/** The closed falsification-matrix schema. */
export const V3_FALSIFICATION_MATRIX_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  mode: TEXT,
  coveredRows: INTEGER_ARRAY,
  caseCount: INTEGER,
  failureCount: INTEGER,
  nonExecutedCount: INTEGER,
  completenessOk: FLAG,
  completenessFailures: TEXT_ARRAY,
  cases: arr(
    obj({
      id: TEXT,
      row: INTEGER,
      control: TEXT,
      finding: NULLABLE_TEXT,
      name: TEXT,
      passed: FLAG,
      executed: FLAG,
      detail: TEXT,
    }),
  ),
});

/** The closed resolution-matrix schema. */
export const V3_RESOLUTION_MATRIX_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  caseCount: INTEGER,
  cases: arr(
    obj({
      caseId: TEXT,
      orderClass: TEXT,
      proposalClass: TEXT,
      fundingClass: TEXT,
      allocationClass: TEXT,
      tier1Before: FLAG,
      tier2Before: FLAG,
      expectedMember: TEXT,
      expectedOrderState: NULLABLE_TEXT,
      expectedTier1After: FLAG,
      expectedTier2After: FLAG,
      expectedReservationDeltaFen: INTEGER,
      expectedCashDeltaKind: TEXT,
      persistentReissueRequired: FLAG,
    }),
  ),
});

/** The closed resolution-matrix-coverage schema. */
export const V3_RESOLUTION_MATRIX_COVERAGE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  caseCount: INTEGER,
  coveredCaseCount: INTEGER,
  failedCaseIds: TEXT_ARRAY,
  perClassCounts: NUMBER_MAP,
  passed: FLAG,
});

/** The closed dual-root report schema. */
export const V3_DUAL_ROOT_REPORT_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  rootA: TEXT,
  rootB: TEXT,
  comparedFiles: TEXT_ARRAY,
  identical: FLAG,
  differingFiles: TEXT_ARRAY,
  note: TEXT,
});

/** The closed legacy-regression schema. */
export const V3_LEGACY_REGRESSION_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  suite: TEXT,
  role: TEXT,
  caseCount: INTEGER,
  failureCount: INTEGER,
  summary: TEXT,
  passed: FLAG,
  note: TEXT,
});

/** The closed command-evidence row schema. */
export const V3_COMMAND_ROW_SCHEMA: V3SchemaNode = obj({
  ordinal: INTEGER,
  command: TEXT,
  startedAt: TEXT,
  finishedAt: TEXT,
  exitCode: NULLABLE_INTEGER,
  signal: NULLABLE_TEXT,
  timedOut: FLAG,
  stdoutSha256: TEXT,
  stderrSha256: TEXT,
  sourceTreeSha256: TEXT,
  workRootIdentity: TEXT,
});

/** The closed command-evidence schema. */
export const V3_COMMAND_EVIDENCE_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  status: TEXT,
  timeoutMs: INTEGER,
  sourceTreeSha256: TEXT,
  commandCount: INTEGER,
  commands: arr(V3_COMMAND_ROW_SCHEMA),
});

/** The closed candidate-report schema. */
export const V3_CANDIDATE_REPORT_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  status: TEXT,
  changedFiles: TEXT_ARRAY,
  boundAuthorityFiles: TEXT_ARRAY,
  commands: arr(V3_COMMAND_ROW_SCHEMA),
  counts: NUMBER_MAP,
  hashes: TEXT_MAP,
  failedCheckIds: TEXT_ARRAY,
  limitations: TEXT_ARRAY,
  forbiddenActionCounters: NUMBER_MAP,
  nextGate: TEXT,
});

/** The closed engine-contract schema. */
export const V3_ENGINE_CONTRACT_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  contractSha256: TEXT,
  semantics: TEXT_ARRAY,
  permissions: BOOLEAN_MAP,
  limitations: TEXT_ARRAY,
});

/** The closed input-manifest schema. */
export const V3_INPUT_MANIFEST_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  authority: TEXT_MAP,
  diagnosticFixtures: arr(obj({ path: TEXT, sha256: TEXT })),
  legacyPublication: arr(obj({ path: TEXT, sha256: TEXT })),
  fixtureManifestSha256: TEXT,
  resolutionMatrixSha256: TEXT,
  commandEvidenceSha256: TEXT,
  implementationOwner: TEXT,
  nextGate: TEXT,
});

/** The closed source-closure row schema. */
export const V3_CLOSURE_ROW_SCHEMA: V3SchemaNode = obj({
  path: TEXT,
  sha256: TEXT,
});

/** The closed source-closures schema. */
export const V3_SOURCE_CLOSURES_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  disjoint: FLAG,
  sharedImportAllowlist: TEXT_ARRAY,
  note: TEXT,
  shared: arr(V3_CLOSURE_ROW_SCHEMA),
  producer: arr(V3_CLOSURE_ROW_SCHEMA),
  verifier: arr(V3_CLOSURE_ROW_SCHEMA),
  publication: arr(V3_CLOSURE_ROW_SCHEMA),
});

/** The closed fixture-manifest schema. */
export const V3_FIXTURE_MANIFEST_SCHEMA: V3SchemaNode = obj({
  schemaVersion: TEXT,
  stageId: TEXT,
  attempt: TEXT,
  fixtureCount: INTEGER,
  fixtures: arr(
    obj({
      fixtureId: TEXT,
      sourceFixturePath: TEXT,
      sourceFixtureSha256: TEXT,
      fileSha256: TEXT,
    }),
  ),
  diagnosticRoot: TEXT,
  diagnosticFiles: arr(obj({ path: TEXT, sha256: TEXT })),
});

// ===========================================================================================
// The validator
// ===========================================================================================

/**
 * Validate one value against one closed schema.
 *
 * Every object is closed: an unknown field is a failure. Every nullable field is explicit and
 * a missing required field is a failure.
 */
export function v3ValidateClosed(
  schema: V3SchemaNode,
  value: unknown,
  at = '$',
): V3SchemaResult {
  const errors: string[] = [];
  const walk = (node: V3SchemaNode, candidate: unknown, path: string): void => {
    if (candidate === null) {
      if (node.nullable === true) return;
      errors.push(`${path} may not be null`);
      return;
    }
    switch (node.kind) {
      case 'any':
        return;
      case 'string': {
        if (typeof candidate !== 'string') {
          errors.push(`${path} must be a string`);
          return;
        }
        if (node.minLength !== undefined && candidate.length < node.minLength) {
          errors.push(`${path} is shorter than ${node.minLength}`);
        }
        if (node.pattern !== undefined && !new RegExp(node.pattern, 'u').test(candidate)) {
          errors.push(`${path} does not match ${node.pattern}`);
        }
        if (node.enum !== undefined && !node.enum.includes(candidate)) {
          errors.push(`${path} is not one of the frozen values`);
        }
        return;
      }
      case 'number': {
        if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate)) {
          errors.push(`${path} must be a safe integer`);
          return;
        }
        if (node.minimum !== undefined && candidate < node.minimum) {
          errors.push(`${path} is below ${node.minimum}`);
        }
        return;
      }
      case 'boolean': {
        if (typeof candidate !== 'boolean') errors.push(`${path} must be a boolean`);
        return;
      }
      case 'array': {
        if (!Array.isArray(candidate)) {
          errors.push(`${path} must be an array`);
          return;
        }
        if (node.items !== undefined) {
          candidate.forEach((entry, index) =>
            walk(node.items as V3SchemaNode, entry, `${path}[${index}]`),
          );
        }
        return;
      }
      case 'map': {
        if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
          errors.push(`${path} must be a map`);
          return;
        }
        for (const [key, entry] of Object.entries(candidate as Record<string, unknown>)) {
          if (node.value === 'number' && (typeof entry !== 'number' || !Number.isSafeInteger(entry))) {
            errors.push(`${path}.${key} must be an integer`);
          }
          if (node.value === 'boolean' && typeof entry !== 'boolean') {
            errors.push(`${path}.${key} must be a boolean`);
          }
          if (node.value === 'string' && typeof entry !== 'string') {
            errors.push(`${path}.${key} must be a string`);
          }
          if (node.value === 'string[]' && !Array.isArray(entry)) {
            errors.push(`${path}.${key} must be a string array`);
          }
          if (node.value === 'number[]' && !Array.isArray(entry)) {
            errors.push(`${path}.${key} must be a number array`);
          }
        }
        return;
      }
      case 'object': {
        if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
          errors.push(`${path} must be an object`);
          return;
        }
        const record = candidate as Record<string, unknown>;
        for (const key of Object.keys(record)) {
          const child = node.properties?.[key];
          if (child === undefined) {
            errors.push(`${path}.${key} is not allowed`);
            continue;
          }
          walk(child, record[key], `${path}.${key}`);
        }
        for (const key of node.required ?? []) {
          if (record[key] === undefined) errors.push(`${path}.${key} is missing`);
        }
        return;
      }
      default:
        errors.push(`${path} has an unknown schema kind`);
    }
  };
  walk(schema, value, at);
  return { ok: errors.length === 0, errors };
}

/** Validate the payload of one event kind against the closed schema of the verifier. */
export function v3ValidateEventPayload(kind: string, payload: unknown): V3SchemaResult {
  const schema = V3_EVENT_PAYLOAD_SCHEMAS[kind];
  if (schema === undefined) {
    return { ok: false, errors: [`the event kind ${kind} is not a frozen kind`] };
  }
  return v3ValidateClosed(schema, payload, `$.${kind}`);
}
