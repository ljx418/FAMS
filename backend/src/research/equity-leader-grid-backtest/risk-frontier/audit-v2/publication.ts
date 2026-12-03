/**
 * ELG-E1V — the append-only publication protocol.
 *
 * The protocol is the frozen one of contract 53 section 8: the attempt is reserved with an
 * EXCLUSIVE reservation, the payload is written to a FRESH TEMPORARY SIBLING, it is
 * verified, the canonical `SHA256SUMS` is written, the tree is ATOMICALLY RENAMED into
 * the append-only run root and the seal is written afterwards.
 *
 * The protocol never overwrites an existing target, never renames a previous attempt and
 * never deletes evidence. An interrupted publication keeps its reservation, its temporary
 * directory and its marker.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { canonicalDigest, compareStrings, sha256OfText } from './canonical.js';
import {
  ElgE1vReservation,
  ElgE1vReservationState,
  ElgE1vSeal,
} from './contracts.js';
import {
  E1V_RESERVATION_SCHEMA,
  E1V_SEAL_SCHEMA,
  validateClosedSchema,
} from './schemas.js';

/** The file name of the attempt reservation. */
export const E1V_RESERVATION_FILE = 'ATTEMPT_RESERVATION.json';

/** The file name of the candidate seal. */
export const E1V_SEAL_FILE = 'CANDIDATE_SEAL.json';

/** The file name of the canonical sums. */
export const E1V_SUMS_FILE = 'SHA256SUMS';

/** The refusal of a second reservation of the same attempt. */
export class ElgE1vAttemptAlreadyReservedError extends Error {
  constructor(readonly attemptRoot: string) {
    super(
      `ELG_E1V_ATTEMPT_ALREADY_RESERVED: ${attemptRoot} already exists; a different content hash never creates a second attempt`,
    );
    this.name = 'ElgE1vAttemptAlreadyReservedError';
  }
}

/** One payload file. */
export interface ElgE1vPayloadFile {
  readonly relativePath: string;
  readonly bytes: Buffer;
}

/** The canonical tree hash of a payload file set. */
export function payloadTreeSha256(files: readonly ElgE1vPayloadFile[]): string {
  const rows = [...files]
    .map((file) => ({
      relativePath: file.relativePath,
      fileSha256: createHash('sha256').update(file.bytes).digest('hex'),
      byteLength: file.bytes.length,
    }))
    .sort((left, right) => compareStrings(left.relativePath, right.relativePath));
  return canonicalDigest(rows);
}

/** The canonical `SHA256SUMS` bytes of a payload file set. */
export function sha256SumsBytes(files: readonly ElgE1vPayloadFile[]): Buffer {
  const rows = [...files]
    .map((file) => ({
      relativePath: file.relativePath,
      fileSha256: createHash('sha256').update(file.bytes).digest('hex'),
    }))
    .sort((left, right) => compareStrings(left.relativePath, right.relativePath));
  return Buffer.from(
    `${rows.map((row) => `${row.fileSha256}  ${row.relativePath}`).join('\n')}\n`,
    'utf8',
  );
}

/** Write a file exclusively and prove that it is a regular single-link file. */
function writeExclusive(root: string, relativePath: string, bytes: Buffer): string {
  const absolute = resolve(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, bytes, { flag: 'wx' });
  const stat = lstatSync(absolute);
  if (!stat.isFile()) {
    throw new Error(`the published file ${relativePath} is not a regular file`);
  }
  if (stat.nlink !== 1) {
    throw new Error(`the published file ${relativePath} carries ${stat.nlink} links`);
  }
  return createHash('sha256').update(bytes).digest('hex');
}

/** Reserve the attempt exclusively. */
export function reserveAttempt(options: {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly contractSha256: string;
  readonly sourceTreeSha256: string;
  readonly nonce: string;
  readonly createdAt: string;
}): { readonly attemptRoot: string; readonly reservation: ElgE1vReservation } {
  const stageRoot = resolve(options.runsRoot, options.stageId);
  if (!existsSync(stageRoot)) mkdirSync(stageRoot, { recursive: true });
  const attemptRoot = resolve(stageRoot, options.attempt);
  if (existsSync(attemptRoot)) {
    throw new ElgE1vAttemptAlreadyReservedError(attemptRoot);
  }
  mkdirSync(attemptRoot);
  const reservation: ElgE1vReservation = {
    schemaVersion: 'fams.elg-e1v.reservation.v1',
    stageId: options.stageId,
    attempt: options.attempt,
    targetRelativePath: `${options.stageId}/${options.attempt}`,
    nonce: options.nonce,
    createdAt: options.createdAt,
    contractSha256: options.contractSha256,
    sourceTreeSha256: options.sourceTreeSha256,
    state: 'RESERVED',
  };
  writeFileSync(
    resolve(attemptRoot, E1V_RESERVATION_FILE),
    `${JSON.stringify(reservation)}\n`,
    { flag: 'wx' },
  );
  return { attemptRoot, reservation };
}

/** Update the state of an existing reservation. */
export function setReservationState(
  attemptRoot: string,
  reservation: ElgE1vReservation,
  state: ElgE1vReservationState,
): ElgE1vReservation {
  const next: ElgE1vReservation = { ...reservation, state };
  writeFileSync(
    resolve(attemptRoot, E1V_RESERVATION_FILE),
    `${JSON.stringify(next)}\n`,
    'utf8',
  );
  return next;
}

/** The result of a publication. */
export interface ElgE1vPublishResult {
  readonly attemptRoot: string;
  readonly publishedPath: string;
  readonly payloadTreeSha256: string;
  readonly sha256SumsSha256: string;
  readonly payloadFileCount: number;
  readonly totalBytes: number;
}

/**
 * Publish the payload under the reserved attempt.
 *
 * The payload is written to a fresh temporary sibling, every written file is verified
 * against its built digest, the canonical sums are written, the tree hash is recomputed
 * and the tree is renamed atomically into the attempt root.
 */
export function publishAttempt(options: {
  readonly attemptRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly payloadFiles: readonly ElgE1vPayloadFile[];
  readonly nonce: string;
}): ElgE1vPublishResult {
  const attemptRoot = resolve(options.attemptRoot);
  if (!existsSync(attemptRoot)) {
    throw new ElgE1vAttemptAlreadyReservedError(attemptRoot);
  }
  const unexpected = readdirSync(attemptRoot).filter(
    (name) => name !== E1V_RESERVATION_FILE && !name.startsWith('.publish-'),
  );
  if (unexpected.length > 0) {
    throw new ElgE1vAttemptAlreadyReservedError(
      `${attemptRoot} already carries ${unexpected.join(', ')}`,
    );
  }
  const treeHash = payloadTreeSha256(options.payloadFiles);
  const tempRoot = resolve(attemptRoot, `.publish-${options.nonce}`);
  const finalRoot = resolve(attemptRoot, treeHash);
  if (existsSync(tempRoot)) {
    throw new ElgE1vAttemptAlreadyReservedError(tempRoot);
  }
  mkdirSync(tempRoot);
  try {
    for (const file of [...options.payloadFiles].sort((left, right) =>
      compareStrings(left.relativePath, right.relativePath),
    )) {
      if (file.relativePath.includes('..') || file.relativePath.startsWith('/')) {
        throw new Error(`the payload path ${file.relativePath} escapes the payload root`);
      }
      const digest = writeExclusive(tempRoot, file.relativePath, file.bytes);
      const expected = createHash('sha256').update(file.bytes).digest('hex');
      if (digest !== expected) {
        throw new Error(`the written file ${file.relativePath} does not match its digest`);
      }
    }
    const sums = sha256SumsBytes(options.payloadFiles);
    writeExclusive(tempRoot, E1V_SUMS_FILE, sums);
    const recomputed = payloadTreeSha256(options.payloadFiles);
    if (recomputed !== treeHash) {
      throw new Error('the recomputed payload tree hash differs');
    }
    if (existsSync(finalRoot)) {
      throw new ElgE1vAttemptAlreadyReservedError(finalRoot);
    }
    renameSync(tempRoot, finalRoot);
    return {
      attemptRoot,
      publishedPath: finalRoot,
      payloadTreeSha256: treeHash,
      sha256SumsSha256: createHash('sha256').update(sums).digest('hex'),
      payloadFileCount: options.payloadFiles.length,
      totalBytes: options.payloadFiles.reduce((total, file) => total + file.bytes.length, 0),
    };
  } catch (error) {
    // The interrupted publication keeps its temporary directory and its reservation: the
    // evidence is never deleted and the attempt is never reused.
    throw error;
  }
}

/** Write the candidate seal next to the published tree. */
export function writeSeal(options: {
  readonly attemptRoot: string;
  readonly seal: ElgE1vSeal;
}): { readonly sealSha256: string; readonly sealPath: string } {
  const sealPath = resolve(options.attemptRoot, E1V_SEAL_FILE);
  writeFileSync(sealPath, `${JSON.stringify(options.seal)}\n`, { flag: 'wx' });
  return {
    sealSha256: sha256OfText(readFileSync(sealPath, 'utf8')),
    sealPath,
  };
}

/** One publication verification check. */
export interface ElgE1vPublishCheck {
  readonly checkId: string;
  readonly passed: boolean;
  readonly detail: string;
}

/**
 * The source tree hash that the PUBLISHED payload sealed.
 *
 * The seal binds the source tree that produced the payload, not the source tree of the
 * moment of the verification: a later source change is a REPORTED drift, never a silent
 * substitution.
 */
export function sealedSourceTreeSha256(publishedPath: string): string | null {
  const path = resolve(publishedPath, 'contract/source-manifest.json');
  if (!existsSync(path)) return null;
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
    auditSourceTreeSha256?: string;
  };
  return manifest.auditSourceTreeSha256 ?? null;
}

/** Read the reservation of an attempt root. */
export function readReservation(attemptRoot: string): ElgE1vReservation | null {
  const path = resolve(attemptRoot, E1V_RESERVATION_FILE);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as ElgE1vReservation;
}

/** The result of a publication verification. */
export interface ElgE1vPublishVerification {
  readonly passed: boolean;
  readonly status: 'VERIFIED' | 'MISSING' | 'TAMPERED';
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeSha256: string | null;
  readonly sha256SumsSha256: string | null;
  readonly sealSha256: string | null;
  readonly checks: ElgE1vPublishCheck[];
  readonly failedCheckIds: string[];
}

/** Verify a published attempt. */
export function verifyPublishedAttempt(options: {
  readonly attemptRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly expectedContractSha256: string;
  readonly expectedSourceTreeSha256: string;
  /**
   * Is the seal expected to exist?
   *
   * The seal is written AFTER the publication, so the package command's own
   * post-publication verification runs BEFORE the seal exists. The separate
   * post-publication command expects the seal.
   */
  readonly expectSeal?: boolean;
}): ElgE1vPublishVerification {
  const checks: ElgE1vPublishCheck[] = [];
  const add = (checkId: string, passed: boolean, detail: string): void => {
    checks.push({ checkId, passed, detail });
  };
  const attemptRoot = resolve(options.attemptRoot);
  if (!existsSync(attemptRoot)) {
    add('E1V-P01', false, `the attempt root ${attemptRoot} is missing`);
    return {
      passed: false,
      status: 'MISSING',
      attemptRoot,
      publishedPath: null,
      payloadTreeSha256: null,
      sha256SumsSha256: null,
      sealSha256: null,
      checks,
      failedCheckIds: checks.filter((check) => !check.passed).map((check) => check.checkId),
    };
  }
  const children = readdirSync(attemptRoot).sort(compareStrings);
  const directories = children.filter((name) => {
    try {
      return lstatSync(resolve(attemptRoot, name)).isDirectory();
    } catch {
      return false;
    }
  });
  const unexpected = children.filter(
    (name) =>
      name !== E1V_RESERVATION_FILE &&
      name !== E1V_SEAL_FILE &&
      !directories.includes(name),
  );
  add(
    'E1V-P01',
    unexpected.length === 0,
    unexpected.length === 0
      ? 'the attempt carries only the reservation, the seal and the published directory'
      : `the unexpected children are ${unexpected.join(', ')}`,
  );
  const temporary = directories.filter((name) => name.startsWith('.publish-'));
  add(
    'E1V-P02',
    temporary.length === 0,
    temporary.length === 0
      ? 'no temporary publication directory remains'
      : `the temporary directories are ${temporary.join(', ')}`,
  );
  if (directories.length !== 1) {
    add('E1V-P03', false, `the attempt carries ${directories.length} published directories`);
    return {
      passed: false,
      status: 'TAMPERED',
      attemptRoot,
      publishedPath: null,
      payloadTreeSha256: null,
      sha256SumsSha256: null,
      sealSha256: null,
      checks,
      failedCheckIds: checks.filter((check) => !check.passed).map((check) => check.checkId),
    };
  }
  const publishedPath = resolve(attemptRoot, directories[0]!);
  add('E1V-P03', true, `the published directory is ${directories[0]}`);

  const observed: ElgE1vPayloadFile[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort(compareStrings)) {
      const absolute = resolve(directory, name);
      const stat = lstatSync(absolute);
      if (stat.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!stat.isFile()) continue;
      const relativePath = relative(publishedPath, absolute).split('\\').join('/');
      observed.push({ relativePath, bytes: readFileSync(absolute) });
    }
  };
  walk(publishedPath);
  const payloadFiles = observed.filter((file) => file.relativePath !== E1V_SUMS_FILE);

  const sumsPath = resolve(publishedPath, E1V_SUMS_FILE);
  const sumsText = existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '';
  const expectedRows = sha256SumsBytes(payloadFiles).toString('utf8');
  add(
    'E1V-P04',
    sumsText === expectedRows,
    sumsText === expectedRows
      ? `the canonical sums match the ${payloadFiles.length} payload files`
      : 'the canonical sums do not match the payload files',
  );
  const treeHash = payloadTreeSha256(payloadFiles);
  add(
    'E1V-P05',
    treeHash === directories[0],
    treeHash === directories[0]
      ? `the payload tree hash is ${treeHash}`
      : `the payload tree hash is ${treeHash} and the directory is ${directories[0]}`,
  );
  const hardlinkFailures = payloadFiles.filter((file) => {
    const stat = lstatSync(resolve(publishedPath, file.relativePath));
    return stat.nlink !== 1;
  });
  add(
    'E1V-P06',
    hardlinkFailures.length === 0,
    hardlinkFailures.length === 0
      ? 'every payload file carries exactly one link'
      : `the hard-linked payload files are ${hardlinkFailures.map((file) => file.relativePath).join(', ')}`,
  );

  const reservationPath = resolve(attemptRoot, E1V_RESERVATION_FILE);
  let reservation: ElgE1vReservation | null = null;
  if (existsSync(reservationPath)) {
    reservation = JSON.parse(readFileSync(reservationPath, 'utf8')) as ElgE1vReservation;
  }
  const reservationSchema = validateClosedSchema(E1V_RESERVATION_SCHEMA, reservation);
  const expectedReservationState = options.expectSeal === false ? 'RESERVED' : 'COMMITTED';
  add(
    'E1V-P07',
    reservation !== null &&
      reservationSchema.valid &&
      reservation.stageId === options.stageId &&
      reservation.attempt === options.attempt &&
      reservation.targetRelativePath === `${options.stageId}/${options.attempt}` &&
      reservation.contractSha256 === options.expectedContractSha256 &&
      reservation.sourceTreeSha256 === options.expectedSourceTreeSha256 &&
      reservation.state === expectedReservationState,
    reservation === null
      ? 'the reservation is missing'
      : reservationSchema.valid
        ? `the reservation binds ${reservation.stageId}/${reservation.attempt} in state ${reservation.state}`
        : `the reservation schema is invalid: ${reservationSchema.errors.join('; ')}`,
  );

  const sealPath = resolve(attemptRoot, E1V_SEAL_FILE);
  let seal: ElgE1vSeal | null = null;
  if (existsSync(sealPath)) {
    seal = JSON.parse(readFileSync(sealPath, 'utf8')) as ElgE1vSeal;
  }
  const expectSeal = options.expectSeal !== false;
  const sealSchema = validateClosedSchema(E1V_SEAL_SCHEMA, seal);
  const sumsSha256 = sha256OfText(sumsText);
  add(
    'E1V-P08',
    expectSeal
      ? seal !== null &&
        sealSchema.valid &&
        seal.stageId === options.stageId &&
        seal.attempt === options.attempt &&
        seal.payloadTreeSha256 === treeHash &&
        seal.sha256SumsSha256 === sumsSha256 &&
        seal.contractSha256 === options.expectedContractSha256 &&
        seal.sourceTreeSha256 === options.expectedSourceTreeSha256 &&
        reservation !== null &&
        seal.reservationSha256 === canonicalDigest(reservation) &&
        seal.prePublicationPassed === true &&
        seal.postPublicationPassed === true
      : true,
    seal === null
      ? expectSeal
        ? 'the seal is missing'
        : 'the seal is not written yet: it is written after this verification'
      : sealSchema.valid
        ? `the seal binds the payload tree ${seal.payloadTreeSha256}`
        : `the seal schema is invalid: ${sealSchema.errors.join('; ')}`,
  );

  const failedCheckIds = checks.filter((check) => !check.passed).map((check) => check.checkId);
  return {
    passed: failedCheckIds.length === 0,
    status: failedCheckIds.length === 0 ? 'VERIFIED' : 'TAMPERED',
    attemptRoot,
    publishedPath,
    payloadTreeSha256: treeHash,
    sha256SumsSha256: sumsSha256,
    sealSha256: seal === null ? null : sha256OfText(readFileSync(sealPath, 'utf8')),
    checks,
    failedCheckIds,
  };
}

/** Remove a disposable directory: the publication NEVER calls it. */
export function removeDisposable(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
