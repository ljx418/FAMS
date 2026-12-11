/**
 * ELG-ER0 — the frozen risk-frontier matrix.
 *
 * The matrix is the DENOMINATOR of the whole campaign and it is EXACT:
 *
 *   - 4 arms x 3 depth profiles x 4 duration policies = 48 policy cells;
 *   - every cell carries exactly 3 cost slices, so 144 aggregate result slices;
 *   - the passive cube applies to the 5bps slice only: 3 MDD limits x 3 duration
 *     limits = 9 labels per cell, so 432 aggregate passive labels.
 *
 * Every complete cohort mirrors the same 144-slice and 432-label sets. A failed, blocked
 * or missing cell stays in the denominator: it is named, never deleted.
 */

import { canonicalDigest, sortedDigest } from './canonical.js';
import { ELG_ER0_ARM_IDS } from './arms.js';

/** The three depth profiles of the campaign. */
export const ELG_ER0_DEPTH_PROFILE_IDS = Object.freeze(['BASE', 'MODERATE', 'RELAXED'] as const);

/** One depth profile: the portfolio brake and the portfolio exit. */
export interface ElgEr0DepthProfile {
  readonly depthProfileId: string;
  /** the account drawdown at which the local scale becomes active */
  readonly brake: number;
  /** the account drawdown at which a portfolio depth exit is created */
  readonly exit: number;
  readonly source: string;
}

/** The three depth profiles, in canonical order. */
export const ELG_ER0_DEPTH_PROFILES: readonly ElgEr0DepthProfile[] = Object.freeze([
  {
    depthProfileId: 'BASE',
    brake: 0.1,
    exit: 0.16,
    source: 'contract §8.2 BASE .10/.16 brake/exit',
  },
  {
    depthProfileId: 'MODERATE',
    brake: 0.15,
    exit: 0.2,
    source: 'contract §8.2 MODERATE .15/.20 brake/exit',
  },
  {
    depthProfileId: 'RELAXED',
    brake: 0.2,
    exit: 0.3,
    source: 'contract §8.2 RELAXED .20/.30 brake/exit',
  },
]);

/** The four duration policies, in canonical order. */
export const ELG_ER0_DURATION_POLICY_IDS = Object.freeze(['OFF', '30', '60', '90'] as const);

/** One duration policy. */
export interface ElgEr0DurationPolicy {
  readonly durationPolicyId: string;
  /** the maximum underwater session count that triggers a duration exit; null for OFF */
  readonly maxUnderwaterSessions: number | null;
  readonly triggerRule: string;
}

/** The four duration policies. */
export const ELG_ER0_DURATION_POLICIES: readonly ElgEr0DurationPolicy[] = Object.freeze([
  {
    durationPolicyId: 'OFF',
    maxUnderwaterSessions: null,
    triggerRule: 'OFF never triggers a duration exit',
  },
  {
    durationPolicyId: '30',
    maxUnderwaterSessions: 30,
    triggerRule: 'the duration counter N triggers a duration exit when it is not already in cooldown',
  },
  {
    durationPolicyId: '60',
    maxUnderwaterSessions: 60,
    triggerRule: 'the duration counter N triggers a duration exit when it is not already in cooldown',
  },
  {
    durationPolicyId: '90',
    maxUnderwaterSessions: 90,
    triggerRule: 'the duration counter N triggers a duration exit when it is not already in cooldown',
  },
]);

/** The three cost slices, in canonical order. */
export const ELG_ER0_COST_SLICE_IDS = Object.freeze(['5bp', '20bp', '50bp'] as const);

/** One cost slice. */
export interface ElgEr0CostSlice {
  readonly costSliceId: string;
  /** the additional one-way impact in basis points */
  readonly oneWayImpactBp: number;
  readonly role: 'primary' | 'stress';
}

/** The three cost slices. */
export const ELG_ER0_COST_SLICES: readonly ElgEr0CostSlice[] = Object.freeze([
  { costSliceId: '5bp', oneWayImpactBp: 5, role: 'primary' },
  { costSliceId: '20bp', oneWayImpactBp: 20, role: 'stress' },
  { costSliceId: '50bp', oneWayImpactBp: 50, role: 'stress' },
]);

/** The primary cost slice. Only the primary slice carries the passive cube. */
export const ELG_ER0_PRIMARY_COST_SLICE_ID = '5bp' as const;

/** The three passive maximum-drawdown limits. */
export const ELG_ER0_PASSIVE_MDD_LIMITS = Object.freeze([0.1, 0.2, 0.3] as const);

/** The three passive maximum-underwater-duration limits, in canonical sessions. */
export const ELG_ER0_PASSIVE_DURATION_LIMITS = Object.freeze([30, 60, 90] as const);

/** The counts the matrix must have. */
export const ELG_ER0_MATRIX_COUNTS = Object.freeze({
  armCount: 4,
  depthProfileCount: 3,
  durationPolicyCount: 4,
  cellCount: 48,
  costSliceCount: 3,
  aggregateSliceCount: 144,
  passiveLabelCountPerCell: 9,
  aggregatePassiveLabelCount: 432,
  perCohortSliceCount: 144,
  perCohortPassiveLabelCount: 432,
} as const);

/** One policy cell: the identity of a trial. */
export interface ElgEr0Cell {
  readonly cellId: string;
  readonly armId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly brake: number;
  readonly exit: number;
  readonly maxUnderwaterSessions: number | null;
  readonly sliceIds: readonly string[];
  readonly passiveLabelIds: readonly string[];
}

/** One aggregate result slice: a cell at one cost level. */
export interface ElgEr0ResultSlice {
  readonly sliceId: string;
  readonly cellId: string;
  readonly armId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: string;
  readonly oneWayImpactBp: number;
  readonly costRole: 'primary' | 'stress';
  /** the passive labels that apply to this slice; the stress slices carry none */
  readonly passiveLabelIds: readonly string[];
}

/** One passive qualification label. */
export interface ElgEr0PassiveLabel {
  readonly passiveLabelId: string;
  /** the primary slice the label belongs to; the passive cube applies to the 5bps slice only */
  readonly sliceId: string;
  readonly cellId: string;
  readonly armId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: string;
  readonly maxDrawdownLimit: number;
  readonly maxUnderwaterSessionsLimit: number;
  readonly combinedStatusRule: string;
}

/** The cell id of a policy cell. */
export function cellIdOf(armId: string, depthProfileId: string, durationPolicyId: string): string {
  return `${armId}|${depthProfileId}|${durationPolicyId}`;
}

/** The slice id of a result slice. */
export function sliceIdOf(cellId: string, costSliceId: string): string {
  return `${cellId}|${costSliceId}`;
}

/** The passive label id of a passive label. */
export function passiveLabelIdOf(
  cellId: string,
  maxDrawdownLimit: number,
  maxUnderwaterSessionsLimit: number,
): string {
  return `${cellId}|mdd${maxDrawdownLimit}|dur${maxUnderwaterSessionsLimit}`;
}

/** Build the exact 48 policy cells. */
export function buildCells(): ElgEr0Cell[] {
  const cells: ElgEr0Cell[] = [];
  for (const armId of ELG_ER0_ARM_IDS) {
    for (const depth of ELG_ER0_DEPTH_PROFILES) {
      for (const duration of ELG_ER0_DURATION_POLICIES) {
        const cellId = cellIdOf(armId, depth.depthProfileId, duration.durationPolicyId);
        const sliceIds = ELG_ER0_COST_SLICE_IDS.map((costSliceId) => sliceIdOf(cellId, costSliceId));
        const passiveLabelIds = ELG_ER0_PASSIVE_MDD_LIMITS.flatMap((mdd) =>
          ELG_ER0_PASSIVE_DURATION_LIMITS.map((durationLimit) =>
            passiveLabelIdOf(cellId, mdd, durationLimit),
          ),
        );
        cells.push({
          cellId,
          armId,
          depthProfileId: depth.depthProfileId,
          durationPolicyId: duration.durationPolicyId,
          brake: depth.brake,
          exit: depth.exit,
          maxUnderwaterSessions: duration.maxUnderwaterSessions,
          sliceIds,
          passiveLabelIds,
        });
      }
    }
  }
  return cells;
}

/** Build the exact 144 aggregate result slices. */
export function buildResultSlices(cells: readonly ElgEr0Cell[]): ElgEr0ResultSlice[] {
  const slices: ElgEr0ResultSlice[] = [];
  for (const cell of cells) {
    for (const cost of ELG_ER0_COST_SLICES) {
      const isPrimary = cost.costSliceId === ELG_ER0_PRIMARY_COST_SLICE_ID;
      slices.push({
        sliceId: sliceIdOf(cell.cellId, cost.costSliceId),
        cellId: cell.cellId,
        armId: cell.armId,
        depthProfileId: cell.depthProfileId,
        durationPolicyId: cell.durationPolicyId,
        costSliceId: cost.costSliceId,
        oneWayImpactBp: cost.oneWayImpactBp,
        costRole: cost.role,
        passiveLabelIds: isPrimary ? cell.passiveLabelIds : [],
      });
    }
  }
  return slices;
}

/** Build the exact 432 aggregate passive labels. */
export function buildPassiveLabels(cells: readonly ElgEr0Cell[]): ElgEr0PassiveLabel[] {
  const labels: ElgEr0PassiveLabel[] = [];
  for (const cell of cells) {
    for (const mdd of ELG_ER0_PASSIVE_MDD_LIMITS) {
      for (const durationLimit of ELG_ER0_PASSIVE_DURATION_LIMITS) {
        labels.push({
          passiveLabelId: passiveLabelIdOf(cell.cellId, mdd, durationLimit),
          sliceId: sliceIdOf(cell.cellId, ELG_ER0_PRIMARY_COST_SLICE_ID),
          cellId: cell.cellId,
          armId: cell.armId,
          depthProfileId: cell.depthProfileId,
          durationPolicyId: cell.durationPolicyId,
          costSliceId: ELG_ER0_PRIMARY_COST_SLICE_ID,
          maxDrawdownLimit: mdd,
          maxUnderwaterSessionsLimit: durationLimit,
          combinedStatusRule:
            'the combined status fails if MDD or duration fails, passes only if both pass, and is otherwise indeterminate; threshold equality passes passive qualification',
        });
      }
    }
  }
  return labels;
}

/** The whole frozen matrix manifest. */
export interface ElgEr0MatrixManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly depthProfiles: readonly ElgEr0DepthProfile[];
  readonly durationPolicies: readonly ElgEr0DurationPolicy[];
  readonly costSlices: readonly ElgEr0CostSlice[];
  readonly primaryCostSliceId: string;
  readonly passiveMddLimits: readonly number[];
  readonly passiveDurationLimits: readonly number[];
  readonly cells: readonly ElgEr0Cell[];
  readonly resultSlices: readonly ElgEr0ResultSlice[];
  readonly passiveLabels: readonly ElgEr0PassiveLabel[];
  readonly counts: Readonly<Record<string, number>>;
  readonly cellIdSetSha256: string;
  readonly sliceIdSetSha256: string;
  readonly passiveLabelIdSetSha256: string;
  readonly denominatorRule: string;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the whole frozen matrix manifest. */
export function buildMatrixManifest(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0MatrixManifest {
  const cells = buildCells();
  const resultSlices = buildResultSlices(cells);
  const passiveLabels = buildPassiveLabels(cells);
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    depthProfiles: ELG_ER0_DEPTH_PROFILES,
    durationPolicies: ELG_ER0_DURATION_POLICIES,
    costSlices: ELG_ER0_COST_SLICES,
    primaryCostSliceId: ELG_ER0_PRIMARY_COST_SLICE_ID,
    passiveMddLimits: ELG_ER0_PASSIVE_MDD_LIMITS,
    passiveDurationLimits: ELG_ER0_PASSIVE_DURATION_LIMITS,
    cells,
    resultSlices,
    passiveLabels,
    counts: {
      arms: ELG_ER0_MATRIX_COUNTS.armCount,
      depthProfiles: ELG_ER0_MATRIX_COUNTS.depthProfileCount,
      durationPolicies: ELG_ER0_MATRIX_COUNTS.durationPolicyCount,
      cells: cells.length,
      costSlices: ELG_ER0_MATRIX_COUNTS.costSliceCount,
      aggregateSlices: resultSlices.length,
      passiveLabelsPerCell: ELG_ER0_MATRIX_COUNTS.passiveLabelCountPerCell,
      aggregatePassiveLabels: passiveLabels.length,
      perCohortSlices: ELG_ER0_MATRIX_COUNTS.perCohortSliceCount,
      perCohortPassiveLabels: ELG_ER0_MATRIX_COUNTS.perCohortPassiveLabelCount,
    },
    cellIdSetSha256: sortedDigest(cells.map((cell) => cell.cellId)),
    sliceIdSetSha256: sortedDigest(resultSlices.map((slice) => slice.sliceId)),
    passiveLabelIdSetSha256: sortedDigest(passiveLabels.map((label) => label.passiveLabelId)),
    denominatorRule:
      'a failed, blocked or missing cell and cohort remains visible and remains in the denominator; it is never deleted, and a new cell may never be added',
    permissions: input.permissions,
    declaration:
      'ER0 freezes the exact 48-cell, 144-slice and 432-label denominator. It computes no economic result.',
  };
}

/** The digest of the matrix manifest. */
export function matrixManifestDigest(manifest: ElgEr0MatrixManifest): string {
  return canonicalDigest(manifest);
}
