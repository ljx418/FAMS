/**
 * PHASE31B-PROVIDER-BOUNDARY — the publication of the candidate.
 *
 * The publication follows the accepted protocol of the predecessor: the attempt is
 * reserved with an exclusive directory, the payload is staged in a sibling directory of
 * the final directory, the payload tree hash and the `SHA256SUMS` file are computed from
 * the payload files alone, the seal carries the physical identity of every payload file
 * and the final step is an atomic same-device rename.
 *
 * Every byte of the publication reaches the disk through the accountant, so the publisher
 * itself never opens a persistent artifact.
 */

import { createHash } from 'node:crypto';

import { Phase31BError, phase31bCanonicalBytes } from '../contracts.js';
import type { Phase31BWriterClient } from '../writer-client.js';

import {
  payloadTreeHash,
  sha256SumsBytes,
  sortPayloadEntries,
} from '../../publication/hash.js';
import type { ElgEr0PayloadEntry } from '../../publication/hash.js';
import { canonicalJson } from '../../contract/canonical.js';

/** The name of the reservation file of the attempt. */
export const PHASE31B_RESERVATION_FILE = 'ATTEMPT_RESERVATION.json';

/** The name of the seal file of the candidate. */
export const PHASE31B_SEAL_FILE = 'candidate-seal.json';

/** The name of the sums file of the candidate. */
export const PHASE31B_SUMS_FILE = 'SHA256SUMS';

/** The name of the partial marker of an interrupted publication. */
export const PHASE31B_PARTIAL_MARKER_FILE = 'PARTIAL_PUBLISH.json';

/** The schema version of the reservation of an attempt. */
export const PHASE31B_RESERVATION_SCHEMA = 'fams.phase31b.reservation.v1';

/** The schema version of the seal of a candidate. */
export const PHASE31B_SEAL_SCHEMA = 'fams.phase31b.seal.v1';

/** The rule of the reservation. */
export const PHASE31B_RESERVATION_RULE =
  'the attempt directory is created with an exclusive mkdir and it is never reused, never overwritten and never deleted';

/** The rule of the seal. */
export const PHASE31B_SEAL_RULE =
  'the seal carries the physical identity of every payload file and it is written once, exclusively, before the atomic rename';

/** The disclaimer of the seal. */
export const PHASE31B_IMMUTABILITY_DISCLAIMER =
  'a sealed candidate is evidence of a boundary attempt; it is not an acceptance, it is not a performance result and it is not a market fact';

/** The identity row of one published file. */
export interface Phase31BIdentityRow {
  readonly relativePath: string;
  readonly device: string;
  readonly inode: string;
  readonly byteLength: number;
  readonly nlink: number;
  readonly fileSha256: string;
}

/** One payload file of the candidate. */
export interface Phase31BPayloadFile {
  readonly relativePath: string;
  readonly bytes: Buffer;
}

/** The parameters of the publication. */
export interface Phase31BPublishInput {
  readonly client: Phase31BWriterClient;
  /** the relative directory of the runs root inside the write root */
  readonly runsRootRelative: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly payload: readonly Phase31BPayloadFile[];
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly nonce: string;
  readonly reservedAt: string;
}

/** The result of the publication. */
export interface Phase31BPublishResult {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly attemptRootRelative: string;
  readonly publishedPathRelative: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly entries: readonly ElgEr0PayloadEntry[];
  readonly identityRows: readonly Phase31BIdentityRow[];
  readonly detail: string;
}

/**
 * Publish the candidate.
 *
 * The function never overwrites a published attempt: a destination that already exists is
 * a refusal, and the staged directory and the reservation stay visible.
 */
export function phase31bPublishCandidate(input: Phase31BPublishInput): Phase31BPublishResult {
  const attemptRootRelative = `${input.runsRootRelative}/${input.stageId}/${input.attempt}`;
  const stagingRelative = `${attemptRootRelative}/.publish-${input.nonce}`;

  // ---- the exclusive reservation -------------------------------------------------------------------
  input.client.mkdirExclusive(attemptRootRelative);
  const reservation = {
    schemaVersion: PHASE31B_RESERVATION_SCHEMA,
    stageId: input.stageId,
    attempt: input.attempt,
    implementationOwner: input.implementationOwner,
    reservedAt: input.reservedAt,
    reservationRule: PHASE31B_RESERVATION_RULE,
  };
  const reservationBytes = phase31bCanonicalBytes(reservation);
  input.client.mkdirExclusive(`${attemptRootRelative}/${PHASE31B_RESERVATION_FILE}`);
  input.client.open(`${attemptRootRelative}/${PHASE31B_RESERVATION_FILE}`);
  input.client.write(`${attemptRootRelative}/${PHASE31B_RESERVATION_FILE}`, 0, reservationBytes);
  input.client.close(`${attemptRootRelative}/${PHASE31B_RESERVATION_FILE}`);

  // ---- the staged payload --------------------------------------------------------------------------
  input.client.mkdirExclusive(stagingRelative);
  const entries: ElgEr0PayloadEntry[] = [];
  const identityRows: Phase31BIdentityRow[] = [];
  for (const file of input.payload) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(file.relativePath) || file.relativePath.includes('..')) {
      throw new Phase31BError('publication', `the payload path ${file.relativePath} is not a safe relative path`);
    }
    const parent = file.relativePath.includes('/')
      ? file.relativePath.slice(0, file.relativePath.lastIndexOf('/'))
      : '';
    if (parent !== '') input.client.mkdir(`${stagingRelative}/${parent}`);
    const target = `${stagingRelative}/${file.relativePath}`;
    input.client.open(target);
    const digest = createHash('sha256').update(file.bytes).digest('hex');
    const answer = input.client.write(target, 0, file.bytes);
    const closed = input.client.close(target);
    if (closed.fileSha256 !== digest) {
      throw new Phase31BError(
        'publication',
        `the payload file ${file.relativePath} carries the digest ${String(closed.fileSha256)} instead of ${digest}`,
      );
    }
    entries.push({ relativePath: file.relativePath, byteLength: file.bytes.length, fileSha256: digest });
    identityRows.push({
      relativePath: file.relativePath,
      device: closed.device,
      inode: closed.inode,
      byteLength: closed.fileBytes,
      nlink: closed.nlink,
      fileSha256: digest,
    });
    void answer;
  }

  // ---- the sums and the seal ------------------------------------------------------------------------
  const treeHash = payloadTreeHash(entries);
  const sums = sha256SumsBytes(entries);
  const sumsBytes = Buffer.from(sums, 'utf8');
  const sumsPath = `${stagingRelative}/${PHASE31B_SUMS_FILE}`;
  input.client.open(sumsPath);
  input.client.write(sumsPath, 0, sumsBytes);
  const sumsAnswer = input.client.close(sumsPath);

  const seal = {
    schemaVersion: PHASE31B_SEAL_SCHEMA,
    stageId: input.stageId,
    attempt: input.attempt,
    implementationOwner: input.implementationOwner,
    payloadTreeHash: treeHash,
    sha256SumsSha256: sumsAnswer.fileSha256 ?? '',
    payloadFileCount: entries.length,
    boundInputHashes: input.boundInputHashes,
    packageBaselineSha256: input.packageBaselineSha256,
    identityRows: [...identityRows].sort((left, right) =>
      left.relativePath.localeCompare(right.relativePath)),
    sealRule: PHASE31B_SEAL_RULE,
    immutabilityDisclaimer: PHASE31B_IMMUTABILITY_DISCLAIMER,
  };
  const sealBytes = Buffer.from(`${canonicalJson(seal)}\n`, 'utf8');
  const sealPath = `${stagingRelative}/${PHASE31B_SEAL_FILE}`;
  input.client.open(sealPath);
  input.client.write(sealPath, 0, sealBytes);
  const sealAnswer = input.client.close(sealPath);

  // ---- the atomic rename -----------------------------------------------------------------------------
  const finalRelative = `${attemptRootRelative}/${treeHash}`;
  input.client.rename(stagingRelative, finalRelative);

  return {
    status: 'PUBLISHED',
    attemptRootRelative,
    publishedPathRelative: finalRelative,
    payloadTreeHash: treeHash,
    sha256SumsSha256: seal.sha256SumsSha256,
    sealSha256: sealAnswer.fileSha256 ?? '',
    entries: sortPayloadEntries(entries),
    identityRows: seal.identityRows,
    detail:
      'the payload was sealed and published under the reserved attempt with an atomic same-device rename',
  };
}
