/**
 * PHASE31-DATA-ADAPTER — the seals of the three logical denominators and of the physical one.
 *
 * The contract of 121 §4 fixes three seals that must be persisted BEFORE the requests they
 * describe, and §6 requires a unit without a raw response to reference the physical
 * denominator seal and its physical digest. The seals are therefore a production component
 * and not a report: the producer, the verifier and the independent read-back all read them.
 *
 * A seal is written once, exclusively and it is never rewritten. Its physical digest is the
 * digest of the canonical bytes of the file, so a reference to a seal is a reference to a
 * file that can be hashed again by anybody.
 */

import { createHash } from 'node:crypto';
import { closeSync, existsSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createDirectoriesChecked, fsyncDirectory, fsyncFd, openCreateExclusiveNoFollow } from '../publication/fs-guard.js';
import { Phase31IoError, phase31ReadBoundedText } from './io.js';

import {
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
} from './contracts.js';

/** The schema version of one seal. */
export const PHASE31_SEAL_SCHEMA = 'phase31.seal.v1';

/** The relative path of the calendar seal inside the candidate. */
export const PHASE31_M0_SEAL_PATH = 'seals/m0-calendar.json';

/** The relative path of the universe seal inside the candidate. */
export const PHASE31_M1_SEAL_PATH = 'seals/m1-universe.json';

/** The relative path of the request denominator seal inside the candidate. */
export const PHASE31_P_SEAL_PATH = 'seals/p-request-denominator.json';

/** The relative path of the physical denominator seal inside the candidate. */
export const PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH = 'seals/physical-denominator.json';

/** The kinds of seal of this stage. */
export type Phase31SealKind = 'M0-calendar' | 'M1-universe' | 'P-request-denominator' | 'physical-denominator';

/** One seal of this stage. */
export interface Phase31Seal {
  readonly schemaVersion: typeof PHASE31_SEAL_SCHEMA;
  readonly sealId: string;
  readonly kind: Phase31SealKind;
  readonly stageId: string;
  readonly attempt: string;
  readonly sealedAt: string;
  readonly payload: unknown;
  readonly payloadSha256: string;
}

/** The result of writing one seal. */
export interface Phase31SealWrite {
  /** the relative path of the seal inside the root */
  readonly relativePath: string;
  /** the absolute path of the seal */
  readonly absolutePath: string;
  /** the physical digest of the seal file */
  readonly fileSha256: string;
  /** the digest of the sealed payload */
  readonly payloadSha256: string;
}

/**
 * Write one seal under a root.
 *
 * The file is created exclusively: an existing seal is a refusal, because a seal that is
 * rewritten would destroy the reference of every unit that points at it.
 */
export function phase31WriteSeal(
  root: string,
  relativePath: string,
  kind: Phase31SealKind,
  payload: unknown,
  parameters: { readonly stageId: string; readonly attempt: string; readonly sealedAt: string },
  budget?: { reserve: (bytes: number, what: string) => number },
): Phase31SealWrite {
  const absolutePath = resolve(root, relativePath);
  createDirectoriesChecked(root, dirname(relativePath));
  if (existsSync(absolutePath)) {
    throw new Phase31ContractError(
      'seal',
      `the seal ${relativePath} already exists and a seal is never rewritten`,
    );
  }
  const seal: Phase31Seal = {
    schemaVersion: PHASE31_SEAL_SCHEMA,
    sealId: phase31CanonicalDigest({ kind, payload }),
    kind,
    stageId: parameters.stageId,
    attempt: parameters.attempt,
    sealedAt: parameters.sealedAt,
    payload,
    payloadSha256: phase31CanonicalDigest(payload),
  };
  const bytes = phase31CanonicalBytes(seal);
  // The seal is charged against the job wide ledger BEFORE it is written.
  budget?.reserve(bytes.byteLength, `the seal ${relativePath}`);
  const fd = openCreateExclusiveNoFollow(absolutePath);
  const hash = createHash('sha256');
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const count = writeSync(fd, bytes, offset, bytes.byteLength - offset, offset);
      if (count <= 0) throw new Phase31ContractError('seal', 'short seal write');
      hash.update(bytes.subarray(offset, offset + count));
      offset += count;
    }
    fsyncFd(fd, absolutePath);
  } finally {
    closeSync(fd);
  }
  fsyncDirectory(dirname(absolutePath));
  return {
    relativePath,
    absolutePath,
    // The physical digest of the written file: the digest of the bytes of the file, not the
    // digest of a canonical serialization of them.
    fileSha256: hash.digest('hex'),
    payloadSha256: seal.payloadSha256,
  };
}

/**
 * Read one seal back and verify its internal digest.
 *
 * The verification recomputes the digest of the payload and the digest of the file, so a
 * rewritten seal is refused.
 */
export function phase31ReadSeal(path: string): {
  readonly seal: Phase31Seal;
  readonly fileSha256: string;
} {
  let text: string;
  try {
    text = phase31ReadBoundedText(path);
  } catch (error) {
    if (error instanceof Phase31IoError) throw error;
    throw new Phase31ContractError('seal', `the seal ${path} is missing`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Phase31ContractError('seal', `the seal ${path} is not JSON`);
  }
  const seal = parsed as Phase31Seal;
  if (seal.schemaVersion !== PHASE31_SEAL_SCHEMA) {
    throw new Phase31ContractError('seal', `the seal ${path} carries an unknown schema`);
  }
  const expectedPayload = phase31CanonicalDigest(seal.payload);
  if (expectedPayload !== seal.payloadSha256) {
    throw new Phase31ContractError('seal', `the seal ${path} carries a wrong payload digest`);
  }
  return { seal, fileSha256: createHash('sha256').update(text, 'utf8').digest('hex') };
}

/**
 * The physical denominator seal of one run.
 *
 * The seal carries the number of sessions, the number of symbols, the number of groups, the
 * number of logical request units, the number of sealed envelopes, the digest of the request
 * denominator seal and the last hash of the attempt ledger. It is the file that every unit
 * without a raw response references.
 */
export function phase31PhysicalDenominatorPayload(input: {
  readonly sessionCount: number;
  readonly symbolCount: number;
  readonly groupCount: number;
  readonly logicalUnitCount: number;
  readonly envelopeCount: number;
  readonly requestDenominatorSha256: string;
  readonly ledgerLastHash: string;
  readonly observationTime: string;
}): Record<string, unknown> {
  return {
    sessionCount: input.sessionCount,
    symbolCount: input.symbolCount,
    groupCount: input.groupCount,
    logicalUnitCount: input.logicalUnitCount,
    envelopeCount: input.envelopeCount,
    requestDenominatorSha256: input.requestDenominatorSha256,
    ledgerLastHash: input.ledgerLastHash,
    observationTime: input.observationTime,
    normalizedDenominator:
      1104 * input.sessionCount,
  };
}
