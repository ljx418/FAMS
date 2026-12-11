/**
 * ELG-PHASE41 — the publication of the engineering candidate.
 *
 * The candidate is sealed with the ACCEPTED publication primitives: the exclusive attempt
 * reservation, the disposable work root, the non-self-referential payload tree hash, the
 * canonical `SHA256SUMS`, the atomic same-device rename and the identity preservation
 * check. The new model changes nothing of the protocol; it only supplies its own payload.
 *
 * The candidate is NEVER published into the repository. The runs root is inside the
 * disposable job work root, so the native candidate is retained by the job and the
 * repository stays untouched.
 *
 * The read-back is SEALED ONLY: it reads the published bytes, recomputes the payload tree
 * hash, the sums and the seal, and it never re-runs the pipeline and never repairs
 * anything.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { canonicalJson } from '../../contract/canonical.js';
import {
  ElgEr0PayloadEntry,
  payloadTreeHash,
  parseSha256SumsStrict,
  compareSumsWithObserved,
  sha256SumsBytes,
} from '../publication/hash.js';
import {
  buildWorkRoot,
  compareWorkRoots,
  ElgEr0WorkRootBuild,
} from '../publication/work-root.js';
import {
  ElgEr0AttemptAlreadyReservedError,
  ELG_ER0_SEAL_FILE,
  ELG_ER0_SUMS_FILE,
  publishAttempt,
  reserveAttempt,
  ELG_ER0_RESERVATION_FILE,
  ELG_ER0_RESERVATION_SCHEMA_VERSION,
  ELG_ER0_SEAL_SCHEMA_VERSION,
} from '../publication/publish.js';
import { probeHardlinkSupport, assertNoSymlinkAncestors } from '../publication/fs-guard.js';
import { readPhase41StrictJson } from './strict-json.js';

/** One payload file of the candidate. */
export interface Phase41PayloadFile {
  readonly relativePath: string;
  readonly value: unknown;
}

/** The result of a publication. */
export interface Phase41PublishResult {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly dualRootIdentical: boolean;
  readonly dualRootA: string;
  readonly dualRootB: string;
  readonly payloadFileCount: number;
  readonly detail: string;
}

/** The refusal of the publication layer. */
export class Phase41PublicationError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_PUBLICATION_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41PublicationError';
  }
}

/**
 * Publish one engineering candidate.
 *
 * The attempt is reserved EXCLUSIVELY. A second publication into the same attempt is
 * refused by the accepted reservation primitive, and the failed attempt is never deleted.
 */
export function phase41PublishCandidate(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly workRootBase: string;
  readonly payloadFiles: readonly Phase41PayloadFile[];
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly nonce: string;
  readonly reservedAt: string;
}): Phase41PublishResult {
  const reserved = phase41ReserveAttempt(options);
  return phase41PublishReservedAttempt({ ...options, reservation: reserved });
}

/**
 * Reserve the attempt EXCLUSIVELY.
 *
 * The reservation happens BEFORE the run: a candidate whose run fails keeps its reservation
 * and is never published, and no other attempt can be created for the same stage.
 */
export function phase41ReserveAttempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly reservedAt: string;
}): { readonly attemptRoot: string; readonly stageRoot: string } {
  mkdirSync(options.runsRoot, { recursive: true });
  const reserved = reserveAttempt({
    runsRoot: options.runsRoot,
    stageId: options.stageId,
    attempt: options.attempt,
    implementationOwner: options.implementationOwner,
    reservedAt: options.reservedAt,
  });
  return { attemptRoot: reserved.attemptRoot, stageRoot: reserved.stageRoot };
}

/**
 * Publish a RESERVED attempt.
 *
 * The function refuses an attempt that carries anything but its reservation, so a failed run
 * can never be published and a published candidate can never be replaced.
 */
export function phase41PublishReservedAttempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly workRootBase: string;
  readonly payloadFiles: readonly Phase41PayloadFile[];
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly nonce: string;
  readonly reservedAt: string;
  readonly reservation: { readonly attemptRoot: string; readonly stageRoot: string };
}): Phase41PublishResult {
  const expectedStageRoot = resolve(options.runsRoot, options.stageId);
  const expectedAttemptRoot = resolve(expectedStageRoot, options.attempt);
  if (options.reservation.stageRoot !== expectedStageRoot || options.reservation.attemptRoot !== expectedAttemptRoot) {
    throw new Phase41PublicationError('reservation_path', 'reservation belongs to another stage/root');
  }
  assertNoSymlinkAncestors('/work', expectedAttemptRoot);
  const reservationFile = resolve(expectedAttemptRoot, ELG_ER0_RESERVATION_FILE);
  const reservation = readPhase41StrictJson(readFileSync(reservationFile, 'utf8')).value as Record<string, unknown>;
  if (reservation.schemaVersion !== ELG_ER0_RESERVATION_SCHEMA_VERSION || reservation.stageId !== options.stageId
      || reservation.attempt !== options.attempt || reservation.implementationOwner !== options.implementationOwner
      || readdirSync(expectedAttemptRoot).some(name => name !== ELG_ER0_RESERVATION_FILE)) {
    throw new Phase41PublicationError('reservation_identity', 'reservation is foreign, invalid or already used');
  }
  if (options.payloadFiles.length === 0) {
    throw new Phase41PublicationError('payload_empty', 'the candidate carries no payload file');
  }
  mkdirSync(options.workRootBase, { recursive: true });
  const probe = probeHardlinkSupport(options.workRootBase);
  const rootA = resolve(options.workRootBase, 'root-a');
  const rootB = resolve(options.workRootBase, 'root-b');
  const payloadFiles = options.payloadFiles.map((file) => ({
    relativePath: file.relativePath,
    value: file.value,
  }));
  const buildA: ElgEr0WorkRootBuild = buildWorkRoot(rootA, payloadFiles, {
    enforceSingleLink: probe.linkSupported && probe.linkCountReliable,
  });
  const buildB: ElgEr0WorkRootBuild = buildWorkRoot(rootB, payloadFiles, {
    enforceSingleLink: probe.linkSupported && probe.linkCountReliable,
  });
  const comparison = compareWorkRoots(buildA, buildB);
  if (!comparison.identical) {
    throw new Phase41PublicationError(
      'dual_root_mismatch',
      `the two work roots differ in ${comparison.differingFiles.join(',')}`,
    );
  }
  const published = publishAttempt({
    runsRoot: options.runsRoot,
    stageId: options.stageId,
    attempt: options.attempt,
    implementationOwner: options.implementationOwner,
    workRootBuild: buildA,
    payloadFiles,
    boundInputHashes: options.boundInputHashes,
    packageBaselineSha256: options.packageBaselineSha256,
    nonce: options.nonce,
    reservedAt: options.reservedAt,
    hardlinkProbe: probe,
  });
  return {
    status: published.status,
    attemptRoot: options.reservation.attemptRoot,
    publishedPath: published.publishedPath,
    payloadTreeHash: published.payloadTreeHash,
    sha256SumsSha256: published.sha256SumsSha256,
    sealSha256: published.sealSha256,
    dualRootIdentical: comparison.identical,
    dualRootA: rootA,
    dualRootB: rootB,
    payloadFileCount: published.entries.length,
    detail: published.detail,
  };
}

/** The result of a sealed read-back. */
export interface Phase41ReadBackResult {
  readonly ok: boolean;
  readonly failures: readonly string[];
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly payloadFileCount: number;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly owner: string | null;
  readonly boundInputHashes: Readonly<Record<string, string>> | null;
}

/**
 * Read a published attempt back.
 *
 * The read-back is SEALED ONLY: it observes the published bytes and never repairs them.
 */
export function phase41ReadBackCandidate(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  /**
   * The TRUSTED expectations of the candidate.
   *
   * The read-back does not only compare the payload with itself: it compares it with the
   * owner, the stage, the FIXED payload exact-set and the bound input digests that the
   * trusted context declares. A coordinated deletion of a payload file and a re-signed seal
   * is therefore still a refusal.
   */
  readonly expectations: {
    readonly stageId: string;
    readonly attempt: string;
    readonly implementationOwner: string;
    readonly payloadPaths: readonly string[];
    readonly boundInputHashes: Readonly<Record<string, string>>;
  };
}): Phase41ReadBackResult {
  if (!options.expectations || options.expectations.stageId !== options.stageId
      || options.expectations.attempt !== options.attempt) {
    throw new Phase41PublicationError('trusted_expectations_required', 'read-back requires external stage/attempt/exact-set expectations');
  }
  const failures: string[] = [];
  const stageRoot = resolve(options.runsRoot, options.stageId);
  const attemptRoot = resolve(stageRoot, options.attempt);
  assertNoSymlinkAncestors('/work', attemptRoot);
  if (!existsSync(attemptRoot)) {
    return {
      ok: false,
      failures: [`the attempt root ${attemptRoot} is missing`],
      attemptRoot,
      publishedPath: null,
      payloadTreeHash: '',
      payloadFileCount: 0,
      sha256SumsSha256: '',
      sealSha256: '',
      owner: null,
      boundInputHashes: null,
    };
  }
  const children = readdirSync(attemptRoot).sort();
  const reservationRecord = readPhase41StrictJson(readFileSync(resolve(attemptRoot, ELG_ER0_RESERVATION_FILE), 'utf8')).value as Record<string, unknown>;
  if (reservationRecord.schemaVersion !== ELG_ER0_RESERVATION_SCHEMA_VERSION
      || reservationRecord.stageId !== options.stageId || reservationRecord.attempt !== options.attempt
      || reservationRecord.implementationOwner !== options.expectations.implementationOwner) {
    failures.push('attempt reservation differs from trusted owner/stage/attempt');
  }
  const directories = children.filter((name) => {
    try {
      return lstatSync(resolve(attemptRoot, name)).isDirectory();
    } catch {
      return false;
    }
  });
  if (directories.length !== 1) {
    failures.push(`the attempt carries ${directories.length} published directories instead of one`);
  }
  const publishedPath = directories.length === 1 ? resolve(attemptRoot, directories[0] as string) : null;
  if (publishedPath === null) {
    return {
      ok: false,
      failures,
      attemptRoot,
      publishedPath: null,
      payloadTreeHash: '',
      payloadFileCount: 0,
      sha256SumsSha256: '',
      sealSha256: '',
      owner: null,
      boundInputHashes: null,
    };
  }
  const observed: ElgEr0PayloadEntry[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix.length === 0 ? name : `${prefix}/${name}`;
      const identity = lstatSync(absolute, { bigint: true });
      if (identity.isSymbolicLink() || (!identity.isDirectory() && (!identity.isFile() || identity.nlink !== 1n))) {
        throw new Phase41PublicationError('payload_file_identity', relativePath);
      }
      if (identity.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (prefix === '' && (name === ELG_ER0_SUMS_FILE || name === ELG_ER0_SEAL_FILE)) continue;
      const bytes = readFileSync(absolute);
      observed.push({
        relativePath,
        byteLength: bytes.length,
        fileSha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  };
  walk(publishedPath, '');
  const sumsPath = resolve(publishedPath, ELG_ER0_SUMS_FILE);
  if (!existsSync(sumsPath)) {
    failures.push('the published candidate carries no SHA256SUMS');
  }
  const parsed = existsSync(sumsPath) ? parseSha256SumsStrict(readFileSync(sumsPath, 'utf8')) : { entries: [], failures: ['the sums file is missing'], ok: false };
  for (const failure of parsed.failures) failures.push(failure);
  for (const failure of compareSumsWithObserved(parsed.entries, observed)) failures.push(failure);
  const recomputedTreeHash = payloadTreeHash(observed);
  const sealPath = resolve(publishedPath, ELG_ER0_SEAL_FILE);
  let sealSha256 = '';
  let owner: string | null = null;
  let boundInputHashes: Record<string, string> | null = null;
  let sealedTreeHash = '';
  if (!existsSync(sealPath)) {
    failures.push('the published candidate carries no candidate seal');
  } else {
    const sealBytes = readFileSync(sealPath);
    sealSha256 = createHash('sha256').update(sealBytes).digest('hex');
    const seal = readPhase41StrictJson(sealBytes.toString('utf8')).value as {
      schemaVersion?: string;
      stageId?: string;
      attempt?: string;
      payloadTreeHash?: string;
      implementationOwner?: string;
      boundInputHashes?: Record<string, string>;
      payloadFileCount?: number;
      sha256SumsSha256?: string;
    };
    sealedTreeHash = String(seal.payloadTreeHash ?? '');
    owner = typeof seal.implementationOwner === 'string' ? seal.implementationOwner : null;
    boundInputHashes = seal.boundInputHashes ?? null;
    if (sealedTreeHash !== recomputedTreeHash) {
      failures.push(`the sealed tree hash ${sealedTreeHash} differs from the recomputed ${recomputedTreeHash}`);
    }
    if (seal.payloadFileCount !== observed.length) {
      failures.push(`the seal counts ${String(seal.payloadFileCount)} payload files instead of ${observed.length}`);
    }
    if (directories[0] !== recomputedTreeHash) failures.push('published directory name is not the payload tree hash');
    if (seal.sha256SumsSha256 !== createHash('sha256').update(readFileSync(sumsPath)).digest('hex')) {
      failures.push('seal does not bind the actual sums bytes');
    }
    if (seal.schemaVersion !== ELG_ER0_SEAL_SCHEMA_VERSION || seal.attempt !== options.attempt) {
      failures.push('seal schema or attempt differs from trusted expectations');
    }
    if (seal.stageId !== options.stageId) {
      failures.push(`the seal carries the stage ${String(seal.stageId)} instead of ${options.stageId}`);
    }
    const expectations = options.expectations;
    if (expectations !== undefined) {
      if (owner !== expectations.implementationOwner) {
        failures.push(
          `the seal carries the owner ${String(owner)} instead of ${expectations.implementationOwner}`,
        );
      }
      const observedPaths = observed.map((entry) => entry.relativePath).sort();
      const expectedPaths = [...expectations.payloadPaths].sort();
      for (const path of expectedPaths) {
        if (!observedPaths.includes(path)) {
          failures.push(`the payload file ${path} is missing from the published candidate`);
        }
      }
      for (const path of observedPaths) {
        if (!expectedPaths.includes(path)) {
          failures.push(`the payload file ${path} is not part of the fixed exact-set`);
        }
      }
      const bound = seal.boundInputHashes ?? {};
      for (const [key, digest] of Object.entries(expectations.boundInputHashes)) {
        if (bound[key] !== digest) {
          failures.push(`the bound input ${key} carries ${String(bound[key])} instead of ${digest}`);
        }
      }
      for (const key of Object.keys(bound)) {
        if (!(key in expectations.boundInputHashes)) {
          failures.push(`the bound input ${key} is not part of the trusted map`);
        }
      }
    }
  }
  const sumsSha256 = existsSync(sumsPath)
    ? createHash('sha256').update(readFileSync(sumsPath)).digest('hex')
    : '';
  return {
    ok: failures.length === 0,
    failures,
    attemptRoot,
    publishedPath,
    payloadTreeHash: recomputedTreeHash,
    payloadFileCount: observed.length,
    sha256SumsSha256: sumsSha256,
    sealSha256,
    owner,
    boundInputHashes,
  };
}

/** The refusal of a second publication into the same attempt. */
export function phase41SecondPublicationRefused(runsRoot: string, stageId: string, attempt: string): boolean {
  try {
    reserveAttempt({
      runsRoot,
      stageId,
      attempt,
      implementationOwner: 'probe',
      reservedAt: 'probe',
    });
    return false;
  } catch (error) {
    if (error instanceof ElgEr0AttemptAlreadyReservedError) return true;
    throw error;
  }
}

/** The canonical bytes of a payload file. */
export function phase41PayloadBytes(value: unknown): string {
  return `${canonicalJson(value)}\n`;
}

/** The canonical sums bytes of a payload entry list. */
export { sha256SumsBytes };

/** The relative path of a file inside the published candidate. */
export function phase41RelativePath(root: string, path: string): string {
  return relative(root, path).replace(/\\/gu, '/');
}
