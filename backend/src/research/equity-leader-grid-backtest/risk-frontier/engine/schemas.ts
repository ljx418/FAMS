/**
 * ELG-E1 — the closed JSON Schemas of the E1 artifact.
 *
 * The schema version is `fams.elg-e1.fixture-engine.v1`. Every document is closed:
 * `additionalProperties` is false and every required field is listed, so a missing field
 * and an unknown field are both refused.
 *
 * The evaluator is the accepted ER0 JSON Schema evaluator: it is imported READ-ONLY and it
 * is not duplicated here.
 */

import { validateAgainstSchema } from '../../contract/json-schema.js';
import { ELG_E1_SCHEMA_VERSION } from './types.js';

/** The schema names of the E1 artifact contract. */
export const ELG_E1_SCHEMA_NAMES = Object.freeze([
  'root-artifact',
  'event',
  'fixture-bundle',
  'state-snapshot',
  'metric-block',
  'episode',
  'survival-input',
  'pareto-row',
  'verification-report',
] as const);

/** One frozen schema. */
export interface ElgE1FrozenSchema {
  readonly schemaName: string;
  readonly fileName: string;
  readonly schema: Record<string, unknown>;
}

/** A 64-hex digest. */
function digestSchema(): Record<string, unknown> {
  return { type: 'string', pattern: '^[0-9a-f]{64}$' };
}

/** A canonical date. */
function dateSchema(): Record<string, unknown> {
  return { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
}

/** The permission block: every permission is false. */
function permissionBlock(): Record<string, unknown> {
  const keys = [
    'canCreateOrder',
    'orderCreateAllowed',
    'autoTradeUnlocked',
    'formalTradingUnlocked',
    'liveStrategyActivated',
    'manualPlanningEligibility',
    'frontendIntegrated',
    'mcpIntegrated',
    'schedulerAllowed',
    'capitalDeploymentAllowed',
    'networkAcquisitionAllowed',
    'performanceCalculationAllowed',
    'productionAccessAllowed',
    'deploymentAllowed',
    'historicalPerformanceClaimed',
  ];
  return {
    type: 'object',
    required: keys,
    properties: Object.fromEntries(keys.map((key) => [key, { type: 'boolean', const: false }])),
    additionalProperties: false,
  };
}

/** The metric block of the artifact. */
function metricBlockSchema(): Record<string, unknown> {
  const nullable = { type: ['number', 'null'] };
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'totalReturn',
      'annualizedReturn',
      'annualizedVolatility',
      'sharpe',
      'sortino',
      'maxDrawdown',
      'calmar',
      'ulcerIndex',
      'timeUnderwaterRatio',
      'maxUnderwaterSessions',
      'medianUnderwaterSessions',
      'navSessionCount',
    ],
    properties: {
      totalReturn: nullable,
      annualizedReturn: nullable,
      annualizedVolatility: nullable,
      sharpe: nullable,
      sortino: nullable,
      maxDrawdown: nullable,
      calmar: nullable,
      ulcerIndex: nullable,
      timeUnderwaterRatio: nullable,
      maxUnderwaterSessions: nullable,
      medianUnderwaterSessions: nullable,
      navSessionCount: { type: 'integer', minimum: 0 },
    },
  };
}

/**
 * The envelope properties of every event.
 *
 * R1 (review 41 F6): the event schema is PER KIND. Every kind is a closed object with
 * `additionalProperties: false` and the EXACT fields of contract §9.3: the envelope plus
 * the kind-specific fields, with no `detail` wrapper and no extra field.
 */
function envelopeProperties(): Record<string, unknown> {
  return {
    schemaVersion: { type: 'string', const: ELG_E1_SCHEMA_VERSION },
    strategyId: { type: 'string', const: 'equity_leader_grid_backtest_v1' },
    stageId: { type: 'string', const: 'ELG-E1' },
    fixtureId: { type: 'string', minLength: 1 },
    armId: {
      type: 'string',
      enum: ['ELG-R15-CONTROL', 'ELG-C4-CONTROL', 'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'],
    },
    cellId: { type: 'string', minLength: 1 },
    eventId: { type: 'string', minLength: 1 },
    sessionIndex: { type: 'integer', minimum: 0 },
    sessionDate: dateSchema(),
    sequence: { type: 'integer', minimum: 1 },
    sourceFactIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
  };
}

/** The kind-specific fields of every event kind, exactly as contract §9.3 declares them. */
export const ELG_E1_EVENT_KIND_FIELDS: Readonly<
  Record<string, readonly string[]>
> = Object.freeze({
  RISK_DECISION: [
    'priorCloseNavFen',
    'reportingPeakFen',
    'localPolicyPeakFen',
    'accountDrawdown',
    'globalDrawdown',
    'localRiskScale',
    'globalRiskScale',
    'targetExposureRatio',
    'localState',
    'globalState',
    'durationCounter',
    'cooldownUntilIndex',
    'triggerKind',
    'priorityRank',
  ],
  ORDER_INTENT: [
    'orderId',
    'chainId',
    'generation',
    'symbol',
    'sleeve',
    'side',
    'orderType',
    'requestedQty',
    'limitPriceFen',
    'reason',
    'earliestSessionIndex',
  ],
  RESERVATION: ['reservationId', 'orderId', 'amountFen', 'state', 'releasedFen'],
  ATTEMPT: [
    'attemptId',
    'orderId',
    'attemptNo',
    'outcome',
    'reason',
    'requestedQty',
    'remainingQty',
    'maxFillQty',
    'filledQty',
    'rawOpenFen',
  ],
  FILL: [
    'fillId',
    'orderId',
    'chainId',
    'symbol',
    'sleeve',
    'side',
    'qty',
    'rawOpenFen',
    'rawNotionalFen',
    'costBps',
    'costFen',
    'cashDeltaFen',
    'boundLotIds',
  ],
  ORDER_TERMINAL: [
    'orderId',
    'terminalState',
    'filledQty',
    'expiredOrCancelledQty',
    'releasedReservationFen',
  ],
  COMPANY_ACTION: [
    'actionId',
    'symbol',
    'actionType',
    'entitlementQty',
    'shareFactorNumerator',
    'shareFactorDenominator',
    'dividendPerShareFen',
    'grossReceivableFen',
    'taxLiabilityFen',
    'netReceivableFen',
    'state',
  ],
  SETTLEMENT: [
    'symbol',
    'lotId',
    'receivableId',
    'settlementType',
    'qty',
    'amountFen',
  ],
  NAV: [
    'availableCashFen',
    'reservedCashFen',
    'pendingCashCreditFen',
    'receivablesNetFen',
    'liabilitiesFen',
    'coreMarketValueFen',
    'tacticalMarketValueFen',
    'navFen',
    'rawMarks',
  ],
  EPISODE: [
    'episodeId',
    'peakSessionIndex',
    'troughSessionIndex',
    'recoverySessionIndex',
    'peakValue',
    'troughValue',
    'recoveryValue',
    'canonicalSessions',
    'censored',
  ],
});

/** The JSON Schema of one kind-specific field. */
function kindFieldSchema(kind: string, field: string): Record<string, unknown> {
  switch (kind) {
    case 'RISK_DECISION':
      if (field === 'localState') return { type: 'string', enum: ['LOCAL_NORMAL', 'LOCAL_BRAKE_SCALED', 'EXIT_PENDING', 'DURATION_RECOVERY_HOLD'] };
      if (field === 'globalState') return { type: 'string', enum: ['NORMAL', 'DEFENSIVE', 'REBUILD'] };
      if (field === 'cooldownUntilIndex') return { type: ['integer', 'null'], minimum: -1 };
      if (field === 'durationCounter') return { type: 'integer', minimum: 0 };
      if (field === 'priorityRank') return { type: 'integer', minimum: 0 };
      if (field === 'triggerKind') return { type: 'string', minLength: 1 };
      return { type: 'number' };
    case 'ORDER_INTENT':
      if (field === 'chainId') return { type: ['string', 'null'] };
      if (field === 'limitPriceFen') return { type: ['number', 'null'] };
      if (field === 'sleeve') return { type: 'string', enum: ['core', 'tactical'] };
      if (field === 'side') return { type: 'string', enum: ['buy', 'sell'] };
      if (field === 'orderType') {
        return {
          type: 'string',
          enum: [
            'MARKETABLE_RAW_OPEN_BUY',
            'MARKETABLE_RAW_OPEN_SELL',
            'LIMIT_RAW_OPEN_BUY',
            'LIMIT_RAW_OPEN_SELL',
          ],
        };
      }
      if (field === 'requestedQty' || field === 'generation' || field === 'earliestSessionIndex') {
        return { type: 'integer', minimum: 0 };
      }
      return { type: 'string', minLength: 1 };
    case 'RESERVATION':
      if (field === 'state') return { type: 'string', enum: ['ACTIVE', 'RELEASED'] };
      if (field === 'amountFen' || field === 'releasedFen') {
        return { type: 'number', minimum: 0 };
      }
      return { type: 'string', minLength: 1 };
    case 'ATTEMPT':
      if (field === 'attemptNo') return { type: 'integer', minimum: 1 };
      if (field === 'outcome') {
        return { type: 'string', enum: ['FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED'] };
      }
      if (field === 'reason') return { type: ['string', 'null'] };
      if (field === 'maxFillQty') return { type: ['integer', 'null'], minimum: 0 };
      if (field === 'rawOpenFen') return { type: ['number', 'null'] };
      if (field === 'requestedQty' || field === 'remainingQty' || field === 'filledQty') {
        return { type: 'integer', minimum: 0 };
      }
      return { type: 'string', minLength: 1 };
    case 'FILL':
      if (field === 'chainId') return { type: ['string', 'null'] };
      if (field === 'sleeve') return { type: 'string', enum: ['core', 'tactical'] };
      if (field === 'side') return { type: 'string', enum: ['buy', 'sell'] };
      if (field === 'qty') return { type: 'integer', minimum: 1 };
      if (field === 'costBps') return { type: 'integer', minimum: 0 };
      if (field === 'boundLotIds') return { type: 'array', items: { type: 'string' }, uniqueItems: true };
      if (field === 'fillId' || field === 'orderId' || field === 'symbol') {
        return { type: 'string', minLength: 1 };
      }
      return { type: 'number' };
    case 'ORDER_TERMINAL':
      if (field === 'terminalState') {
        return {
          type: 'string',
          enum: ['FILLED', 'PARTIALLY_FILLED', 'CANCELLED', 'EXPIRED'],
        };
      }
      if (
        field === 'filledQty' ||
        field === 'expiredOrCancelledQty' ||
        field === 'releasedReservationFen'
      ) {
        return { type: 'number', minimum: 0 };
      }
      return { type: 'string', minLength: 1 };
    case 'COMPANY_ACTION':
      if (field === 'actionType') {
        return { type: 'string', enum: ['CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'] };
      }
      if (field === 'state') {
        return {
          type: 'string',
          enum: [
            'APPLIED',
            'DEFERRED',
            'IDEMPOTENT_DUPLICATE',
            'BLOCKED_CONFLICT',
            'BLOCKED_REQUIRED_FACT',
            'UNSUPPORTED_FRACTIONAL_ACTION',
          ],
        };
      }
      if (
        field === 'shareFactorNumerator' ||
        field === 'shareFactorDenominator' ||
        field === 'dividendPerShareFen' ||
        field === 'grossReceivableFen' ||
        field === 'taxLiabilityFen' ||
        field === 'netReceivableFen'
      ) {
        return { type: ['number', 'null'] };
      }
      if (field === 'entitlementQty') return { type: 'integer', minimum: 0 };
      return { type: 'string', minLength: 1 };
    case 'SETTLEMENT':
      if (field === 'symbol' || field === 'lotId' || field === 'receivableId') {
        return { type: ['string', 'null'] };
      }
      if (field === 'qty') return { type: ['integer', 'null'], minimum: 0 };
      if (field === 'amountFen') return { type: ['number', 'null'] };
      return { type: 'string', minLength: 1 };
    case 'NAV':
      if (field === 'rawMarks') {
        return { type: 'object', additionalProperties: { type: 'number' } };
      }
      return { type: 'number' };
    case 'EPISODE':
      if (field === 'episodeId') return { type: 'string', minLength: 1 };
      if (field === 'censored') return { type: 'boolean' };
      if (field === 'peakSessionIndex' || field === 'troughSessionIndex' || field === 'canonicalSessions') {
        return { type: 'integer', minimum: 0 };
      }
      if (
        field === 'recoverySessionIndex'
      ) {
        return { type: ['integer', 'null'], minimum: 0 };
      }
      return { type: ['number', 'null'] };
    default:
      return { type: 'string' };
  }
}

/** The closed schema of one event kind. */
export function buildEventKindSchema(kind: string): Record<string, unknown> {
  const fields = ELG_E1_EVENT_KIND_FIELDS[kind];
  if (fields === undefined) {
    throw new Error(`the event kind ${kind} has no declared field set`);
  }
  const properties = envelopeProperties();
  properties['kind'] = { type: 'string', const: kind };
  for (const field of fields) {
    properties[field] = kindFieldSchema(kind, field);
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'stageId',
      'fixtureId',
      'armId',
      'cellId',
      'eventId',
      'sessionIndex',
      'sessionDate',
      'sequence',
      'kind',
      'sourceFactIds',
      ...fields,
    ],
    properties,
  };
}

/** The event schema: the closed, per-kind union of contract §9.3. */
export function buildEventSchema(): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'fams.elg-e1.event.schema.v1',
    title: 'FAMS ELG engine event',
    oneOf: Object.keys(ELG_E1_EVENT_KIND_FIELDS).map((kind) => buildEventKindSchema(kind)),
  };
}

/** The fixture-bundle schema. */
export function buildFixtureBundleSchema(): Record<string, unknown> {
  const symbolFact = {
    type: 'object',
    additionalProperties: false,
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
    ],
    properties: {
      factId: { type: 'string', minLength: 1 },
      symbol: { type: 'string', minLength: 1 },
      observedAt: { type: 'string', format: 'date-time' },
      effectiveAt: { type: 'string', format: 'date-time' },
      grade: { type: 'string', enum: ['A', 'B', 'C', 'U'] },
      qfqOpenFen: { type: ['number', 'null'] },
      qfqHighFen: { type: ['number', 'null'] },
      qfqLowFen: { type: ['number', 'null'] },
      qfqCloseFen: { type: ['number', 'null'] },
      qfqAtr20Fen: { type: ['number', 'null'] },
      rawOpenFen: { type: ['number', 'null'] },
      rawHighFen: { type: ['number', 'null'] },
      rawLowFen: { type: ['number', 'null'] },
      rawCloseFen: { type: ['number', 'null'] },
      rawVolume: { type: ['number', 'null'] },
      maxFillQty: { type: ['number', 'null'] },
      isSuspended: { type: ['boolean', 'null'] },
      isSt: { type: ['boolean', 'null'] },
      upperLimitFen: { type: ['number', 'null'] },
      lowerLimitFen: { type: ['number', 'null'] },
      qfqProvenanceId: { type: 'string', minLength: 1 },
      rawProvenanceId: { type: 'string', minLength: 1 },
      trendValid: { type: ['boolean', 'null'] },
    },
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'fams.elg-e1.fixture-bundle.schema.v1',
    title: 'FAMS ELG synthetic fixture bundle',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'fixtureId',
      'armId',
      'cellId',
      'depthProfileId',
      'durationPolicyId',
      'costSliceId',
      'description',
      'initialCapitalFen',
      'sessions',
      'companyActions',
      'symbols',
    ],
    properties: {
      schemaVersion: { type: 'string', const: 'fams.elg-e1.fixture-bundle.v1' },
      fixtureId: { type: 'string', minLength: 1 },
      armId: {
        type: 'string',
        enum: ['ELG-R15-CONTROL', 'ELG-C4-CONTROL', 'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'],
      },
      cellId: { type: 'string', minLength: 1 },
      depthProfileId: { type: 'string', enum: ['BASE', 'MODERATE', 'RELAXED'] },
      durationPolicyId: { type: 'string', enum: ['OFF', '30', '60', '90'] },
      costSliceId: { type: 'string', enum: ['5bp', '20bp', '50bp'] },
      description: { type: 'string', minLength: 1 },
      initialCapitalFen: { type: 'number', const: 10000000 },
      sessions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'sessionIndex',
            'sessionDate',
            'factId',
            'isCanonicalSession',
            'sessionCloseAt',
            'regime',
            'breadth20',
            'breadth60',
            'selectedSymbols',
            'symbolWeights',
            'facts',
          ],
          properties: {
            sessionIndex: { type: 'integer', minimum: 0 },
            sessionDate: dateSchema(),
            factId: { type: 'string', minLength: 1 },
            isCanonicalSession: { type: 'boolean' },
            sessionCloseAt: { type: 'string', format: 'date-time' },
            regime: { type: 'string', enum: ['strong', 'riskOn', 'recovery', 'riskOff'] },
            breadth20: { type: ['number', 'null'] },
            breadth60: { type: ['number', 'null'] },
            selectedSymbols: { type: 'array', items: { type: 'string', minLength: 1 } },
            symbolWeights: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['symbol', 'weightPpm'],
                properties: {
                  symbol: { type: 'string', minLength: 1 },
                  weightPpm: { type: 'integer', minimum: 0 },
                },
              },
            },
            facts: { type: 'array', items: symbolFact },
          },
        },
      },
      companyActions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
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
          ],
          properties: {
            factId: { type: 'string', minLength: 1 },
            actionId: { type: 'string', minLength: 1 },
            symbol: { type: 'string', minLength: 1 },
            actionType: { type: 'string', enum: ['CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'] },
            announcedAt: { type: 'string', format: 'date-time' },
            recordDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            exDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            payDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            dividendPerShareFen: { type: ['number', 'null'], minimum: 0 },
            shareFactorNumerator: { type: ['number', 'null'] },
            shareFactorDenominator: { type: ['number', 'null'] },
          },
        },
      },
      symbols: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
  };
}

/** The state-snapshot schema. */
export function buildStateSnapshotSchema(): Record<string, unknown> {
  const lot = {
    type: 'object',
    additionalProperties: false,
    required: [
      'lotId',
      'symbol',
      'sleeve',
      'chainId',
      'qty',
      'settledQty',
      'acquiredSessionIndex',
      'settlesAtSessionIndex',
      'rawCostBasisFen',
      'allocatedBuyCostFen',
    ],
    properties: {
      lotId: { type: 'string', minLength: 1 },
      symbol: { type: 'string', minLength: 1 },
      sleeve: { type: 'string', enum: ['core', 'tactical'] },
      chainId: { type: ['string', 'null'] },
      qty: { type: 'integer' },
      settledQty: { type: 'integer' },
      acquiredSessionIndex: { type: 'integer', minimum: 0 },
      settlesAtSessionIndex: { type: ['integer', 'null'], minimum: 0 },
      rawCostBasisFen: { type: 'number' },
      allocatedBuyCostFen: { type: 'number' },
    },
  };
  const reservation = {
    type: 'object',
    additionalProperties: false,
    required: [
      'reservationId',
      'orderId',
      'amountFen',
      'releasedFen',
      'state',
      'createdAtSessionIndex',
      'releasedAtSessionIndex',
      'releaseReason',
    ],
    properties: {
      reservationId: { type: 'string', minLength: 1 },
      orderId: { type: 'string', minLength: 1 },
      amountFen: { type: 'number', minimum: 0 },
      releasedFen: { type: 'number', minimum: 0 },
      state: { type: 'string', enum: ['ACTIVE', 'RELEASED'] },
      createdAtSessionIndex: { type: 'integer', minimum: 0 },
      releasedAtSessionIndex: { type: ['integer', 'null'], minimum: 0 },
      releaseReason: { type: ['string', 'null'], enum: ['fill', 'cancel', 'expiry', null] },
    },
  };
  const order = {
    type: 'object',
    additionalProperties: false,
    required: [
      'orderId',
      'chainId',
      'generation',
      'symbol',
      'sleeve',
      'side',
      'orderType',
      'requestedQty',
      'filledQty',
      'remainingQty',
      'limitPriceFen',
      'state',
      'reason',
      'priorityRank',
      'decisionSessionIndex',
      'earliestSessionIndex',
      'attemptNo',
      'attemptOutcome',
      'attemptReason',
      'reservationId',
      'createdSessionIndex',
      'terminalSessionIndex',
      'liquidationObligation',
      'releasedReservationFen',
    ],
    properties: {
      orderId: { type: 'string', minLength: 1 },
      chainId: { type: ['string', 'null'] },
      generation: { type: 'integer', minimum: 0 },
      symbol: { type: 'string', minLength: 1 },
      sleeve: { type: 'string', enum: ['core', 'tactical'] },
      side: { type: 'string', enum: ['buy', 'sell'] },
      orderType: {
        type: 'string',
        enum: [
          'MARKETABLE_RAW_OPEN_BUY',
          'MARKETABLE_RAW_OPEN_SELL',
          'LIMIT_RAW_OPEN_BUY',
          'LIMIT_RAW_OPEN_SELL',
        ],
      },
      requestedQty: { type: 'integer', minimum: 0 },
      filledQty: { type: 'integer', minimum: 0 },
      remainingQty: { type: 'integer', minimum: 0 },
      limitPriceFen: { type: ['number', 'null'] },
      state: {
        type: 'string',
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
      reason: { type: 'string', minLength: 1 },
      priorityRank: { type: 'integer', minimum: 0 },
      decisionSessionIndex: { type: 'integer', minimum: 0 },
      earliestSessionIndex: { type: 'integer', minimum: 0 },
      attemptNo: { type: 'integer', minimum: 0 },
      attemptOutcome: {
        type: ['string', 'null'],
        enum: ['FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED', null],
      },
      attemptReason: { type: ['string', 'null'] },
      reservationId: { type: ['string', 'null'] },
      createdSessionIndex: { type: 'integer', minimum: 0 },
      terminalSessionIndex: { type: ['integer', 'null'], minimum: 0 },
      liquidationObligation: { type: 'boolean' },
      releasedReservationFen: { type: 'number', minimum: 0 },
    },
  };
  const chain = {
    type: 'object',
    additionalProperties: false,
    required: [
      'chainId',
      'symbol',
      'gridLevel',
      'generation',
      'state',
      'parentOrderId',
      'childOrderId',
      'rebuyOrderId',
      'boundLotIds',
      'anchorRawFen',
      'realizedPnlFen',
    ],
    properties: {
      chainId: { type: 'string', minLength: 1 },
      symbol: { type: 'string', minLength: 1 },
      gridLevel: { type: 'integer', enum: [0, 1, 2] },
      generation: { type: 'integer', minimum: 1 },
      state: {
        type: 'string',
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
      parentOrderId: { type: ['string', 'null'] },
      childOrderId: { type: ['string', 'null'] },
      rebuyOrderId: { type: ['string', 'null'] },
      boundLotIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
      anchorRawFen: { type: ['number', 'null'] },
      realizedPnlFen: { type: 'number' },
    },
  };
  const receivable = {
    type: 'object',
    additionalProperties: false,
    required: [
      'receivableId',
      'symbol',
      'actionId',
      'grossFen',
      'taxFen',
      'netFen',
      'state',
      'exSessionIndex',
      'paySessionIndex',
    ],
    properties: {
      receivableId: { type: 'string', minLength: 1 },
      symbol: { type: 'string', minLength: 1 },
      actionId: { type: 'string', minLength: 1 },
      grossFen: { type: 'number' },
      taxFen: { type: 'number' },
      netFen: { type: 'number' },
      state: { type: 'string', enum: ['OPEN', 'PENDING_CASH_CREDIT', 'CREDITED'] },
      exSessionIndex: { type: 'integer', minimum: 0 },
      paySessionIndex: { type: ['integer', 'null'], minimum: 0 },
    },
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'fams.elg-e1.state-snapshot.schema.v1',
    title: 'FAMS ELG engine state snapshot',
    type: 'object',
    additionalProperties: false,
    required: ['lots', 'reservations', 'orders', 'chains', 'receivables', 'actionIds', 'nav'],
    properties: {
      lots: { type: 'array', items: lot },
      reservations: { type: 'array', items: reservation },
      orders: { type: 'array', items: order },
      chains: { type: 'array', items: chain },
      receivables: { type: 'array', items: receivable },
      actionIds: { type: 'array', items: { type: 'string' } },
      nav: { type: 'number' },
    },
  };
}

/** The counts block of the artifact. */
function countsSchema(): Record<string, unknown> {
  const keys = [
    'sessions',
    'canonicalSessions',
    'events',
    'attempts',
    'orders',
    'fills',
    'partialFills',
    'cancels',
    'expiries',
    'blockedAttempts',
    'reservations',
    'companyActions',
    'navRecords',
    'episodes',
    'lots',
    'chains',
  ];
  return {
    type: 'object',
    additionalProperties: false,
    required: keys,
    properties: Object.fromEntries(keys.map((key) => [key, { type: 'integer', minimum: 0 }])),
  };
}

/** The episode block of the artifact. */
function episodeSchema(): Record<string, unknown> {
  const keys = [
    'episodeId',
    'peakSessionIndex',
    'peakValue',
    'troughSessionIndex',
    'troughValue',
    'canonicalSessions',
    'recoverySessionIndex',
    'recoveryValue',
    'censored',
  ];
  return {
    type: 'object',
    additionalProperties: false,
    required: keys,
    properties: {
      episodeId: { type: 'string', minLength: 1 },
      peakSessionIndex: { type: 'integer', minimum: 0 },
      peakValue: { type: 'number' },
      troughSessionIndex: { type: 'integer', minimum: 0 },
      troughValue: { type: 'number' },
      canonicalSessions: { type: 'integer', minimum: 0 },
      recoverySessionIndex: { type: ['integer', 'null'], minimum: 0 },
      recoveryValue: { type: ['number', 'null'] },
      censored: { type: 'boolean' },
    },
  };
}

/** The survival block of the artifact. */
function survivalSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['inputs', 'kaplanMeier', 'recoveredOnlyEcdf'],
    properties: {
      inputs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'episodeId',
            'timeToEventSessions',
            'event',
            'censored',
            'recoveredOnlyEcdfEligible',
          ],
          properties: {
            episodeId: { type: 'string', minLength: 1 },
            timeToEventSessions: { type: 'integer', minimum: 0 },
            event: { type: 'integer', enum: [0, 1] },
            censored: { type: 'boolean' },
            recoveredOnlyEcdfEligible: { type: 'boolean' },
          },
        },
      },
      kaplanMeier: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['timeSessions', 'atRisk', 'events', 'survival'],
          properties: {
            timeSessions: { type: 'integer', minimum: 0 },
            atRisk: { type: 'integer', minimum: 0 },
            events: { type: 'integer', minimum: 0 },
            survival: { type: 'number' },
          },
        },
      },
      recoveredOnlyEcdf: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['timeSessions', 'fraction'],
          properties: {
            timeSessions: { type: 'integer', minimum: 0 },
            fraction: { type: 'number' },
          },
        },
      },
    },
  };
}

/** The Pareto row block of the artifact. */
function paretoRowSchema(): Record<string, unknown> {
  const keys = [
    'cellId',
    'annualizedReturn',
    'absMaxDrawdown',
    'maxUnderwaterSessions',
    'dominated',
  ];
  return {
    type: 'object',
    additionalProperties: false,
    required: keys,
    properties: {
      cellId: { type: 'string', minLength: 1 },
      annualizedReturn: { type: ['number', 'null'] },
      absMaxDrawdown: { type: ['number', 'null'] },
      maxUnderwaterSessions: { type: ['number', 'null'] },
      dominated: { type: 'boolean' },
    },
  };
}

/** The verification block of the artifact. */
function verificationSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['ok', 'failedCheckIds', 'checks'],
    properties: {
      ok: { type: 'boolean' },
      failedCheckIds: { type: 'array', items: { type: 'string' } },
      checks: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['checkId', 'name', 'ok', 'detail'],
          properties: {
            checkId: { type: 'string', minLength: 1 },
            name: { type: 'string', minLength: 1 },
            ok: { type: 'boolean' },
            detail: { type: 'string' },
          },
        },
      },
    },
  };
}

/** The root-artifact schema. */
export function buildRootArtifactSchema(): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'fams.elg-e1.root-artifact.schema.v1',
    title: 'FAMS ELG fixture engine root artifact',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'stageId',
      'fixtureId',
      'fixtureSha256',
      'engineSourceTreeSha256',
      'engineContractSha256',
      'permissions',
      'limitations',
      'counts',
      'events',
      'finalState',
      'metrics',
      'episodes',
      'survival',
      'pareto',
      'verification',
    ],
    properties: {
      schemaVersion: { type: 'string', const: ELG_E1_SCHEMA_VERSION },
      strategyId: { type: 'string', const: 'equity_leader_grid_backtest_v1' },
      stageId: { type: 'string', const: 'ELG-E1' },
      fixtureId: { type: 'string', minLength: 1 },
      fixtureSha256: digestSchema(),
      engineSourceTreeSha256: digestSchema(),
      engineContractSha256: digestSchema(),
      permissions: permissionBlock(),
      limitations: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
      counts: countsSchema(),
      events: { type: 'array', items: buildEventSchema() },
      finalState: buildStateSnapshotSchema(),
      metrics: metricBlockSchema(),
      episodes: { type: 'array', items: episodeSchema() },
      survival: survivalSchema(),
      pareto: { type: 'array', items: paretoRowSchema() },
      verification: verificationSchema(),
    },
  };
}

/** Build the frozen schemas of the E1 artifact contract. */
export function buildFrozenSchemas(): ElgE1FrozenSchema[] {
  return [
    { schemaName: 'root-artifact', fileName: 'root-artifact.schema.json', schema: buildRootArtifactSchema() },
    { schemaName: 'event', fileName: 'event.schema.json', schema: buildEventSchema() },
    { schemaName: 'fixture-bundle', fileName: 'fixture-bundle.schema.json', schema: buildFixtureBundleSchema() },
    { schemaName: 'state-snapshot', fileName: 'state-snapshot.schema.json', schema: buildStateSnapshotSchema() },
  ];
}

/** Validate a document against one of the frozen schemas. */
export function validateE1Document(
  schema: Record<string, unknown>,
  document: unknown,
): { valid: boolean; errors: readonly string[] } {
  const result = validateAgainstSchema(schema, document);
  return {
    valid: result.valid,
    errors: result.errors.map((error) => `${error.path} ${error.keyword}: ${error.message}`),
  };
}
