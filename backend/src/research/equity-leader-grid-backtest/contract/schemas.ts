/**
 * ELG-BTUX-E0 — the four frozen response schemas.
 *
 * `dashboard`, `cohort`, `instrument` and `order-chain` are the four response classes the
 * campaign contract freezes for E1/E2. E0 freezes the SCHEMA; it produces no instance.
 *
 * R1 (findings F4, F5, F6):
 *
 *   - the order-chain schema can represent the contracted parent-buy → child-sell →
 *     conditional-rebuy GRAPH: stable relationship ids, explicit order records and the
 *     grid level, with ONE three-level indexing convention (0, 1, 2) shared with the
 *     runtime validation;
 *   - the response envelope validation is strict: the exact schema and strategy constants,
 *     the complete source identity, a valid date-time, non-empty string limitations, a
 *     valid artifact digest and the closed all-false permission set;
 *   - the response schemas close the four-arm set: the dashboard carries each frozen arm
 *     exactly once with its valid inherited-candidate/overlay combination, and every
 *     response accepts only those four arm ids.
 */

import { canonicalDigest } from './canonical.js';
import { ELG_CONTROL_CANDIDATE_IDS, ELG_FROZEN_ARM_IDS } from './arms.js';
import { ELG_GRID_LEVELS, ELG_ORDER_CHAIN_KINDS, ELG_ORDER_CHAIN_STATES } from './execution.js';
import { isValidRfc3339DateTime } from './json-schema.js';

/** The JSON Schema dialect. */
export const ELG_E0_JSON_SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema' as const;

/** The permission keys that every response carries as false. */
export const ELG_E0_PERMISSION_KEYS = Object.freeze([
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
] as const);

/** The schema names. */
export const ELG_E0_SCHEMA_NAMES = Object.freeze([
  'dashboard',
  'cohort',
  'instrument',
  'order-chain',
] as const);

/** One frozen schema. */
export interface ElgFrozenSchema {
  readonly schemaName: string;
  readonly fileName: string;
  readonly schema: Record<string, unknown>;
}

/** The valid inherited candidate and grid overlay combination of each frozen arm. */
export const ELG_ARM_COMBINATIONS = Object.freeze([
  { armId: 'ELG-R15-CONTROL', inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.r15, gridOverlayId: null },
  { armId: 'ELG-C4-CONTROL', inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.c4, gridOverlayId: null },
  { armId: 'ELG-C4-D3-ATR15', inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.c4, gridOverlayId: 'D3' },
  { armId: 'ELG-C4-D4-ATR20', inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.c4, gridOverlayId: 'D4' },
] as const);

/** The identity envelope every response carries. */
function identityEnvelope(schemaVersion: string): Record<string, unknown> {
  return {
    schemaVersion: { type: 'string', const: schemaVersion },
    strategyId: { type: 'string', const: 'equity_leader_grid_backtest_v1' },
    artifactSha256: {
      type: 'string',
      pattern: '^[0-9a-f]{64}$',
      description: 'the digest of the immutable E1 artifact this response was derived from',
    },
    sourceIdentity: {
      type: 'object',
      description: 'the recomputed identities of the sources this response was derived from',
      required: ['datasetHash', 'replayLockHash', 'executionPolicyHash', 'sourceLockHash', 'universeVersion'],
      properties: {
        datasetHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        replayLockHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        executionPolicyHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        sourceLockHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        universeVersion: { type: 'string', minLength: 1 },
        seriesIdentitySha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        membershipBasis: { type: 'string', minLength: 1 },
      },
      additionalProperties: false,
    },
    generatedAt: { type: 'string', format: 'date-time' },
    limitations: {
      type: 'array',
      description: 'the limits of the artifact this response describes; never empty',
      minItems: 1,
      items: { type: 'string', minLength: 1 },
    },
  };
}

/** The permission block: every permission is false. */
function permissionBlock(): Record<string, unknown> {
  return {
    type: 'object',
    description: 'every execution permission is false in every response of this campaign',
    required: [...ELG_E0_PERMISSION_KEYS],
    properties: Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, { type: 'boolean', const: false }])),
    additionalProperties: false,
  };
}

/** The arm id enum: the four frozen arms and nothing else. */
function armIdSchema(): Record<string, unknown> {
  return { type: 'string', enum: [...ELG_FROZEN_ARM_IDS] };
}

/** Build the dashboard schema. */
export function buildDashboardSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_E0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-btux.e0.dashboard.schema.v1',
    title: 'FAMS ELG backtest dashboard response',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'artifactSha256',
      'sourceIdentity',
      'generatedAt',
      'limitations',
      'permissions',
      'arms',
      'coverage',
      'aggregateMetrics',
      'cohortMatrices',
      'artifactRefs',
    ],
    properties: {
      ...identityEnvelope(schemaVersion),
      permissions: permissionBlock(),
      arms: {
        type: 'array',
        minItems: 4,
        maxItems: 4,
        description: 'the four frozen arms, each exactly once; no fifth arm may appear',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['armId', 'inheritedCandidateId', 'gridOverlayId', 'initialCapitalCny'],
          properties: {
            armId: armIdSchema(),
            inheritedCandidateId: { type: 'string', enum: [ELG_CONTROL_CANDIDATE_IDS.r15, ELG_CONTROL_CANDIDATE_IDS.c4] },
            gridOverlayId: { type: ['string', 'null'], enum: ['D3', 'D4', null] },
            initialCapitalCny: { type: 'number', const: 100000 },
          },
          oneOf: ELG_ARM_COMBINATIONS.map((combination) => ({
            properties: {
              armId: { const: combination.armId },
              inheritedCandidateId: { const: combination.inheritedCandidateId },
              gridOverlayId: { const: combination.gridOverlayId },
            },
          })),
        },
        allOf: ELG_FROZEN_ARM_IDS.map((armId) => ({
          contains: { type: 'object', required: ['armId'], properties: { armId: { const: armId } } },
          minContains: 1,
          maxContains: 1,
        })),
      },
      coverage: {
        type: 'object',
        additionalProperties: false,
        required: ['calendarSessionCount', 'symbolCount', 'factUnitCount', 'unknownFactUnitCount', 'benchmarkStatus'],
        properties: {
          calendarSessionCount: { type: 'integer', minimum: 1 },
          symbolCount: { type: 'integer', minimum: 1 },
          factUnitCount: { type: 'integer', minimum: 0 },
          unknownFactUnitCount: { type: 'integer', minimum: 0 },
          benchmarkStatus: { type: 'string', enum: ['RESOLVED', 'BLOCKED_EXTERNAL'] },
          pitMembershipCoverage: {
            type: 'object',
            required: ['basis', 'pitCoveredDecisionDates', 'historicalProjectionAllowed'],
            properties: {
              basis: { type: 'string' },
              pitCoveredDecisionDates: { type: 'integer', minimum: 0 },
              historicalProjectionAllowed: { type: 'boolean', const: false },
            },
            additionalProperties: false,
          },
          missingUnitClasses: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['unitClass', 'denominator', 'resolved', 'unknown'],
              properties: {
                unitClass: { type: 'string' },
                denominator: { type: 'integer', minimum: 0 },
                resolved: { type: 'integer', minimum: 0 },
                unknown: { type: 'integer', minimum: 0 },
              },
            },
          },
        },
      },
      aggregateMetrics: {
        type: 'object',
        description: 'the aggregate economic metrics of the E1 artifact; E0 emits no instance',
        additionalProperties: true,
      },
      cohortMatrices: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: true,
          required: ['cohortId'],
          properties: { cohortId: { type: 'string', minLength: 1 } },
        },
      },
      artifactRefs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'sha256'],
          properties: {
            kind: { type: 'string', enum: ['cohort', 'instrument', 'order-chain', 'manifest'] },
            sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
            relativePath: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  };
}

/** Build the cohort schema. */
export function buildCohortSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_E0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-btux.e0.cohort.schema.v1',
    title: 'FAMS ELG backtest cohort response',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'artifactSha256',
      'sourceIdentity',
      'generatedAt',
      'limitations',
      'permissions',
      'cohortId',
      'armId',
      'entryDate',
      'horizonSessions',
      'navCashExposure',
      'holdings',
      'gridLevels',
      'attribution',
      'blockers',
    ],
    properties: {
      ...identityEnvelope(schemaVersion),
      permissions: permissionBlock(),
      cohortId: { type: 'string', minLength: 1 },
      armId: armIdSchema(),
      entryDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      horizonSessions: { type: 'integer', minimum: 0 },
      navCashExposure: {
        type: 'object',
        additionalProperties: false,
        required: ['netValueCny', 'cashCny', 'exposureRatio'],
        properties: {
          netValueCny: { type: 'number' },
          cashCny: { type: 'number' },
          exposureRatio: { type: 'number', minimum: 0, maximum: 1 },
          receivableCny: { type: 'number', minimum: 0 },
        },
      },
      holdings: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['symbol', 'quantity', 'marketValueCny', 'coreQuantity', 'tacticalQuantity'],
          properties: {
            symbol: { type: 'string', minLength: 1 },
            quantity: { type: 'integer', minimum: 0 },
            marketValueCny: { type: 'number' },
            coreQuantity: { type: 'integer', minimum: 0 },
            tacticalQuantity: { type: 'integer', minimum: 0 },
            rawClose: { type: 'number' },
          },
        },
      },
      gridLevels: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['level', 'occupied', 'anchorPriceRaw'],
          properties: {
            level: { type: 'integer', enum: [...ELG_GRID_LEVELS] },
            occupied: { type: 'boolean' },
            anchorPriceRaw: { type: ['number', 'null'] },
            targetQuantity: { type: 'integer', minimum: 0 },
          },
        },
      },
      attribution: {
        type: 'object',
        additionalProperties: true,
        required: ['realizedGridPnlCny', 'unrealizedInventoryPnlCny', 'costsCny', 'dividendsCny', 'cashDragCny'],
        properties: {
          realizedGridPnlCny: { type: 'number' },
          unrealizedInventoryPnlCny: { type: 'number' },
          costsCny: { type: 'number' },
          dividendsCny: { type: 'number' },
          cashDragCny: { type: 'number' },
        },
      },
      blockers: {
        type: 'array',
        description: 'every failed or blocked cohort stays in the denominator and is listed here',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['blockerType', 'sessionDate', 'reason'],
          properties: {
            blockerType: {
              type: 'string',
              enum: ['suspension', 'price_limit', 'st_risk_warning', 't_plus_1', 'insufficient_cash', 'insufficient_lot', 'unknown_fact', 'expiry'],
            },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            reason: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  };
}

/** Build the instrument schema. */
export function buildInstrumentSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_E0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-btux.e0.instrument.schema.v1',
    title: 'FAMS ELG backtest instrument response',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'artifactSha256',
      'sourceIdentity',
      'generatedAt',
      'limitations',
      'permissions',
      'symbol',
      'armId',
      'rawPriceSeriesRef',
      'gridOccupancy',
      'position',
      'contribution',
      'lifecycleRefs',
    ],
    properties: {
      ...identityEnvelope(schemaVersion),
      permissions: permissionBlock(),
      symbol: { type: 'string', minLength: 1 },
      armId: armIdSchema(),
      rawPriceSeriesRef: {
        type: 'object',
        additionalProperties: false,
        required: ['relativePath', 'sha256', 'rowCount'],
        properties: {
          relativePath: { type: 'string', minLength: 1 },
          sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          rowCount: { type: 'integer', minimum: 0 },
        },
      },
      gridOccupancy: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['level', 'occupied'],
          properties: {
            level: { type: 'integer', enum: [...ELG_GRID_LEVELS] },
            occupied: { type: 'boolean' },
            anchorPriceRaw: { type: ['number', 'null'] },
            quantity: { type: 'integer', minimum: 0 },
          },
        },
      },
      position: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity', 'marketValueCny'],
        properties: {
          quantity: { type: 'integer', minimum: 0 },
          marketValueCny: { type: 'number' },
          coreQuantity: { type: 'integer', minimum: 0 },
          tacticalQuantity: { type: 'integer', minimum: 0 },
        },
      },
      contribution: {
        type: 'object',
        additionalProperties: true,
        required: ['grossContributionCny'],
        properties: { grossContributionCny: { type: 'number' } },
      },
      lifecycleRefs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['chainId', 'state'],
          properties: {
            chainId: { type: 'string', minLength: 1 },
            state: { type: 'string', enum: [...ELG_ORDER_CHAIN_STATES] },
          },
        },
      },
    },
  };
}

/** Build the order-chain schema. */
export function buildOrderChainSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_E0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-btux.e0.order-chain.schema.v1',
    title: 'FAMS ELG backtest order-chain response',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'artifactSha256',
      'sourceIdentity',
      'generatedAt',
      'limitations',
      'permissions',
      'chainId',
      'armId',
      'symbol',
      'sleeve',
      'kind',
      'gridLevel',
      'state',
      'parentChainId',
      'parentOrderId',
      'childOrderId',
      'orders',
      'attempts',
      'reservations',
      'fills',
      'cancels',
      'expiries',
      'blockers',
    ],
    properties: {
      ...identityEnvelope(schemaVersion),
      permissions: permissionBlock(),
      chainId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
      armId: armIdSchema(),
      symbol: { type: 'string', minLength: 1 },
      sleeve: { type: 'string', enum: ['core', 'tactical'] },
      kind: { type: 'string', enum: [...ELG_ORDER_CHAIN_KINDS] },
      gridLevel: { type: 'integer', enum: [...ELG_GRID_LEVELS] },
      state: { type: 'string', enum: [...ELG_ORDER_CHAIN_STATES] },
      parentChainId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      parentOrderId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      childOrderId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      orders: {
        type: 'array',
        description: 'the explicit order records of this chain; the graph is carried by their ids',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['orderId', 'chainId', 'side', 'requestedQuantity', 'gridLevel', 'sessionDate', 'state', 'parentOrderId'],
          properties: {
            orderId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
            chainId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
            side: { type: 'string', enum: ['buy', 'sell'] },
            requestedQuantity: { type: 'integer', minimum: 1 },
            gridLevel: { type: 'integer', enum: [...ELG_GRID_LEVELS] },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            state: { type: 'string', enum: [...ELG_ORDER_CHAIN_STATES] },
            parentOrderId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
          },
        },
      },
      attempts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['attemptId', 'sessionDate', 'side', 'requestedQuantity', 'state'],
          properties: {
            attemptId: { type: 'string', minLength: 1 },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            side: { type: 'string', enum: ['buy', 'sell'] },
            requestedQuantity: { type: 'integer', minimum: 1 },
            referencePriceRaw: { type: 'number' },
            effectivePriceRaw: { type: 'number' },
            state: { type: 'string', enum: ['submitted', 'filled', 'cancelled', 'expired', 'blocked'] },
            reason: { type: ['string', 'null'] },
          },
        },
      },
      reservations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['reservationId', 'reservedAmountCny', 'createdAtSessionDate'],
          properties: {
            reservationId: { type: 'string', minLength: 1 },
            reservedAmountCny: { type: 'number', minimum: 0 },
            createdAtSessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            releasedAtSessionDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            releaseReason: { type: ['string', 'null'], enum: ['fill', 'cancel', 'expiry', null] },
          },
        },
      },
      fills: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['fillId', 'sessionDate', 'quantity', 'priceRaw', 'grossAmountCny'],
          properties: {
            fillId: { type: 'string', minLength: 1 },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            quantity: { type: 'integer', minimum: 1 },
            priceRaw: { type: 'number' },
            grossAmountCny: { type: 'number' },
            commissionCny: { type: 'number' },
            stampDutyCny: { type: 'number' },
            transferFeeCny: { type: 'number' },
            totalCostCny: { type: 'number' },
          },
        },
      },
      cancels: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['attemptId', 'sessionDate', 'reason'],
          properties: {
            attemptId: { type: 'string', minLength: 1 },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            reason: { type: 'string', minLength: 1 },
          },
        },
      },
      expiries: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['attemptId', 'sessionDate'],
          properties: {
            attemptId: { type: 'string', minLength: 1 },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          },
        },
      },
      blockers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['blockerType', 'sessionDate', 'reason'],
          properties: {
            blockerType: {
              type: 'string',
              enum: ['suspension', 'price_limit', 'st_risk_warning', 't_plus_1', 'insufficient_cash', 'insufficient_lot', 'unknown_fact', 'expiry'],
            },
            sessionDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            reason: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  };
}

/** Build the four frozen schemas. */
export function buildFrozenSchemas(schemaVersion: string): ElgFrozenSchema[] {
  return [
    { schemaName: 'dashboard', fileName: 'dashboard.schema.json', schema: buildDashboardSchema(schemaVersion) },
    { schemaName: 'cohort', fileName: 'cohort.schema.json', schema: buildCohortSchema(schemaVersion) },
    { schemaName: 'instrument', fileName: 'instrument.schema.json', schema: buildInstrumentSchema(schemaVersion) },
    { schemaName: 'order-chain', fileName: 'order-chain.schema.json', schema: buildOrderChainSchema(schemaVersion) },
  ];
}

/** The digest of one frozen schema. */
export function frozenSchemaDigest(frozen: ElgFrozenSchema): string {
  return canonicalDigest(frozen.schema);
}

/**
 * Does the response satisfy the frozen identity envelope?
 *
 * The check is STRICT (finding F5): the exact schema and strategy constants, the complete
 * source identity, a parseable date-time, non-empty string limitations, a valid artifact
 * digest and the closed all-false permission set.
 */
export function validateResponseEnvelope(response: unknown): { ok: boolean; failures: readonly string[] } {
  const failures: string[] = [];
  if (typeof response !== 'object' || response === null || Array.isArray(response)) {
    return { ok: false, failures: ['the response is not an object'] };
  }
  const record = response as Record<string, unknown>;

  if (record['schemaVersion'] !== 'fams.elg-btux.e0.v1') {
    failures.push(`the schemaVersion is ${JSON.stringify(record['schemaVersion'])}, not the frozen schema version`);
  }
  if (record['strategyId'] !== 'equity_leader_grid_backtest_v1') {
    failures.push(`the strategyId is ${JSON.stringify(record['strategyId'])}, not the frozen strategy id`);
  }
  const artifactSha256 = record['artifactSha256'];
  if (typeof artifactSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(artifactSha256)) {
    failures.push('the artifactSha256 is not a 64-hex digest');
  }

  const sourceIdentity = record['sourceIdentity'];
  if (typeof sourceIdentity !== 'object' || sourceIdentity === null || Array.isArray(sourceIdentity)) {
    failures.push('the sourceIdentity is not an object');
  } else {
    const identity = sourceIdentity as Record<string, unknown>;
    for (const key of ['datasetHash', 'replayLockHash', 'executionPolicyHash', 'sourceLockHash']) {
      const value = identity[key];
      if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
        failures.push(`the sourceIdentity.${key} is not a 64-hex digest`);
      }
    }
    const universeVersion = identity['universeVersion'];
    if (typeof universeVersion !== 'string' || universeVersion.length === 0) {
      failures.push('the sourceIdentity.universeVersion is missing or empty');
    }
    const seriesIdentitySha256 = identity['seriesIdentitySha256'];
    if (seriesIdentitySha256 !== undefined && (typeof seriesIdentitySha256 !== 'string' || !/^[0-9a-f]{64}$/.test(seriesIdentitySha256))) {
      failures.push('the sourceIdentity.seriesIdentitySha256 is not a 64-hex digest');
    }
    const membershipBasis = identity['membershipBasis'];
    if (membershipBasis !== undefined && (typeof membershipBasis !== 'string' || membershipBasis.length === 0)) {
      failures.push('the sourceIdentity.membershipBasis is not a non-empty string');
    }
    for (const key of Object.keys(identity)) {
      if (!['datasetHash', 'replayLockHash', 'executionPolicyHash', 'sourceLockHash', 'universeVersion', 'seriesIdentitySha256', 'membershipBasis'].includes(key)) {
        failures.push(`the sourceIdentity carries the unknown field ${key}`);
      }
    }
  }

  const generatedAt = record['generatedAt'];
  if (typeof generatedAt !== 'string' || !isValidRfc3339DateTime(generatedAt)) {
    failures.push(`the generatedAt ${JSON.stringify(generatedAt)} is not a valid date-time`);
  }

  const limitations = record['limitations'];
  if (!Array.isArray(limitations) || limitations.length === 0) {
    failures.push('the response carries no limitation');
  } else {
    limitations.forEach((limitation, index) => {
      if (typeof limitation !== 'string' || limitation.length === 0) {
        failures.push(`the limitation ${index} is not a non-empty string`);
      }
    });
  }

  const permissions = record['permissions'];
  if (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions)) {
    failures.push('the response carries no permission block');
  } else {
    const permissionRecord = permissions as Record<string, unknown>;
    for (const key of ELG_E0_PERMISSION_KEYS) {
      if (permissionRecord[key] !== false) {
        failures.push(`the permission ${key} is not false`);
      }
    }
    for (const key of Object.keys(permissionRecord)) {
      if (!ELG_E0_PERMISSION_KEYS.includes(key as (typeof ELG_E0_PERMISSION_KEYS)[number])) {
        failures.push(`the permission block carries the unknown permission ${key}`);
      }
    }
  }

  return { ok: failures.length === 0, failures };
}
