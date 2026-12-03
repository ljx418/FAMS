/**
 * ELG-E1V — the closed artifact schemas and the local closed-shape validator.
 *
 * The validator is LOCAL: the verifier never imports the repository JSON Schema
 * evaluator, because that module is outside the contract 53 section 3.3 import allowlist.
 * The validator implements exactly what this Stage needs: a closed object (a missing field
 * and an unknown field both fail), a typed array, a typed scalar with an optional enum and
 * an optional range.
 */

import {
  E1V_ARTIFACT_SCHEMA_VERSION,
  E1V_REPORT_SCHEMA_VERSION,
  E1V_CHECK_IDS,
  E1V_LIMITATION_CHAIN_DECLARED_CONTEXT,
  E1V_LIMITATION_NO_PER_FILL_OBSERVER,
  E1V_PREDICTION_PROVENANCE,
  E1V_STAGE_ID,
} from './contracts.js';

/** A closed object schema. */
export interface ElgE1vObjectSchema {
  readonly kind: 'object';
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, ElgE1vSchemaNode>>;
}

/** A typed array schema. */
export interface ElgE1vArraySchema {
  readonly kind: 'array';
  readonly items: ElgE1vSchemaNode;
}

/** A typed scalar schema. */
export interface ElgE1vScalarSchema {
  readonly kind: 'string' | 'number' | 'boolean';
  readonly nullable?: boolean;
  readonly enum?: readonly (string | number)[];
  readonly const?: string | number | boolean;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
}

/** A free-form string-keyed map of scalars. */
export interface ElgE1vMapSchema {
  readonly kind: 'map';
  readonly value: 'string' | 'number';
}

/** Any JSON value. */
export interface ElgE1vAnySchema {
  readonly kind: 'any';
}

/** One schema node. */
export type ElgE1vSchemaNode =
  | ElgE1vObjectSchema
  | ElgE1vArraySchema
  | ElgE1vScalarSchema
  | ElgE1vMapSchema
  | ElgE1vAnySchema;

/** The result of one closed-shape validation. */
export interface ElgE1vSchemaResult {
  readonly valid: boolean;
  readonly errors: string[];
}

/** Validate a document against a closed schema. */
export function validateClosedSchema(
  schema: ElgE1vSchemaNode,
  document: unknown,
  path = '$',
): ElgE1vSchemaResult {
  const errors: string[] = [];
  const walk = (node: ElgE1vSchemaNode, value: unknown, at: string): void => {
    if (node.kind === 'any') return;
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
        if (typeof entry !== 'string') errors.push(`${at}.${key} is not a string`);
      }
      return;
    }
    if (node.kind === 'object') {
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
      return;
    }
    if (node.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push(`${at} is not a finite number`);
        return;
      }
      if (node.const !== undefined && value !== node.const) {
        errors.push(`${at} is not the constant ${String(node.const)}`);
      }
      if (node.minimum !== undefined && value < node.minimum) {
        errors.push(`${at} is below ${node.minimum}`);
      }
      if (node.maximum !== undefined && value > node.maximum) {
        errors.push(`${at} is above ${node.maximum}`);
      }
      return;
    }
    if (typeof value !== 'boolean') errors.push(`${at} is not a boolean`);
  };
  walk(schema, document, path);
  return { valid: errors.length === 0, errors };
}

/** A 64-hex digest. */
const digestSchema: ElgE1vScalarSchema = { kind: 'string', minLength: 64 };

/** A non-empty string. */
const textSchema: ElgE1vScalarSchema = { kind: 'string', minLength: 1 };

/** An integer. */
const integerSchema: ElgE1vScalarSchema = { kind: 'number' };

/** The lot context schema. */
export const E1V_LOT_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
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
    'signalCostFen',
    'realizedPnlFen',
  ],
  properties: {
    lotId: textSchema,
    symbol: textSchema,
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    chainId: { kind: 'string', nullable: true },
    qty: integerSchema,
    settledQty: integerSchema,
    acquiredSessionIndex: integerSchema,
    settlesAtSessionIndex: { kind: 'number', nullable: true },
    rawCostBasisFen: integerSchema,
    allocatedBuyCostFen: integerSchema,
    signalCostFen: integerSchema,
    realizedPnlFen: integerSchema,
  },
};

/** The chain context schema. */
export const E1V_CHAIN_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'chainId',
    'symbol',
    'kind',
    'parentChainId',
    'parentOrderId',
    'childOrderId',
    'rebuyOrderId',
    'boundLotIds',
    'parentFilledQty',
    'soldQty',
    'parentBasisFen',
    'parentNotionalFen',
    'realizedPnlFen',
    'state',
  ],
  properties: {
    chainId: textSchema,
    symbol: textSchema,
    kind: { kind: 'string', enum: ['parent_buy', 'child_sell', 'conditional_rebuy'] },
    parentChainId: { kind: 'string', nullable: true },
    parentOrderId: { kind: 'string', nullable: true },
    childOrderId: { kind: 'string', nullable: true },
    rebuyOrderId: { kind: 'string', nullable: true },
    boundLotIds: { kind: 'array', items: textSchema },
    parentFilledQty: integerSchema,
    soldQty: integerSchema,
    parentBasisFen: integerSchema,
    parentNotionalFen: integerSchema,
    realizedPnlFen: integerSchema,
    state: textSchema,
  },
};

/** The predicted sell allocation schema. */
export const E1V_SELL_ALLOCATION_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'lotId',
    'preQty',
    'preSettledQty',
    'consumedQty',
    'postQty',
    'postSettledQty',
    'rawBasisAllocatedFen',
    'buyCostAllocatedFen',
    'predictedRealizedPnlFen',
    'postRawBasisFen',
    'postBuyCostFen',
    'predictedPostRealizedPnlFen',
  ],
  properties: {
    lotId: textSchema,
    preQty: integerSchema,
    preSettledQty: integerSchema,
    consumedQty: integerSchema,
    postQty: integerSchema,
    postSettledQty: integerSchema,
    rawBasisAllocatedFen: integerSchema,
    buyCostAllocatedFen: integerSchema,
    predictedRealizedPnlFen: integerSchema,
    postRawBasisFen: integerSchema,
    postBuyCostFen: integerSchema,
    predictedPostRealizedPnlFen: integerSchema,
  },
};

/** The predicted sell transition schema. */
export const E1V_SELL_TRANSITION_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'fillId',
    'orderId',
    'sessionIndex',
    'symbol',
    'sleeve',
    'declaredChainId',
    'selectionMode',
    'orderedEligibleLotIds',
    'reportedBoundLotIds',
    'allocations',
    'totalQty',
    'totalRawBasisFen',
    'totalBuyCostFen',
    'totalRealizedPnlFen',
    'provenance',
  ],
  properties: {
    fillId: textSchema,
    orderId: textSchema,
    sessionIndex: integerSchema,
    symbol: textSchema,
    sleeve: { kind: 'string', enum: ['core', 'tactical'] },
    declaredChainId: { kind: 'string', nullable: true },
    selectionMode: { kind: 'string', enum: ['FULL_SLEEVE_FIFO', 'DECLARED_CHAIN_FIFO'] },
    orderedEligibleLotIds: { kind: 'array', items: textSchema },
    reportedBoundLotIds: { kind: 'array', items: textSchema },
    allocations: { kind: 'array', items: E1V_SELL_ALLOCATION_SCHEMA },
    totalQty: integerSchema,
    totalRawBasisFen: integerSchema,
    totalBuyCostFen: integerSchema,
    totalRealizedPnlFen: integerSchema,
    provenance: { kind: 'string', const: E1V_PREDICTION_PROVENANCE },
  },
};

/** The check result schema. */
export const E1V_CHECK_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: ['checkId', 'passed', 'sessionIndex', 'detailCode'],
  properties: {
    checkId: { kind: 'string', enum: [...E1V_CHECK_IDS] },
    passed: { kind: 'boolean' },
    sessionIndex: { kind: 'number', nullable: true },
    detailCode: textSchema,
  },
};

/** The session boundary schema. */
export const E1V_SESSION_BOUNDARY_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'sessionIndex',
    'sessionDate',
    'isCanonicalSession',
    'priorObservedLots',
    'priorObservedChains',
    'newEngineEvents',
    'observedLots',
    'observedChains',
    'predictedLots',
    'predictedSellTransitions',
    'checks',
  ],
  properties: {
    sessionIndex: integerSchema,
    sessionDate: textSchema,
    isCanonicalSession: { kind: 'boolean' },
    priorObservedLots: { kind: 'array', items: E1V_LOT_SCHEMA },
    priorObservedChains: { kind: 'array', items: E1V_CHAIN_SCHEMA },
    newEngineEvents: { kind: 'array', items: { kind: 'any' } },
    observedLots: { kind: 'array', items: E1V_LOT_SCHEMA },
    observedChains: { kind: 'array', items: E1V_CHAIN_SCHEMA },
    predictedLots: { kind: 'array', items: E1V_LOT_SCHEMA },
    predictedSellTransitions: { kind: 'array', items: E1V_SELL_TRANSITION_SCHEMA },
    checks: { kind: 'array', items: E1V_CHECK_SCHEMA },
  },
};

/** The root artifact schema. */
export const E1V_ROOT_ARTIFACT_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'fixtureId',
    'inputIdentity',
    'permissions',
    'engineEvents',
    'sessionBoundaries',
    'finalObservedState',
    'verification',
    'limitations',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E1V_ARTIFACT_SCHEMA_VERSION },
    stageId: { kind: 'string', const: E1V_STAGE_ID },
    attempt: textSchema,
    fixtureId: textSchema,
    inputIdentity: {
      kind: 'object',
      required: [
        'engineSourceTreeSha256',
        'engineContractSha256',
        'fixtureSha256',
        'e1PayloadTreeSha256',
        'auditSourceTreeSha256',
        'contractSha256',
      ],
      properties: {
        engineSourceTreeSha256: digestSchema,
        engineContractSha256: digestSchema,
        fixtureSha256: digestSchema,
        e1PayloadTreeSha256: digestSchema,
        auditSourceTreeSha256: digestSchema,
        contractSha256: digestSchema,
      },
    },
    permissions: {
      kind: 'object',
      required: [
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
      ],
      properties: {
        canCreateOrder: { kind: 'boolean' },
        orderCreateAllowed: { kind: 'boolean' },
        autoTradeUnlocked: { kind: 'boolean' },
        formalTradingUnlocked: { kind: 'boolean' },
        liveStrategyActivated: { kind: 'boolean' },
        manualPlanningEligibility: { kind: 'boolean' },
        frontendIntegrated: { kind: 'boolean' },
        mcpIntegrated: { kind: 'boolean' },
        schedulerAllowed: { kind: 'boolean' },
        capitalDeploymentAllowed: { kind: 'boolean' },
        networkAcquisitionAllowed: { kind: 'boolean' },
        performanceCalculationAllowed: { kind: 'boolean' },
        productionAccessAllowed: { kind: 'boolean' },
        deploymentAllowed: { kind: 'boolean' },
        historicalPerformanceClaimed: { kind: 'boolean' },
      },
    },
    engineEvents: { kind: 'array', items: { kind: 'any' } },
    sessionBoundaries: { kind: 'array', items: E1V_SESSION_BOUNDARY_SCHEMA },
    finalObservedState: {
      kind: 'object',
      required: ['lots', 'chains', 'totalFillRealizedPnlFen', 'totalLotRealizedPnlFen'],
      properties: {
        lots: { kind: 'array', items: E1V_LOT_SCHEMA },
        chains: { kind: 'array', items: E1V_CHAIN_SCHEMA },
        totalFillRealizedPnlFen: integerSchema,
        totalLotRealizedPnlFen: integerSchema,
      },
    },
    verification: {
      kind: 'object',
      required: ['passed', 'checkCount', 'failedCheckIds', 'firstDivergentSessionIndex', 'economicSha256'],
      properties: {
        passed: { kind: 'boolean' },
        checkCount: integerSchema,
        failedCheckIds: { kind: 'array', items: { kind: 'string' } },
        firstDivergentSessionIndex: { kind: 'number', nullable: true },
        economicSha256: digestSchema,
      },
    },
    limitations: {
      kind: 'array',
      items: {
        kind: 'string',
        enum: [E1V_LIMITATION_NO_PER_FILL_OBSERVER, E1V_LIMITATION_CHAIN_DECLARED_CONTEXT],
      },
    },
  },
};

/** The candidate report schema. */
export const E1V_CANDIDATE_REPORT_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'status',
    'changedFiles',
    'commands',
    'counts',
    'hashes',
    'failedCheckIds',
    'forbiddenActionCounters',
    'knownLimitations',
    'nextGate',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: E1V_REPORT_SCHEMA_VERSION },
    stageId: { kind: 'string', const: E1V_STAGE_ID },
    attempt: textSchema,
    status: textSchema,
    changedFiles: { kind: 'array', items: textSchema },
    commands: {
      kind: 'array',
      items: {
        kind: 'object',
        required: ['command', 'phase', 'execution', 'exitCode', 'observedBy', 'note'],
        properties: {
          command: textSchema,
          phase: {
            kind: 'string',
            enum: ['PRE_PUBLICATION', 'PUBLICATION', 'POST_PUBLICATION'],
          },
          execution: {
            kind: 'string',
            enum: [
              'IN_PROCESS',
              'EXTERNAL_COMPLETED',
              'IN_PROCESS_EQUIVALENT_BEFORE_SEAL',
            ],
          },
          exitCode: { kind: 'number', nullable: true },
          observedBy: textSchema,
          note: { kind: 'string' },
        },
      },
    },
    counts: { kind: 'map', value: 'number' },
    hashes: { kind: 'map', value: 'string' },
    failedCheckIds: { kind: 'array', items: { kind: 'string' } },
    forbiddenActionCounters: { kind: 'map', value: 'number' },
    knownLimitations: { kind: 'array', items: textSchema },
    nextGate: textSchema,
  },
};

/** The attempt reservation schema. */
export const E1V_RESERVATION_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'targetRelativePath',
    'nonce',
    'createdAt',
    'contractSha256',
    'sourceTreeSha256',
    'state',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e1v.reservation.v1' },
    stageId: { kind: 'string', const: E1V_STAGE_ID },
    attempt: textSchema,
    targetRelativePath: textSchema,
    nonce: textSchema,
    createdAt: textSchema,
    contractSha256: digestSchema,
    sourceTreeSha256: digestSchema,
    state: { kind: 'string', enum: ['RESERVED', 'COMMITTED', 'ABORTED'] },
  },
};

/** The candidate seal schema. */
export const E1V_SEAL_SCHEMA: ElgE1vObjectSchema = {
  kind: 'object',
  required: [
    'schemaVersion',
    'stageId',
    'attempt',
    'payloadTreeSha256',
    'sha256SumsSha256',
    'contractSha256',
    'sourceTreeSha256',
    'reservationSha256',
    'prePublicationPassed',
    'postPublicationPassed',
  ],
  properties: {
    schemaVersion: { kind: 'string', const: 'fams.elg-e1v.seal.v1' },
    stageId: { kind: 'string', const: E1V_STAGE_ID },
    attempt: textSchema,
    payloadTreeSha256: digestSchema,
    sha256SumsSha256: digestSchema,
    contractSha256: digestSchema,
    sourceTreeSha256: digestSchema,
    reservationSha256: digestSchema,
    prePublicationPassed: { kind: 'boolean' },
    postPublicationPassed: { kind: 'boolean' },
  },
};
