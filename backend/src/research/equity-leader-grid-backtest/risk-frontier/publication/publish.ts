/**
 * ELG-ER0 — the tool-enforced append-only publication boundary.
 *
 * The protocol of contract §5.2 and of the R1 amendment §2:
 *
 *   1. resolve and `lstat` every ancestor, the canonical allowed root included; no
 *      ancestor or payload may be a symlink;
 *   2. create `runs/ELG-ER0/<attempt>/` with an EXCLUSIVE non-recursive `mkdir` and write
 *      the attempt reservation; if the attempt directory exists for any reason, publication
 *      refuses, so a different content hash can never publish a second attempt;
 *   3. build under an absolute disposable `work/ELG-ER0/<nonce>/`;
 *   4. compute the NON-SELF-REFERENTIAL payload tree hash and the canonical `SHA256SUMS`;
 *   5. write every payload file, the sums and the seal through EXCLUSIVE no-follow
 *      descriptors, fsync every file and every created directory, record the pre-seal
 *      identity rows, recheck the path, the type, the device, the inode, the link count and
 *      the hash, then ATOMICALLY rename the temporary directory to `<payloadTreeHash>/`
 *      under the reserved attempt;
 *   6. an unsupported or failed `fsync` returns `BLOCKED_FILESYSTEM_DURABILITY` and keeps
 *      the visible partial evidence;
 *   7. the tools never auto-delete an interrupted attempt and never reuse it.
 *
 * The repository filesystem does not provide OS-level immutable files. The tools enforce
 * append-only semantics; the seal detects later tampering.
 */

import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

import { canonicalJson } from '../contract/canonical.js';
import { ElgEr0PayloadFile } from '../contract/payload.js';
import {
  ElgEr0FilesystemDurabilityError,
  ElgEr0IdentityRow,
  ElgEr0PathViolationError,
  assertDescriptorMatchesPath,
  assertNoSymlinkAncestors,
  assertRegularSingleLink,
  canonicalDecimal,
  createDirectoriesChecked,
  fsyncDirectory,
  fsyncFd,
  openCreateExclusiveNoFollow,
  openReadNoFollow,
  readAllFromFd,
  sameDevice,
} from './fs-guard.js';
import {
  ElgEr0PayloadEntry,
  payloadTreeHash,
  sha256SumsBytes,
  sortPayloadEntries,
} from './hash.js';
import { ElgEr0WorkRootBuild } from './work-root.js';

/** The name of the attempt reservation file. */
export const ELG_ER0_RESERVATION_FILE = 'ATTEMPT_RESERVATION.json';

/** The name of the seal file. */
export const ELG_ER0_SEAL_FILE = 'candidate-seal.json';

/** The name of the sums file. */
export const ELG_ER0_SUMS_FILE = 'SHA256SUMS';

/** The name of the partial-publish marker. */
export const ELG_ER0_PARTIAL_MARKER_FILE = 'PARTIAL_PUBLISH.json';

/** The schema version of the R1 reservation. */
export const ELG_ER0_RESERVATION_SCHEMA_VERSION = 'fams.elg-risk-frontier.er0-r1.reservation.v1';

/** The schema version of the R1 seal. */
export const ELG_ER0_SEAL_SCHEMA_VERSION = 'fams.elg-risk-frontier.er0-r1.seal.v1';

/** The exact reservation rule the reservation carries. */
export const ELG_ER0_RESERVATION_RULE =
  'the attempt directory is created with an exclusive non-recursive mkdir; if it exists for any reason the publication refuses, so a different content hash never publishes a second attempt';

/** The exact append-only semantics the reservation and the seal carry. */
export const ELG_ER0_APPEND_ONLY_SEMANTICS =
  'the ER0 tools refuse overwrite and reuse and the seal detects later tampering; the filesystem does not provide OS-level immutable files and no such claim is made';

/** The exact seal rule the seal carries. */
export const ELG_ER0_SEAL_RULE =
  'the seal covers the payload tree hash, the SHA256SUMS digest, the bound input hashes, the package baseline and the pre-seal identity rows; the payload tree hash excludes the reservation, the sums and the seal, so the seal never hashes itself';

/** The exact immutability disclaimer the seal carries. */
export const ELG_ER0_IMMUTABILITY_DISCLAIMER =
  'the tools enforce append-only semantics and the seal detects later tampering; the filesystem does not provide OS-level immutable files and no external process is claimed to be unable to delete these bytes';

/** The refusal of a second publication of the same attempt. */
export class ElgEr0AttemptAlreadyReservedError extends Error {
  constructor(readonly attemptRoot: string) {
    super(`ER0_ATTEMPT_ALREADY_RESERVED: ${attemptRoot} already exists; a different content hash never creates a second attempt`);
    this.name = 'ElgEr0AttemptAlreadyReservedError';
  }
}

/** The attempt reservation record. */
export interface ElgEr0AttemptReservation {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly reservedAt: string;
  readonly reservationRule: string;
  readonly appendOnlySemantics: string;
}

/** The candidate seal record. */
export interface ElgEr0CandidateSeal {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly payloadFileCount: number;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  /** the sorted pre-seal identity row of every payload file */
  readonly identityRows: readonly ElgEr0IdentityRow[];
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly sealRule: string;
  readonly immutabilityDisclaimer: string;
}

/** The result of a publication. */
export interface ElgEr0PublishResult {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly stageRoot: string;
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly entries: readonly ElgEr0PayloadEntry[];
  readonly identityRows: readonly ElgEr0IdentityRow[];
  readonly hardlinkProbe: {
    readonly linkSupported: boolean;
    readonly linkCountReliable: boolean;
    readonly detail: string;
  };
  readonly partialMarkerPath: string | null;
  readonly detail: string;
}

/** The options of a publication. */
export interface ElgEr0PublishOptions {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly workRootBuild: ElgEr0WorkRootBuild;
  readonly payloadFiles: readonly ElgEr0PayloadFile[];
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly nonce: string;
  readonly reservedAt: string;
  readonly hardlinkProbe: {
    readonly linkSupported: boolean;
    readonly linkCountReliable: boolean;
    readonly detail: string;
  };
}

/** Write a file exclusively through one no-follow descriptor and return its identity row. */
function writeFileExclusive(
  root: string,
  relativePath: string,
  bytes: Buffer,
): { readonly digest: string; readonly row: Omit<ElgEr0IdentityRow, 'relativePath'> } {
  const absolute = resolve(root, relativePath);
  const fd = openCreateExclusiveNoFollow(absolute);
  try {
    writeSync(fd, bytes, 0, bytes.length, 0);
    fsyncFd(fd, absolute);
    const stat = fstatSync(fd, { bigint: true });
    const readBack = readAllFromFd(fd, Number(stat.size));
    if (readBack.length !== bytes.length) {
      throw new ElgEr0PathViolationError(
        'short_write',
        absolute,
        `the read-back carries ${readBack.length} bytes instead of ${bytes.length}`,
      );
    }
    // The descriptor must still refer to the object the path refers to: a path that was
    // replaced between the creation and the read-back fails closed.
    assertDescriptorMatchesPath(absolute, fd, {
      dev: stat.dev,
      ino: stat.ino,
      size: stat.size,
      nlink: stat.nlink,
    });
    const fileSha256 = createHash('sha256').update(readBack).digest('hex');
    return {
      digest: fileSha256,
      row: {
        device: canonicalDecimal(stat.dev),
        inode: canonicalDecimal(stat.ino),
        byteLength: Number(stat.size),
        nlink: Number(stat.nlink),
        fileSha256,
      },
    };
  } finally {
    closeSync(fd);
  }
}

/**
 * Read the bytes of a file through one no-follow descriptor.
 *
 * The path is `lstat`ed BEFORE the descriptor is acquired and the descriptor identity is
 * compared with it: a path that is replaced between the check and the acquisition fails
 * closed.
 */
function readFileBytes(path: string): Buffer {
  const before = lstatSync(path, { bigint: true });
  const fd = openReadNoFollow(path);
  try {
    const stat = fstatSync(fd, { bigint: true });
    assertDescriptorMatchesPath(path, fd, {
      dev: before.dev,
      ino: before.ino,
      size: before.size,
      nlink: before.nlink,
    });
    return readAllFromFd(fd, Number(stat.size));
  } finally {
    closeSync(fd);
  }
}

/** The identity row of a published file, read in the BigInt domain. */
function identityRowOfPublished(path: string, relativePath: string): ElgEr0IdentityRow {
  const stat = lstatSync(path, { bigint: true });
  return {
    relativePath,
    device: canonicalDecimal(stat.dev),
    inode: canonicalDecimal(stat.ino),
    byteLength: Number(stat.size),
    nlink: Number(stat.nlink),
    fileSha256: createHash('sha256').update(readFileBytes(path)).digest('hex'),
  };
}

/**
 * Reserve the attempt.
 *
 * The reservation is EXCLUSIVE: the attempt directory is created with a non-recursive
 * `mkdir` and it must not exist. The tools never reuse an attempt and never delete an
 * interrupted one.
 */
export function reserveAttempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly reservedAt: string;
}): { stageRoot: string; attemptRoot: string; reservation: ElgEr0AttemptReservation } {
  const stageRoot = resolve(options.runsRoot, options.stageId);
  if (!existsSync(stageRoot)) {
    mkdirSync(stageRoot, { recursive: true });
  }
  const attemptRoot = resolve(stageRoot, options.attempt);
  if (existsSync(attemptRoot)) {
    throw new ElgEr0AttemptAlreadyReservedError(attemptRoot);
  }
  try {
    mkdirSync(attemptRoot);
  } catch (error) {
    throw new ElgEr0AttemptAlreadyReservedError(`${attemptRoot} (${(error as Error).message})`);
  }
  const reservation: ElgEr0AttemptReservation = {
    schemaVersion: ELG_ER0_RESERVATION_SCHEMA_VERSION,
    stageId: options.stageId,
    attempt: options.attempt,
    implementationOwner: options.implementationOwner,
    reservedAt: options.reservedAt,
    reservationRule: ELG_ER0_RESERVATION_RULE,
    appendOnlySemantics: ELG_ER0_APPEND_ONLY_SEMANTICS,
  };
  const reservationPath = resolve(attemptRoot, ELG_ER0_RESERVATION_FILE);
  const bytes = Buffer.from(`${canonicalJson(reservation)}\n`, 'utf8');
  const fd = openCreateExclusiveNoFollow(reservationPath);
  try {
    writeSync(fd, bytes, 0, bytes.length, 0);
    fsyncFd(fd, reservationPath);
  } finally {
    closeSync(fd);
  }
  fsyncDirectory(attemptRoot);
  return { stageRoot, attemptRoot, reservation };
}

/**
 * Publish the payload under the reserved attempt.
 *
 * The payload is copied from the disposable work root into a temporary directory that is a
 * new SIBLING of the final directory under the reserved attempt, so the rename is atomic
 * and stays on one device.
 */
export function publishAttempt(options: ElgEr0PublishOptions): ElgEr0PublishResult {
  const sourceRoot = options.workRootBuild.root;
  const entries = options.workRootBuild.entries;
  const treeHash = payloadTreeHash(entries);
  const sums = sha256SumsBytes(entries);

  const stageRoot = resolve(options.runsRoot, options.stageId);
  const attemptRoot = resolve(stageRoot, options.attempt);
  if (!existsSync(attemptRoot)) {
    throw new ElgEr0AttemptAlreadyReservedError(attemptRoot);
  }

  // The attempt must be FRESH: it may carry its reservation and nothing else. An attempt
  // that already carries a published directory, a temporary directory or a partial marker
  // is refused, so a DIFFERENT content hash can never publish a second attempt.
  const attemptChildren = readdirSync(attemptRoot).sort();
  const unexpectedChildren = attemptChildren.filter(
    (name) => name !== ELG_ER0_RESERVATION_FILE && name !== ELG_ER0_PARTIAL_MARKER_FILE,
  );
  if (unexpectedChildren.length > 0) {
    throw new ElgEr0AttemptAlreadyReservedError(
      `${attemptRoot} already carries ${unexpectedChildren.join(', ')}; a different content hash never publishes a second attempt`,
    );
  }
  if (attemptChildren.includes(ELG_ER0_PARTIAL_MARKER_FILE)) {
    throw new ElgEr0AttemptAlreadyReservedError(
      `${attemptRoot} already carries a partial-publish marker; the interrupted attempt is never reused`,
    );
  }

  const probe = options.hardlinkProbe;
  const enforceSingleLink = probe.linkSupported && probe.linkCountReliable;

  const tempRoot = resolve(attemptRoot, `.publish-${options.nonce}`);
  const finalRoot = resolve(attemptRoot, treeHash);

  try {
    mkdirSync(tempRoot);
    fsyncDirectory(attemptRoot);
  } catch (error) {
    throw new ElgEr0AttemptAlreadyReservedError(`${tempRoot} (${(error as Error).message})`);
  }

  try {
    if (!sameDevice(tempRoot, attemptRoot)) {
      throw new ElgEr0PathViolationError(
        'cross_device_publication',
        tempRoot,
        'the publish temporary directory does not share the device of the final directory',
      );
    }

    // ---- copy the payload and record the pre-seal identity rows -------------------------
    const identityRows: ElgEr0IdentityRow[] = [];
    for (const entry of sortPayloadEntries(entries)) {
      const source = resolve(sourceRoot, entry.relativePath);
      const target = resolve(tempRoot, entry.relativePath);
      assertNoSymlinkAncestors(tempRoot, target);
      const parentRelative = entry.relativePath.includes('/')
        ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf('/'))
        : '.';
      createDirectoriesChecked(tempRoot, parentRelative);
      assertNoSymlinkAncestors(tempRoot, target);
      const bytes = readFileBytes(source);
      const written = writeFileExclusive(tempRoot, entry.relativePath, bytes);
      assertRegularSingleLink(target, { enforceSingleLink });
      if (written.digest !== entry.fileSha256) {
        throw new ElgEr0PathViolationError(
          'payload_hash_mismatch',
          target,
          `the copied payload digest ${written.digest} is not the built digest ${entry.fileSha256}`,
        );
      }
      if (written.row.byteLength !== entry.byteLength) {
        throw new ElgEr0PathViolationError(
          'payload_size_mismatch',
          target,
          `the copied payload carries ${written.row.byteLength} bytes instead of ${entry.byteLength}`,
        );
      }
      identityRows.push({ relativePath: entry.relativePath, ...written.row });
    }
    fsyncDirectory(tempRoot);

    // ---- the sums and the seal ------------------------------------------------------------
    const sumsBytes = Buffer.from(sums, 'utf8');
    const writtenSums = writeFileExclusive(tempRoot, ELG_ER0_SUMS_FILE, sumsBytes);
    fsyncDirectory(tempRoot);

    const seal: ElgEr0CandidateSeal = {
      schemaVersion: ELG_ER0_SEAL_SCHEMA_VERSION,
      stageId: options.stageId,
      attempt: options.attempt,
      implementationOwner: options.implementationOwner,
      payloadTreeHash: treeHash,
      sha256SumsSha256: writtenSums.digest,
      payloadFileCount: entries.length,
      boundInputHashes: options.boundInputHashes,
      packageBaselineSha256: options.packageBaselineSha256,
      identityRows: [...identityRows].sort((left, right) =>
        left.relativePath.localeCompare(right.relativePath),
      ),
      hardlinkEnforced: enforceSingleLink,
      hardlinkLimitation: probe.detail,
      sealRule: ELG_ER0_SEAL_RULE,
      immutabilityDisclaimer: ELG_ER0_IMMUTABILITY_DISCLAIMER,
    };
    const sealBytes = Buffer.from(`${canonicalJson(seal)}\n`, 'utf8');
    const writtenSeal = writeFileExclusive(tempRoot, ELG_ER0_SEAL_FILE, sealBytes);
    fsyncDirectory(tempRoot);

    // ---- the atomic rename ----------------------------------------------------------------
    if (existsSync(finalRoot)) {
      throw new ElgEr0AttemptAlreadyReservedError(finalRoot);
    }
    renameSync(tempRoot, finalRoot);
    fsyncDirectory(attemptRoot);
    fsyncDirectory(stageRoot);

    // ---- the rename must preserve the object identity --------------------------------------
    for (const row of seal.identityRows) {
      const after = identityRowOfPublished(resolve(finalRoot, row.relativePath), row.relativePath);
      if (after.device !== row.device || after.inode !== row.inode) {
        throw new ElgEr0PathViolationError(
          'identity_not_preserved',
          resolve(finalRoot, row.relativePath),
          `the published file refers to device ${after.device} inode ${after.inode} instead of device ${row.device} inode ${row.inode}`,
        );
      }
      if (after.fileSha256 !== row.fileSha256 || after.byteLength !== row.byteLength) {
        throw new ElgEr0PathViolationError(
          'content_not_preserved',
          resolve(finalRoot, row.relativePath),
          'the published file does not carry the sealed content',
        );
      }
    }

    return {
      status: 'PUBLISHED',
      stageRoot,
      attemptRoot,
      publishedPath: finalRoot,
      payloadTreeHash: treeHash,
      sha256SumsSha256: seal.sha256SumsSha256,
      sealSha256: writtenSeal.digest,
      entries,
      identityRows: seal.identityRows,
      hardlinkProbe: probe,
      partialMarkerPath: null,
      detail:
        'the payload was sealed and published under the reserved attempt with an atomic same-device rename that preserved every object identity',
    };
  } catch (error) {
    if (error instanceof ElgEr0FilesystemDurabilityError) {
      const markerPath = writePartialMarker(attemptRoot, {
        stageId: options.stageId,
        attempt: options.attempt,
        nonce: options.nonce,
        operation: error.operation,
        detail: error.detail,
        payloadTreeHash: treeHash,
      });
      return {
        status: 'PARTIAL',
        stageRoot,
        attemptRoot,
        publishedPath: null,
        payloadTreeHash: treeHash,
        sha256SumsSha256: '',
        sealSha256: '',
        entries,
        identityRows: [],
        hardlinkProbe: probe,
        partialMarkerPath: markerPath,
        detail:
          'BLOCKED_FILESYSTEM_DURABILITY: the publication could not be sealed; the reservation, the temporary directory and the partial marker remain visible and are never deleted',
      };
    }
    throw error;
  }
}

/** Write the partial-publish marker and return its path. */
export function writePartialMarker(
  attemptRoot: string,
  detail: {
    readonly stageId: string;
    readonly attempt: string;
    readonly nonce: string;
    readonly operation: string;
    readonly detail: string;
    readonly payloadTreeHash: string;
  },
): string {
  const markerPath = resolve(attemptRoot, ELG_ER0_PARTIAL_MARKER_FILE);
  const marker = {
    schemaVersion: 'fams.elg-risk-frontier.er0-r1.partial-publish.v1',
    ...detail,
    rule:
      'an interrupted publication keeps its reservation, its temporary directory and this marker; the tools never auto-delete it and never reuse the attempt',
  };
  try {
    writeFileSync(markerPath, `${canonicalJson(marker)}\n`, 'utf8');
  } catch {
    /* the marker is best-effort: the reservation and the temporary directory remain the visible evidence */
  }
  return markerPath;
}
