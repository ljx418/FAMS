/**
 * ELG-E3 — the closed JSON schemas of the producer.
 *
 * This module belongs to the SHARED closure. It carries closed JSON-schema DATA constants
 * and the schema identifiers ONLY. It contains no validator, no defaulting, no
 * normalization, no proposal, no allocation, no fee, no rounding, no lifecycle, no
 * transition, no reducer, no projector, no expected-event, no state digest and no decision
 * function. The producer validates with these declarations; the verifier owns an
 * independent declaration set.
 */

import { E3SchemaNode } from './types.js';

/** A closed string. */
export const TEXT: E3SchemaNode = Object.freeze({ kind: 'string' });

/** A closed integer. */
export const INTEGER: E3SchemaNode = Object.freeze({ kind: 'number' });

/** A closed boolean. */
export const FLAG: E3SchemaNode = Object.freeze({ kind: 'boolean' });

/** A closed array of strings. */
export const TEXT_ARRAY: E3SchemaNode = Object.freeze({
  kind: 'array',
  items: TEXT,
});

/** A closed integer map. */
export const NUMBER_MAP: E3SchemaNode = Object.freeze({ kind: 'map', value: 'number' });

/** A closed boolean map. */
export const BOOLEAN_MAP: E3SchemaNode = Object.freeze({ kind: 'map', value: 'boolean' });

/** A closed string map. */
export const TEXT_MAP: E3SchemaNode = Object.freeze({ kind: 'map', value: 'string' });

/** A closed nullable string. */
export const NULLABLE_TEXT: E3SchemaNode = Object.freeze({ kind: 'string', nullable: true });

/** A closed nullable integer. */
export const NULLABLE_INTEGER: E3SchemaNode = Object.freeze({ kind: 'number', nullable: true });

/** A closed object. */
export const E3_OBJECT_SCHEMA_VERSION = 'fams.elg-e3.object.v1';

/** The closed order row schema. */
export const E3_ORDER_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'orderId',
    'chainId',
    'generation',
    'symbol',
    'sleeve',
    'side',
    'orderType',
    'reason',
    'requestedQty',
    'filledQty',
    'remainingQty',
    'limitPriceFen',
    'createdSessionIndex',
    'earliestSessionIndex',
    'state',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed reservation row schema. */
export const E3_RESERVATION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'reservationId',
    'orderId',
    'initialAmountFen',
    'remainingAmountFen',
    'state',
  ],
  properties: Object.freeze({
    reservationId: TEXT,
    orderId: TEXT,
    initialAmountFen: INTEGER,
    remainingAmountFen: INTEGER,
    state: TEXT,
  }),
});

/** The closed resolution row schema. */
export const E3_RESOLUTION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'resolutionId',
    'orderId',
    'attemptNo',
    'sessionIndex',
    'kind',
    'proposedQty',
    'rawOpenFen',
    'maxFillQty',
    'reasonCode',
    'fillId',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed fill row schema. */
export const E3_FILL_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'fillId',
    'orderId',
    'declaredChainId',
    'symbol',
    'sleeve',
    'side',
    'qty',
    'rawOpenFen',
    'rawNotionalFen',
    'costBps',
    'costFen',
    'cashDeltaFen',
    'allocationIds',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed lot row schema. */
export const E3_LOT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'lotId',
    'symbol',
    'sleeve',
    'owningChainId',
    'acquiredSessionIndex',
    'settlesAtSessionIndex',
    'qty',
    'settledQty',
    'remainingRawBasisFen',
    'allocatedBuyCostFen',
    'realizedPnlFen',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed chain row schema. */
export const E3_CHAIN_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'chainId',
    'kind',
    'parentChainId',
    'owningChainId',
    'generation',
    'symbol',
    'sleeve',
    'gridLevel',
    'state',
    'memberLotIds',
    'anchorRawFen',
    'executionRealizedPnlFen',
    'ownedRealizedPnlFen',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed receivable row schema. */
export const E3_RECEIVABLE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'receivableId',
    'actionId',
    'symbol',
    'grossFen',
    'taxFen',
    'netFen',
    'state',
    'createdSessionIndex',
    'paySessionIndex',
    'pendingSessionIndex',
    'creditedSessionIndex',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed liability row schema. */
export const E3_LIABILITY_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: ['liabilityId', 'sourceId', 'amountFen', 'state'],
  properties: Object.freeze({
    liabilityId: TEXT,
    sourceId: TEXT,
    amountFen: INTEGER,
    state: TEXT,
  }),
});

/** The closed applied-action row schema. */
export const E3_APPLIED_ACTION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'actionId',
    'factSha256',
    'symbol',
    'actionType',
    'effectiveSessionIndex',
    'appliedEventId',
  ],
  properties: Object.freeze({
    actionId: TEXT,
    factSha256: TEXT,
    symbol: TEXT,
    actionType: TEXT,
    effectiveSessionIndex: INTEGER,
    appliedEventId: TEXT,
  }),
});

/** The closed market-fact row schema. */
export const E3_MARKET_FACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'sessionIndex',
    'sessionFactSha256',
    'symbolFactBindings',
    'rawMarksFen',
    'qfqSignalBindings',
    'navMarkFactIds',
  ],
  properties: Object.freeze({
    sessionIndex: INTEGER,
    sessionFactSha256: TEXT,
    symbolFactBindings: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['symbol', 'factSha256'],
        properties: Object.freeze({ symbol: TEXT, factSha256: TEXT }),
      }),
    }),
    rawMarksFen: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['symbol', 'rawCloseFen'],
        properties: Object.freeze({ symbol: TEXT, rawCloseFen: INTEGER }),
      }),
    }),
    qfqSignalBindings: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['symbol', 'factSha256', 'qfqCloseFen'],
        properties: Object.freeze({
          symbol: TEXT,
          factSha256: TEXT,
          qfqCloseFen: INTEGER,
        }),
      }),
    }),
    navMarkFactIds: TEXT_ARRAY,
  }),
});

/** The closed position-policy row schema. */
export const E3_POSITION_POLICY_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'symbol',
    'lastVerifiedRawCloseFen',
    'signalPeakRawFen',
    'profitTier1Taken',
    'profitTier2Taken',
    'liquidationGeneration',
  ],
  properties: Object.freeze({
    symbol: TEXT,
    lastVerifiedRawCloseFen: NULLABLE_INTEGER,
    signalPeakRawFen: NULLABLE_INTEGER,
    profitTier1Taken: FLAG,
    profitTier2Taken: FLAG,
    liquidationGeneration: INTEGER,
  }),
});

/** The closed risk-state row schema. */
export const E3_RISK_STATE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'scopeId',
    'localOrGlobal',
    'state',
    'reportingPeakFen',
    'policyPeakFen',
    'drawdownPpm',
    'durationCounter',
    'cooldownUntilIndex',
    'recoveryCounter',
    'targetExposurePpm',
    'scalePpm',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed session-close row schema. */
export const E3_SESSION_CLOSE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'sessionIndex',
    'sessionDate',
    'preCloseStateSha256',
    'priorJournalPrefixSha256',
    'navFen',
    'markedCoreFen',
    'markedTacticalFen',
    'closedByEventId',
  ],
  properties: Object.freeze({
    sessionIndex: INTEGER,
    sessionDate: TEXT,
    preCloseStateSha256: TEXT,
    priorJournalPrefixSha256: TEXT,
    navFen: INTEGER,
    markedCoreFen: INTEGER,
    markedTacticalFen: INTEGER,
    closedByEventId: TEXT,
  }),
});

/** The closed allocation schema. */
export const E3_ALLOCATION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'allocationId',
    'lotId',
    'owningChainId',
    'qty',
    'rawBasisFen',
    'buyCostFen',
    'sellCostFen',
    'realizedPnlFen',
    'lotQtyAfter',
    'lotBasisAfterFen',
    'lotBuyCostAfterFen',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed owning-chain delta schema. */
export const E3_OWNING_CHAIN_DELTA_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'owningChainId',
    'qty',
    'basisFen',
    'buyCostFen',
    'sellCostFen',
    'realizedPnlFen',
  ],
  properties: Object.freeze({
    owningChainId: TEXT,
    qty: INTEGER,
    basisFen: INTEGER,
    buyCostFen: INTEGER,
    sellCostFen: INTEGER,
    realizedPnlFen: INTEGER,
  }),
});

/** The closed lot-transform schema. */
export const E3_LOT_TRANSFORM_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'lotId',
    'qtyBefore',
    'qtyAfter',
    'settledQtyBefore',
    'settledQtyAfter',
    'basisBeforeFen',
    'basisAfterFen',
    'buyCostBeforeFen',
    'buyCostAfterFen',
  ],
  properties: Object.freeze({
    lotId: TEXT,
    qtyBefore: INTEGER,
    qtyAfter: INTEGER,
    settledQtyBefore: INTEGER,
    settledQtyAfter: INTEGER,
    basisBeforeFen: INTEGER,
    basisAfterFen: INTEGER,
    buyCostBeforeFen: INTEGER,
    buyCostAfterFen: INTEGER,
  }),
});

/** The closed symbol-fact schema. */
export const E3_SYMBOL_FACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'factId',
    'factSha256',
    'symbol',
    'observedAt',
    'effectiveAt',
    'isSt',
    'isSuspended',
    'grade',
    'trendValid',
    'rawOpenFen',
    'rawHighFen',
    'rawLowFen',
    'rawCloseFen',
    'rawVolume',
    'rawProvenanceId',
    'qfqOpenFen',
    'qfqHighFen',
    'qfqLowFen',
    'qfqCloseFen',
    'qfqAtr20Fen',
    'qfqProvenanceId',
    'upperLimitFen',
    'lowerLimitFen',
    'maxFillQty',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed session-fact schema. */
export const E3_SESSION_FACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'factId',
    'factSha256',
    'sessionIndex',
    'sessionDate',
    'sessionCloseAt',
    'isCanonicalSession',
    'regime',
    'breadth20Ppm',
    'breadth60Ppm',
    'selectedSymbols',
    'symbolWeights',
  ],
  properties: Object.freeze({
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
    symbolWeights: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['symbol', 'weightPpm'],
        properties: Object.freeze({ symbol: TEXT, weightPpm: INTEGER }),
      }),
    }),
  }),
});

/** The closed company-action-fact schema. */
export const E3_COMPANY_ACTION_FACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'factId',
    'factSha256',
    'actionId',
    'symbol',
    'actionType',
    'announcedAt',
    'recordDate',
    'exDate',
    'payDate',
    'dividendPerShareFen',
    'shareFactorNumerator',
    'shareFactorDenominator',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed session schema. */
export const E3_SESSION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'sessionIndex',
    'sessionDate',
    'sessionCloseAt',
    'isCanonicalSession',
    'sessionFact',
    'symbolFacts',
    'companyActionFacts',
    'expectedVectorId',
  ],
  properties: Object.freeze({
    sessionIndex: INTEGER,
    sessionDate: TEXT,
    sessionCloseAt: TEXT,
    isCanonicalSession: FLAG,
    sessionFact: E3_SESSION_FACT_SCHEMA,
    symbolFacts: Object.freeze({ kind: 'array', items: E3_SYMBOL_FACT_SCHEMA }),
    companyActionFacts: Object.freeze({
      kind: 'array',
      items: E3_COMPANY_ACTION_FACT_SCHEMA,
    }),
    expectedVectorId: TEXT,
  }),
});

/** The closed initialization schema. */
export const E3_INITIALIZATION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'initialCashFen',
    'orders',
    'reservations',
    'attemptResolutions',
    'fills',
    'lots',
    'chains',
    'receivables',
    'liabilities',
    'appliedActions',
    'positionPolicies',
    'riskStates',
  ],
  properties: Object.freeze({
    initialCashFen: INTEGER,
    orders: Object.freeze({ kind: 'array', items: E3_ORDER_SCHEMA }),
    reservations: Object.freeze({ kind: 'array', items: E3_RESERVATION_SCHEMA }),
    attemptResolutions: Object.freeze({ kind: 'array', items: E3_RESOLUTION_SCHEMA }),
    fills: Object.freeze({ kind: 'array', items: E3_FILL_SCHEMA }),
    lots: Object.freeze({ kind: 'array', items: E3_LOT_SCHEMA }),
    chains: Object.freeze({ kind: 'array', items: E3_CHAIN_SCHEMA }),
    receivables: Object.freeze({ kind: 'array', items: E3_RECEIVABLE_SCHEMA }),
    liabilities: Object.freeze({ kind: 'array', items: E3_LIABILITY_SCHEMA }),
    appliedActions: Object.freeze({ kind: 'array', items: E3_APPLIED_ACTION_SCHEMA }),
    positionPolicies: Object.freeze({ kind: 'array', items: E3_POSITION_POLICY_SCHEMA }),
    riskStates: Object.freeze({ kind: 'array', items: E3_RISK_STATE_SCHEMA }),
  }),
});

/** The closed fixture schema. */
export const E3_FIXTURE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'fixtureId',
    'sourceFixturePath',
    'sourceFixtureSha256',
    'armId',
    'cellId',
    'costSliceId',
    'depthProfileId',
    'durationPolicyId',
    'initialization',
    'sessions',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    fixtureId: TEXT,
    sourceFixturePath: TEXT,
    sourceFixtureSha256: TEXT,
    armId: TEXT,
    cellId: TEXT,
    costSliceId: TEXT,
    depthProfileId: TEXT,
    durationPolicyId: TEXT,
    initialization: E3_INITIALIZATION_SCHEMA,
    sessions: Object.freeze({ kind: 'array', items: E3_SESSION_SCHEMA }),
  }),
});

/** The closed projected-state schema. */
export const E3_PROJECTED_STATE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'fixtureId',
    'armId',
    'cellId',
    'lastSequence',
    'lastEventSha256',
    'lastClosedSessionIndex',
    'availableCashFen',
    'reservedCashFen',
    'pendingCashCreditFen',
    'receivablesFen',
    'liabilitiesFen',
    'unassignedRealizedPnlFen',
    'cumulativeCostFen',
    'orders',
    'reservations',
    'attemptResolutions',
    'fills',
    'lots',
    'chains',
    'receivables',
    'liabilities',
    'appliedActions',
    'marketFacts',
    'positionPolicies',
    'riskStates',
    'sessionCloses',
  ],
  properties: Object.freeze({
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
    orders: Object.freeze({ kind: 'array', items: E3_ORDER_SCHEMA }),
    reservations: Object.freeze({ kind: 'array', items: E3_RESERVATION_SCHEMA }),
    attemptResolutions: Object.freeze({ kind: 'array', items: E3_RESOLUTION_SCHEMA }),
    fills: Object.freeze({ kind: 'array', items: E3_FILL_SCHEMA }),
    lots: Object.freeze({ kind: 'array', items: E3_LOT_SCHEMA }),
    chains: Object.freeze({ kind: 'array', items: E3_CHAIN_SCHEMA }),
    receivables: Object.freeze({ kind: 'array', items: E3_RECEIVABLE_SCHEMA }),
    liabilities: Object.freeze({ kind: 'array', items: E3_LIABILITY_SCHEMA }),
    appliedActions: Object.freeze({ kind: 'array', items: E3_APPLIED_ACTION_SCHEMA }),
    marketFacts: Object.freeze({ kind: 'array', items: E3_MARKET_FACT_SCHEMA }),
    positionPolicies: Object.freeze({ kind: 'array', items: E3_POSITION_POLICY_SCHEMA }),
    riskStates: Object.freeze({ kind: 'array', items: E3_RISK_STATE_SCHEMA }),
    sessionCloses: Object.freeze({ kind: 'array', items: E3_SESSION_CLOSE_SCHEMA }),
  }),
});

/** The closed no-fill termination payload schema. */
export const E3_NO_FILL_PAYLOAD_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'resolution',
    'orderBefore',
    'orderAfter',
    'expiredOrCancelledQty',
    'reservationBefore',
    'reservationAfter',
    'availableCashBeforeFen',
    'availableCashAfterFen',
    'reservedCashBeforeFen',
    'reservedCashAfterFen',
    'executionChainBefore',
    'executionChainAfter',
    'positionPolicyBefore',
    'positionPolicyAfter',
    'persistentReissueRequired',
  ],
  properties: Object.freeze({
    resolution: E3_RESOLUTION_SCHEMA,
    orderBefore: E3_ORDER_SCHEMA,
    orderAfter: E3_ORDER_SCHEMA,
    expiredOrCancelledQty: INTEGER,
    reservationBefore: Object.freeze({
      kind: 'array',
      items: E3_RESERVATION_SCHEMA,
      nullable: true,
    }),
    reservationAfter: Object.freeze({
      kind: 'array',
      items: E3_RESERVATION_SCHEMA,
      nullable: true,
    }),
    availableCashBeforeFen: INTEGER,
    availableCashAfterFen: INTEGER,
    reservedCashBeforeFen: INTEGER,
    reservedCashAfterFen: INTEGER,
    executionChainBefore: Object.freeze({
      kind: 'array',
      items: E3_CHAIN_SCHEMA,
      nullable: true,
    }),
    executionChainAfter: Object.freeze({
      kind: 'array',
      items: E3_CHAIN_SCHEMA,
      nullable: true,
    }),
    positionPolicyBefore: E3_POSITION_POLICY_SCHEMA,
    positionPolicyAfter: E3_POSITION_POLICY_SCHEMA,
    persistentReissueRequired: FLAG,
  }),
});

/** The closed fill-commit payload schema. */
export const E3_FILL_PAYLOAD_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'resolution',
    'fill',
    'orderBefore',
    'orderAfter',
    'expiredRemainderQty',
    'reservationBefore',
    'reservationAfter',
    'availableCashBeforeFen',
    'availableCashAfterFen',
    'reservedCashBeforeFen',
    'reservedCashAfterFen',
    'lotsBefore',
    'lotsAfter',
    'allocations',
    'chainsBefore',
    'chainsAfter',
    'unassignedRealizedPnlBeforeFen',
    'unassignedRealizedPnlAfterFen',
    'cumulativeCostBeforeFen',
    'cumulativeCostAfterFen',
    'positionPolicyBefore',
    'positionPolicyAfter',
    'persistentReissueRequired',
  ],
  properties: Object.freeze({
    resolution: E3_RESOLUTION_SCHEMA,
    fill: E3_FILL_SCHEMA,
    orderBefore: E3_ORDER_SCHEMA,
    orderAfter: E3_ORDER_SCHEMA,
    expiredRemainderQty: INTEGER,
    reservationBefore: Object.freeze({
      kind: 'array',
      items: E3_RESERVATION_SCHEMA,
      nullable: true,
    }),
    reservationAfter: Object.freeze({
      kind: 'array',
      items: E3_RESERVATION_SCHEMA,
      nullable: true,
    }),
    availableCashBeforeFen: INTEGER,
    availableCashAfterFen: INTEGER,
    reservedCashBeforeFen: INTEGER,
    reservedCashAfterFen: INTEGER,
    lotsBefore: Object.freeze({ kind: 'array', items: E3_LOT_SCHEMA }),
    lotsAfter: Object.freeze({ kind: 'array', items: E3_LOT_SCHEMA }),
    allocations: Object.freeze({ kind: 'array', items: E3_ALLOCATION_SCHEMA }),
    chainsBefore: Object.freeze({ kind: 'array', items: E3_CHAIN_SCHEMA }),
    chainsAfter: Object.freeze({ kind: 'array', items: E3_CHAIN_SCHEMA }),
    unassignedRealizedPnlBeforeFen: INTEGER,
    unassignedRealizedPnlAfterFen: INTEGER,
    cumulativeCostBeforeFen: INTEGER,
    cumulativeCostAfterFen: INTEGER,
    positionPolicyBefore: E3_POSITION_POLICY_SCHEMA,
    positionPolicyAfter: E3_POSITION_POLICY_SCHEMA,
    persistentReissueRequired: FLAG,
  }),
});

/** The closed event envelope schema. */
export const E3_EVENT_ENVELOPE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'eventId',
    'fixtureId',
    'sequence',
    'previousEventSha256',
    'eventSha256',
    'sessionIndex',
    'sessionDate',
    'kind',
    'sourceFactIds',
    'payload',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed root artifact schema. */
export const E3_ROOT_ARTIFACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'fixtureManifestSha256',
    'resolutionMatrixSha256',
    'sourceClosureSha256',
    'permissions',
    'counts',
    'journal',
    'finalState',
    'sessionStateSha256s',
    'limitations',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    fixtureManifestSha256: TEXT,
    resolutionMatrixSha256: TEXT,
    sourceClosureSha256: TEXT,
    permissions: BOOLEAN_MAP,
    counts: NUMBER_MAP,
    journal: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: [
          'fixtureId',
          'sourceFixtureSha256',
          'sessionCount',
          'eventCount',
          'events',
        ],
        properties: Object.freeze({
          fixtureId: TEXT,
          sourceFixtureSha256: TEXT,
          sessionCount: INTEGER,
          eventCount: INTEGER,
          events: Object.freeze({ kind: 'array', items: E3_EVENT_ENVELOPE_SCHEMA }),
        }),
      }),
    }),
    finalState: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['fixtureId', 'finalState'],
        properties: Object.freeze({ fixtureId: TEXT, finalState: E3_PROJECTED_STATE_SCHEMA }),
      }),
    }),
    sessionStateSha256s: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['fixtureId', 'sessionStateSha256s'],
        properties: Object.freeze({
          fixtureId: TEXT,
          sessionStateSha256s: TEXT_ARRAY,
        }),
      }),
    }),
    limitations: TEXT_ARRAY,
  }),
});

/** The closed verification report schema. */
export const E3_VERIFICATION_REPORT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'status',
    'observedFixtureIds',
    'expectedEventCount',
    'observedEventCount',
    'verifiedBoundaryCount',
    'failedCheckIds',
    'checks',
    'hashes',
    'permissions',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    status: TEXT,
    observedFixtureIds: TEXT_ARRAY,
    expectedEventCount: INTEGER,
    observedEventCount: INTEGER,
    verifiedBoundaryCount: INTEGER,
    failedCheckIds: TEXT_ARRAY,
    checks: Object.freeze({ kind: 'array', items: Object.freeze({ kind: 'any' }) }),
    hashes: TEXT_MAP,
    permissions: BOOLEAN_MAP,
  }),
});

/** The closed falsification matrix schema. */
export const E3_FALSIFICATION_MATRIX_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'mode',
    'coveredRows',
    'caseCount',
    'failureCount',
    'nonExecutedCount',
    'completenessOk',
    'completenessFailures',
    'cases',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    mode: TEXT,
    coveredRows: Object.freeze({ kind: 'array', items: INTEGER }),
    caseCount: INTEGER,
    failureCount: INTEGER,
    nonExecutedCount: INTEGER,
    completenessOk: FLAG,
    completenessFailures: TEXT_ARRAY,
    cases: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['id', 'row', 'control', 'finding', 'name', 'passed', 'executed', 'detail'],
        properties: Object.freeze({
          id: TEXT,
          row: INTEGER,
          control: TEXT,
          finding: NULLABLE_TEXT,
          name: TEXT,
          passed: FLAG,
          executed: FLAG,
          detail: TEXT,
        }),
      }),
    }),
  }),
});

/** The closed resolution matrix schema. */
export const E3_RESOLUTION_MATRIX_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: ['schemaVersion', 'stageId', 'attempt', 'caseCount', 'cases'],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    caseCount: INTEGER,
    cases: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: [
          'caseId',
          'orderClass',
          'proposalClass',
          'fundingClass',
          'allocationClass',
          'tier1Before',
          'tier2Before',
          'expectedMember',
          'expectedOrderState',
          'expectedTier1After',
          'expectedTier2After',
          'expectedReservationDeltaFen',
          'expectedCashDeltaKind',
          'persistentReissueRequired',
        ],
        properties: Object.freeze({
          caseId: TEXT,
          orderClass: TEXT,
          proposalClass: TEXT,
          fundingClass: TEXT,
          allocationClass: TEXT,
          tier1Before: FLAG,
          tier2Before: FLAG,
          expectedMember: TEXT,
          expectedOrderState: TEXT,
          expectedTier1After: FLAG,
          expectedTier2After: FLAG,
          expectedReservationDeltaFen: INTEGER,
          expectedCashDeltaKind: TEXT,
          persistentReissueRequired: FLAG,
        }),
      }),
    }),
  }),
});

/** The closed resolution-matrix coverage schema. */
export const E3_RESOLUTION_MATRIX_COVERAGE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'caseCount',
    'coveredCaseCount',
    'failedCaseIds',
    'perClassCounts',
    'passed',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    caseCount: INTEGER,
    coveredCaseCount: INTEGER,
    failedCaseIds: TEXT_ARRAY,
    perClassCounts: NUMBER_MAP,
    passed: FLAG,
  }),
});

/** The closed dual-root report schema. */
export const E3_DUAL_ROOT_REPORT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'rootA',
    'rootB',
    'comparedFiles',
    'identical',
    'differingFiles',
    'note',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    rootA: TEXT,
    rootB: TEXT,
    comparedFiles: TEXT_ARRAY,
    identical: FLAG,
    differingFiles: TEXT_ARRAY,
    note: TEXT,
  }),
});

/** The closed legacy regression schema. */
export const E3_LEGACY_REGRESSION_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'suite',
    'role',
    'caseCount',
    'failureCount',
    'summary',
    'passed',
    'note',
  ],
  properties: Object.freeze({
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
  }),
});

/** The closed command evidence schema. */
export const E3_COMMAND_EVIDENCE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'status',
    'timeoutMs',
    'sourceTreeSha256',
    'commandCount',
    'commands',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    status: TEXT,
    timeoutMs: INTEGER,
    sourceTreeSha256: TEXT,
    commandCount: INTEGER,
    commands: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: [
          'ordinal',
          'command',
          'startedAt',
          'finishedAt',
          'exitCode',
          'signal',
          'timedOut',
          'stdoutSha256',
          'stderrSha256',
          'sourceTreeSha256',
          'workRootIdentity',
        ],
        properties: Object.freeze({
          ordinal: INTEGER,
          command: TEXT,
          startedAt: TEXT,
          finishedAt: TEXT,
          exitCode: Object.freeze({ kind: 'number', nullable: true }),
          signal: Object.freeze({ kind: 'string', nullable: true }),
          timedOut: FLAG,
          stdoutSha256: TEXT,
          stderrSha256: TEXT,
          sourceTreeSha256: TEXT,
          workRootIdentity: TEXT,
        }),
      }),
    }),
  }),
});

/** The closed candidate report schema. */
export const E3_CANDIDATE_REPORT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'status',
    'changedFiles',
    'boundAuthorityFiles',
    'commands',
    'counts',
    'hashes',
    'failedCheckIds',
    'limitations',
    'forbiddenActionCounters',
    'nextGate',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    status: TEXT,
    changedFiles: TEXT_ARRAY,
    boundAuthorityFiles: TEXT_ARRAY,
    commands: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: [
          'ordinal',
          'command',
          'startedAt',
          'finishedAt',
          'exitCode',
          'signal',
          'timedOut',
          'stdoutSha256',
          'stderrSha256',
          'sourceTreeSha256',
          'workRootIdentity',
        ],
        properties: Object.freeze({
          ordinal: INTEGER,
          command: TEXT,
          startedAt: TEXT,
          finishedAt: TEXT,
          exitCode: Object.freeze({ kind: 'number', nullable: true }),
          signal: Object.freeze({ kind: 'string', nullable: true }),
          timedOut: FLAG,
          stdoutSha256: TEXT,
          stderrSha256: TEXT,
          sourceTreeSha256: TEXT,
          workRootIdentity: TEXT,
        }),
      }),
    }),
    counts: NUMBER_MAP,
    hashes: TEXT_MAP,
    failedCheckIds: TEXT_ARRAY,
    limitations: TEXT_ARRAY,
    forbiddenActionCounters: NUMBER_MAP,
    nextGate: TEXT,
  }),
});

/** The closed engine contract schema. */
export const E3_ENGINE_CONTRACT_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'contractSha256',
    'semantics',
    'permissions',
    'limitations',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    contractSha256: TEXT,
    semantics: TEXT_ARRAY,
    permissions: BOOLEAN_MAP,
    limitations: TEXT_ARRAY,
  }),
});

/** The closed input manifest schema. */
export const E3_INPUT_MANIFEST_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'authority',
    'diagnosticFixtures',
    'legacyPublication',
    'fixtureManifestSha256',
    'resolutionMatrixSha256',
    'commandEvidenceSha256',
    'implementationOwner',
    'nextGate',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    authority: TEXT_MAP,
    diagnosticFixtures: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['path', 'sha256'],
        properties: Object.freeze({ path: TEXT, sha256: TEXT }),
      }),
    }),
    legacyPublication: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['path', 'sha256'],
        properties: Object.freeze({ path: TEXT, sha256: TEXT }),
      }),
    }),
    fixtureManifestSha256: TEXT,
    resolutionMatrixSha256: TEXT,
    commandEvidenceSha256: TEXT,
    implementationOwner: TEXT,
    nextGate: TEXT,
  }),
});

/** The closed source-closure row schema. */
export const E3_CLOSURE_ROW_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: ['path', 'sha256'],
  properties: Object.freeze({ path: TEXT, sha256: TEXT }),
});

/** The closed source closures schema. */
export const E3_SOURCE_CLOSURES_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'disjoint',
    'sharedImportAllowlist',
    'note',
    'shared',
    'producer',
    'verifier',
    'publication',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    disjoint: FLAG,
    sharedImportAllowlist: TEXT_ARRAY,
    note: TEXT,
    shared: Object.freeze({ kind: 'array', items: E3_CLOSURE_ROW_SCHEMA }),
    producer: Object.freeze({ kind: 'array', items: E3_CLOSURE_ROW_SCHEMA }),
    verifier: Object.freeze({ kind: 'array', items: E3_CLOSURE_ROW_SCHEMA }),
    publication: Object.freeze({ kind: 'array', items: E3_CLOSURE_ROW_SCHEMA }),
  }),
});

/** The closed final-state bundle schema. */
export const E3_FINAL_STATE_BUNDLE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    fixtures: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['fixtureId', 'finalState'],
        properties: Object.freeze({ fixtureId: TEXT, finalState: E3_PROJECTED_STATE_SCHEMA }),
      }),
    }),
  }),
});

/** The closed session-state bundle schema. */
export const E3_SESSION_STATE_BUNDLE_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    fixtures: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['fixtureId', 'sessionStateSha256s'],
        properties: Object.freeze({ fixtureId: TEXT, sessionStateSha256s: TEXT_ARRAY }),
      }),
    }),
  }),
});

/** The closed fixture manifest schema. */
export const E3_FIXTURE_MANIFEST_SCHEMA: E3SchemaNode = Object.freeze({
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'fixtureCount',
    'fixtures',
    'diagnosticRoot',
    'diagnosticFiles',
  ],
  properties: Object.freeze({
    schemaVersion: TEXT,
    stageId: TEXT,
    attempt: TEXT,
    fixtureCount: INTEGER,
    fixtures: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['fixtureId', 'sourceFixturePath', 'sourceFixtureSha256', 'fileSha256'],
        properties: Object.freeze({
          fixtureId: TEXT,
          sourceFixturePath: TEXT,
          sourceFixtureSha256: TEXT,
          fileSha256: TEXT,
        }),
      }),
    }),
    diagnosticRoot: TEXT,
    diagnosticFiles: Object.freeze({
      kind: 'array',
      items: Object.freeze({
        kind: 'object',
        required: ['path', 'sha256'],
        properties: Object.freeze({ path: TEXT, sha256: TEXT }),
      }),
    }),
  }),
});
