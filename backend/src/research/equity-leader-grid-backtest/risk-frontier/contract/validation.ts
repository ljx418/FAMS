/**
 * ELG-ER0 — the mandatory bound semantic validator.
 *
 * The R1 amendment §4 allows a schema branch OR a mandatory bound semantic validator to
 * enforce the cross-field relations of the frozen matrix. ER0 uses BOTH:
 *
 *   - the schemas carry the generated exact-tuple branches;
 *   - this validator carries the relations that JSON Schema cannot express: the set
 *     relations, the membership relations, the ordering relations and the numeric
 *     relational constraints of the data units.
 *
 * The validator is ALWAYS INVOKED. A controller of a later Stage may not bypass it: the
 * read model of RF2 and the reader of the UX must call it on every artifact they serve.
 */

import {
  ELG_ER0_FROZEN_CELL_TUPLES,
  ELG_ER0_FROZEN_PASSIVE_LABEL_TUPLES,
  ELG_ER0_FROZEN_SLICE_TUPLES,
} from './schemas.js';
import { ELG_ER0_PRIMARY_COST_SLICE_ID } from './matrix.js';

/** The result of a bound semantic validation. */
export interface ElgEr0SemanticResult {
  readonly ok: boolean;
  readonly failures: readonly string[];
}

/** A frozen slice tuple, indexed by its identity. */
const SLICE_BY_ID = new Map(
  ELG_ER0_FROZEN_SLICE_TUPLES.map((slice) => [slice.sliceId, slice]),
);

/** A frozen passive-label tuple, indexed by its identity. */
const LABEL_BY_ID = new Map(
  ELG_ER0_FROZEN_PASSIVE_LABEL_TUPLES.map((label) => [label.passiveLabelId, label]),
);

/** A frozen cell tuple, indexed by its identity. */
const CELL_BY_ID = new Map(ELG_ER0_FROZEN_CELL_TUPLES.map((cell) => [cell.cellId, cell]));

/** Read a string field. */
function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Read a number field. */
function num(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

/**
 * Validate a result slice against its COMPLETE frozen tuple.
 *
 * The slice identity, the cell, the arm, the depth profile, the duration policy, the cost
 * slice and the cost role must agree, and the passive labels must be exactly the nine
 * labels of its own cell — and only on the primary cost slice.
 */
export function validateResultSliceTuple(instance: unknown): ElgEr0SemanticResult {
  const failures: string[] = [];
  if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) {
    return { ok: false, failures: ['the result slice is not an object'] };
  }
  const record = instance as Record<string, unknown>;
  const sliceId = str(record['sliceId']);
  if (sliceId === null) {
    return { ok: false, failures: ['the result slice carries no slice identity'] };
  }
  const frozen = SLICE_BY_ID.get(sliceId);
  if (frozen === undefined) {
    return { ok: false, failures: [`the slice identity ${sliceId} is not a frozen slice`] };
  }
  const pairs: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ['cellId', record['cellId'], frozen.cellId],
    ['armId', record['armId'], frozen.armId],
    ['depthProfileId', record['depthProfileId'], frozen.depthProfileId],
    ['durationPolicyId', record['durationPolicyId'], frozen.durationPolicyId],
    ['costSliceId', record['costSliceId'], frozen.costSliceId],
    ['costRole', record['costRole'], frozen.costRole],
  ];
  for (const [field, observed, expected] of pairs) {
    if (observed !== expected) {
      failures.push(`the slice ${sliceId} carries ${field} ${String(observed)} instead of ${String(expected)}`);
    }
  }
  const passiveLabelIds = Array.isArray(record['passiveLabelIds']) ? (record['passiveLabelIds'] as unknown[]) : [];
  const expectedLabels = [...frozen.passiveLabelIds].sort();
  const observedLabels = passiveLabelIds.map((entry) => str(entry) ?? '').sort();
  if (frozen.costSliceId !== ELG_ER0_PRIMARY_COST_SLICE_ID) {
    if (passiveLabelIds.length > 0) {
      failures.push(`the stress slice ${sliceId} carries ${passiveLabelIds.length} passive labels`);
    }
  } else if (JSON.stringify(observedLabels) !== JSON.stringify(expectedLabels)) {
    failures.push(`the primary slice ${sliceId} does not carry exactly the nine labels of its cell`);
  }
  return { ok: failures.length === 0, failures };
}

/** Validate a passive label against its COMPLETE frozen tuple. */
export function validatePassiveLabelTuple(instance: unknown): ElgEr0SemanticResult {
  const failures: string[] = [];
  if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) {
    return { ok: false, failures: ['the passive label is not an object'] };
  }
  const record = instance as Record<string, unknown>;
  const labelId = str(record['passiveLabelId']);
  if (labelId === null) {
    return { ok: false, failures: ['the passive label carries no label identity'] };
  }
  const frozen = LABEL_BY_ID.get(labelId);
  if (frozen === undefined) {
    return { ok: false, failures: [`the label identity ${labelId} is not a frozen label`] };
  }
  const pairs: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ['sliceId', record['sliceId'], frozen.sliceId],
    ['cellId', record['cellId'], frozen.cellId],
    ['armId', record['armId'], frozen.armId],
    ['costSliceId', record['costSliceId'], frozen.costSliceId],
    ['maxDrawdownLimit', record['maxDrawdownLimit'], frozen.maxDrawdownLimit],
    ['maxUnderwaterSessionsLimit', record['maxUnderwaterSessionsLimit'], frozen.maxUnderwaterSessionsLimit],
  ];
  for (const [field, observed, expected] of pairs) {
    if (observed !== expected) {
      failures.push(`the label ${labelId} carries ${field} ${String(observed)} instead of ${String(expected)}`);
    }
  }
  if (frozen.costSliceId !== ELG_ER0_PRIMARY_COST_SLICE_ID) {
    failures.push(`the label ${labelId} does not belong to the primary cost slice`);
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Validate the dashboard cell set.
 *
 * The set must be EXACTLY the 48 frozen cells, each exactly once, with no cross-cell
 * mixing of the arm, the depth profile and the duration policy.
 */
export function validateDashboardCellSet(cells: unknown): ElgEr0SemanticResult {
  const failures: string[] = [];
  if (!Array.isArray(cells)) {
    return { ok: false, failures: ['the dashboard cells are not an array'] };
  }
  const seen = new Map<string, number>();
  cells.forEach((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      failures.push(`the dashboard cell ${index} is not an object`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const cellId = str(record['cellId']);
    if (cellId === null) {
      failures.push(`the dashboard cell ${index} carries no cell identity`);
      return;
    }
    const frozen = CELL_BY_ID.get(cellId);
    if (frozen === undefined) {
      failures.push(`the dashboard cell ${index} names the unknown cell ${cellId}`);
      return;
    }
    seen.set(cellId, (seen.get(cellId) ?? 0) + 1);
    if (record['armId'] !== frozen.armId) {
      failures.push(`the dashboard cell ${cellId} carries the arm ${String(record['armId'])}`);
    }
    if (record['depthProfileId'] !== frozen.depthProfileId) {
      failures.push(`the dashboard cell ${cellId} carries the depth profile ${String(record['depthProfileId'])}`);
    }
    if (record['durationPolicyId'] !== frozen.durationPolicyId) {
      failures.push(`the dashboard cell ${cellId} carries the duration policy ${String(record['durationPolicyId'])}`);
    }
  });
  for (const cellId of CELL_BY_ID.keys()) {
    const count = seen.get(cellId) ?? 0;
    if (count !== 1) {
      failures.push(`the dashboard carries the cell ${cellId} ${count} times instead of once`);
    }
  }
  if (cells.length !== CELL_BY_ID.size) {
    failures.push(`the dashboard carries ${cells.length} cells instead of ${CELL_BY_ID.size}`);
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Validate a cell detail.
 *
 * The cell detail must carry EXACTLY the three cost slices and the nine passive labels of
 * its own cell.
 */
export function validateCellDetailSets(instance: unknown): ElgEr0SemanticResult {
  const failures: string[] = [];
  if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) {
    return { ok: false, failures: ['the cell detail is not an object'] };
  }
  const record = instance as Record<string, unknown>;
  const cellId = str(record['cellId']);
  if (cellId === null) {
    return { ok: false, failures: ['the cell detail carries no cell identity'] };
  }
  const frozen = CELL_BY_ID.get(cellId);
  if (frozen === undefined) {
    return { ok: false, failures: [`the cell detail names the unknown cell ${cellId}`] };
  }
  const sliceIds = Array.isArray(record['sliceIds']) ? (record['sliceIds'] as unknown[]) : [];
  const labelIds = Array.isArray(record['passiveLabelIds']) ? (record['passiveLabelIds'] as unknown[]) : [];
  const observedSlices = sliceIds.map((entry) => str(entry) ?? '').sort();
  const observedLabels = labelIds.map((entry) => str(entry) ?? '').sort();
  if (JSON.stringify(observedSlices) !== JSON.stringify([...frozen.sliceIds].sort())) {
    failures.push(`the cell detail ${cellId} does not carry exactly its three cost slices`);
  }
  if (JSON.stringify(observedLabels) !== JSON.stringify([...frozen.passiveLabelIds].sort())) {
    failures.push(`the cell detail ${cellId} does not carry exactly its nine passive labels`);
  }
  return { ok: failures.length === 0, failures };
}

/** Is the value a finite number? */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validate the relational rules of a data unit that JSON Schema cannot express.
 *
 * The rules are the ones of the R1 amendment §5:
 *
 *   - the OHLC ordering `low <= open <= high` and `low <= close <= high`, with finite
 *     prices and a non-negative volume;
 *   - `lowerLimit <= upperLimit` when both price limits exist;
 *   - a resolved corporate action carries at least one POSITIVE economic delta;
 *   - the allowed actions are SORTED and unique;
 *   - the `UNKNOWN` value kind carries a null payload and a non-empty unknown reason, and
 *     `OBSERVED` / `DERIVED` carry a non-null payload and a null unknown reason;
 *   - a `SEALED_RECENT_HOLDOUT` unit is NOT exposed; the ambiguity is `EXPOSED`.
 */
export function validateDataUnitRelations(instance: unknown): ElgEr0SemanticResult {
  const failures: string[] = [];
  if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) {
    return { ok: false, failures: ['the data unit is not an object'] };
  }
  const record = instance as Record<string, unknown>;
  const valueKind = str(record['valueKind']);
  const payload = record['payload'];
  const unknownReason = record['unknownReason'];
  if (valueKind === 'UNKNOWN') {
    if (payload !== null) failures.push('an UNKNOWN unit carries a payload');
    if (typeof unknownReason !== 'string' || unknownReason.length === 0) {
      failures.push('an UNKNOWN unit carries no unknown reason');
    }
  } else {
    if (payload === null || typeof payload !== 'object') {
      failures.push(`a ${String(valueKind)} unit carries no payload`);
    }
    if (unknownReason !== null) {
      failures.push(`a ${String(valueKind)} unit carries an unknown reason`);
    }
  }
  if (record['evidenceProfile'] === 'SEALED_RECENT_HOLDOUT' && record['exposureStatus'] !== 'NOT_EXPOSED') {
    failures.push('a hold-out unit is not NOT_EXPOSED');
  }

  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: failures.length === 0, failures };
  }
  const body = payload as Record<string, unknown>;
  const axis = str(record['axis']);

  if (axis === 'qfq_daily_bars' || axis === 'raw_daily_bars') {
    const open = num(body['open']);
    const high = num(body['high']);
    const low = num(body['low']);
    const close = num(body['close']);
    const volume = num(body['volume']);
    for (const [name, value] of [
      ['open', open],
      ['high', high],
      ['low', low],
      ['close', close],
      ['volume', volume],
    ] as const) {
      if (!isFiniteNumber(value)) failures.push(`the ${name} of the bar is not a finite number`);
    }
    if (isFiniteNumber(low) && isFiniteNumber(open) && isFiniteNumber(high)) {
      if (low > open || open > high) failures.push('the bar does not satisfy low <= open <= high');
    }
    if (isFiniteNumber(low) && isFiniteNumber(close) && isFiniteNumber(high)) {
      if (low > close || close > high) failures.push('the bar does not satisfy low <= close <= high');
    }
    if (isFiniteNumber(volume) && volume < 0) failures.push('the volume of the bar is negative');
  }

  if (axis === 'benchmark_b0' || axis === 'benchmark_b1' || axis === 'benchmark_p0_diagnostic') {
    const open = num(body['open']);
    const high = num(body['high']);
    const low = num(body['low']);
    const close = num(body['close']);
    for (const [name, value] of [
      ['open', open],
      ['high', high],
      ['low', low],
      ['close', close],
    ] as const) {
      if (!isFiniteNumber(value) || value <= 0) {
        failures.push(`the ${name} of the benchmark is not a positive finite value`);
      }
    }
    if (isFiniteNumber(low) && isFiniteNumber(open) && isFiniteNumber(high)) {
      if (low > open || open > high) failures.push('the benchmark does not satisfy low <= open <= high');
    }
    if (isFiniteNumber(low) && isFiniteNumber(close) && isFiniteNumber(high)) {
      if (low > close || close > high) failures.push('the benchmark does not satisfy low <= close <= high');
    }
  }

  if (axis === 'price_limit_status') {
    const upper = body['upperLimit'];
    const lower = body['lowerLimit'];
    if (isFiniteNumber(upper) && isFiniteNumber(lower) && lower > upper) {
      failures.push('the lower price limit is above the upper price limit');
    }
  }

  if (axis === 'company_actions' && valueKind !== 'UNKNOWN') {
    const cashPerShare = num(body['cashPerShare']);
    const shareRatio = num(body['shareRatio']);
    const positive =
      (isFiniteNumber(cashPerShare) && cashPerShare > 0) ||
      (isFiniteNumber(shareRatio) && shareRatio > 0);
    if (!positive) failures.push('the resolved corporate action carries no positive economic delta');
  }

  if (axis === 'suspension_resume' || axis === 'price_limit_status') {
    const actions = body['allowedActions'];
    if (!Array.isArray(actions)) {
      failures.push('the allowed actions are not an array');
    } else {
      const values = actions.map((entry) => str(entry) ?? '');
      const sorted = [...values].sort();
      if (JSON.stringify(values) !== JSON.stringify(sorted)) {
        failures.push('the allowed actions are not sorted');
      }
      if (new Set(values).size !== values.length) {
        failures.push('the allowed actions are not unique');
      }
    }
  }

  return { ok: failures.length === 0, failures };
}

/**
 * Validate one artifact against the bound semantic rules of its family.
 *
 * The family is the schema name. An unknown family is a failure: a later Stage may not
 * serve an artifact whose relations were never validated.
 */
export function validateFrozenTupleRelations(
  schemaName: string,
  instance: unknown,
): ElgEr0SemanticResult {
  switch (schemaName) {
    case 'result-slice':
      return validateResultSliceTuple(instance);
    case 'passive-label':
      return validatePassiveLabelTuple(instance);
    case 'dashboard':
      return validateDashboardCellSet(
        instance !== null && typeof instance === 'object' && !Array.isArray(instance)
          ? (instance as Record<string, unknown>)['cells']
          : null,
      );
    case 'cell-detail':
      return validateCellDetailSets(instance);
    case 'data-unit':
      return validateDataUnitRelations(instance);
    default:
      return { ok: false, failures: [`the artifact family ${schemaName} has no bound semantic validator`] };
  }
}
