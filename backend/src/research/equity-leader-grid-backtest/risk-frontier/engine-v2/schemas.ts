/**
 * ELG-E2 — the closed artifact schemas and the local closed-shape validator.
 *
 * Every E2 artifact is closed: a missing field and an unknown field both fail. The validator
 * is LOCAL to the producer closure; the verifier owns its own validator so that the two
 * source closures stay disjoint.
 */

import {
  E2_CANDIDATE_REPORT_SCHEMA_VERSION,
  E2_COMMAND_EVIDENCE_SCHEMA_VERSION,
  E2_ENGINE_CONTRACT_SCHEMA_VERSION,
  E2_EVENT_SCHEMA_VERSION,
  E2_EVENT_KINDS,
  E2_FIXTURE_MANIFEST_SCHEMA_VERSION,
  E2_FIXTURE_SCHEMA_VERSION,
  E2_INPUT_MANIFEST_SCHEMA_VERSION,
  E2_ROOT_ARTIFACT_SCHEMA_VERSION,
  E2_SOURCE_CLOSURES_SCHEMA_VERSION,
  E2_STATE_SCHEMA_VERSION,
  E2_VERIFICATION_REPORT_SCHEMA_VERSION,
} from './types.js';

/** A closed object schema. */
export interface E2ObjectSchema {
  readonly kind: 'object';
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, E2SchemaNode>>;
  /** the object may be absent and carry an explicit null instead */
  readonly nullable?: boolean;
}

/** A typed array schema. */
export interface E2ArraySchema {
  readonly kind: 'array';
  readonly items: E2SchemaNode;
}

/** A typed scalar schema. */
export interface E2ScalarSchema {
  readonly kind: 'string' | 'number' | 'boolean';
  readonly nullable?: boolean;
  readonly enum?: readonly (string | number)[];
  readonly const?: string | number | boolean;
  readonly minimum?: number;
  readonly minLength?: number;
  readonly pattern?: RegExp;
}

/** A free-form string-keyed map schema. */
export interface E2MapSchema {
  readonly kind: 'map';
  readonly value: 'string' | 'number' | 'boolean' | 'string[]' | 'number[]';
}

/** Any JSON value. */
export interface E2AnySchema {
  readonly kind: 'any';
}

/** One schema node. */
export type E2SchemaNode =
  | E2ObjectSchema
  | E2ArraySchema
  | E2ScalarSchema
  | E2MapSchema
  | E2AnySchema;

/** The result of one closed-shape validation. */
export interface E2SchemaResult {
  readonly valid: boolean;
  readonly errors: string[];
}

/** Validate a document against a closed schema. */
export function validateE2Schema(
  schema: E2SchemaNode,
  document: unknown,
  path = '$',
): E2SchemaResult {
  const errors: string[] = [];
  const walk = (node: E2SchemaNode, value: unknown, at: string): void => {
    if (node.kind === 'any') return;
    if (node.kind === 'object') {
      if (value === null && node.nullable === true) return;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${at} is not an object`);
        return;
      }
      const record = value as Record<string, unknown>;
      for (const key of node.required) {
        if (!(key in record)) errors.push(`${at}.${key} is missing`);
      }
      for (const key of Object.keys(record)) {
        const child = node.properties[key];
        if (child === undefined) {
          errors.push(`${at}.${key} is not allowed`);
          continue;
        }
        walk(child, record[key], `${at}.${key}`);
      }
      return;
    }
    if (node.kind === 'array') {
      if (!Array.isArray(value)) {
        errors.push(`${at} is not an array`);
        return;
      }
      value.forEach((entry, index) => walk(node.items, entry, `${at}[${index}]`));
      return;
    }
    if (node.kind === 'map') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${at} is not an object`);
        return;
      }
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (node.value === 'number') {
          if (typeof entry !== 'number' || !Number.isFinite(entry)) {
            errors.push(`${at}.${key} is not a finite number`);
          }
          continue;
        }
        if (node.value === 'boolean') {
          if (typeof entry !== 'boolean') errors.push(`${at}.${key} is not a boolean`);
          continue;
        }
        if (node.value === 'string[]') {
          if (!Array.isArray(entry) || entry.some((item) => typeof item !== 'string')) {
            errors.push(`${at}.${key} is not an array of strings`);
          }
          continue;
        }
        if (node.value === 'number[]') {
          if (
            !Array.isArray(entry) ||
            entry.some((item) => typeof item !== 'number' || !Number.isFinite(item))
          ) {
            errors.push(`${at}.${key} is not an array of finite numbers`);
          }
          continue;
        }
        if (typeof entry !== 'string') errors.push(`${at}.${key} is not a string`);
      }
      return;
    }
    if (value === null) {
      if (node.nullable === true) return;
      errors.push(`${at} is null`);
      return;
    }
    if (node.kind === 'string') {
      if (typeof value !== 'string') {
        errors.push(`${at} is not a string`);
        return;
      }
      if (node.const !== undefined && value !== node.const) {
        errors.push(`${at} is not the constant ${String(node.const)}`);
      }
      if (node.enum !== undefined && !node.enum.includes(value)) {
        errors.push(`${at} is not one of ${node.enum.join(',')}`);
      }
      if (node.minLength !== undefined && value.length < node.minLength) {
        errors.push(`${at} is shorter than ${node.minLength}`);
      }
      if (node.pattern !== undefined && !node.pattern.test(value)) {
        errors.push(`${at} does not match the required pattern`);
      }
      return;
    }
    if (node.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push(`${at} is not a finite number`);
        return;
      }
      if (!Number.isSafeInteger(value)) errors.push(`${at} is not an integer`);
      if (node.const !== undefined && value !== node.const) {
        errors.push(`${at} is not the constant ${String(node.const)}`);
      }
      if (node.enum !== undefined && !node.enum.includes(value)) {
        errors.push(`${at} is not one of ${node.enum.join(',')}`);
      }
      if (node.minimum !== undefined && value < node.minimum) {
        errors.push(`${at} is below ${node.minimum}`);
      }
      return;
    }
    if (typeof value !== 'boolean') errors.push(`${at} is not a boolean`);
  };
  walk(schema, document, path);
  return { valid: errors.length === 0, errors };
}

/** A required string field. */
export const text = (): E2ScalarSchema => ({ kind: 'string', minLength: 1 });
/** A required integer field. */
export const integer = (): E2ScalarSchema => ({ kind: 'number' });
/** A nullable integer field. */
export const nullableInteger = (): E2ScalarSchema => ({ kind: 'number', nullable: true });
/** A nullable string field. */
export const nullableText = (): E2ScalarSchema => ({ kind: 'string', nullable: true });
/** A boolean field. */
export const flag = (): E2ScalarSchema => ({ kind: 'boolean' });

/** The order row schema. */
export const E2_ORDER_SCHEMA: E2ObjectSchema = {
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
  properties: {
    orderId: text(),
    chainId: nullableText(),
    generation: integer(),
    symbol: text(),
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    side: { kind: 'string', enum: ['buy', 'sell'] },
    orderType: {
      kind: 'string',
      enum: [
        'MARKETABLE_RAW_OPEN_BUY',
        'MARKETABLE_RAW_OPEN_SELL',
        'LIMIT_RAW_OPEN_BUY',
        'LIMIT_RAW_OPEN_SELL',
      ],
    },
    reason: text(),
    requestedQty: integer(),
    filledQty: integer(),
    remainingQty: integer(),
    limitPriceFen: nullableInteger(),
    createdSessionIndex: integer(),
    earliestSessionIndex: integer(),
    state: {
      kind: 'string',
      enum: [
        'INTENT',
        'RESERVED',
        'SUBMITTED',
        'PARTIALLY_FILLED',
        'FILLED',
        'CANCELLED',
        'EXPIRED',
      ],
    },
  },
};

/** The reservation row schema. */
export const E2_RESERVATION_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'reservationId',
    'orderId',
    'initialAmountFen',
    'remainingAmountFen',
    'state',
  ],
  properties: {
    reservationId: text(),
    orderId: text(),
    initialAmountFen: integer(),
    remainingAmountFen: integer(),
    state: { kind: 'string', enum: ['ACTIVE', 'RELEASED'] },
  },
};

/** The attempt row schema. */
export const E2_ATTEMPT_SCHEMA: E2ObjectSchema = {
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
};

/** The fill row schema. */
export const E2_FILL_SCHEMA: E2ObjectSchema = {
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
  properties: {
    fillId: text(),
    orderId: text(),
    declaredChainId: nullableText(),
    symbol: text(),
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    side: { kind: 'string', enum: ['buy', 'sell'] },
    qty: integer(),
    rawOpenFen: integer(),
    rawNotionalFen: integer(),
    costBps: integer(),
    costFen: integer(),
    cashDeltaFen: integer(),
    allocationIds: { kind: 'array', items: text() },
  },
};

/** The lot row schema. */
export const E2_LOT_SCHEMA: E2ObjectSchema = {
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
  properties: {
    lotId: text(),
    symbol: text(),
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    owningChainId: nullableText(),
    acquiredSessionIndex: integer(),
    settlesAtSessionIndex: nullableInteger(),
    qty: integer(),
    settledQty: integer(),
    remainingRawBasisFen: integer(),
    allocatedBuyCostFen: integer(),
    realizedPnlFen: integer(),
  },
};

/** The chain row schema. */
export const E2_CHAIN_SCHEMA: E2ObjectSchema = {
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
  properties: {
    chainId: text(),
    kind: { kind: 'string', enum: ['parent_buy', 'child_sell', 'conditional_rebuy'] },
    parentChainId: nullableText(),
    owningChainId: text(),
    generation: integer(),
    symbol: text(),
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    gridLevel: integer(),
    state: {
      kind: 'string',
      enum: [
        'INTENT',
        'RESERVED',
        'SUBMITTED',
        'PARTIALLY_FILLED',
        'FILLED',
        'CANCELLED',
        'EXPIRED',
      ],
    },
    memberLotIds: { kind: 'array', items: text() },
    anchorRawFen: nullableInteger(),
    executionRealizedPnlFen: integer(),
    ownedRealizedPnlFen: integer(),
  },
};

/** The receivable row schema. */
export const E2_RECEIVABLE_SCHEMA: E2ObjectSchema = {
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
  properties: {
    receivableId: text(),
    actionId: text(),
    symbol: text(),
    grossFen: integer(),
    taxFen: integer(),
    netFen: integer(),
    state: { kind: 'string', enum: ['RECEIVABLE', 'PENDING_CREDIT', 'CREDITED'] },
    createdSessionIndex: integer(),
    paySessionIndex: nullableInteger(),
    pendingSessionIndex: nullableInteger(),
    creditedSessionIndex: nullableInteger(),
  },
};

/** The liability row schema. */
export const E2_LIABILITY_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['liabilityId', 'sourceId', 'amountFen', 'state'],
  properties: {
    liabilityId: text(),
    sourceId: text(),
    amountFen: integer(),
    state: { kind: 'string', enum: ['OPEN', 'SETTLED'] },
  },
};

/** The applied-action row schema. */
export const E2_APPLIED_ACTION_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'actionId',
    'factSha256',
    'symbol',
    'actionType',
    'effectiveSessionIndex',
    'appliedEventId',
  ],
  properties: {
    actionId: text(),
    factSha256: text(),
    symbol: text(),
    actionType: text(),
    effectiveSessionIndex: integer(),
    appliedEventId: text(),
  },
};

/** The market-facts row schema. */
export const E2_MARKET_FACTS_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'sessionIndex',
    'sessionFactSha256',
    'symbolFactBindings',
    'rawMarksFen',
    'qfqSignalBindings',
    'navMarkFactIds',
  ],
  properties: {
    sessionIndex: integer(),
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
};

/** The position-policy row schema. */
export const E2_POSITION_POLICY_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'symbol',
    'lastVerifiedRawCloseFen',
    'signalPeakRawFen',
    'profitTier1Taken',
    'profitTier2Taken',
    'liquidationGeneration',
  ],
  properties: {
    symbol: text(),
    lastVerifiedRawCloseFen: nullableInteger(),
    signalPeakRawFen: nullableInteger(),
    profitTier1Taken: flag(),
    profitTier2Taken: flag(),
    liquidationGeneration: integer(),
  },
};

/** The risk-state row schema. */
export const E2_RISK_STATE_SCHEMA: E2ObjectSchema = {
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
  properties: {
    scopeId: text(),
    localOrGlobal: { kind: 'string', enum: ['LOCAL', 'GLOBAL'] },
    state: text(),
    reportingPeakFen: integer(),
    policyPeakFen: integer(),
    drawdownPpm: integer(),
    durationCounter: integer(),
    cooldownUntilIndex: nullableInteger(),
    recoveryCounter: integer(),
    targetExposurePpm: integer(),
    scalePpm: integer(),
  },
};

/** The session-close row schema. */
export const E2_SESSION_CLOSE_SCHEMA: E2ObjectSchema = {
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
  properties: {
    sessionIndex: integer(),
    sessionDate: text(),
    preCloseStateSha256: text(),
    priorJournalPrefixSha256: text(),
    navFen: integer(),
    markedCoreFen: integer(),
    markedTacticalFen: integer(),
    closedByEventId: text(),
  },
};

/** The projected state schema. */
export const E2_STATE_SCHEMA: E2ObjectSchema = {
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
    'attempts',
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
  properties: {
    schemaVersion: { kind: 'string', const: E2_STATE_SCHEMA_VERSION },
    fixtureId: text(),
    armId: text(),
    cellId: text(),
    lastSequence: integer(),
    lastEventSha256: text(),
    lastClosedSessionIndex: integer(),
    availableCashFen: integer(),
    reservedCashFen: integer(),
    pendingCashCreditFen: integer(),
    receivablesFen: integer(),
    liabilitiesFen: integer(),
    unassignedRealizedPnlFen: integer(),
    cumulativeCostFen: integer(),
    orders: { kind: 'array', items: E2_ORDER_SCHEMA },
    reservations: { kind: 'array', items: E2_RESERVATION_SCHEMA },
    attempts: { kind: 'array', items: E2_ATTEMPT_SCHEMA },
    fills: { kind: 'array', items: E2_FILL_SCHEMA },
    lots: { kind: 'array', items: E2_LOT_SCHEMA },
    chains: { kind: 'array', items: E2_CHAIN_SCHEMA },
    receivables: { kind: 'array', items: E2_RECEIVABLE_SCHEMA },
    liabilities: { kind: 'array', items: E2_LIABILITY_SCHEMA },
    appliedActions: { kind: 'array', items: E2_APPLIED_ACTION_SCHEMA },
    marketFacts: { kind: 'array', items: E2_MARKET_FACTS_SCHEMA },
    positionPolicies: { kind: 'array', items: E2_POSITION_POLICY_SCHEMA },
    riskStates: { kind: 'array', items: E2_RISK_STATE_SCHEMA },
    sessionCloses: { kind: 'array', items: E2_SESSION_CLOSE_SCHEMA },
  },
};

/** The symbol-fact schema. */
export const E2_SYMBOL_FACT_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'factId',
    'symbol',
    'observedAt',
    'effectiveAt',
    'grade',
    'qfqOpenFen',
    'qfqHighFen',
    'qfqLowFen',
    'qfqCloseFen',
    'qfqAtr20Fen',
    'rawOpenFen',
    'rawHighFen',
    'rawLowFen',
    'rawCloseFen',
    'rawVolume',
    'maxFillQty',
    'isSuspended',
    'isSt',
    'upperLimitFen',
    'lowerLimitFen',
    'qfqProvenanceId',
    'rawProvenanceId',
    'trendValid',
    'factSha256',
  ],
  properties: {
    factId: text(),
    symbol: text(),
    observedAt: text(),
    effectiveAt: text(),
    grade: { kind: 'string', enum: ['A', 'B', 'C', 'U'] },
    qfqOpenFen: nullableInteger(),
    qfqHighFen: nullableInteger(),
    qfqLowFen: nullableInteger(),
    qfqCloseFen: nullableInteger(),
    qfqAtr20Fen: nullableInteger(),
    rawOpenFen: nullableInteger(),
    rawHighFen: nullableInteger(),
    rawLowFen: nullableInteger(),
    rawCloseFen: nullableInteger(),
    rawVolume: nullableInteger(),
    maxFillQty: nullableInteger(),
    isSuspended: { kind: 'boolean', nullable: true },
    isSt: { kind: 'boolean', nullable: true },
    upperLimitFen: nullableInteger(),
    lowerLimitFen: nullableInteger(),
    qfqProvenanceId: text(),
    rawProvenanceId: text(),
    trendValid: { kind: 'boolean', nullable: true },
    factSha256: text(),
  },
};

/** The company-action fact schema. */
export const E2_COMPANY_ACTION_FACT_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'factId',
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
    'factSha256',
  ],
  properties: {
    factId: text(),
    actionId: text(),
    symbol: text(),
    actionType: { kind: 'string', enum: ['CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'] },
    announcedAt: text(),
    recordDate: nullableText(),
    exDate: nullableText(),
    payDate: nullableText(),
    dividendPerShareFen: nullableInteger(),
    shareFactorNumerator: nullableInteger(),
    shareFactorDenominator: nullableInteger(),
    factSha256: text(),
  },
};

/** The session-fact schema. */
export const E2_SESSION_FACT_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'factId',
    'sessionIndex',
    'sessionDate',
    'sessionCloseAt',
    'isCanonicalSession',
    'regime',
    'breadth20Ppm',
    'breadth60Ppm',
    'selectedSymbols',
    'symbolWeights',
    'factSha256',
  ],
  properties: {
    factId: text(),
    sessionIndex: integer(),
    sessionDate: text(),
    sessionCloseAt: text(),
    isCanonicalSession: flag(),
    regime: { kind: 'string', enum: ['strong', 'riskOn', 'recovery', 'riskOff'] },
    breadth20Ppm: { kind: 'number', nullable: true },
    breadth60Ppm: { kind: 'number', nullable: true },
    selectedSymbols: { kind: 'array', items: text() },
    symbolWeights: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['symbol', 'weightPpm'],
        properties: { symbol: text(), weightPpm: integer() },
      },
    },
    factSha256: text(),
  },
};

/** The fixture schema. */
export const E2_FIXTURE_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'fixtureId',
    'sourceFixturePath',
    'sourceFixtureSha256',
    'armId',
    'cellId',
    'depthProfileId',
    'durationPolicyId',
    'costSliceId',
    'initialization',
    'sessions',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_FIXTURE_SCHEMA_VERSION },
    fixtureId: text(),
    sourceFixturePath: text(),
    sourceFixtureSha256: text(),
    armId: text(),
    cellId: text(),
    depthProfileId: text(),
    durationPolicyId: text(),
    costSliceId: text(),
    initialization: {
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
    },
    sessions: {
      kind: 'array',
      items: {
        kind: 'object',
        required: [
          'sessionIndex',
          'sessionDate',
          'isCanonicalSession',
          'sessionCloseAt',
          'sessionFact',
          'symbolFacts',
          'companyActionFacts',
          'expectedVectorId',
        ],
        properties: {
          sessionIndex: integer(),
          sessionDate: text(),
          isCanonicalSession: flag(),
          sessionCloseAt: text(),
          sessionFact: E2_SESSION_FACT_SCHEMA,
          symbolFacts: { kind: 'array', items: E2_SYMBOL_FACT_SCHEMA },
          companyActionFacts: { kind: 'array', items: E2_COMPANY_ACTION_FACT_SCHEMA },
          expectedVectorId: text(),
        },
      },
    },
  },
};

/** The event envelope schema. */
export const E2_EVENT_ENVELOPE_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: E2_EVENT_SCHEMA_VERSION },
    eventId: text(),
    fixtureId: text(),
    sequence: integer(),
    previousEventSha256: text(),
    eventSha256: text(),
    sessionIndex: integer(),
    sessionDate: text(),
    kind: { kind: 'string', enum: [...E2_EVENT_KINDS] },
    sourceFactIds: { kind: 'array', items: text() },
    payload: { kind: 'any' },
  },
};

/** The journal entry of one fixture inside the root artifact. */
export const E2_JOURNAL_ENTRY_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'fixtureId',
    'sourceFixtureSha256',
    'sourceFileSha256',
    'sessionCount',
    'eventCount',
    'events',
  ],
  properties: {
    fixtureId: text(),
    sourceFixtureSha256: text(),
    sourceFileSha256: text(),
    sessionCount: integer(),
    eventCount: integer(),
    events: { kind: 'array', items: E2_EVENT_ENVELOPE_SCHEMA },
  },
};

/** The final-state entry of one fixture inside the root artifact. */
export const E2_FINAL_STATE_ENTRY_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['fixtureId', 'finalState'],
  properties: {
    fixtureId: text(),
    finalState: E2_STATE_SCHEMA,
  },
};

/** The session-state entry of one fixture inside the root artifact. */
export const E2_SESSION_STATE_ENTRY_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['fixtureId', 'sessionStateSha256s'],
  properties: {
    fixtureId: text(),
    sessionStateSha256s: { kind: 'array', items: text() },
  },
};

/**
 * The root artifact schema.
 *
 * The root artifact of one root carries the WHOLE cohort: the journal of every fixture, the
 * final state of every fixture and the per-session state digests of every fixture. The
 * declaration matches that shape exactly, and the validator is executed by the producer, by
 * the package and by the independent verifier.
 */
export const E2_ROOT_ARTIFACT_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'fixtureManifestSha256',
    'sourceClosureSha256',
    'permissions',
    'counts',
    'journal',
    'finalState',
    'sessionStateSha256s',
    'limitations',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_ROOT_ARTIFACT_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    fixtureManifestSha256: text(),
    sourceClosureSha256: text(),
    permissions: { kind: 'map', value: 'boolean' },
    counts: { kind: 'map', value: 'number' },
    journal: { kind: 'array', items: E2_JOURNAL_ENTRY_SCHEMA },
    finalState: { kind: 'array', items: E2_FINAL_STATE_ENTRY_SCHEMA },
    sessionStateSha256s: { kind: 'array', items: E2_SESSION_STATE_ENTRY_SCHEMA },
    limitations: { kind: 'array', items: text() },
  },
};

/** The verification report schema. */
export const E2_VERIFICATION_REPORT_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: E2_VERIFICATION_REPORT_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    status: text(),
    observedFixtureIds: { kind: 'array', items: text() },
    expectedEventCount: integer(),
    observedEventCount: integer(),
    verifiedBoundaryCount: integer(),
    failedCheckIds: { kind: 'array', items: text() },
    checks: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['checkId', 'name', 'ok', 'detail'],
        properties: {
          checkId: text(),
          name: text(),
          ok: flag(),
          detail: text(),
        },
      },
    },
    hashes: { kind: 'map', value: 'string' },
    permissions: { kind: 'map', value: 'boolean' },
  },
};

/** The candidate report schema. */
export const E2_CANDIDATE_REPORT_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: E2_CANDIDATE_REPORT_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    status: text(),
    changedFiles: { kind: 'array', items: text() },
    boundAuthorityFiles: { kind: 'array', items: text() },
    commands: {
      kind: 'array',
      items: {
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
        properties: {
          ordinal: integer(),
          command: text(),
          startedAt: text(),
          finishedAt: text(),
          exitCode: { kind: 'number', nullable: true },
          signal: { kind: 'string', nullable: true },
          timedOut: flag(),
          stdoutSha256: text(),
          stderrSha256: text(),
          sourceTreeSha256: text(),
          workRootIdentity: text(),
        },
      },
    },
    counts: { kind: 'map', value: 'number' },
    hashes: { kind: 'map', value: 'string' },
    failedCheckIds: { kind: 'array', items: text() },
    limitations: { kind: 'array', items: text() },
    forbiddenActionCounters: { kind: 'map', value: 'number' },
    nextGate: text(),
  },
};

/** The command evidence schema. */
export const E2_COMMAND_EVIDENCE_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: E2_COMMAND_EVIDENCE_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    status: { kind: 'string', enum: ['COMPLETED', 'BLOCKED'] },
    timeoutMs: integer(),
    sourceTreeSha256: text(),
    commandCount: integer(),
    commands: {
      kind: 'array',
      items: {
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
        properties: {
          ordinal: integer(),
          command: text(),
          startedAt: text(),
          finishedAt: text(),
          exitCode: { kind: 'number', nullable: true },
          signal: { kind: 'string', nullable: true },
          timedOut: flag(),
          stdoutSha256: text(),
          stderrSha256: text(),
          sourceTreeSha256: text(),
          workRootIdentity: text(),
        },
      },
    },
  },
};

/** The engine contract schema. */
export const E2_ENGINE_CONTRACT_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'contractSha256',
    'fixtureSchemaSha256',
    'initialCashFen',
    'buyLotSize',
    'costSliceBps',
    'eventKinds',
    'sessionEventOrder',
    'transitionOwnership',
    'conservationFormula',
    'canonicalRules',
    'identityRules',
    'fixtureConversionRules',
    'companyActionRules',
    'settlementRules',
    'chainRules',
    'decisionPriority',
    'regimeBudgetPpm',
    'riskConstants',
    'positionConstants',
    'gridConstants',
    'permissions',
    'permissionKeys',
    'limitations',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_ENGINE_CONTRACT_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    contractSha256: text(),
    fixtureSchemaSha256: text(),
    initialCashFen: integer(),
    buyLotSize: integer(),
    costSliceBps: { kind: 'map', value: 'number' },
    eventKinds: { kind: 'array', items: text() },
    sessionEventOrder: { kind: 'array', items: text() },
    transitionOwnership: { kind: 'map', value: 'string[]' },
    conservationFormula: text(),
    canonicalRules: { kind: 'array', items: text() },
    identityRules: { kind: 'array', items: text() },
    fixtureConversionRules: { kind: 'array', items: text() },
    companyActionRules: { kind: 'array', items: text() },
    settlementRules: { kind: 'array', items: text() },
    chainRules: { kind: 'array', items: text() },
    decisionPriority: { kind: 'array', items: text() },
    regimeBudgetPpm: { kind: 'map', value: 'number' },
    riskConstants: { kind: 'map', value: 'number' },
    positionConstants: { kind: 'map', value: 'number' },
    gridConstants: { kind: 'map', value: 'number' },
    permissions: { kind: 'map', value: 'boolean' },
    permissionKeys: { kind: 'array', items: text() },
    limitations: { kind: 'array', items: text() },
  },
};

/** The input manifest schema. */
export const E2_INPUT_MANIFEST_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'authority',
    'diagnosticFixtures',
    'legacyPublication',
    'fixtureManifestSha256',
    'commandEvidenceSha256',
    'implementationOwner',
    'nextGate',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_INPUT_MANIFEST_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    authority: { kind: 'map', value: 'string' },
    diagnosticFixtures: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['path', 'sha256'],
        properties: { path: text(), sha256: text() },
      },
    },
    legacyPublication: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['path', 'sha256'],
        properties: { path: text(), sha256: text() },
      },
    },
    fixtureManifestSha256: text(),
    commandEvidenceSha256: text(),
    implementationOwner: text(),
    nextGate: text(),
  },
};

/** The source closure row schema. */
export const E2_SOURCE_CLOSURE_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['closure', 'files', 'treeSha256'],
  properties: {
    closure: { kind: 'string', enum: ['producer', 'verifier', 'publication'] },
    files: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['path', 'sha256'],
        properties: { path: text(), sha256: text() },
      },
    },
    treeSha256: text(),
  },
};

/** The source closures schema. */
export const E2_SOURCE_CLOSURES_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'disjoint',
    'sharedImportAllowlist',
    'producer',
    'verifier',
    'publication',
    'note',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_SOURCE_CLOSURES_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    disjoint: flag(),
    sharedImportAllowlist: { kind: 'array', items: text() },
    producer: E2_SOURCE_CLOSURE_SCHEMA,
    verifier: E2_SOURCE_CLOSURE_SCHEMA,
    publication: E2_SOURCE_CLOSURE_SCHEMA,
    note: text(),
  },
};

/** The hand vector schema of the fixture manifest. */
export const E2_HAND_VECTOR_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'fixtureId',
    'sessionIndex',
    'expectedEventKinds',
    'expectedEventIds',
    'expectedEventCount',
    'expectedPreCloseStateSha256',
    'expectedOrderCount',
    'expectedFillCount',
    'expectedLotCount',
    'expectedEventId',
  ],
  properties: {
    fixtureId: text(),
    sessionIndex: integer(),
    expectedEventKinds: { kind: 'array', items: text() },
    expectedEventIds: { kind: 'array', items: text() },
    expectedEventCount: integer(),
    expectedPreCloseStateSha256: text(),
    expectedOrderCount: integer(),
    expectedFillCount: integer(),
    expectedLotCount: integer(),
    expectedEventId: text(),
  },
};

/** The fixture manifest schema. */
export const E2_FIXTURE_MANIFEST_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'contractSha256',
    'diagnosticRoot',
    'diagnosticFiles',
    'fixtureCount',
    'fixtures',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E2_FIXTURE_MANIFEST_SCHEMA_VERSION },
    stageId: text(),
    attempt: text(),
    contractSha256: text(),
    diagnosticRoot: text(),
    diagnosticFiles: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['path', 'sha256'],
        properties: { path: text(), sha256: text() },
      },
    },
    fixtureCount: integer(),
    fixtures: {
      kind: 'array',
      items: {
        kind: 'object',
        required: [
          'fixtureId',
          'sourceFixturePath',
          'sourceFixtureSha256',
          'armId',
          'cellId',
          'depthProfileId',
          'durationPolicyId',
          'costSliceId',
          'sessionCount',
          'canonicalSessionCount',
          'companyActionCount',
          'expectedVectorIds',
          'handVectors',
        ],
        properties: {
          fixtureId: text(),
          sourceFixturePath: text(),
          sourceFixtureSha256: text(),
          armId: text(),
          cellId: text(),
          depthProfileId: text(),
          durationPolicyId: text(),
          costSliceId: text(),
          sessionCount: integer(),
          canonicalSessionCount: integer(),
          companyActionCount: integer(),
          expectedVectorIds: { kind: 'array', items: text() },
          handVectors: { kind: 'array', items: E2_HAND_VECTOR_SCHEMA },
        },
      },
    },
  },
};

/** The final-state bundle schema. */
export const E2_FINAL_STATE_BUNDLE_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e2.final-state-bundle.v1' },
    stageId: text(),
    attempt: text(),
    fixtures: { kind: 'array', items: E2_FINAL_STATE_ENTRY_SCHEMA },
  },
};

/** The session-state bundle schema. */
export const E2_SESSION_STATE_BUNDLE_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e2.session-state-bundle.v1' },
    stageId: text(),
    attempt: text(),
    fixtures: { kind: 'array', items: E2_SESSION_STATE_ENTRY_SCHEMA },
  },
};

/** The dual-root report schema. */
export const E2_DUAL_ROOT_REPORT_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e2.dual-root.v1' },
    stageId: text(),
    attempt: text(),
    rootA: text(),
    rootB: text(),
    comparedFiles: { kind: 'array', items: text() },
    identical: flag(),
    differingFiles: { kind: 'array', items: text() },
    note: text(),
  },
};

/** The legacy regression report schema. */
export const E2_LEGACY_REGRESSION_SCHEMA: E2ObjectSchema = {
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
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e2.legacy-regression.v1' },
    stageId: text(),
    attempt: text(),
    suite: text(),
    role: { kind: 'string', const: 'DIAGNOSTIC_REGRESSION_ONLY' },
    caseCount: integer(),
    failureCount: integer(),
    summary: text(),
    passed: flag(),
    note: text(),
  },
};

/** The falsification matrix report schema. */
export const E2_FALSIFICATION_MATRIX_SCHEMA: E2ObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'coveredRows',
    'unitCaseCount',
    'falsificationCaseCount',
    'caseCount',
    'failureCount',
    'unit',
    'falsification',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e2.falsification-matrix.v1' },
    stageId: text(),
    attempt: text(),
    coveredRows: { kind: 'array', items: integer() },
    unitCaseCount: integer(),
    falsificationCaseCount: integer(),
    caseCount: integer(),
    failureCount: integer(),
    unit: { kind: 'any' },
    falsification: { kind: 'any' },
  },
};
