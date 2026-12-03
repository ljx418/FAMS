/** Stage-owned streaming adaptation of frozen ER0 publication protocol. Historical code is unchanged. */
import { closeSync, existsSync, fstatSync, mkdirSync, readdirSync, renameSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { canonicalJson } from '../contract/canonical.js';
import { ElgEr0FilesystemDurabilityError, ElgEr0PathViolationError, assertDescriptorMatchesPath,
  assertNoSymlinkAncestors, assertRegularSingleLink, canonicalDecimal, createDirectoriesChecked,
  fsyncDirectory, fsyncFd, openCreateExclusiveNoFollow, sameDevice, type ElgEr0IdentityRow } from '../publication/fs-guard.js';
import { payloadTreeHash, sha256SumsBytes, sortPayloadEntries } from '../publication/hash.js';
import { ElgEr0AttemptAlreadyReservedError, writePartialMarker, ELG_ER0_RESERVATION_FILE,
  ELG_ER0_PARTIAL_MARKER_FILE, ELG_ER0_SUMS_FILE, ELG_ER0_SEAL_FILE, ELG_ER0_SEAL_SCHEMA_VERSION,
  ELG_ER0_SEAL_RULE, ELG_ER0_IMMUTABILITY_DISCLAIMER,
  type ElgEr0CandidateSeal, type ElgEr0PublishOptions, type ElgEr0PublishResult } from '../publication/publish.js';
import { phase31HashDescriptor, phase31StreamCopy, phase31StreamIdentity } from './streaming-io.js';
import { Phase31IoError } from './io.js';

/** Write a file exclusively through one no-follow descriptor and return its identity row. */
function writeFileExclusive(
  root: string,
  relativePath: string,
  bytes: Buffer,
): { readonly digest: string; readonly row: Omit<ElgEr0IdentityRow, 'relativePath'> } {
  const absolute = resolve(root, relativePath);
  const fd = openCreateExclusiveNoFollow(absolute);
  try {
    if (bytes.length > 16 * 1024 * 1024) throw new Phase31IoError('read-limit', 'publication metadata exceeds its bound');
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(fd, bytes, offset, Math.min(64 * 1024, bytes.length - offset), offset);
      if (written <= 0) throw new ElgEr0PathViolationError('short_write', absolute, 'metadata write made no progress');
      offset += written;
    }
    fsyncFd(fd, absolute);
    const stat = fstatSync(fd, { bigint: true });
    if (stat.size !== BigInt(bytes.length)) throw new ElgEr0PathViolationError('short_write', absolute, 'metadata byte length differs');
    assertDescriptorMatchesPath(absolute, fd, stat);
    const fileSha256 = phase31HashDescriptor(fd, absolute);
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

/** Physical identity after rename is recomputed using bounded fd hashing. */
function identityRowOfPublished(path: string, relativePath: string): ElgEr0IdentityRow {
  return phase31StreamIdentity(path, relativePath);
}

/**
 * Publish the payload under the reserved attempt.
 *
 * The payload is copied from the disposable work root into a temporary directory that is a
 * new SIBLING of the final directory under the reserved attempt, so the rename is atomic
 * and stays on one device.
 */
export function phase31StreamPublishAttempt(options: ElgEr0PublishOptions): ElgEr0PublishResult {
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
      const row = phase31StreamCopy(source, target, entry.relativePath);
      const written = { digest: row.fileSha256, row };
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
      identityRows.push(written.row);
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

