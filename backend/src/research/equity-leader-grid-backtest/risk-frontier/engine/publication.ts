/**
 * ELG-E1 — the append-only publication boundary of the E1 candidate.
 *
 * The PRIMITIVES are imported READ-ONLY from the accepted ER0 publication namespace: the
 * filesystem guard (the no-follow, the exclusive creation, the BigInt identities, the
 * `fsync` and the same-device check) and the content hash (the payload tree hash and the
 * canonical `SHA256SUMS`). They are not duplicated here.
 *
 * The E1 layer adds the E1 reservation, the E1 seal — which carries the engine source
 * tree hash, the engine contract digest and the fixture identities — and the E1 verifier
 * that validates them against the immutable expectation.
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { resolve } from 'node:path';

import {
  ElgEr0FilesystemDurabilityError,
  ElgEr0IdentityRow,
  ElgEr0PathViolationError,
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
} from '../publication/fs-guard.js';
import {
  ElgEr0PayloadEntry,
  compareSumsWithObserved,
  isPayloadFileName,
  parseSha256SumsStrict,
  payloadTreeHash,
  sha256SumsBytes,
  sortPayloadEntries,
} from '../publication/hash.js';
import { ElgE1Authority } from './types.js';

/** The name of the attempt reservation file. */
export const ELG_E1_RESERVATION_FILE = 'ATTEMPT_RESERVATION.json';
/** The name of the seal file. */
export const ELG_E1_SEAL_FILE = 'candidate-seal.json';
/** The name of the sums file. */
export const ELG_E1_SUMS_FILE = 'SHA256SUMS';
/** The name of the partial-publish marker. */
export const ELG_E1_PARTIAL_MARKER_FILE = 'PARTIAL_PUBLISH.json';

/** The schema version of the E1 reservation. */
export const ELG_E1_RESERVATION_SCHEMA_VERSION = 'fams.elg-e1.reservation.v1';
/** The schema version of the E1 seal. */
export const ELG_E1_SEAL_SCHEMA_VERSION = 'fams.elg-e1.seal.v1';

/** The exact reservation rule. */
export const ELG_E1_RESERVATION_RULE =
  'the attempt directory is created with an exclusive non-recursive mkdir; if it exists for any reason the publication refuses, so a different content hash never publishes a second attempt';
/** The exact append-only semantics. */
export const ELG_E1_APPEND_ONLY_SEMANTICS =
  'the E1 tools refuse overwrite and reuse and the seal detects later tampering; the filesystem does not provide OS-level immutable files and no such claim is made';
/** The exact seal rule. */
export const ELG_E1_SEAL_RULE =
  'the seal covers the payload tree hash, the SHA256SUMS digest, the bound input hashes, the engine source tree hash, the engine contract digest, the fixture identities and the pre-seal identity rows; the payload tree hash excludes the reservation, the sums and the seal, so the seal never hashes itself';
/** The exact immutability disclaimer. */
export const ELG_E1_IMMUTABILITY_DISCLAIMER =
  'the tools enforce append-only semantics and the seal detects later tampering; the filesystem does not provide OS-level immutable files and no external process is claimed to be unable to delete these bytes';

/** The E1 attempt reservation. */
export interface ElgE1Reservation {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly implementationWindow: string;
  /** the FULL authority of the attempt */
  readonly authority: ElgE1Authority;
  readonly reservedAt: string;
  readonly reservationRule: string;
  readonly appendOnlySemantics: string;
}

/** The E1 candidate seal. */
export interface ElgE1Seal {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly payloadFileCount: number;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  /**
   * The AUTHORIZED package baseline of the attempt.
   *
   * R1 (review 41 F1): this is the ORIGINAL activation whole-package baseline of the
   * checkpoint. It is the authority input and it never changes with the attempt. The
   * explicitly derived REDUCED digest is recorded ADDITIONALLY and never replaces it.
   */
  readonly packageBaselineSha256: string;
  /** the explicitly derived reduced package digest, recorded in addition to the authority */
  readonly packageReducedDigestSha256: string;
  /** the FULL authority of the attempt */
  readonly authority: ElgE1Authority;
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly fixtureIds: readonly string[];
  readonly identityRows: readonly ElgEr0IdentityRow[];
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly sealRule: string;
  readonly immutabilityDisclaimer: string;
}

/** The refusal of a second publication of the same attempt. */
export class ElgE1AttemptAlreadyReservedError extends Error {
  constructor(readonly attemptRoot: string) {
    super(`ELG_E1_ATTEMPT_ALREADY_RESERVED: ${attemptRoot} already exists; a different content hash never creates a second attempt`);
    this.name = 'ElgE1AttemptAlreadyReservedError';
  }
}

/** The result of a publication. */
export interface ElgE1PublishResult {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly entries: readonly ElgEr0PayloadEntry[];
  readonly identityRows: readonly ElgEr0IdentityRow[];
  readonly partialMarkerPath: string | null;
  readonly detail: string;
}

/** Write a file exclusively through one no-follow descriptor. */
function writeFileExclusive(
  root: string,
  relativePath: string,
  bytes: Buffer,
): { readonly digest: string; readonly row: Omit<ElgEr0IdentityRow, 'relativePath'> } {
  const absolute = resolve(root, relativePath);
  const fd = openCreateExclusiveNoFollow(absolute);
  try {
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written, written);
    }
    fsyncFd(fd, absolute);
    const stat = fstatSync(fd, { bigint: true });
    const readBack = readAllFromFd(fd, Number(stat.size));
    const digest = createHash('sha256').update(readBack).digest('hex');
    return {
      digest,
      row: {
        device: canonicalDecimal(stat.dev),
        inode: canonicalDecimal(stat.ino),
        byteLength: Number(stat.size),
        nlink: Number(stat.nlink),
        fileSha256: digest,
      },
    };
  } finally {
    closeSync(fd);
  }
}

/** Reserve the E1 attempt. */
export function reserveE1Attempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly implementationWindow: string;
  readonly authority: ElgE1Authority;
  readonly reservedAt: string;
}): { readonly attemptRoot: string; readonly reservation: ElgE1Reservation } {
  const stageRoot = resolve(options.runsRoot, options.stageId);
  if (!existsSync(stageRoot)) {
    mkdirSync(stageRoot, { recursive: true });
  }
  const attemptRoot = resolve(stageRoot, options.attempt);
  if (existsSync(attemptRoot)) {
    throw new ElgE1AttemptAlreadyReservedError(attemptRoot);
  }
  try {
    mkdirSync(attemptRoot);
  } catch (error) {
    throw new ElgE1AttemptAlreadyReservedError(`${attemptRoot} (${(error as Error).message})`);
  }
  const reservation: ElgE1Reservation = {
    schemaVersion: ELG_E1_RESERVATION_SCHEMA_VERSION,
    stageId: options.stageId,
    attempt: options.attempt,
    implementationOwner: options.implementationOwner,
    implementationWindow: options.implementationWindow,
    authority: options.authority,
    reservedAt: options.reservedAt,
    reservationRule: ELG_E1_RESERVATION_RULE,
    appendOnlySemantics: ELG_E1_APPEND_ONLY_SEMANTICS,
  };
  writeFileExclusive(attemptRoot, ELG_E1_RESERVATION_FILE, Buffer.from(`${JSON.stringify(reservation)}\n`, 'utf8'));
  fsyncDirectory(attemptRoot);
  return { attemptRoot, reservation };
}

/** Publish the E1 payload under the reserved attempt. */
export function publishE1Attempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly payloadRoot: string;
  readonly payloadFiles: readonly { readonly relativePath: string; readonly bytes: Buffer }[];
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly packageReducedDigestSha256: string;
  readonly authority: ElgE1Authority;
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly fixtureIds: readonly string[];
  readonly nonce: string;
  readonly reservedAt: string;
  readonly hardlinkProbe: {
    readonly linkSupported: boolean;
    readonly linkCountReliable: boolean;
    readonly detail: string;
  };
}): ElgE1PublishResult {
  const stageRoot = resolve(options.runsRoot, options.stageId);
  const attemptRoot = resolve(stageRoot, options.attempt);
  if (!existsSync(attemptRoot)) {
    throw new ElgE1AttemptAlreadyReservedError(attemptRoot);
  }
  const attemptChildren = readdirSync(attemptRoot).sort();
  const unexpected = attemptChildren.filter(
    (name) => name !== ELG_E1_RESERVATION_FILE && name !== ELG_E1_PARTIAL_MARKER_FILE,
  );
  if (unexpected.length > 0) {
    throw new ElgE1AttemptAlreadyReservedError(
      `${attemptRoot} already carries ${unexpected.join(', ')}; a different content hash never publishes a second attempt`,
    );
  }

  const entries: ElgEr0PayloadEntry[] = options.payloadFiles.map((file) => ({
    relativePath: file.relativePath,
    byteLength: file.bytes.length,
    fileSha256: createHash('sha256').update(file.bytes).digest('hex'),
  }));
  const treeHash = payloadTreeHash(entries);
  const enforceSingleLink = options.hardlinkProbe.linkSupported && options.hardlinkProbe.linkCountReliable;
  const tempRoot = resolve(attemptRoot, `.publish-${options.nonce}`);
  const finalRoot = resolve(attemptRoot, treeHash);

  try {
    mkdirSync(tempRoot);
    fsyncDirectory(attemptRoot);
  } catch (error) {
    throw new ElgE1AttemptAlreadyReservedError(`${tempRoot} (${(error as Error).message})`);
  }

  try {
    if (!sameDevice(tempRoot, attemptRoot)) {
      throw new ElgEr0PathViolationError(
        'cross_device_publication',
        tempRoot,
        'the publish temporary directory does not share the device of the final directory',
      );
    }
    const identityRows: ElgEr0IdentityRow[] = [];
    for (const file of sortPayloadEntries(entries)) {
      const target = resolve(tempRoot, file.relativePath);
      assertNoSymlinkAncestors(tempRoot, target);
      const parentRelative = file.relativePath.includes('/')
        ? file.relativePath.slice(0, file.relativePath.lastIndexOf('/'))
        : '.';
      createDirectoriesChecked(tempRoot, parentRelative);
      assertNoSymlinkAncestors(tempRoot, target);
      const written = writeFileExclusive(tempRoot, file.relativePath, options.payloadFiles.find((entry) => entry.relativePath === file.relativePath)!.bytes);
      assertRegularSingleLink(target, { enforceSingleLink });
      if (written.digest !== file.fileSha256) {
        throw new ElgEr0PathViolationError(
          'payload_hash_mismatch',
          target,
          `the copied payload digest ${written.digest} is not the built digest ${file.fileSha256}`,
        );
      }
      identityRows.push({ relativePath: file.relativePath, ...written.row });
    }
    fsyncDirectory(tempRoot);

    const sumsBytes = Buffer.from(sha256SumsBytes(entries), 'utf8');
    const writtenSums = writeFileExclusive(tempRoot, ELG_E1_SUMS_FILE, sumsBytes);
    fsyncDirectory(tempRoot);

    const seal: ElgE1Seal = {
      schemaVersion: ELG_E1_SEAL_SCHEMA_VERSION,
      stageId: options.stageId,
      attempt: options.attempt,
      implementationOwner: options.implementationOwner,
      payloadTreeHash: treeHash,
      sha256SumsSha256: writtenSums.digest,
      payloadFileCount: entries.length,
      boundInputHashes: options.boundInputHashes,
      packageBaselineSha256: options.packageBaselineSha256,
      packageReducedDigestSha256: options.packageReducedDigestSha256,
      authority: options.authority,
      engineSourceTreeSha256: options.engineSourceTreeSha256,
      engineContractSha256: options.engineContractSha256,
      fixtureIds: [...options.fixtureIds],
      identityRows: [...identityRows].sort((left, right) =>
        left.relativePath.localeCompare(right.relativePath),
      ),
      hardlinkEnforced: enforceSingleLink,
      hardlinkLimitation: options.hardlinkProbe.detail,
      sealRule: ELG_E1_SEAL_RULE,
      immutabilityDisclaimer: ELG_E1_IMMUTABILITY_DISCLAIMER,
    };
    const sealBytes = Buffer.from(`${JSON.stringify(seal)}\n`, 'utf8');
    const writtenSeal = writeFileExclusive(tempRoot, ELG_E1_SEAL_FILE, sealBytes);
    fsyncDirectory(tempRoot);

    if (existsSync(finalRoot)) {
      throw new ElgE1AttemptAlreadyReservedError(finalRoot);
    }
    renameSync(tempRoot, finalRoot);
    fsyncDirectory(attemptRoot);
    fsyncDirectory(stageRoot);

    for (const row of seal.identityRows) {
      const absolute = resolve(finalRoot, row.relativePath);
      const stat = lstatSync(absolute, { bigint: true });
      if (canonicalDecimal(stat.dev) !== row.device || canonicalDecimal(stat.ino) !== row.inode) {
        throw new ElgEr0PathViolationError(
          'identity_not_preserved',
          absolute,
          'the published file does not refer to the sealed object',
        );
      }
    }

    return {
      status: 'PUBLISHED',
      attemptRoot,
      publishedPath: finalRoot,
      payloadTreeHash: treeHash,
      sha256SumsSha256: seal.sha256SumsSha256,
      sealSha256: writtenSeal.digest,
      entries,
      identityRows: seal.identityRows,
      partialMarkerPath: null,
      detail:
        'the payload was sealed and published under the reserved attempt with an atomic same-device rename that preserved every object identity',
    };
  } catch (error) {
    if (error instanceof ElgEr0FilesystemDurabilityError) {
      const markerPath = resolve(attemptRoot, ELG_E1_PARTIAL_MARKER_FILE);
      try {
        writeFileSync(
          markerPath,
          `${JSON.stringify({
            schemaVersion: 'fams.elg-e1.partial-publish.v1',
            stageId: options.stageId,
            attempt: options.attempt,
            nonce: options.nonce,
            operation: error.operation,
            detail: error.detail,
            payloadTreeHash: treeHash,
            rule: 'an interrupted publication keeps its reservation, its temporary directory and this marker; the tools never auto-delete it and never reuse the attempt',
          })}\n`,
          'utf8',
        );
      } catch {
        /* the reservation and the temporary directory remain the visible evidence */
      }
      return {
        status: 'PARTIAL',
        attemptRoot,
        publishedPath: null,
        payloadTreeHash: treeHash,
        sha256SumsSha256: '',
        sealSha256: '',
        entries,
        identityRows: [],
        partialMarkerPath: markerPath,
        detail:
          'BLOCKED_FILESYSTEM_DURABILITY: the publication could not be sealed; the reservation, the temporary directory and the partial marker remain visible and are never deleted',
      };
    }
    throw error;
  }
}

/** One verification check. */
export interface ElgE1VerifyCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The E1 verification report. */
export interface ElgE1VerifyReport {
  readonly ok: boolean;
  readonly status: 'VERIFIED' | 'PARTIAL' | 'TAMPERED' | 'MISSING' | 'DEFECTIVE_CANDIDATE';
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string | null;
  readonly sha256SumsSha256: string | null;
  readonly sealSha256: string | null;
  readonly payloadFileCount: number;
  readonly checks: readonly ElgE1VerifyCheck[];
  readonly failedCheckIds: readonly string[];
  /** the drift between the sealed engine source and the CURRENT engine source */
  readonly sourceDrift: {
    readonly sealedEngineSourceTreeSha256: string;
    readonly currentEngineSourceTreeSha256: string;
    readonly drifted: boolean;
  };
}

/** The immutable expectation of the E1 verification. */
export interface ElgE1VerifyExpectation {
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly packageReducedDigestSha256: string;
  /** the FULL authority of the attempt that is verified */
  readonly authority: ElgE1Authority;
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly fixtureIds: readonly string[];
  readonly enforceSingleLink: boolean;
}

/** Verify a published E1 attempt. */
export function verifyE1Attempt(options: {
  readonly stageRoot: string;
  readonly expectation: ElgE1VerifyExpectation;
}): ElgE1VerifyReport {
  const expectation = options.expectation;
  const attemptRoot = resolve(options.stageRoot, expectation.attempt);
  const checks: ElgE1VerifyCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };
  const sourceDrift = {
    sealedEngineSourceTreeSha256: 'UNKNOWN',
    currentEngineSourceTreeSha256: expectation.engineSourceTreeSha256,
    drifted: false,
  };
  const finish = (
    ok: boolean,
    status: ElgE1VerifyReport['status'],
    publishedPath: string | null,
    payloadTreeHash: string | null,
    sumsSha: string | null,
    sealSha: string | null,
    fileCount: number,
  ): ElgE1VerifyReport => ({
    ok,
    status,
    attemptRoot,
    publishedPath,
    payloadTreeHash,
    sha256SumsSha256: sumsSha,
    sealSha256: sealSha,
    payloadFileCount: fileCount,
    checks,
    failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
    sourceDrift,
  });

  if (!existsSync(options.stageRoot)) {
    add('ER0-E1-V01', 'the stage root exists', false, `the stage root ${options.stageRoot} is missing`);
    return finish(false, 'MISSING', null, null, null, null, 0);
  }
  add('ER0-E1-V01', 'the stage root exists', true, `the stage root ${options.stageRoot} is present`);
  if (!existsSync(attemptRoot)) {
    add('ER0-E1-V02', 'the attempt root exists', false, `the attempt root ${attemptRoot} is missing`);
    return finish(false, 'MISSING', null, null, null, null, 0);
  }
  add('ER0-E1-V02', 'the attempt root exists', true, `the attempt root ${attemptRoot} is present`);

  const children = readdirSync(attemptRoot).sort();
  const directories = children.filter((name) => {
    try {
      return lstatSync(resolve(attemptRoot, name)).isDirectory();
    } catch {
      return false;
    }
  });
  const unexpected = children.filter(
    (name) =>
      name !== ELG_E1_RESERVATION_FILE &&
      name !== ELG_E1_PARTIAL_MARKER_FILE &&
      !directories.includes(name),
  );
  add(
    'ER0-E1-V03',
    'the attempt carries no unexpected child',
    unexpected.length === 0,
    unexpected.length === 0 ? 'the attempt carries only the reservation and the published directory' : `the unexpected children are ${unexpected.join(', ')}`,
  );
  const temporary = directories.filter((name) => name.startsWith('.publish-'));
  add(
    'ER0-E1-V04',
    'no temporary publication directory remains',
    temporary.length === 0,
    temporary.length === 0 ? 'no temporary directory remains' : `the temporary directories are ${temporary.join(', ')}`,
  );
  if (directories.length !== 1) {
    add(
      'ER0-E1-V05',
      'the attempt carries exactly one published directory',
      false,
      `the attempt carries ${directories.length} published directories`,
    );
    return finish(false, 'TAMPERED', null, null, null, null, 0);
  }
  const publishedDirectory = directories[0]!;
  const publishedPath = resolve(attemptRoot, publishedDirectory);
  add(
    'ER0-E1-V05',
    'the attempt carries exactly one published directory',
    true,
    `the published directory is ${publishedDirectory}`,
  );

  const sumsPath = resolve(publishedPath, ELG_E1_SUMS_FILE);
  const sealPath = resolve(publishedPath, ELG_E1_SEAL_FILE);
  if (!existsSync(sumsPath) || !existsSync(sealPath)) {
    add(
      'ER0-E1-V06',
      'the published directory carries the sums and the seal',
      false,
      'the published directory does not carry both SHA256SUMS and candidate-seal.json',
    );
    return finish(false, 'TAMPERED', publishedPath, null, null, null, 0);
  }
  add(
    'ER0-E1-V06',
    'the published directory carries the sums and the seal',
    true,
    'the published directory carries SHA256SUMS and candidate-seal.json',
  );

  const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as ElgE1Seal;
  const sumsContent = readFileSync(sumsPath, 'utf8');
  const parsed = parseSha256SumsStrict(sumsContent);
  add(
    'ER0-E1-V07',
    'the SHA256SUMS file is canonical, sorted, unique, relative and traversal-free',
    parsed.ok,
    parsed.ok ? `the sums file parses into ${parsed.entries.length} canonical entries` : parsed.failures.join('; '),
  );

  const observed: ElgEr0PayloadEntry[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) {
        add('ER0-E1-V08', 'no published entry is a link', false, `the entry ${name} is a symbolic link`);
        continue;
      }
      if (stat.isDirectory()) {
        walk(absolute);
        continue;
      }
      const relativePath = absolute.slice(publishedPath.length + 1);
      if (!isPayloadFileName(relativePath)) continue;
      const bytes = readFileSync(absolute);
      observed.push({
        relativePath,
        byteLength: bytes.length,
        fileSha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  };
  walk(publishedPath);
  const setFailures = compareSumsWithObserved(parsed.entries, observed);
  add(
    'ER0-E1-V09',
    'the payload file set is exactly the sealed set',
    setFailures.length === 0,
    setFailures.length === 0
      ? `the ${observed.length} payload files match SHA256SUMS exactly`
      : setFailures.join('; '),
  );

  const recomputed = payloadTreeHash(observed);
  const treeHashOk = recomputed === seal.payloadTreeHash;
  add(
    'ER0-E1-V10',
    'the payload tree hash recomputes to the sealed value',
    treeHashOk,
    treeHashOk ? `the payload tree hash recomputes to ${recomputed}` : `the sealed value is ${seal.payloadTreeHash} and the recomputed value is ${recomputed}`,
  );
  const directoryOk = publishedDirectory === recomputed;
  add(
    'ER0-E1-V11',
    'the published directory is named by its payload tree hash',
    directoryOk,
    directoryOk ? `the published directory ${publishedDirectory} matches the payload tree hash` : `the published directory ${publishedDirectory} does not match ${recomputed}`,
  );

  const sumsSha = createHash('sha256').update(sumsContent).digest('hex');
  add(
    'ER0-E1-V12',
    'the seal carries the digest of the sums',
    seal.sha256SumsSha256 === sumsSha,
    seal.sha256SumsSha256 === sumsSha ? `the seal carries ${sumsSha}` : `the seal carries ${seal.sha256SumsSha256} and the sums digest is ${sumsSha}`,
  );

  const identityFailures: string[] = [];
  for (const row of seal.identityRows) {
    const absolute = resolve(publishedPath, row.relativePath);
    if (!existsSync(absolute)) {
      identityFailures.push(`the sealed file ${row.relativePath} is missing`);
      continue;
    }
    const stat = lstatSync(absolute, { bigint: true });
    if (canonicalDecimal(stat.dev) !== row.device || canonicalDecimal(stat.ino) !== row.inode) {
      identityFailures.push(`the identity of ${row.relativePath} moved`);
    }
    if (Number(stat.nlink) !== row.nlink) {
      identityFailures.push(`the link count of ${row.relativePath} changed`);
    }
  }
  add(
    'ER0-E1-V13',
    'the sealed identity rows still describe the published objects',
    identityFailures.length === 0,
    identityFailures.length === 0
      ? `the ${seal.identityRows.length} sealed identity rows still hold`
      : identityFailures.slice(0, 5).join('; '),
  );

  const linkFailures: string[] = [];
  if (expectation.enforceSingleLink) {
    for (const row of seal.identityRows) {
      const absolute = resolve(publishedPath, row.relativePath);
      if (!existsSync(absolute)) continue;
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.nlink !== 1n) {
        linkFailures.push(`the payload file ${row.relativePath} carries ${stat.nlink} links`);
      }
    }
  }
  add(
    'ER0-E1-V14',
    'every published payload file carries a single link',
    linkFailures.length === 0,
    linkFailures.length === 0 ? 'every published payload file carries exactly one link' : linkFailures.join('; '),
  );

  const sealFailures: string[] = [];
  if (seal.stageId !== expectation.stageId) sealFailures.push('the seal stage differs');
  if (seal.attempt !== expectation.attempt) sealFailures.push('the seal attempt differs');
  if (seal.implementationOwner !== expectation.implementationOwner) {
    sealFailures.push('the seal owner differs');
  }
  if (seal.sealRule !== ELG_E1_SEAL_RULE) sealFailures.push('the seal rule is not the frozen rule');
  if (seal.immutabilityDisclaimer !== ELG_E1_IMMUTABILITY_DISCLAIMER) {
    sealFailures.push('the immutability disclaimer is not the frozen statement');
  }
  if (seal.packageBaselineSha256 !== expectation.packageBaselineSha256) {
    sealFailures.push('the seal package baseline differs');
  }
  if (seal.packageReducedDigestSha256 !== expectation.packageReducedDigestSha256) {
    sealFailures.push('the seal reduced package digest differs');
  }
  // F1: the seal carries the FULL authority of the REQUESTED attempt. A seal that carries
  // another attempt is never verified as this one.
  if (JSON.stringify(seal.authority) !== JSON.stringify(expectation.authority)) {
    sealFailures.push('the seal authority differs from the requested attempt authority');
  }
  if (seal.authority?.attempt !== expectation.attempt) {
    sealFailures.push('the seal authority names another attempt');
  }
  if (seal.engineContractSha256 !== expectation.engineContractSha256) {
    sealFailures.push('the seal engine contract digest differs');
  }
  if (JSON.stringify([...seal.fixtureIds].sort()) !== JSON.stringify([...expectation.fixtureIds].sort())) {
    sealFailures.push('the seal fixture identities differ');
  }
  add(
    'ER0-E1-V15',
    'the seal is canonical and matches the expected stage, attempt, owner and identities',
    sealFailures.length === 0,
    sealFailures.length === 0 ? 'the seal carries the exact frozen fields' : sealFailures.join('; '),
  );

  const boundFailures: string[] = [];
  const expectedKeys = Object.keys(expectation.boundInputHashes).sort();
  const observedKeys = Object.keys(seal.boundInputHashes).sort();
  for (const key of expectedKeys) {
    if (seal.boundInputHashes[key] !== expectation.boundInputHashes[key]) {
      boundFailures.push(`the bound input ${key} differs`);
    }
  }
  for (const key of observedKeys) {
    if (!(key in expectation.boundInputHashes)) {
      boundFailures.push(`the bound input ${key} is not part of the expected map`);
    }
  }
  add(
    'ER0-E1-V16',
    'the seal carries the exact bound input map',
    boundFailures.length === 0,
    boundFailures.length === 0
      ? `the seal carries the exact bound input map of ${expectedKeys.length} entries`
      : boundFailures.join('; '),
  );

  const reservationPath = resolve(attemptRoot, ELG_E1_RESERVATION_FILE);
  const reservationFailures: string[] = [];
  if (!existsSync(reservationPath)) {
    reservationFailures.push('the reservation is missing');
  } else {
    const reservation = JSON.parse(readFileSync(reservationPath, 'utf8')) as ElgE1Reservation;
    if (reservation.schemaVersion !== ELG_E1_RESERVATION_SCHEMA_VERSION) {
      reservationFailures.push('the reservation schema version differs');
    }
    if (reservation.stageId !== expectation.stageId) reservationFailures.push('the reservation stage differs');
    if (reservation.attempt !== expectation.attempt) reservationFailures.push('the reservation attempt differs');
    if (reservation.implementationOwner !== expectation.implementationOwner) {
      reservationFailures.push('the reservation owner differs');
    }
    if (reservation.reservationRule !== ELG_E1_RESERVATION_RULE) {
      reservationFailures.push('the reservation rule is not the frozen rule');
    }
    if (reservation.appendOnlySemantics !== ELG_E1_APPEND_ONLY_SEMANTICS) {
      reservationFailures.push('the append-only semantics are not the frozen statement');
    }
    if (JSON.stringify(reservation.authority) !== JSON.stringify(expectation.authority)) {
      reservationFailures.push('the reservation authority differs from the requested attempt authority');
    }
    if (reservation.authority?.attempt !== expectation.attempt) {
      reservationFailures.push('the reservation authority names another attempt');
    }
  }
  add(
    'ER0-E1-V17',
    'the reservation is canonical and matches the expected stage, attempt and owner',
    reservationFailures.length === 0,
    reservationFailures.length === 0 ? 'the reservation carries the exact frozen fields' : reservationFailures.join('; '),
  );

  // The source drift is REPORTED: the sealed engine source and the current engine source may
  // legitimately differ after a correction, and the difference is a review finding, not a
  // tamper of the published bytes.
  sourceDrift.sealedEngineSourceTreeSha256 = seal.engineSourceTreeSha256;
  sourceDrift.drifted = seal.engineSourceTreeSha256 !== expectation.engineSourceTreeSha256;
  const candidateVerification = ((): { ok: boolean; detail: string } => {
    const reportPath = resolve(publishedPath, 'reports/verification.json');
    if (!existsSync(reportPath)) {
      return { ok: false, detail: 'the published payload carries no independent verification report' };
    }
    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
      roots?: { root: string; fixtures: { fixtureId: string; ok: boolean }[] }[];
    };
    const failing = (report.roots ?? []).flatMap((entry) =>
      entry.fixtures
        .filter((fixture) => !fixture.ok)
        .map((fixture) => `${entry.root}/${fixture.fixtureId}`),
    );
    return {
      ok: failing.length === 0,
      detail:
        failing.length === 0
          ? 'the published candidate records no failing fixture'
          : `the published candidate records the failing fixtures ${failing.join(', ')}`,
    };
  })();
  add(
    'ER0-E1-V18',
    'the published candidate records no failing fixture in its own independent verification report',
    candidateVerification.ok,
    candidateVerification.detail,
  );

  const sealSha = createHash('sha256').update(readFileSync(sealPath)).digest('hex');
  // The INTEGRITY checks are the publication checks; the CANDIDATE check is the published
  // candidate's own independent verification. A candidate whose own evidence records a
  // failing fixture is DEFECTIVE, not tampered with.
  const integrityChecks = checks.filter((check) => check.checkId !== 'ER0-E1-V18');
  const integrityOk = integrityChecks.every((check) => check.ok);
  const ok = checks.every((check) => check.ok);
  const status: ElgE1VerifyReport['status'] = ok
    ? 'VERIFIED'
    : integrityOk
      ? 'DEFECTIVE_CANDIDATE'
      : 'TAMPERED';
  return finish(
    ok,
    status,
    publishedPath,
    recomputed,
    sumsSha,
    sealSha,
    observed.length,
  );
}

export { openReadNoFollow };
