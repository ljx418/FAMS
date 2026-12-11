/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the capacity gate of the capture.
 *
 * The capacity gate runs AFTER the raw capture and BEFORE the two canonical roots are
 * written. It proves that the whole job fits into the disk budget of the frozen
 * contract with the REAL bytes of THIS capture.
 *
 * The module holds the arithmetic of the gate and the vocabulary of the proof. The two
 * counting sinks that produce the canonical bytes live in the producer and in the
 * verifier, because the two sides must count independently.
 */

import { Phase31CError, PHASE31C_DISK_BUDGET_BYTES } from './contracts.js';

/** The denominator of the canonical units: 1104 * N + A. */
export const PHASE31C_UNITS_PER_SESSION = 1104;

/**
 * The number of the canonical units of one capture.
 *
 * N is the number of the open sessions of the calendar M0 and A is the number of the
 * company actions. The stock axes contribute 11 * 100 * N, the calendar contributes N and
 * the three benchmarks contribute 3N, so the denominator is 1104 * N + A.
 */
export function phase31cDenominator(sessions: number, actions: number): number {
  if (!Number.isSafeInteger(sessions) || sessions < 0) {
    throw new Phase31CError('capacity', 'the number of sessions is not a natural number');
  }
  if (!Number.isSafeInteger(actions) || actions < 0) {
    throw new Phase31CError('capacity', 'the number of actions is not a natural number');
  }
  return PHASE31C_UNITS_PER_SESSION * sessions + actions;
}

/**
 * The bytes that one part of the job occupies.
 *
 * The two canonical roots and the publication copy are NOT part of this report: they are
 * DERIVED from the counting of the stream, so a caller can never under-report them.
 */
export interface Phase31cOccupancy {
  /** the raw request and response bytes of the capture */
  readonly rawBytes: number;
  /** the static copy of the frozen software */
  readonly softwareBytes: number;
  /** the source snapshot of the candidate */
  readonly sourceBytes: number;
  /** the logs of the job */
  readonly logBytes: number;
  /** the retained failures, the partial responses and the refusals */
  readonly failureBytes: number;
  /** the seal and the SHA256SUMS of the candidate */
  readonly sealBytes: number;
  /** the bounded remaining log allowance of the job */
  readonly remainingLogBytes: number;
}

/** The names of the parts of the proof, in a fixed order. */
export const PHASE31C_OCCUPANCY_FIELDS: readonly string[] = Object.freeze([
  'rawBytes',
  'softwareBytes',
  'sourceBytes',
  'logBytes',
  'failureBytes',
  'sealBytes',
  'remainingLogBytes',
]);

/** The outcome of the capacity gate. */
export interface Phase31cCapacityVerdict {
  readonly ok: boolean;
  readonly components: Readonly<Record<string, number>>;
  readonly totalBytes: number;
  readonly limitBytes: number;
  readonly remainingBytes: number;
  readonly reason: string;
}

/**
 * The peak proof of the job.
 *
 * The proof adds the REAL bytes of every part of the job and compares the total with
 * the budget of the frozen contract. A negative or a non integral part is a refusal:
 * the proof never rounds a missing number into a zero.
 */
export function phase31cCapacityVerdict(
  occupancy: Phase31cOccupancy,
  limitBytes: number = PHASE31C_DISK_BUDGET_BYTES,
  derived: Readonly<Record<string, number>> = {},
): Phase31cCapacityVerdict {
  const components: Record<string, number> = {};
  for (const field of PHASE31C_OCCUPANCY_FIELDS) {
    const value = (occupancy as unknown as Record<string, number>)[field];
    if (!Number.isSafeInteger(value) || value < 0) {
      return {
        ok: false,
        components,
        totalBytes: 0,
        limitBytes,
        remainingBytes: 0,
        reason: `the occupancy of ${field} is not a natural number`,
      };
    }
    components[field] = value;
  }
  for (const [field, value] of Object.entries(derived)) {
    components[field] = value;
  }
  const totalBytes = Object.values(components).reduce((sum, value) => sum + value, 0);
  return {
    ok: totalBytes <= limitBytes,
    components,
    totalBytes,
    limitBytes,
    remainingBytes: limitBytes - totalBytes,
    reason:
      totalBytes <= limitBytes
        ? 'the peak of the job fits into the budget of the contract'
        : 'the peak of the job exceeds the budget of the contract',
  };
}

/**
 * The verdict of the capacity gate.
 *
 * The gate refuses when the two counting sinks disagree, when the denominator of the
 * two sides differs or when the peak does not fit. A refusal stops the capture at
 * RAW_CAPTURED_CAPACITY_BLOCKED: the raw evidence and the ledger are kept, nothing is
 * written of the canonical roots and no budget is added.
 */
export function phase31cCapacityGate(input: {
  readonly producer: {
    readonly sessions: number;
    readonly actions: number;
    readonly units: number;
    readonly rows: number;
    readonly bytes: number;
    readonly digest: string;
  };
  readonly verifier: {
    readonly sessions: number;
    readonly actions: number;
    readonly units: number;
    readonly rows: number;
    readonly bytes: number;
    readonly digest: string;
  };
  readonly occupancy: Phase31cOccupancy;
  readonly limitBytes?: number;
}): Phase31cCapacityVerdict {
  if (input.producer.sessions !== input.verifier.sessions) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: 'the two counting sinks disagree about the number of the open sessions',
    };
  }
  if (input.producer.actions !== input.verifier.actions) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: 'the two counting sinks disagree about the number of the company actions',
    };
  }
  if (input.producer.units !== input.verifier.units) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: 'the two counting sinks disagree about the denominator of the canonical units',
    };
  }
  const expected = phase31cDenominator(input.producer.sessions, input.producer.actions);
  if (input.producer.units !== expected) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: `the denominator ${String(input.producer.units)} is not 1104*N+A (${String(expected)})`,
    };
  }
  // The number of the ROWS is the denominator itself: a stream that carries fewer or
  // more rows than 1104*N+A is refused, even when the units field agrees.
  const expectedRows = phase31cDenominator(input.producer.sessions, input.producer.actions);
  if (input.producer.rows !== expectedRows || input.verifier.rows !== expectedRows) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: `the stream carries ${String(input.producer.rows)} rows instead of ${String(expectedRows)}`,
    };
  }
  if (input.producer.bytes !== input.verifier.bytes || input.producer.digest !== input.verifier.digest) {
    return {
      ok: false,
      components: {},
      totalBytes: 0,
      limitBytes: input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES,
      remainingBytes: 0,
      reason: 'the two counting sinks disagree about the canonical bytes of the stream',
    };
  }
  // The two canonical roots and the publication copy are DERIVED from the counting of
  // the stream: a caller can never under-report them, and a count that does not fit into
  // the budget refuses the job even when the reported occupancy is zero.
  const producerRootBytes = input.producer.bytes;
  const verifierRootBytes = input.verifier.bytes;
  const publicationBytes = producerRootBytes + verifierRootBytes;
  const derived = {
    producerRootBytes,
    verifierRootBytes,
    publicationBytes,
  };
  const limit = input.limitBytes ?? PHASE31C_DISK_BUDGET_BYTES;
  if (producerRootBytes + verifierRootBytes + publicationBytes > limit) {
    return {
      ok: false,
      components: derived,
      totalBytes: producerRootBytes + verifierRootBytes + publicationBytes,
      limitBytes: limit,
      remainingBytes: limit - (producerRootBytes + verifierRootBytes + publicationBytes),
      reason: 'the two canonical roots and their publication copy exceed the budget of the contract',
    };
  }
  return phase31cCapacityVerdict(input.occupancy, limit, derived);
}
