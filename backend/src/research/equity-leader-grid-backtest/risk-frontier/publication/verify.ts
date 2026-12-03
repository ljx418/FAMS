/**
 * ELG-ER0 — the verifier of a published attempt.
 *
 * The verifier walks the COMPLETE attempt without following links, rejects unsealed extra
 * children, recalculates every hash and reports tampering.
 *
 * The R1 amendment §1 requires more than the C0 verifier did: the verifier validates the
 * COMPLETE canonical reservation and seal against the immutable expected inputs, and it
 * refuses a malformed, extra, missing, duplicate, reordered or traversing `SHA256SUMS`.
 *
 * It never deletes anything: a parent cleanup and a recursive deletion are absent from
 * this module, and a verifier that finds a defect leaves the evidence exactly where it is.
 */

import { closeSync, existsSync, fstatSync, lstatSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

import { isValidRfc3339DateTime } from '../contract/json-schema.js';
import {
  ElgEr0IdentityRow,
  assertDescriptorMatchesPath,
  canonicalDecimal,
  openReadNoFollow,
  readAllFromFd,
} from './fs-guard.js';
import {
  ElgEr0PayloadEntry,
  compareSumsWithObserved,
  isPayloadFileName,
  parseSha256SumsStrict,
  payloadTreeHash,
} from './hash.js';
import {
  ELG_ER0_APPEND_ONLY_SEMANTICS,
  ELG_ER0_IMMUTABILITY_DISCLAIMER,
  ELG_ER0_PARTIAL_MARKER_FILE,
  ELG_ER0_RESERVATION_FILE,
  ELG_ER0_RESERVATION_RULE,
  ELG_ER0_RESERVATION_SCHEMA_VERSION,
  ELG_ER0_SEAL_FILE,
  ELG_ER0_SEAL_RULE,
  ELG_ER0_SEAL_SCHEMA_VERSION,
  ELG_ER0_SUMS_FILE,
} from './publish.js';

/** One verification check. */
export interface ElgEr0VerifyCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The immutable expectation the verifier validates an attempt against. */
export interface ElgEr0VerifyExpectation {
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  /** the exact bound-input map the seal must carry */
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  /** whether the single-link rule may be enforced on this mount */
  readonly enforceSingleLink: boolean;
  /** the exact probe result sealed by the publisher */
  readonly hardlinkLimitation: string;
}

/** The verification report of one attempt. */
export interface ElgEr0VerifyReport {
  readonly stageId: string;
  readonly attempt: string;
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly status: 'VERIFIED' | 'PARTIAL' | 'TAMPERED' | 'MISSING';
  readonly ok: boolean;
  readonly payloadTreeHash: string | null;
  readonly sha256SumsSha256: string | null;
  readonly sealSha256: string | null;
  readonly payloadFileCount: number;
  readonly checks: readonly ElgEr0VerifyCheck[];
  readonly failedCheckIds: readonly string[];
  readonly statement: string;
}

/** Walk a directory without following links and return its regular files. */
function walkFiles(root: string): { files: string[]; problems: string[] } {
  const files: string[] = [];
  const problems: string[] = [];
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) {
        problems.push(`the entry ${name} is a symbolic link`);
        continue;
      }
      if (stat.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!stat.isFile()) {
        problems.push(`the entry ${name} is not a regular file`);
        continue;
      }
      files.push(absolute);
    }
  };
  visit(root);
  return { files: files.sort(), problems };
}

/** The exact BigInt identity fields used by the verifier. */
interface VerifiedFileStat {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
}

/** Read a regular file through one no-follow descriptor whose identity stays at the path. */
function bytesNoFollow(path: string): { bytes: Buffer; stat: VerifiedFileStat } {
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
    const bytes = readAllFromFd(fd, Number(stat.size));
    // Detect replacement that occurs while the descriptor is being read as well.
    assertDescriptorMatchesPath(path, fd, {
      dev: stat.dev,
      ino: stat.ino,
      size: stat.size,
      nlink: stat.nlink,
    });
    return { bytes, stat };
  } finally {
    closeSync(fd);
  }
}

/** The digest of a file, read through one identity-checked no-follow descriptor. */
function digestNoFollow(path: string): string {
  return createHash('sha256').update(bytesNoFollow(path).bytes).digest('hex');
}

/** UTF-8 text read through the same frozen descriptor protocol. */
function textNoFollow(path: string): string {
  return bytesNoFollow(path).bytes.toString('utf8');
}

/** The identity row of a published file, read in the BigInt domain. */
function identityRowOf(path: string, relativePath: string): ElgEr0IdentityRow {
  const observed = bytesNoFollow(path);
  const stat = observed.stat;
  return {
    relativePath,
    device: canonicalDecimal(stat.dev),
    inode: canonicalDecimal(stat.ino),
    byteLength: Number(stat.size),
    nlink: Number(stat.nlink),
    fileSha256: createHash('sha256').update(observed.bytes).digest('hex'),
  };
}

/** The exact key set of an object, sorted. */
function keysOf(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).sort();
}

/** Compare two maps key by key. */
function compareMaps(
  expected: Readonly<Record<string, string>>,
  observed: unknown,
): string[] {
  const failures: string[] = [];
  if (observed === null || typeof observed !== 'object' || Array.isArray(observed)) {
    return ['the observed value is not an object'];
  }
  const observedRecord = observed as Record<string, unknown>;
  const expectedKeys = Object.keys(expected).sort();
  const observedKeys = keysOf(observed);
  for (const key of expectedKeys) {
    if (!observedKeys.includes(key)) {
      failures.push(`the bound input ${key} is missing`);
      continue;
    }
    if (observedRecord[key] !== expected[key]) {
      failures.push(`the bound input ${key} carries ${String(observedRecord[key])} instead of ${expected[key]}`);
    }
  }
  for (const key of observedKeys) {
    if (!(key in expected)) {
      failures.push(`the bound input ${key} is not part of the expected map`);
    }
  }
  return failures;
}

/**
 * Verify a published attempt.
 *
 * The verification NEVER deletes and NEVER repairs: it only observes.
 */
export function verifyPublishedAttempt(options: {
  readonly stageRoot: string;
  readonly expectation: ElgEr0VerifyExpectation;
}): ElgEr0VerifyReport {
  const expectation = options.expectation;
  const attemptRoot = resolve(options.stageRoot, expectation.attempt);
  const checks: ElgEr0VerifyCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };

  if (!existsSync(options.stageRoot)) {
    add('ER0-V-01', 'the stage root exists', false, `the stage root ${options.stageRoot} is missing`);
    return failedReport(expectation, attemptRoot, null, checks, 'MISSING');
  }
  add('ER0-V-01', 'the stage root exists', true, `the stage root ${options.stageRoot} is present`);

  if (!existsSync(attemptRoot)) {
    add('ER0-V-02', 'the attempt root exists', false, `the attempt root ${attemptRoot} is missing`);
    return failedReport(expectation, attemptRoot, null, checks, 'MISSING');
  }
  add('ER0-V-02', 'the attempt root exists', true, `the attempt root ${attemptRoot} is present`);

  const reservationPath = resolve(attemptRoot, ELG_ER0_RESERVATION_FILE);
  const reservationOk = existsSync(reservationPath);
  add(
    'ER0-V-03',
    'the attempt reservation exists',
    reservationOk,
    reservationOk
      ? `the reservation ${ELG_ER0_RESERVATION_FILE} is present`
      : `the reservation ${ELG_ER0_RESERVATION_FILE} is missing`,
  );

  const children = readdirSync(attemptRoot).sort();
  const publishedDirectories = children.filter((name) => {
    try {
      return lstatSync(resolve(attemptRoot, name)).isDirectory();
    } catch {
      return false;
    }
  });
  const temporaryDirectories = publishedDirectories.filter((name) => name.startsWith('.publish-'));
  const markerPresent = children.includes(ELG_ER0_PARTIAL_MARKER_FILE);
  const unexpectedChildren = children.filter(
    (name) =>
      name !== ELG_ER0_RESERVATION_FILE &&
      name !== ELG_ER0_PARTIAL_MARKER_FILE &&
      !publishedDirectories.includes(name),
  );
  add(
    'ER0-V-04',
    'the attempt carries no unexpected child',
    unexpectedChildren.length === 0,
    unexpectedChildren.length === 0
      ? 'the attempt carries only the reservation, the seal directory and the partial marker'
      : `the attempt carries the unexpected children ${unexpectedChildren.join(', ')}`,
  );

  if (temporaryDirectories.length > 0) {
    add(
      'ER0-V-05',
      'no temporary publication directory remains',
      false,
      `the attempt carries the temporary directories ${temporaryDirectories.join(', ')}: the publication was interrupted`,
    );
    return failedReport(expectation, attemptRoot, null, checks);
  }
  add(
    'ER0-V-05',
    'no temporary publication directory remains',
    true,
    'the attempt carries no temporary publication directory',
  );

  if (publishedDirectories.length === 0) {
    add(
      'ER0-V-06',
      'the attempt carries exactly one published directory',
      false,
      markerPresent
        ? 'the attempt carries a partial-publish marker and no published directory'
        : 'the attempt carries no published directory',
    );
    return failedReport(expectation, attemptRoot, null, checks);
  }
  if (publishedDirectories.length > 1) {
    add(
      'ER0-V-06',
      'the attempt carries exactly one published directory',
      false,
      `the attempt carries ${publishedDirectories.length} published directories`,
    );
    return failedReport(expectation, attemptRoot, null, checks);
  }
  const publishedDirectory = publishedDirectories[0]!;
  const publishedPath = resolve(attemptRoot, publishedDirectory);
  add(
    'ER0-V-06',
    'the attempt carries exactly one published directory',
    true,
    `the published directory is ${publishedDirectory}`,
  );

  const sumsPath = resolve(publishedPath, ELG_ER0_SUMS_FILE);
  const sealPath = resolve(publishedPath, ELG_ER0_SEAL_FILE);
  if (!existsSync(sumsPath) || !existsSync(sealPath)) {
    add(
      'ER0-V-07',
      'the published directory carries the sums and the seal',
      false,
      'the published directory does not carry both SHA256SUMS and candidate-seal.json',
    );
    return failedReport(expectation, attemptRoot, publishedPath, checks);
  }
  add(
    'ER0-V-07',
    'the published directory carries the sums and the seal',
    true,
    'the published directory carries SHA256SUMS and candidate-seal.json',
  );

  const walked = walkFiles(publishedPath);
  add(
    'ER0-V-08',
    'the published directory carries no link and no non-regular file',
    walked.problems.length === 0,
    walked.problems.length === 0
      ? 'every published entry is a regular file'
      : walked.problems.join('; '),
  );

  // ---- the canonical sums -------------------------------------------------------------------
  const sumsContent = textNoFollow(sumsPath);
  const parsedSums = parseSha256SumsStrict(sumsContent);
  add(
    'ER0-V-09',
    'the SHA256SUMS file is canonical, sorted, unique, relative and traversal-free',
    parsedSums.ok,
    parsedSums.ok
      ? `the sums file parses into ${parsedSums.entries.length} canonical entries`
      : parsedSums.failures.join('; '),
  );

  const observed: ElgEr0PayloadEntry[] = walked.files
    .map((absolute) => ({
      relativePath: absolute.slice(publishedPath.length + 1),
      byteLength: Number(lstatSync(absolute, { bigint: true }).size),
      fileSha256: digestNoFollow(absolute),
    }))
    .filter((entry) => isPayloadFileName(entry.relativePath))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  const setFailures = compareSumsWithObserved(parsedSums.entries, observed);
  add(
    'ER0-V-10',
    'the payload file set is exactly the sealed set',
    setFailures.length === 0,
    setFailures.length === 0
      ? `the ${observed.length} payload files match SHA256SUMS exactly`
      : setFailures.join('; '),
  );

  const recomputedTreeHash = payloadTreeHash(observed);
  const seal = JSON.parse(textNoFollow(sealPath)) as Record<string, unknown>;
  const sealTreeHashOk = seal['payloadTreeHash'] === recomputedTreeHash;
  add(
    'ER0-V-11',
    'the payload tree hash recomputes to the sealed value',
    sealTreeHashOk,
    sealTreeHashOk
      ? `the payload tree hash recomputes to ${recomputedTreeHash}`
      : `the sealed payload tree hash is ${String(seal['payloadTreeHash'])} but the recomputed value is ${recomputedTreeHash}`,
  );

  const directoryNameOk = publishedDirectory === recomputedTreeHash;
  add(
    'ER0-V-12',
    'the published directory is named by its payload tree hash',
    directoryNameOk,
    directoryNameOk
      ? `the published directory ${publishedDirectory} matches the payload tree hash`
      : `the published directory ${publishedDirectory} does not match the payload tree hash ${recomputedTreeHash}`,
  );

  const sumsSha256 = digestNoFollow(sumsPath);
  const sealSumsOk = seal['sha256SumsSha256'] === sumsSha256;
  add(
    'ER0-V-13',
    'the seal carries the digest of the sums',
    sealSumsOk,
    sealSumsOk
      ? `the seal carries the SHA256SUMS digest ${sumsSha256}`
      : `the seal carries ${String(seal['sha256SumsSha256'])} but the sums digest is ${sumsSha256}`,
  );

  const sealFileCountOk = seal['payloadFileCount'] === observed.length;
  add(
    'ER0-V-14',
    'the seal carries the payload file count',
    sealFileCountOk,
    sealFileCountOk
      ? `the seal carries the payload file count ${observed.length}`
      : `the seal carries ${String(seal['payloadFileCount'])} but ${observed.length} payload files were observed`,
  );

  // ---- the canonical reservation -----------------------------------------------------------
  const reservation = JSON.parse(textNoFollow(reservationPath)) as Record<string, unknown>;
  const reservationFailures: string[] = [];
  const expectedReservationKeys = [
    'appendOnlySemantics',
    'attempt',
    'implementationOwner',
    'reservedAt',
    'reservationRule',
    'schemaVersion',
    'stageId',
  ];
  const reservationKeys = keysOf(reservation);
  for (const key of expectedReservationKeys) {
    if (!reservationKeys.includes(key)) reservationFailures.push(`the reservation field ${key} is missing`);
  }
  for (const key of reservationKeys) {
    if (!expectedReservationKeys.includes(key)) {
      reservationFailures.push(`the reservation carries the unknown field ${key}`);
    }
  }
  if (reservation['schemaVersion'] !== ELG_ER0_RESERVATION_SCHEMA_VERSION) {
    reservationFailures.push(`the reservation schema version is ${String(reservation['schemaVersion'])}`);
  }
  if (reservation['stageId'] !== expectation.stageId) {
    reservationFailures.push(`the reservation stage is ${String(reservation['stageId'])}`);
  }
  if (reservation['attempt'] !== expectation.attempt) {
    reservationFailures.push(`the reservation attempt is ${String(reservation['attempt'])}`);
  }
  if (reservation['implementationOwner'] !== expectation.implementationOwner) {
    reservationFailures.push(`the reservation owner is ${String(reservation['implementationOwner'])}`);
  }
  if (reservation['reservationRule'] !== ELG_ER0_RESERVATION_RULE) {
    reservationFailures.push('the reservation rule is not the frozen rule');
  }
  if (reservation['appendOnlySemantics'] !== ELG_ER0_APPEND_ONLY_SEMANTICS) {
    reservationFailures.push('the append-only semantics are not the frozen statement');
  }
  const reservedAt = reservation['reservedAt'];
  if (typeof reservedAt !== 'string' || !isValidRfc3339DateTime(reservedAt)) {
    reservationFailures.push(`the reservedAt ${JSON.stringify(reservedAt)} is not a strict date-time`);
  }
  add(
    'ER0-V-15',
    'the reservation is canonical and matches the expected stage, attempt, owner and rules',
    reservationFailures.length === 0,
    reservationFailures.length === 0
      ? 'the reservation carries the exact frozen fields and no unknown field'
      : reservationFailures.join('; '),
  );

  // ---- the canonical seal -------------------------------------------------------------------
  const sealFailures: string[] = [];
  const expectedSealKeys = [
    'attempt',
    'boundInputHashes',
    'hardlinkEnforced',
    'hardlinkLimitation',
    'identityRows',
    'implementationOwner',
    'immutabilityDisclaimer',
    'packageBaselineSha256',
    'payloadFileCount',
    'payloadTreeHash',
    'schemaVersion',
    'sealRule',
    'sha256SumsSha256',
    'stageId',
  ];
  const sealKeys = keysOf(seal);
  for (const key of expectedSealKeys) {
    if (!sealKeys.includes(key)) sealFailures.push(`the seal field ${key} is missing`);
  }
  for (const key of sealKeys) {
    if (!expectedSealKeys.includes(key)) sealFailures.push(`the seal carries the unknown field ${key}`);
  }
  if (seal['schemaVersion'] !== ELG_ER0_SEAL_SCHEMA_VERSION) {
    sealFailures.push(`the seal schema version is ${String(seal['schemaVersion'])}`);
  }
  if (seal['stageId'] !== expectation.stageId) {
    sealFailures.push(`the seal stage is ${String(seal['stageId'])}`);
  }
  if (seal['attempt'] !== expectation.attempt) {
    sealFailures.push(`the seal attempt is ${String(seal['attempt'])}`);
  }
  if (seal['implementationOwner'] !== expectation.implementationOwner) {
    sealFailures.push(`the seal owner is ${String(seal['implementationOwner'])}`);
  }
  if (seal['sealRule'] !== ELG_ER0_SEAL_RULE) {
    sealFailures.push('the seal rule is not the frozen rule');
  }
  if (seal['immutabilityDisclaimer'] !== ELG_ER0_IMMUTABILITY_DISCLAIMER) {
    sealFailures.push('the immutability disclaimer is not the frozen statement');
  }
  if (seal['hardlinkEnforced'] !== expectation.enforceSingleLink) {
    sealFailures.push(
      `the seal hardlinkEnforced value is ${String(seal['hardlinkEnforced'])} instead of ${String(expectation.enforceSingleLink)}`,
    );
  }
  if (seal['hardlinkLimitation'] !== expectation.hardlinkLimitation) {
    sealFailures.push('the seal hardlink limitation is not the exact observed probe result');
  }
  add(
    'ER0-V-16',
    'the seal is canonical and matches the expected stage, attempt, owner and rules',
    sealFailures.length === 0,
    sealFailures.length === 0
      ? 'the seal carries the exact frozen fields and no unknown field'
      : sealFailures.join('; '),
  );

  const boundInputFailures = compareMaps(expectation.boundInputHashes, seal['boundInputHashes']);
  add(
    'ER0-V-17',
    'the seal carries the exact bound input map',
    boundInputFailures.length === 0,
    boundInputFailures.length === 0
      ? `the seal carries the exact bound input map of ${Object.keys(expectation.boundInputHashes).length} entries`
      : boundInputFailures.join('; '),
  );

  const packageBaselineOk = seal['packageBaselineSha256'] === expectation.packageBaselineSha256;
  add(
    'ER0-V-18',
    'the seal carries the exact package baseline',
    packageBaselineOk,
    packageBaselineOk
      ? `the seal carries the package baseline ${expectation.packageBaselineSha256}`
      : `the seal carries ${String(seal['packageBaselineSha256'])} instead of ${expectation.packageBaselineSha256}`,
  );

  // ---- the sealed identity rows --------------------------------------------------------------
  const identityFailures: string[] = [];
  const sealedRows = Array.isArray(seal['identityRows'])
    ? (seal['identityRows'] as ElgEr0IdentityRow[])
    : [];
  if (sealedRows.length !== observed.length) {
    identityFailures.push(
      `the seal carries ${sealedRows.length} identity rows for ${observed.length} payload files`,
    );
  }
  const observedPaths = observed.map((entry) => entry.relativePath);
  const sealedPaths = sealedRows.map((row) =>
    typeof row?.relativePath === 'string' ? row.relativePath : '',
  );
  if (JSON.stringify(sealedPaths) !== JSON.stringify(observedPaths)) {
    identityFailures.push(
      'the sealed identity-row path set is not the exact sorted payload path set',
    );
  }
  const expectedIdentityKeys = [
    'byteLength',
    'device',
    'fileSha256',
    'inode',
    'nlink',
    'relativePath',
  ];
  for (const row of sealedRows) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      identityFailures.push('a sealed identity row is not an object');
      continue;
    }
    if (JSON.stringify(keysOf(row)) !== JSON.stringify(expectedIdentityKeys)) {
      identityFailures.push(`the sealed identity row ${String(row.relativePath)} has a non-canonical key set`);
      continue;
    }
    if (
      typeof row.relativePath !== 'string' ||
      !observedPaths.includes(row.relativePath) ||
      typeof row.device !== 'string' ||
      !/^(0|[1-9][0-9]*)$/u.test(row.device) ||
      typeof row.inode !== 'string' ||
      !/^(0|[1-9][0-9]*)$/u.test(row.inode) ||
      !Number.isSafeInteger(row.byteLength) ||
      row.byteLength < 0 ||
      !Number.isSafeInteger(row.nlink) ||
      row.nlink < 1 ||
      typeof row.fileSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(row.fileSha256)
    ) {
      identityFailures.push(`the sealed identity row ${String(row.relativePath)} is malformed`);
      continue;
    }
    const absolute = resolve(publishedPath, row.relativePath);
    if (!existsSync(absolute)) {
      identityFailures.push(`the sealed file ${row.relativePath} is missing`);
      continue;
    }
    const current = identityRowOf(absolute, row.relativePath);
    if (current.device !== row.device) {
      identityFailures.push(`the device of ${row.relativePath} is ${current.device} instead of ${row.device}`);
    }
    if (current.inode !== row.inode) {
      identityFailures.push(`the inode of ${row.relativePath} is ${current.inode} instead of ${row.inode}`);
    }
    if (current.byteLength !== row.byteLength) {
      identityFailures.push(`the size of ${row.relativePath} is ${current.byteLength} instead of ${row.byteLength}`);
    }
    if (current.nlink !== row.nlink) {
      identityFailures.push(`the link count of ${row.relativePath} is ${current.nlink} instead of ${row.nlink}`);
    }
    if (current.fileSha256 !== row.fileSha256) {
      identityFailures.push(`the digest of ${row.relativePath} changed`);
    }
  }
  add(
    'ER0-V-19',
    'the sealed identity rows still describe the published objects',
    identityFailures.length === 0,
    identityFailures.length === 0
      ? `the ${sealedRows.length} sealed identity rows still hold`
      : identityFailures.join('; '),
  );

  const linkFailures: string[] = [];
  if (expectation.enforceSingleLink) {
    const protectedFiles = [...walked.files, reservationPath];
    for (const absolute of protectedFiles) {
      if (!existsSync(absolute)) continue;
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.nlink !== 1n) {
        linkFailures.push(`the publication file ${absolute} carries ${stat.nlink} links`);
      }
    }
  }
  add(
    'ER0-V-20',
    'every published payload file carries a single link',
    linkFailures.length === 0,
    linkFailures.length === 0
      ? expectation.enforceSingleLink
        ? 'every reservation, payload and publication-metadata file carries exactly one link'
        : 'the mount does not report a reliable link count; no hardlink protection is claimed'
      : linkFailures.join('; '),
  );

  const ok = checks.every((check) => check.ok);
  const status = ok ? 'VERIFIED' : markerPresent ? 'PARTIAL' : 'TAMPERED';
  return {
    stageId: expectation.stageId,
    attempt: expectation.attempt,
    attemptRoot,
    publishedPath,
    status,
    ok,
    payloadTreeHash: recomputedTreeHash,
    sha256SumsSha256: sumsSha256,
    sealSha256: digestNoFollow(sealPath),
    payloadFileCount: observed.length,
    checks,
    failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
    statement:
      'the verifier walks the complete attempt without following links, validates the complete canonical reservation and seal against the immutable expected inputs, rejects unsealed extra children and recalculates every hash; it never deletes and never repairs',
  };
}

/** Build a failed report for an attempt that could not be walked completely. */
function failedReport(
  expectation: ElgEr0VerifyExpectation,
  attemptRoot: string,
  publishedPath: string | null,
  checks: readonly ElgEr0VerifyCheck[],
  status: 'PARTIAL' | 'TAMPERED' | 'MISSING' = 'TAMPERED',
): ElgEr0VerifyReport {
  return {
    stageId: expectation.stageId,
    attempt: expectation.attempt,
    attemptRoot,
    publishedPath,
    status,
    ok: false,
    payloadTreeHash: null,
    sha256SumsSha256: null,
    sealSha256: null,
    payloadFileCount: 0,
    checks,
    failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
    statement:
      'the attempt could not be verified; the evidence is left exactly where it is and nothing is deleted',
  };
}
