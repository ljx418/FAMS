/**
 * ELG-E2 — the closed payload schema of every event kind.
 *
 * Contract §7 freezes the payload of every one of the seventeen event kinds. This module
 * declares those payloads as CLOSED schemas and exposes one validator that applies them.
 *
 * The producer applies this validator before it writes a journal and the package applies it
 * before it publishes a payload. The verifier owns an INDEPENDENT copy of the same rules in
 * `verifier-v2/`; the two closures share no schema source.
 */

import {
  E2_APPLIED_ACTION_SCHEMA,
  E2_ATTEMPT_SCHEMA,
  E2_CHAIN_SCHEMA,
  E2_FILL_SCHEMA,
  E2_LIABILITY_SCHEMA,
  E2_LOT_SCHEMA,
  E2_ORDER_SCHEMA,
  E2_POSITION_POLICY_SCHEMA,
  E2_RECEIVABLE_SCHEMA,
  E2_RESERVATION_SCHEMA,
  E2_RISK_STATE_SCHEMA,
  E2ObjectSchema,
  E2SchemaNode,
  E2SchemaResult,
  integer,
  nullableInteger,
  nullableText,
  text,
  validateE2Schema,
} from './schemas.js';

/** The allocation row schema. */
export const E2_ALLOCATION_SCHEMA: E2ObjectSchema = {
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
  properties: {
    allocationId: text(),
    lotId: text(),
    owningChainId: nullableText(),
    qty: integer(),
    rawBasisFen: integer(),
    buyCostFen: integer(),
    sellCostFen: integer(),
    realizedPnlFen: integer(),
    lotQtyAfter: integer(),
    lotBasisAfterFen: integer(),
    lotBuyCostAfterFen: integer(),
  },
};

/** The owning-chain delta schema. */
export const E2_OWNING_CHAIN_DELTA_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'owningChainId',
    'qty',
    'basisFen',
    'buyCostFen',
    'sellCostFen',
    'realizedPnlFen',
  ],
  properties: {
    owningChainId: text(),
    qty: integer(),
    basisFen: integer(),
    buyCostFen: integer(),
    sellCostFen: integer(),
    realizedPnlFen: integer(),
  },
};

/** The lot transform schema. */
export const E2_LOT_TRANSFORM_SCHEMA: E2ObjectSchema = {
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
  properties: {
    lotId: text(),
    qtyBefore: integer(),
    qtyAfter: integer(),
    settledQtyBefore: integer(),
    settledQtyAfter: integer(),
    basisBeforeFen: integer(),
    basisAfterFen: integer(),
    buyCostBeforeFen: integer(),
    buyCostAfterFen: integer(),
  },
};

/** A nullable row schema: the row is present and explicit, and it may be null. */
function nullableRow(schema: E2ObjectSchema): E2SchemaNode {
  return { ...schema, nullable: true };
}

/** The initialization object schema of the genesis event. */
const E2_INITIALIZATION_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'initialCashFen',
    'orders',
    'reservations',
    'attempts',
    'fills',
    'lots',
    'chains',
    'receivables',
    'liabilities',
    'appliedActions',
    'positionPolicies',
    'riskStates',
  ],
  properties: {
    initialCashFen: integer(),
    orders: { kind: 'array', items: E2_ORDER_SCHEMA },
    reservations: { kind: 'array', items: E2_RESERVATION_SCHEMA },
    attempts: { kind: 'array', items: E2_ATTEMPT_SCHEMA },
    fills: { kind: 'array', items: E2_FILL_SCHEMA },
    lots: { kind: 'array', items: E2_LOT_SCHEMA },
    chains: { kind: 'array', items: E2_CHAIN_SCHEMA },
    receivables: { kind: 'array', items: E2_RECEIVABLE_SCHEMA },
    liabilities: { kind: 'array', items: E2_LIABILITY_SCHEMA },
    appliedActions: { kind: 'array', items: E2_APPLIED_ACTION_SCHEMA },
    positionPolicies: { kind: 'array', items: E2_POSITION_POLICY_SCHEMA },
    riskStates: { kind: 'array', items: E2_RISK_STATE_SCHEMA },
  },
};

/** The closed payload schema of every event kind of contract §7. */
export const E2_EVENT_PAYLOAD_SCHEMAS: Readonly<Record<string, E2ObjectSchema>> = Object.freeze({
  ENGINE_INITIALIZED: {
    kind: 'object',
    required: ['initialization', 'initializationSha256'],
    properties: {
      initialization: E2_INITIALIZATION_SCHEMA,
      initializationSha256: text(),
    },
  },
  MARKET_FACTS_BOUND: {
    kind: 'object',
    required: [
      'sessionFactSha256',
      'symbolFactBindings',
      'rawMarksFen',
      'qfqSignalBindings',
      'navMarkFactIds',
    ],
    properties: {
      sessionFactSha256: text(),
      symbolFactBindings: {
        kind: 'array',
        items: {
          kind: 'object',
          required: ['symbol', 'factSha256'],
          properties: { symbol: text(), factSha256: text() },
        },
      },
      rawMarksFen: {
        kind: 'array',
        items: {
          kind: 'object',
          required: ['symbol', 'rawCloseFen'],
          properties: { symbol: text(), rawCloseFen: integer() },
        },
      },
      qfqSignalBindings: {
        kind: 'array',
        items: {
          kind: 'object',
          required: ['symbol', 'qfqCloseFen'],
          properties: { symbol: text(), qfqCloseFen: integer() },
        },
      },
      navMarkFactIds: { kind: 'array', items: text() },
    },
  },
  CHAIN_CREATED: {
    kind: 'object',
    required: ['chain'],
    properties: { chain: E2_CHAIN_SCHEMA },
  },
  CHAIN_STATE_CHANGED: {
    kind: 'object',
    required: ['chainId', 'fromState', 'toState', 'reasonCode'],
    properties: {
      chainId: text(),
      fromState: text(),
      toState: text(),
      reasonCode: text(),
    },
  },
  ORDER_CREATED: {
    kind: 'object',
    required: ['order'],
    properties: { order: E2_ORDER_SCHEMA },
  },
  RESERVATION_CREATED: {
    kind: 'object',
    required: ['reservation', 'availableCashDecreaseFen'],
    properties: {
      reservation: E2_RESERVATION_SCHEMA,
      availableCashDecreaseFen: integer(),
    },
  },
  ATTEMPT_RECORDED: {
    kind: 'object',
    required: [
      'attemptId',
      'orderId',
      'attemptNo',
      'sessionIndex',
      'outcome',
      'reasonCode',
      'requestedQty',
      'remainingBeforeQty',
      'maxFillQty',
      'filledQty',
      'rawOpenFen',
    ],
    properties: {
      attemptId: text(),
      orderId: text(),
      attemptNo: integer(),
      sessionIndex: integer(),
      outcome: { kind: 'string', enum: ['FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED'] },
      reasonCode: nullableText(),
      requestedQty: integer(),
      remainingBeforeQty: integer(),
      maxFillQty: nullableInteger(),
      filledQty: integer(),
      rawOpenFen: nullableInteger(),
    },
  },
  BUY_FILL_APPLIED: {
    kind: 'object',
    required: [
      'fill',
      'reservationId',
      'reservedCashConsumedFen',
      'availableCashConsumedFen',
      'reservationReleasedFen',
      'orderFilledDeltaQty',
      'lotAfter',
    ],
    properties: {
      fill: E2_FILL_SCHEMA,
      reservationId: nullableText(),
      reservedCashConsumedFen: integer(),
      availableCashConsumedFen: integer(),
      reservationReleasedFen: integer(),
      orderFilledDeltaQty: integer(),
      lotAfter: E2_LOT_SCHEMA,
    },
  },
  SELL_FILL_APPLIED: {
    kind: 'object',
    required: [
      'fill',
      'orderFilledDeltaQty',
      'cashIncreaseFen',
      'allocations',
      'owningChainDeltas',
      'unassignedRealizedPnlDeltaFen',
    ],
    properties: {
      fill: E2_FILL_SCHEMA,
      orderFilledDeltaQty: integer(),
      cashIncreaseFen: integer(),
      allocations: { kind: 'array', items: E2_ALLOCATION_SCHEMA },
      owningChainDeltas: { kind: 'array', items: E2_OWNING_CHAIN_DELTA_SCHEMA },
      unassignedRealizedPnlDeltaFen: integer(),
    },
  },
  ORDER_TERMINATED: {
    kind: 'object',
    required: [
      'orderId',
      'fromState',
      'toState',
      'filledQty',
      'expiredOrCancelledQty',
      'reservationId',
      'reservationReleasedFen',
      'reasonCode',
    ],
    properties: {
      orderId: text(),
      fromState: text(),
      toState: text(),
      filledQty: integer(),
      expiredOrCancelledQty: integer(),
      reservationId: nullableText(),
      reservationReleasedFen: integer(),
      reasonCode: text(),
    },
  },
  LOT_SETTLED: {
    kind: 'object',
    required: ['lotId', 'settledQtyBefore', 'settledQtyAfter'],
    properties: {
      lotId: text(),
      settledQtyBefore: integer(),
      settledQtyAfter: integer(),
    },
  },
  COMPANY_ACTION_APPLIED: {
    kind: 'object',
    required: [
      'actionId',
      'factSha256',
      'symbol',
      'actionType',
      'entitledLotIds',
      'shareFactorNumerator',
      'shareFactorDenominator',
      'dividendPerShareFen',
      'lotTransforms',
      'createdReceivable',
    ],
    properties: {
      actionId: text(),
      factSha256: text(),
      symbol: text(),
      actionType: { kind: 'string', enum: ['CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'] },
      entitledLotIds: { kind: 'array', items: text() },
      shareFactorNumerator: nullableInteger(),
      shareFactorDenominator: nullableInteger(),
      dividendPerShareFen: nullableInteger(),
      lotTransforms: { kind: 'array', items: E2_LOT_TRANSFORM_SCHEMA },
      createdReceivable: nullableRow(E2_RECEIVABLE_SCHEMA),
    },
  },
  RECEIVABLE_TO_PENDING: {
    kind: 'object',
    required: ['receivableId', 'netFen', 'fromState', 'toState'],
    properties: {
      receivableId: text(),
      netFen: integer(),
      fromState: { kind: 'string', const: 'RECEIVABLE' },
      toState: { kind: 'string', const: 'PENDING_CREDIT' },
    },
  },
  PENDING_CASH_CREDITED: {
    kind: 'object',
    required: ['receivableId', 'netFen', 'fromState', 'toState'],
    properties: {
      receivableId: text(),
      netFen: integer(),
      fromState: { kind: 'string', const: 'PENDING_CREDIT' },
      toState: { kind: 'string', const: 'CREDITED' },
    },
  },
  POSITION_POLICY_CHANGED: {
    kind: 'object',
    required: ['symbol', 'before', 'after', 'reasonCode'],
    properties: {
      symbol: text(),
      before: E2_POSITION_POLICY_SCHEMA,
      after: E2_POSITION_POLICY_SCHEMA,
      reasonCode: text(),
    },
  },
  RISK_STATE_CHANGED: {
    kind: 'object',
    required: ['scopeId', 'localOrGlobal', 'before', 'after', 'triggerKind', 'priorityRank'],
    properties: {
      scopeId: text(),
      localOrGlobal: { kind: 'string', enum: ['LOCAL', 'GLOBAL'] },
      before: E2_RISK_STATE_SCHEMA,
      after: E2_RISK_STATE_SCHEMA,
      triggerKind: text(),
      priorityRank: integer(),
    },
  },
  SESSION_CLOSED: {
    kind: 'object',
    required: [
      'sessionIndex',
      'sessionDate',
      'priorJournalPrefixSha256',
      'preCloseStateSha256',
      'navFen',
      'markedCoreFen',
      'markedTacticalFen',
    ],
    properties: {
      sessionIndex: integer(),
      sessionDate: text(),
      priorJournalPrefixSha256: text(),
      preCloseStateSha256: text(),
      navFen: integer(),
      markedCoreFen: integer(),
      markedTacticalFen: integer(),
    },
  },
});

/** Validate the payload of one event against the closed schema of its kind. */
export function validateE2EventPayload(kind: string, payload: unknown): E2SchemaResult {
  const schema = E2_EVENT_PAYLOAD_SCHEMAS[kind];
  if (schema === undefined) {
    return { valid: false, errors: [`the event kind ${kind} has no declared payload schema`] };
  }
  return validateE2Schema(schema, payload);
}

/** Validate every event of a journal against the closed payload schemas. */
export function validateE2JournalPayloads(
  events: readonly { readonly kind: string; readonly payload: unknown }[],
): E2SchemaResult {
  const errors: string[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    const result = validateE2EventPayload(event.kind, event.payload);
    if (!result.valid) {
      errors.push(`the event ${index} (${event.kind}): ${result.errors.join('; ')}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** The schema result shape re-exported for the callers of this module. */
export type { E2SchemaResult };
