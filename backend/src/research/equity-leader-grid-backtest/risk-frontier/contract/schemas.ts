/**
 * ELG-ER0 — the downstream artifact schemas.
 *
 * These are the schemas of the artifacts the campaign will produce AFTER ER0: the RF1
 * research artifacts, the RF2 read model and the D1 data units. ER0 freezes the SCHEMA and
 * produces no instance.
 *
 * The closed sets are ENFORCED by the schemas themselves:
 *
 *   - the result slice and the passive label are bound to their COMPLETE frozen tuple
 *     through generated `oneOf` branches, so a forged identifier that is combined with
 *     another cell, arm or cost is refused (R1 amendment §4);
 *   - the dashboard carries each of the 48 frozen cells exactly once, and the cell detail
 *     carries exactly the three slices and the nine labels of its own cell;
 *   - the passive labels exist only on the `5bp` slice;
 *   - the data unit is a CLOSED discriminated union of the sixteen data axes (R1 amendment
 *     §5).
 *
 * Every object closes its unknown fields. A missing field and an unknown field are both
 * refused, and the schemas never carry an execution permission: every permission is false.
 */

import { canonicalDigest } from './canonical.js';
import { ELG_ER0_ARM_IDS } from './arms.js';
import {
  ELG_ER0_COST_SLICE_IDS,
  ELG_ER0_DEPTH_PROFILE_IDS,
  ELG_ER0_DURATION_POLICY_IDS,
  ELG_ER0_MATRIX_COUNTS,
  ELG_ER0_PRIMARY_COST_SLICE_ID,
  buildCells,
  buildPassiveLabels,
  buildResultSlices,
} from './matrix.js';
import {
  ELG_ER0_DATA_AXES,
  ELG_ER0_DATA_ADJUST_TYPES,
  ELG_ER0_DATA_EXPOSURE_STATUSES,
  ELG_ER0_DATA_EVIDENCE_PROFILES,
  ELG_ER0_DATA_GRADES,
  ELG_ER0_DATA_VALUE_KINDS,
} from './data-units.js';
import {
  ELG_ER0_EVIDENCE_PROFILES,
  ELG_ER0_HYPOTHESIS_FAMILIES,
  ELG_ER0_LEDGER_ENTRY_TYPES,
  ELG_ER0_LEDGER_RESULT_CLASSIFICATIONS,
  ELG_ER0_LEDGER_STATUSES,
} from './trial-ledger.js';
import {
  ELG_ER0_GLOBAL_SCALE_VALUES,
  ELG_ER0_LOCAL_SCALE_VALUES,
  ELG_ER0_TRIGGER_KINDS,
} from './risk-state-machine.js';
import { ELG_ER0_PERMISSION_KEYS } from './canonical.js';

/** The JSON Schema dialect of the frozen schemas. */
export const ELG_ER0_JSON_SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema' as const;

/** The schema names of this campaign, in canonical order. */
export const ELG_ER0_SCHEMA_NAMES = Object.freeze([
  'result-slice',
  'passive-label',
  'drawdown-episode',
  'cohort-result',
  'instrument-occupancy',
  'order-chain',
  'trial-ledger-entry',
  'risk-decision',
  'trigger-record',
  'marginal-frontier',
  'survival-input',
  'dashboard',
  'cell-detail',
  'cohort-view',
  'episode-view',
  'instrument-view',
  'order-chain-view',
  'data-unit',
] as const);

/** One frozen schema. */
export interface ElgEr0FrozenSchema {
  readonly schemaName: string;
  readonly fileName: string;
  readonly schema: Record<string, unknown>;
}

const CELLS = buildCells();
const SLICES = buildResultSlices(CELLS);
const LABELS = buildPassiveLabels(CELLS);
const CELL_IDS = CELLS.map((cell) => cell.cellId);
const SLICE_IDS = SLICES.map((slice) => slice.sliceId);
const PASSIVE_LABEL_IDS = LABELS.map((label) => label.passiveLabelId);
const CELL_BY_ID = new Map(CELLS.map((cell) => [cell.cellId, cell]));

/** A 64-hex digest. */
function digestSchema(): Record<string, unknown> {
  return { type: 'string', pattern: '^[0-9a-f]{64}$' };
}

/** A calendar date. */
function dateSchema(): Record<string, unknown> {
  return { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
}

/** The permission block: every permission is false. */
function permissionBlock(): Record<string, unknown> {
  return {
    type: 'object',
    description: 'every execution permission is false in every artifact of this campaign',
    required: [...ELG_ER0_PERMISSION_KEYS],
    properties: Object.fromEntries(ELG_ER0_PERMISSION_KEYS.map((key) => [key, { type: 'boolean', const: false }])),
    additionalProperties: false,
  };
}

/** The denominator block every artifact carries. */
function denominatorBlock(): Record<string, unknown> {
  return {
    type: 'object',
    description: 'the exact denominator of the artifact; a blocked cell stays in the denominator',
    additionalProperties: false,
    required: ['cellCount', 'sliceCount', 'passiveLabelCount', 'cohortCount'],
    properties: {
      cellCount: { type: 'integer', const: ELG_ER0_MATRIX_COUNTS.cellCount },
      sliceCount: { type: 'integer', const: ELG_ER0_MATRIX_COUNTS.aggregateSliceCount },
      passiveLabelCount: { type: 'integer', const: ELG_ER0_MATRIX_COUNTS.aggregatePassiveLabelCount },
      cohortCount: { type: 'integer', minimum: 0 },
      blockedCellCount: { type: 'integer', minimum: 0 },
      failedCellCount: { type: 'integer', minimum: 0 },
    },
  };
}

/** The source identity block every artifact carries. */
function sourceIdentityBlock(): Record<string, unknown> {
  return {
    type: 'object',
    description: 'the recomputed identities of the sources this artifact was derived from',
    additionalProperties: false,
    required: [
      'datasetHash',
      'engineHash',
      'contractSha256',
      'cellSetSha256',
      'sliceSetSha256',
      'passiveLabelSetSha256',
      'replayLockHash',
    ],
    properties: {
      datasetHash: digestSchema(),
      engineHash: digestSchema(),
      contractSha256: digestSchema(),
      cellSetSha256: digestSchema(),
      sliceSetSha256: digestSchema(),
      passiveLabelSetSha256: digestSchema(),
      replayLockHash: digestSchema(),
    },
  };
}

/** The identity envelope every research artifact carries. */
function envelope(stageId: string, schemaVersion: string): Record<string, unknown> {
  return {
    schemaVersion: { type: 'string', const: schemaVersion },
    strategyId: { type: 'string', const: 'equity_leader_grid_backtest_v1' },
    stageId: { type: 'string', const: stageId },
    runId: { type: 'string', minLength: 1 },
    artifactSha256: digestSchema(),
    sourceIdentity: sourceIdentityBlock(),
    generatedAt: { type: 'string', format: 'date-time' },
    limitations: {
      type: 'array',
      description: 'the limits of the artifact; never empty',
      minItems: 1,
      items: { type: 'string', minLength: 1 },
    },
    denominator: denominatorBlock(),
    permissions: permissionBlock(),
  };
}

/** The metric block of a result artifact. Every metric is nullable where the formula says so. */
function metricBlock(): Record<string, unknown> {
  const nullable = (description: string): Record<string, unknown> => ({
    type: ['number', 'null'],
    description,
  });
  return {
    type: 'object',
    description: 'the frozen metric formulas of contract §9; a null branch is a null value',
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
    ],
    properties: {
      totalReturn: nullable('total return V_n / V_0 - 1'),
      annualizedReturn: nullable('annualized return; null for n = 0 or a non-positive ratio'),
      annualizedVolatility: nullable('annualized volatility; null for n < 2'),
      sharpe: nullable('the Sharpe ratio; null for a zero or insufficient denominator'),
      sortino: nullable('the Sortino ratio; null for a zero downside denominator'),
      maxDrawdown: nullable('the maximum drawdown min(d_t)'),
      calmar: nullable('the Calmar ratio; null for a null or zero MDD'),
      ulcerIndex: nullable('the Ulcer index'),
      timeUnderwaterRatio: nullable('the share of the NAV sessions that are underwater'),
      maxUnderwaterSessions: nullable('the maximum observed underwater duration in canonical sessions'),
      medianUnderwaterSessions: nullable('the median observed underwater duration in canonical sessions'),
    },
  };
}

/** The blocked-cell reason block. */
function blockedReasonBlock(): Record<string, unknown> {
  return {
    type: ['object', 'null'],
    additionalProperties: false,
    required: ['blockerType', 'reason'],
    properties: {
      blockerType: { type: 'string', minLength: 1 },
      reason: { type: 'string', minLength: 1 },
    },
  };
}

/**
 * The exact tuple branches of the result slices.
 *
 * Each branch pins the COMPLETE frozen tuple of one slice and the exact passive labels of
 * its cell. A forged identifier combined with another cell, arm, depth profile, duration
 * policy or cost slice matches NO branch and is refused.
 */
function resultSliceTupleBranches(): Record<string, unknown>[] {
  return SLICES.map((slice) => {
    const cell = CELL_BY_ID.get(slice.cellId)!;
    const isPrimary = slice.costSliceId === ELG_ER0_PRIMARY_COST_SLICE_ID;
    return {
      properties: {
        sliceId: { const: slice.sliceId },
        cellId: { const: slice.cellId },
        armId: { const: slice.armId },
        depthProfileId: { const: slice.depthProfileId },
        durationPolicyId: { const: slice.durationPolicyId },
        costSliceId: { const: slice.costSliceId },
        costRole: { const: slice.costRole },
        passiveLabelIds: isPrimary
          ? {
              type: 'array',
              minItems: ELG_ER0_MATRIX_COUNTS.passiveLabelCountPerCell,
              maxItems: ELG_ER0_MATRIX_COUNTS.passiveLabelCountPerCell,
              uniqueItems: true,
              items: { type: 'string', enum: [...cell.passiveLabelIds] },
            }
          : { type: 'array', maxItems: 0, items: { type: 'string' } },
      },
      required: [
        'sliceId',
        'cellId',
        'armId',
        'depthProfileId',
        'durationPolicyId',
        'costSliceId',
        'costRole',
        'passiveLabelIds',
      ],
    };
  });
}

/** The exact tuple branches of the passive labels. */
function passiveLabelTupleBranches(): Record<string, unknown>[] {
  return LABELS.map((label) => ({
    properties: {
      passiveLabelId: { const: label.passiveLabelId },
      sliceId: { const: label.sliceId },
      cellId: { const: label.cellId },
      armId: { const: label.armId },
      costSliceId: { const: label.costSliceId },
      maxDrawdownLimit: { const: label.maxDrawdownLimit },
      maxUnderwaterSessionsLimit: { const: label.maxUnderwaterSessionsLimit },
    },
    required: [
      'passiveLabelId',
      'sliceId',
      'cellId',
      'armId',
      'costSliceId',
      'maxDrawdownLimit',
      'maxUnderwaterSessionsLimit',
    ],
  }));
}

/** The result-slice schema of RF1. */
function buildResultSliceSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.result-slice.schema.v1',
    title: 'FAMS ELG risk-frontier result slice',
    description:
      'a result slice is bound to one COMPLETE frozen tuple; the oneOf branches are generated from the 144 frozen identities',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'sliceId',
      'cellId',
      'armId',
      'depthProfileId',
      'durationPolicyId',
      'costSliceId',
      'costRole',
      'status',
      'metrics',
      'passiveLabelIds',
      'blockedReason',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      sliceId: { type: 'string', enum: [...SLICE_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      depthProfileId: { type: 'string', enum: [...ELG_ER0_DEPTH_PROFILE_IDS] },
      durationPolicyId: { type: 'string', enum: [...ELG_ER0_DURATION_POLICY_IDS] },
      costSliceId: { type: 'string', enum: [...ELG_ER0_COST_SLICE_IDS] },
      costRole: { type: 'string', enum: ['primary', 'stress'] },
      status: { type: 'string', enum: ['COMPLETE', 'BLOCKED', 'FAILED'] },
      metrics: metricBlock(),
      passiveLabelIds: {
        type: 'array',
        items: { type: 'string', enum: [...PASSIVE_LABEL_IDS] },
        uniqueItems: true,
      },
      blockedReason: blockedReasonBlock(),
    },
    oneOf: resultSliceTupleBranches(),
  };
}

/** The passive-label schema of RF1. */
function buildPassiveLabelSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.passive-label.schema.v1',
    title: 'FAMS ELG passive drawdown qualification label',
    description:
      'a passive label is bound to one COMPLETE frozen tuple; the oneOf branches are generated from the 432 frozen identities',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'passiveLabelId',
      'sliceId',
      'cellId',
      'armId',
      'maxDrawdownLimit',
      'maxUnderwaterSessionsLimit',
      'mddStatus',
      'durationStatus',
      'combinedStatus',
      'episodeCount',
      'censoredEpisodeCount',
      'economicEffect',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      passiveLabelId: { type: 'string', enum: [...PASSIVE_LABEL_IDS] },
      sliceId: { type: 'string', enum: [...SLICE_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      maxDrawdownLimit: { type: 'number', enum: [0.1, 0.2, 0.3] },
      maxUnderwaterSessionsLimit: { type: 'integer', enum: [30, 60, 90] },
      mddStatus: { type: 'string', enum: ['PASS', 'FAIL'] },
      durationStatus: { type: 'string', enum: ['PASS', 'FAIL', 'INDETERMINATE_CENSORED'] },
      combinedStatus: { type: 'string', enum: ['PASS', 'FAIL', 'INDETERMINATE_CENSORED'] },
      episodeCount: { type: 'integer', minimum: 0 },
      censoredEpisodeCount: { type: 'integer', minimum: 0 },
      economicEffect: {
        type: 'string',
        const: 'none',
        description: 'a passive threshold changes only eligible/ineligible and never an economic byte',
      },
    },
    oneOf: passiveLabelTupleBranches(),
  };
}

/** The drawdown-episode schema of RF1. */
function buildDrawdownEpisodeSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.drawdown-episode.schema.v1',
    title: 'FAMS ELG drawdown episode',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'episodeId',
      'cellId',
      'armId',
      'cohortId',
      'peakSessionDate',
      'peakValue',
      'troughSessionDate',
      'troughValue',
      'depth',
      'canonicalSessions',
      'recoverySessionDate',
      'censored',
      'triggerKind',
      'intendedExit',
      'actualEligibleExecution',
      'cooldownUntilIndex',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      episodeId: { type: 'string', minLength: 1 },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cohortId: { type: ['string', 'null'], minLength: 1 },
      peakSessionDate: dateSchema(),
      peakValue: { type: 'number' },
      troughSessionDate: dateSchema(),
      troughValue: { type: 'number' },
      depth: { type: 'number' },
      canonicalSessions: { type: 'integer', minimum: 0 },
      recoverySessionDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      censored: { type: 'boolean' },
      triggerKind: { type: 'string', enum: [...ELG_ER0_TRIGGER_KINDS] },
      intendedExit: { type: ['string', 'null'], minLength: 1 },
      actualEligibleExecution: { type: ['string', 'null'], minLength: 1 },
      cooldownUntilIndex: { type: ['integer', 'null'], minimum: 0 },
    },
  };
}

/** The cohort-result schema of RF1. */
function buildCohortResultSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.cohort-result.schema.v1',
    title: 'FAMS ELG cohort result',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'cohortId',
      'sliceId',
      'cellId',
      'armId',
      'entryDate',
      'horizonKind',
      'horizonSessions',
      'startingCashCny',
      'status',
      'metrics',
      'turnoverCny',
      'feesCny',
      'exposureRatio',
      'cashUtilizationRatio',
      'blockedReason',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      cohortId: { type: 'string', minLength: 1 },
      sliceId: { type: 'string', enum: [...SLICE_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      entryDate: dateSchema(),
      horizonKind: { type: 'string', enum: ['H61', 'H122', 'YEAR', 'H126', 'H252', 'H504'] },
      horizonSessions: { type: 'integer', minimum: 0 },
      startingCashCny: { type: 'number', const: 100000 },
      status: { type: 'string', enum: ['COMPLETE', 'BLOCKED', 'FAILED'] },
      metrics: metricBlock(),
      turnoverCny: { type: 'number' },
      feesCny: { type: 'number' },
      exposureRatio: { type: 'number', minimum: 0, maximum: 1 },
      cashUtilizationRatio: { type: 'number', minimum: 0, maximum: 1 },
      blockedReason: blockedReasonBlock(),
    },
  };
}

/** The grid occupancy block. */
function gridOccupancyBlock(): Record<string, unknown> {
  return {
    type: 'array',
    maxItems: 3,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['level', 'occupied'],
      properties: {
        level: { type: 'integer', enum: [0, 1, 2] },
        occupied: { type: 'boolean' },
        anchorPriceRaw: { type: ['number', 'null'] },
        quantity: { type: 'integer', minimum: 0 },
      },
    },
  };
}

/** The instrument-occupancy schema of RF1. */
function buildInstrumentOccupancySchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.instrument-occupancy.schema.v1',
    title: 'FAMS ELG instrument grid occupancy',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'symbol',
      'armId',
      'cellId',
      'rawPriceSeriesRef',
      'gridOccupancy',
      'position',
      'contribution',
      'lifecycleRefs',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      symbol: { type: 'string', minLength: 1 },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      rawPriceSeriesRef: {
        type: 'object',
        additionalProperties: false,
        required: ['relativePath', 'sha256', 'rowCount'],
        properties: {
          relativePath: { type: 'string', minLength: 1 },
          sha256: digestSchema(),
          rowCount: { type: 'integer', minimum: 0 },
        },
      },
      gridOccupancy: gridOccupancyBlock(),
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
        additionalProperties: false,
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
            state: {
              type: 'string',
              enum: ['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked'],
            },
          },
        },
      },
    },
  };
}

/** The order-chain schema of RF1. */
function buildOrderChainSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.order-chain.schema.v1',
    title: 'FAMS ELG order chain',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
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
      ...envelope('ELG-RF1', schemaVersion),
      chainId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      symbol: { type: 'string', minLength: 1 },
      sleeve: { type: 'string', enum: ['core', 'tactical'] },
      kind: { type: 'string', enum: ['parent_buy', 'child_sell', 'conditional_rebuy'] },
      gridLevel: { type: 'integer', enum: [0, 1, 2] },
      state: {
        type: 'string',
        enum: ['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked'],
      },
      parentChainId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      parentOrderId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      childOrderId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9._:-]+$' },
      orders: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['orderId', 'chainId', 'side', 'requestedQuantity', 'gridLevel', 'sessionDate', 'state', 'parentOrderId'],
          properties: {
            orderId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
            chainId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
            side: { type: 'string', enum: ['buy', 'sell'] },
            requestedQuantity: { type: 'integer', minimum: 1 },
            gridLevel: { type: 'integer', enum: [0, 1, 2] },
            sessionDate: dateSchema(),
            state: {
              type: 'string',
              enum: ['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked'],
            },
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
            sessionDate: dateSchema(),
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
            createdAtSessionDate: dateSchema(),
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
            sessionDate: dateSchema(),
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
            sessionDate: dateSchema(),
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
            sessionDate: dateSchema(),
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
            sessionDate: dateSchema(),
            reason: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  };
}

/** The trial-ledger-entry schema of RF1. */
function buildTrialLedgerEntrySchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.trial-ledger-entry.schema.v1',
    title: 'FAMS ELG cumulative trial ledger entry',
    type: 'object',
    additionalProperties: false,
    required: [
      'ledgerEntryId',
      'initiativeId',
      'hypothesisFamily',
      'stageId',
      'attempt',
      'entryType',
      'armOrPolicyId',
      'parameterization',
      'evidenceProfile',
      'status',
      'openedAt',
      'closedAt',
      'inputHashes',
      'artifactHashes',
      'resultClassification',
      'negativeFindings',
      'withdrawalOrBlockReason',
      'sourceRefs',
      'parentEntryIds',
      'countsTowardSearchBudget',
    ],
    properties: {
      ledgerEntryId: { type: 'string', minLength: 1 },
      initiativeId: { type: 'string', const: 'ELG-BTUX' },
      hypothesisFamily: { type: 'string', enum: [...ELG_ER0_HYPOTHESIS_FAMILIES] },
      stageId: { type: 'string', minLength: 1 },
      attempt: { type: 'string', enum: ['C0', 'R1', 'CODEX_FIX'] },
      entryType: { type: 'string', enum: [...ELG_ER0_LEDGER_ENTRY_TYPES] },
      armOrPolicyId: { type: ['string', 'null'], minLength: 1 },
      parameterization: { type: 'object' },
      evidenceProfile: { type: 'string', enum: [...ELG_ER0_EVIDENCE_PROFILES] },
      status: { type: 'string', enum: [...ELG_ER0_LEDGER_STATUSES] },
      openedAt: { type: 'string', format: 'date-time' },
      closedAt: { type: ['string', 'null'], format: 'date-time' },
      inputHashes: { type: 'array', items: digestSchema(), uniqueItems: true },
      artifactHashes: { type: 'array', items: digestSchema(), uniqueItems: true },
      resultClassification: { type: 'string', enum: [...ELG_ER0_LEDGER_RESULT_CLASSIFICATIONS] },
      negativeFindings: { type: 'array', items: { type: 'string', minLength: 1 } },
      withdrawalOrBlockReason: { type: ['string', 'null'], minLength: 1 },
      sourceRefs: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
      parentEntryIds: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
      countsTowardSearchBudget: { type: 'boolean' },
      schemaVersion: { type: 'string', const: schemaVersion },
    },
  };
}

/**
 * The risk-decision schema of RF1.
 *
 * The global risk scale is the CLOSED set of the accepted formula: `.35`, `.60`, `.70`,
 * `.80`, `.90` and `1.00`. The `.70`, `.80` and `.90` values are the legal gradual
 * rebuild steps of the accepted R15 transition table (R1 amendment §4).
 */
function buildRiskDecisionSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.risk-decision.schema.v1',
    title: 'FAMS ELG active risk decision',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'decisionId',
      'armId',
      'cellId',
      'decisionIndex',
      'priorCloseNav',
      'reportingPeak',
      'localPolicyPeak',
      'accountDrawdown',
      'globalDrawdown',
      'localRiskScale',
      'globalRiskScale',
      'signedRegimeBudget',
      'targetExposureRatio',
      'triggerKind',
      'triggerPriorityRank',
      'localState',
      'globalState',
      'cooldownUntilIndex',
      'durationCounter',
      'profitTierScale',
      'cancelledOrderIds',
      'releasedReservationIds',
      'createdLiquidationIntents',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      decisionId: { type: 'string', minLength: 1 },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      decisionIndex: { type: 'integer', minimum: 0 },
      priorCloseNav: { type: 'number' },
      reportingPeak: { type: 'number' },
      localPolicyPeak: { type: 'number' },
      accountDrawdown: { type: 'number' },
      globalDrawdown: { type: 'number' },
      localRiskScale: { type: 'number', enum: [...ELG_ER0_LOCAL_SCALE_VALUES] },
      globalRiskScale: { type: 'number', enum: [...ELG_ER0_GLOBAL_SCALE_VALUES] },
      signedRegimeBudget: { type: 'number' },
      targetExposureRatio: { type: 'number', minimum: 0, maximum: 1 },
      triggerKind: { type: 'string', enum: [...ELG_ER0_TRIGGER_KINDS] },
      triggerPriorityRank: { type: 'integer', minimum: 0 },
      localState: {
        type: 'string',
        enum: ['LOCAL_NORMAL', 'LOCAL_BRAKE_SCALED', 'EXIT_PENDING', 'DURATION_RECOVERY_HOLD'],
      },
      globalState: { type: 'string', enum: ['NORMAL', 'DEFENSIVE', 'REBUILD'] },
      cooldownUntilIndex: { type: ['integer', 'null'], minimum: 0 },
      durationCounter: { type: 'integer', minimum: 0 },
      profitTierScale: { type: 'number', enum: [1, 0.75, 0.5625] },
      cancelledOrderIds: { type: 'array', items: { type: 'string', minLength: 1 } },
      releasedReservationIds: { type: 'array', items: { type: 'string', minLength: 1 } },
      createdLiquidationIntents: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
  };
}

/** The trigger-record schema of RF1. */
function buildTriggerRecordSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.trigger-record.schema.v1',
    title: 'FAMS ELG risk trigger record',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'triggerId',
      'armId',
      'cellId',
      'decisionIndex',
      'triggerKind',
      'depthProfileId',
      'durationPolicyId',
      'brake',
      'exit',
      'accountDrawdown',
      'globalDrawdown',
      'durationCounter',
      'cooldownUntilIndex',
      'effect',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      triggerId: { type: 'string', minLength: 1 },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      decisionIndex: { type: 'integer', minimum: 0 },
      triggerKind: { type: 'string', enum: [...ELG_ER0_TRIGGER_KINDS] },
      depthProfileId: { type: 'string', enum: [...ELG_ER0_DEPTH_PROFILE_IDS] },
      durationPolicyId: { type: 'string', enum: [...ELG_ER0_DURATION_POLICY_IDS] },
      brake: { type: 'number' },
      exit: { type: 'number' },
      accountDrawdown: { type: ['number', 'null'] },
      globalDrawdown: { type: ['number', 'null'] },
      durationCounter: { type: ['integer', 'null'], minimum: 0 },
      cooldownUntilIndex: { type: ['integer', 'null'], minimum: 0 },
      effect: { type: 'string', minLength: 1 },
    },
  };
}

/** The marginal-frontier schema of RF1. */
function buildMarginalFrontierSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.marginal-frontier.schema.v1',
    title: 'FAMS ELG active marginal frontier point',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'comparisonId',
      'dimension',
      'fromPolicyId',
      'toPolicyId',
      'fromAnnualizedReturn',
      'toAnnualizedReturn',
      'fromAbsMaxDrawdown',
      'toAbsMaxDrawdown',
      'marginalValue',
      'denominatorZero',
      'passiveThresholdHasNoEconomicEffect',
      'offHasNoNumericMarginal',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      comparisonId: { type: 'string', minLength: 1 },
      dimension: {
        type: 'string',
        enum: ['PER_1PP_DRAWDOWN', 'PER_30_SESSIONS', 'RAW_ANNUAL_RETURN_BY_DEPTH_STEP'],
      },
      fromPolicyId: { type: 'string', enum: [...CELL_IDS] },
      toPolicyId: { type: 'string', enum: [...CELL_IDS] },
      fromAnnualizedReturn: { type: ['number', 'null'] },
      toAnnualizedReturn: { type: ['number', 'null'] },
      fromAbsMaxDrawdown: { type: ['number', 'null'] },
      toAbsMaxDrawdown: { type: ['number', 'null'] },
      marginalValue: { type: ['number', 'null'] },
      denominatorZero: { type: 'boolean' },
      passiveThresholdHasNoEconomicEffect: { type: 'boolean', const: true },
      offHasNoNumericMarginal: { type: 'boolean' },
    },
  };
}

/** The survival-input schema of RF1. */
function buildSurvivalInputSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf1.survival-input.schema.v1',
    title: 'FAMS ELG recovery survival input',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF1', schemaVersion)),
      'episodeId',
      'cellId',
      'armId',
      'cohortId',
      'timeToEventSessions',
      'event',
      'censored',
      'recoveredOnlyEcdfEligible',
    ],
    properties: {
      ...envelope('ELG-RF1', schemaVersion),
      episodeId: { type: 'string', minLength: 1 },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cohortId: { type: ['string', 'null'], minLength: 1 },
      timeToEventSessions: { type: 'integer', minimum: 0 },
      event: { type: 'integer', enum: [0, 1] },
      censored: { type: 'boolean' },
      recoveredOnlyEcdfEligible: { type: 'boolean' },
    },
  };
}

/**
 * The dashboard schema of RF2.
 *
 * The `cells` array carries each of the 48 frozen cells EXACTLY once: the generated
 * `allOf` entries require each frozen cell id to appear once and to appear no more than
 * once.
 */
function buildDashboardSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.dashboard.schema.v1',
    title: 'FAMS ELG risk-frontier dashboard response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'cells',
      'pareto',
      'passivePanel',
      'activePanel',
      'artifactRefs',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      cells: {
        type: 'array',
        minItems: 48,
        maxItems: 48,
        uniqueItems: true,
        description: 'the 48 frozen cells, each exactly once',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['cellId', 'armId', 'depthProfileId', 'durationPolicyId', 'status'],
          properties: {
            cellId: { type: 'string', enum: [...CELL_IDS] },
            armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
            depthProfileId: { type: 'string', enum: [...ELG_ER0_DEPTH_PROFILE_IDS] },
            durationPolicyId: { type: 'string', enum: [...ELG_ER0_DURATION_POLICY_IDS] },
            status: { type: 'string', enum: ['COMPLETE', 'BLOCKED', 'FAILED'] },
            annualizedReturn: { type: ['number', 'null'] },
            maxDrawdown: { type: ['number', 'null'] },
            maxUnderwaterSessions: { type: ['integer', 'null'], minimum: 0 },
          },
        },
      },
      pareto: {
        type: 'array',
        description: 'the Pareto set of the 5bps slice; blocked and null cells stay outside it',
        items: { type: 'string', enum: [...CELL_IDS] },
        uniqueItems: true,
      },
      passivePanel: {
        type: 'object',
        additionalProperties: false,
        required: ['labels'],
        properties: {
          labels: {
            type: 'array',
            maxItems: 432,
            uniqueItems: true,
            items: { type: 'string', enum: [...PASSIVE_LABEL_IDS] },
          },
        },
      },
      activePanel: {
        type: 'object',
        additionalProperties: false,
        required: ['marginals'],
        properties: {
          marginals: { type: 'array', items: { type: 'string', minLength: 1 } },
        },
      },
      artifactRefs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'sha256'],
          properties: {
            kind: { type: 'string', enum: ['result-slice', 'passive-label', 'episode', 'cohort', 'instrument', 'order-chain', 'data-unit', 'manifest'] },
            sha256: digestSchema(),
            relativePath: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    allOf: CELL_IDS.map((cellId) => ({
      contains: { type: 'object', required: ['cellId'], properties: { cellId: { const: cellId } } },
      minContains: 1,
      maxContains: 1,
    })),
  };
}

/**
 * The cell-detail schema of RF2.
 *
 * The cell detail carries exactly the three cost slices and the nine passive labels of its
 * OWN cell: the schema binds them through the generated tuple branches.
 */
function buildCellDetailSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.cell-detail.schema.v1',
    title: 'FAMS ELG risk-frontier cell response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'cellId',
      'armId',
      'depthProfileId',
      'durationPolicyId',
      'brake',
      'exit',
      'maxUnderwaterSessions',
      'sliceIds',
      'passiveLabelIds',
      'episodeIds',
      'status',
      'blockedReasons',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      depthProfileId: { type: 'string', enum: [...ELG_ER0_DEPTH_PROFILE_IDS] },
      durationPolicyId: { type: 'string', enum: [...ELG_ER0_DURATION_POLICY_IDS] },
      brake: { type: 'number' },
      exit: { type: 'number' },
      maxUnderwaterSessions: { type: ['integer', 'null'], minimum: 0 },
      sliceIds: { type: 'array', items: { type: 'string', enum: [...SLICE_IDS] }, minItems: 3, maxItems: 3, uniqueItems: true },
      passiveLabelIds: { type: 'array', items: { type: 'string', enum: [...PASSIVE_LABEL_IDS] }, minItems: 9, maxItems: 9, uniqueItems: true },
      episodeIds: { type: 'array', items: { type: 'string', minLength: 1 } },
      status: { type: 'string', enum: ['COMPLETE', 'BLOCKED', 'FAILED'] },
      blockedReasons: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
    oneOf: CELLS.map((cell) => ({
      properties: {
        cellId: { const: cell.cellId },
        armId: { const: cell.armId },
        depthProfileId: { const: cell.depthProfileId },
        durationPolicyId: { const: cell.durationPolicyId },
        brake: { const: cell.brake },
        exit: { const: cell.exit },
        maxUnderwaterSessions: { const: cell.maxUnderwaterSessions },
        sliceIds: { items: { type: 'string', enum: [...cell.sliceIds] } },
        passiveLabelIds: { items: { type: 'string', enum: [...cell.passiveLabelIds] } },
      },
      required: [
        'cellId',
        'armId',
        'depthProfileId',
        'durationPolicyId',
        'brake',
        'exit',
        'maxUnderwaterSessions',
        'sliceIds',
        'passiveLabelIds',
      ],
    })),
  };
}

/** The cohort-view schema of RF2. */
function buildCohortViewSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.cohort-view.schema.v1',
    title: 'FAMS ELG cohort response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'cohortId',
      'sliceId',
      'armId',
      'entryDate',
      'horizonKind',
      'metrics',
      'holdings',
      'gridLevels',
      'attribution',
      'blockers',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      cohortId: { type: 'string', minLength: 1 },
      sliceId: { type: 'string', enum: [...SLICE_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      entryDate: dateSchema(),
      horizonKind: { type: 'string', enum: ['H61', 'H122', 'YEAR', 'H126', 'H252', 'H504'] },
      metrics: metricBlock(),
      holdings: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['symbol', 'quantity', 'marketValueCny'],
          properties: {
            symbol: { type: 'string', minLength: 1 },
            quantity: { type: 'integer', minimum: 0 },
            marketValueCny: { type: 'number' },
            coreQuantity: { type: 'integer', minimum: 0 },
            tacticalQuantity: { type: 'integer', minimum: 0 },
          },
        },
      },
      gridLevels: gridOccupancyBlock(),
      attribution: {
        type: 'object',
        additionalProperties: false,
        required: ['realizedGridPnlCny', 'unrealizedInventoryPnlCny', 'costsCny', 'dividendsCny', 'cashDragCny'],
        properties: {
          realizedGridPnlCny: { type: 'number' },
          unrealizedInventoryPnlCny: { type: 'number' },
          costsCny: { type: 'number' },
          dividendsCny: { type: 'number' },
          cashDragCny: { type: 'number' },
        },
      },
      blockers: { type: 'array', items: blockedReasonBlock() },
    },
  };
}

/** The episode-view schema of RF2. */
function buildEpisodeViewSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.episode-view.schema.v1',
    title: 'FAMS ELG drawdown episode response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'episodeId',
      'cellId',
      'armId',
      'peakSessionDate',
      'peakValue',
      'troughSessionDate',
      'troughValue',
      'depth',
      'canonicalSessions',
      'recoverySessionDate',
      'censored',
      'triggerIds',
      'orderChainIds',
      'cooldownBands',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      episodeId: { type: 'string', minLength: 1 },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      peakSessionDate: dateSchema(),
      peakValue: { type: 'number' },
      troughSessionDate: dateSchema(),
      troughValue: { type: 'number' },
      depth: { type: 'number' },
      canonicalSessions: { type: 'integer', minimum: 0 },
      recoverySessionDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      censored: { type: 'boolean' },
      triggerIds: { type: 'array', items: { type: 'string', minLength: 1 } },
      orderChainIds: { type: 'array', items: { type: 'string', minLength: 1 } },
      cooldownBands: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['startDecisionIndex', 'endDecisionIndex'],
          properties: {
            startDecisionIndex: { type: 'integer', minimum: 0 },
            endDecisionIndex: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
  };
}

/** The instrument-view schema of RF2. */
function buildInstrumentViewSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.instrument-view.schema.v1',
    title: 'FAMS ELG instrument response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'symbol',
      'armId',
      'cellId',
      'gridOccupancy',
      'position',
      'contribution',
      'lifecycleRefs',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      symbol: { type: 'string', minLength: 1 },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      cellId: { type: 'string', enum: [...CELL_IDS] },
      gridOccupancy: gridOccupancyBlock(),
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
        additionalProperties: false,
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
            state: {
              type: 'string',
              enum: ['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked'],
            },
          },
        },
      },
    },
  };
}

/** The order-chain-view schema of RF2. */
function buildOrderChainViewSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.rf2.order-chain-view.schema.v1',
    title: 'FAMS ELG order-chain response',
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelope('ELG-RF2', schemaVersion)),
      'chainId',
      'armId',
      'symbol',
      'sleeve',
      'kind',
      'gridLevel',
      'state',
      'orders',
      'attempts',
      'reservations',
      'fills',
      'cancels',
      'expiries',
      'blockers',
    ],
    properties: {
      ...envelope('ELG-RF2', schemaVersion),
      chainId: { type: 'string', pattern: '^[A-Za-z0-9._:-]+$' },
      armId: { type: 'string', enum: [...ELG_ER0_ARM_IDS] },
      symbol: { type: 'string', minLength: 1 },
      sleeve: { type: 'string', enum: ['core', 'tactical'] },
      kind: { type: 'string', enum: ['parent_buy', 'child_sell', 'conditional_rebuy'] },
      gridLevel: { type: 'integer', enum: [0, 1, 2] },
      state: {
        type: 'string',
        enum: ['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked'],
      },
      orders: { type: 'array', items: { type: 'object' } },
      attempts: { type: 'array', items: { type: 'object' } },
      reservations: { type: 'array', items: { type: 'object' } },
      fills: { type: 'array', items: { type: 'object' } },
      cancels: { type: 'array', items: { type: 'object' } },
      expiries: { type: 'array', items: { type: 'object' } },
      blockers: { type: 'array', items: { type: 'object' } },
    },
  };
}

/** The closed vocabulary of the allowed trading actions of a data unit. */
export const ELG_ER0_DATA_ALLOWED_ACTIONS = Object.freeze(['buy', 'hold', 'sell'] as const);

/** The closed vocabulary of the listing statuses. */
export const ELG_ER0_DATA_LISTING_STATUSES = Object.freeze([
  'NOT_YET_LISTED',
  'LISTED',
  'DELISTED',
  'UNKNOWN',
] as const);

/** The closed vocabulary of the trade-status values. */
export const ELG_ER0_DATA_SUSPENSION_STATUSES = Object.freeze([
  'TRADABLE',
  'SUSPENDED',
  'RESUMED',
  'UNKNOWN',
] as const);

/** The closed vocabulary of the price-limit statuses. */
export const ELG_ER0_DATA_PRICE_LIMIT_STATUSES = Object.freeze([
  'LIMIT_UP',
  'LIMIT_DOWN',
  'WITHIN_LIMITS',
  'UNKNOWN',
] as const);

/** A non-empty string field. */
function textSchema(description: string): Record<string, unknown> {
  return { type: 'string', minLength: 1, description };
}

/** A finite non-negative number field. */
function nonNegativeNumber(description: string): Record<string, unknown> {
  return { type: 'number', minimum: 0, description };
}

/** A finite positive number field. */
function positiveNumber(description: string): Record<string, unknown> {
  return { type: 'number', exclusiveMinimum: 0, description };
}

/** The sorted unique action list. */
function actionListSchema(): Record<string, unknown> {
  return {
    type: 'array',
    uniqueItems: true,
    description: 'the sorted unique allowed actions of the unit',
    items: { type: 'string', enum: [...ELG_ER0_DATA_ALLOWED_ACTIONS] },
  };
}

/**
 * The closed discriminated payload union of the data unit.
 *
 * One branch per data axis. The axis and the adjust type are cross-bound, and every
 * branch closes its payload fields.
 */
function dataUnitPayloadBranches(): Record<string, unknown>[] {
  const ohlcPayload = (): Record<string, unknown> => ({
    type: 'object',
    additionalProperties: false,
    required: ['date', 'open', 'high', 'low', 'close', 'volume'],
    properties: {
      date: dateSchema(),
      open: { type: 'number', description: 'the open price in CNY per share' },
      high: { type: 'number', description: 'the high price in CNY per share' },
      low: { type: 'number', description: 'the low price in CNY per share' },
      close: { type: 'number', description: 'the close price in CNY per share' },
      volume: { type: 'number', minimum: 0, description: 'the traded volume in shares' },
    },
  });
  const indexPayload = (): Record<string, unknown> => ({
    type: 'object',
    additionalProperties: false,
    required: ['date', 'open', 'high', 'low', 'close'],
    properties: {
      date: dateSchema(),
      open: { type: 'number', description: 'the open index level in index points' },
      high: { type: 'number', description: 'the high index level in index points' },
      low: { type: 'number', description: 'the low index level in index points' },
      close: { type: 'number', description: 'the close index level in index points' },
    },
  });
  const branch = (
    axis: string,
    adjustType: string,
    payload: Record<string, unknown>,
  ): Record<string, unknown> => ({
    properties: {
      axis: { const: axis },
      adjustType: { const: adjustType },
      // UNKNOWN carries null while OBSERVED/DERIVED carry the axis-specific object.
      // The value-kind branch below decides which member is legal.
      payload: { oneOf: [{ type: 'null' }, payload] },
    },
    required: ['axis', 'adjustType', 'payload'],
  });

  return [
    branch('pit_membership', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['isMember', 'universeId', 'constituentWeight'],
      properties: {
        isMember: { type: 'boolean', description: 'whether the symbol is a member of the universe' },
        universeId: textSchema('the identity of the point-in-time universe'),
        constituentWeight: { type: ['number', 'null'], minimum: 0, description: 'the constituent weight as a decimal rate' },
      },
    }),
    branch('industry_classification', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['groupId', 'groupName', 'classificationStandard'],
      properties: {
        groupId: textSchema('the identity of the industry group'),
        groupName: textSchema('the name of the industry group'),
        classificationStandard: textSchema('the dated classification standard of the group'),
      },
    }),
    branch('qfq_daily_bars', 'qfq', ohlcPayload()),
    branch('raw_daily_bars', 'raw', ohlcPayload()),
    branch('trading_calendar', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['date', 'isOpen', 'sessionIndex'],
      properties: {
        date: dateSchema(),
        isOpen: { type: 'boolean', description: 'whether the date is a canonical trading session' },
        sessionIndex: { type: ['integer', 'null'], minimum: 0, description: 'the canonical session index' },
      },
    }),
    branch('listing_status', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'listingDate', 'delistingDate'],
      properties: {
        status: { type: 'string', enum: [...ELG_ER0_DATA_LISTING_STATUSES] },
        listingDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        delistingDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    }),
    branch('st_risk_warning', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['isSt', 'label'],
      properties: {
        isSt: { type: ['boolean', 'null'], description: 'the special treatment warning flag' },
        label: { type: ['string', 'null'], description: 'the dated warning label' },
      },
    }),
    branch('suspension_resume', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'allowedActions'],
      properties: {
        status: { type: 'string', enum: [...ELG_ER0_DATA_SUSPENSION_STATUSES] },
        allowedActions: actionListSchema(),
      },
    }),
    branch('price_limit_status', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['upperLimit', 'lowerLimit', 'status', 'allowedActions'],
      properties: {
        upperLimit: { type: ['number', 'null'], exclusiveMinimum: 0, description: 'the upper limit price in CNY per share' },
        lowerLimit: { type: ['number', 'null'], exclusiveMinimum: 0, description: 'the lower limit price in CNY per share' },
        status: { type: 'string', enum: [...ELG_ER0_DATA_PRICE_LIMIT_STATUSES] },
        allowedActions: actionListSchema(),
      },
    }),
    branch('dated_order_lot_rule', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['board', 'buyLotSize', 'sellLotSize', 'oddLotSellAllowed', 'effectiveFrom', 'effectiveTo'],
      properties: {
        board: textSchema('the dated board classification the rule applies to'),
        buyLotSize: { type: 'integer', exclusiveMinimum: 0, description: 'the buy lot size in shares' },
        sellLotSize: { type: 'integer', exclusiveMinimum: 0, description: 'the sell lot size in shares' },
        oddLotSellAllowed: { type: 'boolean', description: 'whether an odd lot may be sold' },
        effectiveFrom: dateSchema(),
        effectiveTo: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    }),
    branch('dated_price_limit_rule', 'none', {
      type: 'object',
      additionalProperties: false,
      required: ['tickSize', 'upperRate', 'lowerRate', 'effectiveFrom', 'effectiveTo'],
      properties: {
        tickSize: positiveNumber('the minimum price increment in CNY per share'),
        upperRate: { type: ['number', 'null'], minimum: 0, description: 'the upper limit rate as a decimal rate' },
        lowerRate: { type: ['number', 'null'], minimum: 0, description: 'the lower limit rate as a decimal rate' },
        effectiveFrom: dateSchema(),
        effectiveTo: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    }),
    branch('dated_regulatory_fee_schedule', 'none', {
      type: 'object',
      additionalProperties: false,
      required: [
        'commissionRate',
        'minCommissionCny',
        'transferFeeRate',
        'stampDutySellRate',
        'effectiveFrom',
        'effectiveTo',
        'currency',
      ],
      properties: {
        commissionRate: nonNegativeNumber('the broker commission as a decimal rate'),
        minCommissionCny: nonNegativeNumber('the minimum commission in CNY per order'),
        transferFeeRate: nonNegativeNumber('the transfer fee as a decimal rate'),
        stampDutySellRate: nonNegativeNumber('the sell stamp duty as a decimal rate'),
        effectiveFrom: dateSchema(),
        effectiveTo: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        currency: { type: 'string', const: 'CNY' },
      },
    }),
    branch('company_actions', 'none', {
      type: 'object',
      additionalProperties: false,
      required: [
        'actionId',
        'actionType',
        'announcementDate',
        'recordDate',
        'exDate',
        'payDate',
        'cashPerShare',
        'shareRatio',
      ],
      properties: {
        actionId: textSchema('the stable identity of the corporate action'),
        actionType: textSchema('the corporate action type; the vocabulary is pinned by the D1 provider contract'),
        announcementDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        recordDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        exDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        payDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        cashPerShare: nonNegativeNumber('the cash dividend in CNY per share'),
        shareRatio: nonNegativeNumber('the share ratio as a decimal factor'),
      },
    }),
    branch('benchmark_b0', 'none', indexPayload()),
    branch('benchmark_b1', 'none', indexPayload()),
    branch('benchmark_p0_diagnostic', 'none', indexPayload()),
  ];
}

/**
 * The executable data-unit schema of D1 (R1 amendment §5).
 *
 * Every unit carries the common envelope plus a required `payload`. The `UNKNOWN` value
 * kind requires a null payload and a non-empty `unknownReason`; `OBSERVED` and `DERIVED`
 * require a non-null payload and a null `unknownReason`. The payload is the closed
 * discriminated union of the sixteen data axes.
 */
function buildDataUnitSchema(schemaVersion: string): Record<string, unknown> {
  return {
    $schema: ELG_ER0_JSON_SCHEMA_DIALECT,
    $id: 'fams.elg-risk-frontier.d1.data-unit.schema.v1',
    title: 'FAMS ELG data unit',
    description:
      'one machine-validating fact of one data axis; the payload is a closed discriminated union and the axis and the adjust type are cross-bound',
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'strategyId',
      'unitId',
      'axis',
      'symbol',
      'sessionDate',
      'adjustType',
      'observationTime',
      'effectiveTime',
      'valueKind',
      'grade',
      'evidenceProfile',
      'exposureStatus',
      'sourcePath',
      'sourceSha256',
      'parserVersion',
      'unknownReason',
      'payload',
    ],
    properties: {
      schemaVersion: { type: 'string', const: schemaVersion },
      strategyId: { type: 'string', const: 'equity_leader_grid_backtest_v1' },
      unitId: { type: 'string', minLength: 1 },
      axis: { type: 'string', enum: [...ELG_ER0_DATA_AXES] },
      symbol: { type: ['string', 'null'], minLength: 1 },
      sessionDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      adjustType: { type: 'string', enum: [...ELG_ER0_DATA_ADJUST_TYPES] },
      observationTime: { type: 'string', format: 'date-time' },
      effectiveTime: { type: 'string', format: 'date-time' },
      valueKind: { type: 'string', enum: [...ELG_ER0_DATA_VALUE_KINDS] },
      grade: { type: 'string', enum: [...ELG_ER0_DATA_GRADES] },
      evidenceProfile: { type: 'string', enum: [...ELG_ER0_DATA_EVIDENCE_PROFILES] },
      exposureStatus: { type: 'string', enum: [...ELG_ER0_DATA_EXPOSURE_STATUSES] },
      sourcePath: { type: 'string', minLength: 1 },
      sourceSha256: digestSchema(),
      parserVersion: { type: 'string', minLength: 1 },
      unknownReason: { type: ['string', 'null'], minLength: 1 },
      payload: {
        type: ['object', 'null'],
        description: 'the fact value; null exactly when the value kind is UNKNOWN',
      },
    },
    allOf: [
      {
        description: 'the value kind, the payload and the unknown reason are bound together',
        oneOf: [
          {
            properties: {
              valueKind: { const: 'UNKNOWN' },
              payload: { type: 'null' },
              unknownReason: { type: 'string', minLength: 1 },
            },
            required: ['valueKind', 'payload', 'unknownReason'],
          },
          {
            properties: {
              valueKind: { const: 'OBSERVED' },
              payload: { type: 'object' },
              unknownReason: { type: 'null' },
            },
            required: ['valueKind', 'payload', 'unknownReason'],
          },
          {
            properties: {
              valueKind: { const: 'DERIVED' },
              payload: { type: 'object' },
              unknownReason: { type: 'null' },
            },
            required: ['valueKind', 'payload', 'unknownReason'],
          },
        ],
      },
      {
        description: 'the axis and the adjust type are cross-bound and the payload is the closed union of the axes',
        oneOf: dataUnitPayloadBranches(),
      },
    ],
  };
}

/** Build the frozen schemas of the campaign. */
export function buildFrozenSchemas(schemaVersion: string): ElgEr0FrozenSchema[] {
  return [
    { schemaName: 'result-slice', fileName: 'result-slice.schema.json', schema: buildResultSliceSchema(schemaVersion) },
    { schemaName: 'passive-label', fileName: 'passive-label.schema.json', schema: buildPassiveLabelSchema(schemaVersion) },
    { schemaName: 'drawdown-episode', fileName: 'drawdown-episode.schema.json', schema: buildDrawdownEpisodeSchema(schemaVersion) },
    { schemaName: 'cohort-result', fileName: 'cohort-result.schema.json', schema: buildCohortResultSchema(schemaVersion) },
    { schemaName: 'instrument-occupancy', fileName: 'instrument-occupancy.schema.json', schema: buildInstrumentOccupancySchema(schemaVersion) },
    { schemaName: 'order-chain', fileName: 'order-chain.schema.json', schema: buildOrderChainSchema(schemaVersion) },
    { schemaName: 'trial-ledger-entry', fileName: 'trial-ledger-entry.schema.json', schema: buildTrialLedgerEntrySchema(schemaVersion) },
    { schemaName: 'risk-decision', fileName: 'risk-decision.schema.json', schema: buildRiskDecisionSchema(schemaVersion) },
    { schemaName: 'trigger-record', fileName: 'trigger-record.schema.json', schema: buildTriggerRecordSchema(schemaVersion) },
    { schemaName: 'marginal-frontier', fileName: 'marginal-frontier.schema.json', schema: buildMarginalFrontierSchema(schemaVersion) },
    { schemaName: 'survival-input', fileName: 'survival-input.schema.json', schema: buildSurvivalInputSchema(schemaVersion) },
    { schemaName: 'dashboard', fileName: 'dashboard.schema.json', schema: buildDashboardSchema(schemaVersion) },
    { schemaName: 'cell-detail', fileName: 'cell-detail.schema.json', schema: buildCellDetailSchema(schemaVersion) },
    { schemaName: 'cohort-view', fileName: 'cohort-view.schema.json', schema: buildCohortViewSchema(schemaVersion) },
    { schemaName: 'episode-view', fileName: 'episode-view.schema.json', schema: buildEpisodeViewSchema(schemaVersion) },
    { schemaName: 'instrument-view', fileName: 'instrument-view.schema.json', schema: buildInstrumentViewSchema(schemaVersion) },
    { schemaName: 'order-chain-view', fileName: 'order-chain-view.schema.json', schema: buildOrderChainViewSchema(schemaVersion) },
    { schemaName: 'data-unit', fileName: 'data-unit.schema.json', schema: buildDataUnitSchema(schemaVersion) },
  ];
}

/** The digest of one frozen schema. */
export function frozenSchemaDigest(frozen: ElgEr0FrozenSchema): string {
  return canonicalDigest(frozen.schema);
}

/**
 * The downstream artifact registry.
 *
 * The registry maps every artifact class the campaign names to the schema that governs it
 * and to the stage that produces it. It is the completeness index the ER0 tests use: a
 * named artifact class without a schema is a defect.
 */
export const ELG_ER0_ARTIFACT_REGISTRY: readonly {
  readonly artifactClass: string;
  readonly schemaName: string;
  readonly producedByStage: string;
  readonly contractReference: string;
}[] = Object.freeze([
  { artifactClass: 'result_slice', schemaName: 'result-slice', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (144 slices)' },
  { artifactClass: 'passive_label', schemaName: 'passive-label', producedByStage: 'ELG-RF1', contractReference: 'contract §8.2 and §10 (432 labels)' },
  { artifactClass: 'drawdown_episode', schemaName: 'drawdown-episode', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (episode ledger)' },
  { artifactClass: 'cohort_result', schemaName: 'cohort-result', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (61/122/year and 126/252/504 cohorts)' },
  { artifactClass: 'instrument_occupancy', schemaName: 'instrument-occupancy', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (grid occupancy)' },
  { artifactClass: 'order_chain', schemaName: 'order-chain', producedByStage: 'ELG-RF1', contractReference: 'contract §8.1 and §10 (order chain and reservations)' },
  { artifactClass: 'trial_ledger_entry', schemaName: 'trial-ledger-entry', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (cumulative trial ledger)' },
  { artifactClass: 'risk_decision', schemaName: 'risk-decision', producedByStage: 'ELG-RF1', contractReference: 'contract §8.3 (active risk state machine)' },
  { artifactClass: 'trigger_record', schemaName: 'trigger-record', producedByStage: 'ELG-RF1', contractReference: 'contract §10 (triggers, intents, fills and cooldowns)' },
  { artifactClass: 'marginal_frontier', schemaName: 'marginal-frontier', producedByStage: 'ELG-RF1', contractReference: 'contract §9 (marginal frontier)' },
  { artifactClass: 'survival_input', schemaName: 'survival-input', producedByStage: 'ELG-RF1', contractReference: 'contract §9 (Kaplan-Meier survival inputs)' },
  { artifactClass: 'dashboard_view', schemaName: 'dashboard', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (dashboard/risk-frontier)' },
  { artifactClass: 'cell_view', schemaName: 'cell-detail', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (cell/cohort)' },
  { artifactClass: 'cohort_view', schemaName: 'cohort-view', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (cell/cohort)' },
  { artifactClass: 'episode_view', schemaName: 'episode-view', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (episode)' },
  { artifactClass: 'instrument_view', schemaName: 'instrument-view', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (instrument/grid)' },
  { artifactClass: 'order_chain_view', schemaName: 'order-chain-view', producedByStage: 'ELG-RF2', contractReference: 'contract §11 (order-chain/reservation)' },
  { artifactClass: 'data_unit', schemaName: 'data-unit', producedByStage: 'ELG-D1', contractReference: 'contract §6 and R1 amendment §5 (data closure)' },
]);

/** The data-unit artifact class of D1, governed by the data-unit schema. */
export const ELG_ER0_DATA_UNIT_ARTIFACT_CLASS = 'data_unit';

/** The closed enum of the data axes, re-exported for the artifact registry. */
export const ELG_ER0_DATA_AXIS_ENUM = ELG_ER0_DATA_AXES;
export const ELG_ER0_DATA_VALUE_KIND_ENUM = ELG_ER0_DATA_VALUE_KINDS;
export const ELG_ER0_DATA_EXPOSURE_ENUM = ELG_ER0_DATA_EXPOSURE_STATUSES;
export const ELG_ER0_DATA_EVIDENCE_PROFILE_ENUM = ELG_ER0_DATA_EVIDENCE_PROFILES;
export const ELG_ER0_DATA_ADJUST_TYPE_ENUM = ELG_ER0_DATA_ADJUST_TYPES;
export const ELG_ER0_DATA_GRADE_ENUM = ELG_ER0_DATA_GRADES;

/** The frozen slice identities, exported for the semantic validator. */
export const ELG_ER0_FROZEN_SLICE_TUPLES = Object.freeze(
  SLICES.map((slice) => ({
    sliceId: slice.sliceId,
    cellId: slice.cellId,
    armId: slice.armId,
    depthProfileId: slice.depthProfileId,
    durationPolicyId: slice.durationPolicyId,
    costSliceId: slice.costSliceId,
    costRole: slice.costRole,
    passiveLabelIds: [...slice.passiveLabelIds],
  })),
);

/** The frozen passive-label identities, exported for the semantic validator. */
export const ELG_ER0_FROZEN_PASSIVE_LABEL_TUPLES = Object.freeze(
  LABELS.map((label) => ({
    passiveLabelId: label.passiveLabelId,
    sliceId: label.sliceId,
    cellId: label.cellId,
    armId: label.armId,
    costSliceId: label.costSliceId,
    maxDrawdownLimit: label.maxDrawdownLimit,
    maxUnderwaterSessionsLimit: label.maxUnderwaterSessionsLimit,
  })),
);

/** The frozen cell identities, exported for the semantic validator. */
export const ELG_ER0_FROZEN_CELL_TUPLES = Object.freeze(
  CELLS.map((cell) => ({
    cellId: cell.cellId,
    armId: cell.armId,
    depthProfileId: cell.depthProfileId,
    durationPolicyId: cell.durationPolicyId,
    sliceIds: [...cell.sliceIds],
    passiveLabelIds: [...cell.passiveLabelIds],
  })),
);
